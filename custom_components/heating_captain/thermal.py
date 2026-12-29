"""Thermal observations and advisory estimates. No HA services or actuator writes."""

from datetime import UTC, datetime
from math import cos, radians
from statistics import median

from . import connect, insights, logic, valve_care
from .contract_v3 import age, number

CAPS = ("room.temperature", "heating.target", "heating.demand", "heating.control",
        "room.climate", "window.state", "heating.circuit")
SENSORS = {"supply": ("°C", "°F", "K"), "return": ("°C", "°F", "K"),
           "flow": ("L/min", "l/min", "L/h", "l/h", "m³/h", "m³/s"),
           "valve": ("%",), "power": ("W", "kW"), "energy": ("Wh", "kWh", "MWh")}


def stamp(state):
    when = getattr(state, "last_reported", None) or getattr(state, "last_updated", None)
    return when.astimezone(UTC).isoformat() if when and when.tzinfo else None


def reading(value, unit=None, kind="calculated", when=None):
    if kind != "measured" and when is None:
        when = datetime.now(UTC).isoformat()
    quality = "ok"
    if value is None or when is None:
        quality = "unavailable"
    elif not -30 <= age(when) <= 3600:
        quality = "stale"
    return dict(value=value if quality == "ok" else None, unit=unit, kind=kind,
                observed_at=when, quality=quality)


def sensor(hub, eid, units):
    state = hub.hass.states.get(eid) if eid else None
    if not state or state.state in ("unknown", "unavailable"):
        return reading(None, kind="measured")
    unit = state.attributes.get("unit_of_measurement")
    raw = state.state
    if eid.startswith("valve.") and units == ("%",):
        raw, unit = state.attributes.get("current_position"), "%"
    value = insights.number(raw) if unit in units and type(raw) is not bool else None
    if not number(value) or (unit == "%" and not 0 <= value <= 100):
        value = None
    return reading(value, unit if unit in units else None, "measured", stamp(state))


def circuit(hub, cfg, source):
    item = dict(source=dict(source, circuit_id=cfg["id"]), circuit_type=reading(cfg["type"]))
    for key, units in SENSORS.items():
        item[key] = sensor(hub, cfg.get(key), units)
    a, b = item["supply"], item["return"]
    delta = None
    if a["unit"] == b["unit"] and a["value"] is not None and b["value"] is not None:
        delta = round((a["value"] - b["value"]) / (1.8 if a["unit"] == "°F" else 1), 3)
    item["spread"] = reading(delta, "K")
    return item


def outdoor(hub):
    value, eid = connect.outdoor(hub)
    state = hub.hass.states.get(eid) if eid else None
    if not state:
        return reading(None, "°C", "measured")
    unit = state.attributes.get("temperature_unit" if eid.startswith("weather.") else "unit_of_measurement")
    return reading(value if unit == "°C" else None, "°C", "measured", stamp(state))


def add(target, key, source, **fields):
    target.setdefault(key, []).append(dict(source=source.copy(), **fields))


def thermostat(hub, source, state, cfg, now, caps):
    eid, area = source["entity_id"], source["area_id"]
    settings = hub.settings
    live = state and state.state not in ("unknown", "unavailable")
    attrs = state.attributes if live else {}
    when = stamp(state)
    unit = attrs.get("temperature_unit") or hub.hass.config.units.temperature_unit
    unit = unit if unit in ("°C", "°F", "K") else None

    def measured(key, symbol):
        raw = attrs.get(key)
        return reading(raw if symbol and number(raw) else None, symbol, "measured", when)

    temp = measured("current_temperature", unit)
    target = measured("temperature", unit)
    moving = valve_care.run_of(hub, eid)
    if moving:
        # Partners get the real target, not the full opening of a short valve exercise.
        target = reading(moving["temp"], unit, "measured", when)
    profile = hub.room_profile(area)
    mode = hub.season(read_only=True)
    planned = (float(cfg.get("cool_temp") or settings["cool_temp"]) if mode == "cool"
               else logic.target_at(hub.current_week(eid, profile), now))
    current = temp["value"]
    reported = target["value"]
    delta = round(current - reported, 3) if None not in (current, reported) else None
    if delta is not None and unit == "°F":
        delta = round(delta / 1.8, 3)
    action = attrs.get("hvac_action")
    known = action in ("heating", "idle", "cooling", "drying", "off", "fan")
    auto = hub.effective_mode(eid) == "auto"
    boost = bool(hub.room_boost(area, now))
    override = hub.override_temp(now) is not None
    blocked = not auto or hub.room_cfg(area).get("off") or not live or state.state == "off"
    contacts = hub.window_sensors(eid)
    closed = True
    for contact in contacts:
        st = hub.hass.states.get(contact)
        opened = None
        if st and st.state in ("on", "open", "off", "closed"):
            opened = st.state in ("on", "open")
        contact_value = reading(opened, kind="measured", when=stamp(st))
        closed &= contact_value["value"] is False
        add(caps, "window.state", dict(source, contact_id=contact), opened=contact_value)
    info = hub._insight(eid, now)
    presence = hub.presence(now)
    can_share = settings.get("connect_modes") is True
    profile_mode = hub.captain_profile(eid)
    eco = profile_mode == "eco" or (profile_mode == "local" and settings.get("connect_eco") is True)
    reason = hub._reason.get(eid) or "schedule"
    if not auto:
        reason = "manual"
    elif not live:
        reason = "offline"
    elif hub.room_cfg(area).get("off"):
        reason = "room_off"
    elif not closed:
        reason = "window"
    elif boost:
        reason = "boost"
    elif override or moving:
        # Known to every partner: a temporary target they must not act on.
        reason = "override"
    available = delta is not None and not moving and not blocked and closed and not info["drop"] and not info["issue"]
    eligible = (available and not boost and not override and not presence["away"] and not presence["pending"]
                and profile_mode not in ("manual", "vacation") and reason not in ("solar", "preheat", "return")
                and not settings.get("connect_test"))
    outside = outdoor(hub)
    add(caps, "room.temperature", source, temperature=temp)
    add(caps, "heating.target", source, planned=reading(planned, "°C", "requested"),
        reported=target, deviation=reading(delta, "K"))
    add(caps, "heating.demand", source,
        heating=reading(mode == "heat" and delta < 0 if available else None),
        cooling=reading(mode == "cool" and cfg.get("cooling", True) and "cool" in (attrs.get("hvac_modes") or [])
                        and delta > 0 if available else None),
        heating_active=reading(action == "heating" if known else None, kind="measured", when=when),
        cooling_active=reading(action == "cooling" if known else None, kind="measured", when=when),
        shade=reading(mode == "cool" or delta >= (0.5 if eco else 1) if eligible else None, kind="requested"),
        solar_gain=reading(mode == "heat" and delta <= (-0.5 if eco else -0.6) and outside["value"] < 15
                           if eligible and outside["value"] is not None else None, kind="requested"))
    humidity = measured("current_humidity", "%")
    if humidity["value"] is not None and not 0 <= humidity["value"] <= 100:
        humidity = reading(None, "%", "measured")
    add(caps, "room.climate", source, humidity=humidity, outdoor=outside,
        valve=sensor(hub, cfg.get("valve_entity"), ("%",)))
    add(caps, "heating.control", source, automatic=reading(auto), mode=reading(mode),
        profile=reading(profile), boost=reading(boost), eco=reading(eco), reason=reading(reason),
        test=reading(settings.get("connect_test") is True))
    if can_share:
        people = presence["persons"]
        known_presence = settings.get("presence_enabled") and people and len(people) == len(settings["presence_persons"]) and all(
            p["state"] not in ("unknown", "unavailable") for p in people)
        add(caps, "building.mode", source,
            presence=reading(any(p["near"] for p in people) if known_presence else None),
            vacation=reading(profile_mode == "vacation" or presence.get("shared_vacation", False)),
            comfort=reading(profile_mode == "comfort"))


def estimate(record, temp, target, external, data):
    """Single-room estimates. Missing coefficients are never substituted."""
    result = {}
    if not number(temp):
        return result
    points = record.get("points", [])
    minute = int(datetime.now(UTC).timestamp() // 60)
    if len(points) >= 11 and 0 <= minute - points[-1][0] <= 2:
        first, last = points[0], points[-1]
        if last[0] > first[0]:
            result["trend"] = round((last[1] - first[1]) * 60 / (last[0] - first[0]), 2)
    if len(record.get("rates", [])) >= 3:
        result["minutes_per_k"] = round(60 / median(record["rates"]), 1)
        if number(target):
            result["eta"] = insights.forecast(record, temp, target)
    if number(target):
        result["comfort_delta"] = round(temp - target, 2)
    if "volume" not in data and "area" in data and "height" in data:
        result["volume"] = round(data["area"] * data["height"], 2)
    if all(k in data for k in ("window_area", "irradiance", "transmittance")):
        result["solar_w"] = round(data["window_area"] * data["irradiance"] * data["transmittance"], 1)
    if "lighting_power" in data:
        result["lighting_w"] = data["lighting_power"]
    if number(external) and all(k in data for k in ("wall_area", "wall_u", "window_area", "window_u")):
        coefficient = data["wall_area"] * data["wall_u"] + data["window_area"] * data["window_u"]
        result["loss_w"] = round(max(0, temp - external) * coefficient, 1)
        if number(target):
            result["demand_w"] = round(max(0, (target - external) * coefficient -
                result.get("solar_w", 0) - result.get("lighting_w", 0)), 1)
    return result


def solar_preview(hub, eid, temp, target, external, data):
    """Bounded advisory scenario. Only explicitly paired Shutter windows supply a forecast."""
    forecast = hub._outlook(eid)
    if not forecast or not number(temp) or not number(target) or hub.season(read_only=True) != "heat":
        return {}
    result = {k: forecast[k] for k in ("sun_in", "low", "high", "shade", "gain", "night")
              if number(forecast.get(k))}
    if external is None or not 5 < external < target or data.get("position", 0) < 75:
        return result
    sun = hub.hass.states.get("sun.sun")
    az = sun.attributes.get("azimuth") if sun else None
    el = sun.attributes.get("elevation") if sun else None
    direction = data.get("orientation")
    if (not sun or sun.state != "above_horizon" or not stamp(sun) or not -30 <= age(stamp(sun)) <= 3600
            or not all(number(v) for v in (az, el, direction)) or el <= 0 or cos(radians(az - direction)) <= 1e-6):
        return result
    record = hub.data.get("learning", {}).get(eid, {})
    rate = insights.solar_rate(record)
    if not hub.settings.get("connect_learn") or rate is None or len(record.get("rates", [])) < 3:
        return result
    # Slower rooms must be able to recover the reduction within one hour.
    rate = min(rate, median(record["rates"]))
    state = hub.hass.states.get(eid)
    step = insights.number(state.attributes.get("target_temp_step")) if state else None
    if step and step > 0:
        proposed = insights.solar_target(target, temp, forecast, rate, step)
        if proposed < target:
            result["proposed"] = proposed
    return result
