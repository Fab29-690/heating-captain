"""Automation rules (1.8): trigger -> optional conditions -> actions, no programming needed."""

from __future__ import annotations

import re
from datetime import datetime
from typing import TYPE_CHECKING, Any

from .captain_contract import ACTIVITIES
from .const import DAYS, PRESETS

if TYPE_CHECKING:
    from .hub import HeatingHub

TRIGGERS = (
    "time",
    "window_open",
    "window_closed",
    "presence_away",
    "presence_home",
    "outdoor_above",
    "outdoor_below",
    "room_below",
    "room_above",
    "entity_state",
    "sensor_offline",
    "room_activity",
)
NO_ACTIVITY = "none"
CONDITIONS = ("time_between", "weekdays", "presence", "outdoor_below", "outdoor_above", "entity_state", "room_activity")
ACTIONS = ("set_profile", "set_global_mode", "override", "room_mode", "room_boost", "set_season", "notify")
LEVELS = ("info", "warn", "error")
ROLES = ("admin", "user", "readonly")
HYSTERESIS = 0.3
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
OFFLINE = ("unavailable", "unknown")


def _slug(text: str) -> str:
    text = text.lower()
    for a, b in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        text = text.replace(a, b)
    return re.sub(r"[^a-z0-9]+", "_", text).strip("_")[:40]


def _time(value: Any) -> str:
    value = str(value or "")
    if not _TIME.match(value):
        raise ValueError(f"time {value}")
    return value


def _temp(value: Any, lo: float = -30.0, hi: float = 45.0) -> float:
    value = round(float(value), 1)
    if not lo <= value <= hi:
        raise ValueError(f"temp {value}")
    return value


def _entity(value: Any, required: bool = True) -> str:
    value = str(value or "").strip()
    if (required and not value) or (value and "." not in value):
        raise ValueError(f"entity {value}")
    return value


def _days(value: Any) -> list[str]:
    days = [d for d in DAYS if d in (value or [])]
    if value and len(days) != len(set(value)):
        raise ValueError("days")
    return days or list(DAYS)


def _activity(raw: dict[str, Any]) -> dict[str, Any]:
    kind = raw.get("activity")
    if kind != NO_ACTIVITY and kind not in ACTIVITIES:
        raise ValueError(f"activity {kind}")
    return {"area_id": raw.get("area_id") or None, "activity": kind}


def clean_trigger(raw: dict[str, Any]) -> dict[str, Any]:
    t = raw.get("type")
    if t not in TRIGGERS:
        raise ValueError(f"trigger {t}")
    out: dict[str, Any] = {"type": t}
    if t == "time":
        out["at"] = _time(raw.get("at"))
        out["days"] = _days(raw.get("days"))
    elif t in ("window_open", "window_closed"):
        out["area_id"] = raw.get("area_id") or None
    elif t in ("outdoor_above", "outdoor_below"):
        out["temp"] = _temp(raw.get("temp"))
    elif t in ("room_below", "room_above"):
        out["area_id"] = raw.get("area_id") or None
        out["temp"] = _temp(raw.get("temp"), 5.0, 35.0)
    elif t == "entity_state":
        out["entity"] = _entity(raw.get("entity"))
        out["state"] = str(raw.get("state") or "on").strip()[:60]
    elif t == "sensor_offline":
        out["entity"] = _entity(raw.get("entity"))
        out["minutes"] = max(0, min(1440, int(raw.get("minutes") or 5)))
    elif t == "room_activity":
        out |= _activity(raw)
    return out


def clean_condition(raw: dict[str, Any]) -> dict[str, Any]:
    t = raw.get("type")
    if t not in CONDITIONS:
        raise ValueError(f"condition {t}")
    out: dict[str, Any] = {"type": t}
    if t == "time_between":
        out["from"], out["to"] = _time(raw.get("from")), _time(raw.get("to"))
    elif t == "weekdays":
        out["days"] = _days(raw.get("days"))
    elif t == "presence":
        if raw.get("state") not in ("home", "away"):
            raise ValueError("presence")
        out["state"] = raw["state"]
    elif t in ("outdoor_below", "outdoor_above"):
        out["temp"] = _temp(raw.get("temp"))
    elif t == "entity_state":
        out["entity"] = _entity(raw.get("entity"))
        out["state"] = str(raw.get("state") or "on").strip()[:60]
    elif t == "room_activity":
        out |= _activity(raw)
    return out


def clean_action(raw: dict[str, Any], profile_ids: list[str]) -> dict[str, Any]:
    t = raw.get("type")
    if t not in ACTIONS:
        raise ValueError(f"action {t}")
    out: dict[str, Any] = {"type": t}
    if t == "set_profile":
        if raw.get("profile") not in profile_ids:
            raise ValueError("profile")
        out["profile"] = raw["profile"]
    elif t == "set_global_mode":
        if raw.get("mode") not in ("auto", "manual"):
            raise ValueError("mode")
        out["mode"] = raw["mode"]
    elif t == "override":
        preset = raw.get("preset") or "off"
        if preset != "off" and preset not in PRESETS:
            raise ValueError("preset")
        out["preset"] = preset
        out["minutes"] = max(0, min(14 * 24 * 60, int(raw.get("minutes") or 0)))
    elif t == "room_mode":
        if raw.get("mode") not in ("auto", "manual", "off", "on"):
            raise ValueError("mode")
        out["area_id"] = raw.get("area_id") or None
        out["mode"] = raw["mode"]
    elif t == "room_boost":
        out["area_id"] = raw.get("area_id") or None
        out["minutes"] = max(1, min(1440, int(raw.get("minutes") or 60)))
        out["temp"] = _temp(raw["temp"], 5.0, 30.0) if raw.get("temp") not in (None, "") else None
    elif t == "set_season":
        if raw.get("season") not in ("heat", "cool", "auto"):
            raise ValueError("season")
        out["season"] = raw["season"]
    elif t == "notify":
        if raw.get("level", "info") not in LEVELS:
            raise ValueError("level")
        text = str(raw.get("text") or "").strip()[:200]
        if not text:
            raise ValueError("text")
        out["level"], out["text"] = raw.get("level", "info"), text
    return out


def clean_rules(value: Any, profile_ids: list[str], previous: list[dict] | None = None) -> list[dict[str, Any]]:
    """Validate the rule list coming from the editor."""
    if not isinstance(value, list) or len(value) > 100:
        raise ValueError("rules")
    old = {r["id"]: r for r in previous or []}
    out: list[dict[str, Any]] = []
    ids: set[str] = set()
    for raw in value:
        if not isinstance(raw, dict):
            raise ValueError("rules")
        name = str(raw.get("name") or "").strip()[:60]
        if not name:
            raise ValueError("name")
        actions = raw.get("actions") or []
        if not isinstance(actions, list) or not actions or len(actions) > 10:
            raise ValueError("actions")
        conditions = raw.get("conditions") or []
        if not isinstance(conditions, list) or len(conditions) > 10:
            raise ValueError("conditions")
        base = _slug(str(raw.get("id") or name)) or "regel"
        rid, n = base, 2
        while rid in ids:
            rid, n = f"{base}_{n}", n + 1
        ids.add(rid)
        out.append(
            {
                "id": rid,
                "name": name,
                "enabled": bool(raw.get("enabled", True)),
                "trigger": clean_trigger(raw.get("trigger") or {}),
                "conditions": [clean_condition(c) for c in conditions],
                "actions": [clean_action(a, profile_ids) for a in actions],
                "last_run": (old.get(rid) or {}).get("last_run"),
            }
        )
    return out


# ------------------------------------------------------------------ evaluation


def _in_window(now: datetime, start: str, end: str) -> bool:
    cur = now.strftime("%H:%M")
    return start <= cur < end if start <= end else cur >= start or cur < end


def room_temperature(hub: HeatingHub, area_id: str | None) -> float | None:
    values = []
    for eid in hub.data["thermostats"]:
        if hub.area_of(eid) != area_id:
            continue
        st = hub.hass.states.get(eid)
        try:
            values.append(float(st.attributes.get("current_temperature")))
        except (AttributeError, TypeError, ValueError):
            continue
    return round(sum(values) / len(values), 2) if values else None


def _windows_open(hub: HeatingHub, area_id: str | None, now: datetime) -> bool:
    for eid in hub.data["thermostats"]:
        if area_id and hub.area_of(eid) != area_id:
            continue
        if hub.window_state(eid, now) == "open":
            return True
    return False


def _state_is(hub: HeatingHub, entity: str, state: str) -> bool:
    st = hub.hass.states.get(entity)
    return st is not None and str(st.state).lower() == state.lower()


def activity_is(hub: HeatingHub, item: dict[str, Any]) -> bool | None:
    """Light Captain reports this activity. None while it reports nothing at all, so no rule fires by mistake."""
    found = hub.room_activities()
    if found is None:
        return None
    kinds = [found[item["area_id"]]] if found.get(item["area_id"]) else [] if item["area_id"] else list(found.values())
    return not kinds if item["activity"] == NO_ACTIVITY else item["activity"] in kinds


def trigger_active(hub: HeatingHub, trig: dict[str, Any], now: datetime, last: bool | None, presence: dict) -> bool | None:
    """Current truth of a trigger (None = cannot be evaluated). Temperature triggers use a hysteresis."""
    t = trig["type"]
    if t == "time":
        return now.strftime("%H:%M") == trig["at"] and DAYS[now.weekday()] in trig["days"]
    if t == "window_open":
        return _windows_open(hub, trig.get("area_id"), now)
    if t == "window_closed":
        return not _windows_open(hub, trig.get("area_id"), now)
    if t == "presence_away":
        return presence["enabled"] and presence["away"] if presence["enabled"] else None
    if t == "presence_home":
        return (not presence["away"] and not presence["pending"]) if presence["enabled"] else None
    if t in ("outdoor_above", "outdoor_below", "room_below", "room_above"):
        value = hub.outdoor_temperature() if t.startswith("outdoor") else room_temperature(hub, trig.get("area_id"))
        if value is None:
            return None
        limit = trig["temp"]
        if t.endswith("above"):
            return value > (limit - HYSTERESIS if last else limit)
        return value < (limit + HYSTERESIS if last else limit)
    if t == "entity_state":
        return _state_is(hub, trig["entity"], trig["state"])
    if t == "sensor_offline":
        st = hub.hass.states.get(trig["entity"])
        if st is None:
            return True
        if str(st.state) not in OFFLINE:
            return False
        return (now - st.last_changed).total_seconds() >= trig.get("minutes", 5) * 60
    if t == "room_activity":
        return activity_is(hub, trig)
    return None


def condition_ok(hub: HeatingHub, cond: dict[str, Any], now: datetime, presence: dict) -> bool:
    t = cond["type"]
    if t == "time_between":
        return _in_window(now, cond["from"], cond["to"])
    if t == "weekdays":
        return DAYS[now.weekday()] in cond["days"]
    if t == "presence":
        if not presence["enabled"]:
            return False
        return presence["away"] if cond["state"] == "away" else not presence["away"]
    if t in ("outdoor_below", "outdoor_above"):
        out = hub.outdoor_temperature()
        if out is None:
            return False
        return out < cond["temp"] if t == "outdoor_below" else out > cond["temp"]
    if t == "entity_state":
        return _state_is(hub, cond["entity"], cond["state"])
    if t == "room_activity":
        return activity_is(hub, cond) is True
    return False


def rule_entities(rules: list[dict[str, Any]]) -> set[str]:
    """Entities whose changes should evaluate the rules at once."""
    ids: set[str] = set()
    for rule in rules:
        if not rule.get("enabled", True):
            continue
        for item in [rule["trigger"], *rule.get("conditions", [])]:
            if item.get("entity"):
                ids.add(item["entity"])
    return ids
