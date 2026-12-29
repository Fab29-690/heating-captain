import assert from "node:assert/strict";

let Panel;
globalThis.window = globalThis;
globalThis.HTMLElement = class { attachShadow() {} };
globalThis.customElements = { get() {}, define(name, cls) { if (name === "heating-captain-panel") Panel = cls; } };
await import("../custom_components/heating_captain/frontend/heating-captain-panel.js");
const panel = Object.create(Panel.prototype);
const settings = { connect_predict: true, captain_connect: false };
panel._snap = { settings, thermostats: [] };
panel._hass = { states: {} };
panel.H = { lang: () => "de", outdoorCandidates: () => [], outdoor: () => null,
  fmt: String, esc: String, t: String };
panel._energyNums = panel._ePrice = () => null;
panel._role = () => "admin";
assert.match(panel._settings(), /data-setup-guide/);
panel._stab = "dashboard";
panel._dashboard = () => "";
assert.doesNotMatch(panel._settings(), /data-setup-guide/);
const paused = panel._connectPage();
assert.match(paused, /data-intel="connect_predict" checked disabled/);
assert.doesNotMatch(paused, /data-intel="captain_connect"[^>]*disabled/);
assert.equal(paused.match(/data-intel="connect_[^"]+"[^>]*disabled/g).length, 13);
settings.captain_connect = true;
assert.match(panel._connectPage(), /data-intel="connect_thermal"[^>]*disabled/);
settings.connect_v3 = settings.connect_thermal = true;
assert.doesNotMatch(panel._connectPage(), /data-intel="connect_[^"]+"[^>]*disabled/);
assert.equal(panel._connect.constructor.name, "AsyncFunction");
assert.doesNotMatch(panel._analysis(), /data-intel="captain_connect"/);
panel._name = id => id;
panel._snap.connections = [{ active:true, forecast:"stale", age:65,
  links:[{thermostat:"climate.test", cover:"cover.test", name:"Terrasse", online:true}] }];
panel._snap.thermostats = [{enabled:true, entity_id:"climate.test", reason:"solar",
  applied:20, contacts:["binary_sensor.door"]}];
panel._hass.states["climate.test"] = {state:"heat", attributes:{current_temperature:21}};
const page = panel._connectPage();
for (const part of ["Veraltet · 65 min", "Terrasse", "cover.test", "binary_sensor.door", "Absenkung wegen erwarteter Sonne"]) {
  assert.ok(page.includes(part), part);
}
panel._snap.connect_deviations = [{ signature:"0123456789abcdef", rule:"window.azimuth", entity_id:"cover.test", pause:true,
  accepted:false, sides:[{plugin_id:"fab3d",value:215},{plugin_id:"shutter_captain",value:180}] }];
const hints = panel._connectPage();
for (const part of ["Abweichungen (1)", "215°", "pausiert für dieses Gerät", "Ist so gewollt", 'data-cc-signature="0123456789abcdef"']) {
  assert.ok(hints.includes(part), part);
}
const widget = panel._widget({type:"connect",id:"test"}, {});
assert.match(widget, /data-gotab="connect"/);
assert.match(widget, /Verbunden/);
panel._snap.connections[0].test = true;
assert.match(panel._connectionStatus(true), /Testmodus/);
for (const role of ["user", "readonly"]) {
  panel._role = () => role;
  assert.doesNotMatch(panel._settingsGeneral(), /data-setup-guide/);
  assert.match(panel._connectPage(), /data-intel="captain_connect" checked disabled/);
}

// Use the card's real HTML encoder and the panel's own role resolution.
const ui = new Panel();
await ui._ready;
const text = 'A<test>&"';
const encoded = "A&lt;test&gt;&amp;&quot;";
ui._hass = {user:{id:"u",is_admin:false}, states:{
  "sensor.chart":{state:"12",attributes:{unit_of_measurement:text}},
  "water_heater.test":{attributes:{step:text,temperature:text}}
}};
ui._snap = {role:"readonly",profiles:[],settings:{
  outdoor_entity:"sensor.out", flow_supply_entity:"sensor.supply", flow_return_entity:"sensor.return"
}};
assert.equal(ui._role(),"readonly");
ui._snap.role = "admin";
assert.equal(ui._role(),"admin");
ui.H = {...ui.H,lang:()=>"en",outdoor:()=>({temp:20,label:text,unit:"C"}),
  entityValue:(_,id)=>({num:16,unit:id==="sensor.return"?text:"C"})};
ui._energyNums = () => null;
ui._contacts = () => [];
ui._loadHistory = () => ({});
ui._chartWidth = () => 650;
function assertEncoded(html, count) {
  assert.ok(!html.includes(text));
  assert.ok(html.split(encoded).length-1 >= count);
}
assertEncoded(ui._dashKpis([],["out","supply"]),2);
assertEncoded(ui._customChart({entities:["sensor.chart"],hours:24}),1);
assertEncoded(ui._plantEditor({entity:"water_heater.test",id:"x"}),2);
ui._snap.connect_network = [{plugin_id:text,plugin_version:text,connect_version:"3.0",status:"connected",
  capabilities:[text],rooms:[{area_id:text,devices:[text]}],issues:[["conflict",text]]}];
assertEncoded(ui._connectNetwork(),6);
assert.match(ui._connectNetwork(), /Connected/);
ui.H.lang=()=>"de";
assert.match(ui._connectNetwork(), /Abweichende Zuordnung/);
ui._snap.role="readonly";
assert.equal(ui._connectNetwork(),"");
