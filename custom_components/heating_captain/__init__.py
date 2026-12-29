"""Heating Captain – schedules, profiles and Automatik/Manuell for every thermostat."""

from __future__ import annotations

import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

from . import images
from .const import DOMAIN, MODES, PANEL_ELEMENT, PANEL_URL, STATIC_URL, STORAGE_KEY, STORAGE_VERSION, VERSION
from .hub import HeatingHub
from .websocket import async_register_websocket

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.SELECT, Platform.SENSOR, Platform.SWITCH]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
FRONTEND = Path(__file__).parent / "frontend"

type HeatingCaptainConfigEntry = ConfigEntry[HeatingHub]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    async_register_websocket(hass)
    _register_services(hass)
    await hass.http.async_register_static_paths([StaticPathConfig(STATIC_URL, str(FRONTEND), False)])
    hass.http.register_view(images.HeatingCaptainImageView())
    stamp = await hass.async_add_executor_job(_stamp, FRONTEND / "heating-captain-card.js")
    # The dashboard card is available on every dashboard – no resource needed.
    frontend.add_extra_js_url(hass, f"{STATIC_URL}/heating-captain-card.js?v={VERSION}-{stamp}")
    return True


def _stamp(path: Path) -> int:
    return int(path.stat().st_mtime)


async def async_setup_entry(hass: HomeAssistant, entry: HeatingCaptainConfigEntry) -> bool:
    hub = HeatingHub(hass, entry)
    await hub.async_setup()
    entry.runtime_data = hub
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    await _async_register_panel(hass)
    hub.captain_connect.start()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: HeatingCaptainConfigEntry) -> bool:
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        await entry.runtime_data.async_unload()
    return unloaded


async def async_remove_entry(hass: HomeAssistant, entry: HeatingCaptainConfigEntry) -> None:
    frontend.async_remove_panel(hass, PANEL_URL, warn_if_unknown=False)
    # Removing the integration also removes its stored settings, so a new setup starts clean.
    await Store(hass, STORAGE_VERSION, STORAGE_KEY).async_remove()
    await hass.async_add_executor_job(images.remove_all, images.image_dir(hass))


async def _async_register_panel(hass: HomeAssistant) -> None:
    if PANEL_URL in hass.data.get("frontend_panels", {}):
        return
    stamp = await hass.async_add_executor_job(_stamp, FRONTEND / "heating-captain-panel.js")
    await panel_custom.async_register_panel(
        hass,
        webcomponent_name=PANEL_ELEMENT,
        frontend_url_path=PANEL_URL,
        module_url=f"{STATIC_URL}/heating-captain-panel.js?v={VERSION}-{stamp}",
        sidebar_title="Heating Captain",
        sidebar_icon="mdi:radiator",
        require_admin=False,
        config={"domain": DOMAIN},
    )


def _hub(hass: HomeAssistant) -> HeatingHub:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise ServiceValidationError("Heating Captain is not set up")
    return entries[0].runtime_data


@callback
def _register_services(hass: HomeAssistant) -> None:
    async def set_mode(call: ServiceCall) -> None:
        hub = _hub(hass)
        areas = call.data.get("area_id")
        zones = call.data.get("zone")
        if not areas and not zones:
            await hub.async_set_global_mode(call.data["mode"])
            return
        for zone in cv.ensure_list(zones or []):
            if hub.zone(zone) is None:
                raise ServiceValidationError(f"Unknown zone: {zone}")
            await hub.async_set_zone_mode(hub.zone(zone)["id"], call.data["mode"])
        for area in cv.ensure_list(areas or []):
            await hub.async_set_room_mode(area, call.data["mode"])

    async def set_profile(call: ServiceCall) -> None:
        hub = _hub(hass)
        zones = call.data.get("zone")
        try:
            if zones:
                for zone in cv.ensure_list(zones):
                    if hub.zone(zone) is None:
                        raise ServiceValidationError(f"Unknown zone: {zone}")
                    await hub.async_set_zone_profile(hub.zone(zone)["id"], call.data["profile"])
            else:
                await hub.async_set_active_profile(call.data["profile"])
        except ValueError as err:
            raise ServiceValidationError(f"Unknown profile: {call.data['profile']}") from err

    async def refresh(call: ServiceCall) -> None:
        await _hub(hass).async_evaluate(force=True)

    hass.services.async_register(
        DOMAIN,
        "set_mode",
        set_mode,
        vol.Schema(
            {
                vol.Required("mode"): vol.In(MODES),
                vol.Optional("area_id"): vol.Any(cv.string, [cv.string]),
                vol.Optional("zone"): vol.Any(cv.string, [cv.string]),
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        "set_profile",
        set_profile,
        vol.Schema({vol.Required("profile"): cv.string, vol.Optional("zone"): vol.Any(cv.string, [cv.string])}),
    )
    hass.services.async_register(DOMAIN, "refresh", refresh, vol.Schema({}))
