"""Following the house mode of 3D Captain, the sleep state and rules on the room activity of Light Captain."""

from datetime import UTC, datetime
from types import SimpleNamespace as NS
import unittest
from unittest.mock import AsyncMock

from test_connect_v3 import ConnectCase
from test_heating import hub

c31, rules, contract = hub.connect31, hub.rules_mod, hub.connect31.contract


def light(*rows):
    def snapshot(area=None):
        out = contract.Builder("light_captain", "light", ())
        for area_id, field, value in rows:
            out.add(area_id, None, contract.make(field, value, "calculated"))
        return out.result()
    class Adapter:
        get_snapshot_v31 = staticmethod(snapshot)
    return NS(domain="light_captain", entry_id="light", state="loaded", runtime_data=NS(captain_connect=Adapter()))


class HouseTests(ConnectCase):
    def setUp(self):
        super().setUp()
        h = self.h
        h.data["profiles"] = [{"id": k, "name": k.title()} for k in ("komfort", "homeoffice", "urlaub", "eigenes")]
        h.data["active_profile"] = "komfort"
        h._async_changed = AsyncMock()
        h.log_event = lambda *a: None
        self.jobs = []
        self.stored = []
        self.f = c31.follower(h, {"on": True}, lambda: self.stored.append(self.f.stored))
        self.f.hass = NS(async_create_task=self.jobs.append)

    async def choose(self, mode, base=None, since="2026-01-01T00:00:00+00:00"):
        self.f.update(dict(mode=mode, name=None, base=base or mode, since=since, modes=[], apply={}))
        while self.jobs:
            await self.jobs.pop()

    async def test_existing_profiles_are_the_suggestion(self):
        h = self.h
        for mode, profile in (("homeoffice", "homeoffice"), ("vacation_away", "urlaub"), ("home", "komfort"), ("guests", "komfort")):
            await self.choose(mode)
            self.assertEqual(h.data["active_profile"], profile)
            self.assertIsNone(h.override())
        await self.choose("away")
        self.assertEqual((h.override()["preset"], h.data["active_profile"]), ("away", "komfort"))
        await self.choose("homeoffice")
        self.assertIsNone(h.override())
        self.assertEqual(h.data["active_profile"], "homeoffice")

    async def test_a_manual_preset_stays(self):
        h = self.h
        await h.async_set_override("frost", source="user")
        await self.choose("away")
        self.assertEqual(h.override()["preset"], "frost")
        await self.choose("home")
        self.assertEqual(h.override()["preset"], "frost")

    async def test_test_mode_changes_nothing(self):
        self.h.settings["connect_test"] = True
        await self.choose("vacation_away")
        self.assertEqual(self.h.data["active_profile"], "komfort")

    async def test_own_assignment_and_missing_profile(self):
        self.f.configure(True, {"party": "profile:eigenes", "home": "preset:eco"})
        await self.choose("party", "guests")
        self.assertEqual(self.h.data["active_profile"], "eigenes")
        self.h.data["profiles"] = [p for p in self.h.data["profiles"] if p["id"] != "urlaub"]
        await self.choose("vacation_away")
        self.assertEqual(self.h.data["active_profile"], "eigenes")
        self.assertEqual(self.f.state()["last"]["action"], "keep")
        with self.assertRaises(ValueError):
            self.f.configure(True, {"home": "profile:urlaub"})

    async def test_sleep_is_released_with_the_profiles(self):
        h = self.h
        self.enable()
        h.settings["connect_thermal"] = True

        def sent():
            values, issues, _ = contract.read(self.adapter.get_snapshot_v31(), "heating_captain", "local")
            self.assertFalse(issues)
            return [v["value"] for v in values if v["field"] == "building.sleep"]

        self.assertEqual(sent(), [])
        h.settings["connect_modes"] = True
        self.assertEqual(sent(), [False])
        await h.async_set_override("nacht")
        self.assertEqual(sent(), [True])
        await h.async_set_override("eco")
        self.assertEqual(sent(), [False])

    async def test_room_activity_in_rules(self):
        h = self.h
        rule = rules.clean_trigger(dict(type="room_activity", area_id="living", activity="tv"))
        ended = rules.clean_trigger(dict(type="room_activity", area_id="living", activity="none"))
        anywhere = rules.clean_condition(dict(type="room_activity", area_id="", activity="work"))
        active = lambda item: rules.trigger_active(h, item, None, None, {})
        with self.assertRaises(ValueError):
            rules.clean_trigger(dict(type="room_activity", activity="party"))
        self.entries[:] = [light(("living", "room.activity", "tv"), ("kitchen", "room.activity", "work"))]
        self.assertIsNone(active(rule), "nothing is read without the release")
        h.settings.update(connect_thermal=True, connect_light=True)
        self.assertEqual((active(rule), active(ended), rules.condition_ok(h, anywhere, None, {})), (True, False, True))
        self.entries[:] = [light(("living", "building.vacation", False))]
        self.assertEqual((active(rule), active(ended), rules.condition_ok(h, anywhere, None, {})), (False, True, False))
        self.entries[:] = [light()]
        self.assertIsNone(active(ended), "a silent partner ends nothing")
        self.entries[:] = [NS(domain="light_captain", entry_id="x", state="loaded", runtime_data=None)]
        self.assertIsNone(active(rule))


if __name__ == "__main__":
    unittest.main()


class HolidayAtHomeTests(ConnectCase):
    """Off work but at home: the weekend plan may count from Monday to Friday. Off until switched on."""

    def setUp(self):
        super().setUp()
        h = self.h
        h.data["profiles"] = [{"id": k, "name": k.title()} for k in ("komfort", "urlaub")]
        h.data["active_profile"] = "komfort"
        work, free = [{"time": "06:00", "temp": 21.0}, {"time": "08:00", "temp": 18.0}], [{"time": "08:00", "temp": 22.0}]
        self.week = {d: free if d in ("sat", "sun") else work for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}
        h.data["thermostats"]["climate.a"]["schedules"] = {"komfort": self.week, "urlaub": self.week}
        h.settings["captain_connect"] = True
        self.noon = datetime(2026, 1, 7, 12, tzinfo=UTC)  # a Wednesday
        h.captain_connect.exchange = NS(houses=[])

    def target(self, chosen=None, shutter=None):
        self.h.captain_connect.exchange.houses = [
            dict(plugin_id=plugin, mode=mode, base=base) for plugin, mode, base in (
                (contract.HOUSE, "own", chosen), ("shutter_captain", shutter, None)) if chosen and base or shutter and mode == shutter]
        return self.h.status("climate.a", self.noon)["target"]

    def test_off_at_first(self):
        self.assertEqual(self.target("vacation_home", "vacation_home"), 18)

    def test_weekend_plan_only_while_somebody_is_home(self):
        self.h.settings["connect_holiday_week"] = True
        for chosen, shutter, expected in (
                (None, None, 18), ("home", "regular", 18), ("vacation_home", None, 22), (None, "vacation_home", 22),
                ("home", "vacation_home", 22), ("vacation_away", "vacation_home", 18), ("away", "vacation_home", 18),
                (None, "vacation_away", 18), (None, "vacation", 18)):
            self.assertEqual(self.target(chosen, shutter), expected, (chosen, shutter))

    def test_limits(self):
        h = self.h
        h.settings["connect_holiday_week"] = True
        self.assertEqual(self.target("vacation_home"), 22)
        self.assertEqual(h.week_for("climate.a", "komfort")["wed"][1]["temp"], 18, "the stored plan stays")
        self.assertIs(h.current_week("climate.a", "urlaub"), h.week_for("climate.a", "urlaub"))
        h.settings["connect_test"] = True
        self.assertEqual(self.target("vacation_home"), 18)
        h.settings.update(connect_test=False, captain_connect=False)
        self.assertEqual(self.target("vacation_home"), 18)
        h.settings["captain_connect"] = True
        h.captain_connect.exchange = None
        self.assertEqual(h.status("climate.a", self.noon)["target"], 18)
