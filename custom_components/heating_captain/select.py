"""Active profile select."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .entity import HeatingCaptainEntity


async def async_setup_entry(hass: HomeAssistant, entry, async_add_entities: AddConfigEntryEntitiesCallback) -> None:
    async_add_entities([ProfileSelect(entry.runtime_data), SeasonSelect(entry.runtime_data)])


class ProfileSelect(HeatingCaptainEntity, SelectEntity):
    _attr_translation_key = "profile"
    _attr_icon = "mdi:calendar-clock"

    def __init__(self, hub) -> None:
        super().__init__(hub, "profile")

    @property
    def options(self) -> list[str]:
        return [p["name"] for p in self.hub.data["profiles"]]

    @property
    def current_option(self) -> str | None:
        return self.hub.profile_name(self.hub.data["active_profile"])

    async def async_select_option(self, option: str) -> None:
        await self.hub.async_set_active_profile(option)


class SeasonSelect(HeatingCaptainEntity, SelectEntity):
    """Heizen / Kühlen / Automatisch (nach Außentemperatur)."""

    _attr_translation_key = "season"
    _attr_icon = "mdi:sun-snowflake-variant"
    _attr_options = ["heat", "cool", "auto"]

    def __init__(self, hub) -> None:
        super().__init__(hub, "season")

    @property
    def current_option(self) -> str | None:
        if self.hub.settings.get("operation") != "heat_cool":
            return "heat"
        return self.hub.settings.get("season", "heat")

    @property
    def extra_state_attributes(self):
        return {"effective": self.hub.season(), "operation": self.hub.settings.get("operation")}

    async def async_select_option(self, option: str) -> None:
        await self.hub.async_set_season(option)
