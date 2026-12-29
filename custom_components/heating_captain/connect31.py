"""Captain Connect 3.1 for Heating Captain: what this plugin shares and what it reads.

The format itself lives in captain_contract.py. Grants stay exactly as in 3.0.
"""

from datetime import datetime

from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from . import captain_contract as contract, captain_exchange, connect, partner_data, thermal, valve_care
from .const import DOMAIN, PRESETS


def _target(hub, eid, state, unit):
    """The setpoint without a temporary solar setback, so partners do not chase it."""
    raw = state.attributes.get("temperature")
    if run := valve_care.run_of(hub, eid):
        return contract.celsius(run["temp"], unit)
    if hub._reason.get(eid) == "solar" and hub._applied.get(eid) == ("heat", raw):
        raw = hub._solar_baseline.get(eid, raw)
    return contract.celsius(raw, unit)


def _advice(hub, eid, readings):
    """"hold" asks partners not to derive anything from this thermostat right now."""
    if hub.captain_climate(eid) is None:
        return "hold"
    if hub.settings.get("connect_thermal") is not True:
        return None
    demand = readings["heating.demand"][0]
    delta = readings["heating.target"][0]["deviation"]["value"]
    if demand["shade"]["value"] and delta is not None and delta >= 0:
        return "shade"
    return "gain" if demand["solar_gain"]["value"] else None


# The house modes each default profile is right for. Absence without a profile change is normal here,
# presence control lowers the temperature. Nobody knows what a self-made profile is meant for.
PROFILES = {
    "komfort": ("home", "vacation_home", "guests", "away"),
    "homeoffice": ("homeoffice", "away"),
    "urlaub": ("vacation_away",),
}


def house(hub):
    """The active profile. Profiles of single rooms and manual changes do not count."""
    if hub.settings.get("connect_modes") is not True:
        return None
    profile = hub.data["active_profile"]
    exchange = hub.captain_connect.exchange
    follower = exchange and exchange.follower
    report = follower.report() if follower else dict(fits=PROFILES.get(profile), follows=False)
    if hub.settings.get("connect_test"):
        # A test run changes nothing, so 3D Captain must not offer it.
        report["follows"] = False
    if plan := homecoming(hub, hub.presence()):
        report.update(until=contract.utc(plan[0]), start=hub.return_start(plan[0]))
    else:
        report["until"] = None
    return contract.house(profile, name=hub.profile_name(profile), **report)


def holiday_home(hub):
    """The residents are off work but at home, so Monday to Friday may use the plan of the weekend.

    3D Captain decides if it knows that nobody is there. Otherwise the choice there or in Shutter Captain counts.
    """
    s = hub.settings
    if not (s.get("captain_connect") and s.get("connect_holiday_week")) or s.get("connect_test"):
        return False
    houses = {h["plugin_id"]: h for h in getattr(hub.captain_connect.exchange, "houses", None) or ()}
    base = (houses.get(contract.HOUSE) or {}).get("base")
    if base in ("away", "vacation_away"):
        return False
    return base == "vacation_home" or (houses.get("shutter_captain") or {}).get("mode") == "vacation_home"


# --- Following the house mode: an own profile, or an own preset for all rooms while the mode lasts

SOURCE = "Hausmodus"
DEFAULTS = dict(home="profile:komfort", vacation_home="profile:komfort", guests="profile:komfort",
                homeoffice="profile:homeoffice", vacation_away="profile:urlaub", away="preset:away")


async def release(hub):
    """End the preset of an earlier house mode. A preset somebody else set stays."""
    if (hub.data.get("override") or {}).get("source") == SOURCE:
        await hub.async_set_override(None, source=SOURCE)


def follower(hub, stored, save):
    def valid(action):
        kind, _, key = action.partition(":")
        return kind == "profile" and key in hub.profile_ids or kind == "preset" and key in PRESETS

    def matches(action):
        kind, _, key = action.partition(":")
        if kind == "preset":
            return (hub.override() or {}).get("preset") == key
        return key == hub.data["active_profile"] and (hub.data.get("override") or {}).get("source") != SOURCE

    async def apply(action, confirmed):
        if hub.settings.get("connect_test"):
            return
        await release(hub)
        kind, _, key = action.partition(":")
        if kind == "profile" and key != hub.data["active_profile"]:
            await hub.async_set_active_profile(key)
        elif kind == "preset" and (confirmed or not hub.override()):
            await hub.async_set_override(key, source=SOURCE)

    return captain_exchange.Follower(hub.hass, stored, defaults=DEFAULTS, valid=valid, matches=matches,
                                     fits=lambda: PROFILES.get(hub.data["active_profile"]), apply=apply, save=save)


def homecoming(hub, presence):
    """(time of the return, what counts here afterwards) while the house waits for its residents, else None.

    It counts when Heating Captain adopted the vacation of 3D Captain, or lowers for the one of Shutter Captain.
    A preset somebody else set for all rooms stays as it is and is never heated against.
    """
    follower = getattr(hub.captain_connect.exchange, "follower", None)
    chosen = follower and follower.chosen
    if not chosen or not chosen.get("until") or hub.settings.get("connect_test"):
        return None
    if hub.override() and (hub.data.get("override") or {}).get("source") != SOURCE:
        return None
    if follower.until and follower.action(chosen["mode"], chosen["base"]) != contract.KEEP:
        home = contract.back_home(chosen["modes"]) or dict(id="home", base="home")
        action = follower.action(home["id"], home["base"])
    elif presence.get("shared_vacation"):
        action = contract.KEEP
    else:
        return None
    return dt_util.as_local(datetime.fromisoformat(chosen["until"])), action


def sleeping(hub):
    """The house sleeps while the preset "nacht" is set for all rooms, by hand, by a rule or by the house mode."""
    return (hub.override() or {}).get("preset") == "nacht"


def activities(hub):
    """Room to kind of activity as shared by Light Captain, or None while nothing may or can be read."""
    if not all(hub.settings.get(k) is True for k in ("captain_connect", "connect_thermal", "connect_light")):
        return None
    found = None
    for entry in hub.hass.config_entries.async_entries("light_captain"):
        try:
            values, _, _ = captain_exchange.read_partner(entry)
        except Exception:  # A broken partner must never stop the rules.
            continue
        if not values:
            continue
        found = found or {}
        found.update({v["area_id"]: v["value"] for v in values
                      if v["field"] == "room.activity" and contract.usable(v, contract.CONTROL_AGE)})
    return found


def snapshot(adapter, area_id=None):
    hub = adapter.hub
    accepted = adapter.exchange.accepted if adapter.exchange else ()
    out = contract.Builder(DOMAIN, hub.entry.entry_id, accepted, house(hub) if adapter.shared else None)
    if not adapter.shared:
        return out.result()
    detailed = hub.settings.get("connect_thermal") is True
    now = dt_util.now()
    outside = connect.outdoor(hub)[1] if detailed else None
    once = set()
    for src, state, cfg in adapter.thermostats(area_id):
        eid, area = src["entity_id"], src["area_id"]
        source = {k: src[k] for k in ("entity_id", "entity_registry_id", "device_id")}
        readings = {}
        thermal.thermostat(hub, src, state, cfg, now, readings)
        temperature = readings["room.temperature"][0]["temperature"]
        demand = readings["heating.demand"][0]
        when = temperature["observed_at"]
        live = state is not None and state.state not in ("unknown", "unavailable")
        advice = _advice(hub, eid, readings)

        def calculated(field, value):
            return contract.make(field, value, "calculated", when, **source)

        # A setpoint is valid until it changes. A measurement is only as young as its last report.
        out.add(area, src["floor_id"],
                contract.make("device.area", area, "configured", **source),
                contract.make("room.temperature", contract.celsius(temperature["value"], temperature["unit"]),
                              "measured", when, **source),
                contract.make("heating.target",
                              _target(hub, eid, state, readings["heating.target"][0]["reported"]["unit"]
                                      or temperature["unit"]) if live else None,
                              "requested", **source),
                calculated("heating.demand", demand["heating"]["value"]),
                advice and contract.make("shutter.recommendation", advice, "requested", **source))
        if not detailed:
            continue
        humidity = readings["room.climate"][0]["humidity"]
        out.add(area, src["floor_id"],
                calculated("cooling.demand", demand["cooling"]["value"]),
                contract.make("heating.eco", readings["heating.control"][0]["eco"]["value"], "configured", **source),
                humidity["value"] is not None and contract.make(
                    "room.humidity", humidity["value"], "measured", humidity["observed_at"], **source))
        for item in readings.get("window.state", ()):
            contact = item["source"]["contact_id"]
            if (area, contact) in once:
                continue
            once.add((area, contact))
            sensor = hub.hass.states.get(contact)
            text = str(sensor.state).lower() if sensor else None
            entry = er.async_get(hub.hass).async_get(contact)
            out.add(area, src["floor_id"], contract.make(
                "window.contact", {"on": "open", "open": "open", "off": "closed", "closed": "closed"}.get(text),
                "measured", contract.utc(), entity_id=contact, entity_registry_id=entry.id if entry else None,
                device_id=entry.device_id if entry else None))
        if (area, "house") in once:
            continue
        once.add((area, "house"))
        outdoor = readings["room.climate"][0]["outdoor"]
        if outside:
            out.add(area, src["floor_id"], contract.make(
                "outdoor.temperature", outdoor["value"], "measured", outdoor["observed_at"], entity_id=outside))
        if hub.settings.get("connect_modes") is True:
            vacation = readings["building.mode"][0]["vacation"]["value"]
            out.add(area, src["floor_id"], contract.make("building.vacation", vacation, "calculated"))
            out.add(area, src["floor_id"], contract.make("building.sleep", sleeping(hub), "calculated"))
    return out.result()


# --- Reading: 3.1 field to the names used by thermal.py and the panel

NAMES = {
    "shutter_captain": {"shutter.position": "position", "shutter.shading": "shade", "window.azimuth": "orientation",
                        "building.vacation": "vacation"},
    "fab3d": {"room.floor_area": "area", "room.height": "height", "window.area": "window_area",
              "window.azimuth": "orientation"},
    "light_captain": {"room.occupancy": "occupancy", "room.activity": "activity", "building.vacation": "vacation",
                      "energy.power": "lighting_power", "energy.consumption": "lighting_energy"},
}


def describe(adapter, entry, row, control=False):
    """Fill the partner row. A single bad value is listed, all others stay usable."""
    values, issues, _ = captain_exchange.read_partner(entry)
    settings = adapter.hub.settings
    names = NAMES.get(entry.domain, {})
    allowed = settings.get(partner_data.SPECS[entry.domain][0]) if entry.domain in partner_data.SPECS else False
    areas, entities = ar.async_get(adapter.hass), er.async_get(adapter.hass)
    limit = contract.CONTROL_AGE if control else contract.DISPLAY_AGE
    rooms, problems = {}, []
    for item in values:
        area, source = item["area_id"], item["source"]
        eid = source["entity_id"]
        if not areas.async_get_area(area):
            problems.append(["unknown_area", area])
            continue
        room = rooms.setdefault(area, dict(area_id=area, devices=set(), inputs={}))
        if eid:
            known = entities.async_get(eid)
            if (known.id if known else None) != source["entity_registry_id"] and source["entity_registry_id"]:
                problems.append(["unknown_entity", eid])
                continue
            room["devices"].add(eid)
        if item["quality"] != "ok":
            problems.append([item["quality"], eid or area, item["field"]])
            continue
        name = names.get(item["field"])
        if (not name or not allowed or not contract.usable(item, limit)
                or (name == "vacation" and not settings.get("connect_modes"))
                or (name in ("position", "lighting_power") and item["kind"] != "measured")):
            continue
        room["inputs"].setdefault(eid or source["object_id"] or area, {})[name] = item["value"]
    for problem, field in issues:
        if problem != "unknown_field":
            problems.append(["invalid", field or "–"])
    row.update(
        connect_version=contract.VERSION, status="limited" if problems else "connected",
        capabilities=sorted({v["field"] for v in values}),
        issues=[list(p) for p in dict.fromkeys(map(tuple, problems))][:100],
        rooms=[{"area_id": r["area_id"], "devices": sorted(r["devices"]),
                **({"inputs": r["inputs"]} if r["inputs"] else {})} for r in rooms.values()],
        last=contract.utc(),
    )
