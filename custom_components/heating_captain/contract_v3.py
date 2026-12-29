"""Captain Connect 3.0 wire contract. Pure Python, no Home Assistant dependencies."""

from datetime import UTC, datetime
import math
import re

VERSION = "3.0"
EVENT = "captain_connect_updated"
ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
CAPABILITY = re.compile(r"[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+")
VERSION_TEXT = re.compile(r"\d+(?:\.\d+)*(?:[-+.]?[A-Za-z][A-Za-z0-9.-]*)?")
KINDS = {"measured", "calculated", "estimated", "requested"}


def require(ok):
    if not ok:
        raise ValueError("invalid Captain Connect data")


def identifier(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None


def number(value):
    return type(value) in (float, int) and abs(value) < 1e20 and math.isfinite(value)


def timestamp(value):
    require(isinstance(value, str) and "T" in value and len(value) <= 40)
    dt = datetime.fromisoformat(value)
    require(dt.tzinfo and dt.utcoffset().total_seconds() == 0)
    return dt


def age(value):
    return (datetime.now(UTC) - timestamp(value)).total_seconds()


def capabilities(items):
    require(isinstance(items, list) and len(items) <= 256)
    require(all(isinstance(k, str) and len(k) <= 96 and CAPABILITY.fullmatch(k) for k in items))
    require(len(items) == len(set(items)))
    return sorted(items)


def manifest(data, domain):
    require(isinstance(data, dict) and data["plugin_id"] == domain and identifier(domain))
    require(isinstance(data["status"], str))
    for key in ("plugin_version", "connect_version"):
        v = data[key]
        require(isinstance(v, str) and len(v) <= 40 and VERSION_TEXT.fullmatch(v))
    require(re.fullmatch(r"\d+\.\d+", data["connect_version"]))
    if data["connect_version"] == VERSION:
        require(data["status"] in ("ready", "connected", "not_loaded", "permission_required",
                                   "limited", "incompatible", "error"))
    return {"plugin_id": domain, "plugin_version": data["plugin_version"],
            "connect_version": data["connect_version"], "capabilities": capabilities(data["capabilities"])}


def validate_event(data):
    require(set(data) <= {"schema_version", "source", "timestamp", "area_ids", "changed_capabilities", "correlation_id"})
    require(data["schema_version"] == VERSION and identifier(data["source"]))
    require(-30 <= age(data["timestamp"]) <= 300)
    require(isinstance(data["area_ids"], list) and all(map(identifier, data["area_ids"])))
    capabilities(data["changed_capabilities"])
    require("correlation_id" not in data or identifier(data["correlation_id"]))


def validate_sample(sample, domain, entry_id, room):
    source = sample["source"]
    require(source["plugin_id"] == domain and source["config_entry_id"] == entry_id)
    require(source["area_id"] == room["area_id"] and source["floor_id"] == room["floor_id"])
    for key in ("entity_registry_id", "device_id"):
        require(source[key] is None or identifier(source[key]))
    eid = source["entity_id"]
    require(eid is None or (isinstance(eid, str) and len(eid) <= 255 and re.fullmatch(r"\w+\.\w+", eid)))
    require(sample["kind"] in KINDS)
    unit, value, when = sample["unit"], sample["value"], sample["measured_at"]
    require(unit is None or (isinstance(unit, str) and 0 < len(unit) <= 48))
    require(when is None or age(when) >= -30)
    if sample["quality"] == "unavailable" or (sample["quality"] == "stale" and value is None):
        require(value is None)
    else:
        require(sample["quality"] in ("ok", "stale") and when is not None)
        require(type(value) is bool or (number(value) and unit is not None)
                or (isinstance(value, str) and 0 < len(value) <= 128))


def validate_snapshot(data, info, entry_id):
    require(identifier(entry_id))
    require(data["schema_version"] == VERSION and data["plugin_id"] == info["plugin_id"])
    require(-30 <= age(data["generated_at"]) <= 300)
    require(isinstance(data["rooms"], list))
    seen = set()
    for room in data["rooms"]:
        area = room["area_id"]
        require(identifier(area) and area not in seen)
        seen.add(area)
        require(room["floor_id"] is None or identifier(room["floor_id"]))
        require(isinstance(room["capabilities"], dict))
        for key, samples in room["capabilities"].items():
            require(key in info["capabilities"] and isinstance(samples, list) and samples)
            for sample in samples:
                validate_sample(sample, info["plugin_id"], entry_id, room)
