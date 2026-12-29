"""Valve protection: open selected valves for a few minutes once a week so they do not get stuck.

Moves real valves, so everything is remembered before the first command. The previous state comes back
after the run, after a restart and when the user changes something meanwhile.
"""

from __future__ import annotations

from datetime import timedelta
import logging

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util

from . import insights, logic
from .const import DAYS, MODE_AUTO, SIGNAL_UPDATED

_LOGGER = logging.getLogger(__name__)
# Rooms take turns within this time after the start.
WINDOW = 4 * 60
OFFLINE = ("unavailable", "unknown")
# The maker documents a weekly valve protection of its radiator thermostats.
OWN_CARE = ("eq-3", "homematic")


def care(hub):
    record = hub.data.setdefault("valve_care", {})
    for key in ("runs", "last", "tried"):
        record.setdefault(key, {})
    return record


def run_of(hub, eid):
    return hub.data.get("valve_care", {}).get("runs", {}).get(eid)


def blocked(hub, eid):
    """Why this valve must not be moved now, or None."""
    cfg, state = hub.data["thermostats"].get(eid), hub.hass.states.get(eid)
    if cfg is None or not cfg.get("enabled"):
        return "disabled"
    if hub.effective_mode(eid) != MODE_AUTO:
        return "manual"
    if state is None or state.state in OFFLINE:
        return "offline"
    modes = state.attributes.get("hvac_modes") or []
    if any(mode in modes for mode in ("fan_only", "dry")):
        return "aircon"
    if state.state == "cool" or (hub.season(read_only=True) == "cool" and "cool" in modes and cfg.get("cooling", True)):
        return "cooling"
    if insights.number(state.attributes.get("max_temp")) is None or insights.number(state.attributes.get("temperature")) is None and state.state != "off":
        return "no_target"
    return None


async def _send(hub, eid, service, **data):
    await hub.hass.services.async_call("climate", service, {"entity_id": eid, **data}, blocking=True)


async def start(hub, eid, by_hand=False):
    """Open one valve. Raises ValueError if it must not be moved now."""
    reason = "running" if run_of(hub, eid) else blocked(hub, eid)
    if reason:
        raise ValueError(f"valve_{reason}")
    state, record, now = hub.hass.states.get(eid), care(hub), dt_util.now()
    modes = state.attributes.get("hvac_modes") or []
    top = float(state.attributes["max_temp"])
    record["runs"][eid] = {
        "until": (now + timedelta(minutes=hub.settings["valve_protect_minutes"])).isoformat(),
        "mode": state.state, "temp": insights.number(state.attributes.get("temperature")),
        "cmd": list(hub._applied.get(eid) or ()), "sent": top, "by_hand": by_hand}
    record["tried"][eid] = now.date().isoformat()
    # First remember, then move: after a crash the old state is still known.
    await hub._async_save()
    hub._reason[eid] = "valve_care"
    try:
        if state.state == "off" and "heat" in modes:
            await _send(hub, eid, "set_hvac_mode", hvac_mode="heat")
        await _send(hub, eid, "set_temperature", temperature=top)
    except Exception:  # noqa: BLE001 - a broken thermostat must not stop the others
        _LOGGER.warning("Valve protection could not open %s", eid, exc_info=True)
        record["runs"][eid]["failed"] = True
        await finish(hub, eid)
        hub.log_event("warn", f"Ventilschutz: {hub._friendly(eid)} hat nicht reagiert", "device")
        return
    hub.captain_connect.schedule()


async def finish(hub, eid, moved=True):
    """Give the thermostat back. Returns False if it cannot be reached yet."""
    record = care(hub)
    run = record["runs"].get(eid)
    if run is None:
        return True
    state = hub.hass.states.get(eid)
    if eid not in hub.data["thermostats"]:
        del record["runs"][eid]
        return True
    if state is None or state.state in OFFLINE:
        return False
    current = insights.number(state.attributes.get("temperature"))
    # Devices may round the opened value, so anything near it still counts as ours.
    if current is None or current == run["temp"] or current >= run["sent"] - 1:
        command = None
        if hub.data["thermostats"][eid].get("enabled") and hub.effective_mode(eid) == MODE_AUTO:
            command, _ = hub.desired(eid, state, dt_util.now())
        try:
            if command and command[0] != "pause" and list(command) != run["cmd"]:
                # The schedule moved on meanwhile.
                await hub._async_apply(eid, state, command)
                if hub._applied.get(eid) != command:
                    return False
            else:
                # Nothing changed: also keeps a temperature somebody set by hand before the run.
                before = run["temp"]
                if before is None:
                    # Switched off without a target: never leave the opening value behind for later.
                    before = command[1] if command and command[0] == "heat" else insights.number(state.attributes.get("min_temp"))
                if before is not None:
                    await _send(hub, eid, "set_temperature", temperature=before)
                if state.state != run["mode"]:
                    await _send(hub, eid, "set_hvac_mode", hvac_mode=run["mode"])
        except Exception:  # noqa: BLE001 - try again in the next minute
            _LOGGER.warning("Valve protection could not reset %s", eid, exc_info=True)
            return False
    # Otherwise somebody turned the knob during the run, and that wish counts.
    record["runs"].pop(eid, None)
    hub._reason.pop(eid, None)
    if moved and not run.get("failed"):
        record["last"][eid] = dt_util.now().isoformat()
    await hub._async_save()
    hub.captain_connect.schedule()
    async_dispatcher_send(hub.hass, SIGNAL_UPDATED)
    return True


async def finish_all(hub):
    """Before unloading or shutting down no valve may stay open."""
    for eid in list(hub.data.get("valve_care", {}).get("runs", {})):
        await finish(hub, eid, moved=False)


def due(settings, now):
    """Within the season, on the chosen day and in the hours after the chosen time."""
    first, last = settings["valve_protect_from"], settings["valve_protect_to"]
    season = first <= now.month <= last if first <= last else now.month >= first or now.month <= last
    begin = logic.minutes(settings["valve_protect_time"])
    return (season and DAYS[now.weekday()] == settings["valve_protect_day"]
            and 0 <= now.hour * 60 + now.minute - begin < WINDOW)


async def tick(hub, now):
    """Once a minute: end runs that are over, then start at most one new one."""
    settings = hub.settings
    runs = hub.data.get("valve_care", {}).get("runs", {})
    for eid, run in list(runs.items()):
        until = dt_util.parse_datetime(run["until"])
        if until is None or now >= until or not (settings.get("valve_protect") or run["by_hand"]):
            if await finish(hub, eid) and not run.get("failed"):
                hub.log_event("info", f"Ventilschutz: {hub._friendly(eid)} wurde bewegt", "device")
    # One valve at a time, the next one a minute later: gentle on radio limits and on the heating.
    if runs or not settings.get("valve_protect") or not due(settings, now):
        return
    today, record = now.date().isoformat(), care(hub)
    for eid in settings["valve_protect_thermostats"]:
        if record["tried"].get(eid) != today and blocked(hub, eid) is None:
            await start(hub, eid)
            return


def snapshot(hub, eid):
    record, run = hub.data.get("valve_care", {}), run_of(hub, eid)
    entity = er.async_get(hub.hass).async_get(eid)
    device = dr.async_get(hub.hass).async_get(entity.device_id) if entity and entity.device_id else None
    maker = str(getattr(device, "manufacturer", None) or "").lower()
    return {"until": run["until"] if run else None, "last": record.get("last", {}).get(eid),
            "blocked": blocked(hub, eid), "own": maker.startswith(OWN_CARE),
            "floor": any(c.get("thermostat") == eid and c.get("type") == "floor" for c in hub.settings.get("circuits", []))}
