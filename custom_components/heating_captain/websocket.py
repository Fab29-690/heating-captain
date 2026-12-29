"""Websocket API used by the sidebar panel and the dashboard card."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect

from .const import DOMAIN, MODES, SEASONS, SIGNAL_UPDATED
from .logic import ScheduleError


@callback
def async_register_websocket(hass: HomeAssistant) -> None:
    for handler in (
        ws_get,
        ws_subscribe,
        ws_set_global_mode,
        ws_set_room_mode,
        ws_set_room_profile,
        ws_save_room_options,
        ws_set_active_profile,
        ws_save_profile,
        ws_delete_profile,
        ws_save_thermostat,
        ws_copy_schedule,
        ws_save_settings,
        ws_connect_accept,
        ws_connect_follow,
        ws_set_zone_mode,
        ws_set_zone_profile,
        ws_save_zone,
        ws_delete_zone,
        ws_move_zone,
        ws_set_area_floor,
        ws_save_floor,
        ws_save_zone_options,
        ws_set_season,
        ws_save_rules,
        ws_run_rule,
        ws_set_override,
        ws_ack_events,
        ws_clear_events,
        ws_save_users,
        ws_set_image,
        ws_export_backup,
        ws_check_backup,
        ws_import_backup,
        ws_undo_import,
        ws_run_valve,
    ):
        websocket_api.async_register_command(hass, handler)


def _hub(hass: HomeAssistant):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0].runtime_data if entries else None


# Commands that change the setup need the Heating Captain role "admin"; the rest need "user".
ADMIN_COMMANDS = {
    "save_profile", "delete_profile", "save_thermostat", "copy_schedule", "save_settings", "save_zone",
    "delete_zone", "move_zone", "set_area_floor", "save_floor", "save_zone_options", "save_rules",
    "save_users", "clear_events", "set_image", "connect_accept", "connect_follow",
    "export_backup", "check_backup", "import_backup", "undo_import", "run_valve",
}


def _run(func):
    """Wrap a command: resolve hub, map errors, reply with its own result or the new snapshot."""

    async def wrapper(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
        hub = _hub(hass)
        if hub is None:
            connection.send_error(msg["id"], "not_loaded", "Heating Captain is not set up")
            return
        command = msg["type"].split("/", 1)[1]
        role = hub.role_of(connection.user)
        need = "admin" if command in ADMIN_COMMANDS else "user"
        if role == "readonly" or (need == "admin" and role != "admin"):
            connection.send_error(msg["id"], "unauthorized", "Heating Captain: keine Berechtigung")
            return
        if command in {"save_users", "set_area_floor", "save_floor"} and not (connection.user and connection.user.is_admin):
            connection.send_error(msg["id"], "unauthorized", "Home Assistant administrator required")
            return
        try:
            result = await func(hub, msg)
        except (ValueError, ScheduleError, vol.Invalid) as err:
            connection.send_error(msg["id"], "invalid", str(err))
            return
        connection.send_result(msg["id"], hub.snapshot(connection.user) if result is None else result)

    return wrapper


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/get"})
@websocket_api.async_response
async def ws_get(hass, connection, msg):
    hub = _hub(hass)
    if hub is None:
        connection.send_error(msg["id"], "not_loaded", "Heating Captain is not set up")
        return
    connection.send_result(msg["id"], hub.snapshot(connection.user))


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def ws_subscribe(hass, connection, msg):
    """Push a fresh snapshot whenever something changes."""

    @callback
    def forward() -> None:
        hub = _hub(hass)
        if hub is not None:
            connection.send_message(websocket_api.event_message(msg["id"], hub.snapshot(connection.user)))

    connection.subscriptions[msg["id"]] = async_dispatcher_connect(hass, SIGNAL_UPDATED, forward)
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_global_mode", vol.Required("mode"): vol.In(MODES)}
)
@websocket_api.async_response
@_run
async def ws_set_global_mode(hub, msg):
    await hub.async_set_global_mode(msg["mode"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_room_mode",
        vol.Optional("area_id"): vol.Any(None, str),
        vol.Required("mode"): vol.In(MODES),
    }
)
@websocket_api.async_response
@_run
async def ws_set_room_mode(hub, msg):
    await hub.async_set_room_mode(msg.get("area_id"), msg["mode"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_room_profile",
        vol.Optional("area_id"): vol.Any(None, str),
        vol.Optional("profile_id"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_set_room_profile(hub, msg):
    await hub.async_set_room_profile(msg.get("area_id"), msg.get("profile_id"))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_room_options",
        vol.Optional("area_id"): vol.Any(None, str),
        vol.Optional("off"): bool,
        vol.Optional("min_temp"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("max_temp"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("boost_minutes"): vol.Coerce(int),
        vol.Optional("boost_temp"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("humidity_entity"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_save_room_options(hub, msg):
    changes = {k: msg[k] for k in ("off", "min_temp", "max_temp", "boost_minutes", "boost_temp", "humidity_entity") if k in msg}
    await hub.async_save_room_options(msg.get("area_id"), changes)


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_active_profile", vol.Required("profile_id"): str}
)
@websocket_api.async_response
@_run
async def ws_set_active_profile(hub, msg):
    await hub.async_set_active_profile(msg["profile_id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_profile",
        vol.Optional("profile_id"): vol.Any(None, str),
        vol.Required("name"): vol.All(str, vol.Length(min=1, max=40)),
        vol.Optional("icon"): vol.Any(None, str),
        vol.Optional("copy_from"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_save_profile(hub, msg):
    await hub.async_save_profile(msg.get("profile_id"), msg["name"], msg.get("icon"), msg.get("copy_from"))


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/delete_profile", vol.Required("profile_id"): str}
)
@websocket_api.async_response
@_run
async def ws_delete_profile(hub, msg):
    await hub.async_delete_profile(msg["profile_id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_thermostat",
        vol.Required("entity_id"): str,
        vol.Optional("enabled"): bool,
        vol.Optional("area_id"): vol.Any(None, str),
        vol.Optional("schedules"): dict,
        vol.Optional("offset"): vol.Coerce(float),
        vol.Optional("windows"): [str],
        vol.Optional("cooling"): bool,
        vol.Optional("cool_temp"): vol.Any(None, vol.Coerce(float)),
        vol.Optional("valve_entity"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_save_thermostat(hub, msg):
    keys = ("enabled", "area_id", "schedules", "offset", "windows", "cooling", "cool_temp", "valve_entity")
    changes = {k: msg[k] for k in keys if k in msg}
    await hub.async_save_thermostat(msg["entity_id"], changes)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/copy_schedule",
        vol.Required("source"): str,
        vol.Required("targets"): [str],
        vol.Optional("profile_id"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_copy_schedule(hub, msg):
    await hub.async_copy_schedule(msg["source"], msg["targets"], msg.get("profile_id"))


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/save_settings", vol.Required("settings"): dict}
)
@websocket_api.async_response
@_run
async def ws_save_settings(hub, msg):
    await hub.async_save_settings(msg["settings"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/connect_accept", vol.Required("signature"): str, vol.Required("accepted"): bool}
)
@websocket_api.async_response
@_run
async def ws_connect_accept(hub, msg):
    await hub.async_accept_deviation(msg["signature"], msg["accepted"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/connect_follow", vol.Required("on"): bool, vol.Required("map"): {str: str}}
)
@websocket_api.async_response
@_run
async def ws_connect_follow(hub, msg):
    await hub.async_follow_house(msg["on"], msg["map"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_zone_mode", vol.Required("zone_id"): str, vol.Required("mode"): vol.In(MODES)}
)
@websocket_api.async_response
@_run
async def ws_set_zone_mode(hub, msg):
    await hub.async_set_zone_mode(msg["zone_id"], msg["mode"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_zone_profile",
        vol.Required("zone_id"): str,
        vol.Optional("profile_id"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_set_zone_profile(hub, msg):
    await hub.async_set_zone_profile(msg["zone_id"], msg.get("profile_id"))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_zone",
        vol.Optional("zone_id"): vol.Any(None, str),
        vol.Required("name"): vol.All(str, vol.Length(min=1, max=40)),
        vol.Optional("icon"): vol.Any(None, str),
        vol.Optional("areas"): vol.Any(None, [str]),
    }
)
@websocket_api.async_response
@_run
async def ws_save_zone(hub, msg):
    await hub.async_save_zone(msg.get("zone_id"), msg["name"], msg.get("icon"), msg.get("areas"))


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/delete_zone", vol.Required("zone_id"): str})
@websocket_api.async_response
@_run
async def ws_delete_zone(hub, msg):
    await hub.async_delete_zone(msg["zone_id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/move_zone", vol.Required("zone_id"): str, vol.Required("offset"): int}
)
@websocket_api.async_response
@_run
async def ws_move_zone(hub, msg):
    await hub.async_move_zone(msg["zone_id"], msg["offset"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_area_floor", vol.Required("area_id"): str, vol.Optional("floor_id"): vol.Any(None, str)}
)
@websocket_api.async_response
@_run
async def ws_set_area_floor(hub, msg):
    await hub.async_set_area_floor(msg["area_id"], msg.get("floor_id"))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_floor",
        vol.Optional("floor_id"): vol.Any(None, str),
        vol.Required("name"): vol.All(str, vol.Length(min=1, max=40)),
        vol.Optional("level"): vol.Any(None, vol.Coerce(int)),
        vol.Optional("icon"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_save_floor(hub, msg):
    if msg.get("floor_id"):
        await hub.async_update_floor(msg["floor_id"], msg["name"], msg.get("level"), msg.get("icon"))
    else:
        await hub.async_create_floor(msg["name"], msg.get("level"), msg.get("icon"))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_zone_options",
        vol.Required("zone_id"): str,
        vol.Optional("windows"): [str],
        vol.Optional("presence"): bool,
        vol.Optional("window_action"): str,
    }
)
@websocket_api.async_response
@_run
async def ws_save_zone_options(hub, msg):
    await hub.async_save_zone_options(msg["zone_id"], {k: msg[k] for k in ("windows", "presence", "window_action") if k in msg})


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_season", vol.Required("season"): vol.In(SEASONS)}
)
@websocket_api.async_response
@_run
async def ws_set_season(hub, msg):
    await hub.async_set_season(msg["season"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/save_rules", vol.Required("rules"): list})
@websocket_api.async_response
@_run
async def ws_save_rules(hub, msg):
    await hub.async_save_rules(msg["rules"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/run_rule", vol.Required("rule_id"): str})
@websocket_api.async_response
@_run
async def ws_run_rule(hub, msg):
    await hub.async_run_rule(msg["rule_id"])


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/set_override", vol.Required("preset"): str, vol.Optional("minutes", default=0): vol.Coerce(int)}
)
@websocket_api.async_response
@_run
async def ws_set_override(hub, msg):
    await hub.async_set_override(msg["preset"], max(0, msg["minutes"]), "user")


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/ack_events", vol.Optional("ids"): [str]})
@websocket_api.async_response
@_run
async def ws_ack_events(hub, msg):
    await hub.async_ack_events(msg.get("ids"))


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/clear_events"})
@websocket_api.async_response
@_run
async def ws_clear_events(hub, msg):
    await hub.async_clear_events()


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/save_users", vol.Required("roles"): {str: str}})
@websocket_api.async_response
@_run
async def ws_save_users(hub, msg):
    await hub.async_save_users(msg["roles"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/set_image",
        vol.Required("target"): str,
        vol.Optional("data"): vol.Any(None, str),
    }
)
@websocket_api.async_response
@_run
async def ws_set_image(hub, msg):
    await hub.async_set_image(msg["target"], msg.get("data"))

@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/export_backup"})
@websocket_api.async_response
@_run
async def ws_export_backup(hub, msg):
    return hub.export_backup()


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/check_backup", vol.Required("file"): dict})
@websocket_api.async_response
@_run
async def ws_check_backup(hub, msg):
    return hub.check_backup(msg["file"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/import_backup", vol.Required("file"): dict})
@websocket_api.async_response
@_run
async def ws_import_backup(hub, msg):
    await hub.async_import_backup(msg["file"])


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/undo_import"})
@websocket_api.async_response
@_run
async def ws_undo_import(hub, msg):
    await hub.async_undo_import()


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/run_valve", vol.Required("entity_id"): str})
@websocket_api.async_response
@_run
async def ws_run_valve(hub, msg):
    await hub.async_run_valve(msg["entity_id"])
