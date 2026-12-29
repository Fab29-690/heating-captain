"""Protocol tests with local fixtures and HA registries at the integration boundary."""

from datetime import UTC, datetime, timedelta
import json
from pathlib import Path
from types import SimpleNamespace as NS
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from test_heating import hub, wire


def fixture(name):
    path = Path(__file__).parent / "fixtures" / "connect" / "3.0" / f"{name}.json"
    return json.loads(path.read_text(encoding="utf-8").replace(
        "2026-12-17T09:00:00+00:00", datetime.now(UTC).isoformat()))


class ConnectCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        hass = self.hass = MagicMock()
        self.h = h = hub.HeatingHub(hass, NS(entry_id="local"))
        h.data = dict(settings={**hub.DEFAULT_SETTINGS, "captain_connect": True}, rooms={}, zones=[],
            global_mode="auto", profiles=[{"id": "p"}], active_profile="p", learning={}, thermostats={
            "climate.a": dict(enabled=True), "climate.b": dict(enabled=False)})
        self.state = NS(state="heat", attributes=dict(current_temperature=20.1, temperature=21,
                                                     hvac_action="heating"), last_updated=datetime.now(UTC))
        self.states = {"climate.a": self.state, "cover.front": NS(state="open")}
        hass.states.get.side_effect = self.states.get
        hass.config.units.temperature_unit = "°C"
        self.entities = {"climate.a": NS(area_id=None, id="reg1", device_id="dev1", disabled_by=None),
                         "cover.front": NS(area_id="living", id="reg2", device_id="dev2", disabled_by=None)}
        self.areas = {"living": NS(floor_id="ground"), "kitchen": NS(floor_id=None)}
        for module, method, values in [
            (hub.er, "async_get", self.entities), (hub.ar, "async_get_area", self.areas),
            (hub.fr, "async_get_floor", {"ground": NS()}),
            (hub.dr, "async_get", {"dev1": NS(area_id="living"), "dev2": NS(area_id="living")}),
        ]:
            registry = MagicMock()
            getattr(registry, method).side_effect = values.get
            self.enterContext(patch.object(module, "async_get", return_value=registry))
        self.adapter = a = h.captain_connect
        a.start()
        self.entries = []
        hass.config_entries.async_entries.return_value = self.entries
        self.peer = NS(get_manifest=MagicMock(return_value=fixture("manifest")),
                       get_snapshot=MagicMock(return_value=fixture("snapshot")))
        self.entry = NS(domain="shutter_captain", state=NS(value="loaded"), entry_id="partner",
                        runtime_data=NS(captain_connect=self.peer))
        self.addCleanup(hass.services.async_call.assert_not_called)

    def enable(self):
        self.h.settings["connect_v3"] = True

    def refresh(self):
        self.adapter._refresh()
        return self.adapter.network[1]


class ConnectTests(ConnectCase):
    async def test_old_store_and_opt_in(self):
        a = self.adapter
        self.assertFalse(a.shared)
        self.assertEqual(self.h.captain_rooms(), {"climate.a": "living"})
        self.entries.append(self.entry)
        self.assertEqual(self.refresh()["status"], "permission_required")
        self.peer.get_snapshot.assert_not_called()
        self.assertFalse(a.get_snapshot()["rooms"])
        self.h._async_changed = AsyncMock()
        self.h._watch_entities = MagicMock()
        self.h.async_evaluate = AsyncMock()
        with self.assertRaises(ValueError):
            await self.h.async_save_settings({"connect_v3": "yes"})
        await self.h.async_save_settings({"connect_v3": True})
        self.assertTrue(a.shared)
        self.h._async_changed.assert_awaited_once_with(reevaluate=None)
        self.h.async_evaluate.assert_not_called()
        self.assertEqual(self.refresh()["status"], "connected")
        await self.h.async_save_settings({"connect_v3": False})
        self.assertFalse(any(row.get("rooms") for row in a.network))
        self.enable()
        self.h.settings["captain_connect"] = False
        self.assertFalse(a.get_snapshot()["rooms"])

    def test_contract_ids_and_filter(self):
        self.enable()
        a = self.adapter
        snap = a.get_snapshot("living")
        info = wire.manifest(a.get_manifest(), "heating_captain")
        wire.validate_snapshot(snap, info, "local")
        self.assertFalse(a.get_snapshot("kitchen")["rooms"])
        self.assertNotIn("climate.b", json.dumps(snap))
        caps = snap["rooms"][0]["capabilities"]
        temp, target, demand = [caps[k][0] for k in ("room.temperature", "heating.target", "heating.demand")]
        self.assertEqual(temp["source"], dict(area_id="living", floor_id="ground", plugin_id="heating_captain",
                         entity_id="climate.a", entity_registry_id="reg1", device_id="dev1", config_entry_id="local"))
        self.assertEqual((temp["value"], temp["unit"], target["kind"], demand["value"]),
                         (20.1, "°C", "requested", True))
        temp["value"] = 100
        self.assertEqual(a.get_snapshot()["rooms"][0]["capabilities"]["room.temperature"][0]["value"], 20.1)
        self.assertEqual(self.state.attributes["current_temperature"], 20.1)

    def test_override_removed_renamed(self):
        self.enable()
        cfg = self.h.data["thermostats"]["climate.a"]
        cfg["area_id"] = "kitchen"
        self.refresh()
        self.assertIn(["conflict", "climate.a", "living", "kitchen"], self.adapter.network[0]["issues"])
        self.assertFalse(self.adapter.get_snapshot("living")["rooms"])
        self.areas.pop("kitchen")
        self.assertFalse(self.adapter.get_snapshot()["rooms"])
        cfg.clear()
        cfg["enabled"] = True
        self.entities["climate.new"] = self.entities.pop("climate.a")
        self.states["climate.new"] = self.states.pop("climate.a")
        self.assertFalse(self.adapter.get_snapshot()["rooms"])

    def test_missing_stale_and_offline(self):
        self.enable()
        self.state.attributes.update(current_temperature=float("nan"), hvac_action=None)
        self.state.last_updated -= timedelta(hours=2)
        caps = self.adapter.get_snapshot()["rooms"][0]["capabilities"]
        self.assertEqual(caps["heating.target"][0]["quality"], "stale")
        self.assertIsNone(caps["room.temperature"][0]["value"])
        self.assertIsNone(caps["heating.demand"][0]["value"])
        self.state.state = "unavailable"
        for samples in self.adapter.get_snapshot()["rooms"][0]["capabilities"].values():
            self.assertEqual(samples[0]["quality"], "unavailable")
            self.assertIsNone(samples[0]["value"])

    def test_event_delta_batch_and_no_echo(self):
        self.enable()
        self.entries.append(self.entry)
        self.refresh()
        fire = self.hass.bus.async_fire
        wire.validate_event(fire.call_args.args[1])
        fire.reset_mock()
        a = self.adapter
        a._partner_event(NS(data={**fixture("event"), "source": "heating_captain"}))
        a._partner_event(NS(data={}))
        self.assertIsNone(a.pending)
        a._partner_event(NS(data=fixture("event")))
        self.assertIsNotNone(a.pending)
        self.state.last_updated = datetime.now(UTC)
        self.refresh()
        fire.assert_not_called()
        event = NS(data={"entity_id": "climate.a"}, context=NS(id="test"))
        self.hass.loop.call_later.reset_mock()
        a._state_event(event)
        a._state_event(event)
        self.hass.loop.call_later.assert_called_once()
        self.state.attributes["temperature"] = 19
        self.refresh()
        fire.assert_called_once()
        name, payload = fire.call_args.args
        self.assertEqual(name, "captain_connect_updated")
        self.assertEqual(payload["changed_capabilities"], ["heating.target"])
        self.assertEqual(payload["correlation_id"], "test")
        self.assertNotIn("climate.a", str(payload))
        self.h.settings["connect_v3"] = False
        self.refresh()
        self.refresh()
        self.assertEqual(fire.call_count, 2)
        self.assertEqual(fire.call_args.args[1]["area_ids"], [])

    def test_lifecycle_and_versions(self):
        self.enable()
        self.refresh()
        self.assertTrue(all(r["status"] == "not_installed" for r in self.adapter.network[1:]))
        self.entries.append(self.entry)
        self.entry.state.value = "not_loaded"
        self.assertEqual(self.refresh()["status"], "not_loaded")
        self.entry.state.value = "loaded"
        self.entry.runtime_data = NS(captain_connections=lambda: {})
        self.assertEqual(self.refresh()["status"], "limited")
        self.entry.runtime_data = NS(captain_connect=self.peer)
        info = self.peer.get_manifest.return_value
        for version, state in [("2.0", "limited"), ("3.1", "limited"), ("4.0", "incompatible")]:
            info["connect_version"] = version
            self.assertEqual(self.refresh()["status"], state)
        self.peer.get_snapshot.assert_not_called()
        info["connect_version"] = "3.0"
        self.assertEqual(self.refresh()["status"], "connected")
        self.entries.clear()
        self.refresh()
        self.assertFalse(self.adapter.last)
        self.adapter.schedule()
        self.adapter.stop()
        self.hass.loop.call_later.return_value.cancel.assert_called_once()
        self.assertFalse(self.adapter.get_snapshot()["rooms"])

    def test_future_capabilities_and_permission(self):
        self.enable()
        self.entries.append(self.entry)
        self.entry.domain = "future_partner"
        info = self.peer.get_manifest.return_value
        info.update(plugin_id=self.entry.domain, capabilities=["future.example"], status="permission_required")
        self.assertEqual(self.refresh()["status"], "permission_required")
        self.peer.get_snapshot.assert_not_called()
        info.update(status="ready")
        self.peer.get_snapshot.return_value.update(plugin_id=self.entry.domain, rooms=[])
        self.assertEqual(self.refresh()["capabilities"], ["future.example"])
        self.peer.get_snapshot.side_effect = PermissionError()
        self.assertEqual(self.refresh()["status"], "permission_required")

    def test_partner_contract_and_invalid_data(self):
        self.enable()
        self.entries.append(self.entry)
        row = self.refresh()
        self.assertEqual(row["rooms"], [{"area_id": "living", "devices": ["cover.front", "dev2"]}])
        self.assertTrue(row["last"])
        snap = self.peer.get_snapshot.return_value
        snap.update(token="secret")
        self.assertNotIn("secret", str(self.refresh()))
        sample = snap["rooms"][0]["capabilities"]["shutter.state"][0]
        sample["source"]["config_entry_id"] = "other"
        self.assertEqual(self.refresh()["status"], "error")
        sample["source"]["config_entry_id"] = "partner"
        sample["measured_at"] = (datetime.now(UTC)-timedelta(days=1)).isoformat()
        self.assertEqual(self.refresh()["status"], "limited")
        snap["generated_at"] = sample["measured_at"]
        self.assertEqual(self.refresh()["status"], "error")
        self.peer.get_snapshot.side_effect = RuntimeError("secret")
        self.assertNotIn("secret", str(self.refresh()))
        self.assertEqual(self.refresh()["status"], "error")
