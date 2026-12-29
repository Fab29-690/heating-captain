"""Read-only, optional Captain Connect integration on the HA event loop."""

from datetime import UTC, datetime
from inspect import getattr_static

from homeassistant.core import callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util

from . import connect_compat
from . import contract_v3 as wire
from . import captain_contract, captain_exchange, connect, connect31, partner_data, thermal
from .const import DOMAIN, SIGNAL_UPDATED, VERSION

KNOWN = {"shutter_captain", "captain_3d", "light_captain"}
FIELDS = {"current_temperature": "room.temperature", "temperature": "heating.target",
          "hvac_action": "heating.demand"}


def utc():
    return datetime.now(UTC).isoformat()


def readings(state, source, default_unit):
    """Report observed HVAC heating activity, never infer a call for heat from setpoints."""
    online = state is not None and state.state not in ("unknown", "unavailable")
    attrs = state.attributes if online else {}
    when = getattr(state, "last_updated", None)
    stamp = when.astimezone(UTC).isoformat() if when and when.tzinfo else None
    age = wire.age(stamp) if stamp else None
    unit = attrs.get("temperature_unit") or default_unit
    for attr, capability in FIELDS.items():
        raw = attrs.get(attr)
        if attr == "hvac_action":
            value = raw == "heating" if raw in ("heating", "idle", "off", "cooling", "fan", "drying") else None
            symbol = None
        else:
            symbol = unit if unit in ("°C", "°F", "K") else None
            value = raw if symbol and wire.number(raw) else None
        valid = value is not None and age is not None and age >= -30
        quality = "stale" if valid and age > 3600 else "ok"
        yield capability, dict(source=source.copy(), unit=symbol, value=value if valid else None,
                               quality=quality if valid else "unavailable", measured_at=stamp if valid else None,
                               kind="requested" if attr == "temperature" else "measured")


class CaptainConnect:
    def __init__(self, hub):
        self.hub = hub
        self.hass = hub.hass
        self.active = False
        self.pending = None
        self.previous = {}
        self.network = []
        self.last = {}
        self.correlation = None
        self.discovered = set()
        self.analysis = []
        self.exchange = None
        self.until = None

    @property
    def shared(self):
        settings = self.hub.settings
        return self.active and settings.get("captain_connect") is True and settings.get("connect_v3") is True

    @property
    def deviations(self):
        return self.exchange.deviations if self.exchange else []

    def get_manifest(self):
        if self.hub.settings.get("connect_thermal") is True:
            caps = list(thermal.CAPS)
            if self.hub.settings.get("connect_modes") is True:
                caps.append("building.mode")
            return dict(plugin_id=DOMAIN, config_entry_id=self.hub.entry.entry_id,
                        plugin_version=VERSION, connect_version=wire.VERSION, capabilities=sorted(caps),
                        status="connected" if self.shared else "permission_required")
        return dict(plugin_id=DOMAIN, plugin_version=VERSION, connect_version=wire.VERSION,
                    capabilities=sorted(FIELDS.values()),
                    status="ready" if self.shared else "permission_required")

    def get_snapshot(self, area_id=None):
        return self._collect(area_id, [])

    def get_snapshot_v31(self, area_id=None):
        return connect31.snapshot(self, area_id)

    def get_snapshot_flat(self, area_id=None):
        return self._collect(area_id, [], flat=True)

    def _collect(self, area_id, issues, flat=False):
        result = dict(schema_version=wire.VERSION, plugin_id=DOMAIN, generated_at=utc(), rooms=[])
        extended = not flat and self.hub.settings.get("connect_thermal") is True
        if extended:
            result["config_entry_id"] = self.hub.entry.entry_id
        if not self.shared:
            return result
        rooms = {}
        unit = self.hass.config.units.temperature_unit
        now = dt_util.now()
        included = {}
        for source, state, cfg in self.thermostats(area_id, issues):
            selected, floor = source["area_id"], source["floor_id"]
            room = rooms.setdefault(selected, dict(area_id=selected, floor_id=floor, capabilities={}))
            if extended:
                included[source["entity_id"]] = selected
                thermal.thermostat(self.hub, source, state, cfg, now, room["capabilities"])
                continue
            for key, sample in readings(state, source, unit):
                room["capabilities"].setdefault(key, []).append(sample)
        if extended:
            for cfg in self.hub.settings.get("circuits", []):
                eid = cfg.get("thermostat")
                aid = cfg.get("area_id") or included.get(eid)
                if aid not in rooms or (eid and included.get(eid) != aid):
                    continue
                room = rooms[aid]
                src = dict(plugin_id=DOMAIN, config_entry_id=self.hub.entry.entry_id, area_id=aid,
                           floor_id=room["floor_id"], entity_id=None, entity_registry_id=None, device_id=None)
                room["capabilities"].setdefault("heating.circuit", []).append(thermal.circuit(self.hub, cfg, src))
        result["rooms"] = list(rooms.values())
        return result

    def thermostats(self, area_id=None, issues=None):
        """Every shared thermostat with a known room as (source, state, configuration)."""
        issues = [] if issues is None else issues
        areas = ar.async_get(self.hass)
        entities = er.async_get(self.hass)
        floors = fr.async_get(self.hass)
        for eid, cfg in sorted(self.hub.data["thermostats"].items()):
            if cfg.get("enabled") is not True or not eid.startswith("climate."):
                continue
            entity = entities.async_get(eid)
            state = self.hass.states.get(eid)
            if (entity and entity.disabled_by) or (not entity and not state):
                continue
            native = self.hub.ha_area(eid)
            local = cfg.get("area_id")
            selected = local or native
            area = areas.async_get_area(selected) if selected else None
            if not area:
                issues.append(["unknown_area", eid])
                continue
            if area_id is not None and area_id != selected:
                continue
            if local and native and local != native:
                issues.append(["conflict", eid, native, local])
            floor = area.floor_id
            if floor and not floors.async_get_floor(floor):
                issues.append(["unknown_floor", selected])
                floor = None
            device = entity.device_id if entity else None
            if device and not dr.async_get(self.hass).async_get(device):
                device = None
            source = dict(plugin_id=DOMAIN, config_entry_id=self.hub.entry.entry_id,
                          area_id=selected, floor_id=floor, device_id=device,
                          entity_registry_id=entity.id if entity else None, entity_id=eid)
            yield source, state, cfg

    def start(self):
        if self.active:
            return
        self.active = True
        listen = self.hass.bus.async_listen
        self.hub._unsubs.extend([
            listen(wire.EVENT, self._partner_event),
            listen("state_changed", self._state_event),
            listen(dr.EVENT_DEVICE_REGISTRY_UPDATED, self.schedule),
        ])
        self.exchange = captain_exchange.Exchange(
            self.hass, DOMAIN, self.hub.entry.entry_id,
            lambda: connect31.snapshot(self) if self.hub.settings.get("captain_connect") is True else None,
            (er.async_get(self.hass), dr.async_get(self.hass), ar.async_get(self.hass), fr.async_get(self.hass)),
            "homeassistant://heating-captain", accepted=self.hub.data.get("connect_accepted") or (),
            changed=self._exchange_changed)
        self.exchange.follower = connect31.follower(self.hub, self.hub.data.get("house_follow"), self._keep_follow)
        self.exchange.start()
        self.schedule()

    @callback
    def _exchange_changed(self):
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        if self.exchange.until != self.until:
            # A new or moved return decides when to start heating.
            self.until = self.exchange.until
            self.hass.async_create_task(self.hub.async_evaluate())

    def _keep_follow(self):
        self.hub.data["house_follow"] = self.exchange.follower.stored
        self.hass.async_create_task(self.hub._async_changed())

    def stop(self):
        self.active = False
        if self.exchange:
            self.exchange.close()
        if self.pending:
            self.pending.cancel()
            self.pending = None
        self.network.clear()
        self.previous.clear()
        self.last.clear()
        self.discovered.clear()
        self.analysis.clear()

    def clear_shared_rooms(self):
        """Do not return cached rooms in a save_settings response after revocation."""
        self.analysis.clear()
        self.network = [dict(row, rooms=[], issues=[], status="permission_required")
                        if row.get("connect_version") in (wire.VERSION, captain_contract.VERSION) and row["status"] in
                        ("connected", "ready", "limited") else row for row in self.network]

    @callback
    def _partner_event(self, event):
        try:
            wire.validate_event(event.data)
        except (ValueError, KeyError, TypeError, OverflowError):
            return
        if self.shared and event.data["source"] in self.discovered:
            self.schedule()

    @callback
    def _state_event(self, event):
        if self.shared and self.hub.data["thermostats"].get(event.data.get("entity_id"), {}).get("enabled"):
            self.schedule(event)

    @callback
    def schedule(self, event=None):
        if not self.active:
            return
        context = getattr(getattr(event, "context", None), "id", None)
        if self.pending is None:
            self.correlation = context if wire.identifier(context) else None
            self.pending = self.hass.loop.call_later(1, self._refresh)
        elif self.correlation != context:
            self.correlation = None

    def _publish(self, snapshot):
        current = {(r["area_id"], key): [{k: v for k, v in s.items() if k not in ("measured_at", "observed_at")}
                                          for s in samples]
                   for r in snapshot["rooms"] for key, samples in r["capabilities"].items()}
        changed = {k for k in current.keys() | self.previous.keys() if current.get(k) != self.previous.get(k)}
        self.previous = current
        if not changed:
            return
        payload = dict(schema_version=wire.VERSION, source=DOMAIN, timestamp=utc(),
                       area_ids=sorted({a for a, _ in changed}) if self.shared else [],
                       changed_capabilities=sorted({k for _, k in changed}))
        if self.correlation:
            payload["correlation_id"] = self.correlation
        self.hass.bus.async_fire(wire.EVENT, payload)

    def _describe(self, row, snapshot):
        rooms = []
        for room in snapshot["rooms"]:
            area = room["area_id"]
            registered = ar.async_get(self.hass).async_get_area(area)
            if not registered:
                row["issues"].append(["unknown_area", area])
                continue
            if registered.floor_id != room["floor_id"]:
                row["issues"].append(["unknown_floor", area])
            devices = set()
            inputs = {}
            for key, values in room["capabilities"].items():
                for sample in values:
                    source = sample["source"]
                    eid = source["entity_id"]
                    device = source["device_id"]
                    if eid:
                        entity = er.async_get(self.hass).async_get(eid)
                        if (not entity and not self.hass.states.get(eid)) or (
                            source["entity_registry_id"] and (not entity or entity.id != source["entity_registry_id"])
                        ):
                            row["issues"].append(["unknown_entity", eid])
                            continue
                        devices.add(eid)
                    if device:
                        if dr.async_get(self.hass).async_get(device):
                            devices.add(device)
                        else:
                            row["issues"].append(["unknown_device", device])
                    label = key + "." + sample["field"] if "observed_at" in sample else key
                    if sample["quality"] == "unavailable":
                        row["issues"].append(["unavailable", eid or area, label])
                    elif sample["quality"] == "stale" or wire.age(sample["measured_at"]) > 3600:
                        row["issues"].append(["stale", eid or area, label])
                    elif row["plugin_id"] != DOMAIN and registered.floor_id == room["floor_id"]:
                        value = partner_data.select(row["plugin_id"], key, sample, self.hub.settings)
                        if value is not None:
                            inputs.setdefault(eid or area, {})[sample["field"]] = value
            summary = dict(area_id=area, devices=sorted(devices))
            if inputs:
                summary["inputs"] = inputs
            rooms.append(summary)
        row["rooms"] = rooms
        if row["issues"]:
            row["status"] = "limited"

    def _readable(self, domain):
        """Reading needs the own release and, for these partners, their own switch."""
        settings = self.hub.settings
        return bool(self.shared and (domain not in ("captain_3d", "fab3d", "light_captain") or (
            settings.get("connect_thermal") and settings.get(partner_data.SPECS[domain][0]))))

    def _partner(self, entry, control=False):
        domain = entry.domain
        row = dict(plugin_id=domain, config_entry_id=entry.entry_id, status="not_loaded", issues=[])
        if entry.state.value != "loaded":
            self.last.pop(entry.entry_id, None)
            return row
        try:
            runtime = getattr(entry, "runtime_data", None)
            if "captain" not in domain and getattr_static(runtime, "captain_connect", None) is None:
                return None
            adapter = getattr(runtime, "captain_connect", None)
            if adapter is None:
                if domain not in KNOWN and "captain" not in domain:
                    return None
                legacy = callable(getattr(runtime, "captain_connections", None))
                row.update(status="limited" if legacy else "incompatible", issues=[["legacy" if legacy else "no_api"]])
                return row
            if captain_exchange.supported(adapter):
                # The 3.0 manifest describes other grants and names, so it must not decide here.
                wire.require(isinstance(version := adapter.get_manifest()["plugin_version"], str)
                             and len(version) <= 40 and wire.VERSION_TEXT.fullmatch(version))
                row.update(plugin_version=version, connect_version=captain_contract.VERSION)
                if not self._readable(domain):
                    row.update(status="permission_required")
                    return row
                connect31.describe(self, entry, row, control)
                self.last[entry.entry_id] = row["last"]
                return row
            raw = adapter.get_manifest()
            wire.require(raw.get("config_entry_id", entry.entry_id) == entry.entry_id)
            row.update(wire.manifest(raw, domain))
            self.last[entry.entry_id] = row["last"] = utc()
            version = row["connect_version"]
            if version != wire.VERSION:
                row.update(status="limited" if version.split(".")[0] in ("2", "3") else "incompatible",
                           issues=[["version"]])
                return row
            if raw["status"] not in ("ready", "connected"):
                row.update(status=raw["status"])
                return row
            if not self._readable(domain):
                row.update(status="permission_required")
                return row
            snapshot = adapter.get_snapshot()
            if domain in ("fab3d", "light_captain"):
                snapshot = connect_compat.canonical(snapshot, domain, entry.entry_id)
            snapshot = partner_data.normalize(snapshot, row, entry.entry_id)
            row.update(status="connected")
            self._describe(row, snapshot)
        except PermissionError:
            row.update(status="permission_required")
        except Exception:
            # Third-party errors can contain credentials. Never forward their text.
            row.update(status="error", issues=[["invalid"]], rooms=[])
        row["last"] = self.last.get(entry.entry_id)
        return row

    def _pairs(self):
        pairs = {}
        for partner in self.hub.captain_connections_status():
            if partner.get("active") is not True or partner.get("test") is not False:
                continue
            for link in connect.legacy_diagnostics(partner).get("links", []):
                if link.get("online"):
                    pairs.setdefault(link["thermostat"], []).append(link["cover"])
        return pairs

    @staticmethod
    def _inputs(rows, aid, covers):
        data, positions, facings = {}, {}, {}
        for row in rows:
            for room in row.get("rooms", []):
                if room["area_id"] != aid:
                    continue
                for key, fields in room.get("inputs", {}).items():
                    if row["plugin_id"] == "shutter_captain":
                        if key in covers and "position" in fields:
                            positions[key] = fields["position"]
                        if key in covers and "orientation" in fields:
                            facings[key] = fields["orientation"]
                        continue
                    for field, value in fields.items():
                        data.setdefault(field, []).append(value)
        # Never combine unlike rooms, windows or meters into a single observation.
        unique = {k: v[0] for k, v in data.items() if len(v) == 1}
        if covers and len(positions) == len(covers):
            unique["position"] = min(positions.values())
        # The paired windows themselves are more specific than a value for the whole room.
        if covers and len(facings) == len(covers) and len(set(facings.values())) == 1:
            unique["orientation"] = next(iter(facings.values()))
        return unique

    def _analysis(self, snapshot, rows):
        result = []
        pairs = self._pairs()
        for room in snapshot["rooms"]:
            aid = room["area_id"]
            for temp in room["capabilities"]["room.temperature"]:
                eid = temp["source"]["entity_id"]
                covers = pairs.get(eid, [])
                data = self._inputs(rows[1:], aid, covers)
                values = {s["field"]: s["value"] for group in room["capabilities"].values()
                          for s in group if s["source"]["entity_id"] == eid}
                current = temp["value"] if temp["unit"] == "°C" else None
                target = values.get("reported") if temp["unit"] == "°C" else None
                external = values.get("outdoor")
                rec = self.hub.data.get("learning", {}).get(eid, {})
                model = thermal.estimate(rec, current, target, external, data)
                solar = {}
                if (values.get("automatic") and not values.get("boost") and not self.hub.presence()["away"]
                        and values.get("reason") != "preheat"
                        and self.hub.captain_profile(eid) not in ("manual", "comfort", "vacation")
                        and self.hub.override_temp() is None and self.hub._closed_for_solar(eid, dt_util.now())
                        and values.get("heating") is not None and not self.hub.room_cfg(aid).get("off")):
                    solar = thermal.solar_preview(self.hub, eid, current, target, external, data)
                    if "shade" in solar:
                        solar["shade_minutes"] = solar.pop("shade")
                result.append(dict(area_id=aid, entity_id=eid, covers=covers, model=model, solar=solar,
                                   current=current, target=target, planned=values.get("planned"),
                                   profile=values.get("profile"), mode=values.get("mode"),
                                   reason=values.get("reason")))
        return result

    def paused(self, eid):
        """Rules that stop joint automation for this thermostat. Its schedule keeps running."""
        if self.exchange is None:
            return []
        return self.exchange.paused(eid, *self._pairs().get(eid, []))

    def solar_limit(self, eid, target):
        """Only reduce a forecast-based setback. Never start one from cached partner data."""
        s = self.hub.settings
        if (not self.shared or not s.get("connect_thermal") or not s.get("connect_geometry")
                or not s.get("connect_learn") or s.get("connect_test")):
            return target
        try:
            area = self.hub.area_of(eid)
            if not area or not ar.async_get(self.hass).async_get_area(area):
                return target
            rows = [self._partner(entry, control=True) for entry in self.hass.config_entries.async_entries()
                    if entry.domain in ("shutter_captain", "captain_3d", "fab3d")]
            data = self._inputs(rows, area, self._pairs().get(eid, []))
            st = self.hass.states.get(eid)
            if not st or not thermal.stamp(st) or not -30 <= wire.age(thermal.stamp(st)) <= 3600:
                return target
            preview = thermal.solar_preview(self.hub, eid, st.attributes.get("current_temperature"),
                                            target, thermal.outdoor(self.hub)["value"], data)
            return preview.get("proposed", target)
        except Exception:
            return target

    @callback
    def _refresh(self):
        self.pending = None
        if not self.active:
            return
        local = self.get_manifest()
        local.update(config_entry_id=self.hub.entry.entry_id, issues=[])
        snapshot = self._collect(None, local["issues"])
        if self.hub.settings.get("connect_thermal") is True:
            snapshot = partner_data.normalize(snapshot, local, self.hub.entry.entry_id)
        self._publish(snapshot)
        self._describe(local, snapshot)
        rows = [local]
        found = set()
        for entry in self.hass.config_entries.async_entries():
            if entry.domain == DOMAIN:
                continue
            if entry.state.value != "loaded" and "captain" not in entry.domain and entry.domain not in self.discovered:
                continue
            row = self._partner(entry)
            if row:
                rows.append(row)
                found.add(entry.entry_id)
        self.discovered = {r["plugin_id"] for r in rows[1:]}
        self.last = {k: v for k, v in self.last.items() if k in found}
        missing = KNOWN.difference(r["plugin_id"] for r in rows)
        if any(r["plugin_id"] == "fab3d" for r in rows):
            missing.discard("captain_3d")
        rows.extend(dict(plugin_id=k, status="not_installed") for k in sorted(missing))
        # A new polling timestamp alone should not cause a full panel refresh.
        analysis = self._analysis(snapshot, rows) if self.shared and self.hub.settings.get("connect_thermal") else []
        changed = (analysis != self.analysis or
                   [dict(row, last=None) for row in rows] != [dict(row, last=None) for row in self.network])
        self.analysis = analysis
        self.network = rows
        self.exchange.refresh()
        if changed:
            async_dispatcher_send(self.hass, SIGNAL_UPDATED)
