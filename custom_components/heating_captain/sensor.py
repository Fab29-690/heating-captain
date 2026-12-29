"""One target temperature sensor per thermostat (what the schedule wants right now)."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity, SensorStateClass
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_track_time_change

from .entity import HeatingCaptainEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    hub = entry.runtime_data
    registry = er.async_get(hass)
    entities = []
    for entity_id, cfg in hub.data["thermostats"].items():
        if not cfg.get("enabled", False):
            continue
        state = hass.states.get(entity_id)
        reg = registry.async_get(entity_id)
        name = (state and state.name) or (reg and (reg.name or reg.original_name)) or entity_id
        entities.append(TargetSensor(hub, entity_id, name))
    async_add_entities(entities)


class TargetSensor(HeatingCaptainEntity, SensorEntity):
    _attr_translation_key = "target"
    _attr_device_class = SensorDeviceClass.TEMPERATURE
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
    _attr_icon = "mdi:thermometer-auto"

    def __init__(self, hub, climate_id: str, name: str) -> None:
        super().__init__(hub, f"target_{climate_id.split('.', 1)[1]}")
        self.climate_id = climate_id
        self._attr_translation_placeholders = {"name": name}

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.async_on_remove(async_track_time_change(self.hass, self._tick, second=6))

    @callback
    def _tick(self, _now: datetime) -> None:
        self.async_write_ha_state()

    @property
    def native_value(self) -> float | None:
        return self.hub.status(self.climate_id)["target"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        st = self.hub.status(self.climate_id)
        nxt = st["next"] or {}
        solar = {}
        if self.hub.settings.get("connect_predict") and self.hub.settings.get("captain_connect"):
            sky = self.hub._solar_summary(self.climate_id) or {}
            solar = {
                "solar_baseline": self.hub._solar_baseline.get(self.climate_id)
                if st["reason"] == "solar" else None,
                "solar_sun_in": sky.get("sun_in"),
                "solar_low": sky.get("low"),
                "solar_sunny": sky.get("sunny"),
                "solar_windows": sky.get("windows", 0),
            }
        return {
            **solar,
            "control_reason": st["reason"],
            "applied_temperature": st["applied"],
            "window_state": st["window_state"],
            "schedule_offset": st["offset"],
            "climate_entity": self.climate_id,
            "area_id": st["area_id"],
            "mode": st["mode"],
            "profile": st["profile"],
            "next_change": nxt.get("at"),
            "next_temperature": nxt.get("temp"),
        }
