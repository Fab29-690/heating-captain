"""Heating Captain hub: stores the configuration and drives the thermostats."""

from __future__ import annotations

import copy
from datetime import datetime, timedelta
import logging
import math
import re
from typing import Any

from homeassistant.components.climate import (
    ATTR_HVAC_MODES,
    DOMAIN as CLIMATE_DOMAIN,
    SERVICE_SET_HVAC_MODE,
    SERVICE_SET_TEMPERATURE,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_TEMPERATURE,
    EVENT_HOMEASSISTANT_STARTED,
    EVENT_HOMEASSISTANT_STOP,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import CoreState, Event, HomeAssistant, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import (
    async_call_later,
    async_track_state_change_event,
    async_track_time_change,
)
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from . import backup, connect, connect31, insights, logic, mould, valve_care
from .captain_connect import CaptainConnect
from . import rules as rules_mod
from . import images
from .captain_contract import utc
from .const import (
    DAYS,
    DEFAULT_NAMES,
    DEFAULT_PROFILES,
    DEFAULT_SCHEDULES,
    DEFAULT_SETTINGS,
    DEFAULT_ZONES,
    FALLBACK_SCHEDULE,
    LANGUAGES,
    THEMES,
    STAT_HOURS,
    STAT_KPIS,
    STAT_CHARTS,
    OPERATIONS,
    SEASONS,
    ENERGY_TYPES,
    FLOW_COMPONENTS,
    HEATING_TYPES,
    PRESENCE_DOMAINS,
    CIRCUIT_ENTITY_KEYS,
    CIRCUIT_TYPES,
    METER_KINDS,
    MOULD_BUILDINGS,
    PRESETS,
    WINDOW_ACTIONS,
    MODE_AUTO,
    MODE_MANUAL,
    SIGNAL_UPDATED,
    STORAGE_KEY,
    STORAGE_VERSION,
    VERSION,
    COLOR_KEYS,
    HOME_WIDGETS,
)

_LOGGER = logging.getLogger(__name__)
# Hours around a return whose warmest planned temperature the house shall have by then, and hours
# after it in which nobody at home does not lower it again, because people are late sometimes.
RETURN_AROUND = 2
RETURN_LATE = 3
_NOTIFY_SERVICE = re.compile(r"notify\.[a-z0-9_]+")


OPEN_STATES = ("on", "open", "opening", "true")


def _distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")).strip("_")
    return slug or "profil"


class HeatingHub:
    """Holds the stored data and applies schedules to climate entities."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.captain_connect = CaptainConnect(self)
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self.data: dict[str, Any] = {}
        # entity_id -> command Heating Captain last sent: ("heat"|"cool", °C), ("off", None) or ("pause", None)
        self._applied: dict[str, tuple] = {}
        # entity_id -> why the sent value differs from the plan ("window", "away", "cool" …)
        self._solar_baseline = {}
        self._reason: dict[str, str | None] = {}
        self._season_auto = "heat"
        self._watch_unsub = None
        self._applied_at: dict[str, datetime] = {}
        self._unsubs: list = []
        self._known_thermostats: frozenset[str] = frozenset()
        self._known_rooms: frozenset[str] = frozenset()
        self._known_zones: frozenset[str] = frozenset()
        # 1.8: last truth of each rule trigger (None until primed), offline thermostats, HA users
        self._rule_last: dict[str, bool | None] = {}
        self._rules_primed = False
        self._offline: set[str] | None = None
        self._users: list[dict[str, Any]] = []
        # Return from a vacation: entity_id -> {back, start, on}, and the return the house was heated for
        self._returns: dict[str, dict[str, Any]] = {}
        self._back: datetime | None = None

    # ------------------------------------------------------------------ setup

    async def async_setup(self) -> None:
        stored = await self._store.async_load() or {}
        self.data = {
            "connect_history": stored.get("connect_history", {}),
            "connect_accepted": stored.get("connect_accepted", []),
            "house_follow": stored.get("house_follow"),
            "learning": stored.get("learning", {}),
            "global_mode": stored.get("global_mode", MODE_MANUAL),
            "active_profile": stored.get("active_profile", DEFAULT_PROFILES[0]["id"]),
            "profiles": stored.get("profiles") or [{**p, "name": self._local_name(p["id"], p["name"])} for p in DEFAULT_PROFILES],
            "settings": {**DEFAULT_SETTINGS, **stored.get("settings", {})},
            "rooms": stored.get("rooms", {}),
            "thermostats": stored.get("thermostats", {}),
            "zones": stored.get("zones"),
            "rules": stored.get("rules", []),
            "events": stored.get("events", []),
            "users": stored.get("users", {}),
            "override": stored.get("override"),
            "mould": stored.get("mould", {}),
            "valve_care": stored.get("valve_care", {}),
            "backup_undo": stored.get("backup_undo"),
            "images": {"header": "", "rooms": {}, **(stored.get("images") or {})},
        }
        # Discard unsafe values saved before notification services were restricted.
        service = self.settings.get("notify_service")
        if not isinstance(service, str) or not _NOTIFY_SERVICE.fullmatch(service):
            self.settings["notify_service"] = ""
        self.data["settings"]["presets"] = {**PRESETS, **(self.data["settings"].get("presets") or {})}
        if self.data["zones"] is None:
            self.data["zones"] = self._default_zones()
        if self.data["active_profile"] not in self.profile_ids:
            self.data["active_profile"] = self.profile_ids[0]
        self._sync_thermostats()
        self._known_thermostats = self.enabled_thermostats()
        self._known_rooms = frozenset(self.rooms_with_thermostats())
        self._known_zones = frozenset(self.zones_with_thermostats())
        await self._async_save()
        await self.async_refresh_users()

        self._unsubs.append(async_track_time_change(self.hass, self._on_minute, second=5))
        if self.hass.state is CoreState.running:
            self._unsubs.append(async_call_later(self.hass, 10, self._on_start))
        else:
            self._unsubs.append(
                self.hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STARTED, self._on_start)
            )
        self._unsubs.append(self.hass.bus.async_listen(EVENT_HOMEASSISTANT_STOP, self._on_stop))
        self._unsubs.append(
            self.hass.bus.async_listen(er.EVENT_ENTITY_REGISTRY_UPDATED, self._on_registry_change)
        )
        for event_type in (ar.EVENT_AREA_REGISTRY_UPDATED, fr.EVENT_FLOOR_REGISTRY_UPDATED):
            self._unsubs.append(self.hass.bus.async_listen(event_type, self._on_layout_change))
        self._watch_entities()

    async def async_unload(self) -> None:
        # While Captain Connect still runs, so partners never see an open valve as the real target.
        await valve_care.finish_all(self)
        self.captain_connect.stop()
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        await self._async_save()
        if self._watch_unsub:
            self._watch_unsub()
            self._watch_unsub = None

    # ------------------------------------------------- windows & presence watch

    def watched_entities(self) -> set[str]:
        """Window sensors and persons whose changes must be acted on quickly."""
        ids: set[str] = set()
        for cfg in self.data["thermostats"].values():
            ids |= set(cfg.get("windows") or [])
        for zone in self.data["zones"]:
            ids |= set(zone.get("windows") or [])
        if self.settings.get("presence_enabled") or any(r["trigger"]["type"].startswith("presence") for r in self.data.get("rules", [])):
            ids |= set(self.settings.get("presence_persons") or [])
        ids |= rules_mod.rule_entities(self.data.get("rules", []))
        return ids

    @callback
    def _watch_entities(self) -> None:
        if self._watch_unsub:
            self._watch_unsub()
            self._watch_unsub = None
        ids = sorted(self.watched_entities())
        if ids:
            self._watch_unsub = async_track_state_change_event(self.hass, ids, self._on_watched_change)

    @callback
    def _on_watched_change(self, event: Event) -> None:
        """A window or a person changed: react now and again once the delay has passed."""
        self.hass.async_create_task(self.async_evaluate_rules())
        self.hass.async_create_task(self.async_evaluate())
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        entity_id = str(event.data.get("entity_id", ""))
        if entity_id.startswith("person."):
            delay = int(self.settings.get("presence_delay") or 0) * 60
        else:
            delay = int(self.settings.get("window_delay") or 0)
        if delay > 0:
            async def _later(_now: datetime) -> None:
                await self.async_evaluate_rules()
                await self.async_evaluate()
                async_dispatcher_send(self.hass, SIGNAL_UPDATED)

            self._unsubs.append(async_call_later(self.hass, delay + 2, _later))

    async def _on_start(self, _event: Event | datetime | None = None) -> None:
        await self.async_evaluate_rules()
        await self.async_evaluate(force=True)

    async def _on_stop(self, _event: Event) -> None:
        await valve_care.finish_all(self)

    def _celsius(self, attrs):
        units = getattr(getattr(self.hass, "config", None), "units", None)
        unit = attrs.get("temperature_unit") or getattr(units, "temperature_unit", None)
        return not isinstance(unit, str) or unit == "°C"

    def captain_profile(self, eid):
        cfg = self.data["thermostats"].get(eid)
        if self.settings.get("connect_test"):
            return "local"
        if not self.settings.get("captain_connect") or cfg is None or not cfg.get("enabled", False):
            return "local"
        return self.settings.get("connect_mode", "local")

    def captain_rooms(self):
        if not self.settings.get("captain_connect"):
            return {}
        return {eid: self.area_of(eid) for eid, cfg in self.data["thermostats"].items()
                if cfg.get("enabled", False) and self.hass.states.get(eid)}

    def captain_connections_status(self):
        """Keep partner diagnostics optional and separate from heating decisions."""
        if not self.settings.get("captain_connect"):
            return []
        partners = []
        try:
            for entry in self.hass.config_entries.async_loaded_entries("shutter_captain"):
                read = getattr(getattr(entry, "runtime_data", None), "captain_connections", None)
                try:
                    info = read() if read else None
                    partners.append(info if isinstance(info, dict) else {"legacy": True})
                except Exception:
                    _LOGGER.debug("Partner diagnostics unavailable", exc_info=True)
                    partners.append({"error": True})
        except Exception:
            _LOGGER.debug("Shutter Captain unavailable", exc_info=True)
        return partners

    def _outlook(self, eid):
        if not self.settings.get("captain_connect") or self.captain_connect.paused(eid):
            return None
        try:
            for entry in self.hass.config_entries.async_loaded_entries("shutter_captain"):
                read = getattr(getattr(entry, "runtime_data", None), "captain_outlook", None)
                if read and (result := connect.legacy_outlook(read(eid))):
                    return result
        except Exception:
            _LOGGER.debug("Optional solar outlook unavailable", exc_info=True)
        return None

    def _closed_for_solar(self, eid, now):
        return not self.window_state(eid, now) and all(
            (state := self.hass.states.get(key)) is not None
            and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE)
            for key in self.window_sensors(eid)
        )

    def _solar_summary(self, eid):
        s = self.settings
        if not self.data["thermostats"].get(eid, {}).get("enabled", False):
            return None
        if not s.get("captain_connect") or not any(s.get(k) for k in (
                "connect_learn", "connect_predict", "connect_dashboard")):
            return None
        result = self._outlook(eid)
        if not result:
            return None
        result = dict(result)
        if not s.get("connect_dashboard"):
            for key in ("shade", "gain", "night"):
                result.pop(key, None)
        if s.get("connect_learn"):
            rec = self.data.get("learning", {}).get(eid, {})
            result.update(rate=insights.solar_rate(rec), samples=len(rec.get("solar_rates", [])))
        return result

    def _sample_rooms(self, now):
        minute = int(now.timestamp() // 60)
        records = self.data.setdefault("learning", {})
        for eid, cfg in self.data["thermostats"].items():
            if not cfg.get("enabled", False):
                continue
            st = self.hass.states.get(eid)
            if not st or st.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
                continue
            attrs = st.attributes
            if not self._celsius(attrs):
                records.pop(eid, None)
                continue
            temp = insights.number(attrs.get("current_temperature"))
            active = attrs.get("hvac_action") == "heating"
            valve = self.hass.states.get(cfg["valve_entity"]) if cfg.get("valve_entity") else None
            value = insights.number(valve.state) if valve and valve.attributes.get("unit_of_measurement") == "%" else None
            demand = value / 100 if value is not None else float(active)
            if valve_care.run_of(self, eid):
                # A valve moved for its own protection says nothing about how the room heats up.
                active, demand = False, 0
            rec = records.setdefault(eid, {})
            if attrs.get("hvac_action") is None and st.state == "heat" and demand > 0 and not valve_care.run_of(self, eid):
                active = True
            rec["valve"] = value
            insights.sample(rec, minute, temp, active, bool(self.window_state(eid, now)),
                            now.date().isoformat(), demand)
            if self.settings.get("connect_learn") and self.settings.get("captain_connect"):
                idle = attrs.get("hvac_action") == "idle" or (value == 0 and not attrs.get("hvac_action"))
                eligible = (idle and not demand and st.state != "off" and self.season() != "cool"
                            and self.effective_mode(eid) == MODE_AUTO and minute >= rec.get("until", 0)
                            and self._closed_for_solar(eid, now)
                            and (self._outlook(eid) or {}).get("sunny"))
                insights.solar_sample(rec, minute, temp, eligible)

    def _insight(self, eid, now):
        rec = self.data.get("learning", {}).get(eid, {})
        st = self.hass.states.get(eid)
        live = st is not None and st.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE)
        attrs = st.attributes if live else {}
        temp = insights.number(attrs.get("current_temperature"))
        target = insights.number(attrs.get("temperature"))
        if run := valve_care.run_of(self, eid):
            target = run["temp"]
        minute = int(now.timestamp() // 60)
        points = [p for p in rec.get("points", []) if 0 <= minute - p[0] <= 180]
        problem = None
        if not live:
            problem = "offline"
        elif temp is None:
            problem = "missing"
        elif rec.get("stalled") and rec.get("start") and attrs.get("hvac_action") == "heating" and target and target > temp + 0.5:
            problem = "stalled"
        elif rec.get("valve") == 0 and attrs.get("hvac_action") == "heating":
            problem = "valve"
        return {"heating": attrs.get("hvac_action") == "heating", "points": points[::5] + (points[-1:] if len(points) % 5 != 1 else []),
                "valve": rec.get("valve") if live else None, "issue": problem,
                "load": rec.get("load", 0) if rec.get("day") == now.date().isoformat() else 0,
                "samples": len(rec.get("rates", [])), "eta": insights.forecast(rec, temp, target),
                "drop": minute < rec.get("until", 0), "temp": temp, "target": target}

    def captain_energy(self, eid):
        """Read-only pairing for the optional Shutter Captain energy view."""
        if self.settings.get("connect_test") or self.captain_profile(eid) == "manual":
            return None
        if not self.settings.get("captain_connect") or eid not in self.data["thermostats"] or valve_care.run_of(self, eid):
            return None
        if self.effective_mode(eid) != MODE_AUTO or not self.data["thermostats"][eid].get("enabled", False):
            return None
        st = self.hass.states.get(eid)
        if not st or st.state in ("off", STATE_UNKNOWN, STATE_UNAVAILABLE) or not self._celsius(st.attributes):
            return None
        if not self._closed_for_solar(eid, dt_util.now()) or self.room_cfg(self.area_of(eid)).get("off"):
            return None
        values = self._insight(eid, dt_util.now())
        if values["issue"] or values["drop"] or not self._partner_temperatures(values):
            return None
        return {"temp": values["temp"], "target": values["target"], "cool": self.season() == "cool",
                "outdoor": insights.number(self.outdoor_temperature()), "load": values["load"]}

    @staticmethod
    def _partner_temperatures(values):
        return all(type(values.get(k)) in (int, float) and -100 <= values[k] <= 150 for k in ("temp", "target"))

    def captain_climate(self, eid):
        """Read-only contract for an explicitly paired Shutter Captain controller."""
        cfg = self.data["thermostats"].get(eid)
        now = dt_util.now()
        if not self.settings.get("captain_connect") or cfg is None or not cfg.get("enabled", False):
            return None
        if self.settings.get("connect_test") or self.captain_profile(eid) == "manual":
            return None
        if self.effective_mode(eid) != MODE_AUTO or self.room_cfg(self.area_of(eid)).get("off"):
            return None
        if any((sensor := self.hass.states.get(key)) is None or sensor.state in (STATE_UNKNOWN, STATE_UNAVAILABLE)
               for key in self.window_sensors(eid)):
            return None
        if self.captain_connect.paused(eid) or valve_care.run_of(self, eid):
            return None
        if self.window_state(eid, now) or self.presence(now)["away"]:
            return None
        if self.override_temp(now) is not None or self.room_boost(self.area_of(eid), now):
            return None
        values = self._insight(eid, now)
        if values["drop"] or values["issue"] or not self._partner_temperatures(values):
            return None
        st = self.hass.states.get(eid)
        if st.state == "off" or not self._celsius(st.attributes):
            return None
        # Do not let a temporary solar setback trigger premature shading.
        target = values["target"]
        if self._reason.get(eid) == "solar" and self._applied.get(eid) == ("heat", target):
            target = self._solar_baseline.get(eid, target)
        return {"temp": values["temp"], "target": target, "cool": self.season() == "cool",
                "profile": self.captain_profile(eid),
                "rate": insights.solar_rate(self.data.get("learning", {}).get(eid, {}))
                if self.settings.get("connect_learn") else None,
                "eco": self.captain_profile(eid) == "eco" or (
                    self.captain_profile(eid) == "local" and self.settings.get("connect_eco", False))}

    async def _on_minute(self, _now: datetime) -> None:
        self.captain_connect.schedule()
        now = dt_util.now()
        self._sample_rooms(now)
        await self.async_evaluate_rules()
        await valve_care.tick(self, now)
        await self.async_evaluate()
        self._check_offline()
        try:
            mould.tick(self, now)
        except Exception:
            _LOGGER.exception("Mould warning failed")
        try:
            connect.tick(self, now)
        except Exception:
            _LOGGER.exception("Captain Connect diagnostics failed")
        if now.minute % 15 == 0:
            await self._async_save()

    @callback
    def _on_registry_change(self, event: Event) -> None:
        if str(event.data.get(ATTR_ENTITY_ID, "")).startswith(f"{CLIMATE_DOMAIN}."):
            self.captain_connect.schedule(event)
            if self._sync_thermostats():
                self.hass.async_create_task(self._async_changed(structure=True))

    @callback
    def _on_layout_change(self, _event: Event) -> None:
        """Rooms or floors changed in Home Assistant: push a fresh snapshot."""
        self.captain_connect.schedule(_event)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    # ------------------------------------------------------------- properties

    @property
    def settings(self) -> dict[str, Any]:
        return self.data["settings"]

    @property
    def profile_ids(self) -> list[str]:
        return [p["id"] for p in self.data["profiles"]]

    def profile_name(self, profile_id: str | None) -> str | None:
        return next((p["name"] for p in self.data["profiles"] if p["id"] == profile_id), None)

    def climate_entities(self) -> list[str]:
        """All climate entities: registry entries (not disabled) plus state-only ones."""
        registry = er.async_get(self.hass)
        ids = {
            e.entity_id
            for e in registry.entities.values()
            if e.domain == CLIMATE_DOMAIN and e.disabled_by is None
        }
        ids |= set(self.hass.states.async_entity_ids(CLIMATE_DOMAIN))
        return sorted(ids)

    def ha_area(self, entity_id: str) -> str | None:
        """Area from Home Assistant: entity area, else its device's area."""
        entry = er.async_get(self.hass).async_get(entity_id)
        if entry is None:
            return None
        if entry.area_id:
            return entry.area_id
        if entry.device_id and (device := dr.async_get(self.hass).async_get(entry.device_id)):
            return device.area_id
        return None

    def area_name(self, area_id: str | None) -> str:
        area = ar.async_get(self.hass).async_get_area(area_id) if area_id else None
        return area.name if area else str(area_id or "–")

    def area_of(self, entity_id: str) -> str | None:
        """Effective room: Heating Captain override, else Home Assistant's area."""
        override = self.data["thermostats"].get(entity_id, {}).get("area_id")
        if override and ar.async_get(self.hass).async_get_area(override):
            return override
        return self.ha_area(entity_id)

    def enabled_thermostats(self) -> frozenset[str]:
        return frozenset(eid for eid, cfg in self.data["thermostats"].items() if cfg.get("enabled", False))

    def rooms_with_thermostats(self) -> set[str]:
        return {
            area
            for eid, cfg in self.data["thermostats"].items()
            if cfg.get("enabled", False) and (area := self.area_of(eid))
        }

    # ------------------------------------------------------------------ zones

    def _local_name(self, key: str, german: str) -> str:
        """Default name in the Home Assistant language (only used when creating defaults)."""
        lang = (self.hass.config.language or "de").split("-")[0].lower()
        return DEFAULT_NAMES.get(lang, DEFAULT_NAMES["en"] if lang != "de" else {}).get(key, german)

    def _default_zones(self) -> list[dict[str, Any]]:
        """Kinder-, Wohn- und Schlafbereich; rooms pre-assigned by their name."""
        zones = [{"id": z["id"], "name": self._local_name(z["id"], z["name"]), "icon": z["icon"], "areas": []} for z in DEFAULT_ZONES]
        for area in ar.async_get(self.hass).async_list_areas():
            name = area.name.lower()
            for zone, spec in zip(zones, DEFAULT_ZONES, strict=True):
                if any(word in name for word in spec["match"]):
                    zone["areas"].append(area.id)
                    break
        return zones

    @property
    def zone_ids(self) -> list[str]:
        return [z["id"] for z in self.data["zones"]]

    def zone(self, zone_id: str) -> dict[str, Any] | None:
        """Find a zone by id or (case-insensitive) name."""
        for z in self.data["zones"]:
            if z["id"] == zone_id or z["name"].lower() == str(zone_id).lower():
                return z
        return None

    def zone_of(self, area_id: str | None) -> str | None:
        return next((z["id"] for z in self.data["zones"] if area_id and area_id in z["areas"]), None)

    def zone_rooms(self, zone_id: str) -> list[str]:
        """Rooms of a zone that currently have a thermostat."""
        zone = self.zone(zone_id)
        rooms = self.rooms_with_thermostats()
        return [a for a in (zone["areas"] if zone else []) if a in rooms]

    def zones_with_thermostats(self) -> set[str]:
        return {z["id"] for z in self.data["zones"] if self.zone_rooms(z["id"])}

    def zone_mode(self, zone_id: str) -> str | None:
        """auto / manual, "mixed" when the rooms differ, None without rooms."""
        modes = {self.room_mode(a) for a in self.zone_rooms(zone_id)}
        if not modes:
            return None
        return modes.pop() if len(modes) == 1 else "mixed"

    def zone_profile(self, zone_id: str) -> str | None:
        """Profile shared by every room of the zone (None = mixed / none)."""
        profiles = {self.data["rooms"].get(a, {}).get("profile") for a in self.zone_rooms(zone_id)}
        return profiles.pop() if len(profiles) == 1 else "mixed" if profiles else None

    def room_mode(self, area_id: str | None) -> str:
        if not area_id:
            return self.data["rooms"].get("_none", {}).get("mode", MODE_AUTO)
        return self.data["rooms"].get(area_id, {}).get("mode", MODE_AUTO)

    def room_profile(self, area_id: str | None) -> str:
        override = self.data["rooms"].get(area_id or "_none", {}).get("profile")
        return override if override in self.profile_ids else self.data["active_profile"]

    def room_cfg(self, area_id: str | None) -> dict[str, Any]:
        return self.data["rooms"].get(area_id or "_none", {})

    def room_boost(self, area_id: str | None, now: datetime | None = None) -> dict[str, Any] | None:
        """Active boost of a room ({temp, until}) or None."""
        boost = self.room_cfg(area_id).get("boost")
        if not boost:
            return None
        until = dt_util.parse_datetime(str(boost.get("until") or ""))
        if until is None or until <= (now or dt_util.now()):
            return None
        return {"temp": float(boost["temp"]), "until": until.isoformat()}

    def effective_mode(self, entity_id: str) -> str:
        if self.data["global_mode"] == MODE_MANUAL:
            return MODE_MANUAL
        return self.room_mode(self.area_of(entity_id))

    # -------------------------------------------------- season / window / presence

    def outdoor_temperature(self) -> float | None:
        return connect.outdoor(self)[0]

    def season(self, *, read_only=False) -> str:
        """Effective season: "heat" or "cool"."""
        s = self.settings
        if s.get("operation") != "heat_cool":
            return "heat"
        if s.get("season") in ("heat", "cool"):
            return s["season"]
        season = self._season_auto
        out = self.outdoor_temperature()
        if out is not None:
            if out >= float(s.get("season_cool_above", 22.0)):
                season = "cool"
            elif out <= float(s.get("season_heat_below", 16.0)):
                season = "heat"
        if not read_only:
            self._season_auto = season
        return season

    def window_sensors(self, entity_id: str) -> list[str]:
        own = list(self.data["thermostats"].get(entity_id, {}).get("windows") or [])
        zone = self.zone(self.zone_of(self.area_of(entity_id)) or "")
        return list(dict.fromkeys(own + list((zone or {}).get("windows") or [])))

    def window_action(self, entity_id: str) -> str:
        """Bereich override, else the global choice."""
        zone = self.zone(self.zone_of(self.area_of(entity_id)) or "")
        own = (zone or {}).get("window_action") or ""
        return own if own in WINDOW_ACTIONS else self.settings.get("window_action", "lower")

    def window_state(self, entity_id: str, now: datetime | None = None) -> str | None:
        """None = all closed, "open" = open long enough, "opening" = open but delay running."""
        now = now or dt_util.now()
        delay = int(self.settings.get("window_delay") or 0)
        result = None
        for sensor in self.window_sensors(entity_id):
            st = self.hass.states.get(sensor)
            if st is None or str(st.state).lower() not in OPEN_STATES:
                continue
            if (now - st.last_changed).total_seconds() >= delay:
                return "open"
            result = "opening"
        return result

    def presence(self, now: datetime | None = None) -> dict[str, Any]:
        """Who is home; away = nobody home (or near) for longer than the delay."""
        now = now or dt_util.now()
        s = self.settings
        persons = []
        home = False
        last_change = None
        radius = float(s.get("presence_return_km") or 0)
        for pid in s.get("presence_persons") or []:
            st = self.hass.states.get(pid)
            if st is None:
                continue
            state = str(st.state)
            low = state.lower()
            near = low in ("home", "on", "true", "anwesend", "present")
            if pid.startswith(("zone.", "sensor.")):
                try:
                    near = float(state) > 0
                except ValueError:
                    pass
            dist = None
            lat, lon = st.attributes.get("latitude"), st.attributes.get("longitude")
            if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
                dist = round(_distance_km(self.hass.config.latitude, self.hass.config.longitude, lat, lon), 1)
                if radius > 0 and dist <= radius:
                    near = True
            home = home or near
            last_change = max(last_change, st.last_changed) if last_change else st.last_changed
            persons.append({"entity_id": pid, "name": st.attributes.get("friendly_name", pid), "state": state, "near": near, "distance": dist})
        enabled = bool(s.get("presence_enabled")) and bool(persons)
        away = False
        pending = False
        if enabled and not home:
            delay = int(s.get("presence_delay") or 0) * 60
            if last_change is None or (now - last_change).total_seconds() >= delay:
                away = True
            else:
                pending = True
        shared_vacation = False
        if (s.get("captain_connect") and not s.get("connect_test")
                and s.get("connect_vacation") and s.get("connect_mode") != "manual"):
            try:
                for entry in self.hass.config_entries.async_loaded_entries("shutter_captain"):
                    read = getattr(getattr(entry, "runtime_data", None), "captain_vacation", None)
                    enabled_ids = frozenset(eid for eid, cfg in self.data["thermostats"].items() if cfg.get("enabled"))
                    if read and enabled_ids and read(enabled_ids) is True:
                        away, enabled, pending, shared_vacation = True, True, False, True
                        break
            except Exception:
                _LOGGER.debug("Optional vacation partner unavailable", exc_info=True)
        return {"enabled": enabled, "away": away, "pending": pending, "persons": persons,
                "shared_vacation": shared_vacation}

    def _presence_applies(self, entity_id: str) -> bool:
        zone = self.zone(self.zone_of(self.area_of(entity_id)) or "")
        return zone is None or zone.get("presence", True)

    def desired(self, entity_id: str, state, now: datetime, presence: dict | None = None) -> tuple[tuple | None, str | None]:
        """What Heating Captain wants the thermostat to do now, and why."""
        cfg = self.data["thermostats"].get(entity_id, {})
        s = self.settings
        modes = state.attributes.get(ATTR_HVAC_MODES) or []
        presence = presence if presence is not None else self.presence(now)
        profile = self.captain_profile(entity_id)
        shared_away = profile == "vacation" and bool(self._outlook(entity_id))
        away = (presence["away"] or shared_away) and self._presence_applies(entity_id)
        action = self.window_action(entity_id)
        window = action != "none" and self.window_state(entity_id, now) == "open"
        rec = self.data.get("learning", {}).get(entity_id, {})
        inferred = (s.get("detect_airing") and self._celsius(state.attributes) and not self.window_sensors(entity_id)
                    and int(now.timestamp() // 60) < rec.get("until", 0))
        area = self.area_of(entity_id)
        room = self.room_cfg(area)

        def bounded(temp: float) -> float:
            # Apply explicit room limits after all offsets and temporary overrides.
            if room.get("min_temp") is not None:
                temp = max(temp, float(room["min_temp"]))
            if room.get("max_temp") is not None:
                temp = min(temp, float(room["max_temp"]))
            return temp

        if room.get("off"):
            return ("off", None), "room_off"
        window = window or (inferred and action != "none")
        window_reason = "airing" if inferred else "window"
        if self.season() == "cool":
            if not cfg.get("cooling", True) or "cool" not in modes:
                return None, "no_cool"
            temp = float(cfg.get("cool_temp") or s.get("cool_temp", 24.0))
            reason = "cool"
            if away:
                temp, reason = max(temp, float(s.get("presence_cool_temp", 28.0))), "away"
            if window:
                return (("off", None) if "off" in modes else ("pause", None)), window_reason
            return ("cool", bounded(round(temp, 2))), reason
        week = self.current_week(entity_id, self.room_profile(area))
        target = logic.target_at(week, now)
        if target is None:
            return None, None
        value = round(target + float(cfg.get("offset", 0.0)), 2)
        reason = None
        override = self.override_temp(now)
        if override is not None:
            value, reason = override, "override"
        coming = self._returning(entity_id, state, bounded(value), now, presence, bounded)
        if coming is not None:
            # The house is empty and may be lowered by presence as well. The return counts more.
            value, reason, away = coming, "return", False
        elif away and self._back and self._back <= now < self._back + timedelta(hours=RETURN_LATE) and not (
                presence.get("shared_vacation") or shared_away):
            away = False
        boost = self.room_boost(area, now)
        if boost is not None:
            value, reason, away = boost["temp"], "boost", False
        if s.get("adaptive_preheat") and self._celsius(state.attributes) and not (away or reason or window or self.window_state(entity_id, now)):
            change = logic.next_change(week, now)
            if change:
                remaining = (datetime.fromisoformat(change["at"]).timestamp() - now.timestamp()) / 60
                future = bounded(round(change["temp"] + float(cfg.get("offset", 0)), 2))
                current = insights.number(state.attributes.get("current_temperature"))
                if any((sensor := self.hass.states.get(key)) is None or sensor.state in (STATE_UNKNOWN, STATE_UNAVAILABLE)
                       for key in self.window_sensors(entity_id)):
                    current = None
                if rec.get("early_at") != change["at"]:
                    rec.pop("early", None)
                early = insights.early_target(rec, current, bounded(value), future, remaining)
                if early is not None:
                    rec.update(early=early, early_at=change["at"])
                    return ("heat", early), "preheat"
        rec.pop("early", None)
        if away and value > float(s.get("presence_temp", 17.0)):
            value, reason = float(s.get("presence_temp", 17.0)), "away"
        if window:
            if action == "pause":
                return ("pause", None), window_reason
            if action == "off" and "off" in modes:
                return ("off", None), window_reason
            return ("heat", bounded(float(s.get("window_temp", 12.0)))), window_reason
        if (profile not in ("manual", "comfort", "vacation") and s.get("captain_connect")
                and s.get("connect_predict") and not s.get("connect_test") and not away and not reason
                and self._celsius(state.attributes) and self._closed_for_solar(entity_id, now)
                and self.effective_mode(entity_id) == MODE_AUTO and state.state != "off"):
            info = self._insight(entity_id, now)
            if not info["drop"] and not info["issue"]:
                rate = insights.solar_rate(rec) if s.get("connect_learn") else None
                step = insights.number(state.attributes.get("target_temp_step")) or 0.5
                normal = bounded(value)
                reduced = bounded(insights.solar_target(normal, info["temp"], self._outlook(entity_id), rate, step))
                if reduced < normal and s.get("connect_solar"):
                    reduced = max(reduced, self.captain_connect.solar_limit(entity_id, normal))
                if reduced < normal:
                    self._solar_baseline[entity_id] = normal
                    return ("heat", reduced), "solar"
        return ("heat", bounded(value)), reason

    def _return_target(self, entity_id: str, back: datetime, action: str, now: datetime) -> float | None:
        """What this thermostat has to reach: the warmest plan around the return, from then on the plan itself."""
        kind, _, key = action.partition(":")
        if kind == "preset":
            return self._presets().get(key)
        profile = self.room_cfg(self.area_of(entity_id)).get("profile")
        if profile not in self.profile_ids:
            profile = key if kind == "profile" else self.data["active_profile"]
        week = self.week_for(entity_id, profile)
        around = range(-60 * RETURN_AROUND, 60 * RETURN_AROUND + 1, 15) if now < back else ()
        temps = [logic.target_at(week, back + timedelta(minutes=m)) for m in around] or [logic.target_at(week, now)]
        offset = float(self.data["thermostats"].get(entity_id, {}).get("offset", 0.0))
        return max((round(t + offset, 2) for t in temps if t is not None), default=None)

    def _returning(self, entity_id, state, value, now, presence, bounded) -> float | None:
        """The temperature for the return as soon as this room has to be heated for it, else None."""
        plan = connect31.homecoming(self, presence)
        target = self._return_target(entity_id, *plan, now) if plan else None
        if self._back and self._back > now and (not plan or plan[0] != self._back):
            self._back = None
        if target is None:
            self._returns.pop(entity_id, None)
            return None
        back, target = plan[0], bounded(target)
        row = self._returns.get(entity_id)
        if not row or row["back"] != back:
            row = self._returns[entity_id] = dict(back=back, start=None, on=False)
        if not row["on"]:
            # The room keeps cooling down until then, so reckon with the lowered temperature already.
            current = insights.number(state.attributes.get("current_temperature"))
            low = value if current is None else min(value, current)
            scale = 1 if self._celsius(state.attributes) else 1.8
            floor = any(c.get("thermostat") == entity_id and c.get("type") == "floor" for c in self.settings.get("circuits") or [])
            lead = insights.return_lead(self.data.get("learning", {}).get(entity_id, {}), low / scale, target / scale,
                                        "floor" if floor else "radiator")
            row["start"] = back - timedelta(minutes=lead)
            if now < row["start"]:
                return None
            # Once started it stays on, otherwise the warmer room would switch it off again.
            row["on"] = True
            if self._back != back:
                self._back = back
                self.log_event("info", f"Vorheizen für die Rückkehr am {back:%d.%m. um %H:%M} gestartet", connect31.SOURCE)
        return target

    def return_start(self, back: datetime) -> str | None:
        """When the first room starts to heat for the return, in UTC. None while no room does.

        A quarter of an hour is exact enough for a forecast and keeps the shared value calm."""
        starts = [r["start"] for eid, r in self._returns.items()
                  if r["back"] == back and self.data["thermostats"].get(eid, {}).get("enabled")
                  and self.effective_mode(eid) == MODE_AUTO]
        if not starts:
            return None
        first = min(starts)
        return utc(first.replace(minute=first.minute // 15 * 15, second=0, microsecond=0))

    def week_for(self, entity_id: str, profile_id: str) -> dict[str, list[dict]]:
        schedules = self.data["thermostats"].get(entity_id, {}).get("schedules", {})
        return schedules.get(profile_id) or schedules.get(self.profile_ids[0]) or FALLBACK_SCHEDULE

    def current_week(self, entity_id: str, profile_id: str) -> dict[str, list[dict]]:
        """The plan that counts now. The stored plan stays as it is, also during a holiday at home."""
        week = self.week_for(entity_id, profile_id)
        if profile_id == "urlaub" or not week.get("sat") or not connect31.holiday_home(self):
            return week
        return {day: week["sat"] if day in DAYS[:5] else points for day, points in {**dict.fromkeys(DAYS, []), **week}.items()}

    def status(self, entity_id: str, now: datetime | None = None) -> dict[str, Any]:
        now = now or dt_util.now()
        area = self.area_of(entity_id)
        profile = self.room_profile(area)
        week = self.current_week(entity_id, profile)
        cfg = self.data["thermostats"].get(entity_id, {})
        return {
            "entity_id": entity_id,
            "area_id": area,
            "enabled": cfg.get("enabled", False),
            "mode": self.effective_mode(entity_id),
            "profile": profile,
            "target": logic.target_at(week, now),
            "next": logic.next_change(week, now),
            "applied": (self._applied.get(entity_id) or (None, None))[1],
            "command": (self._applied.get(entity_id) or (None,))[0],
            "reason": self._reason.get(entity_id),
            "offset": float(cfg.get("offset", 0.0)),
            "windows": list(cfg.get("windows") or []),
            "window_state": self.window_state(entity_id, now),
            "window_action": self.window_action(entity_id),
            "cooling": bool(cfg.get("cooling", True)),
            "cool_temp": cfg.get("cool_temp"),
            "valve_entity": cfg.get("valve_entity") or "",
        }

    # ---------------------------------------------------------------- engine

    def _sync_thermostats(self) -> bool:
        """Create a config (with default schedules) for every new climate entity."""
        changed = False
        for entity_id in self.climate_entities():
            if entity_id in self.data["thermostats"]:
                continue
            self.data["thermostats"][entity_id] = {
                "enabled": False,
                "area_id": None,
                "schedules": {
                    pid: copy.deepcopy(DEFAULT_SCHEDULES.get(pid, FALLBACK_SCHEDULE))
                    for pid in self.profile_ids
                },
            }
            changed = True
        return changed

    async def async_evaluate(self, force: bool = False, only: set[str] | None = None) -> None:
        """Send the scheduled temperature to every thermostat in Automatik."""
        now = dt_util.now()
        resend = int(self.settings.get("resend_minutes") or 0)
        presence = self.presence(now)
        for entity_id, cfg in list(self.data["thermostats"].items()):
            if only is not None and entity_id not in only:
                continue
            if not cfg.get("enabled", False) or self.effective_mode(entity_id) != MODE_AUTO:
                continue
            if valve_care.run_of(self, entity_id):
                continue
            state = self.hass.states.get(entity_id)
            if state is None or state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
                continue
            cmd, reason = self.desired(entity_id, state, now, presence)
            self._reason[entity_id] = reason
            if cmd is None:
                continue
            last = self._applied.get(entity_id)
            due_resend = (
                resend > 0
                and cmd[0] != "pause"
                and entity_id in self._applied_at
                and (now - self._applied_at[entity_id]).total_seconds() >= resend * 60
            )
            if not force and last == cmd and not due_resend:
                continue
            if cmd[0] == "pause":
                # Window open with action "pause": send nothing until it is closed again.
                self._applied[entity_id] = cmd
                continue
            await self._async_apply(entity_id, state, cmd)

    async def _async_apply(self, entity_id: str, state, cmd: tuple) -> None:
        mode, value = cmd
        solar = self._reason.get(entity_id) == "solar"
        hvac_modes = state.attributes.get(ATTR_HVAC_MODES) or []
        try:
            if mode == "off" and "off" not in hvac_modes:
                # Thermostats without "off" (e.g. Homematic IP): lowest setpoint instead.
                lo = state.attributes.get("min_temp")
                mode, value = "heat", float(lo) if isinstance(lo, (int, float)) else 5.0
            if mode == "off":
                if state.state != "off":
                    await self.hass.services.async_call(
                        CLIMATE_DOMAIN, SERVICE_SET_HVAC_MODE, {ATTR_ENTITY_ID: entity_id, "hvac_mode": "off"}, blocking=True
                    )
            else:
                lo = state.attributes.get("min_temp")
                hi = state.attributes.get("max_temp")
                if isinstance(lo, (int, float)):
                    value = max(value, float(lo))
                if isinstance(hi, (int, float)):
                    value = min(value, float(hi))
                if mode == "cool":
                    # Only switch if the thermostat knows "cool"; otherwise the system switches
                    # (e.g. Homematic IP heating/cooling on the access point) and we just send the setpoint.
                    target = "cool" if "cool" in hvac_modes else state.state
                    switch = "cool" in hvac_modes and state.state != "cool"
                else:
                    # Back from "off"/"cool", or force "heat" so the thermostat's own schedule stays out.
                    target = "heat"
                    switch = "heat" in hvac_modes and (
                        state.state in ("off", "cool") or (self.settings.get("force_heat_mode") and state.state != "heat")
                    )
                    if not switch and "heat" not in hvac_modes:
                        target = state.state
                    elif not switch and not self.settings.get("force_heat_mode"):
                        target = state.state
                if switch:
                    await self.hass.services.async_call(
                        CLIMATE_DOMAIN, SERVICE_SET_HVAC_MODE, {ATTR_ENTITY_ID: entity_id, "hvac_mode": target}, blocking=True
                    )
                if switch and solar:
                    # A grant or manual override may have changed during the awaited mode switch.
                    current = self.hass.states.get(entity_id)
                    if (not current or not self.data["thermostats"].get(entity_id, {}).get("enabled")
                            or self.desired(entity_id, current, dt_util.now()) != (cmd, "solar")):
                        return
                if switch or state.attributes.get(ATTR_TEMPERATURE) != value or state.state != target:
                    await self.hass.services.async_call(
                        CLIMATE_DOMAIN, SERVICE_SET_TEMPERATURE, {ATTR_ENTITY_ID: entity_id, ATTR_TEMPERATURE: value}, blocking=True
                    )
            self._applied[entity_id] = cmd
            self._applied_at[entity_id] = dt_util.now()
            _LOGGER.debug("%s -> %s %s", entity_id, mode, value)
        except Exception:  # noqa: BLE001 - one broken thermostat must not stop the others
            _LOGGER.warning("Heating Captain could not set %s to %s %s", entity_id, mode, value, exc_info=True)

    async def _async_hand_back(self, entity_ids: list[str]) -> None:
        """Room/global went to Manuell: optionally return control to the thermostat's own schedule."""
        for entity_id in entity_ids:
            await valve_care.finish(self, entity_id, moved=False)
            self._applied.pop(entity_id, None)
            if not self.data["thermostats"].get(entity_id, {}).get("enabled", False):
                continue
            if not self.settings.get("restore_auto_on_manual"):
                continue
            state = self.hass.states.get(entity_id)
            if state and "auto" in (state.attributes.get(ATTR_HVAC_MODES) or []) and state.state != "auto":
                try:
                    await self.hass.services.async_call(
                        CLIMATE_DOMAIN,
                        SERVICE_SET_HVAC_MODE,
                        {ATTR_ENTITY_ID: entity_id, "hvac_mode": "auto"},
                        blocking=True,
                    )
                except Exception:  # noqa: BLE001
                    _LOGGER.warning("Could not set %s back to auto", entity_id, exc_info=True)

    # ------------------------------------------------------------- mutations

    async def _async_save(self) -> None:
        await self._store.async_save(self.data)

    async def _async_changed(self, structure: bool = False, reevaluate: set[str] | None = None) -> None:
        self.captain_connect.schedule()
        await self._async_save()
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        if reevaluate:
            for eid in reevaluate:
                await valve_care.finish(self, eid, moved=False)
                self._applied.pop(eid, None)
            await self.async_evaluate(force=True, only=reevaluate)
        rooms = frozenset(self.rooms_with_thermostats())
        zones = frozenset(self.zones_with_thermostats())
        thermostats = self.enabled_thermostats()
        if structure and (
            rooms != self._known_rooms or zones != self._known_zones or thermostats != self._known_thermostats
        ):
            # Switches and target sensors are entities: reload so they appear/disappear.
            self._known_thermostats = thermostats
            self._known_rooms = rooms
            self._known_zones = zones
            self.hass.config_entries.async_schedule_reload(self.entry.entry_id)

    def _entities_in(self, area_id: str | None) -> list[str]:
        return [e for e in self.data["thermostats"] if self.area_of(e) == area_id]

    async def async_set_global_mode(self, mode: str) -> None:
        if mode not in (MODE_AUTO, MODE_MANUAL) or mode == self.data["global_mode"]:
            return
        self.data["global_mode"] = mode
        everything = set(self.data["thermostats"])
        if mode == MODE_MANUAL:
            await self._async_hand_back(list(everything))
            await self._async_changed()
        else:
            await self._async_changed(reevaluate=everything)

    async def async_set_room_mode(self, area_id: str | None, mode: str) -> None:
        if mode not in (MODE_AUTO, MODE_MANUAL):
            raise ValueError(mode)
        key = area_id or "_none"
        self.data["rooms"].setdefault(key, {})["mode"] = mode
        entities = self._entities_in(area_id)
        if mode == MODE_MANUAL:
            await self._async_hand_back(entities)
            await self._async_changed()
        else:
            await self._async_changed(reevaluate=set(entities))

    async def async_save_room_options(self, area_id: str | None, changes: dict[str, Any]) -> None:
        """Per-room options: off, min/max temperature, boost (minutes, 0 = stop)."""
        key = area_id or "_none"
        self.data["rooms"][key] = self._clean_room(self.data["rooms"].get(key, {}), changes)
        # A humidity sensor is only read, so the thermostats need no new command.
        await self._async_changed(reevaluate=set(self._entities_in(area_id)) if set(changes) - {"humidity_entity"} else None)

    def _clean_room(self, room: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
        room = dict(room)
        if "humidity_entity" in changes:
            sensor = str(changes["humidity_entity"] or "").strip()
            if sensor and not re.fullmatch(r"sensor\.[a-z0-9_]+", sensor):
                raise ValueError(sensor)
            room.pop("humidity_entity", None)
            if sensor:
                room["humidity_entity"] = sensor
        if "off" in changes:
            room["off"] = bool(changes["off"])
        for limit in ("min_temp", "max_temp"):
            if limit in changes:
                value = changes[limit]
                if value in (None, ""):
                    room.pop(limit, None)
                else:
                    value = round(float(value), 1)
                    if not 5.0 <= value <= 30.0:
                        raise ValueError(limit)
                    room[limit] = value
        if room.get("min_temp") is not None and room.get("max_temp") is not None and room["min_temp"] > room["max_temp"]:
            raise ValueError("min_temp")
        if "boost_minutes" in changes:
            minutes = int(changes["boost_minutes"] or 0)
            if minutes <= 0:
                room.pop("boost", None)
            else:
                if minutes > 24 * 60:
                    raise ValueError("boost_minutes")
                temp = changes.get("boost_temp")
                temp = round(float(temp if temp not in (None, "") else self.settings.get("boost_temp", 24.0)), 1)
                if not 5.0 <= temp <= 30.0:
                    raise ValueError("boost_temp")
                room["boost"] = {"temp": temp, "until": (dt_util.now() + timedelta(minutes=minutes)).isoformat()}
        return room

    async def async_set_room_profile(self, area_id: str | None, profile_id: str | None) -> None:
        if profile_id and profile_id not in self.profile_ids:
            raise ValueError(profile_id)
        self.data["rooms"].setdefault(area_id or "_none", {})["profile"] = profile_id or None
        await self._async_changed(reevaluate=set(self._entities_in(area_id)))

    async def async_set_active_profile(self, profile_id: str) -> None:
        if profile_id not in self.profile_ids:
            # also accept the display name
            match = next((p["id"] for p in self.data["profiles"] if p["name"].lower() == str(profile_id).lower()), None)
            if match is None:
                raise ValueError(profile_id)
            profile_id = match
        self.data["active_profile"] = profile_id
        await self._async_changed(reevaluate=set(self.data["thermostats"]))

    async def async_save_profile(self, profile_id: str | None, name: str, icon: str | None, copy_from: str | None) -> str:
        name = name.strip()
        if not name:
            raise ValueError("name")
        if profile_id:
            prof = next((p for p in self.data["profiles"] if p["id"] == profile_id), None)
            if prof is None:
                raise ValueError(profile_id)
            prof["name"] = name
            if icon:
                prof["icon"] = icon
            await self._async_changed()
            return profile_id
        new_id = base = _slug(name)
        n = 2
        while new_id in self.profile_ids:
            new_id = f"{base}_{n}"
            n += 1
        self.data["profiles"].append({"id": new_id, "name": name, "icon": icon or "mdi:thermometer"})
        source = copy_from if copy_from in self.profile_ids else self.data["active_profile"]
        for cfg in self.data["thermostats"].values():
            scheds = cfg.setdefault("schedules", {})
            scheds[new_id] = copy.deepcopy(scheds.get(source) or FALLBACK_SCHEDULE)
        await self._async_changed()
        return new_id

    async def async_delete_profile(self, profile_id: str) -> None:
        if profile_id not in self.profile_ids or len(self.profile_ids) <= 1:
            raise ValueError("cannot delete")
        self.data["profiles"] = [p for p in self.data["profiles"] if p["id"] != profile_id]
        for cfg in self.data["thermostats"].values():
            cfg.get("schedules", {}).pop(profile_id, None)
        for room in self.data["rooms"].values():
            if room.get("profile") == profile_id:
                room["profile"] = None
        if self.data["active_profile"] == profile_id:
            self.data["active_profile"] = self.profile_ids[0]
        await self._async_changed(reevaluate=set(self.data["thermostats"]))

    async def async_save_thermostat(self, entity_id: str, changes: dict[str, Any]) -> None:
        cfg = self.data["thermostats"].get(entity_id)
        if cfg is None:
            raise ValueError(entity_id)
        self.data["thermostats"][entity_id] = self._clean_thermostat(cfg, changes, self.settings, self.profile_ids)
        if "windows" in changes:
            self._watch_entities()
        await self._async_changed(structure="enabled" in changes or "area_id" in changes, reevaluate={entity_id})

    def _clean_thermostat(self, cfg: dict[str, Any], changes: dict[str, Any], s: dict[str, Any], profile_ids: list[str]) -> dict[str, Any]:
        cfg = copy.deepcopy(cfg)
        if "enabled" in changes:
            cfg["enabled"] = bool(changes["enabled"])
        if "area_id" in changes:
            area = changes["area_id"] or None
            if area and not ar.async_get(self.hass).async_get_area(area):
                raise ValueError(area)
            cfg["area_id"] = area
        if "offset" in changes:
            offset = round(float(changes["offset"] or 0.0), 1)
            if not -5.0 <= offset <= 5.0:
                raise ValueError("offset")
            cfg["offset"] = offset
        if "windows" in changes:
            cfg["windows"] = self._clean_entities(changes["windows"], ("binary_sensor", "input_boolean", "switch", "cover", "sensor"))
        if "cooling" in changes:
            cfg["cooling"] = bool(changes["cooling"])
        if "cool_temp" in changes:
            value = changes["cool_temp"]
            cfg["cool_temp"] = None if value in (None, "") else round(float(value), 1)
            if cfg["cool_temp"] is not None and not 16.0 <= cfg["cool_temp"] <= 32.0:
                raise ValueError("cool_temp")
        if "valve_entity" in changes:
            valve = str(changes["valve_entity"] or "").strip()
            if valve and valve.split(".")[0] not in ("sensor", "number", "binary_sensor", "valve", "input_number", "switch"):
                raise ValueError(valve)
            cfg["valve_entity"] = valve
        if "schedules" in changes:
            for pid, week in (changes["schedules"] or {}).items():
                if pid not in profile_ids:
                    raise ValueError(pid)
                cfg.setdefault("schedules", {})[pid] = logic.clean_week(week, s["min_temp"], s["max_temp"], s["step"])
        return cfg

    @staticmethod
    def _clean_entities(values: Any, domains: tuple[str, ...]) -> list[str]:
        out: list[str] = []
        for value in values or []:
            value = str(value).strip()
            if not value:
                continue
            if value.split(".")[0] not in domains:
                raise ValueError(value)
            if value not in out:
                out.append(value)
        return out

    async def async_save_zone_options(self, zone_id: str, changes: dict[str, Any]) -> None:
        """Window sensors and presence opt-out for a whole Bereich."""
        zone = next((z for z in self.data["zones"] if z["id"] == zone_id), None)
        if zone is None:
            raise ValueError(zone_id)
        original = zone
        zone = dict(original)
        if "windows" in changes:
            zone["windows"] = self._clean_entities(changes["windows"], ("binary_sensor", "input_boolean", "switch", "cover", "sensor"))
        if "presence" in changes:
            zone["presence"] = bool(changes["presence"])
        if "window_action" in changes:
            action = changes["window_action"] or ""
            if action and action not in WINDOW_ACTIONS:
                raise ValueError(action)
            zone["window_action"] = action
        original.update(zone)
        if "windows" in changes:
            self._watch_entities()
        entities = {e for a in zone["areas"] for e in self._entities_in(a)}
        await self._async_changed(reevaluate=entities)

    async def async_set_season(self, season: str) -> None:
        """Heizen / Kühlen / Automatisch – switches cooling on if needed."""
        if season not in SEASONS:
            match = {"heizen": "heat", "kühlen": "cool", "kuehlen": "cool", "automatisch": "auto"}.get(str(season).lower())
            if match is None:
                raise ValueError(season)
            season = match
        self.data["settings"]["season"] = season
        if season != "heat":
            self.data["settings"]["operation"] = "heat_cool"
        await self._async_changed(reevaluate=set(self.data["thermostats"]))

    async def async_set_presence_enabled(self, enabled: bool) -> None:
        self.data["settings"]["presence_enabled"] = bool(enabled)
        self._watch_entities()
        await self._async_changed(reevaluate=set(self.data["thermostats"]))

    async def async_copy_schedule(self, source: str, targets: list[str], profile_id: str | None) -> None:
        src = self.data["thermostats"].get(source)
        if src is None:
            raise ValueError(source)
        pids = [profile_id] if profile_id else self.profile_ids
        for target in targets:
            if target == source or target not in self.data["thermostats"]:
                continue
            scheds = self.data["thermostats"][target].setdefault("schedules", {})
            for pid in pids:
                scheds[pid] = copy.deepcopy(self.week_for(source, pid))
        await self._async_changed(reevaluate=set(targets))

    async def async_set_zone_mode(self, zone_id: str, mode: str) -> None:
        zone = self.zone(zone_id)
        if zone is None or mode not in (MODE_AUTO, MODE_MANUAL):
            raise ValueError(zone_id)
        entities: list[str] = []
        for area in zone["areas"]:
            self.data["rooms"].setdefault(area, {})["mode"] = mode
            entities += self._entities_in(area)
        if mode == MODE_MANUAL:
            await self._async_hand_back(entities)
            await self._async_changed()
        else:
            await self._async_changed(reevaluate=set(entities))

    async def async_set_zone_profile(self, zone_id: str, profile_id: str | None) -> None:
        zone = self.zone(zone_id)
        if zone is None:
            raise ValueError(zone_id)
        if profile_id and profile_id not in self.profile_ids:
            match = next((p["id"] for p in self.data["profiles"] if p["name"].lower() == str(profile_id).lower()), None)
            if match is None:
                raise ValueError(profile_id)
            profile_id = match
        entities: set[str] = set()
        for area in zone["areas"]:
            self.data["rooms"].setdefault(area, {})["profile"] = profile_id or None
            entities |= set(self._entities_in(area))
        await self._async_changed(reevaluate=entities)

    async def async_save_zone(self, zone_id: str | None, name: str, icon: str | None, areas: list[str] | None) -> str:
        name = name.strip()
        if not name:
            raise ValueError("name")
        registry = ar.async_get(self.hass)
        if areas is not None:
            for area in areas:
                if not registry.async_get_area(area):
                    raise ValueError(area)
        if zone_id:
            zone = next((z for z in self.data["zones"] if z["id"] == zone_id), None)
            if zone is None:
                raise ValueError(zone_id)
        else:
            new_id = base = _slug(name)
            n = 2
            while new_id in self.zone_ids:
                new_id = f"{base}_{n}"
                n += 1
            zone = {"id": new_id, "name": name, "icon": icon or "mdi:home-group", "areas": []}
            self.data["zones"].append(zone)
        zone["name"] = name
        if icon:
            zone["icon"] = icon
        if areas is not None:
            chosen = list(dict.fromkeys(areas))
            # A room belongs to one zone only.
            for other in self.data["zones"]:
                if other is not zone:
                    other["areas"] = [a for a in other["areas"] if a not in chosen]
            zone["areas"] = chosen
        await self._async_changed(structure=True)
        return zone["id"]

    async def async_delete_zone(self, zone_id: str) -> None:
        if zone_id not in self.zone_ids:
            raise ValueError(zone_id)
        self.data["zones"] = [z for z in self.data["zones"] if z["id"] != zone_id]
        await self._async_changed(structure=True)

    async def async_move_zone(self, zone_id: str, offset: int) -> None:
        ids = self.zone_ids
        if zone_id not in ids:
            raise ValueError(zone_id)
        i = ids.index(zone_id)
        j = max(0, min(len(ids) - 1, i + offset))
        zones = self.data["zones"]
        zones.insert(j, zones.pop(i))
        await self._async_changed()

    async def async_set_area_floor(self, area_id: str, floor_id: str | None) -> None:
        """Assign a room to a floor – written to Home Assistant's own area registry."""
        areas = ar.async_get(self.hass)
        if not areas.async_get_area(area_id):
            raise ValueError(area_id)
        if floor_id and not fr.async_get(self.hass).async_get_floor(floor_id):
            raise ValueError(floor_id)
        areas.async_update(area_id, floor_id=floor_id or None)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_create_floor(self, name: str, level: int | None, icon: str | None) -> str:
        """Create a floor in Home Assistant (Erdgeschoss, Obergeschoss …)."""
        floor = fr.async_get(self.hass).async_create(name.strip(), level=level, icon=icon or None)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)
        return floor.floor_id

    async def async_update_floor(self, floor_id: str, name: str | None, level: int | None, icon: str | None) -> None:
        floors = fr.async_get(self.hass)
        if not floors.async_get_floor(floor_id):
            raise ValueError(floor_id)
        changes: dict[str, Any] = {"level": level}
        if name:
            changes["name"] = name.strip()
        if icon is not None:
            changes["icon"] = icon or None
        floors.async_update(floor_id, **changes)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_accept_deviation(self, signature: str, accepted: bool) -> None:
        """Confirm a difference between plugins as intended, or report it again."""
        exchange = self.captain_connect.exchange
        if exchange is None:
            raise ValueError("Captain Connect")
        exchange.accept(signature, accepted)
        self.data["connect_accepted"] = exchange.accepted
        await self._async_changed()

    async def async_follow_house(self, on: bool, table: dict[str, str]) -> None:
        """Adopt the house mode of 3D Captain by itself, or stop doing so."""
        exchange = self.captain_connect.exchange
        if exchange is None:
            raise ValueError("Captain Connect")
        exchange.follower.configure(on, table)
        if not on:
            await connect31.release(self)

    def _merge_settings(self, base: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
        """Check changed settings and return the complete new set. Changes nothing."""
        merged = {**base}
        for key in DEFAULT_SETTINGS:
            if key not in changes:
                continue
            value = changes[key]
            default = DEFAULT_SETTINGS[key]
            if isinstance(default, bool):
                if (key == "captain_connect" or key.startswith("connect_")) and type(value) is not bool:
                    raise ValueError(key)
                value = bool(value)
            elif isinstance(default, str):
                value = "" if value is None else str(value).strip()
            elif key == "circuits":
                value = self._clean_circuits(value)
            elif key == "energy_meters":
                value = self._clean_meters(value)
            elif isinstance(default, list):
                value = [str(v) for v in (value or [])]
            elif isinstance(default, dict):
                if not isinstance(value, dict):
                    raise ValueError(key)
                value = self._clean_dashboard(value) if key == "dashboard" else self._clean_statistics(value) if key == "statistics" else self._clean_colors(value) if key == "colors" else self._clean_home(value) if key == "home" else dict(value)
            else:
                value = type(default)(value)
            merged[key] = value
        if merged["connect_mode"] not in connect.MODES:
            raise ValueError("connect_mode")
        if merged["connect_backup"] and not re.fullmatch(r"(weather|sensor)\.[a-z0-9_]+", merged["connect_backup"]):
            raise ValueError("connect_backup")
        if merged["min_temp"] >= merged["max_temp"] or merged["step"] <= 0:
            raise ValueError("settings")
        if merged["operation"] not in OPERATIONS or merged["season"] not in SEASONS or merged["window_action"] not in WINDOW_ACTIONS:
            raise ValueError("settings")
        if merged["theme"] not in THEMES:
            raise ValueError("theme")
        if merged["season_heat_below"] >= merged["season_cool_above"]:
            raise ValueError("season")
        presets = {}
        for key, value in {**PRESETS, **(merged.get("presets") or {})}.items():
            if key not in PRESETS:
                raise ValueError(key)
            value = round(float(value), 1)
            if not 5.0 <= value <= 30.0:
                raise ValueError(key)
            presets[key] = value
        merged["presets"] = presets
        if not 5.0 <= merged["boost_temp"] <= 30.0 or not 5 <= merged["boost_minutes"] <= 24 * 60:
            raise ValueError("boost")
        merged["presence_persons"] = self._clean_entities(merged["presence_persons"], PRESENCE_DOMAINS)
        if merged["flow_energy_type"] not in ENERGY_TYPES:
            raise ValueError(merged["flow_energy_type"])
        if merged["flow_heating_type"] not in HEATING_TYPES:
            raise ValueError(merged["flow_heating_type"])
        comps = {}
        for key, entity in (merged["flow_components"] or {}).items():
            if key not in FLOW_COMPONENTS or not isinstance(entity, str):
                raise ValueError(key)
            if entity:
                if "." not in entity:
                    raise ValueError(entity)
                comps[key] = entity
        merged["flow_components"] = comps
        for key in [k for k in DEFAULT_SETTINGS if k.startswith("flow_") and k.endswith("_entity")]:
            if merged[key] and "." not in merged[key]:
                raise ValueError(merged[key])
        outdoor = merged["outdoor_entity"]
        if outdoor and outdoor.split(".")[0] not in ("weather", "sensor", "input_number"):
            raise ValueError(outdoor)
        if merged["language"] not in LANGUAGES:
            raise ValueError(merged["language"])
        merged["energy_price"] = round(float(merged["energy_price"]), 4)
        if not 0.0 <= merged["energy_price"] <= 10.0:
            raise ValueError("energy_price")
        for key in ("energy_gas_factor", "energy_oil_factor"):
            merged[key] = round(float(merged[key]), 3)
            if not 0.1 <= merged[key] <= 50.0:
                raise ValueError(key)
        if merged["energy_price_entity"] and "." not in merged["energy_price_entity"]:
            raise ValueError(merged["energy_price_entity"])
        if merged["notify_service"] and not _NOTIFY_SERVICE.fullmatch(merged["notify_service"]):
            raise ValueError(merged["notify_service"])
        if any(level not in rules_mod.LEVELS for level in merged["notify_levels"]):
            raise ValueError("notify_levels")
        merged["energy_currency"] = str(merged["energy_currency"] or "€").strip()[:5] or "€"
        if merged["mould_building"] not in MOULD_BUILDINGS:
            raise ValueError("mould_building")
        merged["valve_protect_thermostats"] = self._clean_entities(merged["valve_protect_thermostats"], (CLIMATE_DOMAIN,))
        if (merged["valve_protect_day"] not in DAYS or not logic.TIME_RE.match(merged["valve_protect_time"])
                or not 3 <= merged["valve_protect_minutes"] <= 15
                or not all(1 <= merged[k] <= 12 for k in ("valve_protect_from", "valve_protect_to"))):
            raise ValueError("valve_protect")
        return merged

    async def async_save_settings(self, changes: dict[str, Any]) -> None:
        merged = self._merge_settings(self.settings, changes)
        if not merged["connect_learn"] or not merged["captain_connect"]:
            for rec in self.data.get("learning", {}).values():
                rec.pop("solar_start", None)
        history = self.data.setdefault("connect_history", {})
        for toggle, keys in (("connect_checks", ("issues", "since", "checked")),
                             ("connect_journal", ("last", "journal")),
                             ("connect_weekly", ("meter", "days", "sent"))):
            if not merged[toggle]:
                for key in keys:
                    history.pop(key, None)
        passive = ("connect_v3", "connect_thermal", "connect_geometry", "connect_light", "connect_modes",
                   "connect_test", "connect_solar", "connect_checks", "connect_weekly", "connect_journal", "connect_fallback",
                   "connect_backup", "captain_connect", "connect_predict", "connect_learn", "connect_dashboard", "connect_eco") + tuple(k for k in DEFAULT_SETTINGS if k.startswith("flow_")) + ("language", "outdoor_entity", "dashboard", "presets", "boost_temp", "boost_minutes", "circuits", "notify_service", "notify_levels", "notify_persistent") + tuple(k for k in DEFAULT_SETTINGS if k.startswith(("energy_", "mould_", "valve_")))
        engine_changed = any(merged[k] != self.settings.get(k) for k in DEFAULT_SETTINGS if k not in passive)
        solar_changed = any(merged[k] != self.settings.get(k) for k in (
            "captain_connect", "connect_predict", "connect_learn"))
        permissions_changed = any(merged[k] != self.settings.get(k) for k in (
            "connect_thermal", "connect_geometry", "connect_light", "connect_modes", "connect_v3", "connect_solar"))
        self.data["settings"] = merged
        if not self.captain_connect.shared or permissions_changed:
            self.captain_connect.clear_shared_rooms()
        self._watch_entities()
        if permissions_changed and merged["connect_solar"] and "solar" in self._reason.values():
            solar_changed = True
        if solar_changed and not engine_changed and not merged["connect_test"] and ("solar" in self._reason.values() or merged["connect_predict"]
                                                     or merged["connect_mode"] == "vacation"):
            await self.async_evaluate()
        await self._async_changed(reevaluate=set(self.data["thermostats"]) if engine_changed else None)

    @staticmethod
    def _clean_meters(value: Any) -> list[dict[str, Any]]:
        """Validate the list of further energy meters (1.7)."""
        if not isinstance(value, list) or len(value) > 50:
            raise ValueError("energy_meters")
        out: list[dict[str, Any]] = []
        ids: set[str] = set()
        for raw in value:
            if not isinstance(raw, dict):
                raise ValueError("energy_meters")
            name = str(raw.get("name") or "").strip()[:60]
            entity = str(raw.get("entity") or "").strip()
            kind = raw.get("kind") or "power"
            if not name or kind not in METER_KINDS or (entity and "." not in entity):
                raise ValueError("energy_meters")
            base = _slug(str(raw.get("id") or name)) or "zaehler"
            mid, n = base, 2
            while mid in ids:
                mid, n = f"{base}_{n}", n + 1
            ids.add(mid)
            out.append({"id": mid, "name": name, "kind": kind, "entity": entity, "area_id": raw.get("area_id") or None})
        return out

    @staticmethod
    def _clean_circuits(value: Any) -> list[dict[str, Any]]:
        """Heizkreise from the panel: names, room, type and entities."""
        if not isinstance(value, list) or len(value) > 100:
            raise ValueError("circuits")
        out: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in value:
            if not isinstance(item, dict):
                raise ValueError("circuits")
            name = str(item.get("name") or "").strip()[:60]
            if not name:
                raise ValueError("name")
            cid = str(item.get("id") or "").strip() or _slug(name) or "kreis"
            base, n = cid, 2
            while cid in seen:
                cid, n = f"{base}_{n}", n + 1
            seen.add(cid)
            ctype = str(item.get("type") or "floor")
            if ctype not in CIRCUIT_TYPES:
                raise ValueError(ctype)
            circuit = {"id": cid, "name": name, "area_id": str(item.get("area_id") or "") or None, "type": ctype}
            for key in CIRCUIT_ENTITY_KEYS:
                entity = str(item.get(key) or "").strip()
                if entity and "." not in entity:
                    raise ValueError(entity)
                circuit[key] = entity
            out.append(circuit)
        return out

    @staticmethod
    def _clean_home(value: dict[str, Any]) -> dict[str, Any]:
        """Start page: own title/subtitle and the widget layout from the editor."""
        out: dict[str, Any] = {
            "title": str(value.get("title") or "").strip()[:60],
            "subtitle": str(value.get("subtitle") or "").strip()[:140],
            "header_art": value.get("header_art") if value.get("header_art") in ("house", "flat", "none") else ("none" if value.get("header_art") is False else "house"),
        }
        if isinstance(value.get("widgets"), list):
            widgets, seen = [], set()
            for raw in value["widgets"][:40]:
                if not isinstance(raw, dict) or raw.get("type") not in HOME_WIDGETS:
                    continue
                wid = str(raw.get("id") or raw["type"])[:40]
                if wid in seen or not re.fullmatch(r"[A-Za-z0-9_\-]+", wid):
                    continue
                seen.add(wid)
                size = raw.get("size", 3)
                w = {
                    "id": wid,
                    "type": raw["type"],
                    "area": "side" if raw.get("area") == "side" else "main",
                    "size": size if size in (1, 2, 3) else 3,
                    "tall": bool(raw.get("tall", False)),
                    "min": bool(raw.get("min", False)),
                }
                if raw["type"] in ("note", "entities"):
                    w["title"] = str(raw.get("title") or "").strip()[:60]
                if raw["type"] == "note":
                    w["text"] = str(raw.get("text") or "")[:2000]
                if raw["type"] in ("entities", "trend"):
                    w["entities"] = [str(e) for e in (raw.get("entities") or []) if isinstance(e, str) and "." in e][:16]
                if raw["type"] == "trend":
                    w["title"] = str(raw.get("title") or "").strip()[:60]
                    w["hours"] = raw.get("hours") if raw.get("hours") in (6, 24, 48, 168) else 24
                    w["custom"] = bool(raw.get("custom", False))
                if raw["type"] == "kpis":
                    w["items"] = [str(i)[:20] for i in (raw.get("items") or []) if isinstance(i, str)][:8]
                widgets.append(w)
            out["widgets"] = widgets
        return out

    @staticmethod
    def _clean_colors(value: dict[str, Any]) -> dict[str, str]:
        """Own colours: only #rrggbb values for the known keys; empty means theme default."""
        out: dict[str, str] = {}
        for key in COLOR_KEYS:
            col = str(value.get(key) or "").strip().lower()
            if col:
                if not re.fullmatch(r"#[0-9a-f]{6}", col):
                    raise ValueError("colors")
                out[key] = col
        return out

    @staticmethod
    def _clean_statistics(value: dict[str, Any]) -> dict[str, Any]:
        """Statistik page: hidden key figures/charts, rooms in the indoor chart and own charts."""
        ent = re.compile(r"^[a-z_]+\.[a-z0-9_]+$")
        strs = lambda v, allowed=None, n=50: [str(x) for x in (v or []) if isinstance(x, str) and (allowed is None or x in allowed)][:n]  # noqa: E731
        charts = []
        for c in (value.get("charts") or [])[:20]:
            if not isinstance(c, dict):
                continue
            hours = int(c.get("hours") or 24)
            charts.append({
                "id": re.sub(r"[^a-z0-9]", "", str(c.get("id") or ""))[:20] or f"c{len(charts)}",
                "title": str(c.get("title") or "")[:80],
                "hours": hours if hours in STAT_HOURS else 24,
                "entities": [e for e in strs(c.get("entities"), n=8) if ent.match(e)],
            })
        rooms = value.get("rooms")
        return {
            "hidden_kpis": strs(value.get("hidden_kpis"), STAT_KPIS),
            "hidden_charts": strs(value.get("hidden_charts"), STAT_CHARTS),
            "rooms": None if rooms is None else [e for e in strs(rooms, n=20) if ent.match(e)],
            "charts": charts,
        }

    @staticmethod
    def _clean_dashboard(value: dict[str, Any]) -> dict[str, Any]:
        """Dashboard layout from the panel: item order, hidden rooms and look."""
        items = [str(i) for i in value.get("items") or [] if isinstance(i, str)][:100]
        hidden = [str(i) for i in value.get("hidden_rooms") or [] if isinstance(i, str)][:200]
        columns = str(value.get("columns", "auto"))
        return {
            "items": list(dict.fromkeys(items)),
            "hidden_rooms": list(dict.fromkeys(hidden)),
            "columns": columns if columns in ("auto", "1", "2", "3", "4", "5", "6") else "auto",
            "compact": bool(value.get("compact", False)),
            "show_curve": bool(value.get("show_curve", True)),
            "zones_side_by_side": bool(value.get("zones_side_by_side", True)),
        }

    # ----------------------------------------------------------------- backup (1.9)

    def export_backup(self) -> dict[str, Any]:
        return backup.export(self)

    def check_backup(self, file: Any) -> dict[str, Any]:
        return backup.check(self, file)[1]

    async def async_import_backup(self, file: Any) -> None:
        """Replace the setup by a checked file. The previous one is kept for one undo."""
        clean, _ = backup.check(self, file)
        previous = backup.export(self)
        await self._async_restore(clean)
        self.data["backup_undo"] = previous
        self.log_event("info", "Einstellungen aus einer Sicherung übernommen", "user")
        await self._async_restart()

    async def async_undo_import(self) -> None:
        if not self.data.get("backup_undo"):
            raise ValueError("backup_undo")
        clean, _ = backup.check(self, self.data["backup_undo"])
        await self._async_restore(clean)
        self.data["backup_undo"] = None
        self.log_event("info", "Vorherige Einstellungen wiederhergestellt", "user")
        await self._async_restart()

    async def _async_restore(self, clean: dict[str, Any]) -> None:
        await valve_care.finish_all(self)
        # Thermostats the file does not know keep their plan, new profiles start with the default one.
        kept = {eid: cfg for eid, cfg in self.data["thermostats"].items() if eid not in clean["thermostats"]}
        for cfg in kept.values():
            cfg["schedules"] = {p["id"]: cfg.get("schedules", {}).get(p["id"])
                                or copy.deepcopy(DEFAULT_SCHEDULES.get(p["id"], FALLBACK_SCHEDULE)) for p in clean["profiles"]}
        follow = {**(self.data.get("house_follow") or {}), **clean["house_follow"]}
        self.data.update({**clean, "thermostats": {**kept, **clean["thermostats"]}, "house_follow": follow, "override": None})

    async def _async_restart(self) -> None:
        """Load everything afresh, so rooms, switches, rules and Captain Connect use the new setup."""
        await self._async_save()
        self.hass.config_entries.async_schedule_reload(self.entry.entry_id)

    async def async_run_valve(self, entity_id: str) -> None:
        """Move one valve now, to try it out."""
        if self.data.get("valve_care", {}).get("runs"):
            raise ValueError("valve_running")
        await valve_care.start(self, entity_id, by_hand=True)
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)


    # ------------------------------------------------- 1.8: Eco/override, rules, events, users

    def room_activities(self) -> dict[str, str] | None:
        """What Light Captain reports the rooms are used for. None without a release."""
        return connect31.activities(self)

    def override(self, now: datetime | None = None) -> dict[str, Any] | None:
        """Global preset override set by a rule ({preset, temp, until, source}) or None."""
        ov = self.data.get("override")
        if not ov:
            return None
        until = dt_util.parse_datetime(str(ov.get("until") or "")) if ov.get("until") else None
        if until is not None and until <= (now or dt_util.now()):
            return None
        temp = self._presets().get(ov.get("preset"))
        if temp is None:
            return None
        return {"preset": ov["preset"], "temp": temp, "until": until.isoformat() if until else None, "source": ov.get("source")}

    def override_temp(self, now: datetime | None = None) -> float | None:
        ov = self.override(now)
        return ov["temp"] if ov else None

    def _presets(self) -> dict[str, float]:
        return {**PRESETS, **(self.settings.get("presets") or {})}

    async def async_set_override(self, preset: str | None, minutes: int = 0, source: str | None = None) -> None:
        if not preset or preset == "off":
            had = self.data.get("override") is not None
            self.data["override"] = None
            if had:
                self.log_event("info", "Vorgabe aufgehoben", source or "user")
        else:
            if preset not in PRESETS:
                raise ValueError(preset)
            until = (dt_util.now() + timedelta(minutes=minutes)).isoformat() if minutes else None
            self.data["override"] = {"preset": preset, "until": until, "source": source}
            self.log_event("info", f"Vorgabe „{preset}“ für alle Räume aktiv", source or "user")
        await self._async_changed(reevaluate=set(self.data["thermostats"]))

    # images -------------------------------------------------------------

    async def async_set_image(self, target: str, payload: str | None) -> None:
        """Store an own picture for the header or a room (payload None = back to the default picture)."""
        if not images.TARGET_RE.match(target):
            raise ValueError("target")
        folder = images.image_dir(self.hass)
        imgs = self.data["images"]
        old = imgs["header"] if target == "header" else imgs["rooms"].get(target.split(":", 1)[1])
        name = ""
        if payload:
            data, ext = images.decode(payload)
            name = images.file_name(target, ext)
            await self.hass.async_add_executor_job(images.write, folder, name, data)
        if target == "header":
            imgs["header"] = name
        elif name:
            imgs["rooms"][target.split(":", 1)[1]] = name
        else:
            imgs["rooms"].pop(target.split(":", 1)[1], None)
        await self.hass.async_add_executor_job(images.remove, folder, old)
        await self._async_changed()

    # events -------------------------------------------------------------

    def log_event(self, level: str, text: str, source: str = "system") -> None:
        """Add an entry to the event log and notify if configured."""
        events = self.data.setdefault("events", [])
        now = dt_util.now()
        eid = f"{int(now.timestamp() * 1000)}_{len(events)}"
        events.append({"id": eid, "ts": now.isoformat(), "level": level, "text": text, "source": source, "ack": level == "info"})
        del events[:-200]
        s = self.settings
        if level in (s.get("notify_levels") or []):
            service = str(s.get("notify_service") or "")
            if _NOTIFY_SERVICE.fullmatch(service):
                domain, name = service.split(".", 1)
                if self.hass.services.has_service(domain, name):
                    self.hass.async_create_task(
                        self.hass.services.async_call(domain, name, {"title": "Heating Captain", "message": text}, blocking=False)
                    )
            if s.get("notify_persistent"):
                self.hass.async_create_task(
                    self.hass.services.async_call(
                        "persistent_notification", "create", {"title": "Heating Captain", "message": text, "notification_id": f"heating_captain_{eid}"}, blocking=False
                    )
                )
        self.hass.async_create_task(self._async_save())
        async_dispatcher_send(self.hass, SIGNAL_UPDATED)

    async def async_ack_events(self, ids: list[str] | None) -> None:
        for e in self.data.get("events", []):
            if ids is None or e["id"] in ids:
                e["ack"] = True
        await self._async_changed()

    async def async_clear_events(self) -> None:
        self.data["events"] = []
        await self._async_changed()

    @callback
    def _check_offline(self) -> None:
        """Log thermostats that became unreachable or came back."""
        now_off = set()
        for eid, cfg in self.data["thermostats"].items():
            if not cfg.get("enabled", False):
                continue
            st = self.hass.states.get(eid)
            if st is None or st.state in (STATE_UNAVAILABLE, STATE_UNKNOWN):
                now_off.add(eid)
        if self._offline is not None:
            for eid in sorted(now_off - self._offline):
                self.log_event("warn", f"{self._friendly(eid)} ist nicht erreichbar", "device")
            for eid in sorted(self._offline - now_off):
                self.log_event("info", f"{self._friendly(eid)} ist wieder erreichbar", "device")
        self._offline = now_off

    def _friendly(self, entity_id: str) -> str:
        st = self.hass.states.get(entity_id)
        return str(st.attributes.get("friendly_name") or entity_id) if st else entity_id

    # rules ---------------------------------------------------------------

    async def async_save_rules(self, value: Any) -> None:
        rules = rules_mod.clean_rules(value, self.profile_ids, self.data.get("rules"))
        self.data["rules"] = rules
        # new or changed rules start unprimed so they do not fire on save
        self._rule_last = {r["id"]: None for r in rules}
        self._watch_entities()
        await self._async_changed()
        await self.async_evaluate_rules()

    async def async_evaluate_rules(self) -> None:
        """Fire every enabled rule whose trigger just became true and whose conditions hold."""
        rules = [r for r in self.data.get("rules", []) if r.get("enabled", True)]
        if not rules:
            return
        now = dt_util.now()
        presence = self.presence(now)
        for rule in rules:
            last = self._rule_last.get(rule["id"])
            cur = rules_mod.trigger_active(self, rule["trigger"], now, last, presence)
            if cur is None:
                continue
            self._rule_last[rule["id"]] = cur
            if not cur or last is not False:
                # first evaluation only primes (no firing after restart or save)
                continue
            if all(rules_mod.condition_ok(self, c, now, presence) for c in rule.get("conditions", [])):
                await self.async_run_rule(rule["id"])

    async def async_run_rule(self, rule_id: str) -> None:
        rule = next((r for r in self.data.get("rules", []) if r["id"] == rule_id), None)
        if rule is None:
            raise ValueError(rule_id)
        source = f"rule:{rule['id']}"
        errors = []
        for action in rule["actions"]:
            try:
                await self._async_rule_action(action, source)
            except (ValueError, KeyError) as err:
                errors.append(str(err))
        rule["last_run"] = dt_util.now().isoformat()
        if errors:
            self.log_event("error", f"Regel „{rule['name']}“: Aktion fehlgeschlagen ({', '.join(errors)})", source)
        else:
            self.log_event("info", f"Regel „{rule['name']}“ ausgeführt", source)
        await self._async_changed()

    async def _async_rule_action(self, action: dict[str, Any], source: str) -> None:
        t = action["type"]
        if t == "set_profile":
            await self.async_set_active_profile(action["profile"])
        elif t == "set_global_mode":
            await self.async_set_global_mode(action["mode"])
        elif t == "override":
            await self.async_set_override(action["preset"], action.get("minutes", 0), source)
        elif t == "room_mode":
            area = action.get("area_id")
            areas = [area] if area else sorted({self.area_of(e) for e in self.data["thermostats"]}, key=lambda a: a or "")
            for a in areas:
                if action["mode"] in ("off", "on"):
                    await self.async_save_room_options(a, {"off": action["mode"] == "off"})
                else:
                    await self.async_set_room_mode(a, action["mode"])
        elif t == "room_boost":
            area = action.get("area_id")
            areas = [area] if area else sorted({self.area_of(e) for e in self.data["thermostats"]}, key=lambda a: a or "")
            for a in areas:
                await self.async_save_room_options(a, {"boost_minutes": action["minutes"], "boost_temp": action.get("temp")})
        elif t == "set_season":
            await self.async_set_season(action["season"])
        elif t == "notify":
            self.log_event(action["level"], action["text"], source)

    # users ---------------------------------------------------------------

    async def async_refresh_users(self) -> None:
        try:
            users = await self.hass.auth.async_get_users()
        except Exception:  # noqa: BLE001 - auth not available in some test setups
            users = []
        self._users = sorted(
            (
                {"id": u.id, "name": u.name or u.id, "is_admin": u.is_admin, "is_owner": u.is_owner, "default_role": self._default_role(u.is_admin or u.is_owner, [g.id for g in u.groups])}
                for u in users
                if not u.system_generated and u.is_active
            ),
            key=lambda u: u["name"].lower(),
        )

    def role_of(self, user) -> str:
        """Heating Captain role of a HA user: admin, user or readonly."""
        if user is None or getattr(user, "is_owner", False):
            return "admin"
        stored = self.data.get("users", {}).get(user.id)
        if stored in rules_mod.ROLES:
            return stored
        return self._default_role(user.is_admin, [g.id for g in getattr(user, "groups", [])])

    @staticmethod
    def _default_role(is_admin: bool, groups: list[str]) -> str:
        if is_admin:
            return "admin"
        return "readonly" if "system-read-only" in groups else "user"

    async def async_save_users(self, roles: dict[str, str]) -> None:
        clean = {}
        owners = {u["id"] for u in self._users if u["is_owner"]}
        for uid, role in (roles or {}).items():
            if role not in rules_mod.ROLES:
                raise ValueError(role)
            if uid in owners and role != "admin":
                raise ValueError("owner")
            clean[str(uid)] = role
        self.data["users"] = clean
        await self.async_refresh_users()
        await self._async_changed()

    def snapshot(self, user) -> dict[str, Any]:
        """Everything the panel and the card need."""
        now = dt_util.now()
        areas = sorted(
            ({"area_id": a.id, "name": a.name, "icon": a.icon, "floor_id": a.floor_id} for a in ar.async_get(self.hass).async_list_areas()),
            key=lambda a: a["name"].lower(),
        )
        thermostats = []
        existing = set(self.climate_entities())
        for entity_id, cfg in sorted(self.data["thermostats"].items()):
            if entity_id not in existing:
                continue
            thermostats.append(
                {
                    **self.status(entity_id, now),
                    "insight": self._insight(entity_id, now),
                    "solar": self._solar_summary(entity_id),
                    "contacts": self.window_sensors(entity_id),
                    "valve_care": valve_care.snapshot(self, entity_id),
                    "ha_area_id": self.ha_area(entity_id),
                    "area_override": cfg.get("area_id"),
                    "schedules": {pid: self.week_for(entity_id, pid) for pid in self.profile_ids},
                }
            )
        rooms = {}
        for area in [*(a["area_id"] for a in areas), None]:
            key = area or "_none"
            cfg = self.room_cfg(area)
            rooms[key] = {
                "mode": self.room_mode(area),
                "profile_override": cfg.get("profile"),
                "profile": self.room_profile(area),
                "off": bool(cfg.get("off", False)),
                "min_temp": cfg.get("min_temp"),
                "max_temp": cfg.get("max_temp"),
                "boost": self.room_boost(area, now),
                "humidity_entity": cfg.get("humidity_entity") or "",
                "mould": mould.snapshot(self, area),
            }
        known_areas = {a["area_id"] for a in areas}
        floors = sorted(
            (
                {"floor_id": f.floor_id, "name": f.name, "level": f.level, "icon": f.icon}
                for f in fr.async_get(self.hass).async_list_floors()
            ),
            key=lambda f: (f["level"] if f["level"] is not None else 99, f["name"].lower()),
        )
        zones = [
            {
                "id": z["id"],
                "name": z["name"],
                "icon": z.get("icon"),
                "areas": [a for a in z["areas"] if a in known_areas],
                "mode": self.zone_mode(z["id"]),
                "profile": self.zone_profile(z["id"]),
                "windows": list(z.get("windows") or []),
                "presence": z.get("presence", True),
                "window_action": z.get("window_action", ""),
            }
            for z in self.data["zones"]
        ]
        partners = [connect.legacy_diagnostics(info) for info in self.captain_connections_status()]
        return {
            "version": VERSION,
            "global_mode": self.data["global_mode"],
            "active_profile": self.data["active_profile"],
            "profiles": self.data["profiles"],
            "connections": partners,
            "connect_report": connect.snapshot(self, partners),
            "connect_network": self.captain_connect.network if user and self.role_of(user) == "admin" else [],
            "connect_deviations": self.captain_connect.deviations if user and self.role_of(user) == "admin" else [],
            "connect_follow": self.captain_connect.exchange.follower.state()
            if self.captain_connect.exchange and user and self.role_of(user) == "admin" else None,
            "connect_analysis": self.captain_connect.analysis if user and self.role_of(user) == "admin" else [],
            "settings": self.settings,
            "areas": areas,
            "rooms": rooms,
            "thermostats": thermostats,
            "zones": zones,
            "floors": floors,
            "season": self.season(),
            "outdoor_temperature": self.outdoor_temperature(),
            "presence": self.presence(now),
            "override": self.override(now),
            "rules": self.data.get("rules", []),
            "events": self.data.get("events", [])[-100:],
            "images": self.data["images"],
            "backup_undo": bool(self.data.get("backup_undo")),
            "role": self.role_of(user),
            "users": [
                {**u, "role": "admin" if u["is_owner"] else self.data.get("users", {}).get(u["id"]) or u["default_role"]}
                for u in self._users
            ] if user and user.is_admin else [],
            "now": now.isoformat(),
        }
