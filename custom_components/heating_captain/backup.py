"""Save the settings as a file and read them back. Everything is checked before anything is changed."""

from __future__ import annotations

import copy
import re
from typing import Any

from homeassistant.helpers import area_registry as ar
from homeassistant.util import dt as dt_util

from . import rules
from .const import DEFAULT_SETTINGS, MODES, VERSION, WINDOW_ACTIONS

FORMAT, FORMAT_VERSION = "heating_captain_backup", 1
_ID = re.compile(r"[A-Za-z0-9_\-]{1,60}")
_CONTACTS = ("binary_sensor", "input_boolean", "switch", "cover", "sensor")
_THERMOSTAT = ("enabled", "area_id", "schedules", "offset", "windows", "cooling", "cool_temp", "valve_entity")
_ROOM = ("mode", "profile", "off", "min_temp", "max_temp", "humidity_entity")


def export(hub) -> dict[str, Any]:
    """The setup without pictures, roles, event log, learned values and anything only valid right now."""
    data = hub.data
    follow = data.get("house_follow") or {}
    areas = {a.id: a.name for a in ar.async_get(hub.hass).async_list_areas()}
    return copy.deepcopy({
        "format": FORMAT, "format_version": FORMAT_VERSION, "app_version": VERSION, "created": dt_util.now().isoformat(),
        "names": {"areas": areas, "thermostats": {eid: hub._friendly(eid) for eid in data["thermostats"]}},
        "data": {
            "global_mode": data["global_mode"], "active_profile": data["active_profile"], "profiles": data["profiles"],
            "settings": data["settings"],
            "rooms": {key: {k: room[k] for k in _ROOM if k in room} for key, room in data["rooms"].items()},
            "thermostats": {eid: {k: cfg[k] for k in _THERMOSTAT if k in cfg} for eid, cfg in data["thermostats"].items()},
            "zones": data["zones"],
            "rules": [{k: v for k, v in rule.items() if k != "last_run"} for rule in data.get("rules", [])],
            "house_follow": {"on": follow.get("on") is True, "map": follow.get("map") or {}},
        }})


def _need(ok: Any, what: str) -> None:
    if not ok:
        raise ValueError(f"backup: {what}")


def _items(value: Any, what: str, kind: type, limit: int):
    _need(isinstance(value, kind) and len(value) <= limit, what)
    return value


def _name(value: Any, what: str) -> str:
    text = str(value or "").strip()[:40]
    _need(text, what)
    return text


def _icon(value: Any) -> str | None:
    return value if isinstance(value, str) and re.fullmatch(r"[a-z0-9]+:[a-z0-9\-]+", value) else None


def check(hub, file: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """Validate a file. Returns the clean data and a summary for the user. Changes nothing."""
    if not isinstance(file, dict) or file.get("format") != FORMAT or not isinstance(file.get("data"), dict):
        raise ValueError("backup_format")
    if type(file.get("format_version")) is not int or file["format_version"] > FORMAT_VERSION:
        raise ValueError("backup_version")
    raw = file["data"]
    try:
        clean, missing_rooms, missing = _clean(hub, raw)
    except ValueError:
        raise
    except (TypeError, KeyError, AttributeError, OverflowError) as err:
        raise ValueError(f"backup: {err}") from err
    names = file.get("names") if isinstance(file.get("names"), dict) else {}

    def label(kind, key):
        table = names.get(kind)
        return str(table.get(key) or key)[:80] if isinstance(table, dict) else key

    summary = {
        "created": str(file.get("created") or "")[:40], "app_version": str(file.get("app_version") or "")[:20],
        "profiles": [p["name"] for p in clean["profiles"]],
        "thermostats": sorted(hub._friendly(eid) for eid in clean["thermostats"]),
        "controlled": sum(1 for cfg in clean["thermostats"].values() if cfg.get("enabled")),
        "zones": len(clean["zones"]), "rules": len(clean["rules"]), "automatic": clean["global_mode"] == "auto",
        "missing": sorted(label("thermostats", eid) for eid in missing),
        "missing_rooms": sorted(label("areas", area) for area in missing_rooms),
    }
    return clean, summary


def _clean(hub, raw):
    known = ar.async_get(hub.hass).async_get_area
    missing_rooms: set[str] = set()

    def area(value):
        if not value:
            return None
        if known(value):
            return value
        missing_rooms.add(str(value))
        return None

    profiles, ids = [], []
    for item in _items(raw.get("profiles"), "profiles", list, 50):
        pid = item.get("id")
        _need(isinstance(pid, str) and _ID.fullmatch(pid) and pid not in ids, "profiles")
        ids.append(pid)
        profiles.append({"id": pid, "name": _name(item.get("name"), "profiles"), "icon": _icon(item.get("icon")) or "mdi:thermometer"})
    _need(profiles and raw.get("active_profile") in ids, "active_profile")
    _need(raw.get("global_mode") in MODES, "global_mode")
    # Defaults stay as they are, so a file saved here comes back exactly the same.
    changed = {k: v for k, v in _items(raw.get("settings"), "settings", dict, 500).items() if v != DEFAULT_SETTINGS.get(k)}
    settings = hub._merge_settings(copy.deepcopy(DEFAULT_SETTINGS), changed)

    # An empty list means every room, so forget rooms that do not exist here.
    settings["mould_rooms"] = [a for a in settings["mould_rooms"] if area(a)]

    thermostats, missing = {}, []
    for eid, cfg in _items(raw.get("thermostats"), "thermostats", dict, 500).items():
        if eid not in hub.data["thermostats"]:
            missing.append(str(eid))
            continue
        changes = {k: cfg[k] for k in _THERMOSTAT if k in cfg}
        changes["area_id"] = area(changes.get("area_id"))
        thermostats[eid] = hub._clean_thermostat({"enabled": False, "area_id": None, "schedules": {}}, changes, settings, ids)

    rooms = {}
    for key, room in _items(raw.get("rooms"), "rooms", dict, 500).items():
        if key != "_none" and not area(key):
            continue
        item = {k: room[k] for k in _ROOM if room.get(k) is not None}
        _need(item.get("mode", "auto") in MODES and item.get("profile", ids[0]) in ids, "rooms")
        rooms[key] = hub._clean_room({k: item[k] for k in ("mode", "profile") if k in item}, {
            k: item[k] for k in ("off", "min_temp", "max_temp", "humidity_entity") if k in item})

    zones, seen, used = [], set(), set()
    for zone in _items(raw.get("zones"), "zones", list, 100):
        zid, action = zone.get("id"), zone.get("window_action") or ""
        _need(isinstance(zid, str) and _ID.fullmatch(zid) and zid not in seen, "zones")
        _need(action in ("", *WINDOW_ACTIONS), "zones")
        seen.add(zid)
        areas = [a for a in dict.fromkeys(map(area, zone.get("areas") or [])) if a and a not in used]
        used.update(areas)
        item = {"id": zid, "name": _name(zone.get("name"), "zones"), "icon": _icon(zone.get("icon")) or "mdi:home-group", "areas": areas}
        if "windows" in zone:
            item["windows"] = hub._clean_entities(zone["windows"], _CONTACTS)
        if "presence" in zone:
            item["presence"] = bool(zone["presence"])
        if "window_action" in zone:
            item["window_action"] = action
        zones.append(item)

    follow = raw.get("house_follow") if isinstance(raw.get("house_follow"), dict) else {}
    table = follow.get("map") if isinstance(follow.get("map"), dict) else {}
    clean = {
        "global_mode": raw["global_mode"], "active_profile": raw["active_profile"], "profiles": profiles, "settings": settings,
        "thermostats": thermostats, "rooms": rooms, "zones": zones, "rules": rules.clean_rules(raw.get("rules") or [], ids),
        "house_follow": {"on": follow.get("on") is True,
                         "map": {k: v for k, v in table.items() if isinstance(k, str) and isinstance(v, str)}},
    }
    return clean, missing_rooms, missing
