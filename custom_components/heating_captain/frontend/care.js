// Settings page "Schutz & Sicherung": mould warning, valve protection and backup of the settings.
// German texts are the keys of the dictionary in heating-captain-card.js.

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const LEVELS = { ok: ["#22c55e", "Unbedenklich"], watch: ["#f59e0b", "Im Auge behalten"], high: ["#ef4444", "Schimmelgefahr"] };
const TIPS = {
  air: "Lüfte 5 bis 10 Minuten mit weit offenem Fenster, am besten mehrmals am Tag.",
  later: "Draußen ist die Luft gerade fast genauso feucht. Lüften hilft im Moment wenig, warte auf kühlere oder trockenere Luft.",
  window: "Ein Fenster ist offen. Schließe es nach 5 bis 10 Minuten wieder, damit die Wände nicht auskühlen.",
  warmer: "Der Raum ist recht kühl. Auf 18 °C oder etwas mehr geheizt, trocknen die Wände leichter.",
};
const BLOCKED = {
  disabled: "Wird von Heating Captain nicht gesteuert",
  manual: "Steht auf Manuell, Pause beim Ventilschutz",
  offline: "Gerade nicht erreichbar",
  aircon: "Klimagerät, hat kein Heizungsventil",
  cooling: "Kühlt gerade, Pause beim Ventilschutz",
  no_target: "Meldet keine Temperatur, Ventilschutz nicht möglich",
  running: "Es wird gerade schon ein Ventil bewegt.",
};
const ERRORS = {
  backup_format: "Das ist keine Sicherung von Heating Captain. Wähle die Datei, die du hier gespeichert hast.",
  backup_version: "Die Sicherung stammt aus einer neueren Version. Aktualisiere zuerst Heating Captain.",
  backup_undo: "Es gibt keinen vorherigen Stand mehr.",
};
const MAX_FILE = 3 * 1024 * 1024;

/** Colour, short label and tips for one room, or null without a value. */
export function mouldInfo(H, mould) {
  if (!mould) return null;
  const [color, label] = LEVELS[mould.level];
  return { color, label: H.t(label), warn: mould.settled && mould.level !== "ok",
    tips: mould.level === "ok" ? [] : mould.tips.map((x) => H.t(TIPS[x])) };
}

const when = (H, iso) => new Date(iso).toLocaleString({ en: "en-GB", fr: "fr-FR" }[H.lang()] || "de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const options = (rows, value) => rows.map(([v, l]) => `<option value="${v}" ${String(v) === String(value) ? "selected" : ""}>${l}</option>`).join("");
const toggle = (key, on, title, text) => `<label class="check block"><input type="checkbox" data-set="${key}" ${on ? "checked" : ""}><span><b>${title}</b><br><span class="sub">${text}</span></span></label>`;

function mouldCard(panel) {
  const H = panel.H, esc = H.esc, snap = panel._snap, s = snap.settings, states = panel._hass.states;
  const areas = [...new Set(snap.thermostats.filter((t) => t.enabled && t.area_id).map((t) => t.area_id))];
  const sensors = Object.values(states).filter((st) => st.entity_id.startsWith("sensor.") && st.attributes?.device_class === "humidity")
    .map((st) => [st.entity_id, st.attributes.friendly_name || st.entity_id]).sort((a, b) => a[1].localeCompare(b[1]));
  const rows = areas.map((id) => {
    const room = snap.rooms[id] || {}, m = room.mould, info = mouldInfo(H, m);
    const own = room.humidity_entity || "";
    const list = own && !sensors.some((x) => x[0] === own) ? [[own, own], ...sensors] : sensors;
    const watched = !s.mould_rooms.length || s.mould_rooms.includes(id);
    const text = !s.mould_warning || !watched ? H.t("Wird nicht geprüft")
      : !m ? H.t("Kein Messwert für die Luftfeuchte. Wähle einen Sensor aus.")
      : `${m.humidity} % · ${H.fmt(m.temp, 1)} °C · ${m.wall == null ? H.t("ohne Außentemperatur geschätzt") : H.t("an der Außenwand etwa {v} %", { v: m.value })}`;
    return `<div class="srow">
      <label class="check" style="flex:1 1 150px"><input type="checkbox" data-set-list="mould_rooms" value="${esc(id)}" ${s.mould_rooms.includes(id) ? "checked" : ""}><b data-notr>${esc(panel._areaName(id))}</b></label>
      ${info ? `<span class="badge" data-notr style="background:${info.color}22;color:${info.color}">${esc(m.settled ? info.label : H.t("Misst noch"))}</span>` : ""}
      <label class="field">Feuchtesensor<select data-care-humidity="${esc(id)}" style="max-width:240px"><option value="">Automatisch erkennen</option>${list.map(([v, l]) => `<option value="${esc(v)}" ${v === own ? "selected" : ""} data-notr>${esc(l)}</option>`).join("")}</select></label>
      <div class="sub" data-notr style="flex-basis:100%">${esc(text)}${info?.warn ? info.tips.map((x) => `<br>${esc(x)}`).join("") : ""}</div></div>`;
  }).join("");
  return `<div class="card" data-validate>
    <div class="h1">Schimmelwarnung</div>
    <div class="sub">Schimmel wächst dort, wo warme, feuchte Luft auf eine kalte Wand trifft. Heating Captain schätzt aus Raumtemperatur, Luftfeuchte und Außentemperatur, wie feucht es an der kältesten Stelle der Außenwand ist, und warnt dich rechtzeitig mit einem Tipp zum Lüften.</div>
    ${toggle("mould_warning", s.mould_warning, "Vor Schimmel warnen", "Prüft nur und verstellt nichts. Eine Warnung kommt erst, wenn es über Stunden zu feucht ist. Kurzes Duschen löst nichts aus.")}
    <label class="field">Wie gut ist dein Haus gedämmt?<select data-set-str="mould_building">${options([["old", "Älteres Haus, kaum gedämmt"], ["normal", "Normal oder ich weiß es nicht"], ["new", "Neubau oder gut gedämmt"]], s.mould_building)}</select></label>
    <div class="h2 section">Räume</div>
    <div class="sub">Hake die Räume an, die geprüft werden sollen. Ohne Haken werden alle Räume geprüft. Viele Thermostate messen die Luftfeuchte selbst, dann brauchst du keinen eigenen Sensor.</div>
    ${rows || `<p class="sub">Noch kein aktives Thermostat mit Raum.</p>`}
    <button class="btn primary section" data-set-save>Speichern</button>
    <div class="sub section">Das ist eine Schätzung und ersetzt keine Messung an der Wand. Siehst du bereits Schimmel, hole dir fachlichen Rat.</div>
  </div>`;
}

function valveCard(panel) {
  const H = panel.H, esc = H.esc, snap = panel._snap, s = snap.settings;
  const months = MONTHS.map((m, i) => [i + 1, m]);
  const running = snap.thermostats.some((t) => t.valve_care?.until);
  const rows = snap.thermostats.filter((t) => t.enabled || s.valve_protect_thermostats.includes(t.entity_id)).map((t) => {
    const c = t.valve_care || {};
    const notes = [c.until ? H.t("Wird gerade bewegt, bis {t}", { t: when(H, c.until) }) : c.blocked ? H.t(BLOCKED[c.blocked]) : "",
      c.last ? H.t("Zuletzt bewegt: {t}", { t: when(H, c.last) }) : "",
      c.own ? H.t("Laut Hersteller bewegen Heizkörperthermostate dieser Marke ihr Ventil selbst einmal pro Woche. Dann brauchst du den Ventilschutz hier nicht.") : "",
      c.floor ? H.t("Fußbodenheizung: Die Stellantriebe öffnen langsam, 10 bis 15 Minuten sind hier sinnvoll.") : ""].filter(Boolean);
    return `<div class="srow">
      <label class="check" style="flex:1 1 150px"><input type="checkbox" data-set-list="valve_protect_thermostats" value="${esc(t.entity_id)}" ${s.valve_protect_thermostats.includes(t.entity_id) ? "checked" : ""}><b data-notr>${esc(panel._thermLabel(t))}</b></label>
      <button class="btn small" data-care-valve="${esc(t.entity_id)}" ${c.blocked || running ? "disabled" : ""}>Jetzt testen</button>
      ${notes.length ? `<div class="sub" data-notr style="flex-basis:100%">${notes.map(esc).join("<br>")}</div>` : ""}</div>`;
  }).join("");
  return `<div class="card" data-validate>
    <div class="h1">Ventilschutz im Sommer</div>
    <div class="sub">Wird monatelang nicht geheizt, kann ein Heizungsventil festsitzen. Dann bleibt der Heizkörper im Herbst kalt. Der Ventilschutz öffnet die gewählten Ventile einmal pro Woche für ein paar Minuten und stellt danach alles zurück.</div>
    ${toggle("valve_protect", s.valve_protect, "Ventile einmal pro Woche bewegen", "Nur für die Thermostate, die du unten anhakst. Räume auf Manuell werden ausgelassen.")}
    <div class="row wrap gap">
      <label class="field">Wochentag<select data-set-str="valve_protect_day">${options(H.DAYS.map((d) => [d, H.DAY_NAMES[d]]), s.valve_protect_day)}</select></label>
      <label class="field">Uhrzeit<input type="time" required value="${esc(s.valve_protect_time)}" data-set-str="valve_protect_time"></label>
      <label class="field">Dauer (Minuten)<input type="number" min="3" max="15" step="1" value="${s.valve_protect_minutes}" data-set-num="valve_protect_minutes"></label>
      <label class="field">Von<select data-set-num="valve_protect_from">${options(months, s.valve_protect_from)}</select></label>
      <label class="field">Bis<select data-set-num="valve_protect_to">${options(months, s.valve_protect_to)}</select></label>
    </div>
    <div class="h2 section">Thermostate</div>
    ${rows || `<p class="sub">Noch kein aktives Thermostat.</p>`}
    <button class="btn primary section" data-set-save>Speichern</button>
    <div class="sub section">Läuft die Heizung noch, wird der Heizkörper dabei kurz warm. Wähle deshalb Monate, in denen du nicht heizt. Die Ventile kommen nacheinander dran.</div>
  </div>`;
}

function backupCard(panel) {
  const H = panel.H, esc = H.esc, b = panel._backup;
  const row = (label, value) => `<div class="srow"><span class="grow">${label}</span><b data-notr>${esc(value)}</b></div>`;
  const missing = (label, names) => names.length ? `<p class="sub"><b>${label}</b><br><span data-notr>${names.map(esc).join(", ")}</span></p>` : "";
  const i = b?.info;
  return `<div class="card">
    <div class="h1">Einstellungen sichern</div>
    <div class="sub">Speichert Zeitpläne, Profile, Räume, Bereiche, Automatisierungen und alle Einstellungen in einer Datei. Damit stellst du Heating Captain nach einem Fehler oder auf einem neuen Home Assistant wieder her. Am einfachsten geht das am Computer.</div>
    <div class="row wrap gap section">
      <button class="btn primary" data-care-export><ha-icon icon="mdi:download"></ha-icon>Sicherung speichern</button>
      <label class="btn"><ha-icon icon="mdi:folder-open-outline"></ha-icon>Sicherung auswählen<input type="file" accept=".json,application/json" data-care-file hidden></label>
      ${panel._snap.backup_undo ? `<button class="btn" data-care-undo><ha-icon icon="mdi:undo"></ha-icon>Letztes Einlesen rückgängig machen</button>` : ""}
    </div>
    ${i ? `<div class="section" data-care-preview>
      <div class="h2">Das steht in der Sicherung</div>
      ${i.created && !Number.isNaN(Date.parse(i.created)) ? row("Gespeichert am", `${i.created.slice(0, 4)}, ${when(H, i.created)}`) : ""}
      ${row("Profile", i.profiles.join(", "))}
      ${row("Thermostate", i.thermostats.join(", ") || "–")}
      ${row("Bereiche", i.zones)}
      ${row("Automatisierungen", i.rules)}
      ${missing("Diese Thermostate gibt es hier nicht, sie werden ausgelassen:", i.missing)}
      ${missing("Diese Räume gibt es hier nicht, sie werden ausgelassen:", i.missing_rooms)}
      <p class="sub">Deine jetzigen Einstellungen werden ersetzt. Temperaturen an den Thermostaten können sich sofort ändern, und die Freigaben für Captain Connect gelten wieder wie in der Datei. Der jetzige Stand wird aufgehoben, du kannst das Einlesen einmal rückgängig machen.</p>
      <div class="row wrap gap"><button class="btn primary" data-care-import>Jetzt einlesen</button><button class="btn" data-care-cancel>Abbrechen</button></div>
    </div>` : ""}
    <div class="sub section">Nicht enthalten sind Bilder, Benutzerrollen, das Protokoll und gelernte Werte. In der Datei stehen Namen deiner Räume und Geräte, gib sie nicht an Fremde weiter.</div>
  </div>`;
}

export function carePage(panel) {
  return mouldCard(panel) + valveCard(panel) + backupCard(panel);
}

export function bindCare(panel, root) {
  const H = panel.H, D = H.DOMAIN;
  const call = async (action, args, done) => {
    try {
      const result = await panel._hass.callWS({ type: `${D}/${action}`, ...args });
      if (done) panel._toast(H.t(done));
      return result;
    } catch (err) {
      const code = String(err?.message || err);
      const text = ERRORS[code] || BLOCKED[code.replace("valve_", "")] || (code.startsWith("backup") ? "Die Sicherung ist beschädigt oder wurde verändert. Es wurde nichts übernommen." : "");
      panel._toast(text ? H.t(text) : H.t("Fehler: {msg}", { msg: code }));
      return null;
    }
  };
  const apply = async (action, args, done) => {
    const snap = await call(action, args, done);
    if (!snap) return;
    panel._backup = null;
    panel._formDirty = false;
    panel._setSnap(snap);
  };
  root.querySelectorAll("[data-care-humidity]").forEach((el) => (el.onchange = () => {
    // The sensor is saved right away; unsaved ticks in the card stay as they are.
    panel._ws({ type: `${D}/save_room_options`, area_id: el.dataset.careHumidity, humidity_entity: el.value }, H.t("Gespeichert"));
  }));
  root.querySelectorAll("[data-care-valve]").forEach((el) => (el.onclick = () => {
    el.disabled = true;
    apply("run_valve", { entity_id: el.dataset.careValve }, "Das Ventil öffnet jetzt für ein paar Minuten.").finally(() => (el.disabled = false));
  }));
  root.querySelector("[data-care-export]")?.addEventListener("click", async () => {
    const data = await call("export_backup");
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `heating-captain-${data.created.slice(0, 10)}.json` });
    root.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  root.querySelector("[data-care-file]")?.addEventListener("change", async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = "";
    if (!file) return;
    let data = null;
    try { if (file.size <= MAX_FILE) data = JSON.parse(await file.text()); } catch { /* not a backup, reported below */ }
    if (!data || typeof data !== "object" || Array.isArray(data)) { panel._toast(H.t(ERRORS.backup_format)); return; }
    const info = await call("check_backup", { file: data });
    panel._backup = info ? { file: data, info } : null;
    panel._render();
    panel.shadowRoot.querySelector("[data-care-preview]")?.scrollIntoView({ block: "nearest" });
  });
  root.querySelector("[data-care-import]")?.addEventListener("click", (ev) => {
    ev.target.disabled = true;
    apply("import_backup", { file: panel._backup.file }, "Sicherung eingelesen. Heating Captain startet kurz neu.").finally(() => (ev.target.disabled = false));
  });
  root.querySelector("[data-care-cancel]")?.addEventListener("click", () => { panel._backup = null; panel._render(); });
  root.querySelector("[data-care-undo]")?.addEventListener("click", (ev) => {
    ev.target.disabled = true;
    apply("undo_import", {}, "Vorherige Einstellungen wiederhergestellt").finally(() => (ev.target.disabled = false));
  });
}
