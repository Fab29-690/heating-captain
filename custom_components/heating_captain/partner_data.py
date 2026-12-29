"""Validate nested Captain 3.0 messages and select explicitly supported fields."""

import re

from . import contract_v3 as wire

# Values are canonical units and plausible bounds. None denotes a Boolean.
GEOMETRY = {
    "area": ("m²", 0, 1e6), "volume": ("m³", 0, 1e8), "height": ("m", 0, 1000),
    "wall_area": ("m²", 0, 1e6), "window_area": ("m²", 0, 1e6),
    "orientation": ("°", 0, 360), "wall_u": ("W/(m²·K)", 0, 50),
    "window_u": ("W/(m²·K)", 0, 50), "transmittance": ("1", 0, 1),
    "irradiance": ("W/m²", 0, 2000), "material": str, "insulation": str,
    "flooring": str, "radiator_position": str, "floor_zones": str, "adjacent": str,
}
SHUTTER = {"position": ("%", 0, 100), "tilt": ("°", -180, 180), "state": str, "shade": None,
           "sun_protection": None, "window_id": str, "night_shade": None, "vacation": None}
LIGHT = {"occupancy": None, "presence": None, "sleep": None, "homeoffice": None,
         "comfort": None, "vacation": None, "mode": str, "lighting_energy": ("kWh", 0, 1e12),
         "lighting_power": ("W", 0, 1e6)}
SPECS = {
    "shutter_captain": ("connect_thermal", {"shutter.state", "building.mode"}, SHUTTER),
    "captain_3d": ("connect_geometry", {"room.geometry", "window.geometry"}, GEOMETRY),
    "light_captain": ("connect_light", {"building.mode", "room.occupancy", "lighting.state",
                                         "energy.power", "energy.consumption"}, LIGHT),
}


SPECS["fab3d"] = SPECS["captain_3d"]


def normalize(snapshot, info, entry_id):
    """Return canonical flat samples for validation, preserving named fields for the reader."""
    wire.require(snapshot.get("config_entry_id", entry_id) == entry_id)
    wire.require(isinstance(snapshot["rooms"], list))
    rooms = []
    for room in snapshot["rooms"]:
        caps = {}
        for key, items in room["capabilities"].items():
            wire.require(isinstance(items, list) and items)
            rows = caps[key] = []
            for item in items:
                src = item["source"]
                wire.require(isinstance(src, dict))
                if "measured_at" in item:
                    field = item.get("field") or {"room.geometry":"area", "window.geometry":"window_area",
                             "energy.consumption":"lighting_energy", "energy.power":"lighting_power"}.get(
                                 key, key.split(".")[-1])
                    sample = dict(item, field=field)
                    if "field" in item:  # Unpacked by connect_compat, which leaves optional references out.
                        sample["source"] = dict(floor_id=room["floor_id"], entity_registry_id=None) | src
                    if (key, item["unit"]) in (("room.occupancy","boolean"), ("building.mode","state")):
                        sample["unit"] = None
                    rows.append(sample)
                    continue
                wire.require(len(item) >= 2)
                for name, value in item.items():
                    if name == "source":
                        continue
                    wire.require(re.fullmatch(r"[a-z][a-z0-9_]{0,63}", name))
                    wire.require(set(value) == {"value", "unit", "observed_at", "quality", "kind"})
                    source = dict(plugin_id=info["plugin_id"], config_entry_id=entry_id,
                                  floor_id=room["floor_id"], entity_registry_id=None)
                    source.update(src)
                    rows.append(dict(value, source=source, field=name, measured_at=value["observed_at"]))
        rooms.append(dict(room, capabilities=caps))
    result = dict(snapshot, rooms=rooms)
    wire.validate_snapshot(result, info, entry_id)
    return result


def select(domain, cap, sample, settings):
    if domain not in SPECS:
        return None
    flag, allowed, fields = SPECS[domain]
    name = sample["field"]
    if (not settings.get(flag) or cap not in allowed or name not in fields
            or sample["quality"] != "ok" or wire.age(sample["measured_at"]) > 3600
            or sample["kind"] == "requested"):
        return None
    if cap == "building.mode" and not settings.get("connect_modes"):
        return None
    value, unit, spec = sample["value"], sample["unit"], fields[name]
    if spec is str:
        wire.require(isinstance(value, str) and unit is None)
    elif spec is None:
        wire.require(isinstance(value, bool) and unit is None)
    else:
        wire.require(wire.number(value) and unit == spec[0] and spec[1] <= value <= spec[2])
    if name in ("lighting_power", "position", "irradiance") and sample["kind"] != "measured":
        return None
    return value
