"""Mould risk per room, estimated for the coldest spot of the outer wall. Reads only, sends nothing."""

from __future__ import annotations

from math import exp
from statistics import median

from . import insights
from .const import MOULD_BUILDINGS

# Mould can grow from about 80 % relative humidity directly at the wall, not in the middle of the room.
HIGH, WATCH, CLEAR = 80, 70, 75
# Without an outdoor temperature only the humidity of the room itself can be judged.
ROOM_HIGH, ROOM_WATCH = 70, 65
# A shower is harmless, lasting humidity is not: judge a slow average and only after some hours.
TAU, SETTLED, GAP = 12 * 60, 6 * 60, 2 * 60
ADVICE = {
    "air": "Bitte lüfte 5 bis 10 Minuten mit weit offenem Fenster.",
    "later": "Draußen ist es gerade ähnlich feucht. Lüfte, sobald die Luft kühler oder trockener ist.",
    "window": "Schließe das offene Fenster nach 5 bis 10 Minuten wieder.",
}


def vapour(temp):
    """Saturation pressure of water vapour in hPa (Magnus)."""
    return 6.112 * exp(17.62 * temp / (243.12 + temp))


def wall(temp, outdoor, factor):
    """Temperature of the coldest corner. Never warmer than the room."""
    return min(temp, outdoor + factor * (temp - outdoor))


def assess(temp, humidity, outdoor, factor):
    """Humidity that decides about mould, as (value at the wall or in the room, wall temperature)."""
    if outdoor is None:
        # Shift the room value so that both cases share the same limits.
        return min(100.0, humidity + HIGH - ROOM_HIGH if humidity >= ROOM_HIGH
                   else WATCH + (humidity - ROOM_WATCH) * 2 if humidity >= ROOM_WATCH else humidity), None
    cold = wall(temp, outdoor, factor)
    return min(100.0, humidity * vapour(temp) / vapour(cold)), cold


def level(value):
    return "high" if value >= HIGH else "watch" if value >= WATCH else "ok"


def track(record, value, minute):
    """Update the slow average of one room. Returns True once it covers enough time."""
    gap = minute - record.get("at", minute)
    if "avg" not in record or not 0 <= gap <= GAP:
        alerted = record.get("alerted", False)
        record.clear()
        record.update(avg=value, since=minute, alerted=alerted)
    else:
        # A plain mean at first, so that the very first value does not weigh too much.
        elapsed = max(minute - record["since"], 1)
        record["avg"] += (value - record["avg"]) * min(1, max(gap / TAU, gap / elapsed))
    record["at"] = minute
    return minute - record["since"] >= SETTLED


def celsius(value, unit):
    return round((value - 32) / 1.8, 2) if value is not None and unit == "°F" else value


def humidity(hub, area):
    """The chosen sensor, else the thermostats of the room, else humidity sensors in the same area."""
    states = hub.hass.states

    def value(raw):
        number = insights.number(raw)
        return number if number is not None and 0 < number <= 100 else None

    chosen = hub.room_cfg(area).get("humidity_entity")
    if chosen:
        state = states.get(chosen)
        return value(state.state) if state else None, chosen
    own = [v for eid in enabled(hub, area) if (st := states.get(eid))
           and (v := value(st.attributes.get("current_humidity"))) is not None]
    if own:
        return sum(own) / len(own), None
    found = [v for st in states.async_all("sensor") if st.attributes.get("device_class") == "humidity"
             and (v := value(st.state)) is not None and hub.ha_area(st.entity_id) == area]
    return (median(found), None) if found else (None, None)


def enabled(hub, area):
    return [eid for eid, cfg in hub.data["thermostats"].items() if cfg.get("enabled") and hub.area_of(eid) == area]


def temperature(hub, area):
    units = getattr(getattr(hub.hass, "config", None), "units", None)
    values = []
    for eid in enabled(hub, area):
        state = hub.hass.states.get(eid)
        temp = insights.number(state.attributes.get("current_temperature")) if state else None
        if temp is not None:
            values.append(celsius(temp, state.attributes.get("temperature_unit") or getattr(units, "temperature_unit", None)))
    return sum(values) / len(values) if values else None


def outside(hub):
    """Outdoor temperature in °C and, if a weather entity tells it, the vapour pressure outdoors."""
    value = hub.outdoor_temperature()
    entity = hub.settings.get("outdoor_entity") or ""
    state = hub.hass.states.get(entity) if entity else None
    if value is None or not state:
        return value, None
    weather = entity.startswith("weather.")
    value = celsius(value, state.attributes.get("temperature_unit" if weather else "unit_of_measurement"))
    damp = insights.number(state.attributes.get("humidity")) if weather else None
    return value, damp / 100 * vapour(value) if damp is not None else None


def tick(hub, now):
    """Once a minute: update every room and report a lasting risk once."""
    if not hub.settings.get("mould_warning"):
        hub.data["mould"] = {}
        return
    records = hub.data.setdefault("mould", {})
    chosen = hub.settings.get("mould_rooms")
    rooms = {area for area in hub.rooms_with_thermostats() if not chosen or area in chosen}
    for area in [a for a in records if a not in rooms]:
        del records[area]
    outdoor, damp = outside(hub)
    factor = MOULD_BUILDINGS[hub.settings.get("mould_building", "normal")]
    minute = int(now.timestamp() // 60)
    for area in rooms:
        temp, (moisture, _) = temperature(hub, area), humidity(hub, area)
        record = records.setdefault(area, {})
        record.pop("now", None)
        if temp is None or moisture is None:
            continue
        value, cold = assess(temp, moisture, outdoor, factor)
        settled = track(record, value, minute)
        tips = []
        if any(hub.window_state(eid, now) for eid in enabled(hub, area)):
            tips.append("window")
        elif damp is not None and moisture / 100 * vapour(temp) - damp < 1:
            # Air from outside would bring in about as much water as it takes away.
            tips.append("later")
        else:
            tips.append("air")
        if temp < 18:
            tips.append("warmer")
        record["now"] = {"temp": round(temp, 1), "humidity": round(moisture), "wall": None if cold is None else round(cold, 1),
                         "settled": settled, "tips": tips}
        if settled and record["avg"] >= HIGH and not record["alerted"]:
            record["alerted"] = True
            hub.log_event("warn", f"Schimmelgefahr in {hub.area_name(area)}: Es ist dort seit Stunden zu feucht. {ADVICE[tips[0]]}", "device")
        elif record["alerted"] and record["avg"] < CLEAR:
            record["alerted"] = False
            hub.log_event("info", f"Keine Schimmelgefahr mehr in {hub.area_name(area)}", "device")


def snapshot(hub, area):
    """What the panel shows for one room, None while the warning is off or a value is missing."""
    record = hub.data.get("mould", {}).get(area or "")
    if not hub.settings.get("mould_warning") or not record or "now" not in record:
        return None
    return {**record["now"], "value": round(record["avg"]), "level": level(record["avg"]), "alert": record["alerted"]}
