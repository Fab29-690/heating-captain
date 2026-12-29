"""Regression tests using the real integration modules with a simulated HA boundary."""

from datetime import datetime
import importlib
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, patch


def load_hub():
    package = ModuleType("_test_heating_captain")
    package.__path__ = [str(Path(__file__).parents[1] / "custom_components" / "heating_captain")]
    modules = {package.__name__: package}
    for name in (
        "homeassistant.core", "homeassistant.const", "homeassistant.helpers.event",
        "homeassistant.helpers.storage", "homeassistant.helpers.dispatcher",
        "homeassistant.util", "homeassistant.components.climate", "homeassistant.helpers",
        "homeassistant.config_entries", package.__name__ + ".images",
        "homeassistant.components", "voluptuous",
    ):
        modules[name] = MagicMock()
    modules["homeassistant.core"].callback = lambda fn: fn
    modules["homeassistant.const"].STATE_UNKNOWN = "unknown"
    modules["homeassistant.const"].STATE_UNAVAILABLE = "unavailable"
    modules["homeassistant.util"].dt.utcnow = datetime.now
    modules["homeassistant.util"].dt.now = datetime.now
    api = modules["homeassistant.components"].websocket_api
    api.websocket_command = lambda *_: lambda handler: handler
    api.async_response = lambda handler: handler
    api.event_message = lambda msg_id, data: data
    modules["homeassistant.components.climate"].ATTR_HVAC_MODES = "hvac_modes"
    with patch.dict(sys.modules, modules):
        return (importlib.import_module(package.__name__ + ".hub"),
                importlib.import_module(package.__name__ + ".websocket"),
                importlib.import_module(package.__name__ + ".contract_v3"),
                importlib.import_module(package.__name__ + ".thermal"))


hub, ws, wire, thermal = load_hub()


class ReviewTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.h = h = hub.HeatingHub(MagicMock(), MagicMock())
        h._store = AsyncMock()
        h._store.async_load.return_value = {"zones": [], "settings": {"notify_service": "script.old"}}
        h._watch_entities = MagicMock()
        h._async_changed = AsyncMock()
        h.async_refresh_users = AsyncMock()
        h.climate_entities = lambda: ["climate.first"]
        h.area_of = h.ha_area = lambda _: None
        h.hass.services.async_call = AsyncMock()
        await h.async_setup()

    async def test_opt_in_and_discovery(self):
        h = self.h
        self.assertEqual(h.data["global_mode"], "manual")
        self.assertFalse(h.data["thermostats"]["climate.first"]["enabled"])
        await h._on_start()
        await h.async_set_global_mode("auto")
        h.climate_entities = lambda: ["climate.first", "climate.later"]
        h._sync_thermostats()
        h.settings.update(restore_auto_on_manual=True, captain_connect=True)
        h.hass.states.get.return_value = SimpleNamespace(state="off", attributes={"hvac_modes": ["heat", "auto"]})
        await h._async_hand_back(h.climate_entities())
        await h._on_start()
        h.hass.services.async_call.assert_not_called()
        await h.async_save_thermostat("climate.first", {"enabled": True})
        h._store.async_load.return_value = h.data
        await h.async_setup()
        h._async_apply = AsyncMock()
        await h._on_start()
        h._async_apply.assert_awaited_once()
        self.assertEqual(h._async_apply.await_args.args[0], "climate.first")
        self.assertEqual(set(h.captain_rooms()), {"climate.first"})

    def test_missing_opt_in_excludes_partner_data(self):
        h = self.h
        h.data["thermostats"]["climate.first"].pop("enabled")
        h.settings.update(captain_connect=True, connect_predict=True, connect_vacation=True, connect_mode="eco")
        partner = SimpleNamespace(captain_vacation=lambda ids: "climate.first" in ids)
        h.hass.config_entries.async_loaded_entries.return_value = [SimpleNamespace(runtime_data=partner)]
        self.assertFalse(h.presence(datetime.now())["away"])
        self.assertFalse(h.captain_rooms())
        self.assertEqual(h.captain_profile("climate.first"), "local")
        self.assertIsNone(h.captain_climate("climate.first"))
        self.assertIsNone(h.captain_energy("climate.first"))
        self.assertIsNone(h._solar_summary("climate.first"))

    async def test_notification_allowlist(self):
        h = self.h
        self.assertEqual(h.settings["notify_service"], "")
        for value in ("script.test", "shell_command.test", "notify.", "notify.x.y"):
            with self.assertRaises(ValueError) as error:
                await h.async_save_settings({"notify_service": value})
            self.assertEqual(str(error.exception), value)
        await h.async_save_settings({"notify_service": "notify.mobile_app_test"})
        h.settings.update(notify_persistent=False, notify_levels=["warn"])
        h.hass.async_create_task.side_effect = lambda coro: coro.close()
        h.log_event("warn", "sample")
        self.assertEqual(h.hass.services.async_call.call_args.args[:2], ("notify", "mobile_app_test"))
        h.settings["notify_service"] = "script.old"
        h.log_event("warn", "sample")
        h.hass.services.async_call.assert_called_once()

    async def test_user_lists_and_floor_writes(self):
        h = self.h
        h.climate_entities = lambda: []
        h._users = [dict(id="owner", name="Owner", is_owner=True, is_admin=True, default_role="admin")]
        h.data["users"] = {"member": "admin", "viewer": "readonly"}
        h.captain_connect.network = [{"plugin_id": "test"}]
        h.hass.config_entries.async_loaded_entries.return_value = [SimpleNamespace(runtime_data=h)]
        h.async_set_area_floor = AsyncMock()
        h.async_create_floor = AsyncMock()
        for uid, role in (("member", "admin"), ("viewer", "readonly"), ("normal", "user"), ("owner", "admin")):
            admin = uid == "owner"
            conn = MagicMock()
            conn.user = SimpleNamespace(id=uid, is_admin=admin, is_owner=admin, groups=[])
            await ws.ws_get(h.hass, conn, {"id": 1})
            initial = conn.send_result.call_args.args[1]
            ws.ws_subscribe(h.hass, conn, {"id": 2})
            ws.async_dispatcher_connect.call_args.args[2]()
            for snap in (initial, conn.send_message.call_args.args[0]):
                self.assertEqual(snap["role"], role)
                self.assertEqual(bool(snap["connect_network"]), role == "admin")
                self.assertEqual(bool(snap["users"]), admin)
            if role == "admin":
                await ws.ws_save_settings(h.hass, conn, dict(id=3, type="heating_captain/save_settings", settings={}))
                self.assertEqual(bool(conn.send_result.call_args.args[1]["users"]), admin)
            for cmd in ("set_area_floor", "save_floor"):
                await getattr(ws, "ws_" + cmd)(h.hass, conn, dict(id=4, type="heating_captain/" + cmd, area_id="one", name="A"))
            self.assertEqual(conn.send_error.call_count, 0 if admin else 2)
        h.async_set_area_floor.assert_awaited_once()
        h.async_create_floor.assert_awaited_once()


class HeatingTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.h = h = hub.HeatingHub(MagicMock(), MagicMock())
        h.data = {
            "settings": {}, "rooms": {"a": {"min_temp": 18, "max_temp": 22}},
            "thermostats": {"x": {"enabled": True}}, "profiles": [{"id": "p"}],
            "zones": [{"id": "z", "name": "Zone", "areas": [], "presence": True}],
        }
        h.area_of = lambda _: "a"
        h.room_profile = lambda _: "p"
        h.window_action = lambda _: "none"
        h.season = lambda: "heat"
        h.override_temp = lambda _: None
        h.room_boost = lambda *_: None
        h._async_changed = AsyncMock()
        h._watch_entities = MagicMock()

    def desired(self, away=False):
        self.h._presence_applies = lambda _: True
        state = SimpleNamespace(attributes={hub.ATTR_HVAC_MODES: ["heat", "cool", "off"]})
        return self.h.desired("x", state, datetime.now(), {"away": away})[0]

    def test_partner_diagnostics(self):
        h = self.h
        entries = h.hass.config_entries.async_loaded_entries
        reader = MagicMock(return_value={"test": True, "links": []})
        entries.return_value = [SimpleNamespace(runtime_data=SimpleNamespace(captain_connections=reader))]
        self.assertEqual(h.captain_connections_status(), [])
        reader.assert_not_called()
        h.settings.update(captain_connect=True)
        self.assertTrue(h.captain_connections_status()[0]["test"])
        reader.side_effect = RuntimeError()
        self.assertEqual(h.captain_connections_status(), [{"error": True}])

    def test_invalid_legacy_inputs(self):
        result = hub.connect.legacy_outlook(dict(windows=1, sun_in="soon", low=11, token="secret"))
        self.assertNotIn("token", result)
        self.assertEqual(hub.insights.solar_target(21, 21, result, None, 0.5), 21)
        self.assertIsNone(hub.connect.legacy_outlook({"windows": -1}))
        self.assertEqual(hub.connect.legacy_diagnostics({"links": [None]}), {"error": True})
        diag = hub.connect.legacy_diagnostics(dict(links=[dict(thermostat="climate.a", cover="cover.b",
            week={"gain": 4}, token="secret")], users=["secret"]))
        self.assertNotIn("secret", str(diag))
        self.assertNotIn("week", diag["links"][0])

    def test_passive_solar_learning(self):
        rec = {}
        for m in range(91):
            hub.insights.solar_sample(rec, m, 20 + m / 60, True)
        self.assertEqual(hub.insights.solar_rate(rec), 1)
        hub.insights.solar_sample(rec, 91, 22, False)
        self.assertNotIn("solar_start", rec)
        hub.insights.solar_sample(rec, 95, 22, True)
        hub.insights.solar_sample(rec, 125, 23, True)
        self.assertEqual(len(rec["solar_rates"]), 3)

    def test_solar_limits(self):
        f = hub.insights.solar_target
        sky = {"low": 9, "sun_in": 60}
        self.assertEqual(f(21, 21, sky, None, 0.5), 20.5)
        self.assertEqual(f(21, 21, sky, 0.3, 0.1), 20.7)
        for t, w, rate in [(20, sky, 2), (21, None, 2), (21, sky, 0), (21, dict(sky, low=4), 1),
                           (21, dict(sky, sun_in=100), 1)]:
            self.assertEqual(f(21, t, w, rate, 0.5), 21)

    def test_prediction_opt_in_and_overrides(self):
        h = self.h
        h.data["global_mode"] = hub.MODE_AUTO
        now = datetime.now()
        state = SimpleNamespace(state="heat", attributes={"temperature_unit": "°C", "current_temperature": 21,
                                "temperature": 21, "hvac_modes": ["heat"]})
        h.hass.states.get.return_value = state
        partner = SimpleNamespace(captain_outlook=lambda _: {"windows": 1, "low": 11, "sun_in": 30, "shade": 20})
        entries = h.hass.config_entries.async_loaded_entries
        entries.return_value = [SimpleNamespace(runtime_data=partner)]
        with patch.object(hub.logic, "target_at", return_value=21):
            def command():
                return h.desired("x", state, now, {"away": False})
            self.assertFalse(h.captain_rooms())
            h.settings.update(captain_connect=True)
            self.assertEqual(command(), (("heat", 21), None))
            h.settings.update(connect_predict=True)
            self.assertEqual(command(), (("heat", 20.5), "solar"))
            self.assertNotIn("shade", h._solar_summary("x"))
            h.settings.update(connect_dashboard=True)
            self.assertEqual(h._solar_summary("x")["shade"], 20)
            h.override_temp = lambda _: 22
            self.assertEqual(command(), (("heat", 22), "override"))
            h.override_temp = lambda _: None
            h.data["rooms"]["a"]["min_temp"] = 21
            self.assertEqual(command(), (("heat", 21), None))
            h.data["rooms"]["a"]["min_temp"] = 18
            entries.return_value = []
            self.assertEqual(command(), (("heat", 21), None))

    def test_learning_and_forecast(self):
        r = {}
        for m in range(61):
            hub.insights.sample(r, m, 18 + m / 60, True, False, "today", 0.5)
        self.assertEqual(hub.insights.forecast(r, 19, 20), 60)
        self.assertEqual(hub.insights.early_target(r, 19, 18, 20, 45), 20)
        self.assertIsNone(hub.insights.early_target(r, 19, 18, 21, 91))
        self.assertEqual(r["load"], 30.5)
        hub.insights.sample(r, 61, 17, True, False, "tomorrow")
        self.assertEqual(r["until"], 71)
        self.assertEqual(r["load"], 0)

    def test_stalled_requires_continuous_heating(self):
        r = {}
        for m in range(181):
            hub.insights.sample(r, m, 18, m > 119, False, "today")
        self.assertTrue(r["stalled"])
        hub.insights.sample(r, 181, 18, False, False, "today")
        self.assertFalse(r["stalled"])
        self.assertEqual(len(r["points"]), 181)
        self.assertIsNone(hub.insights.forecast(r, 18, 19))

    def test_airing_respects_window_configuration(self):
        self.h.data["learning"] = {"x": {"until": 10**10}}
        self.h.window_action = lambda _: "pause"
        self.assertNotEqual(self.desired(), ("pause", None))
        self.h.settings["detect_airing"] = True
        self.assertEqual(self.desired(), ("pause", None))
        self.h.window_sensors = lambda _: ["binary_sensor.window"]
        self.h.window_state = lambda *_: None
        self.assertNotEqual(self.desired(), ("pause", None))

    def test_preheat_priorities(self):
        h = self.h
        now = datetime(2026, 12, 14, 6, 20)
        h.data["learning"] = {"x": {"rates": [1, 1, 1]}}
        h.settings.update(adaptive_preheat=True, presence_temp=16)
        h._presence_applies = lambda _: True
        h.week_for = lambda *_: {"mon": [{"time": "00:00", "temp": 18}, {"time": "07:00", "temp": 21}]}
        st = SimpleNamespace(attributes={"current_temperature": 20})
        self.assertEqual(h.desired("x", st, now, {"away": False}), (("heat", 21), "preheat"))
        self.assertEqual(h.desired("x", st, now, {"away": True}), (("heat", 18), "away"))
        h.window_sensors = lambda _: ["binary_sensor.missing"]
        h.hass.states.get.return_value = None
        self.assertEqual(h.desired("x", st, now, {"away": False}), (("heat", 18), None))

    def test_vacation_partner_optional(self):
        h = self.h
        h.settings.update(captain_connect=True, connect_vacation=True)
        other = SimpleNamespace(captain_vacation=lambda ids: "x" in ids)
        entries = h.hass.config_entries.async_loaded_entries
        entries.return_value = []
        self.assertFalse(h.presence(datetime.now())["away"])
        entries.return_value = [SimpleNamespace(runtime_data=other)]
        self.assertTrue(h.presence(datetime.now())["away"])
        other.captain_vacation = MagicMock(side_effect=RuntimeError("unloaded"))
        self.assertFalse(h.presence(datetime.now())["away"])
        h.settings["connect_vacation"] = False
        self.assertFalse(h.presence(datetime.now())["away"])

    def test_connect_export(self):
        h = self.h
        h.data["global_mode"] = hub.MODE_AUTO
        h.presence = lambda _: {"away": False}
        st = SimpleNamespace(state="heat", attributes={"temperature": 21, "current_temperature": 19})
        h.hass.states.get.return_value = st
        with patch.object(hub.dt_util, "now", datetime.now):
            self.assertIsNone(h.captain_climate("x"))
            h.settings.update(captain_connect=True, connect_eco=True)
            self.assertTrue(h.captain_climate("x")["eco"])
            st.attributes.pop("current_temperature")
            self.assertIsNone(h.captain_climate("x"))

    def test_room_bounds(self):
        self.h.override_temp = lambda _: 26
        self.assertEqual(self.desired(), ("heat", 22))
        self.h.room_boost = lambda *_: {"temp": 27}
        self.assertEqual(self.desired(), ("heat", 22))
        self.h.room_boost = lambda *_: None
        self.assertEqual(self.desired(True), ("heat", 18))
        self.h.window_action = lambda _: "lower"
        self.h.window_state = lambda *_: "open"
        self.assertEqual(self.desired(), ("heat", 18))
        self.h.window_action = lambda _: "off"
        self.assertEqual(self.desired(), ("off", None))

    def test_cooling_and_no_limits(self):
        self.h.season = lambda: "cool"
        self.assertEqual(self.desired(), ("cool", 22))
        self.h.data["rooms"].clear()
        self.assertEqual(self.desired(), ("cool", 24))

    async def test_invalid_changes_are_atomic(self):
        h = self.h
        with self.assertRaises(ValueError):
            await h.async_save_room_options("a", {"off": True, "min_temp": 25})
        self.assertEqual(h.room_cfg("a"), {"min_temp": 18, "max_temp": 22})
        with self.assertRaises(ValueError):
            await h.async_save_thermostat("x", {"enabled": False, "windows": [], "cool_temp": 45})
        self.assertEqual(h.data["thermostats"]["x"], {"enabled": True})
        with self.assertRaises(ValueError):
            await h.async_save_zone_options("z", {"presence": False, "window_action": "invalid"})
        self.assertTrue(h.data["zones"][0]["presence"])
        h._watch_entities.assert_not_called()
        h._async_changed.assert_not_awaited()

    async def test_valid_changes(self):
        self.h._entities_in = lambda _: ["x"]
        await self.h.async_save_room_options("a", {"max_temp": 23})
        await self.h.async_save_thermostat("x", {"cool_temp": 21})
        self.assertEqual(self.h.room_cfg("a")["max_temp"], 23)
        self.assertEqual(self.h.data["thermostats"]["x"]["cool_temp"], 21)
