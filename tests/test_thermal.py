"""Heating, partner and lifecycle regression tests under the simulated HA boundary."""

from datetime import datetime, UTC, timedelta
from types import SimpleNamespace as NS
from unittest.mock import patch, AsyncMock, MagicMock

from test_connect_v3 import ConnectCase, fixture
from test_heating import thermal, hub


class ThermalTests(ConnectCase):
    def setUp(self):
        super().setUp()
        self.enable()
        self.h.settings.update(connect_thermal=True)
        self.h.data.update(rooms={}, global_mode="auto", zones=[], profiles=[{"id": "p"}],
                           active_profile="p", learning={})
        self.state.attributes.update(current_humidity=44, target_temp_step=0.5, hvac_modes=["heat"])
        self.states["cover.front"] = NS(state="open", attributes={"current_position": 90},
                                        last_updated=datetime.now(UTC))
        self.config = self.h.data["thermostats"]["climate.a"]

    def caps(self):
        return self.adapter.get_snapshot("living")["rooms"][0]["capabilities"]

    def sensor(self, key, value, unit):
        self.states[key] = NS(state=str(value), attributes={"unit_of_measurement": unit},
                              last_updated=datetime.now(UTC))

    def partner(self, domain, cap, values):
        info = fixture("manifest")
        info.update(plugin_id=domain, status="connected", capabilities=[cap], config_entry_id="partner")
        snap = fixture("snapshot")
        snap.update(plugin_id=domain, config_entry_id="partner")
        source = dict(entity_id=None, entity_registry_id=None, device_id=None, area_id="living")
        snap["rooms"][0]["capabilities"] = {cap: [dict(source=source, **values)]}
        self.entry.domain = domain
        self.peer.get_manifest.return_value = info
        self.peer.get_snapshot.return_value = snap
        self.entries.append(self.entry)
        return source

    def test_planned_reported_and_activity(self):
        with patch.object(hub.logic, "target_at", return_value=23):
            caps = self.caps()
        item = caps["heating.target"][0]
        self.assertEqual(item["planned"]["value"], 23)
        self.assertEqual(item["reported"]["value"], 21)
        self.assertEqual(item["deviation"]["value"], -0.9)
        self.assertTrue(caps["heating.demand"][0]["heating"]["value"])
        self.assertTrue(caps["heating.demand"][0]["heating_active"]["value"])
        self.assertEqual(caps["room.climate"][0]["humidity"]["value"], 44)
        self.assertNotIn("building.mode", caps)
        self.assertEqual(self.adapter.get_manifest()["status"], "connected")
        self.assertIn("measured_at", self.adapter.get_snapshot_flat()["rooms"][0]["capabilities"]["room.temperature"][0])
        self.refresh()
        self.hass.bus.async_fire.reset_mock()
        self.refresh()
        self.hass.bus.async_fire.assert_not_called()

    def test_cooling_and_multiple_thermostats(self):
        self.h.settings.update(operation="heat_cool", season="cool")
        self.h.data["thermostats"]["climate.b"].update(enabled=True, area_id="living")
        self.states["climate.b"] = NS(state="cool", attributes=dict(current_temperature=26, temperature=24,
            hvac_action="idle", hvac_modes=["cool"]), last_updated=datetime.now(UTC))
        a, b = self.caps()["heating.demand"]
        self.assertFalse(a["cooling"]["value"])
        self.assertTrue(b["cooling"]["value"])
        self.assertFalse(b["cooling_active"]["value"])
        self.assertEqual(b["source"]["entity_id"], "climate.b")

    def test_missing_offline_and_unknown(self):
        self.state.attributes.update(current_temperature=float("inf"), temperature=None, current_humidity=122)
        self.assertIsNone(self.caps()["heating.demand"][0]["heating"]["value"])
        self.assertIsNone(self.caps()["room.climate"][0]["humidity"]["value"])
        self.state.last_updated -= timedelta(hours=2)
        self.assertEqual(self.caps()["heating.demand"][0]["heating_active"]["quality"], "stale")
        self.state.state = "unavailable"
        self.assertIsNone(self.h.captain_energy("climate.a"))
        self.assertIsNone(self.h.captain_climate("climate.a"))

    def test_circuits(self):
        cfg = dict(id="first", area_id="living", name="Circuit", type="floor")
        for key, val, unit in (("supply", 42, "°C"), ("return", 35, "°C"), ("valve", 61, "%"),
                               ("flow", 1.5, "L/min"), ("power", 400, "W"), ("energy", 9, "kWh")):
            cfg[key] = "sensor." + key
            self.sensor(cfg[key], val, unit)
        self.h.settings["circuits"] = self.h._clean_circuits([cfg])
        item = self.caps()["heating.circuit"][0]
        self.assertEqual(item["spread"]["value"], 7)
        self.assertEqual(item["power"]["value"], 400)
        self.assertEqual(item["energy"]["value"], 9)
        self.sensor("sensor.return", 95, "°F")
        self.assertIsNone(self.caps()["heating.circuit"][0]["spread"]["value"])

    def test_manual_window_override_and_dry_run(self):
        self.assertEqual(self.h.captain_energy("climate.a")["temp"], 20.1)
        self.assertEqual(self.h.captain_climate("climate.a")["target"], 21)
        self.h.data["global_mode"] = "manual"
        self.assertIsNone(self.h.captain_climate("climate.a"))
        self.assertIsNone(self.caps()["heating.demand"][0]["solar_gain"]["value"])
        self.h.data["global_mode"] = "auto"
        with patch.object(self.h, "override_temp", return_value=24):
            self.assertIsNone(self.h.captain_climate("climate.a"))
        self.config["windows"] = ["binary_sensor.door"]
        self.states["binary_sensor.door"] = NS(state="on", last_changed=datetime.now()-timedelta(hours=1),
                                               last_updated=datetime.now(UTC))
        self.assertIsNone(self.h.captain_climate("climate.a"))
        self.assertTrue(self.caps()["window.state"][0]["opened"]["value"])
        self.config["windows"] = []
        self.h.settings.update(connect_test=True, connect_predict=True)
        self.assertIsNone(self.h.captain_energy("climate.a"))
        self.assertIsNone(self.h.captain_climate("climate.a"))
        self.assertIsNone(self.caps()["heating.demand"][0]["shade"]["value"])
        self.refresh()

    def test_actual_shutter_shape(self):
        self.partner("shutter_captain", "shutter.state", {})
        self.peer.get_snapshot.return_value = fixture("shutter43")
        row = self.refresh()
        self.assertEqual(row["status"], "connected")
        self.assertEqual(row["rooms"][0]["inputs"]["cover.front"]["position"], 90)
        self.peer.get_snapshot.return_value["config_entry_id"] = "wrong"
        self.assertEqual(self.refresh()["status"], "error")

    def test_optional_geometry_and_light(self):
        self.partner("captain_3d", "room.geometry", dict(area=measure(20, "m²"), height=measure(3, "m")))
        self.assertEqual(self.refresh()["status"], "permission_required")
        self.peer.get_snapshot.assert_not_called()
        self.h.settings.update(connect_geometry=True)
        self.refresh()
        self.assertEqual(self.adapter.analysis[0]["model"]["volume"], 60)
        self.entries.clear()
        self.refresh()
        self.assertNotIn("volume", self.adapter.analysis[0]["model"])
        power = measure(20, "W")
        self.partner("light_captain", "lighting.state", dict(lighting_power=power))
        self.h.settings.update(connect_light=True)
        self.refresh()
        self.assertEqual(self.adapter.analysis[0]["model"]["lighting_w"], 20)
        power["kind"] = "estimated"
        self.refresh()
        self.assertNotIn("lighting_w", self.adapter.analysis[0]["model"])

    def test_real_time_solar_guard(self):
        h = self.h
        h.settings.update(connect_geometry=True, connect_predict=True, connect_solar=True,
                          connect_learn=True, outdoor_entity="sensor.out")
        self.sensor("sensor.out", 10, "°C")
        self.states["sun.sun"] = NS(state="above_horizon", attributes=dict(elevation=30, azimuth=180),
                                    last_updated=datetime.now(UTC))
        self.state.attributes["current_temperature"] = 21
        h.data["learning"]["climate.a"] = dict(rates=[1, 1, 1], solar_rates=[1, 1, 1])
        forecast = dict(sun_in=30, low=8, high=12, windows=1)
        h._outlook = lambda _: forecast
        h.captain_connections_status = lambda: [dict(active=True, test=False,
            links=[dict(thermostat="climate.a", cover="cover.front", online=True)])]
        src = self.partner("shutter_captain", "shutter.state", dict(position=measure(90, "%")))
        src.update(entity_id="cover.front", entity_registry_id="reg2", device_id="dev2")
        self.entry = NS(domain="captain_3d", state=NS(value="loaded"), entry_id="partner")
        self.peer = NS(get_manifest=MagicMock(), get_snapshot=MagicMock())
        self.entry.runtime_data = NS(captain_connect=self.peer)
        self.partner("captain_3d", "window.geometry", dict(orientation=measure(180, "°")))
        def desired():
            return h.desired("climate.a", self.state, datetime.now())[0]
        with patch.object(hub.logic, "target_at", return_value=21):
            self.assertEqual(desired(), ("heat", 20.5))
            self.states["sun.sun"].attributes["azimuth"] = 0
            self.assertEqual(desired(), ("heat", 21))
            self.states["sun.sun"].attributes["azimuth"] = 180
            h.settings["connect_test"] = True
            self.assertEqual(desired(), ("heat", 21))
            self.refresh()
            self.assertEqual(self.adapter.analysis[0]["solar"]["proposed"], 20.5)
            h.settings["connect_test"] = False
            self.peer.get_manifest.return_value["status"] = "permission_required"
            self.assertEqual(desired(), ("heat", 21))

    def test_profiles_and_privacy(self):
        self.h.settings.update(connect_modes=True, presence_enabled=True, presence_persons=["person.private"])
        self.states["person.private"] = NS(state="home", attributes={}, last_changed=datetime.now())
        snap = self.caps()
        self.assertTrue(snap["building.mode"][0]["presence"]["value"])
        self.assertNotIn("person.private", str(snap))
        self.h.settings["connect_modes"] = False
        self.assertNotIn("building.mode", self.caps())

    def test_snapshot_does_not_change_heating_season(self):
        self.sensor("sensor.out", 30, "°C")
        self.h.settings.update(operation="heat_cool", season="auto", outdoor_entity="sensor.out")
        self.assertEqual(self.caps()["heating.control"][0]["mode"]["value"], "cool")
        self.assertEqual(self.h._season_auto, "heat")

    def test_stale_shutter_never_enables_gain(self):
        self.partner("shutter_captain", "shutter.state", {})
        data = fixture("shutter43")
        data["rooms"][0]["capabilities"]["shutter.state"][0]["position"].update(
            quality="stale", value=None)
        self.peer.get_snapshot.return_value = data
        row = self.refresh()
        self.assertEqual(row["status"], "limited")
        self.assertNotIn("position", row["rooms"][0]["inputs"]["cover.front"])

    def test_estimates(self):
        data = dict(window_area=4, wall_area=25, window_u=1, wall_u=0.4,
                    irradiance=100, transmittance=0.5, lighting_power=10)
        model = thermal.estimate({"rates": [1, 1, 2]}, 20, 21, 0, data)
        self.assertEqual((model["loss_w"], model["solar_w"], model["demand_w"]), (280, 200, 84))
        self.assertEqual(model["eta"], 60)
        self.assertNotIn("loss_w", thermal.estimate({}, 20, 21, 0, {}))

    async def test_reload_and_opt_out(self):
        self.h._store = AsyncMock()
        self.h._async_changed = AsyncMock()
        self.h._watch_entities = MagicMock()
        self.h.async_evaluate = AsyncMock()
        self.h.settings.update(connect_predict=True, connect_solar=True, connect_geometry=True)
        self.h._reason["climate.a"] = "solar"
        self.refresh()
        await self.h.async_save_settings({"connect_geometry": False})
        self.h.async_evaluate.assert_awaited_once()
        self.assertEqual(self.adapter.analysis, [])
        self.assertEqual(self.adapter.solar_limit("climate.a", 21), 21)
        await self.h.async_unload()
        self.assertFalse(self.adapter.shared)
        self.adapter.start()
        self.assertTrue(self.adapter.shared)
        self.assertFalse(self.adapter.analysis)


def measure(value, unit=None):
    return thermal.reading(value, unit, "measured", datetime.now(UTC).isoformat())
