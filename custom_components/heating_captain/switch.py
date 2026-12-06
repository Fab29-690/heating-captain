"""Automatik switches: one global, one per room with thermostats."""

from __future__ import annotations

from typing import Any

from homeassistant.components.switch import SwitchEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import MODE_AUTO, MODE_MANUAL
from .entity import HeatingCaptainEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    hub = entry.runtime_data
    entities: list[SwitchEntity] = [GlobalAutoSwitch(hub), PresenceSwitch(hub)]
    areas = ar.async_get(hass)
    for area_id in sorted(hub.rooms_with_thermostats()):
        if area := areas.async_get_area(area_id):
            entities.append(RoomAutoSwitch(hub, area_id, area.name))
    for zone_id in hub.zone_ids:
        if zone_id in hub.zones_with_thermostats():
            entities.append(ZoneAutoSwitch(hub, zone_id, hub.zone(zone_id)["name"]))
    async_add_entities(entities)


class GlobalAutoSwitch(HeatingCaptainEntity, SwitchEntity):
    _attr_translation_key = "global_auto"
    _attr_icon = "mdi:radiator"

    def __init__(self, hub) -> None:
        super().__init__(hub, "global_auto")

    @property
    def is_on(self) -> bool:
        return self.hub.data["global_mode"] == MODE_AUTO

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.hub.async_set_global_mode(MODE_AUTO)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.hub.async_set_global_mode(MODE_MANUAL)


class RoomAutoSwitch(HeatingCaptainEntity, SwitchEntity):
    _attr_translation_key = "room_auto"
    _attr_icon = "mdi:home-thermometer"

    def __init__(self, hub, area_id: str, area_name: str) -> None:
        super().__init__(hub, f"room_{area_id}_auto")
        self.area_id = area_id
        self._attr_translation_placeholders = {"room": area_name}
        self._attr_suggested_area = area_name

    @property
    def is_on(self) -> bool:
        return self.hub.room_mode(self.area_id) == MODE_AUTO

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "area_id": self.area_id,
            "profile": self.hub.room_profile(self.area_id),
            "global_mode": self.hub.data["global_mode"],
        }

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.hub.async_set_room_mode(self.area_id, MODE_AUTO)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.hub.async_set_room_mode(self.area_id, MODE_MANUAL)


class ZoneAutoSwitch(HeatingCaptainEntity, SwitchEntity):
    """On = every room of the zone in Automatik."""

    _attr_translation_key = "zone_auto"
    _attr_icon = "mdi:home-group"

    def __init__(self, hub, zone_id: str, zone_name: str) -> None:
        super().__init__(hub, f"zone_{zone_id}_auto")
        self.zone_id = zone_id
        self._attr_translation_placeholders = {"zone": zone_name}

    @property
    def is_on(self) -> bool:
        return self.hub.zone_mode(self.zone_id) == MODE_AUTO

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "zone_id": self.zone_id,
            "mode": self.hub.zone_mode(self.zone_id),
            "rooms": self.hub.zone_rooms(self.zone_id),
            "global_mode": self.hub.data["global_mode"],
        }

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.hub.async_set_zone_mode(self.zone_id, MODE_AUTO)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.hub.async_set_zone_mode(self.zone_id, MODE_MANUAL)


class PresenceSwitch(HeatingCaptainEntity, SwitchEntity):
    """On = lower the heating when nobody is home."""

    _attr_translation_key = "presence"
    _attr_icon = "mdi:home-account"

    def __init__(self, hub) -> None:
        super().__init__(hub, "presence")

    @property
    def is_on(self) -> bool:
        return bool(self.hub.settings.get("presence_enabled"))

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        p = self.hub.presence()
        return {"away": p["away"], "persons": [x["entity_id"] for x in p["persons"]]}

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self.hub.async_set_presence_enabled(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self.hub.async_set_presence_enabled(False)
