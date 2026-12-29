"""Rules of the shared Captain Connect 3.1 file. Identical in all plugins."""

from datetime import UTC, datetime, timedelta
import importlib.util
from pathlib import Path
import unittest


def load():
    root = Path(__file__).parents[1]
    path = next((p for p in (root / "captain_contract.py", *root.glob("custom_components/*/captain_contract.py"))
                 if p.exists()))
    spec = importlib.util.spec_from_file_location("_captain_contract", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


c = load()
SHUTTER, HEATING, LIGHT, FAB = c.PLUGINS


def ago(**delta):
    return (datetime.now(UTC) - timedelta(**delta)).isoformat()


def values(plugin, *items, area="kitchen", floor="ground"):
    b = c.Builder(plugin, "entry")
    b.add(area, floor, *items)
    result, issues, _ = c.read(b.result(), plugin, "entry")
    assert not issues, issues
    return result


COVER = dict(entity_id="cover.a", entity_registry_id="reg-cover", device_id="motor")


class Format(unittest.TestCase):
    def test_make_never_guesses(self):
        self.assertEqual(c.make("room.temperature", 21.5, "measured", ago(minutes=1))["quality"], "ok")
        for field, value in (("room.temperature", True), ("room.temperature", float("nan")), ("room.humidity", 101),
                             ("heating.demand", 1), ("shutter.recommendation", "up"), ("device.area", "")):
            item = c.make(field, value, "measured", ago(minutes=1))
            self.assertEqual((item["value"], item["quality"]), (None, "unavailable"), field)
        self.assertEqual(c.make("room.temperature", 21, "measured", ago(minutes=61))["quality"], "stale")
        self.assertEqual(c.make("room.temperature", 21, "measured")["quality"], "unavailable")

    def test_celsius(self):
        self.assertEqual(c.celsius(68, "°F"), 20)
        self.assertEqual(c.celsius(293.15, "K"), 20)
        self.assertIsNone(c.celsius(20, None))
        self.assertIsNone(c.celsius(True, "°C"))

    def test_one_bad_value_does_not_silence_the_partner(self):
        b = c.Builder(HEATING, "entry", {"0123456789abcdef"})
        good = c.make("room.temperature", 21, "measured", ago(minutes=1), entity_id="climate.a")
        b.add("kitchen", None, good, dict(good, field="room.future"), dict(good, unit="°F"), dict(good, value="21"),
              dict(good, at=ago(minutes=-5)), dict(good, source=None), "text", dict(good, value=None))
        raw = b.result()
        raw["rooms"].append({"area_id": None})
        got, issues, accepted = c.read(raw, HEATING, "entry")
        self.assertEqual([v["value"] for v in got], [21])
        self.assertEqual(len(issues), 8)
        self.assertIn(("unknown_field", "room.future"), issues)
        self.assertEqual(accepted, {"0123456789abcdef"})

    def test_envelope(self):
        raw = c.Builder(HEATING, "entry").result()
        self.assertEqual(c.read(raw, HEATING, "entry"), ([], [], set()))
        for change in (dict(schema_version="3.0"), dict(plugin_id=LIGHT), dict(config_entry_id="x"), dict(rooms={}),
                       dict(generated_at=ago(minutes=6)), dict(generated_at=None)):
            with self.assertRaises(ValueError):
                c.read(raw | change, HEATING, "entry")

    def test_age_limits(self):
        old = values(HEATING, c.make("room.temperature", 21, "measured", ago(minutes=40)))[0]
        self.assertTrue(c.usable(old))
        self.assertFalse(c.usable(old, c.CONTROL_AGE))
        fixed = values(SHUTTER, c.make("window.azimuth", 180, "configured", **COVER))[0]
        self.assertTrue(c.usable(dict(fixed, at=ago(days=3)), c.CONTROL_AGE))


class Compare(unittest.TestCase):
    def found(self, *groups, areas=None, floors=None):
        return c.compare([v for g in groups for v in g], areas or {}, floors or {})

    def test_equal_values_are_silent(self):
        azimuth = [values(p, c.make("window.azimuth", v, "configured", **COVER)) for p, v in ((SHUTTER, 355), (FAB, 9))]
        self.assertEqual(self.found(*azimuth, floors={"kitchen": "ground"}), [])
        area = values(SHUTTER, c.make("device.area", "kitchen", "configured", **COVER))
        self.assertEqual(self.found(area, areas={"reg-cover": "kitchen"}), [])
        self.assertEqual(self.found(area), [])

    def test_azimuth_over_tolerance_pauses(self):
        d, = self.found(*(values(p, c.make("window.azimuth", v, "configured", **COVER)) for p, v in ((SHUTTER, 350), (FAB, 6))))
        self.assertTrue(d["pause"] and d["repair"])
        self.assertEqual(d["entity_id"], "cover.a")
        self.assertEqual({s["plugin_id"]: s["value"] for s in d["sides"]}, {SHUTTER: 350, FAB: 6})

    def test_area_against_home_assistant(self):
        d, = self.found(values(SHUTTER, c.make("device.area", "kitchen", "configured", **COVER)), areas={"reg-cover": "office"})
        self.assertEqual((d["rule"], d["pause"]), ("device.area", True))

    def test_floor_thermostat_contact(self):
        d, = self.found(values(FAB, c.make("room.height", 2.5, "configured"), floor="attic"), floors={"kitchen": "ground"})
        self.assertEqual((d["rule"], d["pause"], d["area_id"]), ("room.floor", False, "kitchen"))
        d, = self.found(*(values(p, c.make("cover.thermostat", v, "configured", **COVER))
                          for p, v in ((SHUTTER, "climate.a"), (LIGHT, "climate.b"))))
        self.assertTrue(d["pause"])
        door = dict(entity_id="binary_sensor.door")
        contact = lambda p, v: values(p, c.make("window.contact", v, "measured", ago(minutes=1), **door))
        self.assertEqual(self.found(contact(SHUTTER, "tilted"), contact(HEATING, "open")), [])
        self.assertEqual(len(self.found(contact(SHUTTER, "closed"), contact(HEATING, "open"))), 1)

    def test_temperature_and_vacation(self):
        temp = lambda p, v: values(p, c.make("room.temperature", v, "measured", ago(minutes=1)))
        self.assertEqual(self.found(temp(SHUTTER, 21), temp(HEATING, 23)), [])
        a, = self.found(temp(SHUTTER, 21), temp(HEATING, 23.5))
        b, = self.found(temp(SHUTTER, 20), temp(HEATING, 24.5))
        self.assertEqual(a["signature"], b["signature"])
        self.assertFalse(a["pause"] or a["repair"])
        vac = lambda p, v: values(p, c.make("building.vacation", v, "calculated"))
        self.assertEqual(len(self.found(vac(SHUTTER, True), vac(HEATING, False))), 1)

    def test_stale_values_are_not_compared(self):
        a = values(SHUTTER, c.make("room.temperature", 15, "measured", ago(minutes=90)))
        b = values(HEATING, c.make("room.temperature", 22, "measured", ago(minutes=1)))
        self.assertEqual(self.found(a, b), [])

    def test_hold_and_accept(self):
        t = c.Tracker()
        one = self.found(*(values(p, c.make("window.contact", v, "measured", ago(minutes=1), entity_id="binary_sensor.d"))
                           for p, v in ((SHUTTER, "closed"), (HEATING, "open"))))
        self.assertEqual(t.update(one, 0), [])
        self.assertEqual(t.update(one, 299), [])
        self.assertEqual(len(t.update(one, 300)), 1)
        self.assertTrue(t.update(one, 301, {one[0]["signature"]})[0]["accepted"])
        t.update([], 302)
        self.assertEqual(t.update(one, 303), [])

    def test_changed_setting_asks_again(self):
        pair = lambda v: self.found(*(values(p, c.make("window.azimuth", x, "configured", **COVER))
                                      for p, x in ((SHUTTER, 180), (FAB, v))))[0]["signature"]
        self.assertEqual(pair(220), pair(220))
        self.assertNotEqual(pair(220), pair(230))


if __name__ == "__main__":
    unittest.main()
