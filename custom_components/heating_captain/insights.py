"""Local, bounded minute samples. No recorder dependency or network access."""
from math import ceil, isfinite
from statistics import median


def number(value):
    try:
        n = float(value)
        return n if isfinite(n) else None
    except (TypeError, ValueError):
        return None


def sample(record, minute, temp, heating, window, day, demand=0):
    """Learn only from uninterrupted 20-minute heating intervals."""
    points = record.setdefault("points", [])
    if record.get("day") != day:
        record.update(day=day, load=0, minutes=0)
    if points and points[-1][0] == minute:
        return
    if not points or minute - points[-1][0] != 1 or temp is None:
        record.pop("heating_since", None)
        record.pop("early", None)
        record["stalled"] = False
    if points and minute - points[-1][0] != 1:
        points.clear()
        record.pop("start", None)
    if temp is None:
        record.pop("start", None)
        return
    record["minutes"] += 1
    record["load"] += min(1, max(0, demand)) if not window else 0
    points.append([minute, temp])
    del points[:-181]
    if len(points) >= 6 and points[-6][1] - temp >= 1.5 and minute >= record.get("until", 0):
        record["until"] = minute + 10
    if not heating or window or minute < record.get("until", 0):
        record.pop("heating_since", None)
        record["stalled"] = False
        record.pop("start", None)
        return
    since = record.setdefault("heating_since", minute)
    start, initial = record.setdefault("start", [minute, temp])
    if minute - start >= 20:
        rate = (temp - initial) * 60 / (minute - start)
        if 0.15 <= rate <= 6:
            record["rates"] = (record.get("rates", []) + [round(rate, 3)])[-24:]
        record["start"] = [minute, temp]
    record["stalled"] = minute - since >= 60 and len(points) >= 61 and temp <= points[-61][1] + 0.1


def forecast(record, temp, target):
    rates = record.get("rates", [])
    if temp is None or target is None:
        return None
    if target <= temp:
        return 0
    if len(rates) < 3:
        return None
    return ceil((target - temp) * 60 / median(rates))


def early_target(record, current, scheduled, upcoming, remaining):
    if upcoming <= scheduled or not 0 < remaining <= 90:
        return None
    eta = forecast(record, current, upcoming)
    if eta is not None and (eta >= remaining or record.get("early") == upcoming):
        return upcoming
    return None


# Before a return the house has cooled down for days, so walls and floors need heat as well. Learned rates
# come from ordinary days, that is why they are stretched. Without them a cautious rate counts (°C per hour).
RETURN_MARGIN = 60
RETURN_STRETCH = 1.5
RETURN_RATES = {"floor": 0.25, "radiator": 0.5}
RETURN_LEAD = 48 * 60


def return_lead(record, temp, target, circuit="radiator"):
    """Minutes before the return at which heating has to start. Rather too early than too late."""
    if target <= temp:
        return RETURN_MARGIN
    learned = forecast(record, temp, target)
    needed = learned * RETURN_STRETCH if learned is not None else (target - temp) * 60 / RETURN_RATES[circuit]
    return min(RETURN_LEAD, ceil(needed) + RETURN_MARGIN)


def solar_sample(record, minute, temp, eligible):
    """Independent 30-minute observations with no heater, airing or shade."""
    start = record.get("solar_start")
    if not eligible or temp is None:
        record.pop("solar_start", None)
        return
    if not start or minute - start[2] not in (0, 1):
        record["solar_start"] = [minute, temp, minute]
        return
    start[2] = minute
    if minute - start[0] >= 30:
        rate = 2 * (temp - start[1])
        if -2 <= rate <= 4:
            history = record.setdefault("solar_rates", [])
            history.append(round(rate, 2))
            del history[:-24]
        record["solar_start"] = [minute, temp, minute]


def solar_rate(record):
    rates = record.get("solar_rates", [])
    return round(median(rates), 2) if len(rates) >= 3 else None


def solar_target(target, current, weather, rate, step):
    """At most one half degree and never more than the expected one-hour gain."""
    if (current is None or current < target - 0.3 or not weather
            or weather.get("sun_in") is None or not 0 < weather["sun_in"] <= 90
            or weather.get("low") is None or weather["low"] <= 5):
        return target
    gain = 0.5 if rate is None else min(0.5, max(0, rate))
    if gain < 0.25 or not 0 < step <= gain:
        return target
    return round(target - int((gain + 1e-8) / step) * step, 2)
