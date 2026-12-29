"""Captain Connect 3.1. One format, one reader and one comparison for every Captain plugin.

This file is identical in all plugins. Change it in all of them or in none.
Pure Python without Home Assistant imports, network access or device commands.
"""

from __future__ import annotations

from datetime import UTC, datetime
from hashlib import sha256
import json
import math
import re

VERSION = "3.1"
DISPLAY_AGE = 3600
CONTROL_AGE = 1800
MAX_ITEMS = 20000

# Reporting order for hints in Home Assistant. The first loaded plugin speaks for all.
PLUGINS = ("shutter_captain", "heating_captain", "light_captain", "fab3d")
HOME_ASSISTANT = "home_assistant"

KINDS = ("measured", "calculated", "estimated", "requested", "configured")
QUALITIES = ("ok", "stale", "unavailable")
STATUSES = ("connected", "permission_required", "limited", "not_loaded", "error")
SOURCE = ("entity_id", "entity_registry_id", "device_id", "object_id")

AREA = re.compile(r"[A-Za-z0-9_-]{1,128}")
ENTITY = re.compile(r"[a-z0-9_]{1,64}\.[a-z0-9_]{1,190}")
OBJECT = re.compile(r"[A-Za-z0-9._:-]{1,128}")
TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?\+00:00")
ACTIVITIES = ("work", "read", "cook", "tv", "dine", "relax", "sleep", "clean", "guests")

# field: (unit, type). A type is a numeric range, a tuple of words, bool or a pattern.
FIELDS = {
    "room.temperature": ("°C", (-80, 100)),
    "room.humidity": ("%", (0, 100)),
    "room.occupancy": (None, bool),
    # What a room is used for right now, chosen or detected by Light Captain.
    "room.activity": (None, ACTIVITIES),
    "room.illuminance": ("lx", (0, 1e6)),
    "room.floor_area": ("m²", (0.01, 1e6)),
    "room.height": ("m", (0.1, 1000)),
    "outdoor.temperature": ("°C", (-90, 80)),
    # Setpoint without a temporary solar setback, so partners never chase each other.
    "heating.target": ("°C", (-20, 60)),
    "heating.demand": (None, bool),
    "cooling.demand": (None, bool),
    "heating.eco": (None, bool),
    # 0 is closed, 100 is open.
    "shutter.position": ("%", (0, 100)),
    "shutter.tilt": ("%", (0, 100)),
    "shutter.shading": (None, bool),
    "shutter.recommendation": (None, ("open", "close", "shade", "gain", "night", "hold")),
    # Planned by the schedule, in UTC. Only the nearer of the two is sent.
    "shutter.next_open": (None, TIME),
    "shutter.next_close": (None, TIME),
    "window.contact": (None, ("closed", "tilted", "open")),
    "window.area": ("m²", (0.001, 10000)),
    # Geographic: 0 is north, 90 is east. A building rotation is already included.
    "window.azimuth": ("°", (0, 360)),
    "lighting.state": (None, ("on", "off")),
    "lighting.brightness": ("%", (0, 100)),
    "energy.power": ("W", (0, 1e7)),
    "energy.consumption": ("kWh", (0, 1e12)),
    "building.vacation": (None, bool),
    "building.sleep": (None, bool),
    "device.area": (None, AREA),
    "cover.thermostat": (None, re.compile(r"climate\.[a-z0-9_]{1,190}")),
}

# House mode. 3D Captain sends the chosen mode, the others report their own. Every mode, also one
# that somebody added, belongs to one of these types.
HOUSE = "fab3d"
BASES = ("home", "away", "vacation_home", "vacation_away", "guests", "homeoffice")
MODE = re.compile(r"[a-z0-9_]{1,64}")
# Types of mode with an empty house. Only these can carry the time when the residents are back.
RETURNS = ("vacation_away",)
MAX_RETURN = 366 * 86400
MAX_MODES = 60
# Seconds a plugin that adopts the house mode gets to act before its old mode counts as a difference.
SETTLE = 120
# What a plugin does for a mode when it shall leave everything as it is.
KEEP = "keep"


def utc(when=None):
    """UTC text for a datetime, or for the current time."""
    return (when or datetime.now(UTC)).astimezone(UTC).isoformat()


def age(text):
    """Seconds since a UTC timestamp. Raises ValueError for anything else."""
    if not isinstance(text, str) or not 19 <= len(text) <= 40:
        raise ValueError("time")
    when = datetime.fromisoformat(text)
    if when.tzinfo is None or when.utcoffset().total_seconds():
        raise ValueError("time")
    return (datetime.now(UTC) - when).total_seconds()


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def valid(field, value):
    spec = FIELDS[field][1]
    if spec is bool:
        return type(value) is bool
    if isinstance(spec, re.Pattern):
        return isinstance(value, str) and spec.fullmatch(value) is not None
    if isinstance(spec[0], str):
        return isinstance(value, str) and value in spec
    return number(value) and spec[0] <= value <= spec[1]


def celsius(value, unit):
    """Every sender converts, so no receiver ever has to guess a temperature unit."""
    if not number(value) or unit not in ("°C", "°F", "K"):
        return None
    if unit == "°F":
        value = (value - 32) / 1.8
    elif unit == "K":
        value -= 273.15
    return round(value, 2)


def make(field, value, kind, at=None, *, entity_id=None, entity_registry_id=None,
         device_id=None, object_id=None):
    """Build one value. Implausible input becomes "unavailable" instead of a wrong number."""
    if kind not in KINDS:
        raise ValueError("kind")
    at = at or (None if kind == "measured" else utc())
    quality = "ok"
    if value is None or at is None or not valid(field, value):
        value, quality = None, "unavailable"
    elif age(at) > DISPLAY_AGE:
        value, quality = None, "stale"
    return dict(
        field=field, value=value, unit=FIELDS[field][0], kind=kind, quality=quality, at=at or utc(),
        source=dict(entity_id=entity_id, entity_registry_id=entity_registry_id,
                    device_id=device_id, object_id=object_id),
    )


class Builder:
    """Collect the released values of one plugin, grouped by room."""

    def __init__(self, plugin, entry_id, accepted=(), house=None):
        self.head = dict(schema_version=VERSION, plugin_id=plugin, config_entry_id=entry_id,
                         accepted=sorted(accepted), **({"house": house} if house else {}))
        self.rooms = {}

    def add(self, area_id, floor_id, *values):
        room = self.rooms.setdefault(area_id, dict(area_id=area_id, floor_id=floor_id, values=[]))
        room["values"].extend(v for v in values if v)

    def result(self, area_id=None):
        rooms = [r for a, r in self.rooms.items() if area_id is None or a == area_id]
        return dict(self.head, generated_at=utc(), rooms=rooms)


def _value(raw):
    field = raw["field"]
    if field not in FIELDS:
        return "unknown_field"
    source = raw["source"]
    if raw["unit"] != FIELDS[field][0]:
        return "unit"
    if raw["kind"] not in KINDS or raw["quality"] not in QUALITIES:
        return "value"
    if any(source.get(k) is not None and not isinstance(source[k], str) for k in SOURCE):
        return "source"
    if source.get("entity_id") and not ENTITY.fullmatch(source["entity_id"]):
        return "source"
    if any(source.get(k) and not OBJECT.fullmatch(source[k]) for k in SOURCE[1:]):
        return "source"
    if age(raw["at"]) < -60:
        return "time"
    if raw["quality"] != "ok":
        return None if raw["value"] is None else "value"
    return None if valid(field, raw["value"]) else "value"


def read(raw, plugin, entry_id):
    """Read a partner. Returns (values, issues, accepted).

    Only a wrong envelope raises ValueError. A single bad or unknown value is
    skipped and listed, so one mistake never silences a whole plugin.
    """
    if (not isinstance(raw, dict) or raw.get("schema_version") != VERSION or raw.get("plugin_id") != plugin
            or raw.get("config_entry_id") != entry_id or not isinstance(raw.get("rooms"), list)):
        raise ValueError("envelope")
    if not -60 <= age(raw.get("generated_at")) <= 300:
        raise ValueError("stale")
    values, issues = [], []
    for room in raw["rooms"]:
        try:
            area, floor, items = room["area_id"], room["floor_id"], room["values"]
            if not AREA.fullmatch(area) or (floor is not None and not AREA.fullmatch(floor)):
                raise ValueError
            if not isinstance(items, list):
                raise ValueError
        except (KeyError, TypeError, ValueError):
            issues.append(("room", None))
            continue
        for item in items:
            if len(values) >= MAX_ITEMS:
                raise ValueError("size")
            try:
                problem = _value(item)
            except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
                problem = "value"
            if problem:
                name = item.get("field") if isinstance(item, dict) else None
                issues.append((problem, name if isinstance(name, str) and len(name) <= 64 else None))
                continue
            values.append(dict(
                area_id=area, floor_id=floor, plugin_id=plugin,
                **{k: item[k] for k in ("field", "value", "unit", "kind", "quality", "at")},
                source={k: item["source"].get(k) for k in SOURCE},
            ))
    accepted = raw.get("accepted")
    accepted = {s for s in accepted if isinstance(s, str) and len(s) == 16} if isinstance(accepted, list) else set()
    return values, issues, accepted


def house(mode, *, name=None, base=None, fits=None, since=None, modes=None, follows=None, apply=None,
          until=None, start=None):
    """The house mode of one plugin. It applies to the whole house, so it needs no released room.

    mode: stable key. name: text chosen by the user, None for a mode that every plugin can translate.
    base: only from 3D Captain, the type of the chosen mode.
    since: when it was chosen. From the others the choice they have dealt with last, None if there is none.
    fits: only from the others, the types their current mode is right for. None if that is unknown.
    modes: only from 3D Captain, every mode that can be chosen, each with id, name and base.
    follows: only from the others, whether they adopt the chosen mode by themselves.
    apply: only from 3D Captain, plugin to {signature, at}, the user's "adopt" for exactly this difference.
    until: when the residents are back, in UTC. From the others the return they reckon with, so 3D Captain
    can show that it arrived. A changed return is no new choice, so it does not touch since.
    start: only from the others, when they begin to prepare the house for that return.
    """
    return dict(mode=mode, name=name, base=base, fits=None if fits is None else sorted(fits), since=since,
                **({} if modes is None else {"modes": [{k: m[k] for k in ("id", "name", "base")} for m in modes]}),
                **({} if follows is None else {"follows": follows}),
                **({"apply": apply} if apply else {}),
                **({"until": until} if until else {}),
                **({"start": start} if until and start else {}))


def _modes(items):
    """The list of modes a user may assign something to. Wrong entries are left out."""
    found = {}
    for item in items if isinstance(items, list) else ():
        if (isinstance(item, dict) and isinstance(item.get("id"), str) and MODE.fullmatch(item["id"])
                and item.get("base") in BASES and len(found) < MAX_MODES
                and (item.get("name") is None or isinstance(item["name"], str) and item["name"].isprintable()
                     and 0 < len(item["name"].strip()) and len(item["name"]) <= 60)):
            found.setdefault(item["id"], dict(id=item["id"], name=item.get("name"), base=item["base"]))
    return list(found.values())


def _apply(items):
    """Which plugins the user asked to adopt the mode. Wrong or old entries are left out."""
    found = {}
    for plugin, item in items.items() if isinstance(items, dict) else ():
        try:
            if plugin in PLUGINS and isinstance(item["signature"], str) and -60 <= age(item["at"]) < SETTLE:
                found[plugin] = dict(signature=item["signature"], at=item["at"])
        except (KeyError, TypeError, ValueError):
            continue
    return found


def _since(value):
    """A hint only: a wrong one must not cost the mode."""
    try:
        return value if value is not None and age(value) >= -60 else None
    except (TypeError, ValueError):
        return None


def _until(value):
    """A time of the return. Like the time of the choice, a wrong one must not cost the mode."""
    try:
        return value if value is not None and age(value) >= -MAX_RETURN else None
    except (TypeError, ValueError):
        return None


def back_home(modes):
    """The mode of a list that counts once the residents are back, or None if there is none."""
    homes = [m for m in modes if m["base"] == "home"]
    return next((m for m in homes if m["id"] == "home"), homes[0] if homes else None)


def read_house(raw, plugin):
    """The house mode in a snapshot that read() accepted. None if it is missing, ValueError if it is wrong."""
    item = raw.get("house")
    if item is None:
        return None
    try:
        mode, name, base, fits, since = (item.get(k) for k in ("mode", "name", "base", "fits", "since"))
        good = (MODE.fullmatch(mode) and (name is None or 0 < len(name.strip()) and len(name) <= 60)
                and (name is None or name.isprintable()))
        if plugin == HOUSE:
            good = good and base in BASES and age(since) >= -60
        else:
            good = good and (fits is None or isinstance(fits, list) and all(f in BASES for f in fits))
    except (AttributeError, TypeError, ValueError):
        good = False
    if not good:
        raise ValueError("house")
    return dict(plugin_id=plugin, mode=mode, name=name, base=base, fits=fits, since=_since(since),
                modes=_modes(item.get("modes")) if plugin == HOUSE else [],
                apply=_apply(item.get("apply")) if plugin == HOUSE else {},
                follows=item.get("follows") is True,
                until=_until(item.get("until")) if plugin != HOUSE or base in RETURNS else None,
                start=_until(item.get("start")) if plugin != HOUSE else None)


def usable(item, limit=DISPLAY_AGE):
    """True for a present value that is recent enough. Settings do not age."""
    return item["quality"] == "ok" and (item["kind"] == "configured" or age(item["at"]) <= limit)


# --- Comparison ------------------------------------------------------------

# rule: how long a difference must last (s), whether joint automation pauses,
# and whether it concerns a stored setting that Home Assistant Repairs should show.
RULES = {
    "device.area": dict(hold=0, pause=True, repair=True),
    "room.floor": dict(hold=0, pause=False, repair=True),
    "window.azimuth": dict(hold=0, pause=True, repair=True),
    "cover.thermostat": dict(hold=0, pause=True, repair=True),
    "window.contact": dict(hold=300, pause=False, repair=False),
    "building.vacation": dict(hold=300, pause=False, repair=False),
    "room.temperature": dict(hold=1800, pause=False, repair=False),
    "house.mode": dict(hold=0, pause=False, repair=False),
}
AZIMUTH_TOLERANCE = 15
TEMPERATURE_TOLERANCE = 2


def _subject(item):
    source = item["source"]
    return source["entity_registry_id"] or source["entity_id"] or source["object_id"]


def _differs(field, values):
    if field == "window.azimuth":
        return any(abs((a - b + 180) % 360 - 180) > AZIMUTH_TOLERANCE for a in values for b in values)
    if field == "room.temperature":
        return max(values) - min(values) > TEMPERATURE_TOLERANCE
    if field == "window.contact":
        return len({v == "closed" for v in values}) > 1
    return len(set(values)) > 1


def settling(chosen, item):
    """True while a plugin that adopts the house mode by itself has not dealt with the latest choice yet."""
    return item["follows"] and item["since"] != chosen["since"] and age(chosen["since"]) < SETTLE


def house_signature(chosen, item):
    """Names one difference. The answer to it belongs to this choice. Choosing a mode again asks again."""
    text = json.dumps(["house.mode", item["plugin_id"], chosen["mode"], chosen["since"], item["mode"]])
    return sha256(text.encode()).hexdigest()[:16]


def compare_house(houses):
    """One difference for every plugin whose mode does not suit the mode chosen in 3D Captain."""
    chosen = next((h for h in houses if h["plugin_id"] == HOUSE), None)
    found = []
    for item in houses if chosen else ():
        if item is chosen or item["fits"] is None or chosen["base"] in item["fits"] or settling(chosen, item):
            continue
        found.append(dict(
            signature=house_signature(chosen, item), rule="house.mode", subject=item["plugin_id"],
            entity_id=None, device_id=None, area_id=None, pause=False, repair=False,
            sides=[dict(plugin_id=h["plugin_id"], value=h["name"] or h["mode"], named=h["name"] is not None)
                   for h in (chosen, item)],
        ))
    return found


def compare(values, registry_areas, registry_floors, houses=()):
    """Find the same thing stored or reported differently.

    values: released values of all plugins. registry_areas: entity registry ID to
    area in Home Assistant. registry_floors: area to floor in Home Assistant.
    houses: house modes of all plugins.
    """
    groups = {}
    # The house mode says more than vacation yes or no. Plugins that report it are not asked twice.
    asked = {h["plugin_id"] for h in houses if h["fits"] is not None} if any(h["plugin_id"] == HOUSE for h in houses) else set()

    def side(field, subject, plugin, value, item=None):
        group = groups.setdefault((field, subject), dict(sides={}, item=item))
        if item and not (group["item"] and group["item"]["source"]["entity_id"]):
            group["item"] = item
        group["sides"].setdefault(plugin, []).append(value)

    for item in values:
        field, plugin = item["field"], item["plugin_id"]
        if item["floor_id"] and item["area_id"] in registry_floors:
            floors = groups.get(("room.floor", item["area_id"]), {}).get("sides", {})
            if item["floor_id"] not in floors.get(plugin, ()):
                side("room.floor", item["area_id"], plugin, item["floor_id"])
        if field not in RULES or not usable(item):
            continue
        if field == "room.temperature":
            side(field, item["area_id"], plugin, item["value"])
        elif field == "building.vacation":
            if plugin not in asked:
                side(field, "building", plugin, item["value"])
        elif subject := _subject(item):
            side(field, subject, plugin, item["value"], item)
    for field, subject in list(groups):
        if field == "device.area" and subject in registry_areas:
            side(field, subject, HOME_ASSISTANT, registry_areas[subject])
        elif field == "room.floor":
            side(field, subject, HOME_ASSISTANT, registry_floors[subject])

    found = []
    for (field, subject), group in groups.items():
        sides = {}
        for plugin, entries in group["sides"].items():
            if field == "room.temperature":
                sides[plugin] = round(sum(entries) / len(entries), 1)
            elif field == "building.vacation":
                sides[plugin] = any(entries)
            else:
                sides[plugin] = entries[0]
                if len(set(entries)) > 1:
                    # Several values for one thing inside one plugin cannot be compared fairly.
                    sides.pop(plugin)
        if len(sides) < 2 or not _differs(field, list(sides.values())):
            continue
        rule = RULES[field]
        # A changing measurement is accepted as such. A setting only with exactly these values.
        shown = sorted(sides) if field == "room.temperature" else sorted(sides.items())
        text = json.dumps([field, subject, shown], ensure_ascii=False)
        item = group["item"]
        found.append(dict(
            signature=sha256(text.encode()).hexdigest()[:16], rule=field, subject=subject,
            entity_id=item["source"]["entity_id"] if item else None,
            device_id=item["source"]["device_id"] if item else None,
            area_id=item["area_id"] if item else subject if field in ("room.floor", "room.temperature") else None,
            pause=rule["pause"], repair=rule["repair"],
            sides=[dict(plugin_id=p, value=v) for p, v in sorted(sides.items())],
        ))
    found += compare_house(houses)
    return sorted(found, key=lambda d: (not d["pause"], d["rule"], d["subject"]))


class Tracker:
    """Remember how long a difference has lasted. Short ones are never shown."""

    def __init__(self):
        self.since = {}

    def update(self, found, now, accepted=()):
        """Return the differences that have lasted long enough. now is a monotonic second count."""
        keys = {(d["rule"], d["subject"]) for d in found}
        self.since = {k: t for k, t in self.since.items() if k in keys}
        result = []
        for item in found:
            start = self.since.setdefault((item["rule"], item["subject"]), now)
            if now - start >= RULES[item["rule"]]["hold"]:
                result.append(dict(item, accepted=item["signature"] in accepted))
        return result
