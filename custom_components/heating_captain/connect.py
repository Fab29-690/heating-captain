"""Local Captain Connect diagnostics and rolling consumption. No partner imports."""

from datetime import timedelta

from .insights import number
from .contract_v3 import number as valid_number

MODES = ("local", "comfort", "eco", "vacation", "heat", "winter", "manual")


def legacy_outlook(raw):
    """Keep only usable fields from the optional Shutter forecast."""
    if not isinstance(raw, dict):
        return None
    windows = raw.get("windows")
    if isinstance(windows, list):
        windows = len(windows)
    if type(windows) is not int or windows < 1:
        return None
    result = {"windows": windows, "sunny": raw.get("sunny") is True}
    for key in ("sun_in", "low", "high", "shade", "gain", "night"):
        if key in raw:
            result[key] = raw[key] if valid_number(raw[key]) else None
    return result


def legacy_diagnostics(raw):
    """Do not put arbitrary partner dictionaries in the panel or weekly report."""
    if not isinstance(raw, dict):
        return {"legacy": True}
    result = {k: raw[k] for k in ("active", "test", "legacy", "error") if type(raw.get(k)) is bool}
    if raw.get("forecast") in ("ok", "stale", "off", "missing", "empty"):
        result["forecast"] = raw["forecast"]
    result.update({k: raw[k] for k in ("low", "high", "age") if valid_number(raw.get(k))})
    result["links"] = []
    if not isinstance(raw.get("links", []), list):
        return {"error": True}
    for item in raw.get("links", []):
        if not isinstance(item, dict) or not all(isinstance(item.get(k), str) for k in ("cover", "thermostat")):
            return {"error": True}
        link = {k: item[k] for k in ("cover", "thermostat", "name", "issue", "reason")
                if isinstance(item.get(k), str)}
        link.update({k: item[k] for k in ("online", "fallback") if type(item.get(k)) is bool})
        if valid_number(item.get("target")):
            link["target"] = item["target"]
        week = item.get("week")
        keys = ("gain", "night", "shade")
        if isinstance(week, dict) and all(valid_number(week.get(k)) for k in keys):
            link["week"] = {k: week[k] for k in keys}
        result["links"].append(link)
    return result


def outdoor(hub):
    """Prefer the configured sensor. Only accept a known Celsius backup."""
    settings = hub.settings
    primary = settings.get("outdoor_entity")
    for entity in (primary, settings.get("connect_backup")):
        if not entity:
            continue
        backup = entity != primary
        if backup and not settings.get("connect_fallback"):
            continue
        state = hub.hass.states.get(entity)
        if not state or state.state in ("unknown", "unavailable"):
            continue
        weather = entity.startswith("weather.")
        unit = state.attributes.get("temperature_unit" if weather else "unit_of_measurement")
        if backup and unit != "°C":
            continue
        value = number(state.attributes.get("temperature") if weather else state.state)
        if value is not None and -80 <= value <= 65:
            return value, entity
    return None, None


def sample_meter(hub, record, now):
    """Accumulate deltas only across adjacent readings of the same energy meter."""
    key = hub.settings.get("flow_energy_entity")
    state = hub.hass.states.get(key) if key else None
    unit = state.attributes.get("unit_of_measurement") if state else None
    value = number(state.state) if state else None
    days = record.setdefault("days", {})
    cutoff = (now.date() - timedelta(days=6)).isoformat()
    for day in list(days):
        if day < cutoff:
            del days[day]
    if value is None or value < 0 or unit not in ("Wh", "kWh", "MWh"):
        record.pop("meter", None)
        return
    current = value * {"Wh": 0.001, "kWh": 1, "MWh": 1000}[unit]
    previous = record.get("meter")
    stamp = now.timestamp()
    record["meter"] = [key, current, stamp]
    if previous and previous[0] == key and 0 < stamp - previous[2] <= 180 and current >= previous[1]:
        day = now.date().isoformat()
        days[day] = days.get(day, 0) + current - previous[1]


def report(record, partners):
    days = record.get("days", {})
    links = [link for partner in partners for link in partner.get("links", [])]
    windows = [link["week"] for link in links if link.get("week")]
    gain = sum(x["gain"] for x in windows)
    night = sum(x["night"] for x in windows)
    return {"days": len(days), "usage": round(sum(days.values()), 2) if days else None,
            "gain": gain, "night": night, "shade": sum(x["shade"] for x in windows),
            "model": round((gain * .2 + night * .02) / 60, 2) if windows else None}


def snapshot(hub, partners):
    data = hub.data.get("connect_history", {})
    result = {"source": outdoor(hub)[1]}
    if hub.settings.get("connect_checks"):
        result.update(issues=data.get("issues", []), checked=data.get("checked"))
    if hub.settings.get("connect_journal"):
        result["journal"] = data.get("journal", [])[-30:][::-1]
    if hub.settings.get("connect_weekly"):
        result["week"] = report(data, partners)
    return result


def tick(hub, now):
    s = hub.settings
    if not any(s.get(k) for k in ("connect_checks", "connect_journal", "connect_weekly")):
        return
    record = hub.data.setdefault("connect_history", {})
    partners = [legacy_diagnostics(info) for info in hub.captain_connections_status()]
    if s.get("connect_weekly"):
        sample_meter(hub, record, now)
        week = now.strftime("%G-%V")
        if now.weekday() == 6 and now.hour >= 18 and record.get("sent") != week:
            values = report(record, partners)
            usage = values["usage"] if values["usage"] is not None else "–"
            model = values["model"] if values["model"] is not None else "–"
            record["sent"] = week
            hub.log_event("info", f"Wochenbericht · {values['days']} Messtage · Verbrauch {usage} kWh · "
                          f"modellierter Wärmebeitrag {model} kWh · keine gemessene Einsparung", "connect")
    issues = set()
    decisions = {}
    if s.get("captain_connect") and not partners:
        issues.add("Shutter Captain nicht geladen")
    temp, source = outdoor(hub)
    if s.get("outdoor_entity") and source != s["outdoor_entity"]:
        issues.add("Außenfühler ausgefallen" + (f" · Ersatz {source}" if source else ""))
    for partner in partners:
        if partner.get("error") or partner.get("legacy"):
            issues.add("Partnerdiagnose nicht verfügbar")
        if partner.get("test") or partner.get("active") is False:
            issues.add("Shutter Captain pausiert")
        if not partner.get("links"):
            issues.add("Keine Zuordnung")
        if partner.get("forecast") in ("missing", "empty", "stale") or (
                s.get("connect_predict") and partner.get("forecast") == "off"):
            issues.add("Stundenprognose nicht verfügbar")
        for key, threshold, high, label in (("low", 0, False, "Frost"), ("high", 30, True, "Hitze")):
            value = number(partner.get(key))
            if value is not None and (value >= threshold if high else value <= threshold):
                issues.add(f"{label} in den nächsten drei Stunden")
        for link in partner.get("links", []):
            cover = link["cover"]
            if not link.get("online") or link.get("issue"):
                issues.add(f"{cover} · {link.get('issue') or 'nicht erreichbar'}")
            if link.get("fallback"):
                issues.add(f"{cover} · Ersatzwetter aktiv")
            decisions[cover] = [link.get("reason"), link.get("target")]
    for eid, cfg in hub.data["thermostats"].items():
        if not cfg.get("enabled", False):
            continue
        info = hub._insight(eid, now)
        if info["issue"]:
            issues.add(f"{eid} · {info['issue']}")
        for key in hub.window_sensors(eid):
            state = hub.hass.states.get(key)
            if state is None or state.state in ("unknown", "unavailable"):
                issues.add(f"{key} · Kontakt nicht erreichbar")
        if info["temp"] is not None and info["target"] is not None and abs(info["temp"]-info["target"]) >= 2:
            issues.add(f"{eid} · Abweichung mindestens 2 °C")
        command = hub._applied.get(eid) or (None, None)
        decisions[eid] = [hub._reason.get(eid) or command[0] or "idle", command[1]]
    if s.get("connect_journal"):
        log = record.setdefault("journal", [])
        for entity, decision in decisions.items():
            if record.get("last", {}).get(entity) != decision:
                log.append([now.isoformat(), entity, *decision])
        del log[:-120]
        record["last"] = decisions
    if s.get("connect_checks"):
        pending = record.get("since", {})
        record["since"] = {key: pending.get(key, now.timestamp()) for key in issues}
        stable = sorted(k for k, start in record["since"].items() if now.timestamp() - start >= 300)
        new = set(stable) - set(record.get("issues", []))
        record.update(issues=stable, checked=now.isoformat())
        if new:
            hub.log_event("warn", "Captain Connect · " + " / ".join(sorted(new)), "connect")
