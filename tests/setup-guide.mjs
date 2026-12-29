import assert from "node:assert/strict";
import { guideAdapter } from "../custom_components/heating_captain/frontend/setup.js";

const week = Object.fromEntries(["mon","tue","wed","thu","fri","sat","sun"].map(d => [d, [{ time: "06:00", temp: 21 }]]));
const thermostat = (id, area, enabled) => ({ entity_id: id, area_id: area, ha_area_id: area, area_override: null, enabled, offset: 0,
  windows: [], contacts: [], valve_entity: "", cooling: false, schedules: { komfort: week, urlaub: week } });
const server = {
  global_mode: "auto", active_profile: "komfort", profiles: [{ id: "komfort", name: "Komfort" }, { id: "urlaub", name: "Urlaub" }],
  areas: [{ area_id: "bad", name: "Bad" }, { area_id: "wohnen", name: "Wohnzimmer" }], rooms: { bad: { mode: "manual", profile: "komfort" } },
  thermostats: [thermostat("climate.bad", "bad", false), thermostat("climate.wohnen", "wohnen", true)],
  connect_network: [{ plugin_id: "heating_captain", status: "ready" }, { plugin_id: "shutter_captain", status: "connected" }, { plugin_id: "light_captain", status: "not_installed" }],
  settings: { min_temp: 5, max_temp: 30, step: 0.5, operation: "heat", outdoor_entity: "", force_heat_mode: true, window_action: "lower", window_temp: 12,
    window_delay: 60, detect_airing: false, presence_enabled: false, presence_persons: [], presence_temp: 17, presence_delay: 15, presence_return_km: 0,
    flow_heating_type: "heatpump", flow_supply_entity: "", flow_return_entity: "", flow_energy_type: "power", flow_energy_entity: "", energy_price: 0,
    energy_price_entity: "", energy_currency: "€", circuits: [], adaptive_preheat: false, boost_temp: 24, boost_minutes: 60, notify_service: "",
    notify_persistent: false, captain_connect: true, connect_v3: true, connect_thermal: true, connect_modes: false, connect_vacation: false, connect_holiday_week: false,
    connect_geometry: true, connect_light: false, connect_eco: false, connect_test: false,
    mould_warning: false, mould_rooms: [], mould_building: "normal", valve_protect: false, valve_protect_thermostats: [], valve_protect_day: "sat", valve_protect_time: "11:00" },
};
const state = (id, attributes = {}, value = "off") => [id, { entity_id: id, state: value, attributes }];
const calls = [];
const panel = {
  _snap: structuredClone(server),
  _name: id => id, _areaName: id => server.areas.find(a => a.area_id === id)?.name || id, getAttribute: () => "anthracite",
  _setSnap(snap) { this._snap = snap; },
  H: { lang: () => "de", t: x => x, HEATING_TYPES: [{ id: "heatpump", name: "Wärmepumpe" }],
    outdoorCandidates: () => [{ entity_id: "weather.home", name: "Zuhause", weather: true }] },
  _hass: {
    user: { id: "u" }, services: { notify: { mobile_app_test: {}, notify: {} } }, devices: {},
    entities: { "climate.bad": { device_id: "d1" }, "sensor.bad_ventil": { device_id: "d1" }, "binary_sensor.bad": { area_id: "bad" } },
    states: Object.fromEntries([state("climate.bad"), state("climate.wohnen"), state("person.a", {}, "home"), state("sensor.bad_ventil"),
      state("binary_sensor.bad", { device_class: "window" }), state("sensor.vorlauf", { device_class: "temperature", friendly_name: "Vorlauf" })]),
    async callWS({ type, ...msg }) {
      calls.push([type, msg]);
      if (type.endsWith("save_settings")) {
        const { circuits, ...rest } = msg.settings;
        Object.assign(server.settings, rest);
        if (circuits) server.settings.circuits = circuits.map((c, i) => ({ id: "c" + i, flow: "", ...c }));
      }
      if (type.endsWith("save_thermostat")) {
        const { entity_id, area_id, schedules, ...rest } = msg, row = server.thermostats.find(x => x.entity_id === entity_id);
        Object.assign(row, rest, area_id === undefined ? {} : { area_override: area_id, area_id: area_id || row.ha_area_id });
        Object.assign(row.schedules, schedules);
      }
      return structuredClone(server);
    },
  },
};
const guide = guideAdapter(panel);
const topic = id => guide.topics().find(x => x.id === id);
const fields = flow => flow.steps().flatMap(step => step().fields || []);
const names = flow => fields(flow).map(f => f[0]);

// Every setting is explained, every step has an introduction, and opening a topic never changes anything.
for (const x of guide.topics()) {
  const flow = x.create("climate.bad");
  assert.deepEqual(flow.changes(), {}, x.id);
  for (const step of flow.steps()) assert.ok(step().title && step().body, x.id);
  for (const f of fields(flow)) assert.ok(f[5]?.help, `${x.id}: ${f[0]} without explanation`);
}

// Only changed settings are sent.
let flow = topic("basics").create();
const outdoor = fields(flow).find(f => f[0] === "outdoor_entity");
assert.equal(outdoor[5].suggest.value, "weather.home");
flow.draft.outdoor_entity = "weather.home";
await flow.save();
assert.deepEqual(calls.at(-1), ["heating_captain/save_settings", { settings: { outdoor_entity: "weather.home" } }]);
assert.equal(topic("basics").state, "ok");

// A new plan replaces the effective profile only. The bathroom is recognised by its name.
flow = topic("rooms").create("climate.bad");
assert.deepEqual([flow.draft.kind, flow.draft.day, flow.draft.night], ["bath", 22, 18]);
flow.draft.enabled = flow.draft.newPlan = true;
assert.match(flow.warning(), /Manuell.*Komfort/);
assert.ok(names(flow).includes("morning"), "the times appear once a new plan is chosen");
assert.deepEqual(fields(flow).find(f => f[0] === "windows")[5].suggest.value, ["binary_sensor.bad"]);
assert.equal(fields(flow).find(f => f[0] === "valve_entity")[5].suggest.value, "sensor.bad_ventil");
await flow.save();
assert.deepEqual(Object.keys(calls.at(-1)[1].schedules), ["komfort"]);
assert.equal(calls.at(-1)[1].schedules.komfort.sat[0].temp, 22);

// Values changed elsewhere are not overwritten.
flow = topic("windows").create();
flow.draft.window_temp = 10;
server.settings.window_temp = 15;
const before = calls.length;
await assert.rejects(flow.save(), /inzwischen/);
assert.deepEqual(calls.slice(before).map(c => c[0]), ["heating_captain/get"]);
panel._snap = structuredClone(server);

// Presence without a person has no effect, so it cannot be saved.
flow = topic("presence").create();
assert.ok(!names(flow).includes("presence_temp"));
flow.draft.presence_enabled = true;
assert.ok(names(flow).includes("presence_temp"));
assert.ok(flow.steps()[0]().validate());
flow.draft.presence_persons = ["person.a"];
assert.equal(flow.steps()[0]().validate(), "");

// Mould warning and valve protection: off at first, one switch turns them on and off again.
flow = topic("mould").create();
assert.deepEqual([flow.draft.mould_warning, names(flow)], [false, ["mould_warning"]]);
flow.draft.mould_warning = true;
assert.ok(names(flow).includes("mould_rooms"));
await flow.save();
assert.deepEqual(calls.at(-1)[1], { settings: { mould_warning: true } });
assert.equal(topic("mould").state, "ok");
flow = topic("mould").create();
flow.draft.mould_warning = false;
await flow.save();
assert.equal(server.settings.mould_warning, false);
server.thermostats[1].valve_care = panel._snap.thermostats[1].valve_care = { own: true };
flow = topic("valves").create();
assert.deepEqual([flow.draft.valve_protect, names(flow)], [false, ["valve_protect"]]);
assert.match(flow.steps()[0]().hint, /climate\.wohnen.*selbst einmal pro Woche/);
flow.draft.valve_protect = true;
assert.ok(flow.steps()[0]().validate(), "at least one valve has to be chosen");
flow.draft.valve_protect_thermostats = ["climate.wohnen"];
assert.equal(flow.steps()[0]().validate(), "");
await flow.save();
assert.deepEqual(calls.at(-1)[1], { settings: { valve_protect: true, valve_protect_thermostats: ["climate.wohnen"] } });

// Existing circuits are kept.
for (const id of ["climate.bad", "climate.wohnen"]) {
  flow = topic("circuits").create();
  flow.draft.add = [id];
  await flow.save();
}
assert.deepEqual(server.settings.circuits.map(c => c.thermostat), ["climate.bad", "climate.wohnen"]);

// Captain Connect: sharing is never turned on by the guide itself, dependent switches follow their parent, hidden choices are kept.
flow = topic("connect").create();
assert.ok(names(flow).includes("connect_eco"));
assert.ok(names(flow).includes("connect_holiday_week"));
assert.ok(!names(flow).includes("connect_light"), "no switch for a partner that is not installed");
assert.equal(flow.warning(), "");
flow.draft.connect_v3 = false;
assert.ok(!names(flow).includes("connect_thermal"));
assert.match(flow.warning(), /bekommen diese Daten dann nicht mehr/);
assert.deepEqual(flow.changes(), { connect_v3: false });
for (const key of ["captain_connect", "connect_v3", "connect_thermal"]) panel._snap.settings[key] = false;
flow = topic("connect").create();
assert.ok(["captain_connect", "connect_v3", "connect_thermal"].every(k => flow.draft[k] === false));
assert.ok(!names(flow).includes("connect_modes"));
console.log("setup guide ok");
