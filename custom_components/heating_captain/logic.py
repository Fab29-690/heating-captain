"""Pure schedule logic (no Home Assistant imports, unit-testable)."""

from __future__ import annotations

from datetime import datetime, timedelta
import re
from typing import Any

from .const import DAYS, MAX_POINTS_PER_DAY

TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


class ScheduleError(ValueError):
    """Invalid schedule data."""


def minutes(time_str: str) -> int:
    """'HH:MM' -> minutes after midnight."""
    match = TIME_RE.match(time_str)
    if not match:
        raise ScheduleError(f"invalid time {time_str!r}")
    return int(match.group(1)) * 60 + int(match.group(2))


def round_temp(value: float, step: float) -> float:
    """Round to the configured step (e.g. 0.5 °C)."""
    step = step or 0.5
    return round(round(float(value) / step) * step, 2)


def clean_day(points: Any, min_temp: float, max_temp: float, step: float) -> list[dict]:
    """Validate, round, sort and de-duplicate one day's switch points."""
    if not isinstance(points, list):
        raise ScheduleError("a day must be a list of switch points")
    if len(points) > MAX_POINTS_PER_DAY:
        raise ScheduleError(f"at most {MAX_POINTS_PER_DAY} switch points per day")
    by_time: dict[int, dict] = {}
    for point in points:
        if not isinstance(point, dict):
            raise ScheduleError("switch point must be an object")
        mins = minutes(str(point.get("time", "")))
        try:
            temp = float(point.get("temp"))
        except (TypeError, ValueError) as err:
            raise ScheduleError("temperature missing") from err
        if not min_temp <= temp <= max_temp:
            raise ScheduleError(f"temperature {temp} outside {min_temp}–{max_temp}")
        by_time[mins] = {"time": f"{mins // 60:02d}:{mins % 60:02d}", "temp": round_temp(temp, step)}
    return [by_time[k] for k in sorted(by_time)]


def clean_week(week: Any, min_temp: float, max_temp: float, step: float) -> dict[str, list[dict]]:
    """Validate a full week {mon: [...], ...}. Missing days become empty."""
    if not isinstance(week, dict):
        raise ScheduleError("week must be an object")
    return {day: clean_day(week.get(day, []), min_temp, max_temp, step) for day in DAYS}


def target_at(week: dict[str, list[dict]], now: datetime) -> float | None:
    """Temperature in effect at `now`: last switch point at or before now, looking back up to 7 days."""
    weekday = now.weekday()
    now_min = now.hour * 60 + now.minute
    for back in range(8):
        day = DAYS[(weekday - back) % 7]
        points = week.get(day) or []
        candidates = [p for p in points if back > 0 or minutes(p["time"]) <= now_min]
        if candidates:
            return float(candidates[-1]["temp"])
    return None


def next_change(week: dict[str, list[dict]], now: datetime) -> dict | None:
    """Next switch point after `now` that changes the temperature (within 7 days)."""
    current = target_at(week, now)
    weekday = now.weekday()
    now_min = now.hour * 60 + now.minute
    base = now.replace(hour=0, minute=0, second=0, microsecond=0)
    for ahead in range(8):
        day = DAYS[(weekday + ahead) % 7]
        for point in week.get(day) or []:
            mins = minutes(point["time"])
            if ahead == 0 and mins <= now_min:
                continue
            if current is None or float(point["temp"]) != current:
                when = base + timedelta(days=ahead, minutes=mins)
                return {"at": when.isoformat(), "temp": float(point["temp"])}
    return None
