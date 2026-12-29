"""Mould warning, valve protection and backup with a simulated HA boundary."""

import copy
from datetime import datetime, timedelta
from types import SimpleNamespace as NS
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from test_connect_v3 import ConnectCase
from test_heating import hub

care, mould, backup = hub.valve_care, hub.mould, hub.backup
DAY = datetime(2026, 7, 4, 11, 0)  # a Saturday


class MouldTests(unittest.TestCase):
    def test_physics(self):
        # DIN 4108-2: 20 °C and 50 % at -5 °C outside give about 80 % in a corner with factor 0.7.
        value, wall = mould.assess(20, 50, -5, 0.7)
        self.assertEqual((round(value), wall), (81, 12.5))
        self.assertEqual(mould.level(mould.assess(20, 50, -5, 0.8)[0]), "ok", "a well insulated wall stays dry")
        self.assertEqual(mould.assess(20, 50, 30, 0.7)[1], 20, "never warmer than the room")
        self.assertEqual([mould.level(mould.assess(20, h, None, 0.7)[0]) for h in (60, 66, 71)], ["ok", "watch", "high"])

    def test_short_shower_is_harmless(self):
        record, settled = {}, False
        for minute in range(500):
            settled = mould.track(record, 100 if 100 <= minute < 120 else 60, minute)
        self.assertTrue(settled)
        self.assertEqual(mould.level(record["avg"]), "ok")
        self.assertFalse(mould.track(record, 60, 900), "after a gap it watches again")


class ProtectionCase(ConnectCase):
    def setUp(self):
        super().setUp()
        for module in (hub, care, backup):
            module.dt_util.parse_datetime = datetime.fromisoformat
        h = self.h
        h._store = AsyncMock()
        h._async_save = AsyncMock()
        h._watch_entities = MagicMock()
        h.log_event = MagicMock()
        h.data.update(rules=[], events=[], override=None, mould={}, valve_care={}, backup_undo=None, house_follow=None)
        h.data["thermostats"] = {"climate.a": {"enabled": True, "area_id": None, "schedules": {}}}
        self.areas["living"].name = "Wohnen"
        self.state.attributes = dict(current_temperature=20, temperature=18, max_temp=30, min_temp=5, hvac_modes=["heat"], current_humidity=60)
        h.hass.services = NS(async_call=AsyncMock(side_effect=self.called), has_service=lambda *_: False)
        h.desired = lambda *_: (("heat", 18.0), None)
        h._applied["climate.a"] = ("heat", 18.0)

    async def called(self, _domain, service, data, **_):
        if service == "set_temperature":
            self.state.attributes["temperature"] = data["temperature"]

    def temp(self):
        return self.state.attributes["temperature"]


class ValveTests(ProtectionCase):
    def setUp(self):
        super().setUp()
        self.enterContext(patch.object(care.dt_util, "now", lambda: DAY))

    def select(self):
        self.h.settings.update(valve_protect=True, valve_protect_thermostats=["climate.a"])

    async def test_only_on_request(self):
        await care.tick(self.h, DAY)
        self.h.settings["valve_protect"] = True
        await care.tick(self.h, DAY)
        self.h.settings.update(valve_protect=False, valve_protect_thermostats=["climate.a"])
        await care.tick(self.h, DAY)
        self.h.hass.services.async_call.assert_not_called()

    async def test_run_and_return(self):
        self.select()
        await care.tick(self.h, DAY)
        self.assertEqual(self.temp(), 30)
        # Partners never see the opening as the real target.
        self.h.settings["connect_mode"] = "comfort"
        self.assertIsNone(self.h.captain_climate("climate.a"))
        self.assertIsNone(self.h.captain_energy("climate.a"))
        self.assertEqual(self.h._insight("climate.a", DAY)["target"], 18)
        self.assertEqual(hub.connect31._target(self.h, "climate.a", self.state, "°C"), 18)
        care.run_of(self.h, "climate.a")["until"] = DAY.isoformat()
        await care.tick(self.h, DAY)
        self.assertEqual(self.temp(), 18)
        calls = self.h.hass.services.async_call.call_count
        await care.tick(self.h, DAY + timedelta(minutes=30))
        self.assertEqual(self.h.hass.services.async_call.call_count, calls, "once per day")

    async def test_turned_by_hand(self):
        self.select()
        await care.tick(self.h, DAY)
        self.state.attributes["temperature"] = 22
        await care.finish(self.h, "climate.a")
        self.assertEqual((self.temp(), care.run_of(self.h, "climate.a")), (22, None))

    async def test_switching_off_ends_the_run(self):
        self.select()
        await care.tick(self.h, DAY)
        self.h.settings["valve_protect"] = False
        await care.tick(self.h, DAY)
        self.assertEqual(self.temp(), 18)

    async def test_unreachable_is_tried_again(self):
        self.select()
        await care.tick(self.h, DAY)
        self.state.state = "unavailable"
        self.assertFalse(await care.finish(self.h, "climate.a"))
        self.state.state = "heat"
        self.assertTrue(await care.finish(self.h, "climate.a"))
        self.assertEqual(self.temp(), 18)

    async def test_left_alone(self):
        self.state.attributes["hvac_modes"] = ["heat", "cool", "fan_only"]
        self.assertEqual(care.blocked(self.h, "climate.a"), "aircon")
        self.state.attributes["hvac_modes"] = ["heat"]
        self.h.data["global_mode"] = "manual"
        with self.assertRaisesRegex(ValueError, "valve_manual"):
            await care.start(self.h, "climate.a")

    def test_season(self):
        s = {**self.h.settings, "valve_protect_from": 11, "valve_protect_to": 2}
        self.assertTrue(care.due(self.h.settings, DAY))
        self.assertFalse(care.due(s, DAY))
        self.assertTrue(care.due(s, datetime(2026, 12, 26, 11, 0)))
        self.assertFalse(care.due(self.h.settings, DAY - timedelta(minutes=1)))


class RoomMouldTests(ProtectionCase):
    def run_hours(self, hours):
        for minute in range(0, hours * 60 + 1, 10):
            mould.tick(self.h, DAY + timedelta(minutes=minute))

    def test_switch_and_rooms(self):
        self.h.outdoor_temperature = lambda: -5.0
        self.run_hours(7)
        self.assertIsNone(mould.snapshot(self.h, "living"))
        self.h.settings["mould_warning"] = True
        self.run_hours(7)
        self.assertEqual(mould.snapshot(self.h, "living")["level"], "high")
        self.h.log_event.assert_called_once()
        self.assertIn("lüfte", self.h.log_event.call_args.args[1])
        self.h.settings["mould_rooms"] = ["kitchen"]
        self.run_hours(0)
        self.assertIsNone(mould.snapshot(self.h, "living"))
        self.h.settings.update(mould_rooms=[], mould_warning=False)
        self.run_hours(0)
        self.assertEqual(self.h.data["mould"], {})


class BackupTests(ProtectionCase):
    def setUp(self):
        super().setUp()
        self.h.data["profiles"] = [{"id": "p", "name": "Komfort", "icon": "mdi:home"}]
        self.h.data["zones"] = [{"id": "z", "name": "Zone", "icon": "mdi:home-group", "areas": ["living"]}]
        self.h._friendly = lambda eid: eid
        registry = MagicMock()
        registry.async_get_area.side_effect = self.areas.get
        registry.async_list_areas.return_value = []
        self.enterContext(patch.object(backup.ar, "async_get", return_value=registry))

    def file(self, **changes):
        out = copy.deepcopy(backup.export(self.h))
        out["data"].update(changes)
        return out

    async def test_round_trip_and_undo(self):
        self.h.settings.update(boost_minutes=77, presets=dict(hub.PRESETS))
        saved = self.file()
        self.assertFalse({"images", "users", "learning", "events"} & set(saved["data"]))
        before = copy.deepcopy(self.h.data)
        self.h.settings["boost_minutes"] = 5
        await self.h.async_import_backup(saved)
        for key in ("settings", "profiles", "zones", "thermostats", "rooms", "global_mode"):
            self.assertEqual(self.h.data[key], before[key], key)
        await self.h.async_undo_import()
        self.assertEqual(self.h.settings["boost_minutes"], 5)
        with self.assertRaisesRegex(ValueError, "backup_undo"):
            await self.h.async_undo_import()

    async def test_bad_file_changes_nothing(self):
        before = copy.deepcopy(self.h.data)
        bad = [{}, {**self.file(), "format_version": 2}, self.file(profiles=[]), self.file(active_profile="x"),
               self.file(settings={"min_temp": "abc"}), self.file(rooms={"living": 5}), self.file(zones=[1]), self.file(rules=[1])]
        for file in bad:
            with self.assertRaises(ValueError):
                await self.h.async_import_backup(file)
        self.assertEqual(self.h.data, before)

    def test_unknown_devices_are_named(self):
        info = self.h.check_backup(self.file(thermostats={"climate.gone": {}}, rooms={"cellar": {}}))
        self.assertEqual((info["missing"], info["missing_rooms"]), (["climate.gone"], ["cellar"]))


if __name__ == "__main__":
    unittest.main()
