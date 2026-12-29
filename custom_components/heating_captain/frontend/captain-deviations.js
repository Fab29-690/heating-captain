/* Captain Connect 3.1: differences between the plugins and the house mode. Identical in all plugins. */

const NAMES = { shutter_captain: "Shutter Captain", heating_captain: "Heating Captain",
  light_captain: "Light Captain", fab3d: "3D Captain", home_assistant: "Home Assistant" };
const PANELS = { shutter_captain: "/shutter-captain", heating_captain: "/heating-captain",
  light_captain: "/light-captain", fab3d: "/fab3d" };
const RULES = {
  "device.area": ["Raum unterschiedlich hinterlegt", "Different room stored"],
  "room.floor": ["Etage unterschiedlich hinterlegt", "Different floor stored"],
  "window.azimuth": ["Fensterausrichtung unterschiedlich hinterlegt", "Different window orientation stored"],
  "cover.thermostat": ["Thermostat unterschiedlich hinterlegt", "Different thermostat stored"],
  "window.contact": ["Fensterkontakt unterschiedlich gemeldet", "Window contact reported differently"],
  "building.vacation": ["Urlaub nicht überall gleich", "Vacation mode differs"],
  "room.temperature": ["Raumtemperatur weicht über 2 °C ab", "Room temperature differs by more than 2 °C"],
  "house.mode": ["Hausmodus weicht ab", "House mode differs"],
};
const WORDS = { closed: ["Geschlossen", "Closed"], open: ["Offen", "Open"], tilted: ["Gekippt", "Tilted"] };
/** House modes that every plugin can name. A mode with its own name is never translated. */
export const MODES = { home: ["Anwesend", "Home"], away: ["Abwesend", "Away"],
  vacation_home: ["Urlaub zu Hause", "Holiday at home"], vacation_away: ["Verreist", "Travelling"],
  guests: ["Gäste", "Guests"], homeoffice: ["Homeoffice", "Home office"],
  vacation: ["Urlaub", "Vacation"], regular: ["Normalbetrieb", "Regular operation"],
  mixed: ["Je nach Zone verschieden", "Different per zone"] };

function shown(rule, value, hass, i, named) {
  if (value == null) return "–";
  if (rule === "house.mode") return named || !Object.hasOwn(MODES, value) ? value : MODES[value][i];
  if (rule === "device.area") return hass.areas?.[value]?.name || value;
  if (rule === "room.floor") return hass.floors?.[value]?.name || value;
  if (rule === "cover.thermostat") return hass.states?.[value]?.attributes?.friendly_name || value;
  if (rule === "window.azimuth") return value + "°";
  if (rule === "room.temperature") return value + " °C";
  if (typeof value === "boolean") return value ? ["An", "On"][i] : ["Aus", "Off"][i];
  return WORDS[value]?.[i] || value;
}

export const modeName = (mode, i) => mode.name || MODES[mode.base || mode.mode]?.[i] || mode.mode || mode.id;

/** Return from a vacation. "back" is wall clock time of the home, so no time zone may change it. */
export const leaves = mode => (mode?.base || mode?.mode) === "vacation_away";
const written = (back, i, how) => new Date(back + "Z").toLocaleString(i ? "en-GB" : "de-DE", { ...how, timeZone: "UTC" });
export const returnTime = (back, i) => written(back, i, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const returnDay = (back, i) => (i ? "until " : "bis ") + written(back, i, { day: "numeric", month: i ? "short" : "numeric" });
/** What the return does, as plain sentences. data: answer of fab3d/house. */
export function returnNotes(data, i) {
  const t = (de, english) => i ? english : de;
  const homes = data.modes.filter(m => !m.off && m.base === "home"), home = homes.find(m => m.id === "home") || homes[0];
  const heat = (data.partners || []).find(p => p.plugin_id === "heating_captain" && !["missing", "unloaded"].includes(p.status));
  if (!data.back) return [t("Trag ein, wann du zurückkommst. Dann ist das Haus rechtzeitig wieder warm.", "Enter when you will be back. Then the house will be warm again in time.")];
  const notes = [home ? t(`Zu dieser Zeit steht das Haus von selbst wieder auf „${modeName(home, i)}“.`, `At that time the house goes back to “${modeName(home, i)}” by itself.`)
    : t("Der Urlaub endet erst, wenn du einen anderen Modus wählst.", "The vacation only ends when you choose another mode.")];
  if (heat) notes.push(!data.share ? t("Gib den Hausmodus an die anderen Captains weiter, sonst weiß die Heizung nichts von der Rückkehr.", "Pass the house mode on to the other Captains, otherwise the heating does not know about the return.")
    : heat.started ? t("Die Heizung wärmt das Haus gerade für die Rückkehr auf.", "The heating is warming up the house for your return right now.")
    : heat.start ? t(`Die Heizung fängt voraussichtlich am ${returnTime(heat.start, i)} Uhr an zu heizen.`, `The heating will probably start on ${returnTime(heat.start, i)}.`)
    : heat.returns ? t("Die Heizung kennt die Rückkehr, aber noch kein Raum heizt dafür automatisch vor.", "The heating knows about the return, but no room heats up for it automatically yet.")
    : heat.status === "silent" ? t("Wann die Heizung anfängt, siehst du hier, wenn du dort „Gemeinsame Profile“ einschaltest.", "You see here when the heating starts once you switch on “Shared profiles” there.")
    : heat.follows ? t("Die Heizung steht gerade nicht auf Urlaub und heizt deshalb nicht eigens vor.", "The heating is not set to vacation right now, so it does not heat up specially.")
    : t("Die Heizung folgt dem Hausmodus noch nicht und heizt deshalb nicht vor. Schalte das dort unter Captain Connect → Hausmodus ein.", "The heating does not follow the house mode yet, so it does not heat up. Switch that on there under Captain Connect → House mode."));
  return notes;
}

/** Follow the house mode of 3D Captain. state: Follower.state(). actions: [[value, label]] without "keep". */
export function followView(state, { en, esc, actions, disabled, about = "" }) {
  const i = en ? 1 : 0, t = (de, english) => en ? english : de;
  const all = [["keep", t("Nichts ändern", "Change nothing")], ...actions];
  const label = v => all.find(a => a[0] === v)?.[1] || v;
  const off = disabled ? "disabled" : "";
  const box = "display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid var(--divider-color);overflow-wrap:anywhere";
  const rows = state.modes.map(m => {
    const chosen = Object.hasOwn(state.map, m.id) ? state.map[m.id] : "";
    const gone = chosen && !all.some(a => a[0] === chosen) ? [[chosen, chosen + " · " + t("fehlt", "missing")]] : [];
    return `<label style="${box}"><span>${esc(modeName(m, i))}${m.name ? ` <small>· ${esc(MODES[m.base][i])}</small>` : ""}${state.chosen?.mode === m.id ? ` <b>· ${t("gerade gewählt", "chosen now")}</b>` : ""}</span>
      <select data-follow="${esc(m.id)}" ${off} style="width:auto;max-width:100%;min-height:40px">
      ${[["", t("Vorschlag: ", "Suggested: ") + label(m.default)], ...all, ...gone].map(([v, l]) => `<option value="${esc(v)}" ${v === chosen ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
  }).join("");
  const last = state.last ? `<p>${state.last.ok ? t("Zuletzt übernommen", "Last adopted") : t("Konnte nicht übernommen werden", "Could not be adopted")}: ${esc(modeName({ ...state.last, base: MODES[state.last.mode] ? state.last.mode : null }, i))} · ${esc(label(state.last.action))}</p>` : "";
  const differs = state.differs ? `<p role="status"><b>${t("Steht gerade anders als der Hausmodus.", "Differs from the house mode right now.")}</b> ${t("Übernehmen oder so lassen kannst du in 3D Captain unter „Hausmodus“.", "Adopt it or leave it in 3D Captain under “House mode”.")}</p>`
    : state.on && state.chosen && state.asks === false ? `<p role="status">${t("Dieser Captain gibt seinen eigenen Modus nicht frei. Deshalb kann 3D Captain nicht nachfragen und jede neue Wahl gilt sofort. Die Freigabe findest du unter Captain Connect.", "This Captain does not share its own mode. So 3D Captain cannot ask and every new choice counts at once. You find the sharing under Captain Connect.")}</p>` : "";
  const now = state.chosen ? t("In 3D Captain gewählt: ", "Chosen in 3D Captain: ") + `<b>${esc(modeName(state.chosen, i))}</b>` + (state.chosen.back ? t(" · Rückkehr ", " · back ") + esc(returnTime(state.chosen.back, i)) : "")
    : t("Noch kein Hausmodus empfangen. Wähle ihn in 3D Captain unter „Hausmodus“, gib ihn dort an die anderen Captains frei und schalte hier Captain Connect ein.",
      "No house mode received yet. Choose one in 3D Captain under “House mode”, share it there with the other Captains and switch on Captain Connect here.");
  return `<div class="cc-follow"><label style="display:flex;gap:10px;align-items:center;min-height:44px"><input type="checkbox" data-follow-on ${state.on ? "checked" : ""} ${off} style="width:20px;height:20px;flex:none">
    <b>${t("Hausmodus aus 3D Captain übernehmen", "Adopt the house mode from 3D Captain")}</b></label>
    <p>${now}</p>${about ? `<p>${esc(about)}</p>` : ""}
    <p>${t("Beim Einschalten gilt der gerade gewählte Modus sofort, danach jede neue Wahl einmal. Was du danach hier von Hand änderst, bleibt. Passt es nicht zum Hausmodus, fragt 3D Captain erst nach, auch bei der nächsten Wahl.", "When you switch this on, the mode chosen now applies at once, afterwards every new choice counts once. What you change here by hand afterwards stays. If it does not suit the house mode, 3D Captain asks first, also for the next choice.")}</p>${last}${differs}
    <details ${state.on ? "open" : ""}><summary>${t("Was passiert bei welchem Modus?", "What happens for which mode?")}</summary>${rows}</details></div>`;
}

/** Reads the form above. Only own assignments are stored, suggestions stay open for later versions. */
export function followValues(root) {
  return { on: root.querySelector("[data-follow-on]").checked, map: Object.fromEntries(
    [...root.querySelectorAll("select[data-follow]")].filter(s => s.value).map(s => [s.dataset.follow, s.value])) };
}

/** items: deviations from the backend. self: this plugin. button(signature, accept, label) returns HTML. */
export function deviationsView(items, { self, hass, en, esc, button }) {
  const i = en ? 1 : 0, t = (de, english) => en ? english : de;
  const entry = d => {
    const subject = d.entity_id ? hass.states?.[d.entity_id]?.attributes?.friendly_name || d.entity_id
      : d.area_id ? hass.areas?.[d.area_id]?.name || d.area_id : t("Gebäude", "Building");
    const device = /^[A-Za-z0-9_-]+$/.test(d.device_id || "") ? "/config/devices/device/" + d.device_id : "/config/areas/dashboard";
    const sides = d.sides.map(s => {
      const url = s.plugin_id === "home_assistant" ? device : PANELS[s.plugin_id];
      const name = esc(NAMES[s.plugin_id] || s.plugin_id);
      return `<li>${url && s.plugin_id !== self ? `<a href="${url}" style="color:inherit">${name}</a>` : name}: <b>${esc(String(shown(d.rule, s.value, hass, i, s.named)))}</b></li>`;
    }).join("");
    const other = d.accepted && d.accepted_by !== self;
    const mode = d.rule === "house.mode";
    const note = mode ? (d.accepted ? (other ? t("Bestätigt in ", "Confirmed in ") + esc(NAMES[d.accepted_by] || "Captain Connect") + ". " : "") + t("Bleibt so, bis du in 3D Captain den Hausmodus neu wählst oder der Modus hier wechselt.", "Stays like this until you choose a house mode in 3D Captain again or the mode here changes.")
        : t("Es wird nichts von selbst umgestellt. In 3D Captain unter „Hausmodus“ kannst du ihn übernehmen, wenn dieser Captain dem Hausmodus folgt.", "Nothing changes by itself. In 3D Captain under “House mode” you can adopt it if this Captain follows the house mode."))
      : d.accepted ? (other ? t("Bestätigt in ", "Confirmed in ") + esc(NAMES[d.accepted_by] || "Captain Connect") : t("Als gewollt bestätigt.", "Confirmed as intended."))
      : d.pause ? t("Die gemeinsame Automatik pausiert für dieses Gerät. Jedes Plugin läuft allein weiter.", "Joint automation is paused for this device. Each plugin keeps running on its own.")
      : t("Nur ein Hinweis, nichts pausiert.", "Information only, nothing is paused.");
    return `<div class="cc-deviation" style="padding:12px 0;border-top:1px solid var(--divider-color);overflow-wrap:anywhere">
      <b>${esc(subject)}</b> · ${esc(RULES[d.rule]?.[i] || d.rule)}
      <ul style="margin:6px 0;padding-left:20px">${sides}</ul><p style="margin:6px 0">${note}</p>
      ${other ? "" : button(d.signature, !d.accepted, d.accepted ? t("Wieder melden", "Report again") : mode ? t("So lassen", "Leave it") : t("Ist so gewollt", "This is intended"))}</div>`;
  };
  const open = (items || []).filter(d => !d.accepted), done = (items || []).filter(d => d.accepted);
  const intro = open.length
    ? t("Gleiche den Wert in einem der Plugins an, dann verschwindet der Hinweis.", "Align the value in one of the plugins and the notice disappears.")
    : t("Keine offenen Abweichungen in den freigegebenen Daten.", "No open differences in the shared data.");
  return `<p>${intro}</p>${open.map(entry).join("")}` + (done.length
    ? `<details><summary>${t("Gewollte Unterschiede", "Intended differences")} (${done.length})</summary>${done.map(entry).join("")}</details>` : "");
}

/* ------------------------------------------- house mode on the overview of every plugin */

const PARTS = { heating_captain: ["Heizung", "Heating", "mdi:radiator"], light_captain: ["Licht", "Light", "mdi:lightbulb-outline"],
  shutter_captain: ["Rollläden", "Shutters", "mdi:window-shutter"] };
const STATUS = { ok: ["passt", "fits"], different: ["weicht ab", "differs"], kept: ["bleibt so", "stays like this"],
  changing: ["wird umgestellt …", "is changing …"], unknown: ["nicht vergleichbar", "cannot be compared"], reported: ["", ""],
  silent: ["gibt keinen Modus frei", "shares no mode"], unloaded: ["nicht geladen", "not loaded"], error: ["antwortet nicht", "does not answer"] };
/** The setting that makes each plugin report its own mode. */
const RELEASE = { heating_captain: ["„Gemeinsame Profile“", "“Shared profiles”"], light_captain: ["die Freigabe der Zonen", "sharing of the zones"],
  shutter_captain: ["„Status, Fensterkontakt, Sperren und Zeitprofil teilen“", "“Share status, contact, locks and schedule”"] };
const HOUSE_CSS = `
  :host{display:block;position:relative;font-size:14px;line-height:1.4;color:var(--ch-text,var(--primary-text-color));--h-line:var(--ch-line,var(--divider-color));
    --h-dim:var(--ch-dim,var(--secondary-text-color));--h-accent:var(--ch-accent,var(--primary-color));--h-btn:var(--ch-btn,color-mix(in srgb,currentColor 7%,transparent));
    --h-warn:color-mix(in srgb,#e07a1f 72%,currentColor)}
  :host([hidden]){display:none}
  *{box-sizing:border-box}
  .pick{position:relative;width:410px;max-width:100%}
  small{display:block;color:var(--h-dim);font-size:12px}
  button{font:inherit;color:inherit;border:1px solid var(--h-line);border-radius:12px;background:var(--h-btn);min-height:44px;padding:8px 14px;cursor:pointer}
  button:disabled{cursor:default;opacity:.65}
  :is(button,a):focus-visible{outline:2px solid var(--h-accent);outline-offset:2px}
  ha-icon{--mdc-icon-size:22px;flex:none;display:inline-flex}
  .now{display:flex;align-items:center;gap:11px;width:100%;min-height:54px;text-align:left;background:var(--ch-card,var(--card-background-color));border-radius:var(--ch-radius,16px)}
  .now[aria-expanded=true]{border-color:var(--h-accent)}
  .now>span{flex:1;min-width:0;overflow-wrap:anywhere}
  .now b{display:block;font-size:16px}
  .now>ha-icon:first-child,.modes ha-icon{color:var(--h-accent)}
  .now>i{flex:none;font-style:normal;font-size:12px;font-weight:700;padding:3px 9px;border-radius:10px;background:#b34a00;color:#fff}
  .pop{position:absolute;z-index:30;top:calc(100% + 6px);left:0;width:min(440px,calc(100vw - 40px));max-height:min(620px,72vh);overflow:auto;overscroll-behavior:contain;padding:12px;border-radius:16px;
    background:var(--ch-menu,var(--card-background-color));border:1px solid var(--h-line);box-shadow:0 14px 34px rgb(0 0 0/.35);overflow-wrap:anywhere;hyphens:auto}
  h3{margin:14px 2px 6px;font-size:13px;font-weight:600;color:var(--h-dim)}
  .modes{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:6px}
  .modes button{display:flex;align-items:center;gap:10px;min-width:0;text-align:left;padding:8px 11px}
  .modes button span{flex:1;min-width:0}
  .modes button[aria-checked=true]{background:color-mix(in srgb,var(--h-accent) 18%,transparent);border-color:var(--h-accent);font-weight:600}
  .part{border-top:1px solid var(--h-line)}
  .part>:first-child{display:flex;align-items:center;gap:11px;min-height:50px;padding:5px 4px;color:inherit;text-decoration:none}
  .part>:first-child>span{flex:1;min-width:0}
  .part b{font-weight:600;text-align:right}
  .part ha-icon{color:var(--h-dim)}
  .part.different ha-icon,.part.different small{color:var(--h-warn)}
  .do{display:flex;gap:8px;padding:0 4px 10px}
  .do button{flex:1}
  .take{background:var(--h-accent);color:var(--ch-on,var(--text-primary-color,#fff));border-color:transparent;font-weight:600}
  .back{display:flex;flex-wrap:wrap;gap:8px}
  .back input{flex:1 1 118px;min-width:0;min-height:44px;font:inherit;color:inherit;padding:6px 10px;border:1px solid var(--h-line);border-radius:12px;background:var(--h-btn)}
  .back input:focus-visible{outline:2px solid var(--h-accent);outline-offset:2px}
  .back button{flex:1 1 118px}
  .note{color:var(--h-dim);font-size:13px;border-top:1px solid var(--h-line);padding:10px 4px 4px}
  .note button{display:block;width:100%;margin-top:8px;color:var(--ch-text,var(--primary-text-color))}
  p{margin:8px 4px}`;

/** One answer of 3D Captain for every card of this browser tab. */
const house = { data: null, at: 0, turn: 0, cards: new Set() };
async function askHouse(hass, message) {
  const turn = ++house.turn;
  let data = house.data, failure = null;
  try {
    const answer = await hass.callWS({ type: "fab3d/house", ...message });
    if (!Array.isArray(answer?.modes)) throw Error("invalid");
    data = answer;
  } catch (error) {
    failure = error;
    // Without 3D Captain there is no house mode. A lost connection does not hide it.
    if (["unknown_command", "not_loaded"].includes(error?.code)) data = null;
  }
  // A slow older answer must not replace a newer one.
  if (turn === house.turn) {
    Object.assign(house, { data, at: Date.now() });
    house.cards.forEach(card => card.draw());
  }
  if (failure) throw failure;
}

function defineHouse() {
  customElements.define("captain-house-v1", class extends HTMLElement {
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      this.set = { en: false, self: "", readonly: false };
      root.addEventListener("click", e => this.click(e.composedPath().find(n => n.dataset?.k)));
      root.addEventListener("keydown", e => this.key(e));
      root.addEventListener("input", e => {
        // Kept apart, because the card draws itself again while somebody is typing.
        if (e.target.dataset.back) this.draft = { ...this.draft, [e.target.dataset.back]: e.target.value };
      });
      root.addEventListener("focusin", e => { this.focused = e.target.dataset.k; });
      root.addEventListener("focusout", e => {
        // Drawing and moving the card also end the focus. Only somebody going elsewhere counts.
        const next = e.relatedTarget;
        if (this.drawing || !this.isConnected || !next) return;
        this.focused = next.dataset?.k;
        if (this.open && !next.closest?.(".pick")) setTimeout(() => this.toggle(false));
      });
      this.outside = e => {
        if (e.composedPath().includes(this)) return;
        this.focused = null;
        if (this.open) this.toggle(false);
      };
    }
    connectedCallback() {
      house.cards.add(this);
      document.addEventListener("pointerdown", this.outside, true);
      this.draw();
      this.refocus();
    }
    disconnectedCallback() {
      house.cards.delete(this);
      document.removeEventListener("pointerdown", this.outside, true);
      clearTimeout(this.timer);
    }
    /** Called by the panel with every update of Home Assistant. */
    update(hass, settings) {
      this.hass = hass;
      const changed = Object.keys(settings || {}).some(k => this.set[k] !== settings[k]);
      Object.assign(this.set, settings);
      // Another screen, an automation or a voice command changes the entity.
      const entity = house.data?.entity_id && hass.states?.[house.data.entity_id];
      const seen = entity ? [entity.state, entity.attributes?.return_time, entity.attributes?.options?.join()].join("|") : "";
      const news = this.seen !== undefined && this.seen !== seen;
      this.seen = seen;
      if (changed) this.draw();
      if (news && this.isConnected) this.ask().catch(() => {});
    }
    ask(message) { return askHouse(this.hass, message); }
    /** The panel shows something new, so its own mode may have changed. limit: how old the answer may be. */
    plan(limit) {
      clearTimeout(this.timer);
      if (!this.isConnected) return;
      const pause = house.data?.partners?.some(p => p.status === "changing") ? 1500 : limit || 30000;
      this.timer = setTimeout(() => {
        if (this.hass && !document.hidden) this.ask().catch(() => {});
        else this.timer = setTimeout(() => this.plan(), 2000);
      }, Math.max(0, house.at + pause - Date.now()));
    }
    async send(message) {
      if (this.busy) return;
      this.busy = true; this.failed = ""; this.draw();
      try { await this.ask(message); this.draft = null; }
      catch (error) {
        this.failed = error?.code === "until" ? this.set.en ? "The return has to be in the future, at most one year ahead." : "Die Rückkehr muss in der Zukunft liegen, höchstens ein Jahr voraus."
          : this.set.en ? "That did not work. Please try again." : "Das hat nicht geklappt. Bitte versuche es noch einmal.";
        this.ask().catch(() => {});
      } finally { this.busy = false; this.draw(); }
    }
    toggle(open, focus) {
      this.open = open;
      if (focus) this.focused = focus;
      this.draw();
      this.refocus();
    }
    click(node) {
      if (!node || node.disabled) return;
      const [what, value] = node.dataset.k.split(/:(.*)/);
      if (what === "now") {
        const open = !this.open;
        this.toggle(open, open ? "mode:" + (house.data.active || house.data.modes.find(m => !m.off)?.id) : "now");
        if (open) this.ask().catch(() => {});
      } else if (what === "mode") {
        // It stays open: below the modes you see how the other plugins react.
        this.focused = node.dataset.k;
        if (value !== house.data.active) this.send({ select: value });
      } else if (what === "back") {
        const [day, time] = ["day", "time"].map(k => this.shadowRoot.querySelector(`[data-back=${k}]`).value);
        if (day && time) this.send({ until: day + "T" + time });
        else this.shadowRoot.querySelector(`[data-back=${day ? "time" : "day"}]`).focus();
      } else if (what === "open-end") this.send({ until: null });
      else if (what === "take") this.send({ adopt: value });
      else if (what === "leave") this.send({ accept: { signature: value, accepted: true } });
      else if (what === "share") this.send({ type: "fab3d/house_edit", share: true });
    }
    key(e) {
      if (!this.open) return;
      const items = [...this.shadowRoot.querySelectorAll(".modes button")], at = items.indexOf(this.shadowRoot.activeElement);
      const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: -1 }[e.key];
      if (e.key === "Escape") this.toggle(false, "now");
      else if (to === undefined || at < 0) return;
      else items.at(to % items.length).focus();
      e.preventDefault();
      e.stopPropagation();
    }
    refocus() {
      if (!this.focused) return;
      const all = [...this.shadowRoot.querySelectorAll("[data-k]")];
      // An answered question is gone. The keyboard stays in the card all the same.
      (all.find(n => n.dataset.k === this.focused) || all[0])?.focus({ preventScroll: true });
    }
    /** Opened: choose for the whole house, below it what each plugin is set to. */
    popup({ data, partners, mode, name, off, i, t, esc, icon }) {
      const modes = data.modes.filter(m => !m.off), first = mode || modes[0];
      const choices = modes.map(m => `<button role="radio" aria-checked="${m === mode}" ${m === first ? "" : 'tabindex="-1"'} ${off} data-k="mode:${esc(m.id)}">${icon(m.icon)}<span>${esc(modeName(m, i))}</span></button>`).join("");
      const parts = partners.map(p => {
        const label = PARTS[p.plugin_id][i], own = p.plugin_id === this.set.self, different = p.status === "different";
        const sub = [STATUS[p.status]?.[i], data.share && mode && p.follows === false && t("folgt nicht automatisch", "does not follow by itself")].filter(Boolean).join(" · ");
        const inner = `${icon(PARTS[p.plugin_id][2])}<span>${label}${own ? t(" · hier", " · here") : ""}${sub ? `<small>${sub}</small>` : ""}</span><b>${p.mode ? esc(modeName({ name: p.name, mode: p.mode }, i)) : "–"}</b>${p.status === "ok" ? icon("mdi:check") : different ? icon("mdi:alert-outline") : own ? "" : icon("mdi:chevron-right")}`;
        return `<div class="part ${esc(p.status)}${own ? " self" : ""}">${own ? `<div>${inner}</div>` : `<a href="${PANELS[p.plugin_id]}" data-k="open:${p.plugin_id}">${inner}</a>`}${different ? `<div class="do">
          ${p.follows ? `<button class="take" ${off} data-k="take:${esc(p.signature)}" aria-label="${t("Übernehmen", "Adopt")}: ${label}">${t("Übernehmen", "Adopt")}</button>` : ""}<button ${off} data-k="leave:${esc(p.signature)}" aria-label="${t("So lassen", "Leave it")}: ${label}">${t("So lassen", "Leave it")}</button></div>` : ""}</div>`;
      }).join("");
      const quiet = partners.filter(p => p.status === "silent").map(p => t(`${PARTS[p.plugin_id][i]}: Den Modus siehst du hier, wenn du dort unter Captain Connect ${RELEASE[p.plugin_id][i]} einschaltest.`,
        `${PARTS[p.plugin_id][i]}: Its mode appears here once you switch on ${RELEASE[p.plugin_id][i]} there under Captain Connect.`));
      const still = data.share && mode && partners.some(p => p.follows === false);
      const notes = [data.share ? "" : t("Der Hausmodus wird noch nicht an die anderen Captains weitergegeben.", "The house mode is not passed on to the other Captains yet.")
          + (this.hass?.user?.is_admin && !this.set.readonly ? `<button ${off} data-k="share">${t("Jetzt weitergeben", "Pass it on now")}</button>` : ""),
        still ? t("Soll ein Captain dem Hausmodus folgen, schalte es dort unter Captain Connect → Hausmodus ein.", "If a Captain should follow the house mode, switch it on there under Captain Connect → House mode.") : "",
        quiet.join("<br>")].filter(Boolean).map(text => `<div class="note">${text}</div>`).join("");
      const [day, time] = (data.back || "T18:00").split("T"), draft = { day, time, ...this.draft };
      const back = leaves(mode) ? `<h3>${t("Rückkehr", "Return")}</h3><div class="back">
        <input type="date" data-back="day" data-k="day" aria-label="${t("Tag der Rückkehr", "Day of the return")}" value="${esc(draft.day)}" ${off}>
        <input type="time" data-back="time" data-k="time" aria-label="${t("Uhrzeit der Rückkehr", "Time of the return")}" value="${esc(draft.time)}" ${off}>
        <button class="take" data-k="back" ${off}>${t("Speichern", "Save")}</button>${data.back ? `<button data-k="open-end" ${off}>${t("Entfernen", "Remove")}</button>` : ""}</div>
        ${returnNotes(data, i).map(n => `<p>${esc(n)}</p>`).join("")}` : "";
      return `<div class="pop" role="dialog" aria-label="${t("Hausmodus", "House mode")}">${this.failed ? `<p role="alert">${this.failed}</p>` : ""}
        <div class="modes" role="radiogroup" aria-label="${t("Ganzes Haus", "Whole house")}">${choices}</div>${back}
        ${parts ? `<h3>${t("So stehen die einzelnen Plugins", "What each plugin is set to")}</h3>${parts}` : ""}${notes}</div>`;
    }
    draw() {
      const { en, readonly } = this.set, data = house.data, i = en ? 1 : 0, t = (de, english) => en ? english : de;
      this.hidden = !data;
      this.style.zIndex = this.open ? 30 : "";
      // The panel has its own look. The symbols of the date fields have to match it, not the browser.
      const ink = getComputedStyle(this).color.match(/[\d.]+/g)?.slice(0, 3).map(Number) || [0];
      this.style.colorScheme = Math.max(...ink) > (getComputedStyle(this).color.startsWith("rgb") ? 127 : .5) ? "dark" : "light";
      this.plan();
      if (!data) return;
      const esc = s => String(s ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
      const icon = name => `<ha-icon icon="${esc(name)}" aria-hidden="true"></ha-icon>`;
      const off = this.busy || readonly ? "disabled" : "";
      const mode = data.modes.find(m => m.id === data.active), name = mode && modeName(mode, i);
      const partners = (data.partners || []).filter(p => PARTS[p.plugin_id] && p.status !== "missing");
      const differ = partners.filter(p => p.status === "different");
      const hint = differ.length === 1 ? t(`${PARTS[differ[0].plugin_id][i]} anders`, `${PARTS[differ[0].plugin_id][i]} differ${i && differ[0].plugin_id !== "shutter_captain" ? "s" : ""}`)
        : differ.length ? t(`${differ.length} anders`, `${differ.length} differ`) : "";
      const now = `<button class="now" data-k="now" aria-haspopup="dialog" aria-expanded="${!!this.open}">${icon(mode?.icon || "mdi:home-outline")}<span><small>${data.back ? t("Hausmodus · zurück ", "House mode · back ") + esc(returnTime(data.back, i)) : t("Hausmodus · ganzes Haus", "House mode · whole house")}</small><b>${mode ? esc(name) : t("Bitte wählen", "Please choose")}</b></span>${hint ? `<i>${hint}</i>` : ""}${icon(this.open ? "mdi:chevron-up" : "mdi:chevron-down")}</button>`;
      const html = `<style>${HOUSE_CSS}</style><div class="pick" lang="${en ? "en" : "de"}">${now}${this.open ? this.popup({ data, partners, mode, name, off, i, t, esc, icon }) : ""}</div>`;
      if (html === this.html) return;
      this.html = html;
      const scrolled = this.shadowRoot.querySelector(".pop")?.scrollTop;
      this.drawing = true;
      this.shadowRoot.innerHTML = html;
      this.drawing = false;
      if (scrolled) this.shadowRoot.querySelector(".pop")?.scrollTo(0, scrolled);
      this.refocus();
    }
  });
}
if (typeof customElements !== "undefined" && !customElements.get("captain-house-v1")) defineHouse();

/** Puts the one house mode card of a panel into its place. An open menu survives a panel that draws itself again. */
export function placeHouse(panel, slot, hass, settings) {
  if (!slot && !panel.houseCard) return;
  const card = panel.houseCard ??= document.createElement("captain-house-v1");
  card.update(hass, settings);
  if (slot) slot.replaceWith(card);
  card.plan(10000);
}
