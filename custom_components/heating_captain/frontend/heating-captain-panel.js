import { heatingSetup } from "./setup.js?v=guide4";
import { bindCare, carePage, mouldInfo } from "./care.js?v=care1";
import { canManageRooms, editRoom } from "./rooms.js?v=rooms1";
import { observeAppearance } from "./captain-appearance.js";
import { deviationsView, followView, followValues, placeHouse } from "./captain-deviations.js?v=1.11.0";

/* Heating Captain – sidebar panel.
 * Navigation (9 Bereiche): Dashboard · Räume & Thermostate · Heizungsanlage · Heizkreise · Zeitprogramme ·
 * Raumanalyse · Energie & Statistik · Meldungen · Einstellungen (mit Automatisierungen und Captain Connect)
 */

// Same version query as the panel itself, so a browser never mixes a new panel with an old cached card.
const HC_CARD_URL = new URL(`heating-captain-card.js${new URL(import.meta.url).search}`, import.meta.url).href;

// Kinds of room activity that Light Captain can report, in the words of its own menu.
// Own table instead of the common dictionary, which would also translate a room called „Gäste“.
const ACTIVITY = [["work", "Arbeiten", "Working", "Travail"], ["read", "Lesen", "Reading", "Lecture"], ["cook", "Kochen", "Cooking", "Cuisine"],
  ["tv", "Fernsehen", "Watching TV", "Télévision"], ["dine", "Essen", "Dining", "Repas"], ["relax", "Entspannen", "Relaxing", "Détente"],
  ["sleep", "Schlafen", "Sleeping", "Sommeil"], ["clean", "Reinigen", "Cleaning", "Ménage"], ["guests", "Gäste da", "Guests", "Invités"],
  ["none", "Keine Aktivität", "No activity", "Aucune activité"]];

const SNAP_MIN = 15; // minutes
// Own pages that are reached through the settings chips instead of the menu.
const SETTINGS_PAGES = ["automations", "connect"];
const MENU_KEY = "heating-captain-menu"; // per browser: "full", "min" = icons only, "off" = hidden
const CHART_WIDE = { w: 1000, h: 320, l: 46, r: 16, t: 26, b: 30 };
const CHART_NARROW = { w: 560, h: 340, l: 40, r: 12, t: 26, b: 30 };
const chartDims = () => (window.innerWidth < 760 ? CHART_NARROW : CHART_WIDE);

class HeatingCaptainPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._snap = null;
    this._error = null;
    this._tab = "overview";
    this._hist = {}; // entity_id -> {at, points}
    this._floor = "";
    this._room = null; // selected room key
    this._ed = null; // editor state
    this._drag = null;
    this._lastLive = 0;
    try { this._menu = localStorage.getItem(MENU_KEY) || "full"; } catch (_) { this._menu = "full"; }
    this._ready = import(HC_CARD_URL).then(() => { this.H = window.HeatingCaptain; });
  }

  set hass(hass) {
    const first = !this._hass;
    const registryChanged = !first && ["areas","entities","devices"].some(k => this._hass[k] !== hass[k]);
    this._hass = hass;
    this.houseCard?.update(hass);
    if (first) this._connect();
    else if (registryChanged && this._snap) this._load();
    // Live temperatures: refresh lightly, never while editing/dragging.
    const now = Date.now();
    if (this._snap && !this._drag && ["overview", "flow", "rooms", "circuits", "energy", "messages"].includes(this._tab) && !this._plantEdit && !this._circDirty && !this._eEdit && !this._homeEdit && now - this._lastLive > 5000 && !this._inputFocused()) {
      this._lastLive = now;
      this._render();
    }
  }

  set narrow(v) { this._narrow = v; }
  set panel(v) { this._panel = v; }

  connectedCallback() {
    this._stopAppearance = observeAppearance(() => {
      if (this.H) this.setAttribute("data-hc-theme", this.H.theme(this._snap));
    });
    this._timer = setInterval(() => this._load(), 60000);
  }

  disconnectedCallback() {
    this._homeDragEnd?.(false);
    this._stopAppearance?.();
    clearInterval(this._timer);
    if (this._unsub) this._unsub.then((u) => u && u()).catch(() => {});
    this._unsub = null;
    this._fcStop();
  }

  _inputFocused() {
    const a = this.shadowRoot.activeElement;
    return a && ["INPUT", "SELECT", "TEXTAREA"].includes(a.tagName);
  }

  async _connect() {
    await this._ready;
    await this._load();
    this._unsub = this._hass.connection
      .subscribeMessage((snap) => this._setSnap(snap), { type: `${this.H.DOMAIN}/subscribe` })
      .catch(() => null);
  }

  async _load() {
    if (!this._hass || !this.H) return;
    try {
      this._setSnap(await this._hass.callWS({ type: `${this.H.DOMAIN}/get` }));
      this._error = null;
    } catch (err) {
      this._error = err?.message || String(err);
      this._render();
    }
  }

  _setSnap(snap) {
    this._snap = snap;
    this._snapAt = new Date();
    if (this._ed) {
      const t = snap.thermostats.find((x) => x.entity_id === this._ed.entity_id);
      if (!t) this._ed = null;
      else {
        this._ed.therm = t;
        // Refresh untouched profiles from the server.
        for (const pid of Object.keys(t.schedules)) if (!this._ed.dirty.has(pid)) this._ed.drafts[pid] = structuredClone(t.schedules[pid]);
        if (!snap.profiles.some((p) => p.id === this._ed.profile)) this._ed.profile = snap.profiles[0].id;
      }
    }
    if (!this._drag && !this._formDirty && !this._inputFocused()) this._render();
  }

  async _ws(msg, okText) {
    try {
      const snap = await this._hass.callWS(msg);
      if (snap) this._setSnap(snap);
      if (okText) this._toast(okText);
      return true;
    } catch (err) {
      this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err }));
      return false;
    }
  }

  _toast(message) {
    this.dispatchEvent(new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }));
  }

  // ------------------------------------------------------------------ helpers

  _name(entityId) {
    const st = this._hass?.states?.[entityId];
    return st?.attributes?.friendly_name || entityId;
  }

  _areaName(id) {
    if (!id || id === "_none") return "Ohne Raum";
    return this._snap.areas.find((a) => a.area_id === id)?.name || id;
  }

  /** Real entity id of one of our entities (it depends on the Home Assistant language). */
  _hcEntity(key, fallback) {
    const ents = this._hass?.entities || {};
    for (const e of Object.values(ents)) if (e.platform === "heating_captain" && e.translation_key === key) return e.entity_id;
    return fallback;
  }

  _profileName(id) {
    return this._snap.profiles.find((p) => p.id === id)?.name || id;
  }

  _thermsIn(key) {
    return this._snap.thermostats.filter((t) => (t.area_id || "_none") === key);
  }

  _openEditor(entityId) {
    if (this._ed && this._ed.dirty.size && this._ed.entity_id !== entityId && !confirm(this.H.t("Ungespeicherte Änderungen verwerfen?"))) return;
    const t = this._snap.thermostats.find((x) => x.entity_id === entityId);
    if (!t) return;
    this._ed = {
      entity_id: entityId,
      therm: t,
      profile: this._snap.rooms[t.area_id || "_none"]?.profile || this._snap.active_profile,
      day: this.H.dayKey(),
      drafts: structuredClone(t.schedules),
      dirty: new Set(),
      sel: null,
      copyDays: new Set(),
      copyTargets: new Set(),
      copyAllProfiles: false,
    };
    this._render();
    requestAnimationFrame(() => this.shadowRoot.querySelector(".editor")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  // ------------------------------------------------------------------- render

  _render() {
    if (!this.H || this._homeDragEnd || this.shadowRoot.querySelector("dialog.ha-room[open]")) return;
    const H = this.H;
    H.setLang(this._snap, this._hass);
    // Old tab ids (links, saved state) map onto the new areas.
    if (this._tab === "structure" || this._tab === "dashboard") { this._stab = this._tab; this._tab = "settings"; }
    if (this._tab === "profiles") this._tab = "schedules";
    const msgCount = this._snap ? this._messages().filter((m) => m.level !== "info").length + (this._snap.events || []).filter((e) => !e.ack && e.level !== "info").length : 0;
    const role = this._snap ? this._role() : "admin";
    const tabs = [
      ["overview", "mdi:view-dashboard-outline", "Dashboard", "Intelligente Heizungssteuerung für dein Zuhause"],
      ["rooms", "mdi:thermostat", "Räume & Thermostate", "Temperaturen, Sollwerte und Regelung"],
      ["flow", "mdi:water-boiler", "Heizungsanlage", "Wärmeerzeuger und technische Daten"],
      ["circuits", "mdi:pipe-valve", "Heizkreise", "Fußbodenheizung, Heizkörper, Pumpen und Ventile"],
      ["schedules", "mdi:calendar-clock", "Zeitprogramme", "Wochenpläne und Betriebszeiten"],
      ["analysis", "mdi:chart-timeline-variant", "Raumanalyse", "Temperaturverlauf, Diagnose und Prognose"],
      ["energy", "mdi:lightning-bolt-outline", "Energie & Statistik", "Verbrauch, Kosten und Effizienz"],
      ["messages", "mdi:bell-outline", "Meldungen", "Warnungen, Fehler und Ereignisse"],
      ["settings", "mdi:cog-outline", "Einstellungen", "Geräte, Schnittstellen und Systemkonfiguration"],
    ];
    const navTab = SETTINGS_PAGES.includes(this._tab) ? "settings" : this._tab;
    let body = "";
    if (this._error) body = `<div class="card msg">${H.esc(this._error)}<br><br>Ist die Integration „Heating Captain“ unter Einstellungen → Geräte & Dienste hinzugefügt?</div>`;
    else if (!this._snap) body = `<div class="card msg">Lade …</div>`;
    else body = { connect: () => this._settings(), analysis: () => this._analysis(), overview: () => this._overview(), flow: () => this._flow(), rooms: () => this._rooms(), circuits: () => this._circuits(), schedules: () => this._schedules(), energy: () => this._energy(), automations: () => this._settings(), messages: () => this._messagesPage(), settings: () => this._settings() }[this._tab]();

    const scrollY = this.shadowRoot.querySelector(".content")?.scrollTop || 0;
    const navX = this.shadowRoot.querySelector(".nav")?.scrollLeft || 0;
    this.setAttribute("data-hc-theme", H.theme(this._snap));
    H.applyColors(this, this._snap);
    const st = this._snap ? this._sysStatus(msgCount) : null;
    const tabInfo = tabs.find((x) => x[0] === navTab) || tabs[0];
    const rohint = role === "readonly" ? `<div class="hint rohint"><ha-icon icon="mdi:eye-outline"></ha-icon><span>Nur-Lesen: Du kannst alles ansehen, aber nichts ändern.</span></div>` : role === "user" && this._tab === "settings" ? `<div class="hint rohint"><ha-icon icon="mdi:lock-outline"></ha-icon><span>Einstellungen kann nur ein Administrator von Heating Captain ändern.</span></div>` : "";
    this.shadowRoot.innerHTML = `
      <style>${H.SHARED_CSS}${PANEL_CSS}
        .ha-room{width:min(420px,90vw);box-sizing:border-box;padding:20px;border-radius:18px;border:1px solid var(--divider-color);background:var(--card-background-color);color:var(--primary-text-color);overflow-wrap:anywhere}
        .ha-room::backdrop{background:#0009}
        .ha-room :is(input,select){display:block;width:100%;max-width:100%;box-sizing:border-box;margin:6px 0 14px;padding:10px;font:inherit}
        .ha-room footer{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
        .ha-room footer button{white-space:normal;min-height:44px}
        .ha-room [role=alert]{color:var(--error-color)}
      </style>
      <div class="layout">
        <aside class="side">
          <div class="brand">
            <ha-menu-button></ha-menu-button>
            <span class="logo">${H.logo(52)}</span>
            <div class="appname"><span data-notr>Heating</span> <span data-notr>Captain</span></div>
            <div class="version" title="Heating Captain Version" data-notr>v${H.esc(this._snap?.version || "")}</div>
            <button class="icon plain navtoggle" data-nav-toggle></button>
            <button class="icon plain navhide" data-nav-hide title="Menü ausblenden"><ha-icon icon="mdi:close"></ha-icon></button>
          </div>
          <nav class="nav">${tabs.map(([id, icon, label]) => `<button class="tab ${navTab === id ? "on" : ""}" data-tab="${id}" title="${label}"><ha-icon icon="${icon}"></ha-icon><span>${label}</span>${id === "messages" && msgCount ? `<b class="navbadge" data-notr>${msgCount}</b>` : ""}</button>`).join("")}</nav>
          ${st ? `<div class="sidestat ${st.ok ? "ok" : "warn"}">
            <div class="ssrow" title="${st.ok ? "System OK" : H.esc(st.short)}"><i class="dot"></i><b>${st.ok ? "System OK" : st.short}</b></div>
            <div class="ssrow lu"><span><span>Letzte Aktualisierung</span>:<br><span data-notr>${H.esc(this._clock(this._snapAt))}</span></span><button class="icon plain" data-refresh title="Aktualisieren"><ha-icon icon="mdi:refresh"></ha-icon></button></div>
          </div>` : ""}
        </aside>
        <div class="content ${role === "readonly" ? "ro" : role === "user" && this._tab === "settings" ? "ro" : ""}">
          ${this._snap ? this._header(tabInfo) : ""}
          ${rohint}${body}
        </div>
      </div>`;
    const menu = this.shadowRoot.querySelector("ha-menu-button");
    if (menu) { menu.hass = this._hass; menu.narrow = this._narrow; }
    this._bindMenu();
    H.translate(this.shadowRoot);
    this._placeHouse();
    if (this.shadowRoot.querySelector("[data-setup-guide]")) heatingSetup(this);
    this.shadowRoot.querySelector(".content").scrollTop = scrollY;
    this.shadowRoot.querySelector(".nav").scrollLeft = navX;
    this._bind();
  }

  /** Menu: full, icons only or hidden. No re-render, so open forms keep their input. */
  _bindMenu() {
    const root = this.shadowRoot;
    const layout = root.querySelector(".layout");
    const toggle = root.querySelector("[data-nav-toggle]");
    const showBtn = root.querySelector("[data-nav-show]");
    const show = () => {
      layout.classList.toggle("navmin", this._menu === "min");
      // Without the header there is no button to bring the menu back.
      layout.classList.toggle("navoff", this._menu === "off" && !!showBtn);
      const min = this._menu === "min";
      const label = this.H.t(min ? "Menü ausklappen" : "Menü einklappen");
      toggle.title = label;
      toggle.setAttribute("aria-label", label);
      toggle.setAttribute("aria-expanded", String(!min));
      toggle.innerHTML = `<ha-icon icon="${min ? "mdi:menu" : "mdi:menu-open"}"></ha-icon>`;
    };
    const set = (menu) => {
      this._menu = menu;
      try { localStorage.setItem(MENU_KEY, menu); } catch (_) { /* only this session */ }
      show();
    };
    show();
    toggle.onclick = () => set(this._menu === "min" ? "full" : "min");
    root.querySelector("[data-nav-hide]").onclick = () => { this._menuBack = this._menu; set("off"); showBtn?.focus(); };
    if (showBtn) showBtn.onclick = () => { set(this._menuBack === "min" ? "min" : "full"); toggle.focus(); };
  }

  /** House mode of 3D Captain above the widgets. Hidden without 3D Captain. */
  _placeHouse() {
    if (this.H) placeHouse(this, this.shadowRoot.querySelector("[data-house]"), this._hass,
      { self: "heating_captain", en: this.H.lang() === "en", readonly: !!this._snap && this._role() === "readonly" });
  }

  _overview() {
    const H = this.H;
    const snap = this._snap;
    const all = H.rooms(snap, this._hass);
    const floorBar = H.floorChips(snap, all, this._floor);
    if (!floorBar) this._floor = "";
    const rooms = this._floor ? all.filter((r) => (this._floor === "_none" ? !r.floor : r.floor === this._floor)) : all;
    const groups = H.zoneGroups(snap, rooms);
    const out = snap.settings.outdoor_entity ? "" : `<div class="hint"><ha-icon icon="mdi:weather-partly-cloudy"></ha-icon><span>Tipp: Unter <a href="#" data-gotab="settings">Einstellungen</a> eine Wetter-Entität oder einen Außenfühler wählen, dann siehst du hier die Außentemperatur.</span></div>`;
    const profSel = `<select class="hc-select" data-global-profile title="Aktives Profil">${snap.profiles.map((p) => `<option value="${H.esc(p.id)}" ${p.id === snap.active_profile ? "selected" : ""}>${H.esc(p.name)}</option>`).join("")}</select>`;
    const ctx = { all, rooms, groups, floorBar, out, profSel };
    const E = this._homeEdit;
    const widgets = E ? E.widgets : this._homeWidgets();
    const main = widgets.filter((w) => w.area !== "side"), side = widgets.filter((w) => w.area === "side");
    const render = (w) => this._widget(w, ctx);
    return `
      ${E ? this._homeBar() : `<div data-house></div>`}
      <div class="dash ${E ? "editing" : ""}">
        <div class="dmain wgrid" data-warea="main">${main.map(render).join("")}${E ? `<div class="wdrop">Widgets hierher ziehen</div>` : ""}</div>
        <aside class="dside" data-warea="side">${side.map(render).join("")}${E ? `<div class="wdrop">Widgets hierher ziehen</div>` : ""}</aside>
      </div>`;
  }

  // ------------------------------------------------ Startseite gestalten (1.2)

  _homeDefault() {
    return [
      { id: "kpis", type: "kpis", area: "main", size: 3 },
      { id: "notices", type: "notices", area: "main", size: 3 },
      { id: "rooms", type: "rooms", area: "main", size: 2, tall: true },
      { id: "circuits", type: "circuits", area: "main", size: 1 },
      { id: "quick", type: "quick", area: "main", size: 1 },
      { id: "trend", type: "trend", area: "main", size: 3, hours: 24 },
      { id: "weather", type: "weather", area: "side", size: 1 },
      { id: "contacts", type: "contacts", area: "side", size: 1 },
      { id: "saving", type: "saving", area: "side", size: 1 },
      { id: "status", type: "status", area: "side", size: 1 },
    ];
  }

  _homeCfg() { return this._snap.settings.home || {}; }

  _homeWidgets() {
    const w = this._homeCfg().widgets;
    return Array.isArray(w) ? w : this._homeDefault();
  }

  /** Catalogue of all widget types: name, icon, default area/size, single = only once. */
  _homeTypes() {
    return {
      kpis: { name: "Kennzahlen", icon: "mdi:view-grid-outline", size: 3 },
      notices: { name: "Hinweise und Anwesenheit", icon: "mdi:bell-outline", size: 3 },
      rooms: { name: "Räume & Bereiche", icon: "mdi:home-thermometer-outline", size: 2, tall: true },
      circuits: { name: "Heizkreise", icon: "mdi:heating-coil", size: 1 },
      quick: { name: "Schnellzugriff", icon: "mdi:lightning-bolt", size: 1 },
      trend: { name: "Temperaturverlauf", icon: "mdi:chart-line", size: 3 },
      energy: { name: "Energie", icon: "mdi:flash-outline", size: 3 },
      weather: { name: "Wetter", icon: "mdi:weather-partly-cloudy", area: "side" },
      connect: { name: "Captain Connect", icon: "mdi:link-variant", area: "side" },
      contacts: { name: "Fenster & Türen", icon: "mdi:window-open-variant", area: "side" },
      saving: { name: "Energiesparen", icon: "mdi:leaf", area: "side" },
      status: { name: "Systemstatus", icon: "mdi:shield-check-outline", area: "side" },
      brand: { name: "Heating-Captain-Logo", icon: "mdi:image-outline", area: "side" },
      note: { name: "Notiz", icon: "mdi:note-text-outline", size: 1, multi: true },
      entities: { name: "Werte aus Home Assistant", icon: "mdi:format-list-bulleted", size: 1, multi: true },
    };
  }

  _kpiCatalog() {
    return [["out", "Außentemperatur"], ["supply", "Vorlauftemperatur"], ["power", "Wärmepumpe / Leistung"], ["energy", "Energie heute"], ["indoor", "Ø Innentemperatur"], ["heating", "Räume heizen"], ["presence", "Anwesenheit"], ["windows", "Fenster & Türen offen"], ["profile", "Aktives Profil"]];
  }

  _chead(icon, color, title, extra = "", notr = false) {
    return `<div class="chead"><span class="cico" ${color ? `style="--ci:${color}"` : ""}><ha-icon icon="${icon}"></ha-icon></span><span class="ct" ${notr ? "data-notr" : ""}>${notr ? this.H.esc(title) : title}</span><span class="grow"></span>${extra}</div>`;
  }

  /** One widget, wrapped for the grid (and with its toolbar in edit mode). */
  _widget(w, ctx) {
    const H = this.H;
    const E = this._homeEdit;
    const T = this._homeTypes()[w.type] || { name: w.type, icon: "mdi:help" };
    const title = (w.type === "note" || w.type === "entities" || w.type === "trend") && w.title ? w.title : null;
    const open = this._wOpen?.has(w.id);
    let body;
    if (w.min && !E && !open) {
      body = `<button class="card pc wmin" data-wopen="${H.esc(w.id)}"><span class="cico"><ha-icon icon="${T.icon}"></ha-icon></span><span class="ct" ${title ? "data-notr" : ""}>${title ? H.esc(title) : T.name}</span><span class="grow"></span><ha-icon icon="mdi:chevron-down"></ha-icon></button>`;
    } else body = this._widgetBody(w, ctx, T, title, open);
    if (!E && !body) return "";
    const cls = `w s${w.area === "side" ? 1 : w.size || 3} ${w.tall && w.area !== "side" ? "tall" : ""} ${w.min ? "ismin" : ""}`;
    if (!E) return `<div class="${cls}" data-w="${H.esc(w.id)}">${body}</div>`;
    const sizes = w.area === "side" ? "" : `<span class="wsz">${[[1, "S"], [2, "M"], [3, "L"]].map(([n, l]) => `<button class="${(w.size || 3) === n ? "on" : ""}" data-wsize="${H.esc(w.id)}|${n}" title="Breite">${l}</button>`).join("")}</span>
      <button class="icon plain ${w.tall ? "on" : ""}" data-wtall="${H.esc(w.id)}" title="Doppelte Höhe"><ha-icon icon="mdi:arrow-expand-vertical"></ha-icon></button>`;
    const cfg = ["note", "entities", "trend", "kpis"].includes(w.type) ? `<button class="icon plain ${E.open === w.id ? "on" : ""}" data-wcfg="${H.esc(w.id)}" title="Inhalt bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button>` : "";
    return `<div class="${cls}" data-w="${H.esc(w.id)}">
      <div class="wtools">
        <span class="whandle" title="Ziehen zum Verschieben"><ha-icon icon="mdi:drag"></ha-icon></span>
        <span class="wname"><ha-icon icon="${T.icon}"></ha-icon><span>${T.name}</span></span>
        <span class="grow"></span>
        ${cfg}${sizes}
        <button class="icon plain ${w.min ? "on" : ""}" data-wmin="${H.esc(w.id)}" title="Minimieren"><ha-icon icon="${w.min ? "mdi:arrow-expand" : "mdi:arrow-collapse"}"></ha-icon></button>
        <button class="icon" data-wdel="${H.esc(w.id)}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button>
      </div>
      ${E.open === w.id ? this._widgetCfg(w) : ""}
      <div class="wbody">${body || `<div class="card pc wempty"><ha-icon icon="${T.icon}"></ha-icon><span>Zurzeit nichts anzuzeigen</span></div>`}</div>
    </div>`;
  }

  _widgetBody(w, ctx, T, title, open) {
    const H = this.H;
    const snap = this._snap;
    const collapse = open ? `<button class="icon plain" data-wopen="${H.esc(w.id)}" title="Minimieren"><ha-icon icon="mdi:chevron-up"></ha-icon></button>` : "";
    switch (w.type) {
      case "connect": return `<section class="card pc">${this._chead(T.icon, "", T.name, collapse)}
        <a href="#" data-gotab="connect">${this._connectionStatus(true)}</a></section>`;
      case "kpis": return `<div class="kpirow">${this._dashKpis(ctx.all, w.items)}</div>`;
      case "notices": { const html = `${this._overrideBanner()}${H.presenceHtml(snap)}${ctx.out}`; return html.trim() ? `<div class="wstack">${html}</div>` : ""; }
      case "rooms": return `<section class="card pc roomsc">
          ${this._chead(T.icon, "", "Räume & Bereiche", `<div class="cctl">${H.seasonSeg(snap)}${H.modeSeg(snap)}${ctx.profSel}</div>${collapse}`)}
          ${ctx.floorBar}
          ${ctx.groups.length ? H.zonesHtml(snap, ctx.groups, { hass: this._hass, onImage: () => this._render() }) : `<div class="msg">Keine Räume mit Thermostat${this._floor ? " auf dieser Etage" : ""}.</div>`}
        </section>`;
      case "circuits": return `<section class="card pc circc">${this._chead(T.icon, "#fb923c", "Heizkreise", `<a href="#" class="more" data-gotab="circuits"><span>Alle</span><ha-icon icon="mdi:chevron-right"></ha-icon></a>${collapse}`)}${this._gauges()}</section>`;
      case "quick": return `<section class="card pc quickc">${this._chead(T.icon, "#facc15", "Schnellzugriff", collapse)}${this._quick()}</section>`;
      case "trend": {
        const hours = this._trendHw?.[w.id] || w.hours || 24;
        return `<section class="card pc trendc">${this._chead(T.icon, "#a78bfa", title || "Temperaturverlauf", `<div class="hc-seg small">${[[6, "6 h"], [24, "24 h"], [48, "48 h"], [168, "7 Tage"]].map(([h, l]) => `<button class="${hours === h ? "on" : ""}" data-trend="${H.esc(w.id)}|${h}">${l}</button>`).join("")}</div>${collapse}`, !!title)}
          ${this._trendChart(ctx.all, hours, w)}</section>`;
      }
      case "energy": { const e = this._energySummary(); return e || ""; }
      case "contacts": return this._contactsCard(collapse);
      case "weather": return this._weatherCard();
      case "saving": return this._saveCard();
      case "status": return this._statusCard();
      case "brand": return `<div class="card pc brandc"><span class="blogo">${H.logo(54)}</span><div><div class="bt" data-notr>Heating Captain</div><div class="bs" data-notr>Smart. Efficient. Comfortable.</div></div><svg class="wave" viewBox="0 0 300 60" preserveAspectRatio="none"><path d="M0,45 C60,20 120,60 190,35 C240,18 270,30 300,22 L300,60 L0,60 Z"/></svg></div>`;
      case "note": {
        const text = H.esc(w.text || "").replace(/\n/g, "<br>");
        return `<section class="card pc notec">${this._chead(T.icon, "#fde047", title || H.t("Notiz"), collapse, !!title)}<div class="ntext" data-notr>${text || `<span class="sub">${H.t("Noch kein Text.")}</span>`}</div></section>`;
      }
      case "entities": {
        const rows = (w.entities || []).map((id) => {
          const st = this._hass.states[id];
          if (!st) return `<div class="erow off"><ha-icon icon="mdi:help-circle-outline"></ha-icon><span class="grow" data-notr>${H.esc(id)}</span><span>${H.t("nicht verfügbar")}</span></div>`;
          const u = st.attributes.unit_of_measurement || "";
          const n = Number(st.state);
          const val = !Number.isNaN(n) && st.state !== "" ? `${H.fmt(n, Math.abs(n) >= 100 ? 0 : 1)}${u ? ` ${H.esc(u)}` : ""}` : H.esc(this._stateText(st));
          return `<button class="erow" data-more="${H.esc(id)}"><ha-icon icon="${H.esc(st.attributes.icon || this._domainIcon(st))}"></ha-icon><span class="grow" data-notr>${H.esc(this._name(id))}</span><b data-notr>${val}</b></button>`;
        }).join("");
        return `<section class="card pc entc">${this._chead(T.icon, "#38bdf8", title || H.t("Werte"), collapse, !!title)}${rows || `<div class="sub">${H.t("Noch keine Werte ausgewählt.")}</div>`}</section>`;
      }
    }
    return "";
  }

  /** All window and door contacts from Settings → Windows & doors (per thermostat and per zone), read live. */
  _contacts() {
    const snap = this._snap, hass = this._hass;
    const seen = new Map();
    const add = (id, where) => {
      if (seen.has(id)) return;
      const st = hass.states[id];
      const dc = st?.attributes?.device_class;
      const open = !!st && ["on", "open", "opening", "true"].includes(String(st.state).toLowerCase());
      seen.set(id, { id, name: this._name(id), where, open, door: ["door", "garage_door"].includes(dc) || /tuer|tür|door/i.test(id), since: st?.last_changed ? new Date(st.last_changed) : null, missing: !st });
    };
    for (const t of snap.thermostats) for (const id of t.windows || []) add(id, t.area_id ? this._areaName(t.area_id) : this._name(t.entity_id));
    for (const z of snap.zones || []) for (const id of z.windows || []) add(id, z.name);
    return [...seen.values()];
  }

  _contactsCard(collapse = "") {
    const H = this.H;
    const cts = this._contacts();
    if (!cts.length) return `<section class="card pc ctc">${this._chead("mdi:window-closed-variant", "#38bdf8", "Fenster & Türen", collapse)}<div class="sub">Noch keine Fenster- oder Türkontakte. <a href="#" data-gotab="settings/windows">Einstellungen → Fenster & Türen</a></div></section>`;
    const open = cts.filter((c) => c.open).sort((a, b) => (a.since || 0) - (b.since || 0));
    const closed = cts.filter((c) => !c.open);
    const row = (c) => `<button class="erow ${c.open ? "open" : ""} ${c.missing ? "off" : ""}" data-more="${H.esc(c.id)}">
        <ha-icon icon="${c.door ? (c.open ? "mdi:door-open" : "mdi:door-closed") : c.open ? "mdi:window-open-variant" : "mdi:window-closed-variant"}"></ha-icon>
        <span class="grow"><span data-notr>${H.esc(c.name)}</span><small data-notr>${H.esc(c.where || "")}</small></span>
        <b>${c.missing ? H.t("nicht verfügbar") : c.open ? `${H.t(c.door ? "Tür offen" : "offen")}${c.since ? ` <small data-notr>${H.esc(this._clock(c.since))}</small>` : ""}` : H.t("zu")}</b></button>`;
    const summary = open.length ? H.t("{n} von {m} offen", { n: open.length, m: cts.length }) : H.t("Alle {m} geschlossen", { m: cts.length });
    return `<section class="card pc ctc entc">${this._chead(open.length ? "mdi:window-open-variant" : "mdi:window-closed-variant", "#38bdf8", "Fenster & Türen", `<span class="badge ${open.length ? "warn" : ""}">${summary}</span>${collapse}`)}
      ${open.map(row).join("")}
      ${closed.length ? `<details class="ctclosed" ${open.length ? "" : "open"}><summary>${H.t("Geschlossen")} (${closed.length})</summary>${closed.map(row).join("")}</details>` : ""}</section>`;
  }

  _stateText(st) {
    const map = { on: "an", off: "aus", open: "offen", closed: "geschlossen", home: "zu Hause", not_home: "abwesend", unavailable: "nicht verfügbar", unknown: "unbekannt" };
    return this.H.t(map[st.state] || st.state);
  }

  _domainIcon(st) {
    const d = st.entity_id.split(".")[0], dc = st.attributes.device_class;
    if (dc === "temperature") return "mdi:thermometer";
    if (dc === "humidity") return "mdi:water-percent";
    if (dc === "power") return "mdi:flash";
    if (dc === "energy") return "mdi:lightning-bolt";
    if (dc === "window" || dc === "door" || dc === "opening") return st.state === "on" ? "mdi:window-open-variant" : "mdi:window-closed-variant";
    return { climate: "mdi:thermostat", weather: "mdi:weather-partly-cloudy", person: "mdi:account", switch: "mdi:toggle-switch-outline", light: "mdi:lightbulb-outline", binary_sensor: "mdi:checkbox-blank-circle-outline", input_boolean: "mdi:toggle-switch-outline", sun: "mdi:white-balance-sunny" }[d] || "mdi:eye-outline";
  }

  /** Settings drawer inside a widget in edit mode. */
  _widgetCfg(w) {
    const H = this.H;
    const id = H.esc(w.id);
    const chips = (list, attr) => `<div class="schips">${(list || []).map((e, j) => `<span class="schip" style="border-left:3px solid ${H.PALETTE[j % H.PALETTE.length]}"><span data-notr>${H.esc(this._name(e))}</span><button class="icon" data-${attr}="${id}|${H.esc(e)}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`).join("")}</div>`;
    if (w.type === "note") return `<div class="wcfg"><label class="field">Titel<input type="text" data-wf="${id}|title" value="${H.esc(w.title || "")}" placeholder="${H.t("Notiz")}"></label>
      <label class="field">Text<textarea rows="4" data-wf="${id}|text" placeholder="${H.t("z. B. Heizung wird am Montag gewartet.")}">${H.esc(w.text || "")}</textarea></label></div>`;
    if (w.type === "entities") {
      const opts = this._entityOptions((st) => !(w.entities || []).includes(st.entity_id), "", { prefer: (st) => ["temperature", "humidity", "power", "energy", "window", "door"].includes(st.attributes?.device_class) || /^(climate|weather|person)\./.test(st.entity_id), preferLabel: "Temperatur, Leistung, Energie" });
      return `<div class="wcfg"><label class="field">Titel<input type="text" data-wf="${id}|title" value="${H.esc(w.title || "")}" placeholder="${H.t("Werte")}"></label>
        ${chips(w.entities, "wfrm")}<select class="addsel" data-wfadd="${id}"><option value="">${H.t("+ Wert hinzufügen …")}</option>${opts}</select></div>`;
    }
    if (w.type === "trend") {
      const opts = this._entityOptions((st) => !(w.entities || []).includes(st.entity_id) && (/^(climate|weather)\./.test(st.entity_id) || (st.entity_id.startsWith("sensor.") && st.attributes?.unit_of_measurement && !Number.isNaN(Number(st.state)))), "", { prefer: (st) => /^(climate|weather)\./.test(st.entity_id) || ["temperature", "power", "energy", "humidity"].includes(st.attributes?.device_class), preferLabel: "Temperatur, Leistung, Energie" });
      return `<div class="wcfg">
        <div class="row wrap gap"><label class="field grow">Titel<input type="text" data-wf="${id}|title" value="${H.esc(w.title || "")}" placeholder="${H.t("Temperaturverlauf")}"></label>
          <label class="field">Standard-Zeitraum<select data-wf="${id}|hours">${[[6, "6 h"], [24, "24 h"], [48, "48 h"], [168, "7 Tage"]].map(([h, l]) => `<option value="${h}" ${(w.hours || 24) === h ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>
        <label class="check block"><input type="radio" name="tr-${id}" data-wtc="${id}|0" ${w.custom ? "" : "checked"}><span><b>Alle Räume</b> <span class="sub">${H.t("Ist-Temperatur jedes Raums (bis 8)")}</span></span></label>
        <label class="check block"><input type="radio" name="tr-${id}" data-wtc="${id}|1" ${w.custom ? "checked" : ""}><span><b>Eigene Auswahl</b> <span class="sub">${H.t("Räume, Außentemperatur, Vorlauf oder beliebige Sensoren")}</span></span></label>
        ${w.custom ? `${chips(w.entities, "wfrm")}${(w.entities || []).length < 8 ? `<select class="addsel" data-wfadd="${id}"><option value="">${H.t("+ Wert hinzufügen …")}</option>${opts}</select>` : ""}` : ""}</div>`;
    }
    if (w.type === "kpis") {
      const sel = w.items && w.items.length ? w.items : null;
      return `<div class="wcfg"><div class="sub">${H.t("Wähle die Kacheln und ihre Reihenfolge. Ohne Auswahl zeigt Heating Captain die vier passendsten.")}</div>
        <div class="schips">${this._kpiCatalog().map(([k, l]) => { const n = sel ? sel.indexOf(k) : -1; return `<button class="hc-chip ${n >= 0 ? "on" : ""}" data-wkpi="${id}|${k}">${n >= 0 ? `<b>${n + 1}</b>` : `<ha-icon icon="mdi:plus"></ha-icon>`}<span>${H.t(l)}</span></button>`; }).join("")}</div></div>`;
    }
    return "";
  }

  /** Edit bar above the start page: add widgets, header options, save. */
  _homeBar() {
    const H = this.H;
    const E = this._homeEdit;
    const types = this._homeTypes();
    const used = new Set(E.widgets.map((w) => w.type));
    const add = Object.entries(types).filter(([k, t]) => t.multi || !used.has(k));
    return `<div class="card hbar">
      <div class="row wrap gap"><div class="grow"><div class="h2"><ha-icon icon="mdi:view-dashboard-edit-outline"></ha-icon>Startseite bearbeiten</div>
        <div class="sub">Widgets mit der Maus anfassen und verschieben, auf dem Touchscreen am Griff <ha-icon icon="mdi:drag" class="inl"></ha-icon> ziehen. Mit S / M / L die Breite ändern, minimieren oder entfernen. Gilt für alle Benutzer.</div></div>
        <button class="btn" data-home-reset><ha-icon icon="mdi:restore"></ha-icon><span>Standard</span></button>
        <button class="btn" data-home-cancel>Verwerfen</button><button class="btn primary" data-home-save><ha-icon icon="mdi:content-save"></ha-icon><span>Speichern</span></button></div>
      <div class="row wrap gap section">
        <label class="field grow">Überschrift<input type="text" maxlength="60" data-home-f="title" value="${H.esc(E.title)}" placeholder="Heating Captain"></label>
        <label class="field grow">Untertitel<input type="text" maxlength="140" data-home-f="subtitle" value="${H.esc(E.subtitle)}" placeholder="${H.esc(H.t("Intelligente Heizungssteuerung für dein Zuhause"))}"></label>
        <label class="field">Bild im Kopfbereich<select data-home-art>${[["house", "Haus"], ["flat", "Wohnung"], ["none", "Kein Bild"]].map(([v, l]) => `<option value="${v}" ${E.header_art === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      <div class="h3 section">Widget hinzufügen</div>
      <div class="schips">${add.map(([k, t]) => `<button class="hc-chip" data-wadd="${k}"><ha-icon icon="${t.icon}"></ha-icon><span>${t.name}</span></button>`).join("") || `<span class="sub">Alle Widgets sind bereits auf der Seite.</span>`}</div>
    </div>`;
  }

  _homeStart() {
    const c = this._homeCfg();
    this._homeEdit = { title: c.title || "", subtitle: c.subtitle || "", header_art: ["house", "flat", "none"].includes(c.header_art) ? c.header_art : c.header_art === false ? "none" : "house", widgets: structuredClone(this._homeWidgets()), open: null };
    this._formDirty = true;
    this._tab = "overview";
    this._render();
  }

  _bindHome(root) {
    const H = this.H;
    root.querySelectorAll("[data-home-edit]").forEach((b) => (b.onclick = (ev) => { ev.preventDefault(); this._homeStart(); }));
    root.querySelectorAll("[data-wopen]").forEach((b) => (b.onclick = () => { this._wOpen = this._wOpen || new Set(); const k = b.dataset.wopen; this._wOpen.has(k) ? this._wOpen.delete(k) : this._wOpen.add(k); this._render(); }));
    root.querySelectorAll("[data-more]").forEach((b) => (b.onclick = () => this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: b.dataset.more }, bubbles: true, composed: true }))));
    const E = this._homeEdit;
    if (!E || this._tab !== "overview") return;
    const D = H.DOMAIN;
    const types = this._homeTypes();
    const find = (id) => E.widgets.find((w) => w.id === id);
    const redo = () => this._render();
    const pair = (v) => { const k = v.indexOf("|"); return [v.slice(0, k), v.slice(k + 1)]; };
    root.querySelectorAll("[data-home-f]").forEach((i) => (i.oninput = () => { E[i.dataset.homeF] = i.value; }));
    root.querySelector("[data-home-art]")?.addEventListener("change", (ev) => { E.header_art = ev.target.value; redo(); });
    root.querySelectorAll("[data-wadd]").forEach((b) => (b.onclick = () => {
      const t = types[b.dataset.wadd];
      let id = b.dataset.wadd;
      if (t.multi) id = `${id}-${Date.now().toString(36)}`;
      const w = { id, type: b.dataset.wadd, area: t.area || "main", size: t.size || 1, tall: !!t.tall };
      E.widgets.push(w);
      if (["note", "entities"].includes(w.type)) E.open = id;
      redo();
    }));
    root.querySelectorAll("[data-wdel]").forEach((b) => (b.onclick = () => { E.widgets = E.widgets.filter((w) => w.id !== b.dataset.wdel); redo(); }));
    root.querySelectorAll("[data-wmin]").forEach((b) => (b.onclick = () => { const w = find(b.dataset.wmin); w.min = !w.min; redo(); }));
    root.querySelectorAll("[data-wtall]").forEach((b) => (b.onclick = () => { const w = find(b.dataset.wtall); w.tall = !w.tall; redo(); }));
    root.querySelectorAll("[data-wsize]").forEach((b) => (b.onclick = () => { const [id, n] = pair(b.dataset.wsize); find(id).size = Number(n); redo(); }));
    root.querySelectorAll("[data-wcfg]").forEach((b) => (b.onclick = () => { E.open = E.open === b.dataset.wcfg ? null : b.dataset.wcfg; redo(); }));
    root.querySelectorAll("[data-wf]").forEach((i) => {
      const [id, key] = pair(i.dataset.wf);
      const set = () => { find(id)[key] = key === "hours" ? Number(i.value) : i.value; };
      if (i.tagName === "SELECT") i.onchange = () => { set(); redo(); };
      else { i.oninput = set; i.onchange = () => { set(); redo(); }; }
    });
    root.querySelectorAll("[data-wfadd]").forEach((sel) => (sel.onchange = () => { const w = find(sel.dataset.wfadd); w.entities = [...(w.entities || [])]; if (sel.value && !w.entities.includes(sel.value)) w.entities.push(sel.value); redo(); }));
    root.querySelectorAll("[data-wfrm]").forEach((b) => (b.onclick = () => { const [id, e] = pair(b.dataset.wfrm); const w = find(id); w.entities = (w.entities || []).filter((x) => x !== e); redo(); }));
    root.querySelectorAll("[data-wtc]").forEach((r) => (r.onchange = () => {
      const [id, v] = pair(r.dataset.wtc); const w = find(id); w.custom = v === "1";
      if (w.custom && !(w.entities || []).length) {
        const s = this._snap.settings;
        w.entities = [...this._snap.thermostats.filter((t) => t.enabled).slice(0, 3).map((t) => t.entity_id), s.outdoor_entity].filter(Boolean);
      }
      redo();
    }));
    root.querySelectorAll("[data-wkpi]").forEach((b) => (b.onclick = () => {
      const [id, k] = pair(b.dataset.wkpi); const w = find(id);
      const list = [...(w.items || [])];
      w.items = list.includes(k) ? list.filter((x) => x !== k) : [...list, k];
      redo();
    }));
    root.querySelector("[data-home-cancel]")?.addEventListener("click", () => { this._homeEdit = null; this._formDirty = false; redo(); });
    root.querySelector("[data-home-reset]")?.addEventListener("click", () => { E.widgets = this._homeDefault(); E.title = ""; E.subtitle = ""; E.header_art = "house"; E.open = null; redo(); });
    root.querySelector("[data-home-save]")?.addEventListener("click", async () => {
      const home = { title: E.title, subtitle: E.subtitle, header_art: E.header_art, widgets: E.widgets };
      if (await this._ws({ type: `${D}/save_settings`, settings: { home } }, H.t("Startseite gespeichert"))) { this._homeEdit = null; this._formDirty = false; redo(); }
    });
    // Mouse and pen grab a widget anywhere, a finger only at the handle so the page still scrolls.
    root.querySelectorAll(".dash.editing [data-w]").forEach((el) => (el.onpointerdown = (ev) => {
      if (ev.button !== 0 || !ev.isPrimary || ev.target.closest("button, input, select, textarea, a, .wcfg")) return;
      if (ev.pointerType === "touch" && !ev.target.closest(".whandle")) return;
      ev.preventDefault();
      this._homeDragStart(el, ev);
    }));
  }

  /** Move a widget: the page stays still, a line shows where it lands. Escape cancels. */
  _homeDragStart(el, ev) {
    const root = this.shadowRoot, E = this._homeEdit, id = el.dataset.w;
    const content = root.querySelector(".content");
    const line = document.createElement("div");
    line.className = "wline";
    const startX = ev.clientX, startY = ev.clientY;
    let x = startX, y = startY, ghost = null, dx = 0, dy = 0, drop = null, frame = 0;
    this._homeDragEnd?.(false);

    const lift = () => {
      const r = el.getBoundingClientRect();
      const width = Math.min(r.width, 420), height = Math.min(r.height, 160);
      dx = (startX - r.left) * (width / r.width);
      dy = Math.min(startY - r.top, height - 20);
      ghost = el.cloneNode(true);
      ghost.querySelector(".wcfg")?.remove(); // its radio buttons would uncheck the originals
      ghost.classList.add("wghost");
      Object.assign(ghost.style, { width: `${width}px`, height: `${height}px` });
      root.append(ghost, line);
      el.classList.add("wdragging");
      content.classList.add("wmoving");
      this._drag = true;
      frame = requestAnimationFrame(tick);
    };

    const gap = (r) => [Math.max(r.left - x, x - r.right, 0), Math.max(r.top - y, y - r.bottom, 0)];
    /** {area, before} at the pointer (before = null: at the end), plus where to draw the line. */
    const locate = () => {
      const view = content.getBoundingClientRect(), own = el.getBoundingClientRect();
      if (x < view.left || x > view.right || y < view.top || y > view.bottom) return null;
      if (gap(own).every((d) => d === 0)) return null;
      const nearest = (nodes, score) => nodes.map((n) => { const r = n.getBoundingClientRect(); return { n, r, d: score(...gap(r)) }; }).sort((p, q) => p.d - q.d)[0];
      // The column under the pointer wins, even below its last widget.
      const area = nearest([...root.querySelectorAll("[data-warea]")], (gx, gy) => gx * 10000 + gy).n;
      const { n, r } = nearest([...area.children].filter((c) => c !== el), Math.hypot);
      const others = [...area.querySelectorAll(":scope > [data-w]")].filter((c) => c !== el);
      let before = null, edge = "top";
      if (n.dataset.w) {
        const edges = [["top", Math.abs(y - r.top)], ["bottom", Math.abs(y - r.bottom)]];
        // Left and right only make sense where another widget fits beside it.
        if (r.width < area.clientWidth * 0.9) edges.push(["left", Math.abs(x - r.left)], ["right", Math.abs(x - r.right)]);
        edge = edges.sort((p, q) => p[1] - q[1])[0][0];
        before = edge === "top" || edge === "left" ? n : others[others.indexOf(n) + 1] || null;
      }
      const next = el.nextElementSibling;
      if (el.parentElement === area && before === (next?.dataset.w ? next : null)) return null; // stays where it is
      return { area: area.dataset.warea, before: before?.dataset.w ?? null, edge, r };
    };

    const paint = () => {
      ghost.style.left = `${x - dx}px`; ghost.style.top = `${y - dy}px`;
      drop = locate();
      line.hidden = !drop;
      if (!drop) return;
      const { r, edge } = drop, upright = edge === "left" || edge === "right";
      Object.assign(line.style, {
        left: `${edge === "left" ? r.left - 10 : edge === "right" ? r.right + 6 : r.left}px`,
        top: `${edge === "top" ? r.top - 10 : edge === "bottom" ? r.bottom + 6 : r.top}px`,
        width: `${upright ? 4 : r.width}px`, height: `${upright ? r.height : 4}px`,
      });
    };

    // Runs every frame, so the page also scrolls while the pointer rests at the edge.
    const tick = () => {
      const v = content.getBoundingClientRect();
      const up = v.top + 70 - y, down = y - (v.bottom - 70);
      if (up > 0) content.scrollTop -= Math.min(up, 70) / 4;
      else if (down > 0) content.scrollTop += Math.min(down, 70) / 4;
      paint();
      frame = requestAnimationFrame(tick);
    };

    const move = (e) => {
      if (e.pointerId !== ev.pointerId) return;
      x = e.clientX; y = e.clientY;
      if (!ghost && Math.hypot(x - startX, y - startY) > 5) lift();
    };
    const up = (e) => { if (e.pointerId === ev.pointerId) { move(e); end(true); } };
    const cancel = (e) => { if (e.pointerId === ev.pointerId) end(false); };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(false); } };
    const listeners = [["pointermove", move], ["pointerup", up], ["pointercancel", cancel], ["keydown", key]];

    const end = (commit) => {
      listeners.forEach(([type, fn]) => window.removeEventListener(type, fn, true));
      cancelAnimationFrame(frame);
      this._homeDragEnd = null;
      if (!ghost) return; // just a click
      if (commit) paint();
      ghost.remove(); line.remove();
      el.classList.remove("wdragging");
      content.classList.remove("wmoving");
      this._drag = false;
      if (commit && drop) {
        const widget = { ...E.widgets.find((w) => w.id === id), area: drop.area };
        const rest = E.widgets.filter((w) => w.id !== id);
        const at = drop.before ? rest.findIndex((w) => w.id === drop.before) : rest.length;
        rest.splice(at, 0, widget);
        E.widgets = rest;
      }
      this._render();
    };
    this._homeDragEnd = end;
    listeners.forEach(([type, fn]) => window.addEventListener(type, fn, true));
  }

  // ----------------------------------------------------- Dashboard (Anthrazit)

  _clock(d) {
    if (!d) return "–";
    const loc = this.H.lang() === "en" ? "en-GB" : this.H.lang() === "fr" ? "fr-FR" : "de-DE";
    return this.H.t("{t} Uhr", { t: d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" }) });
  }

  /** Overall state for the sidebar and the Systemstatus card. */
  _sysStatus(msgCount) {
    const therms = this._snap.thermostats.filter((t) => t.enabled);
    const unavailable = therms.filter((t) => { const st = this._hass?.states?.[t.entity_id]; return !st || st.state === "unavailable"; }).length;
    const msgs = msgCount ?? this._messages().filter((m) => m.level !== "info").length;
    const short = unavailable ? this.H.t("{n} nicht erreichbar", { n: unavailable }) : this.H.t("{n} Meldungen", { n: msgs });
    return { ok: !unavailable && !msgs, unavailable, msgs, total: therms.length, short };
  }

  _header(tabInfo) {
    const H = this.H;
    const s = this._snap.settings;
    const dash = tabInfo[0] === "overview";
    const hc = s.home || {};
    const out = H.outdoor(this._hass, s.outdoor_entity);
    const loc = H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE";
    const now = new Date();
    const date = now.toLocaleDateString(loc, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" });
    const wx = out ? `<div class="wx"><ha-icon icon="${H.esc(out.icon)}" style="color:${this._wxColor(out.icon)}"></ha-icon><div><div class="wt" data-notr>${H.fmt(out.temp)} ${H.esc(out.unit)}</div><div class="ws" data-notr>${H.esc(this._hass?.config?.location_name || out.name)}</div></div></div><span class="vsep"></span>` : "";
    return `<header class="top ${dash ? "hero" : ""}">
      <button class="icon plain navshow" data-nav-show title="Menü anzeigen"><ha-icon icon="mdi:menu"></ha-icon></button>
      <div class="ttl"><h1>${dash ? `<span data-notr>${H.esc(this._homeEdit ? this._homeEdit.title || "Heating Captain" : hc.title || "Heating Captain")}</span>` : tabInfo[2]}</h1><div class="tag">${dash && (this._homeEdit ? this._homeEdit.subtitle : hc.subtitle) ? `<span data-notr>${H.esc(this._homeEdit ? this._homeEdit.subtitle : hc.subtitle)}</span>` : tabInfo[3]}</div>
        <div class="captain-look"><captain-appearance-v1 data-notr lang="${H.lang()}"></captain-appearance-v1></div></div>
      ${dash ? this._headerArt(this._homeEdit ? this._homeEdit.header_art : hc.header_art) : ""}
      <div class="topr">${wx}<div class="wx"><ha-icon icon="mdi:calendar-month-outline"></ha-icon><div><div class="wt sm" data-notr>${H.esc(date)}</div><div class="ws" data-notr>${H.esc(this._clock(now))}</div></div></div></div>
    </header>`;
  }

  _wxColor(icon) {
    if (/sunny|night/.test(icon)) return "#facc15";
    if (/partly/.test(icon)) return "#fcd34d";
    if (/lightning|hail|alert/.test(icon)) return "#fb923c";
    return "#cbd5e1";
  }

  /** Own header picture, else the built-in house illustration. */
  _headerArt(kind = "house") {
    if (kind === false || kind === "none") return "";
    const name = this._snap.images?.header;
    if (name) {
      const url = this.H.imageUrl(this._hass, name, () => this._render());
      return url ? `<div class="hdrimg"><img src="${this.H.esc(url)}" alt=""></div>` : `<div class="hdrimg"></div>`;
    }
    return kind === "flat" ? this._flatSvg() : this._houseSvg();
  }

  /** Apartment building for people who live in a flat (1.2). */
  _flatSvg() {
    const win = (x, y, on) => `<rect x="${x}" y="${y}" width="26" height="22" rx="1.5" class="${on ? "win" : "win off"}"/>`;
    const lit = [1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 1, 0, 1];
    let w = "", k = 0;
    for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) w += win(232 + c * 40, 38 + r * 36, lit[k++]);
    const balc = [0, 1, 2, 3].map((r) => `<path d="M224 ${64 + r * 36}h200" class="rail"/><rect x="224" y="${62 + r * 36}" width="200" height="3" class="roof"/>`).join("");
    return `<svg class="house" viewBox="0 0 620 200" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="hcglow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffd59a"/><stop offset="1" stop-color="#ff9a3c"/></linearGradient>
        <radialGradient id="hchalo" cx=".5" cy=".7" r=".6"><stop offset="0" stop-color="#ff9a3c" stop-opacity=".25"/><stop offset="1" stop-color="#ff9a3c" stop-opacity="0"/></radialGradient>
        <linearGradient id="hcfade" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff"/><stop offset=".85" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        <mask id="hcmask"><rect width="620" height="200" fill="url(#hcfade)"/></mask>
      </defs>
      <g mask="url(#hcmask)">
        <circle cx="90" cy="30" r="1.2" class="star"/><circle cx="170" cy="16" r="1" class="star"/><circle cx="540" cy="26" r="1.3" class="star"/><circle cx="470" cy="12" r="1" class="star"/>
        <ellipse cx="330" cy="160" rx="240" ry="44" fill="url(#hchalo)"/>
        <rect x="120" y="70" width="90" height="120" class="wall up"/><rect x="440" y="84" width="96" height="106" class="wall up"/>
        ${[0, 1, 2].map((r) => `${win(134, 84 + r * 34, r !== 1)}${win(170, 84 + r * 34, r === 2)}${win(454, 98 + r * 30, r === 0)}${win(494, 98 + r * 30, r !== 0)}`).join("")}
        <rect x="214" y="22" width="220" height="168" class="wall"/><rect x="210" y="18" width="228" height="6" rx="1" class="roof"/>
        ${w}${balc}
        <rect x="306" y="168" width="36" height="22" class="wood"/>
        <g class="tree"><ellipse cx="78" cy="150" rx="28" ry="42"/><ellipse cx="580" cy="148" rx="30" ry="46"/></g>
        <rect x="0" y="188" width="620" height="12" class="ground"/>
      </g>
    </svg>`;
  }

  /** Scale a picture down in the browser before upload (keeps uploads small and fast). */
  _shrink(file, maxW, maxH) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const f = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * f); c.height = Math.round(img.naturalHeight * f);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL("image/jpeg", 0.86));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(this.H.t("Das Bild konnte nicht gelesen werden."))); };
      img.src = url;
    });
  }

  _imagesCard() {
    const H = this.H;
    const snap = this._snap;
    const imgs = snap.images || { header: "", rooms: {} };
    const thumb = (name, fallback) => {
      const url = name ? H.imageUrl(this._hass, name, () => this._render()) : null;
      return url ? `<img src="${H.esc(url)}" alt="">` : fallback;
    };
    const btns = (target, has) => `<label class="btn small upl"><ha-icon icon="mdi:image-plus"></ha-icon><span>${has ? "Ändern" : "Eigenes Bild"}</span><input type="file" accept="image/*" data-img-up="${H.esc(target)}" hidden></label>
      ${has ? `<button class="btn small" data-img-del="${H.esc(target)}"><ha-icon icon="mdi:restore"></ha-icon><span>Standardbild</span></button>` : ""}`;
    const rooms = H.rooms(snap, this._hass).filter((r) => r.area_id);
    return `
      <div class="card">
        <div class="h1">Bilder</div>
        <div class="sub">Eigene Fotos für den Kopfbereich des Dashboards und für die Räume. Solange kein eigenes Bild hochgeladen ist, zeigt Heating Captain passende Standardbilder. Bilder werden verkleinert und nur in deinem Home Assistant gespeichert.</div>
        <div class="imgrow head section"><div class="ithumb wide">${thumb(imgs.header, this._houseSvg())}</div><div class="grow"><b>Kopfbereich</b><div class="sub">Breites Bild, z. B. ein Foto deines Hauses (Querformat).</div></div><div class="ibtns">${btns("header", !!imgs.header)}</div></div>
        <label class="check block"><input type="checkbox" data-room-images ${snap.settings.room_images !== false ? "checked" : ""}><span><b>Bilder in den Raumkacheln anzeigen</b><br><span class="sub">Gilt für das Dashboard und die Dashboard-Karte.</span></span></label>
        <div class="imggrid">${rooms.map((r) => `<div class="imgrow"><div class="ithumb">${thumb(imgs.rooms?.[r.key], H.roomArt(r.name))}</div><div class="grow"><b data-notr>${H.esc(r.name)}</b></div><div class="ibtns">${btns(`room:${r.key}`, !!imgs.rooms?.[r.key])}</div></div>`).join("")}</div>
      </div>`;
  }

  /** Modern house at dusk – decorative, drawn in SVG (no photo needed). */
  _houseSvg() {
    const win = (x, y, w, h, on = true) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" class="${on ? "win" : "win off"}"/>`;
    return `<svg class="house" viewBox="0 0 620 200" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="hcglow" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ffd59a"/><stop offset="1" stop-color="#ff9a3c"/></linearGradient>
        <radialGradient id="hchalo" cx=".5" cy=".7" r=".6"><stop offset="0" stop-color="#ff9a3c" stop-opacity=".28"/><stop offset="1" stop-color="#ff9a3c" stop-opacity="0"/></radialGradient>
        <linearGradient id="hcfade" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".22" stop-color="#fff"/><stop offset=".85" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        <mask id="hcmask"><rect width="620" height="200" fill="url(#hcfade)"/></mask>
      </defs>
      <g mask="url(#hcmask)">
        <circle cx="70" cy="40" r="1.2" class="star"/><circle cx="160" cy="22" r="1" class="star"/><circle cx="520" cy="30" r="1.3" class="star"/><circle cx="590" cy="64" r="1" class="star"/><circle cx="300" cy="14" r="1" class="star"/>
        <ellipse cx="350" cy="150" rx="260" ry="48" fill="url(#hchalo)"/>
        <g class="tree"><ellipse cx="88" cy="138" rx="34" ry="52"/><ellipse cx="128" cy="150" rx="26" ry="40"/><ellipse cx="560" cy="134" rx="36" ry="58"/><ellipse cx="596" cy="152" rx="24" ry="38"/></g>
        <rect x="150" y="186" width="420" height="3" rx="1.5" class="ground"/>
        <g class="bld">
          <rect x="210" y="112" width="320" height="76" class="wall"/>
          <rect x="170" y="54" width="270" height="60" class="wall up"/>
          <rect x="164" y="50" width="282" height="6" rx="1" class="roof"/>
          <rect x="204" y="108" width="332" height="5" rx="1" class="roof"/>
          <rect x="396" y="30" width="18" height="24" class="wall up"/>
        </g>
        <rect x="318" y="56" width="42" height="56" class="wood"/><path d="M325 56v56M332 56v56M339 56v56M346 56v56M353 56v56" class="woodl"/>${win(186, 66, 60, 38)}${win(254, 66, 60, 38)}${win(364, 66, 62, 38)}<path d="M446 112h84M446 98h84M452 98v14M470 98v14M488 98v14M506 98v14M524 98v14" class="rail"/>
        ${win(226, 124, 92, 56)}${win(326, 124, 52, 56)}${win(392, 124, 24, 56, false)}${win(426, 124, 88, 56)}
        <g class="mull"><path d="M216 66v38M284 66v38M394 66v38M272 124v56M470 124v56M226 150h92M426 150h88"/></g>
        <rect x="450" y="182" width="90" height="4" rx="2" class="lightstrip"/>
      </g>
    </svg>`;
  }

  /** Values for the KPI tiles: the four most useful that this home provides. */
  _dashKpis(all, items) {
    const H = this.H;
    const snap = this._snap, s = snap.settings, hass = this._hass;
    const num = (id) => H.entityValue(hass, id);
    const cand = [];
    const out = H.outdoor(hass, s.outdoor_entity);
    const avgIn = H.avg(all.map((r) => r.current));
    if (out) cand.push({ icon: "mdi:thermometer", color: "#fb923c", key: "out", label: "Außentemperatur", v: H.fmt(out.temp), u: out.unit, sub: [H.esc(H.t(out.label)), out.humidity != null ? `${H.fmt(out.humidity, 0)} %` : null].filter(Boolean).join(" · "), hist: { id: s.outdoor_entity, attr: s.outdoor_entity.startsWith("weather.") ? "temperature" : null } });
    const sup = s.flow_supply_entity ? num(s.flow_supply_entity) : null;
    if (sup && sup.num != null) {
      const ret = s.flow_return_entity ? num(s.flow_return_entity) : null;
      cand.push({ icon: "mdi:fire", color: "#f87171", key: "supply", label: "Vorlauftemperatur", v: H.fmt(sup.num), u: sup.unit || "°C", sub: ret && ret.num != null ? `${H.t("Rücklauf")} ${H.fmt(ret.num)} ${H.esc(ret.unit || "°C")}` : "", hist: { id: s.flow_supply_entity } });
    }
    const en = this._energyNums();
    const pw = s.flow_power_entity ? num(s.flow_power_entity) : null;
    if (pw && pw.num != null) cand.push({ icon: "mdi:power-plug-outline", color: "#4ade80", key: "power", label: s.flow_source_name || "Wärmepumpe", notr: !!s.flow_source_name && s.flow_source_name !== "Wärmepumpe", v: H.fmt(pw.num, pw.num >= 100 ? 0 : 1), u: pw.unit || "", sub: en?.cop != null ? `COP ${H.fmt(en.cop, 1)}` : H.t("Leistung"), hist: { id: s.flow_power_entity } });
    if (en && en.today != null) {
      const d = en.yesterday ? Math.round(((en.today - en.yesterday) / en.yesterday) * 100) : null;
      cand.push({ icon: "mdi:leaf", color: "#a3e635", key: "energy", label: "Energie heute", v: H.fmt(en.today, 1), u: "kWh", sub: d != null ? `<span class="${d <= 0 ? "good" : "bad"}">${d <= 0 ? "↓" : "↑"} ${Math.abs(d)} %</span> <span>ggü. gestern</span>` : `${H.fmt(en.month, 0)} kWh <span>im Monat</span>`, spark: en.days });
    }
    if (avgIn != null) cand.push({ icon: "mdi:home-thermometer-outline", color: H.color(avgIn), key: "indoor", label: "Ø Innentemperatur", v: H.fmt(avgIn), u: "°C", sub: `${all.length} ${all.length === 1 ? "Raum" : "Räume"}` });
    const cool = snap.season === "cool";
    const act = all.filter((r) => (cool ? r.cooling : r.heating)).length;
    cand.push({ icon: cool ? "mdi:snowflake" : "mdi:radiator", color: cool ? "#cbd5e1" : "#fb923c", key: "heating", label: cool ? "Räume kühlen" : "Räume heizen", v: String(act), u: `/ ${all.length}`, sub: snap.global_mode === "manual" ? H.t("Manuell") : H.t("Automatik"), ring: all.length ? (act / all.length) * 100 : 0 });
    const pres = snap.presence || {};
    if (pres.enabled) { const home = (pres.persons || []).filter((p) => p.near).length; cand.push({ icon: "mdi:home-account", color: "#c4b5fd", key: "presence", label: "Anwesenheit", v: String(home), u: `/ ${(pres.persons || []).length}`, sub: pres.away ? H.t("Niemand zu Hause") : H.t("zu Hause"), ring: (pres.persons || []).length ? (home / pres.persons.length) * 100 : 0 }); }
    const cts = this._contacts();
    const openC = cts.filter((c) => c.open);
    if (cts.length) {
      const names = openC.slice(0, 2).map((c) => H.esc(c.name)).join(", ") + (openC.length > 2 ? ` +${openC.length - 2}` : "");
      cand.push({ icon: openC.length ? "mdi:window-open-variant" : "mdi:window-closed-variant", color: openC.length ? "#38bdf8" : "#67e8f9", key: "windows", label: "Fenster & Türen", v: String(openC.length), u: `/ ${cts.length}`, sub: openC.length ? `<span>offen:</span> <span data-notr>${names}</span>` : H.t("Alle geschlossen"), ring: (openC.length / cts.length) * 100 });
    } else {
      const win = all.filter((r) => r.windowOpen).length;
      cand.push({ icon: win ? "mdi:window-open-variant" : "mdi:window-closed-variant", color: "#67e8f9", key: "windows", label: "Fenster offen", v: String(win), u: `/ ${all.length}`, sub: win ? H.t("Räume") : H.t("Alle geschlossen"), ring: all.length ? (win / all.length) * 100 : 0 });
    }
    const prof = snap.profiles.find((p) => p.id === snap.active_profile);
    if (prof) cand.push({ icon: prof.icon || "mdi:account-cog-outline", color: "#a78bfa", key: "profile", label: "Aktives Profil", v: H.esc(H.t(prof.name)), u: "", sub: `${snap.profiles.length} ${H.t("Profile")}`, small: true });
    const tiles = items && items.length ? items.map((k) => cand.find((c) => c.key === k)).filter(Boolean) : cand.slice(0, 4);
    const hist = tiles.filter((t) => t.hist).map((t) => t.hist.id);
    const data = hist.length ? this._loadHistory([...new Set(hist)], 24) : null;
    return tiles.map((t) => {
      let pts = t.spark || null;
      if (!pts && t.hist && data) {
        let attrs = {};
        pts = [];
        for (const e of data[t.hist.id] || []) { if (e.a) attrs = e.a; const v = Number(t.hist.attr ? attrs[t.hist.attr] : e.s); if (!Number.isNaN(v)) pts.push([(e.lu || e.lc || 0) * 1000, v]); }
        const live = hass.states[t.hist.id]; const lv = Number(t.hist.attr ? live?.attributes?.[t.hist.attr] : live?.state);
        if (!Number.isNaN(lv)) pts.push([Date.now(), lv]);
      }
      return `<div class="kt" style="--kc:${t.color}">
        <div class="kring">${H.ring(t.ring ?? 72, t.color, { size: 64, stroke: 4 })}<ha-icon icon="${H.esc(t.icon)}"></ha-icon></div>
        <div class="kb"><div class="kl" ${t.notr ? "data-notr" : ""}>${H.esc(t.label)}</div><div class="kval ${t.small ? "txt" : ""}"><span data-notr>${t.v}</span><small data-notr>${H.esc(t.u)}</small></div><div class="ks">${t.sub || "&nbsp;"}</div></div>
        <div class="kspark">${pts ? H.spark(pts, t.color) : ""}</div>
      </div>`;
    }).join("");
  }

  /** Energy figures for the dashboard (today, yesterday, month, COP). null = no meter configured. */
  _connectionStatus(compact=false) {
    const {settings:s,connections=[]}=this._snap;
    const tx=(de,en)=>this.H.lang()==="en"?en:de;
    if(!s.captain_connect)return tx("Freigabe aus","Sharing off");
    if(!connections.length)return tx("Shutter Captain nicht geladen","Shutter Captain not loaded");
    const esc=this.H.esc;
    const forecasts={off:tx("Aus","Off"),missing:tx("Wetter-Entität fehlt oder offline","Weather entity missing or offline"),
      stale:tx("Veraltet","Stale"),empty:tx("Keine Stundenwerte","No hourly readings"),ok:tx("Aktuell","Current")};
    return connections.map(c=>{
      if(c.legacy||c.error)return tx("Partnerdiagnose nicht verfügbar","Partner diagnostics unavailable");
      const links=c.links||[];
      const status=c.test?tx("Testmodus","Test mode"):!c.active?tx("Automatik aus","Automation off"):
        !links.length?tx("Keine Zuordnung","No pairing"):tx("Verbunden","Connected");
      const title=esc(status)+" · "+links.length+" "+tx("Zuordnungen","pairings");
      if(compact)return title;
      const age=c.age!=null&&["ok","stale"].includes(c.forecast)?" · "+c.age+" min":"";
      const rows=links.map(link=>{
        const t=this._snap.thermostats.find(x=>x.entity_id===link.thermostat);
        const area=t?.area_id?this._areaName(t.area_id)+" · ":"";
        const issue=!link.online||!t?tx("Gerät fehlt oder offline","Device missing or offline"):
          !t.enabled?tx("Thermostat deaktiviert","Thermostat disabled"):"";
        return `<p><b>${esc(area+this._name(link.thermostat))} ↔ ${esc(link.name)}</b>
          <br><small>${esc(link.thermostat)} ↔ ${esc(link.cover)}</small> ${issue}</p>`;
      });
      return `<h3>${title}</h3>${tx("Stundenprognose","Hourly forecast")} · ${esc((forecasts[c.forecast]||"—")+age)}${rows.join("")}`;
    }).join("<br>");
  }

  _decision(t) {
    const st=this._hass.states[t.entity_id];
    const en=this.H.lang()==="en";
    const reason=en?{window:"Window open",airing:"Ventilation detected",away:"Away",boost:"Boost",
      override:"Temporary override",valve_care:"Valve protection is running",solar:"Setback for expected sunshine",preheat:"Preheating",return:"Heating up for your return",
      room_off:"Room off",no_cool:"Cooling unsupported"}:{window:"Fenster geöffnet",airing:"Lüftung erkannt",away:"Abwesenheit",
      boost:"Boost",override:"Temporäre Vorgabe",valve_care:"Ventilschutz läuft gerade",solar:"Absenkung wegen erwarteter Sonne",
      preheat:"Vorheizen vor dem nächsten Schaltpunkt",return:"Heizt für deine Rückkehr vor",room_off:"Raum ausgeschaltet",no_cool:"Kühlen nicht unterstützt"};
    const schedule=en?"Schedule"+(t.offset?" with offset":""):"Zeitplan"+(t.offset?" mit Temperaturkorrektur":"");
    const why=t.mode==="manual"?(en?"Manual":"Handbetrieb"):reason[t.reason]||
      (t.command?schedule:en?"No active target":"Keine aktive Vorgabe");
    const action=(en?{heating:"Heating",cooling:"Cooling",idle:"Idle",off:"Off"}:
      {heating:"Heizt",cooling:"Kühlt",idle:"Inaktiv",off:"Aus"})[st?.attributes?.hvac_action];
    const target=t.mode!=="manual"&&t.applied!=null?" · "+this.H.fmt(t.applied,1)+" °C":"";
    return this.H.esc((action?action+" · ":"")+why+target);
  }

  _featureControl([k,label,note]) {
    const s=this._snap.settings;
    const admin=this._role()==="admin";
    const extended=["connect_modes","connect_geometry","connect_light","connect_solar"].includes(k);
    const paused=(k.startsWith("connect_") && !s.captain_connect) ||
      (k==="connect_thermal"&&!s.connect_v3) || (extended&&!(s.connect_v3&&s.connect_thermal));
    return `<label style="display:block;padding:10px 0">
      <input type="checkbox" data-intel="${k}" ${s[k]?"checked":""} ${admin&&!paused?"":"disabled"}> <b>${label}</b>
      <div style="margin-left:24px">${note}</div></label>`;
  }

  _thermalValues(values) {
    const lang=this.H.lang()==="en"?1:0, esc=this.H.esc;
    const fields={
      area:["Fläche","Area","m²"],height:["Raumhöhe","Height","m"],volume:["Volumen","Volume","m³"],
      wall_area:["Außenwand","External wall","m²"],window_area:["Fenster","Window","m²"],
      orientation:["Ausrichtung","Orientation","°"],material:["Material","Material"],flooring:["Boden","Floor"],
      insulation:["Dämmung","Insulation"],radiator_position:["Heizkörper","Radiator"],floor_zones:["Heizzonen","Heating zones"],
      adjacent:["Nachbarräume","Adjacent rooms"],wall_u:["U-Wert Wand","Wall U-value","W/(m²·K)"],
      window_u:["U-Wert Fenster","Window U-value","W/(m²·K)"],irradiance:["Einstrahlung","Irradiance","W/m²"],
      transmittance:["Energiedurchlass","Solar transmittance"],position:["Öffnung","Opening","%"],tilt:["Lamellen","Tilt","°"],
      state:["Zustand","State"],shade:["Beschattung","Shade"],sun_protection:["Sonnenschutz","Sun protection"],
      window_id:["Fenster","Window"],night_shade:["Nachtabschattung","Night shade"],mode:["Modus","Mode"],
      occupancy:["Belegung","Occupancy"],activity:["Aktivität","Activity"],presence:["Anwesenheit","Presence"],homeoffice:["Homeoffice","Home office"],
      sleep:["Schlaf","Sleep"],vacation:["Urlaub","Vacation"],comfort:["Komfort","Comfort"],
      lighting_energy:["Lichtverbrauch","Lighting energy","kWh"],lighting_power:["Lichtleistung","Lighting power","W"],
      trend:["Verlauf","Trend","K/h"],comfort_delta:["Sollabweichung","Deviation","K"],
      eta:["Aufheizzeit","Warm-up","min"],minutes_per_k:["Trägheit","Thermal response","min/K"],
      solar_w:["Sonnengewinn","Solar gain","W"],lighting_w:["Lichtwärme","Lighting heat","W"],
      demand_w:["Wärmebedarf","Heat demand","W"],loss_w:["Wärmeverlust","Heat loss","W"],
      sun_in:["Sonne in","Sun in","min"],proposed:["Solarvorschlag","Solar proposal","°C"],
      shade_minutes:["Beschattung","Shade","min"],
      planned:["Zeitplan","Scheduled","°C"],current:["Ist","Actual","°C"],target:["Gerätesoll","Reported target","°C"],
      low:["Tief","Low","°C"],high:["Hoch","High","°C"],gain:["Sonnengewinn","Solar gain","min"],night:["Nacht","Night","min"]
    };
    return Object.entries(values).map(([k,v])=>{
      const field=fields[k];
      const value=typeof v==="boolean"?(v?["Ja","Yes"]:["Nein","No"])[lang]:v??"—";
      return `<span>${esc(field?.[lang]||k)} <b>${esc(String(value))}</b> ${esc(v==null?"":field?.[2]||"")}</span>`;
    }).join(" · ");
  }

  _thermalRooms() {
    const rooms=this._snap.connect_analysis, esc=this.H.esc;
    const tx=(de,en)=>this.H.lang()==="en"?en:de;
    if(this._role()!=="admin"||!rooms?.length)return "";
    return `<section class="card" style="margin-top:16px;overflow-wrap:anywhere">
      <h3>${tx("Räume und Gebäudemodell","Rooms and building model")}</h3>
      <p class="sub">${tx("Modellwerte sind Schätzungen. Sie ersetzen keine Heizlastberechnung.","Model estimates do not replace a heating load calculation.")}</p>
      ${rooms.map(r=>{
        const area=this._snap.areas?.find(a=>a.area_id===r.area_id);
        const {planned,current,target}=r;
        return `<div style="border-top:1px solid var(--divider-color);padding:12px 0">
          <b>${esc(area?.name||r.area_id)}</b> · ${esc(r.entity_id)} ${r.covers.length?" ↔ "+esc(r.covers.join(", ")):""}
          <div class="sub">${esc([r.profile,r.mode,r.reason].join(" · "))}</div>
          <div>${this._thermalValues({planned,current,target})}</div>
          <div>${this._thermalValues(r.model)}</div>
          <div>${this._thermalValues(r.solar)} ${r.solar.proposed==null?tx("Keine solare Absenkung vorgeschlagen","No solar setback proposed"):""}</div></div>`;
      }).join("")}</section>`;
  }

  _connectDeviations() {
    if(!this._snap.settings.captain_connect || this._role()!=="admin")return "";
    const items=this._snap.connect_deviations||[], en=this.H.lang()==="en", esc=this.H.esc;
    const open=items.filter(d=>!d.accepted).length;
    return `<section class="card" style="margin-top:16px"><h3>${en?"Differences":"Abweichungen"}${open?` (${open})`:""}</h3>
      ${deviationsView(items,{self:"heating_captain",hass:this._hass,en,esc,button:(signature,accept,label)=>
        `<button type="button" class="btn" data-cc-signature="${esc(signature)}" data-cc-accept="${accept}">${label}</button>`})}</section>`;
  }

  /** Heating Captain adopts the house mode of 3D Captain with its own profiles and presets. */
  _houseFollow() {
    const state=this._snap.connect_follow, en=this.H.lang()==="en", esc=this.H.esc;
    if(!state||this._role()!=="admin")return "";
    const actions=[...this._snap.profiles.map(p=>["profile:"+p.id,(en?"Profile ":"Profil ")+p.name]),
      ...this._ruleOpts("preset").filter(([k])=>k!=="off").map(([k,l])=>["preset:"+k,(en?"All rooms ":"Alle Räume ")+l])];
    const about=en?"Uses your profiles. “All rooms” sets one temperature until the next house mode. A preset you set by hand stays until you press “Adopt” in 3D Captain."
      :"Verwendet deine Profile. „Alle Räume“ setzt eine Temperatur für das ganze Haus bis zum nächsten Hausmodus. Eine Vorgabe, die du selbst gesetzt hast, bleibt, bis du in 3D Captain „Übernehmen“ drückst.";
    return `<section class="card" style="margin-top:16px"><h3>${en?"House mode":"Hausmodus"}</h3>
      ${followView(state,{en,esc,actions,about,disabled:this._snap.settings.captain_connect?false:true})}
      <button type="button" class="btn primary" data-follow-save ${this._snap.settings.captain_connect?"":"disabled"}>${en?"Save house mode":"Hausmodus speichern"}</button></section>`;
  }

  _connectNetwork() {
    const rows=this._snap.connect_network;
    if(!rows?.length || this._role()!=="admin")return "";
    const esc=this.H.esc, en=this.H.lang()==="en", tx=(de,english)=>en?english:de;
    const names={heating_captain:"Heating Captain",shutter_captain:"Shutter Captain",
      captain_3d:"3D Captain",light_captain:"Light Captain",fab3d:"3D Captain"};
    const labels={
      ready:tx("Freigegeben","Sharing enabled"), connected:tx("Verbunden","Connected"),
      not_installed:tx("Nicht installiert","Not installed"), not_loaded:tx("Nicht geladen","Not loaded"),
      permission_required:tx("Freigabe erforderlich","Permission required"),
      limited:tx("Eingeschränkt kompatibel","Partially compatible"),
      incompatible:tx("Inkompatibel","Incompatible"), error:tx("Kommunikationsfehler","Communication error"),
      invalid:tx("Antwort fehlt, ist veraltet oder ungültig","Missing, stale or invalid response"),
      legacy:tx("Bisherige Kopplung verfügbar","Legacy link available"),
      no_api:tx("Kein öffentlicher Adapter","No public adapter"),
      version:tx("Für Raumdaten ist API 3.0 oder 3.1 erforderlich","Room data requires API 3.0 or 3.1"),
      conflict:tx("Abweichende Zuordnung (Gerät · HA · lokal)","Different assignment (entity · HA · local)"),
      unknown_area:tx("Bereich fehlt","Missing area"),unknown_floor:tx("Etage prüfen","Check floor"),
      unknown_entity:tx("Entität prüfen","Check entity"),unknown_device:tx("Gerät prüfen","Check device"),
      unavailable:tx("Nicht verfügbar","Unavailable"),
      stale:tx("Wert älter als eine Stunde","Reading over an hour old")
    };
    const render=row=>{
      const name=Object.hasOwn(names,row.plugin_id)?names[row.plugin_id]:row.plugin_id;
      const time=row.last?new Date(row.last).toLocaleString(en?"en-GB":"de-DE"):"—";
      const rooms=(row.rooms||[]).map(r=>{
        const area=this._snap.areas?.find(a=>a.area_id===r.area_id);
        const inputs=Object.entries(r.inputs||{}).map(([id,v])=>`<div>${esc(id)} · ${this._thermalValues(v)}</div>`).join("");
        return `<div><b>${esc(area?.name||r.area_id)}</b> · ${esc(r.devices.join(", ")||"—")}</div>${inputs}`;
      });
      return `<div style="padding:12px 0;border-top:1px solid var(--divider-color)">
        <b>${esc(name)}</b> · ${esc(labels[row.status]||"—")}
        ${row.status==="not_installed"?"":`<div class="sub">Plugin ${esc(row.plugin_version||"—")} · API ${esc(row.connect_version||"—")}
          ${row.plugin_id==="heating_captain"?"":` · ${tx("Letzter Abruf","Last read")} ${esc(time)}`}</div>`}
        ${row.capabilities?.length?`<p>${esc(row.capabilities.join(" · "))}</p>`:""}
        ${rooms.join("")}
        ${(row.issues||[]).map(([key,...details])=>`<div>${esc([labels[key]||key,...details].join(" · "))}</div>`).join("")}
      </div>`;
    };
    return `<section class="card" style="margin-top:16px;overflow-wrap:anywhere">
      <h3>${tx("Partner","Partners")}</h3>${rows.map(render).join("")}</section>`;
  }

  _connectPage() {
    const H=this.H, s=this._snap.settings, esc=H.esc, states=this._hass.states;
    const tx=(de,en)=>H.lang()==="en"?en:de;
    const connect=[
      ["captain_connect","Captain Connect",tx("Raumdaten lokal freigeben. Zuordnung unter Shutter Captain → Captain Connect → Verknüpfungen.","Share room data locally. Pair devices under Shutter Captain → Captain Connect → Links.")],
      ["connect_test",tx("Testmodus","Test mode"),tx("Connect-Eingriffe pausieren. Zeitpläne und Schutzfunktionen bleiben aktiv.","Pause Connect interventions. Schedules and protection remain active.")],
      ["connect_v3",tx("Raumdaten für Connect 3.0 freigeben","Share rooms with Connect 3.0"),tx("Istwert, Sollwert und Heizaktivität für alle aktivierten Thermostate mit Bereich teilen.","Share current temperature, setpoint and heating activity for all enabled thermostats with an area.")],
      ["connect_thermal",tx("Thermische Daten für Shutter 4.3","Thermal data for Shutter 4.3"),tx("Erweitertes Format mit Zeitplan, Profil, Fensterzuständen, Raumklima, Heizkreisen und Empfehlungen aktivieren.","Enable the extended format with schedule, profile, window states, room climate, circuits and recommendations.")],
      ["connect_modes",tx("Gemeinsame Profile","Shared profiles"),tx("Anwesenheit, Komfort und Urlaub ohne Personendaten austauschen.","Exchange presence, comfort and vacation without personal identifiers.")],
      ["connect_geometry",tx("Gebäudedaten aus 3D Captain","Building data from 3D Captain"),tx("Freigegebene Geometrie und Wärmedaten für das Raummodell lesen.","Read shared geometry and thermal properties for the room model.")],
      ["connect_light",tx("Light Captain einbeziehen","Include Light Captain"),tx("Belegung, Gebäudemodi und Lichtenergie lesen. Nur gemessene Leistung zählt als Wärmegewinn.","Read occupancy, building modes and lighting energy. Only measured power counts as heat gain.")],
      ["connect_solar",tx("Solare Optimierung begrenzen","Constrain solar optimisation"),tx("Vorausschauendes Heizen nur bei passender Fensterlage, offenem Rollladen und ausreichenden Lerndaten zulassen. Fehlende Daten pausieren die Absenkung.","Allow predictive heating only with matching orientation, open shutter and sufficient learning data. Missing inputs pause the setback.")],
      ["connect_vacation",tx("Absenken, wenn du verreist bist","Lower while you are travelling"),tx("Ist in Shutter Captain „Verreist“ eingeschaltet, senkt die Heizung bei aktiver Kopplung alle anwesenheitsgesteuerten Räume ab. „Urlaub zu Hause“ senkt nicht ab.","While Travelling is on in Shutter Captain, all presence-controlled rooms are lowered when paired. Holiday at home does not lower anything.")],
      ["connect_holiday_week",tx("Wochenendplan bei „Urlaub zu Hause“","Weekend plan for “Holiday at home”"),tx("Du hast frei und bist da: Montag bis Freitag gilt dann der Plan vom Samstag. So bleibt es auch vormittags warm. Es zählt „Urlaub zu Hause“ im Hausmodus von 3D Captain oder in Shutter Captain. Dein Zeitplan wird nicht geändert.","You are off work and at home: Monday to Friday then use the plan of Saturday, so mornings stay warm too. Holiday at home counts in the house mode of 3D Captain or in Shutter Captain. Your schedule is not changed.")],
      ["connect_eco",tx("Gemeinsamer Energiesparmodus","Shared energy saving"),tx("Bei aktiver Kopplung früher verschatten oder Sonnenwärme nutzen, sobald die Raumtemperatur um 0,5 °C vom Soll abweicht.","When paired, shade earlier or use solar heat when room temperature differs from target by 0.5 °C.")],
      ["connect_predict",tx("Vorausschauendes Heizen","Predictive heating"),tx("Bei erwarteter Sonne in den nächsten 90 Minuten den Sollwert um höchstens 0,5 °C senken. Erfordert die Stundenprognose in Shutter Captain.","Reduce the setpoint by up to 0.5 °C for sun expected within 90 minutes. Requires the Shutter Captain hourly forecast.")],
      ["connect_learn",tx("Sonnenwärme je Raum lernen","Learn solar warming by room"),tx("Bei Sonne und inaktiver Heizung jeweils 30 Minuten beobachten. Die Prognose nutzt den Median ab drei Intervallen.","Observe sunny periods with idle heating for 30 minutes. Predictions use the median after three samples.")],
      ["connect_dashboard",tx("Gemeinsames Energiedashboard","Shared energy dashboard"),tx("Heizkosten und Beschattungszeiten hier gemeinsam anzeigen. Alle Erweiterungen benötigen eine freigegebene Kopplung.","Show costs and shading here. All extensions require an enabled pairing.")]

    ];
    const [main,...options]=connect;
    const control=item=>this._featureControl(item);
    const connection=`<section class="card" style="margin-top:16px">${control(main)}
      ${s.captain_connect?"":`<p class="sub">${tx("Freigabe aus. Die folgenden Funktionen pausieren. Deine Auswahl bleibt gespeichert.","Sharing is off. The following features are paused. Your selections are saved.")}</p>`}
      ${options.map(control).join("")}</section>`;
    const energy=this._energyNums(), price=this._ePrice();
    const enabled=this._snap.thermostats.filter(t=>t.enabled);
    const paired=enabled.filter(t=>t.solar);
    const minutes=k=>paired.reduce((sum,t)=>sum+(t.solar[k]||0),0);
    const money=price && energy && Number.isFinite(energy.today) ?
      H.fmt(energy.today*price.value,2)+" "+esc(s.energy_currency||"€") : "—";
    const metrics=[
      [tx("Heizverbrauch gesamt","Heating consumption"),Number.isFinite(energy?.today)?H.fmt(energy.today,2)+" kWh":"—"],
      [tx("Heizkosten gesamt · ca.","Heating cost · est."),money],
      [tx("Beschattung","Shade"),minutes("shade")+" min"],
      [tx("Sonnengewinn","Solar gain"),minutes("gain")+" min"],
      [tx("Nachtdämmung","Night insulation"),minutes("night")+" min"]
    ];
    const joint=s.connect_dashboard&&s.captain_connect ? `<section class="card" style="margin-top:16px">
      <h3>Captain Connect · ${tx("Energie heute","Energy today")}</h3>
      ${paired.length?`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:14px">
        ${metrics.map(([k,v])=>`<div><div class="sub">${k}</div><b style="font-size:1.25em">${v}</b></div>`).join("")}</div>
        <p class="sub">${tx("Kosten aus Tagesverbrauch und aktuellem Preis. Zeiten je gekoppeltem Fenster addiert, keine gemessene Einsparung.","Costs use daily consumption and the current price. Minutes are added across paired windows and do not measure savings.")}</p>`:
        tx("Keine aktive Kopplung. Bitte Zuordnung und Testmodus prüfen.","No active pairing. Check links and test mode.")}</section>`:"";
    const solarInfo=t=>{
      const a=t.solar;
      if(!a)return "";
      const lines=[];
      if(s.connect_predict){
        lines.push(a.low==null||a.high==null?tx("Keine nutzbare Prognose","No usable forecast"):
          a.low+"–"+a.high+" °C · "+(a.sun_in==null?tx("Keine direkte Sonne erwartet","No direct sun expected"):tx("Sonne in ","Sun in ")+a.sun_in+" min"));
        if(t.reason==="solar")lines.push(tx("Solarabsenkung aktiv","Solar setback active")+" · "+H.fmt(t.applied,1)+" °C");
      }
      if(s.connect_learn)lines.push(tx("Sonnenwärme","Solar gain")+" · "+(a.rate==null?(a.samples||0)+" / 3":H.fmt(a.rate,2)+" °C/h"));
      if(s.connect_dashboard)lines.push(tx("Beschattung","Shade")+" · "+(a.shade==null?"—":a.shade+" min"));
      return lines.map(line=>`<div>${esc(line)}</div>`).join("");
    };
    const diagnostics=enabled.map(t=>{
      const sensors=[t.entity_id,...(t.contacts||t.windows||[])];
      const missing=sensors.filter(id=>!states[id]||["unknown","unavailable"].includes(states[id].state));
      const issue=missing.length?tx("Fehlt oder offline","Missing or offline")+" · "+missing.join(", "):
        states[t.entity_id]?.attributes?.current_temperature==null?tx("Temperatur fehlt","Temperature missing"):"";
      if(!issue&&!t.solar&&!this._snap.connections?.some(c=>c.links?.some(l=>l.thermostat===t.entity_id)))return "";
      return `<p><b>${esc(this._name(t.entity_id))}</b> · ${this._decision(t)}<br>${esc(issue)}</p>${solarInfo(t)}`;
    }).join("");
    return `<section class="card" style="overflow-wrap:anywhere">${this._connectionStatus()}
      ${diagnostics}</section>${this._connectDeviations()}${this._houseFollow()}${this._connectNetwork()}${this._thermalRooms()}${joint}${connection}`;
  }

  _analysis() {
    const H=this.H, s=this._snap.settings, esc=H.esc, states=this._hass.states;
    const features=[
      ["adaptive_preheat","Lernendes Vorheizen","Nach drei gemessenen Heizintervallen bis zu 90 Minuten früher starten."],
      ["detect_airing","Lüften erkennen","Ohne Fensterkontakt gilt bei 1,5 °C Abfall in fünf Minuten die Fensteraktion für zehn Minuten."],
    ];
    const controls=features.map(item=>this._featureControl(item)).join("");
    const groups=new Map();
    for(const t of this._snap.thermostats.filter(t=>t.enabled)){
      const key=t.area_id||t.entity_id;
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(t);
    }
    const energy=this._energyNums(), price=this._ePrice();
    const load=ts=>ts.reduce((n,t)=>n+(t.insight?.load||0),0);
    const total=load([...groups.values()].flat());
    const issues={offline:"Nicht erreichbar",missing:"Temperatur fehlt",stalled:"Seit einer Stunde kaum Erwärmung",valve:"Heizung aktiv bei geschlossenem Ventil"};
    const cards=[...groups].map(([key,ts])=>{
      const area=ts[0].area_id;
      const humidity=this._roomSensors(area||"_none",ts,"humidity").map(id=>states[id]?.state)
        .concat(ts.map(t=>states[t.entity_id]?.attributes.current_humidity)).map(Number).find(x=>x>0&&x<=100);
      const cost=total && load(ts) && price && energy?.today>0 ? energy.today*price.value*load(ts)/total : null;
      const climate=humidity ? humidity+" % · "+(humidity<40?"Trocken":humidity>60?"Feucht":"Im Bereich 40–60 %") : "Keine Feuchtemessung";
      const mould=mouldInfo(H,this._snap.rooms?.[area]?.mould);
      return `<article class="card" style="min-width:0;overflow-wrap:anywhere">
        <h3 data-notr>${esc(area?this._areaName(area):this._name(key))}</h3>
        <div>${climate}</div>${mould?`<div data-notr style="color:${mould.color}">${esc(H.t("Schimmel"))}: ${esc(this._snap.rooms[area].mould.settled?mould.label:H.t("Misst noch"))}</div>`:""}
        ${ts.map(t=>{
          const i=t.insight||{}, p=i.points||[], vs=p.map(x=>x[1]);
          const time=x=>new Date(x[0]*60000).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});
          const heating=states[t.entity_id]?.attributes.hvac_action==="heating";
          const fmt=x=>x==null?"—":H.fmt(x,1)+"°";
          const eta=heating && i.eta>0 && !i.issue && !i.drop ? " · ca. "+i.eta+" min bis Soll" : "";
          return `<h4 data-notr>${esc(this._name(t.entity_id))}</h4>
            <strong style="font-size:22px">${fmt(i.temp)} → ${fmt(i.target)}</strong>${eta}
            ${p.length>1?`<div style="height:54px;margin:12px 0">${H.spark(p,"var(--primary-color)",280,54)}</div>
            <small>${time(p[0])} – ${time(p.at(-1))} · ${fmt(Math.min(...vs))} – ${fmt(Math.max(...vs))}</small>`:"<p>Verlauf wird aufgezeichnet …</p>"}
            <p>${issues[i.issue]||"Keine Auffälligkeit"}${i.valve!=null?" · Ventil "+i.valve+" %":""}
            ${i.drop?" · Schneller Temperaturabfall":""}
            </p>
            <div>${this._decision(t)}</div><div>Heizintervalle · ${i.samples||0} ${i.samples>=3?"✓":"/ 3"}</div>`;
        }).join("")}
        <p><b>Kostenanteil heute</b> ${cost==null?"—":"≈ "+H.fmt(cost,2)+" "+esc(s.energy_currency||"€")}</p></article>`;
    });
    return `<section class="card">${controls}</section>
      <p>Schätzung aus Tagesverbrauch und aktuellem Preis, verteilt nach Ventilöffnung oder Heizdauer seit Messbeginn. Raumzähler findest du unter Energie & Statistik.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr));gap:16px">${cards.join("")||"Keine aktiven Thermostate"}</div>`;
  }

  _thermalBalance() {
    const H=this.H, s=this._snap.settings;
    const value=id=>id?H.entityValue(this._hass,id)?.num:null;
    const rows=[{name:"Anlage",supply:s.flow_supply_entity,return:s.flow_return_entity},...this._circuitRows()];
    return rows.map(c=>{
      const a=value(c.supply), b=value(c.return);
      if(a==null||b==null)return "";
      return `<div style="margin:14px 0"><b data-notr>${H.esc(c.name)}</b>
        <div style="display:flex;align-items:center;gap:12px;margin:6px 0">
        ${H.fmt(a,1)}° <i style="flex:1;height:6px;border-radius:4px;background:linear-gradient(to right,${a>=b?"#ef7941,#55aafa":"#55aafa,#ef7941"})"></i>
        ${H.fmt(b,1)}° <b>Δ ${H.fmt(Math.abs(a-b),1)} K</b></div></div>`;
    }).join("");
  }

  _energyNums() {
    const s = this._snap.settings;
    const et = s.flow_energy_type || "power";
    const cons = s.flow_energy_entity ? { id: s.flow_energy_entity, kind: et } : s.flow_power_entity ? { id: s.flow_power_entity, kind: "power", fromPower: true } : null;
    if (!cons) return null;
    const heat = s.flow_heat_entity ? { id: s.flow_heat_entity, kind: "heat" } : null;
    const R = this._eRange("month");
    const data = this._loadStats([cons.id, heat?.id].filter(Boolean), "day", R.prevStart, new Date());
    if (!data) return null;
    const c = this._eSeries(data[cons.id], cons, R), h = heat ? this._eSeries(data[heat.id], heat, R) : null;
    if (!c || c === "unit") return null;
    const d = new Date().getDate();
    const today = c.buckets[d - 1] ?? 0;
    let yesterday = d > 1 ? c.buckets[d - 2] : null;
    if (d === 1 && c.prev) yesterday = null;
    const price = this._ePrice();
    const cop = h && h !== "unit" && c.total > 0.05 && h.total > 0 && cons.kind === "power" ? h.total / c.total : null;
    const days = c.buckets.slice(0, d).map((v, i) => [i, v || 0]);
    return { today, yesterday, month: c.total, cost: price ? c.total * price.value : null, cop, days: days.length > 1 ? days : null };
  }

  /** Ring gauges: valve opening per heating circuit (or per room thermostat). */
  _gauges() {
    const H = this.H;
    const hass = this._hass;
    const rows = this._circuitRows().slice(0, 8);
    if (!rows.length) return `<div class="msg">Keine Heizkreise.</div>`;
    return `<div class="gauges">${rows.map((c, i) => {
      let d = null;
      if (c.valve) d = H.demand({ entity_id: c.thermostat || c.valve, valve_entity: c.valve }, hass);
      else if (c.therm) d = H.demand(c.therm, hass);
      const lvl = d ? (d.level != null ? d.level : d.active ? 100 : 0) : null;
      const color = H.PALETTE[i % H.PALETTE.length];
      const cur = c.thermostat ? hass.states[c.thermostat]?.attributes?.current_temperature : null;
      const name = c.auto && c.area_id ? this._areaName(c.area_id) : c.name;
      const txt = d && d.level == null ? (d.active ? "an" : "aus") : `${H.fmt(lvl, 0)}<small>%</small>`;
      return `<a href="#" class="gauge ${d?.active ? "on" : ""}" data-gotab="circuits" title="${H.esc(name)}">
        <div class="gring">${H.ring(lvl, color, { size: 88, stroke: 7 })}<div class="gv" ${d?.level != null ? "data-notr" : ""}>${txt}</div></div>
        <div class="gn" data-notr>${H.esc(name)}</div><div class="gt" data-notr>${cur != null ? `${H.fmt(cur)} °C` : "&nbsp;"}</div></a>`;
    }).join("")}</div>`;
  }

  /** Room temperatures over 6 h / 24 h / 7 days. */
  _trendChart(all, hours, wg = {}) {
    let series, unit;
    if (wg.custom && (wg.entities || []).length) {
      series = wg.entities.filter((id) => this._hass.states[id]).map((id, i) => this._statSeries(id, i));
      const units = [...new Set(series.map((x) => x.unit))];
      unit = units.length === 1 ? units[0] : "";
    } else series = all.filter((r) => r.thermostats[0]).slice(0, 8).map((r, i) => ({ id: r.thermostats[0].entity_id, attr: "current_temperature", label: r.name, color: this.H.PALETTE[i % this.H.PALETTE.length] }));
    if (!series.length) return `<div class="msg">Keine Werte ausgewählt.</div>`;
    const w = this.clientWidth || 1400;
    const side = this._homeWidgets().some((x) => x.area === "side");
    const main = Math.min(1800, w - (w > 1100 ? ({ min: 68, off: 0 }[this._menu] ?? 248) : 0)) - 48 - (w > 1500 && side ? 316 : 0);
    const frac = w > 1250 ? (wg.size || 3) / 3 : w > 760 && (wg.size || 3) === 1 ? 0.5 : 1;
    const legend = main * frac > 640;
    const width = Math.max(280, Math.round(main * frac - 40 - (legend ? 150 : 0)));
    return this._histChart(series, { hours, height: 210, width, smooth: true, side: legend, unit });
  }

  _quick() {
    const ov = this._snap.override;
    const eco = ov?.preset === "eco";
    const tiles = [
      ["mdi:heat-pump-outline", "#fb923c", "Heizungsanlage", `data-gotab="flow"`],
      ["mdi:calendar-clock", "#facc15", "Zeitprogramme", `data-gotab="schedules"`],
      ["mdi:leaf", "#4ade80", eco ? "Eco aktiv" : "Eco-Modus", `data-eco="${eco ? "off" : "on"}"`, eco],
      ["mdi:cog-outline", "#a78bfa", "Einstellungen", `data-gotab="settings"`],
    ];
    return `<div class="quick">${tiles.map(([icon, c, l, attr, on]) => `<button class="qt ${on ? "on" : ""}" style="--qc:${c}" ${attr}><ha-icon icon="${icon}"></ha-icon><span>${l}</span></button>`).join("")}</div>`;
  }

  _fcStop() {
    if (this._fcUnsub) { this._fcUnsub.then((u) => u && u()).catch(() => {}); this._fcUnsub = null; }
    this._fc = null;
  }

  /** Daily forecast of the weather entity (subscribed like Home Assistant's own weather card). */
  _forecast(entity) {
    if (!entity || !entity.startsWith("weather.") || !this._hass?.connection) return null;
    if (this._fc?.entity !== entity) {
      this._fcStop();
      this._fc = { entity, list: null };
      this._fcUnsub = this._hass.connection.subscribeMessage((msg) => {
        if (!this._fc || this._fc.entity !== entity) return;
        this._fc.list = msg?.forecast || [];
        if (this._tab === "overview" && !this._inputFocused()) this._render();
      }, { type: "weather/subscribe_forecast", forecast_type: "daily", entity_id: entity }).catch(() => null);
    }
    return this._fc.list;
  }

  _weatherCard() {
    const H = this.H;
    const s = this._snap.settings;
    const out = H.outdoor(this._hass, s.outdoor_entity);
    if (!out) return `<a href="#" class="card pc wxc empty" data-gotab="settings"><ha-icon icon="mdi:weather-partly-cloudy"></ha-icon><span>Wetter-Entität wählen</span></a>`;
    const fc = (this._forecast(s.outdoor_entity) || []).slice(1, 4);
    const loc = H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE";
    const days = fc.map((f) => {
      const [icon] = H.WEATHER[f.condition] || ["mdi:weather-partly-cloudy"];
      const d = new Date(f.datetime).toLocaleDateString(loc, { weekday: "short" }).replace(".", "");
      return `<div class="fd"><div class="fdl" data-notr>${H.esc(d)}</div><ha-icon icon="${icon}" style="color:${this._wxColor(icon)}"></ha-icon><div class="fdt" data-notr>${H.fmt(f.temperature, 0)}°<small>/${H.fmt(f.templow, 0)}°</small></div></div>`;
    }).join("");
    return `<div class="card pc wxc">
      <div class="wxnow"><ha-icon icon="${H.esc(out.icon)}" style="color:${this._wxColor(out.icon)}"></ha-icon><div><div class="wxt" data-notr>${H.fmt(out.temp)} ${H.esc(out.unit)}</div><div class="wxl">${H.esc(out.label)}</div></div></div>
      ${days ? `<div class="fcast">${days}</div>` : ""}
    </div>`;
  }

  _saveCard() {
    const H = this.H;
    const en = this._energyNums();
    if (!en || en.today == null || !en.yesterday) return "";
    const d = Math.round(((en.today - en.yesterday) / en.yesterday) * 100);
    const good = d <= 0;
    return `<a href="#" class="card pc savec ${good ? "good" : "bad"}" data-gotab="energy">
      <span class="sico"><ha-icon icon="${good ? "mdi:leaf" : "mdi:trending-up"}"></ha-icon></span>
      <span class="grow"><b>${good ? "Energiesparend" : "Mehrverbrauch"}</b><span class="sub">${H.t(good ? "Heute {n} % weniger Verbrauch als gestern." : "Heute {n} % mehr Verbrauch als gestern.", { n: Math.abs(d) })}</span></span>
      <ha-icon icon="mdi:chevron-right"></ha-icon></a>`;
  }

  _statusCard() {
    const H = this.H;
    const st = this._sysStatus();
    const line = (ok, text, extra = "") => `<div class="sl ${ok ? "ok" : "warn"}"><ha-icon icon="${ok ? "mdi:check-circle" : "mdi:alert-circle"}"></ha-icon><span>${text}</span>${extra}</div>`;
    return `<div class="card pc statc">
      <div class="chead"><span class="ct">Systemstatus</span></div>
      ${line(!st.unavailable, st.unavailable ? H.t("{n} von {m} Thermostaten nicht erreichbar", { n: st.unavailable, m: st.total }) : H.t("Alle {m} Thermostate erreichbar", { m: st.total }))}
      ${line(!st.msgs, st.msgs ? `<a href="#" data-gotab="messages">${H.t("{n} Meldungen", { n: st.msgs })}</a>` : H.t("Keine Störungen"))}
      ${line(true, `<span>Letzte Aktualisierung</span>: <span data-notr>${H.esc(this._clock(this._snapAt))}</span>`, `<button class="icon plain" data-refresh title="Aktualisieren"><ha-icon icon="mdi:refresh"></ha-icon></button>`)}
    </div>`;
  }

  // -------------------------------------------------------------- Wasserfluss

  _flow() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const cool = snap.season === "cool";
    const hasTemps = s.flow_supply_entity || s.flow_return_entity;
    const hasValves = snap.thermostats.some((t) => t.valve_entity);
    const hint = hasTemps && hasValves ? "" : `<div class="hint"><ha-icon icon="mdi:information-outline"></ha-icon><span>${hasTemps ? "" : "Vor- und Rücklauftemperatur der Wärmepumpe lassen sich unter <a href=\"#\" data-gotab=\"settings/flow\">Einstellungen → Heizungsanlage</a> zuordnen. "}${hasValves ? "" : "Deine Thermostate melden keine Ventilstellung – ob Wasser fließt, wird aus Soll- und Ist-Temperatur geschätzt. Falls es einen Ventil-Sensor gibt, kannst du ihn je Thermostat zuordnen."}</span></div>`;
    return `
      <div class="card flowcard">
        <div class="row wrap gap">
          <div class="grow"><div class="h1">Heizungsanlage</div><div class="sub"><span>Von der Wärmequelle über Vor- und Rücklauf zu den einzelnen Räumen.</span> <span>${cool ? "Gefüllte Leitungen mit wanderndem Wasser = hier fließt gerade kaltes Wasser." : "Gefüllte Leitungen mit wanderndem Wasser = hier fließt gerade warmes Wasser."}</span></div></div>
          <div class="legend"><span><i style="background:${cool ? "#3b82f6" : "#ef4444"}"></i>Vorlauf</span><span><i style="background:${cool ? "#06b6d4" : "#3b82f6"}"></i>Rücklauf</span><span><i class="off"></i>kein Durchfluss</span></div>
        </div>
        ${H.flowStats(snap, this._hass)}
        ${this._thermalBalance()}
        ${H.flowSvg(snap, this._hass, { perRow: Math.max(2, Math.min(6, Math.floor(((this.clientWidth || 1200) - 300) / 175))) })}
      </div>
      ${this._plant()}
      ${hint}`;
  }

  // ------------------------------------------------------- Bereiche & Etagen

  _structure() {
    const H = this.H;
    const snap = this._snap;
    const zoneOf = (aid) => snap.zones.find((z) => z.areas.includes(aid));
    const thermCount = {};
    for (const t of snap.thermostats) if (t.area_id) thermCount[t.area_id] = (thermCount[t.area_id] || 0) + 1;
    const PRESETS = [["Untergeschoss", -1, "mdi:home-floor-negative-1"], ["Erdgeschoss", 0, "mdi:home-floor-0"], ["Obergeschoss", 1, "mdi:home-floor-1"], ["1. Obergeschoss", 1, "mdi:home-floor-1"], ["2. Obergeschoss", 2, "mdi:home-floor-2"], ["Dachgeschoss", 3, "mdi:home-roof"]];
    const missing = PRESETS.filter(([n]) => !snap.floors.some((f) => f.name.toLowerCase() === n.toLowerCase()));
    const zoneCards = snap.zones.map((z, i) => `
      <div class="zrow" style="--hc-zone:${H.zoneColor(snap, z)}">
        <div class="hc-zone-ico"><ha-icon icon="${H.esc(z.icon || "mdi:home-group")}"></ha-icon></div>
        <label class="field grow">Name<input type="text" value="${H.esc(z.name)}" data-zone-name="${H.esc(z.id)}"></label>
        <label class="field">Symbol<input type="text" value="${H.esc(z.icon || "")}" placeholder="mdi:sofa" data-zone-icon="${H.esc(z.id)}"></label>
        <span class="zcount">${z.areas.length} ${z.areas.length === 1 ? "Raum" : "Räume"}</span>
        <button class="icon plain" data-zone-move="${H.esc(z.id)}" data-offset="-1" ${i === 0 ? "disabled" : ""} title="Nach oben"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
        <button class="icon plain" data-zone-move="${H.esc(z.id)}" data-offset="1" ${i === snap.zones.length - 1 ? "disabled" : ""} title="Nach unten"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        <button class="btn" data-zone-save="${H.esc(z.id)}">Speichern</button>
        <button class="icon" data-zone-del="${H.esc(z.id)}" title="Bereich löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>`).join("");
    const floorRows = snap.floors.map((f) => `
      <div class="zrow">
        <div class="hc-zone-ico"><ha-icon icon="${H.esc(f.icon || "mdi:home-floor-" + (f.level ?? "g"))}"></ha-icon></div>
        <label class="field grow">Name<input type="text" value="${H.esc(f.name)}" data-floor-name="${H.esc(f.floor_id)}"></label>
        <label class="field">Ebene<input type="number" step="1" value="${f.level ?? ""}" data-floor-level="${H.esc(f.floor_id)}"></label>
        <label class="field">Symbol<input type="text" value="${H.esc(f.icon || "")}" placeholder="mdi:home-floor-0" data-floor-icon="${H.esc(f.floor_id)}"></label>
        <span class="zcount">${snap.areas.filter((a) => a.floor_id === f.floor_id).length} Räume</span>
        <button class="btn" data-floor-save="${H.esc(f.floor_id)}">Speichern</button>
      </div>`).join("");
    const rows = snap.areas.map((a) => {
      const z = zoneOf(a.area_id);
      return `<tr>
        <td><div class="row gap"><ha-icon icon="${H.esc(a.icon || H.roomIcon(a.name))}"></ha-icon><span>${H.esc(a.name)}</span></div></td>
        <td class="num">${thermCount[a.area_id] ? `<span class="badge">${thermCount[a.area_id]}</span>` : `<span class="dim">–</span>`}</td>
        <td><select data-area-floor="${H.esc(a.area_id)}"><option value="">– keine Etage –</option>${snap.floors.map((f) => `<option value="${H.esc(f.floor_id)}" ${a.floor_id === f.floor_id ? "selected" : ""}>${H.esc(f.name)}</option>`).join("")}</select></td>
        <td><select data-area-zone="${H.esc(a.area_id)}"><option value="">– kein Bereich –</option>${snap.zones.map((zz) => `<option value="${H.esc(zz.id)}" ${z?.id === zz.id ? "selected" : ""}>${H.esc(zz.name)}</option>`).join("")}</select></td>
      </tr>`;
    }).join("");
    return `
      <div class="card">
        <div class="h1">Räume zuordnen</div>
        <div class="sub">Jeder Raum kann zu genau einem Bereich und einer Etage gehören. Die Etagen sind die Etagen von Home Assistant – sie gelten also auch im übrigen Home Assistant (Einstellungen → Bereiche & Zonen).</div>
        <div class="tablewrap"><table class="assign">
          <thead><tr><th>Raum</th><th class="num">Thermostate</th><th>Etage</th><th>Bereich</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </div>
      <div class="grid2 even">
        <div class="card">
          <div class="h1">Bereiche</div>
          <div class="sub">Fassen Räume zusammen, z. B. Kinder-, Wohn- oder Schlafbereich. In der Übersicht kannst du je Bereich Automatik/Manuell und ein Profil setzen. Für Automationen gibt es je Bereich einen Schalter <span class="mono" data-notr>switch.heating_captain_…</span>.</div>
          <div class="zlist">${zoneCards || `<div class="sub">Noch keine Bereiche.</div>`}</div>
          <div class="zrow new">
            <div class="hc-zone-ico"><ha-icon icon="mdi:plus"></ha-icon></div>
            <label class="field grow">Neuer Bereich<input type="text" placeholder="z. B. Gästebereich" data-newzone-name></label>
            <label class="field">Symbol<input type="text" placeholder="mdi:account-group" data-newzone-icon></label>
            <button class="btn primary" data-newzone-save>Anlegen</button>
          </div>
        </div>
        <div class="card">
          <div class="h1">Etagen</div>
          <div class="sub">Ebene: 0 = Erdgeschoss, negative Zahlen für Keller/Untergeschoss. Die Übersicht lässt sich danach nach Etage filtern.</div>
          <div class="zlist">${floorRows || `<div class="sub">In Home Assistant sind noch keine Etagen angelegt.</div>`}</div>
          ${missing.length ? `<div class="h3" style="margin-top:14px">Schnell anlegen</div><div class="row wrap gap">${missing.map(([n, l, i]) => `<button class="hc-chip" data-floor-preset="${H.esc(n)}" data-level="${l}" data-icon="${i}"><ha-icon icon="${i}"></ha-icon>${H.esc(n)}</button>`).join("")}</div>` : ""}
          <div class="zrow new">
            <div class="hc-zone-ico"><ha-icon icon="mdi:plus"></ha-icon></div>
            <label class="field grow">Neue Etage<input type="text" placeholder="z. B. Spitzboden" data-newfloor-name></label>
            <label class="field">Ebene<input type="number" step="1" placeholder="4" data-newfloor-level></label>
            <button class="btn primary" data-newfloor-save>Anlegen</button>
          </div>
        </div>
      </div>`;
  }

  _rooms() {
    const H = this.H;
    const snap = this._snap;
    const counts = {};
    for (const t of snap.thermostats) counts[t.area_id || "_none"] = (counts[t.area_id || "_none"] || 0) + 1;
    const list = snap.areas.map((a) => ({ key: a.area_id, name: a.name, icon: a.icon || H.roomIcon(a.name) }));
    if (counts._none) list.push({ key: "_none", name: "Ohne Raum", icon: "mdi:help-circle-outline" });
    if (!this._room || !list.some((r) => r.key === this._room)) this._room = (list.find((r) => counts[r.key]) || list[0])?.key;
    const items = list.map((r) => {
      const room = snap.rooms[r.key] || {};
      const n = counts[r.key] || 0;
      const manual = room.mode === "manual" || snap.global_mode === "manual";
      return `<button class="roomitem ${this._room === r.key ? "on" : ""}" data-room-select="${H.esc(r.key)}">
        <ha-icon icon="${H.esc(r.icon)}"></ha-icon><span class="grow">${H.esc(r.name)}</span>
        ${n ? `<span class="badge ${manual ? "manual" : ""}">${manual ? "Manuell" : "Auto"}</span><span class="count">${n}</span>` : `<span class="count dim">–</span>`}
      </button>`;
    }).join("");
    const create = canManageRooms(this) ? `<button class="btn primary" data-ha-room="" data-notr>+ ${H.lang()==="de"?"Raum hinzufügen":"Add room"}</button>` : "";
    return `<div class="split"><div class="card roomlist">${create}${items}</div><div class="detail">${this._roomDetail()}</div></div>`;
  }

  _roomDetail() {
    const H = this.H;
    const snap = this._snap;
    const key = this._room;
    if (!key) return `<div class="card msg">Keine Räume in Home Assistant.</div>`;
    const room = snap.rooms[key] || { mode: "auto" };
    const therms = this._thermsIn(key);
    const off = !!room.off;
    const auto = room.mode === "auto" && !off;
    const globalManual = snap.global_mode === "manual";
    const head = `
      <div class="card">
        <div class="row wrap gap">
          <div class="grow"><div class="h1">${H.esc(this._areaName(key))}</div>
            <div class="sub">${therms.length ? `${therms.length} Thermostat${therms.length > 1 ? "e" : ""}` : "Kein Thermostat zugeordnet"}${globalManual ? " · <b>Global auf Manuell</b> – Raum-Automatik ruht" : ""}</div></div>
          ${therms.length ? `
          <div class="hc-seg">
            <button class="${auto ? "on" : ""}" data-room-mode3="auto" data-room="${H.esc(key)}"><ha-icon icon="mdi:calendar-clock"></ha-icon>Automatik</button>
            <button class="${!auto && !off ? "on manual" : ""}" data-room-mode3="manual" data-room="${H.esc(key)}"><ha-icon icon="mdi:hand-back-right"></ha-icon>Manuell</button>
            <button class="${off ? "on off" : ""}" data-room-mode3="off" data-room="${H.esc(key)}"><ha-icon icon="mdi:power"></ha-icon>Aus</button>
          </div>
          <label class="field">Profil für diesen Raum
            <select data-room-profile="${H.esc(key)}">
              <option value="">Global (${H.esc(this._profileName(snap.active_profile))})</option>
              ${snap.profiles.map((p) => `<option value="${H.esc(p.id)}" ${room.profile_override === p.id ? "selected" : ""}>${H.esc(p.name)}</option>`).join("")}
            </select></label>` : ""}
        </div>
      </div>`;
    if (!therms.length) {
      const unassigned = snap.thermostats.filter((t) => !t.area_id);
      return head + `<div class="card soft msg"><span>Diesem Raum ist kein Thermostat zugeordnet.</span>${unassigned.length ? ` <span>Unter „Ohne Raum“ warten ${unassigned.length} Thermostat(e) darauf, einem Raum zugeordnet zu werden.</span>` : ""}</div>`;
    }
    const cards = therms.map((t) => this._thermCard(t)).join("");
    const editor = this._ed && therms.some((t) => t.entity_id === this._ed.entity_id) ? this._editor() : "";
    return head + this._roomInfo(key, therms, room) + this._roomControls(key, therms, room) + `<div class="h2 sect">Thermostate & Zeitplan</div><div class="therms">${cards}</div>` + editor + this._roomDevices(key, therms);
  }

  _thermCard(t) {
    const H = this.H;
    const st = this._hass.states[t.entity_id];
    const a = st?.attributes || {};
    const editing = this._ed?.entity_id === t.entity_id;
    const areaOpts = [`<option value="">${t.ha_area_id ? `Wie in Home Assistant (${H.esc(this._areaName(t.ha_area_id))})` : "Wie in Home Assistant (kein Raum)"}</option>`]
      .concat(this._snap.areas.map((ar) => `<option value="${H.esc(ar.area_id)}" ${t.area_override === ar.area_id ? "selected" : ""}>${H.esc(ar.name)}</option>`))
      .join("");
    const week = t.schedules[t.profile] || {};
    return `
      <div class="card therm ${editing ? "editing" : ""} ${t.enabled ? "" : "disabled"}">
        <div class="row gap">
          <ha-icon icon="mdi:thermostat" style="color:${H.color(a.temperature)}"></ha-icon>
          <div class="grow"><div class="h2">${H.esc(this._name(t.entity_id))}</div><div class="sub mono">${H.esc(t.entity_id)}</div></div>
          <div class="big">${H.fmt(a.current_temperature)}°<small> ist</small></div>
        </div>
        <div class="kv">
          <span>Soll am Thermostat <b>${H.fmt(a.temperature)}°</b></span>
          <span>Plan jetzt <b>${H.fmt(t.target)}°</b>${t.offset ? ` <span class="offs">${t.offset > 0 ? "+" : ""}${H.fmt(t.offset)}° Offset → ${H.fmt(t.target + t.offset)}°</span>` : ""}</span>
          <span>Modus Thermostat <b>${H.esc(st?.state || "–")}</b></span>
          ${t.mode === "auto" && t.next ? `<span>${H.esc(H.nextText(t.next))}</span>` : ""}
        </div>
        ${H.stripSvg(week, H.dayKey())}
        <div class="row wrap gap small" data-notr>
          <span>Home Assistant · ${H.esc(t.ha_area_id?this._areaName(t.ha_area_id):(H.lang()==="de"?"Ohne Raum":"Unassigned"))}</span>
          ${canManageRooms(this)&&this._hass.entities?.[t.entity_id]?`<button class="btn" data-ha-room="${H.esc(t.entity_id)}">${H.lang()==="de"?"Raum zuordnen":"Assign room"}</button>`:""}
        </div>
        <div class="row wrap gap small">
          <label class="check"><input type="checkbox" data-enable="${H.esc(t.entity_id)}" ${t.enabled ? "checked" : ""}> Von Heating Captain steuern</label>
          <label class="field inline"><span data-notr>${H.lang()==="de"?"Nur Heating Captain":"Heating Captain only"}</span> <select data-assign="${H.esc(t.entity_id)}">${areaOpts}</select></label>
          <label class="field inline" title="Wird zur Plantemperatur addiert, bevor sie ans Thermostat geht. Beispiel: −1 °C, wenn das Thermostat zu warm misst.">Offset
            <select data-offset="${H.esc(t.entity_id)}">${Array.from({ length: 21 }, (_, i) => (i - 10) / 2).map((v) => `<option value="${v}" ${Number(t.offset || 0) === v ? "selected" : ""}>${v > 0 ? "+" : ""}${H.fmt(v)} °C</option>`).join("")}</select></label>
          <span class="grow"></span>
          <button class="btn ${editing ? "" : "primary"}" data-edit="${H.esc(t.entity_id)}"><ha-icon icon="mdi:chart-timeline-variant"></ha-icon>${editing ? "Editor schließen" : "Heizkurve bearbeiten"}</button>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------- helpers (1.5)

  _presets() {
    return { komfort: 22, normal: 20.5, eco: 18, nacht: 17.5, away: 16, frost: 7, ...(this._snap?.settings?.presets || {}) };
  }

  _chartWidth() {
    const w = this.clientWidth || 1200;
    const content = Math.min(1800, w - (w > 1100 ? ({ min: 68, off: 0 }[this._menu] ?? 248) : 0)) - 48;
    const split = this._tab === "rooms" && w > 860 ? 274 : 0;
    return Math.max(320, Math.round(content - split - 44));
  }

  /** HA area of any entity (entity registry, else its device). */
  _entityArea(id) {
    const e = this._hass?.entities?.[id];
    if (!e) return null;
    return e.area_id || this._hass.devices?.[e.device_id]?.area_id || null;
  }

  /** Entities that belong to the same devices as the given thermostats. */
  _deviceEntities(therms) {
    const ents = this._hass?.entities || {};
    const devs = new Set(therms.map((t) => ents[t.entity_id]?.device_id).filter(Boolean));
    return Object.values(ents).filter((e) => devs.has(e.device_id) && !therms.some((t) => t.entity_id === e.entity_id)).map((e) => e.entity_id);
  }

  /** Sensors of a room by device class (own area or on the thermostat device). */
  _roomSensors(key, therms, deviceClass) {
    const st = this._hass?.states || {};
    const own = new Set(this._deviceEntities(therms));
    return Object.keys(st).filter((id) => id.startsWith("sensor.") && st[id].attributes?.device_class === deviceClass && (own.has(id) || (key !== "_none" && this._entityArea(id) === key)));
  }

  _heatState(t) {
    const st = this._hass.states[t.entity_id];
    const a = st?.attributes || {};
    if (!st || ["unavailable", "unknown"].includes(st.state)) return { text: "Nicht erreichbar", icon: "mdi:lan-disconnect", color: "var(--error-color, #db4437)" };
    if (st.state === "off" || a.hvac_action === "off") return { text: "Aus", icon: "mdi:power", color: "var(--secondary-text-color)" };
    const d = this.H.demand(t, this._hass);
    if (d.cooling && d.active) return { text: "Kühlen", icon: "mdi:snowflake", color: "#3b82f6" };
    if (d.active) return { text: "Heizen", icon: "mdi:fire", color: "#ef4444" };
    return { text: "Warten", icon: "mdi:timer-sand", color: "#f59e0b" };
  }

  _kpi(icon, color, label, value, unit, tip) {
    const H = this.H;
    return `<div class="hc-kpi" style="--hc-kpi:${color}" ${tip ? `title="${H.esc(tip)}"` : ""}><ha-icon icon="${icon}"></ha-icon><div><div class="v">${value}${unit ? `<small> ${H.esc(unit)}</small>` : ""}</div><div class="l">${label}</div></div></div>`;
  }

  /** Load the last 24 h of history for some entities (cached for 5 min). */
  _loadHistory(ids, hours = 24) {
    const key = `${hours}|${ids.slice().sort().join(",")}`;
    if (!key) return null;
    const c = this._hist[key];
    if (c && (c.pending || Date.now() - c.at < 300000)) return c.data || null;
    this._hist[key] = { pending: true, at: Date.now(), data: c?.data };
    const end = new Date(), start = new Date(end.getTime() - hours * 3600 * 1000);
    this._hass.callWS({ type: "history/history_during_period", start_time: start.toISOString(), end_time: end.toISOString(), entity_ids: ids, minimal_response: false, no_attributes: false, significant_changes_only: false })
      .then((data) => { this._hist[key] = { at: Date.now(), data }; if (!this._inputFocused() && !this._formDirty) this._render(); })
      .catch(() => { this._hist[key] = { at: Date.now(), data: {} }; });
    return c?.data || null;
  }

  /** Line chart of 24 h history. series: [{id, attr, label, color, dash}] */
  _histChart(series, opts = {}) {
    const H = this.H;
    const hours = opts.hours || 24;
    const data = this._loadHistory([...new Set(series.map((s) => s.id))], hours);
    if (!data) return `<div class="histchart empty">Verlauf wird geladen …</div>`;
    const now = Date.now(), t0 = now - hours * 3600 * 1000;
    const lines = series.map((s) => {
      let attrs = {};
      const pts = [];
      for (const e of data[s.id] || []) {
        if (e.a) attrs = e.a;
        const v = Number(s.attr ? attrs[s.attr] : e.s);
        const t = (e.lu || e.lc || 0) * 1000;
        if (!Number.isNaN(v) && (s.attr ? attrs[s.attr] != null : !["unknown", "unavailable", ""].includes(e.s))) pts.push([Math.max(t, t0), v]);
      }
      const live = this._hass.states[s.id];
      const lv = Number(s.attr ? live?.attributes?.[s.attr] : live?.state);
      if (!Number.isNaN(lv) && live) pts.push([now, lv]);
      return { ...s, pts };
    }).filter((l) => l.pts.length);
    if (!lines.length) return `<div class="histchart empty">${hours === 24 ? "Für die letzten 24 Stunden gibt es keine aufgezeichneten Werte." : "Für diesen Zeitraum gibt es keine aufgezeichneten Werte."}</div>`;
    const all = lines.flatMap((l) => l.pts.map((p) => p[1]));
    let lo = Math.floor(Math.min(...all) - 0.5), hi = Math.ceil(Math.max(...all) + 0.5);
    if (hi - lo < 4) { const m = (hi + lo) / 2; lo = Math.floor(m - 2); hi = Math.ceil(m + 2); }
    const W = opts.width || this._chartWidth(), Hh = opts.height || 220, L = 40, R = 20, T = 12, B = 24;
    const x = (t) => L + ((t - t0) / (now - t0)) * (W - L - R);
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (Hh - T - B);
    const step = (hi - lo) > 16 ? 5 : (hi - lo) > 8 ? 2 : 1;
    let grid = "";
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}${H.esc(opts.unit ?? "°")}</text>`;
    const loc = H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE";
    const hstep = hours <= 6 ? 1 : hours <= 24 ? (W < 700 ? 6 : 4) : 24;
    const first = hours > 24 ? Math.ceil((t0 - new Date(t0).setHours(0, 0, 0, 0)) / 3600000) : 0;
    for (let h = hours > 24 ? 24 - first : 0; h <= hours; h += hstep) {
      const t = t0 + h * 3600 * 1000;
      const label = hours > 24 ? new Date(t).toLocaleDateString(loc, { weekday: "short" }) : new Date(t).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
      grid += `<line x1="${x(t)}" x2="${x(t)}" y1="${T}" y2="${Hh - B}" class="g v"/><text x="${x(t)}" y="${Hh - 6}" text-anchor="middle">${label}</text>`;
    }
    const paths = lines.map((l) => {
      if (opts.smooth && !l.stepped) {
        const xy = l.pts.map(([t, v]) => [x(t), y(v)]);
        return `<path d="${H.smoothPath(xy)}" fill="none" stroke="${l.color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" class="ln" style="--lc:${l.color}"/>`;
      }
      let d = "";
      l.pts.forEach(([t, v], i) => {
        if (i === 0) d += `M${x(t).toFixed(1)},${y(v).toFixed(1)}`;
        else d += l.stepped ? `H${x(t).toFixed(1)}V${y(v).toFixed(1)}` : `L${x(t).toFixed(1)},${y(v).toFixed(1)}`;
      });
      return `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="${l.dash ? 2 : 2.5}" ${l.dash ? `stroke-dasharray="6 5"` : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    }).join("");
    const legend = lines.map((l) => `<span><i style="background:${l.color}${l.dash ? ";opacity:.6" : ""}"></i>${H.esc(l.label)}</span>`).join("");
    return `<div class="histchart ${opts.side ? "lside" : ""}"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" style="height:${Hh}px">${grid}${paths}</svg><div class="legend" data-notr>${legend}</div></div>`;
  }

  // ------------------------------------------------- Raum-Detailseite (1.5)

  _roomInfo(key, therms, room) {
    const H = this.H;
    const hass = this._hass;
    const snap = this._snap;
    const attrs = therms.map((t) => hass.states[t.entity_id]?.attributes || {});
    const cur = H.avg(attrs.map((a) => a.current_temperature));
    const soll = H.avg(attrs.map((a) => a.temperature));
    let hum = H.avg(attrs.map((a) => a.current_humidity));
    const humSensors = this._roomSensors(key, therms, "humidity");
    if (hum == null && humSensors.length) hum = H.avg(humSensors.map((id) => Number(hass.states[id].state)));
    const co2Sensors = this._roomSensors(key, therms, "carbon_dioxide");
    const co2 = co2Sensors.length ? H.avg(co2Sensors.map((id) => Number(hass.states[id].state))) : null;
    const hs = therms.map((t) => this._heatState(t));
    const state = hs.find((s) => s.text === "Heizen" || s.text === "Kühlen") || hs.find((s) => s.text === "Warten") || hs[0];
    const valves = therms.map((t) => H.demand(t, hass)).filter((d) => d.level != null);
    const valve = valves.length ? H.avg(valves.map((d) => d.level)) : null;
    const win = therms.find((t) => t.window_state === "open") ? "offen" : therms.some((t) => t.windows.length) ? "zu" : null;
    const t0 = therms[0];
    const mould = mouldInfo(H, room?.mould);
    const kpis = [
      this._kpi("mdi:thermometer", H.color(cur), "Ist", H.fmt(cur), "°C"),
      this._kpi("mdi:target", "#8b5cf6", "Soll", H.fmt(soll), "°C"),
      hum != null ? this._kpi("mdi:water-percent", "#0ea5e9", "Luftfeuchte", H.fmt(hum, 0), "%") : "",
      mould && room.mould.settled ? this._kpi("mdi:shield-home-outline", mould.color, "Schimmel", `<span data-notr>${H.esc(mould.label)}</span>`, "") : "",
      co2 != null ? this._kpi("mdi:molecule-co2", co2 > 1400 ? "#ef4444" : co2 > 1000 ? "#f59e0b" : "#22c55e", "CO₂", H.fmt(co2, 0), "ppm") : "",
      this._kpi(state.icon, state.color, "Heizstatus", `<span>${H.esc(state.text)}</span>`, ""),
      valve != null ? this._kpi("mdi:valve", "#14b8a6", "Ventil", H.fmt(valve, 0), "%") : "",
      win ? this._kpi(win === "offen" ? "mdi:window-open-variant" : "mdi:window-closed-variant", win === "offen" ? "#f59e0b" : "#22c55e", "Fenster", `<span>${win === "offen" ? "Offen" : "Geschlossen"}</span>`, "") : "",
      t0 && t0.target != null ? this._kpi("mdi:calendar-clock", "#6366f1", "Zeitprogramm", `${H.fmt(t0.target)}°`, "", "") : "",
    ].join("");
    const next = t0?.next ? `<span class="sub">${H.esc(H.nextText(t0.next))}</span>` : "";
    const series = [];
    const palette = ["#ef4444", "#f97316", "#14b8a6", "#0ea5e9"];
    therms.slice(0, 4).forEach((t, i) => {
      series.push({ id: t.entity_id, attr: "current_temperature", label: `${this._name(t.entity_id)} · Ist`, color: palette[i] });
      if (i === 0) series.push({ id: t.entity_id, attr: "temperature", label: `${this._name(t.entity_id)} · Soll`, color: "#8b5cf6", dash: true, stepped: true });
    });
    return `<div class="card">
        <div class="row wrap gap"><div class="h2 grow">Raumzustand</div>${next}</div>
        <div class="hc-kpis roomkpis">${kpis}</div>
        <div class="h3" style="margin-top:14px">Verlauf der letzten 24 Stunden</div>
        ${this._histChart(series)}
      </div>`;
  }

  _roomControls(key, therms, room) {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const boost = room.boost;
    const tempOpts = (sel, withNone) => (withNone ? [`<option value="">– wie global (${H.fmt(withNone === "min" ? s.min_temp : s.max_temp)} °C) –</option>`] : [])
      .concat(Array.from({ length: 51 }, (_, i) => 5 + i * 0.5).map((v) => `<option value="${v}" ${sel != null && Number(sel) === v ? "selected" : ""}>${H.fmt(v)} °C</option>`)).join("");
    const until = boost ? new Date(boost.until).toLocaleTimeString(H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE", { hour: "2-digit", minute: "2-digit" }) : "";
    const boostTemp = this._boostTemp ?? s.boost_temp ?? 24;
    // Kindersicherung: child-lock entities on the thermostat devices.
    const locks = this._deviceEntities(therms).filter((id) => /^(switch|lock|select)\./.test(id) && /child|kinder|lock|sperre/i.test(id + " " + (this._hass.states[id]?.attributes?.friendly_name || "")));
    const lockRows = locks.map((id) => {
      const st = this._hass.states[id];
      const on = st && ["on", "locked"].includes(st.state);
      return `<label class="check"><input type="checkbox" data-child-lock="${H.esc(id)}" ${on ? "checked" : ""} ${st ? "" : "disabled"}> <span data-notr>${H.esc(st?.attributes?.friendly_name || id)}</span></label>`;
    }).join("");
    return `<div class="grid2 even">
      <div class="card">
        <div class="h2">Boost</div>
        <div class="sub">Heizt den Raum für eine begrenzte Zeit auf eine feste Temperatur. Danach geht es automatisch mit dem Zeitprogramm weiter.</div>
        ${boost ? `<div class="boostactive"><ha-icon icon="mdi:rocket-launch"></ha-icon><span class="grow"><b>${H.fmt(boost.temp)} °C</b> <span>bis</span> <b data-notr>${H.esc(until)}</b></span><button class="btn" data-boost="0" data-room="${H.esc(key)}">Boost beenden</button></div>` : ""}
        <div class="row wrap gap" style="margin-top:10px">
          <label class="field inline">Temperatur <select data-boost-temp>${tempOpts(boostTemp)}</select></label>
          ${[30, 60, 120, 240].map((m) => `<button class="btn ${m === 60 ? "primary" : ""}" data-boost="${m}" data-room="${H.esc(key)}"><ha-icon icon="mdi:rocket-launch-outline"></ha-icon>${m < 60 ? `${m} min` : `${m / 60} h`}</button>`).join("")}
        </div>
      </div>
      <div class="card">
        <div class="h2">Grenzen & Schutz</div>
        <div class="sub">Mindest- und Höchsttemperatur gelten für alles, was Heating Captain an die Thermostate dieses Raums schickt.</div>
        <div class="row wrap gap" style="margin-top:10px">
          <label class="field">Mindesttemperatur <select data-room-limit="min_temp" data-room="${H.esc(key)}">${tempOpts(room.min_temp, "min")}</select></label>
          <label class="field">Höchsttemperatur <select data-room-limit="max_temp" data-room="${H.esc(key)}">${tempOpts(room.max_temp, "max")}</select></label>
        </div>
        <div class="h3" style="margin-top:12px">Kindersicherung</div>
        ${lockRows ? `<div class="row wrap gap">${lockRows}</div>` : `<div class="sub">Die Thermostate in diesem Raum bieten in Home Assistant keine Kindersicherung an.</div>`}
        <div class="sub" style="margin-top:10px"><span>Temperaturkorrektur (Offset) und Fenster-Automatik stellst du je Thermostat unten bzw. unter</span> <a href="#" data-gotab="settings/windows">Einstellungen → Fenster & Türen</a> <span>ein.</span></div>
      </div>
    </div>`;
  }

  _roomDevices(key, therms) {
    const H = this.H;
    const hass = this._hass;
    const ids = new Set();
    const rows = [];
    const add = (id, role) => {
      if (!id || ids.has(id)) return;
      ids.add(id);
      const st = hass.states[id];
      const a = st?.attributes || {};
      let val = st ? st.state : "–";
      if (id.startsWith("climate.")) val = `${H.fmt(a.current_temperature)} °C`;
      else if (st && a.unit_of_measurement) val = `${H.fmt(Number(st.state), Math.abs(Number(st.state)) >= 100 ? 0 : 1)} ${a.unit_of_measurement}`;
      const bad = !st || ["unavailable", "unknown"].includes(st.state);
      rows.push(`<tr><td><span>${H.esc(role)}</span></td><td data-notr>${H.esc(a.friendly_name || id)}<div class="sub mono">${H.esc(id)}</div></td><td class="num ${bad ? "err" : ""}" data-notr>${bad ? "⚠ " : ""}${H.esc(String(val))}</td></tr>`);
    };
    for (const t of therms) {
      add(t.entity_id, "Thermostat");
      t.windows.forEach((w) => add(w, "Fensterkontakt"));
      add(t.valve_entity, "Stellantrieb / Ventil");
    }
    this._roomSensors(key, therms, "temperature").forEach((id) => add(id, "Temperatursensor"));
    this._roomSensors(key, therms, "humidity").forEach((id) => add(id, "Feuchtesensor"));
    this._roomSensors(key, therms, "carbon_dioxide").forEach((id) => add(id, "CO₂-Sensor"));
    this._roomSensors(key, therms, "battery").forEach((id) => add(id, "Batterie"));
    return `<div class="card"><div class="h2">Geräte</div><div class="tablewrap"><table class="assign devices"><thead><tr><th>Rolle</th><th>Gerät</th><th class="num">Wert</th></tr></thead><tbody>${rows.join("")}</tbody></table></div></div>`;
  }

  // ------------------------------------------------- Heizungsanlage (1.6)

  _svc(id) {
    const dom = id.split(".")[0];
    return { number: "num", input_number: "num", water_heater: "wh", climate: "wh", select: "sel", input_select: "sel", switch: "sw", input_boolean: "sw" }[dom] || null;
  }

  _plantValue(c) {
    const H = this.H;
    const hass = this._hass;
    const st = hass.states[c.entity];
    if (!st || ["unavailable", "unknown"].includes(st.state)) return { html: `<span class="err">offline</span>`, bad: true };
    if (c.kind === "state" && !/^(sensor|number|input_number)\./.test(c.entity) && !(c.id === "mode")) {
      const on = H.isOn(hass, c.entity);
      if (c.alarm) return { html: on ? `<span class="alarm">${c.id === "fault" ? "Störung" : "Ausgelöst"}</span>` : `<span class="okv">OK</span>`, alarm: on };
      return { html: on ? `<span class="okv">läuft</span>` : `<span class="dim">aus</span>` };
    }
    if (c.id === "mode") {
      const a = st.attributes || {};
      return { html: `<span data-notr>${H.esc(/^(climate|water_heater)\./.test(c.entity) ? (a.operation_mode || st.state) : st.state)}</span>` };
    }
    const v = H.entityValue(hass, c.entity, c.id === "dhw" ? "current" : "target");
    if (c.id === "pressure" && v?.num != null && (v.num < 1 || v.num > 2.8)) return { html: `<b class="alarm" data-notr>${H.esc(v.text)} ${H.esc(v.unit)}</b>`, alarm: true };
    return { html: `<b data-notr>${H.esc(v?.text ?? "–")}</b>${v?.unit ? ` <small data-notr>${H.esc(v.unit)}</small>` : ""}` };
  }

  _plantEditor(c) {
    const H = this.H;
    const st = this._hass.states[c.entity];
    const a = st?.attributes || {};
    const kind = this._svc(c.entity);
    let input = "";
    if (kind === "sel") input = `<select data-plant-input>${(a.options || []).map((o) => `<option ${o === st.state ? "selected" : ""} data-notr>${H.esc(o)}</option>`).join("")}</select>`;
    else if (kind === "num" || kind === "wh") {
      const cur = kind === "wh" ? a.temperature : Number(st.state);
      const lo = Math.max(c.range?.[0] ?? -Infinity, Number(a.min ?? a.min_temp ?? -Infinity));
      const hi = Math.min(c.range?.[1] ?? Infinity, Number(a.max ?? a.max_temp ?? Infinity));
      input = `<input type="number" step="${H.esc(a.step ?? a.target_temp_step ?? 0.5)}" ${Number.isFinite(lo) ? `min="${lo}"` : ""} ${Number.isFinite(hi) ? `max="${hi}"` : ""} value="${H.esc(cur ?? "")}" data-plant-input>${Number.isFinite(lo) && Number.isFinite(hi) ? `<span class="sub" data-notr>${H.fmt(lo, 1)} … ${H.fmt(hi, 1)}</span>` : ""}`;
    } else if (kind === "sw") input = `<span class="sub">${H.isOn(this._hass, c.entity) ? "Wird ausgeschaltet." : "Wird eingeschaltet."}</span>`;
    return `<div class="plantedit">
      ${c.critical ? `<div class="warnbox"><ha-icon icon="mdi:alert-outline"></ha-icon><span>Kritischer Parameter: Die Änderung wirkt direkt auf die Heizungsanlage. Werte außerhalb des zulässigen Bereichs werden abgelehnt.</span></div>` : ""}
      <div class="row wrap gap">${input}<span class="grow"></span><button class="btn" data-plant-cancel>Abbrechen</button><button class="btn primary" data-plant-apply="${H.esc(c.id)}">Bestätigen</button></div>
    </div>`;
  }

  _plant() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const hass = this._hass;
    const comps = H.components(snap);
    const sup = H.entityValue(hass, s.flow_supply_entity), ret = H.entityValue(hass, s.flow_return_entity);
    const assigned = [...comps.map((c) => c.entity), s.flow_supply_entity, s.flow_return_entity, s.flow_source_entity].filter(Boolean);
    const sensorErr = assigned.filter((id) => !hass.states[id] || ["unavailable", "unknown"].includes(hass.states[id].state));
    const cards = H.GROUPS.map(([g, title, icon]) => {
      const list = comps.filter((c) => c.group === g);
      const rows = list.map((c) => {
        const v = this._plantValue(c);
        const writable = this._svc(c.entity) && !v.bad;
        const editing = this._plantEdit === c.id;
        return `<div class="prow ${v.alarm ? "alarmrow" : ""}">
          <ha-icon icon="${c.icon}"></ha-icon><span class="grow">${H.esc(c.name)}</span><span class="pv">${v.html}</span>
          ${writable ? `<button class="icon plain" data-plant-edit="${H.esc(c.id)}" title="Ändern"><ha-icon icon="${c.critical ? "mdi:lock-open-variant-outline" : "mdi:pencil-outline"}"></ha-icon></button>` : `<span class="icon-sp"></span>`}
        </div>${editing ? this._plantEditor(c) : ""}`;
      });
      if (g === "gen") {
        const o = H.outdoor(hass, s.flow_outdoor_entity || s.outdoor_entity);
        const slope = comps.find((c) => c.id === "curve_slope"), level = comps.find((c) => c.id === "curve_level");
        const sv = slope ? H.entityValue(hass, slope.entity) : null, lv = level ? H.entityValue(hass, level.entity) : null;
        if (sv?.num != null && o?.temp != null) rows.push(`<div class="prow calc"><ha-icon icon="mdi:calculator-variant-outline"></ha-icon><span class="grow"><span>Soll-Vorlauf aus Heizkurve</span> <span class="srctag c">berechnet</span></span><span class="pv"><b>${H.fmt(H.curveSupply(sv.num, lv?.num || 0, o.temp))}</b> <small>°C</small></span><span class="icon-sp"></span></div>`);
      }
      if (g === "hyd" && (sup || ret)) {
        if (sup) rows.unshift(`<div class="prow"><ha-icon icon="mdi:arrow-up-bold-circle-outline"></ha-icon><span class="grow">Vorlauf</span><span class="pv"><b data-notr>${H.esc(sup.text)}</b> <small>°C</small></span><span class="icon-sp"></span></div>`);
        if (ret) rows.splice(sup ? 1 : 0, 0, `<div class="prow"><ha-icon icon="mdi:arrow-down-bold-circle-outline"></ha-icon><span class="grow">Rücklauf</span><span class="pv"><b data-notr>${H.esc(ret.text)}</b> <small>°C</small></span><span class="icon-sp"></span></div>`);
        if (sup?.num != null && ret?.num != null) rows.splice(2, 0, `<div class="prow calc"><ha-icon icon="mdi:delta"></ha-icon><span class="grow"><span>Temperaturspreizung</span> <span class="srctag c">berechnet</span></span><span class="pv"><b>${H.fmt(Math.abs(sup.num - ret.num))}</b> <small>K</small></span><span class="icon-sp"></span></div>`);
      }
      if (g === "safe") rows.push(`<div class="prow ${sensorErr.length ? "alarmrow" : ""}"><ha-icon icon="mdi:access-point-network-off"></ha-icon><span class="grow">Sensorfehler</span><span class="pv">${sensorErr.length ? `<span class="alarm">${sensorErr.length}</span>` : `<span class="okv">keine</span>`}</span><span class="icon-sp"></span></div>`);
      return `<div class="card plantcard">
        <div class="h2"><ha-icon icon="${icon}"></ha-icon><span>${title}</span></div>
        ${rows.length ? `<div class="prows">${rows.join("")}</div>` : `<div class="sub">Keine Werte zugeordnet. <a href="#" data-gotab="settings/flow">Zuordnen</a></div>`}
      </div>`;
    }).join("");
    return `<div class="plantgrid">${cards}</div>
      <div class="hint"><ha-icon icon="mdi:shield-lock-outline"></ha-icon><span>Heating Captain zeigt nur, was deine Anlage liefert, und ändert Werte nur nach Bestätigung. Die Sicherheitsfunktionen der Heizungssteuerung bleiben unberührt.</span></div>`;
  }

  async _plantApply(id) {
    const H = this.H;
    const c = H.components(this._snap).find((x) => x.id === id);
    if (!c) return;
    const st = this._hass.states[c.entity];
    const a = st?.attributes || {};
    const dom = c.entity.split(".")[0];
    const kind = this._svc(c.entity);
    const inp = this.shadowRoot.querySelector("[data-plant-input]");
    try {
      if (kind === "sel") await this._hass.callService(dom, "select_option", { entity_id: c.entity, option: inp.value });
      else if (kind === "sw") await this._hass.callService(dom, H.isOn(this._hass, c.entity) ? "turn_off" : "turn_on", { entity_id: c.entity });
      else {
        const v = Number(inp.value);
        const lo = Math.max(c.range?.[0] ?? -Infinity, Number(a.min ?? a.min_temp ?? -Infinity));
        const hi = Math.min(c.range?.[1] ?? Infinity, Number(a.max ?? a.max_temp ?? Infinity));
        if (inp.value === "" || Number.isNaN(v) || v < lo || v > hi) { this._toast(H.t("Nicht plausibel: erlaubt sind {lo} bis {hi}.", { lo: H.fmt(lo, 1), hi: H.fmt(hi, 1) })); return; }
        if (kind === "wh") await this._hass.callService(dom, "set_temperature", { entity_id: c.entity, temperature: v });
        else await this._hass.callService(dom, "set_value", { entity_id: c.entity, value: v });
      }
      this._plantEdit = null;
      this._toast(H.t("Übernommen"));
      this._render();
    } catch (err) { this._toast(H.t("Fehler: {msg}", { msg: err?.message || err })); }
  }

  // ---------------------------------------------------- Heizkreise (1.6)

  _circuitRows() {
    const snap = this._snap;
    const list = snap.settings.circuits || [];
    if (list.length) return list.map((c) => ({ ...c, therm: snap.thermostats.find((t) => t.entity_id === c.thermostat) || null }));
    return snap.thermostats.filter((t) => t.enabled).map((t) => ({ id: t.entity_id, name: this._name(t.entity_id), area_id: t.area_id, type: "radiator", thermostat: t.entity_id, valve: t.valve_entity, therm: t, auto: true }));
  }

  _circuits() {
    const H = this.H;
    const snap = this._snap;
    const hass = this._hass;
    const rows = this._circuitRows();
    const num = (id) => { const v = id ? H.entityValue(hass, id) : null; return v?.num ?? null; };
    let active = 0;
    const body = rows.map((c) => {
      const a = c.therm ? hass.states[c.thermostat]?.attributes || {} : {};
      const flow = num(c.flow), vl = num(c.supply), rl = num(c.return), rad = num(c.radiator_temp);
      let valve = null, valveTxt = "–";
      if (c.valve) {
        const d = H.demand({ entity_id: c.thermostat || c.valve, valve_entity: c.valve }, hass);
        valve = d; valveTxt = d.level != null ? `${H.fmt(d.level, 0)} %` : d.active ? "offen" : "zu";
      } else if (c.therm) { const d = H.demand(c.therm, hass); valve = d; valveTxt = d.level != null ? `${H.fmt(d.level, 0)} %` : "–"; }
      const flowing = flow != null ? flow > 0.05 : !!valve?.active;
      if (flowing) active++;
      const hs = flow != null ? (flowing ? { text: "Durchfluss", icon: "mdi:waves-arrow-right", color: "#ef4444" } : { text: "Kein Durchfluss", icon: "mdi:pause-circle-outline", color: "var(--secondary-text-color)" }) : c.therm ? this._heatState(c.therm) : flowing ? { text: "Durchfluss", icon: "mdi:waves-arrow-right", color: "#ef4444" } : { text: "Zu", icon: "mdi:valve-closed", color: "var(--secondary-text-color)" };
      const open = this._circOpen === c.id;
      const series = [c.supply && { id: c.supply, label: "Vorlauf", color: "#ef4444" }, c.return && { id: c.return, label: "Rücklauf", color: "#3b82f6" }, c.radiator_temp && { id: c.radiator_temp, label: "Heizkörper", color: "#f97316" }, c.thermostat && { id: c.thermostat, attr: "current_temperature", label: "Raum", color: "#14b8a6" }].filter(Boolean);
      return `<tr class="${flowing ? "flowing" : ""} circrow" data-circ-open="${H.esc(c.id)}">
        <td><div class="row gap"><span class="flowdot ${flowing ? "on" : ""}"></span><ha-icon class="inl" icon="${c.type === "floor" ? "mdi:heating-coil" : "mdi:radiator"}" title="${c.type === "floor" ? "Fußbodenheizung" : "Heizkörper"}"></ha-icon><b data-notr>${H.esc(c.name)}</b></div></td>
        <td data-notr>${H.esc(c.area_id ? this._areaName(c.area_id) : "–")}</td>
        <td class="num">${flow != null ? `<span data-notr>${H.fmt(flow, 1)}</span> <small>l/min</small>` : "–"}</td>
        <td class="num">${vl != null ? `${H.fmt(vl)} °C` : "–"}</td>
        <td class="num">${rl != null ? `${H.fmt(rl)} °C` : rad != null ? `<span title="Heizkörper">${H.fmt(rad)} °C</span>` : "–"}</td>
        <td class="num"><span>${H.esc(valveTxt)}</span>${valve?.source === "estimate" ? ` <span class="dim" title="geschätzt aus Soll und Ist">≈</span>` : ""}</td>
        <td class="num">${a.temperature != null ? `${H.fmt(a.temperature)} °C` : "–"}</td>
        <td class="num">${a.current_temperature != null ? `${H.fmt(a.current_temperature)} °C` : "–"}</td>
        <td><span class="hsbadge" style="--c:${hs.color}"><ha-icon icon="${hs.icon}"></ha-icon><span>${H.esc(hs.text)}</span></span></td>
        <td><ha-icon class="chev" icon="${open ? "mdi:chevron-up" : "mdi:chevron-down"}"></ha-icon></td>
      </tr>${open ? `<tr class="circchart"><td colspan="10">${series.length ? this._histChart(series, { height: 180 }) : `<div class="sub">Für diesen Heizkreis sind keine Temperaturen zugeordnet.</div>`}</td></tr>` : ""}`;
    }).join("");
    const auto = rows.some((r) => r.auto);
    return `
      <div class="card">
        <div class="row wrap gap"><div class="grow"><div class="h1">Heizkreise</div>
        <div class="sub">${auto ? "Noch keine eigenen Heizkreise angelegt – jeder Raumthermostat wird als Heizkreis gezeigt. Unten kannst du Heizkreise mit Durchfluss, Vor- und Rücklauf anlegen." : "Ein Klick auf einen Heizkreis zeigt den Temperaturverlauf der letzten 24 Stunden."}</div></div>
        <div class="hc-kpis" style="flex:0 1 auto;order:0">${this._kpi("mdi:pipe-valve", "#ef4444", "Aktiv", `${active} / ${rows.length}`, "")}</div></div>
        <div class="tablewrap"><table class="assign circuits"><thead><tr><th>Heizkreis</th><th>Raum</th><th class="num">Durchfluss</th><th class="num">Vorlauf</th><th class="num">Rücklauf</th><th class="num">Ventil</th><th class="num">Soll</th><th class="num">Ist</th><th>Status</th><th></th></tr></thead><tbody>${body}</tbody></table></div>
      </div>
      ${this._circuitEditor()}`;
  }

  _circuitEditor() {
    const H = this.H;
    const snap = this._snap;
    if (!this._circDraft || !this._circDirty) this._circDraft = structuredClone(snap.settings.circuits || []);
    const draft = this._circDraft;
    const sensor = (st) => /^(sensor|number|input_number)\./.test(st.entity_id);
    const isTemp = (st) => st.attributes?.device_class === "temperature";
    const isFlow = (st) => /flow|durchfluss|volume|l\/min/i.test(st.entity_id + " " + (st.attributes?.unit_of_measurement || "") + " " + (st.attributes?.friendly_name || "")) || st.attributes?.device_class === "volume_flow_rate";
    const valveOk = (st) => /^(sensor|number|binary_sensor|valve|input_number|switch)\./.test(st.entity_id);
    const valveHint = (st) => /valve|ventil|level|position|stellung|stellantrieb/i.test(st.entity_id + " " + (st.attributes?.friendly_name || ""));
    const sel = (i, key, filter, prefer, label) => `<label class="field">${label}<select data-circ="${i}" data-key="${key}"><option value="">– keine –</option>${this._entityOptions(filter, draft[i][key] || "", prefer ? { prefer, preferLabel: "Passend" } : {})}</select></label>`;
    const rows = draft.map((c, i) => `
      <div class="circedit">
        <div class="row wrap gap">
          <label class="field grow">Name<input type="text" value="${H.esc(c.name || "")}" data-circ="${i}" data-key="name" placeholder="z. B. Wohnzimmer 1"></label>
          <label class="field">Art<select data-circ="${i}" data-key="type"><option value="floor" ${c.type === "floor" ? "selected" : ""}>Fußbodenheizung</option><option value="radiator" ${c.type === "radiator" ? "selected" : ""}>Heizkörper</option></select></label>
          <label class="field">Raum<select data-circ="${i}" data-key="area_id"><option value="">– kein Raum –</option>${snap.areas.map((a) => `<option value="${H.esc(a.area_id)}" ${c.area_id === a.area_id ? "selected" : ""}>${H.esc(a.name)}</option>`).join("")}</select></label>
          <label class="field">Raumthermostat<select data-circ="${i}" data-key="thermostat"><option value="">– keiner –</option>${snap.thermostats.map((t) => `<option value="${H.esc(t.entity_id)}" ${c.thermostat === t.entity_id ? "selected" : ""}>${H.esc(this._thermLabel(t))}</option>`).join("")}</select></label>
          <button class="icon" data-circ-del="${i}" title="Heizkreis löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        </div>
        <div class="row wrap gap">
          ${sel(i, "flow", sensor, isFlow, "Durchfluss (l/min)")}
          ${sel(i, "supply", sensor, isTemp, "Vorlauf")}
          ${sel(i, "return", sensor, isTemp, "Rücklauf")}
          ${sel(i, "valve", valveOk, valveHint, "Ventil / Stellantrieb")}
          ${sel(i, "power", sensor, st=>st.attributes?.device_class==="power", H.lang()==="en"?"Thermal power":"Heizleistung")}
          ${sel(i, "energy", sensor, st=>st.attributes?.device_class==="energy", H.lang()==="en"?"Energy consumption":"Energieverbrauch")}
          ${c.type === "radiator" ? sel(i, "radiator_temp", sensor, isTemp, "Heizkörpertemperatur") : ""}
        </div>
      </div>`).join("");
    return `<div class="card">
      <div class="h2"><ha-icon icon="mdi:pipe-disconnected"></ha-icon>Heizkreise verwalten</div>
      <div class="sub">Lege für jeden Heizkreis (z. B. jede Schleife der Fußbodenheizung) fest, welche Sensoren dazugehören. Alles ist optional.</div>
      <div class="circlist">${rows || ""}</div>
      <div class="row wrap gap section">
        <button class="btn" data-circ-add><ha-icon icon="mdi:plus"></ha-icon>Heizkreis hinzufügen</button>
        ${draft.length ? "" : `<button class="btn" data-circ-fromtherm><ha-icon icon="mdi:auto-fix"></ha-icon>Aus Thermostaten anlegen</button>`}
        <span class="grow"></span>
        <button class="btn" data-circ-reset ${this._circDirty ? "" : "disabled"}>Verwerfen</button>
        <button class="btn primary" data-circ-save ${this._circDirty ? "" : "disabled"}>Speichern</button>
      </div>
    </div>`;
  }

  _bindCircuits(root) {
    const D = this.H.DOMAIN;
    if (this._tab !== "circuits") return;
    const dirty = () => { this._circDirty = true; this._formDirty = true; };
    root.querySelectorAll("[data-circ-open]").forEach((r) => (r.onclick = () => { this._circOpen = this._circOpen === r.dataset.circOpen ? null : r.dataset.circOpen; this._render(); }));
    root.querySelectorAll("[data-circ]").forEach((el) => {
      const ev = el.tagName === "INPUT" ? "oninput" : "onchange";
      el[ev] = () => {
        const c = this._circDraft[Number(el.dataset.circ)];
        c[el.dataset.key] = el.value;
        dirty();
        if (el.dataset.key === "thermostat" && el.value && !c.area_id) { const t = this._snap.thermostats.find((x) => x.entity_id === el.value); if (t?.area_id) c.area_id = t.area_id; }
        if (el.tagName !== "INPUT") { this._render(); }
        else { root.querySelector("[data-circ-save]")?.removeAttribute("disabled"); root.querySelector("[data-circ-reset]")?.removeAttribute("disabled"); }
      };
    });
    root.querySelectorAll("[data-circ-del]").forEach((b) => (b.onclick = () => { this._circDraft.splice(Number(b.dataset.circDel), 1); dirty(); this._render(); }));
    root.querySelector("[data-circ-add]")?.addEventListener("click", () => { this._circDraft.push({ name: "", type: "floor", area_id: "", thermostat: "" }); dirty(); this._render(); });
    root.querySelector("[data-circ-fromtherm]")?.addEventListener("click", () => {
      this._circDraft = this._snap.thermostats.filter((t) => t.enabled).map((t) => ({ name: this._name(t.entity_id), type: "radiator", area_id: t.area_id || "", thermostat: t.entity_id, valve: t.valve_entity || "" }));
      dirty(); this._render();
    });
    root.querySelector("[data-circ-reset]")?.addEventListener("click", () => { this._circDraft = null; this._circDirty = false; this._formDirty = false; this._render(); });
    root.querySelector("[data-circ-save]")?.addEventListener("click", async () => {
      if (this._circDraft.some((c) => !String(c.name || "").trim())) { this._toast(this.H.t("Bitte jedem Heizkreis einen Namen geben.")); return; }
      const ok = await this._ws({ type: `${D}/save_settings`, settings: { circuits: this._circDraft } }, this.H.t("Heizkreise gespeichert"));
      if (ok) { this._circDraft = null; this._circDirty = false; this._formDirty = false; this._render(); }
    });
  }

  // ----------------------------------------------------- Zeitprogramme (1.5)

  _schedules() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const p = this._presets();
    const PRE = [["komfort", "Komfort", "mdi:sofa"], ["normal", "Normal", "mdi:home-thermometer-outline"], ["eco", "Eco", "mdi:leaf"], ["nacht", "Nacht", "mdi:weather-night"], ["away", "Abwesenheit", "mdi:home-export-outline"], ["frost", "Frostschutz", "mdi:snowflake-thermometer"]];
    const presets = PRE.map(([id, label, icon]) => `<label class="field preset" style="--c:${H.color(p[id])}"><span class="row gap"><ha-icon icon="${icon}"></ha-icon><span>${label}</span></span><input type="number" step="0.5" min="5" max="30" value="${p[id] ?? ""}" data-preset="${id}"></label>`).join("");
    const plans = snap.thermostats.filter((t) => t.enabled).map((t) => `
      <div class="planrow">
        <a href="#" class="planname" data-goroom="${H.esc(t.area_id || "_none")}"><b data-notr>${H.esc(this._name(t.entity_id))}</b><span class="sub" data-notr>${H.esc(t.area_id ? this._areaName(t.area_id) : "")}</span></a>
        <div class="planstrip">${H.stripSvg(t.schedules[t.profile] || {}, H.dayKey())}</div>
        <span class="badge" data-notr>${H.esc(this._profileName(t.profile))}</span>
        <button class="icon plain" data-edit-plan="${H.esc(t.entity_id)}" title="Heizkurve bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button>
      </div>`).join("");
    return `
      <div class="card">
        <div class="h1">Temperaturprofile</div>
        <div class="sub">Vorgabewerte, die du im Zeitplan-Editor mit einem Klick setzen kannst. Frostschutz ist die Untergrenze für Räume, die ausgeschaltet sind oder lange gelüftet werden.</div>
        <div class="presets">${presets}</div>
        <div class="row wrap gap" style="margin-top:12px">
          <label class="field inline">Boost-Temperatur <input type="number" step="0.5" min="5" max="30" value="${s.boost_temp ?? 24}" data-set-num="boost_temp"></label>
          <label class="field inline">Boost-Dauer (min) <input type="number" step="15" min="5" max="1440" value="${s.boost_minutes ?? 60}" data-set-num="boost_minutes"></label>
          <span class="grow"></span>
          <button class="btn primary" data-presets-save>Speichern</button>
        </div>
      </div>
      <div class="card">
        <div class="h1">Wochenpläne heute</div>
        <div class="sub">Der heutige Verlauf jedes Thermostats im aktiven Profil. Mit dem Stift öffnest du den Editor im Raum.</div>
        <div class="plans">${plans || `<div class="sub">Keine Thermostate.</div>`}</div>
      </div>
      ${this._profiles()}`;
  }

  // ---------------------------------------------------- Energie & Statistik

  _energy() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const hass = this._hass;
    const P = this._ePeriod || "month";
    const R = this._eRange(P);
    const et = s.flow_energy_type || "power";
    const tag = (kind) => `<span class="srctag ${kind}">${kind === "m" ? "gemessen" : kind === "c" ? "berechnet" : "geschätzt"}</span>`;
    // meters: main consumption, heat, further generators, rooms
    const meters = [];
    if (s.flow_energy_entity) meters.push({ id: s.flow_energy_entity, kind: et, role: "cons", name: s.flow_source_name || "Wärmeerzeuger" });
    else if (s.flow_power_entity) meters.push({ id: s.flow_power_entity, kind: "power", role: "cons", name: s.flow_source_name || "Wärmeerzeuger", fromPower: true });
    if (s.flow_heat_entity) meters.push({ id: s.flow_heat_entity, kind: "heat", role: "heat", name: "Wärmemenge" });
    for (const m of s.energy_meters || []) if (m.entity) meters.push({ id: m.entity, kind: m.kind, role: m.area_id ? "room" : m.kind === "heat" ? "genheat" : "gen", name: m.name, area_id: m.area_id });
    const cons = meters.find((m) => m.role === "cons"), heatM = meters.find((m) => m.role === "heat");
    const SC = this._eEdit ? this._sDraft : this._statCfg();
    const hidK = new Set(SC.hidden_kpis), hidC = new Set(SC.hidden_charts);
    const seg = `<div class="hc-seg">${[["day", "Tag"], ["week", "Woche"], ["month", "Monat"], ["year", "Jahr"]].map(([id, l]) => `<button class="${P === id ? "on" : ""}" data-eperiod="${id}">${l}</button>`).join("")}</div>`;
    const head = `
      <div class="row wrap gap"><div class="ehead-t"><div class="h1">Energie & Statistik</div>
        <div class="sub"><span>Es werden nur Werte gezeigt, die deine Anlage tatsächlich liefert. Gemessene, berechnete und geschätzte Werte sind gekennzeichnet. Die Zähler ordnest du unter</span> <a href="#" data-gotab="settings/flow">Einstellungen → Heizungsanlage</a> <span>zu.</span></div></div>${seg}<button class="btn ${this._eEdit ? "primary" : ""}" data-e-custom><ha-icon icon="mdi:tune-variant"></ha-icon><span>Anpassen</span></button></div>`;
    let body = "";
    const notes = [];
    if (!meters.length) body = `<div class="card soft msg">Noch keine Zähler zugeordnet.</div>`;
    else {
      const ids = [...new Set(meters.map((m) => m.id))];
      const data = this._loadStats(ids, R.bucket, R.prevStart, new Date());
      if (!data) body = `<div class="histchart empty">Statistik wird geladen …</div>`;
      else {
        const res = {};
        for (const m of meters) {
          const r = this._eSeries(data[m.id], m, R);
          if (r === "unit") notes.push(H.t("{n}: Einheit „{u}“ lässt sich nicht in kWh umrechnen.", { n: m.name, u: hass.states[m.id]?.attributes?.unit_of_measurement || "?" }));
          else if (!r) notes.push(H.t("{n}: keine Langzeitstatistik vorhanden (der Sensor braucht eine state_class).", { n: m.name }));
          else res[m.id + "|" + m.role + "|" + m.name] = r;
        }
        const get = (m) => m && res[m.id + "|" + m.role + "|" + m.name];
        const c = get(cons), h = get(heatM);
        const price = this._ePrice();
        const kp = [];
        const K = (id, html) => { if (!hidK.has(id)) kp.push(html); };
        const consLabel = { power: "Stromverbrauch", gas: "Gasverbrauch", oil: "Ölverbrauch" }[cons?.kind] || "Verbrauch";
        if (c) K("cons", this._kpi({ power: "mdi:transmission-tower", gas: "mdi:fire", oil: "mdi:barrel" }[cons.kind] || "mdi:flash", "#0ea5e9", `<span>${consLabel}</span> ${tag(cons.fromPower ? "g" : "m")}`, H.fmt(c.total, c.total < 100 ? 1 : 0), "kWh", cons.fromPower ? H.t("Aus der mittleren Leistung berechnet") : this._name(cons.id)));
        if (h) K("heat", this._kpi("mdi:heat-wave", "#f97316", `<span>Wärmemenge</span> ${tag("m")}`, H.fmt(h.total, h.total < 100 ? 1 : 0), "kWh", this._name(heatM.id)));
        if (c && h && c.total > 0.05 && h.total > 0) {
          if (cons.kind === "power") K("cop", this._kpi("mdi:gauge", "#22c55e", `<span>${P === "year" ? "JAZ / SCOP" : "COP"}</span> ${tag(cons.fromPower ? "g" : "c")}`, H.fmt(h.total / c.total, 2), "", H.t("Wärmemenge ÷ Stromverbrauch")));
          else K("cop", this._kpi("mdi:gauge", "#22c55e", `<span>Wirkungsgrad</span> ${tag("c")}`, H.fmt((h.total / c.total) * 100, 0), "%", H.t("Wärmemenge ÷ Brennstoff")));
        }
        const cost = c && price ? c.total * price.value : null;
        if (cost != null) K("cost", this._kpi("mdi:cash", "#8b5cf6", `<span>Heizkosten</span> ${tag(price.dynamic ? "g" : "c")}`, H.fmt(cost, 2), s.energy_currency || "€", H.t("{p} {cur}/kWh", { p: H.fmt(price.value, 3), cur: s.energy_currency || "€" })));
        if (cost != null && h && h.total > 0) K("costheat", this._kpi("mdi:cash-multiple", "#a855f7", `<span>Kosten je kWh Wärme</span> ${tag("c")}`, H.fmt((cost / h.total) * 100, 1), H.t("ct"), ""));
        if (c && c.prev > 0.05) {
          const pct = ((c.total - c.prev) / c.prev) * 100;
          const lbl = { day: "ggü. Vortag", week: "ggü. Vorwoche", month: "ggü. Vormonat", year: "ggü. Vorjahr" }[P];
          K("compare", this._kpi(pct > 0 ? "mdi:trending-up" : "mdi:trending-down", pct > 5 ? "#ef4444" : pct < -5 ? "#22c55e" : "#64748b", `<span>${lbl}</span> ${tag("c")}`, `${pct > 0 ? "+" : ""}${H.fmt(pct, 0)}`, "%", H.t("Gleicher Zeitraum: {a} kWh statt {b} kWh", { a: H.fmt(c.total, 1), b: H.fmt(c.prev, 1) })));
        }
        const series = [c && { label: consLabel, color: "#0ea5e9", vals: c.buckets }, h && { label: "Wärmemenge", color: "#f97316", vals: h.buckets }].filter(Boolean);
        const shareTable = (title, rows, icon) => {
          const tot = rows.reduce((a, r) => a + r.v, 0) || 1;
          return `<div class="card"><div class="h2"><ha-icon icon="${icon}"></ha-icon>${title}</div>
            <div class="share">${rows.map((r) => `<div class="sharerow"><span class="n" data-notr>${H.esc(r.name)}</span><span class="bar"><i style="width:${Math.max(2, (r.v / tot) * 100).toFixed(1)}%;background:${r.color}"></i></span><span class="v">${H.fmt(r.v, r.v < 100 ? 1 : 0)} <small>kWh</small></span><span class="p">${H.fmt((r.v / tot) * 100, 0)} %</span></div>`).join("")}</div></div>`;
        };
        const gens = meters.filter((m) => m.role === "gen" && get(m));
        const genRows = gens.length ? [c && { name: cons.name, v: c.total, color: "#0ea5e9" }, ...gens.map((m) => ({ name: m.name, v: get(m).total, color: "#f59e0b" }))].filter(Boolean) : [];
        const roomRows = meters.filter((m) => m.role === "room" && get(m)).map((m) => ({ name: `${m.name} · ${this._areaName(m.area_id)}${price ? " · ≈ "+H.fmt(get(m).total*price.value,2)+" "+(s.energy_currency||"€") : ""}`, v: get(m).total, color: "#22c55e" }));
        body = `
          ${kp.length ? `<div class="hc-kpis">${kp.join("")}</div>` : ""}
          <div class="sub eperiod">${H.esc(R.label)}${R.partial ? ` · <span>bis jetzt</span>` : ""}</div>
          ${series.length && !hidC.has("bars") ? `<div class="h2 section">${cons?.kind === "power" || !cons ? "Strom gegenüber erzeugter Wärme" : "Brennstoff gegenüber erzeugter Wärme"}</div>${this._barChart(R.labels, series)}` : ""}
          ${notes.length ? `<div class="warnbox">${notes.map((n) => `<div>${H.esc(n)}</div>`).join("")}</div>` : ""}
        </div>
        ${genRows.length && !hidC.has("gens") ? shareTable("Verbrauch je Wärmeerzeuger", genRows, "mdi:fire-circle") : ""}
        ${roomRows.length && !hidC.has("rooms") ? shareTable("Verbrauch je Raum", roomRows, "mdi:floor-plan") : ""}
        <div class="card-dummy">`;
      }
    }
    const sup = s.flow_supply_entity || s.flow_components?.supply, ret = s.flow_return_entity, out = s.flow_outdoor_entity || s.outdoor_entity;
    const flowSeries = [sup && { id: sup, label: "Vorlauf", color: "#ef4444" }, ret && { id: ret, label: "Rücklauf", color: "#3b82f6" }].filter(Boolean);
    const roomTherms = this._statRooms(SC);
    const climateSeries = [...roomTherms.map((t, i) => ({ id: t.entity_id, attr: "current_temperature", label: t.area_id ? this._areaName(t.area_id) : this._name(t.entity_id), color: H.PALETTE[i % H.PALETTE.length] })), out && out.startsWith("sensor.") && { id: out, label: "Außen", color: "#38bdf8", dash: true }, out && out.startsWith("weather.") && { id: out, attr: "temperature", label: "Außen", color: "#38bdf8", dash: true }].filter(Boolean);
    return `
      <div class="card">${head}${body}</div>
      ${this._eEdit ? this._statEditor(SC) : ""}
      ${climateSeries.length > 1 && !hidC.has("climate") ? `<div class="card"><div class="h2">Innentemperatur gegenüber Außentemperatur</div>${this._histChart(climateSeries, { smooth: true })}</div>` : ""}
      ${flowSeries.length && !hidC.has("flow") ? `<div class="card"><div class="h2">Vor- und Rücklauf über den Tag</div>${this._histChart(flowSeries, { smooth: true })}</div>` : ""}
      ${SC.charts.map((c) => this._customChart(c)).join("")}
      ${this._energyEditor()}`.replace(/<div class="card-dummy"><\/div>/g, "");
  }

  // ------------------------------------------------ Eigene Farben (1.1)

  _colorsBlock() {
    const H = this.H;
    const col = this._colDraft || this._snap.settings.colors || {};
    const DEF = { bg: "#141619", card: "#1f2226", text: "#eceef1", accent: "#d4d8de" };
    const F = [["bg", "Hintergrund"], ["card", "Karten"], ["text", "Schrift"], ["accent", "Akzent (Schaltflächen)"]];
    const PRE = [["Graphit", {}], ["Schiefer", { bg: "#1b1e24", card: "#262b33", text: "#e6e9ee", accent: "#a5b4c8" }], ["Hell", { bg: "#eef0f2", card: "#ffffff", text: "#1e2226", accent: "#3b4048" }], ["Waldgrün", { bg: "#141a17", card: "#1d2621", text: "#e8efe9", accent: "#86c59a" }], ["Nachtblau", { bg: "#11151d", card: "#1a2030", text: "#e6eaf2", accent: "#8fb0e8" }]];
    return `<div class="h3 section">Farben</div>
      <div class="sub">Eigene Farben gelten für alle Benutzer und überschreiben die gewählte Darstellung. Leere Felder nutzen die Standardfarbe.</div>
      <div class="colrow section">${F.map(([k, l]) => `<label class="colfield"><span>${l}</span>
        <span class="colpick ${col[k] ? "" : "unset"}"><input type="color" value="${col[k] || DEF[k]}" data-col="${k}"><code data-notr>${col[k] || H.t("Standard")}</code>${col[k] ? `<button class="icon plain" data-col-reset="${k}" title="Standard"><ha-icon icon="mdi:backup-restore"></ha-icon></button>` : ""}</span></label>`).join("")}</div>
      <div class="row wrap gap section"><span class="sub" style="margin:0">Vorlagen</span>${PRE.map(([n, c]) => `<button class="colpre" data-col-pre='${JSON.stringify(c)}' title="${n}"><i style="background:${c.bg || DEF.bg}"><b style="background:${c.card || DEF.card};color:${c.text || DEF.text}">Aa</b><s style="background:${c.accent || DEF.accent}"></s></i><span>${n}</span></button>`).join("")}
        <span class="grow"></span><button class="btn" data-col-pre='{}'><ha-icon icon="mdi:backup-restore"></ha-icon><span>Alle Farben zurücksetzen</span></button></div>`;
  }

  _bindColors(root) {
    const D = this.H.DOMAIN;
    const save = (colors) => { this._colDraft = null; this._ws({ type: `${D}/save_settings`, settings: { colors } }, this.H.t("Gespeichert")); };
    root.querySelectorAll("[data-col]").forEach((i) => {
      // live preview while dragging, save on release
      i.addEventListener("input", () => { this._colDraft = { ...(this._snap.settings.colors || {}), ...(this._colDraft || {}), [i.dataset.col]: i.value }; this.H.applyColors(this, { settings: { colors: this._colDraft } }); });
      i.addEventListener("change", () => save({ ...(this._snap.settings.colors || {}), ...(this._colDraft || {}), [i.dataset.col]: i.value }));
    });
    root.querySelectorAll("[data-col-reset]").forEach((b) => (b.onclick = () => { const c = { ...(this._snap.settings.colors || {}) }; delete c[b.dataset.colReset]; save(c); }));
    root.querySelectorAll("[data-col-pre]").forEach((b) => (b.onclick = () => save(JSON.parse(b.dataset.colPre))));
  }

  // ------------------------------------------------ Statistik anpassen (1.1)

  _statCfg() {
    const st = this._snap.settings.statistics || {};
    return { hidden_kpis: st.hidden_kpis || [], hidden_charts: st.hidden_charts || [], rooms: st.rooms ?? null, charts: st.charts || [] };
  }

  /** Thermostats shown in "Innentemperatur gegenüber Außentemperatur" (default: one per room, up to 8). */
  _statRooms(SC) {
    const therms = this._snap.thermostats.filter((t) => t.enabled);
    if (Array.isArray(SC.rooms)) return SC.rooms.map((id) => therms.find((t) => t.entity_id === id)).filter(Boolean);
    const seen = new Set();
    return therms.filter((t) => { const k = t.area_id || t.entity_id; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
  }

  /** Series for one entity: climate → room temperature, weather → outside temperature, sensor → value. */
  _statSeries(id, i) {
    const st = this._hass.states[id];
    const color = this.H.PALETTE[i % this.H.PALETTE.length];
    if (id.startsWith("climate.")) { const t = this._snap.thermostats.find((x) => x.entity_id === id); return { id, attr: "current_temperature", label: t?.area_id ? this._areaName(t.area_id) : this._name(id), color, unit: "°" }; }
    if (id.startsWith("weather.")) return { id, attr: "temperature", label: this._name(id), color, unit: "°" };
    const u = st?.attributes?.unit_of_measurement || "";
    return { id, label: this._name(id), color, unit: /°/.test(u) ? "°" : u ? ` ${u}` : "" };
  }

  _customChart(c) {
    const H = this.H;
    const series = c.entities.filter((id) => this._hass.states[id]).map((id, i) => this._statSeries(id, i));
    const units = [...new Set(series.map((x) => x.unit))];
    const period = { 6: "6 h", 24: "24 h", 48: "48 h", 168: "7 Tage" }[c.hours] || "24 h";
    return `<div class="card"><div class="row wrap gap"><div class="h2 grow"><ha-icon icon="mdi:chart-line"></ha-icon><span data-notr>${H.esc(c.title || H.t("Eigenes Diagramm"))}</span></div><span class="badge">${period}</span></div>
      ${series.length ? this._histChart(series, { hours: c.hours, smooth: true, unit: units.length === 1 ? units[0] : "" }) : `<div class="histchart empty">Noch keine Werte ausgewählt.</div>`}</div>`;
  }

  _statEditor(SC) {
    const H = this.H;
    const chip = (attr, id, label, on) => `<button class="hc-chip ${on ? "on" : ""}" ${attr}="${H.esc(id)}"><ha-icon icon="${on ? "mdi:eye-outline" : "mdi:eye-off-outline"}"></ha-icon><span>${label}</span></button>`;
    const KP = [["cons", "Verbrauch"], ["heat", "Wärmemenge"], ["cop", "COP / Wirkungsgrad"], ["cost", "Heizkosten"], ["costheat", "Kosten je kWh Wärme"], ["compare", "Vergleich mit Vorzeitraum"]];
    const CH = [["bars", "Verbrauch gegenüber Wärme"], ["climate", "Innentemperatur gegenüber Außentemperatur"], ["flow", "Vor- und Rücklauf über den Tag"], ["gens", "Verbrauch je Wärmeerzeuger"], ["rooms", "Verbrauch je Raum"]];
    const rooms = this._statRooms(SC).map((t) => t.entity_id);
    const therms = this._snap.thermostats.filter((t) => t.enabled);
    const opts = this._entityOptions((st) => /^(climate|weather)\./.test(st.entity_id) || (st.entity_id.startsWith("sensor.") && st.attributes?.unit_of_measurement && !Number.isNaN(Number(st.state))), "", { prefer: (st) => /^(climate|weather)\./.test(st.entity_id) || ["temperature", "power", "energy", "humidity"].includes(st.attributes?.device_class), preferLabel: "Temperatur, Leistung, Energie" });
    const charts = SC.charts.map((c, i) => `
      <div class="cedit">
        <div class="row wrap gap">
          <label class="field grow">Titel<input type="text" value="${H.esc(c.title)}" data-cc-title="${i}" placeholder="z. B. Wohnzimmer und Vorlauf"></label>
          <label class="field">Zeitraum<select data-cc-hours="${i}">${[[6, "6 h"], [24, "24 h"], [48, "48 h"], [168, "7 Tage"]].map(([h, l]) => `<option value="${h}" ${c.hours === h ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          <button class="icon plain" data-cc-move="${i}|-1" title="Nach oben" ${i ? "" : "disabled"}><ha-icon icon="mdi:chevron-up"></ha-icon></button>
          <button class="icon plain" data-cc-move="${i}|1" title="Nach unten" ${i < SC.charts.length - 1 ? "" : "disabled"}><ha-icon icon="mdi:chevron-down"></ha-icon></button>
          <button class="icon" data-cc-del="${i}" title="Diagramm löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
        </div>
        <div class="schips section">${c.entities.map((id, j) => `<span class="schip" style="border-left:3px solid ${H.PALETTE[j % H.PALETTE.length]}"><span data-notr>${H.esc(this._name(id))}</span><button class="icon" data-cc-rm="${i}|${H.esc(id)}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`).join("")}
          ${c.entities.length < 8 ? `<select class="addsel" data-cc-add="${i}"><option value="">+ Wert hinzufügen …</option>${opts}</select>` : ""}</div>
      </div>`).join("");
    return `<div class="card ecust">
      <div class="h2"><ha-icon icon="mdi:tune-variant"></ha-icon>Statistik anpassen</div>
      <div class="sub">Wähle aus, welche Kennzahlen und Diagramme angezeigt werden, und stelle eigene Diagramme aus beliebigen Werten zusammen.</div>
      <div class="h3 section">Kennzahlen</div><div class="schips">${KP.map(([id, l]) => chip("data-ek", id, l, !SC.hidden_kpis.includes(id))).join("")}</div>
      <div class="h3 section">Diagramme</div><div class="schips">${CH.map(([id, l]) => chip("data-ec", id, l, !SC.hidden_charts.includes(id))).join("")}</div>
      <div class="h3 section">Räume im Diagramm „Innentemperatur gegenüber Außentemperatur“</div>
      <div class="schips">${therms.map((t) => `<button class="hc-chip ${rooms.includes(t.entity_id) ? "on" : ""}" data-er="${H.esc(t.entity_id)}" data-notr>${H.esc(t.area_id ? this._areaName(t.area_id) : this._name(t.entity_id))}</button>`).join("")}</div>
      <div class="h3 section">Eigene Diagramme</div>
      ${charts || `<div class="sub">Noch keine eigenen Diagramme.</div>`}
      <div class="row wrap gap section"><button class="btn" data-cc-new><ha-icon icon="mdi:chart-line-variant"></ha-icon><span>Diagramm hinzufügen</span></button><span class="grow"></span>
        <button class="btn" data-st-cancel>Verwerfen</button><button class="btn primary" data-st-save>Speichern</button></div>
    </div>`;
  }

  _bindStats(root) {
    if (this._tab !== "energy") return;
    const D = this.H.DOMAIN;
    root.querySelector("[data-e-custom]")?.addEventListener("click", () => {
      if (this._eEdit) { this._eEdit = false; this._formDirty = false; } else { this._eEdit = true; this._sDraft = structuredClone(this._statCfg()); this._formDirty = true; }
      this._render();
    });
    if (!this._eEdit) return;
    const d = this._sDraft;
    const redo = () => { this._formDirty = true; this._render(); };
    const toggle = (list, id) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
    root.querySelectorAll("[data-ek]").forEach((b) => (b.onclick = () => { d.hidden_kpis = toggle(d.hidden_kpis, b.dataset.ek); redo(); }));
    root.querySelectorAll("[data-ec]").forEach((b) => (b.onclick = () => { d.hidden_charts = toggle(d.hidden_charts, b.dataset.ec); redo(); }));
    root.querySelectorAll("[data-er]").forEach((b) => (b.onclick = () => { d.rooms = toggle(this._statRooms(d).map((t) => t.entity_id), b.dataset.er); redo(); }));
    root.querySelector("[data-cc-new]")?.addEventListener("click", () => { d.charts.push({ id: `c${Date.now().toString(36)}`, title: "", hours: 24, entities: [] }); redo(); });
    root.querySelectorAll("[data-cc-title]").forEach((i) => (i.onchange = () => { d.charts[+i.dataset.ccTitle].title = i.value; redo(); }));
    root.querySelectorAll("[data-cc-hours]").forEach((i) => (i.onchange = () => { d.charts[+i.dataset.ccHours].hours = Number(i.value); redo(); }));
    root.querySelectorAll("[data-cc-add]").forEach((i) => (i.onchange = () => { const c = d.charts[+i.dataset.ccAdd]; if (i.value && !c.entities.includes(i.value)) c.entities.push(i.value); redo(); }));
    root.querySelectorAll("[data-cc-rm]").forEach((b) => (b.onclick = () => { const [i, id] = b.dataset.ccRm.split("|"); d.charts[+i].entities = d.charts[+i].entities.filter((x) => x !== id); redo(); }));
    root.querySelectorAll("[data-cc-del]").forEach((b) => (b.onclick = () => { d.charts.splice(+b.dataset.ccDel, 1); redo(); }));
    root.querySelectorAll("[data-cc-move]").forEach((b) => (b.onclick = () => { const [i, o] = b.dataset.ccMove.split("|").map(Number); const [c] = d.charts.splice(i, 1); d.charts.splice(i + o, 0, c); redo(); }));
    root.querySelector("[data-st-cancel]")?.addEventListener("click", () => { this._eEdit = false; this._formDirty = false; this._render(); });
    root.querySelector("[data-st-save]")?.addEventListener("click", async () => {
      if (await this._ws({ type: `${D}/save_settings`, settings: { statistics: d } }, this.H.t("Statistik gespeichert"))) { this._eEdit = false; this._formDirty = false; this._render(); }
    });
  }

  /** Small energy card for the dashboard: today, this month, costs, COP (1.7). */
  _energySummary() {
    const H = this.H;
    const s = this._snap.settings;
    const et = s.flow_energy_type || "power";
    const cons = s.flow_energy_entity ? { id: s.flow_energy_entity, kind: et } : s.flow_power_entity ? { id: s.flow_power_entity, kind: "power", fromPower: true } : null;
    if (!cons) return "";
    const heat = s.flow_heat_entity ? { id: s.flow_heat_entity, kind: "heat" } : null;
    const R = this._eRange("month");
    const data = this._loadStats([cons.id, heat?.id].filter(Boolean), "day", R.prevStart, new Date());
    if (!data) return "";
    const c = this._eSeries(data[cons.id], cons, R), h = heat ? this._eSeries(data[heat.id], heat, R) : null;
    if (!c || c === "unit") return "";
    const today = c.buckets[new Date().getDate() - 1] || 0;
    const price = this._ePrice();
    const cur = s.energy_currency || "€";
    const tag = (k) => `<span class="srctag ${k}">${k === "m" ? "gemessen" : k === "c" ? "berechnet" : "geschätzt"}</span>`;
    const m = cons.fromPower ? "g" : "m";
    const kp = [
      this._kpi("mdi:calendar-today", "#0ea5e9", `<span>Verbrauch heute</span> ${tag(m)}`, H.fmt(today, 1), "kWh"),
      this._kpi("mdi:calendar-month", "#0284c7", `<span>Verbrauch Monat</span> ${tag(m)}`, H.fmt(c.total, c.total < 100 ? 1 : 0), "kWh"),
      price ? this._kpi("mdi:cash", "#8b5cf6", `<span>Kosten Monat</span> ${tag(price.dynamic ? "g" : "c")}`, H.fmt(c.total * price.value, 2), cur) : "",
      h && h !== "unit" && c.total > 0.05 && h.total > 0 ? (cons.kind === "power"
        ? this._kpi("mdi:gauge", "#22c55e", `<span>COP Monat</span> ${tag("c")}`, H.fmt(h.total / c.total, 2), "")
        : this._kpi("mdi:gauge", "#22c55e", `<span>Wirkungsgrad</span> ${tag("c")}`, H.fmt((h.total / c.total) * 100, 0), "%")) : "",
    ].join("");
    return `<a href="#" class="card esum" data-gotab="energy"><div class="h2"><ha-icon icon="mdi:chart-bar"></ha-icon>Energie</div><div class="hc-kpis">${kp}</div></a>`;
  }

  /** Time range of a statistics period: current and previous one, buckets and labels. */
  _eRange(p) {
    const H = this.H;
    const loc = H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE";
    const now = new Date();
    const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    let start, end, prevStart, bucket, labels, idx, label;
    if (p === "day") {
      start = d0; end = addD(d0, 1); prevStart = addD(d0, -1); bucket = "hour";
      labels = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
      idx = (t) => new Date(t).getHours();
      label = d0.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" });
    } else if (p === "week") {
      start = addD(d0, -((d0.getDay() + 6) % 7)); end = addD(start, 7); prevStart = addD(start, -7); bucket = "day";
      labels = Array.from({ length: 7 }, (_, i) => addD(start, i).toLocaleDateString(loc, { weekday: "short" }));
      idx = (t) => Math.round((new Date(new Date(t).toDateString()) - start) / 86400000);
      label = `${start.toLocaleDateString(loc, { day: "numeric", month: "short" })} – ${addD(end, -1).toLocaleDateString(loc, { day: "numeric", month: "short", year: "numeric" })}`;
    } else if (p === "year") {
      start = new Date(now.getFullYear(), 0, 1); end = new Date(now.getFullYear() + 1, 0, 1); prevStart = new Date(now.getFullYear() - 1, 0, 1); bucket = "month";
      labels = Array.from({ length: 12 }, (_, i) => new Date(2026, i, 1).toLocaleDateString(loc, { month: "short" }));
      idx = (t) => new Date(t).getMonth();
      label = String(now.getFullYear());
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), 1); end = new Date(now.getFullYear(), now.getMonth() + 1, 1); prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1); bucket = "day";
      labels = Array.from({ length: Math.round((end - start) / 86400000) }, (_, i) => String(i + 1));
      idx = (t) => new Date(t).getDate() - 1;
      label = start.toLocaleDateString(loc, { month: "long", year: "numeric" });
    }
    return { start, end, prevStart, bucket, labels, idx, label, partial: now < end, elapsed: now - start };
  }

  /** kWh factor of a meter from its unit (gas m³ and oil litres via the settings). */
  _kwhFactor(id, kind) {
    const s = this._snap.settings;
    const u = String(this._hass.states[id]?.attributes?.unit_of_measurement || "").trim().toLowerCase();
    if (u === "kwh") return 1;
    if (u === "wh") return 0.001;
    if (u === "mwh") return 1000;
    if (u === "gj") return 277.778;
    if (u === "mj") return 0.277778;
    if (u === "m³" || u === "m3") return kind === "oil" ? null : s.energy_gas_factor || 10;
    if (u === "l" || u === "liter" || u === "litre") return s.energy_oil_factor || 10;
    return null;
  }

  /** Sum statistics rows of one meter into the buckets of the current period plus the comparable previous span. */
  _eSeries(rows, m, R) {
    if (!rows || !rows.length) return null;
    let f;
    if (m.fromPower) {
      const u = String(this._hass.states[m.id]?.attributes?.unit_of_measurement || "").toLowerCase();
      f = u === "w" ? 0.001 : u === "kw" ? 1 : u === "mw" ? 1000 : null;
    } else f = this._kwhFactor(m.id, m.kind);
    if (f == null) return "unit";
    const buckets = new Array(R.labels.length).fill(null);
    let total = 0, prev = 0, any = false;
    const cur0 = R.start.getTime(), prevEnd = R.prevStart.getTime() + R.elapsed;
    for (const r of rows) {
      const t = typeof r.start === "number" ? r.start : Date.parse(r.start);
      const tEnd = typeof r.end === "number" ? r.end : r.end ? Date.parse(r.end) : t + 3600000;
      let v;
      if (m.fromPower) v = r.mean != null ? r.mean * f * ((tEnd - t) / 3600000) : null;
      else v = r.change != null ? r.change * f : null;
      if (v == null || Number.isNaN(v) || v < 0) continue;
      if (t >= cur0) {
        const i = R.idx(t);
        if (i >= 0 && i < buckets.length) { buckets[i] = (buckets[i] || 0) + v; total += v; any = true; }
      } else if (t < prevEnd) prev += v;
    }
    return any ? { buckets, total, prev } : null;
  }

  /** Current price per kWh: price entity (ct or €/kWh) or the fixed price. */
  _ePrice() {
    const s = this._snap.settings;
    const st = s.energy_price_entity && this._hass.states[s.energy_price_entity];
    let v = st ? Number(st.state) : NaN;
    if (!Number.isNaN(v) && /ct|cent|rp/i.test(st.attributes?.unit_of_measurement || "")) v /= 100;
    if (!Number.isNaN(v) && v > 0) return { value: v, dynamic: true };
    v = Number(s.energy_price);
    return v > 0 ? { value: v, dynamic: false } : null;
  }

  /** Long-term statistics from the recorder (cached for 10 min). */
  _loadStats(ids, period, start, end) {
    this._stats = this._stats || {};
    const key = `${period}|${start.getTime()}|${ids.slice().sort().join(",")}`;
    const c = this._stats[key];
    if (c && (c.pending || Date.now() - c.at < 600000)) return c.data || null;
    this._stats[key] = { pending: true, at: Date.now(), data: c?.data };
    const done = (data) => { this._stats[key] = { at: Date.now(), data: data || {} }; if (!this._inputFocused() && !this._formDirty) this._render(); };
    this._hass.callWS({ type: "recorder/statistics_during_period", start_time: start.toISOString(), end_time: end.toISOString(), statistic_ids: ids, period, types: ["change", "mean", "sum"] })
      .then(done).catch(() => done({}));
    return c?.data || null;
  }

  /** Grouped bar chart. series: [{label, color, vals: (number|null)[]}] */
  _barChart(labels, series, unit = "kWh") {
    const H = this.H;
    const W = this._chartWidth(), Hh = 230, L = 46, R = 10, T = 12, B = 24;
    const max = Math.max(0.1, ...series.flatMap((s) => s.vals.map((v) => v || 0)));
    const nice = (v) => { const e = 10 ** Math.floor(Math.log10(v)); const m = v / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * e; };
    const step = nice(max / 4), hi = Math.ceil(max / step) * step;
    const y = (v) => T + (1 - v / hi) * (Hh - T - B);
    const n = labels.length, slot = (W - L - R) / n, bw = Math.max(2, Math.min(18, (slot * 0.8) / series.length));
    let g = "";
    for (let v = 0; v <= hi + 1e-9; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${H.fmt(v, step < 1 ? 1 : 0)}</text>`;
    const every = Math.ceil(n / Math.max(4, Math.floor((W - L - R) / 34)));
    labels.forEach((l, i) => { if (i % every === 0) g += `<text x="${L + slot * (i + 0.5)}" y="${Hh - 6}" text-anchor="middle">${H.esc(l)}</text>`; });
    let bars = "";
    labels.forEach((l, i) => {
      const x0 = L + slot * (i + 0.5) - (bw * series.length) / 2;
      series.forEach((s, k) => {
        const v = s.vals[i];
        if (v == null) return;
        bars += `<rect x="${(x0 + k * bw).toFixed(1)}" y="${y(v).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${Math.max(0, Hh - B - y(v)).toFixed(1)}" rx="2" fill="${s.color}"><title>${H.esc(l)} · ${H.esc(H.t(s.label))}: ${H.fmt(v, 1)} ${unit}</title></rect>`;
      });
    });
    const legend = series.map((s) => `<span><i style="background:${s.color}"></i>${H.esc(H.t(s.label))}</span>`).join("") + `<span class="sub">${unit}</span>`;
    return `<div class="histchart"><svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" style="height:${Hh}px">${g}${bars}</svg><div class="legend" data-notr>${legend}</div></div>`;
  }

  /** Prices, conversion factors and further meters (1.7). */
  _energyEditor() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    if (!this._eDraft || !this._eDirty) this._eDraft = { energy_price: s.energy_price || 0, energy_price_entity: s.energy_price_entity || "", energy_currency: s.energy_currency || "€", energy_gas_factor: s.energy_gas_factor ?? 10, energy_oil_factor: s.energy_oil_factor ?? 10, energy_meters: structuredClone(s.energy_meters || []) };
    const d = this._eDraft;
    const isMeter = (st) => /^sensor\./.test(st.entity_id) && (["energy", "gas", "volume", "water"].includes(st.attributes?.device_class) || /wh|m³|m3|^l$/i.test(st.attributes?.unit_of_measurement || ""));
    const isPrice = (st) => /^(sensor|input_number|number)\./.test(st.entity_id);
    const prefPrice = (st) => /\/kwh|ct|preis|price|tarif/i.test((st.attributes?.unit_of_measurement || "") + " " + st.entity_id + " " + (st.attributes?.friendly_name || ""));
    const kinds = [["power", "Strom"], ["gas", "Gas"], ["oil", "Öl"], ["heat", "Wärme"]];
    const rows = d.energy_meters.map((m, i) => `
      <div class="circedit"><div class="row wrap gap">
        <label class="field grow">Name<input type="text" value="${H.esc(m.name || "")}" data-emeter="${i}" data-key="name" placeholder="z. B. Heizstab"></label>
        <label class="field">Art<select data-emeter="${i}" data-key="kind">${kinds.map(([k, l]) => `<option value="${k}" ${m.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="field">Zähler<select data-emeter="${i}" data-key="entity"><option value="">– keiner –</option>${this._entityOptions(isMeter, m.entity || "")}</select></label>
        <label class="field">Raum<select data-emeter="${i}" data-key="area_id"><option value="">– Wärmeerzeuger –</option>${snap.areas.map((a) => `<option value="${H.esc(a.area_id)}" ${m.area_id === a.area_id ? "selected" : ""}>${H.esc(a.name)}</option>`).join("")}</select></label>
        <button class="icon" data-emeter-del="${i}" title="Zähler löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div></div>`).join("");
    return `<div class="card">
      <div class="h2"><ha-icon icon="mdi:cash-edit"></ha-icon>Preise und weitere Zähler</div>
      <div class="sub">Mit einem Preis je kWh berechnet Heating Captain die Heizkosten. Weitere Zähler, zum Beispiel ein Heizstab oder ein Zwischenzähler je Raum, erscheinen in den Auswertungen oben.</div>
      <div class="row wrap gap section">
        <label class="field">Preis je kWh<input type="number" step="0.001" min="0" max="10" value="${d.energy_price}" data-eset="energy_price"></label>
        <label class="field">Währung<input type="text" size="4" value="${H.esc(d.energy_currency)}" data-eset="energy_currency"></label>
        <label class="field">Preis-Entität (dynamischer Tarif)<select data-eset="energy_price_entity"><option value="">– keine –</option>${this._entityOptions(isPrice, d.energy_price_entity, { prefer: prefPrice, preferLabel: "Passend" })}</select></label>
        <label class="field">Gas: kWh je m³<input type="number" step="0.01" min="0.1" max="50" value="${d.energy_gas_factor}" data-eset="energy_gas_factor"></label>
        <label class="field">Öl: kWh je Liter<input type="number" step="0.01" min="0.1" max="50" value="${d.energy_oil_factor}" data-eset="energy_oil_factor"></label>
      </div>
      <div class="circlist section">${rows}</div>
      <div class="row wrap gap section">
        <button class="btn" data-emeter-add><ha-icon icon="mdi:plus"></ha-icon>Zähler hinzufügen</button>
        <span class="grow"></span>
        <button class="btn" data-e-reset ${this._eDirty ? "" : "disabled"}>Verwerfen</button>
        <button class="btn primary" data-e-save ${this._eDirty ? "" : "disabled"}>Speichern</button>
      </div>
    </div>`;
  }

  _bindEnergy(root) {
    this._bindStats(root);
    if (this._tab !== "energy") return;
    const D = this.H.DOMAIN;
    const dirty = () => { this._eDirty = true; this._formDirty = true; root.querySelector("[data-e-save]")?.removeAttribute("disabled"); root.querySelector("[data-e-reset]")?.removeAttribute("disabled"); };
    root.querySelectorAll("[data-eperiod]").forEach((b) => (b.onclick = () => { this._ePeriod = b.dataset.eperiod; this._render(); }));
    root.querySelectorAll("[data-eset]").forEach((el) => {
      el[el.tagName === "INPUT" ? "oninput" : "onchange"] = () => {
        const k = el.dataset.eset;
        this._eDraft[k] = el.type === "number" ? (el.value === "" ? 0 : Number(el.value)) : el.value;
        dirty();
      };
    });
    root.querySelectorAll("[data-emeter]").forEach((el) => {
      el[el.tagName === "INPUT" ? "oninput" : "onchange"] = () => {
        const m = this._eDraft.energy_meters[Number(el.dataset.emeter)];
        m[el.dataset.key] = el.value;
        if (el.dataset.key === "entity" && el.value && !m.name) { m.name = this._name(el.value); dirty(); this._render(); return; }
        dirty();
      };
    });
    root.querySelectorAll("[data-emeter-del]").forEach((b) => (b.onclick = () => { this._eDraft.energy_meters.splice(Number(b.dataset.emeterDel), 1); dirty(); this._render(); }));
    root.querySelector("[data-emeter-add]")?.addEventListener("click", () => { this._eDraft.energy_meters.push({ name: "", kind: "power", entity: "", area_id: "" }); dirty(); this._render(); });
    root.querySelector("[data-e-reset]")?.addEventListener("click", () => { this._eDraft = null; this._eDirty = false; this._formDirty = false; this._render(); });
    root.querySelector("[data-e-save]")?.addEventListener("click", async () => {
      const d = this._eDraft;
      if (d.energy_meters.some((m) => !String(m.name || "").trim())) { this._toast(this.H.t("Bitte jedem Zähler einen Namen geben.")); return; }
      if (!(d.energy_price >= 0 && d.energy_price <= 10)) { this._toast(this.H.t("Nicht plausibel: erlaubt sind {lo} bis {hi}.", { lo: 0, hi: 10 })); return; }
      const ok = await this._ws({ type: `${D}/save_settings`, settings: d }, this.H.t("Gespeichert"));
      if (ok) { this._eDraft = null; this._eDirty = false; this._formDirty = false; this._stats = {}; this._render(); }
    });
  }

  // ---------------------------------------------------- Automatisierungen (1.8)

  _ruleDefs() {
    const T = {
      time: ["Uhrzeit", "mdi:clock-outline", [["at", "time", "Uhrzeit"], ["days", "days", "Tage"]]],
      window_open: ["Fenster geöffnet", "mdi:window-open-variant", [["area_id", "area_any", "Raum"]]],
      window_closed: ["Fenster geschlossen", "mdi:window-closed-variant", [["area_id", "area_any", "Raum"]]],
      presence_away: ["Niemand zu Hause", "mdi:home-export-outline", []],
      presence_home: ["Jemand kommt nach Hause", "mdi:home-import-outline", []],
      outdoor_above: ["Außentemperatur über Grenzwert", "mdi:thermometer-chevron-up", [["temp", "temp", "Grenzwert (°C)"]]],
      outdoor_below: ["Außentemperatur unter Grenzwert", "mdi:thermometer-chevron-down", [["temp", "temp", "Grenzwert (°C)"]]],
      room_below: ["Raumtemperatur unterschritten", "mdi:thermometer-low", [["area_id", "area", "Raum"], ["temp", "temp", "Grenzwert (°C)"]]],
      room_above: ["Raumtemperatur überschritten", "mdi:thermometer-high", [["area_id", "area", "Raum"], ["temp", "temp", "Grenzwert (°C)"]]],
      entity_state: ["Entität wechselt den Zustand", "mdi:toggle-switch-outline", [["entity", "entity", "Entität"], ["state", "text", "Zustand"]]],
      sensor_offline: ["Sensor offline", "mdi:access-point-network-off", [["entity", "entity", "Sensor"], ["minutes", "minutes", "seit Minuten"]]],
      room_activity: ["Raumaktivität aus Light Captain", "mdi:sofa-outline", [["area_id", "area_any", "Raum"], ["activity", "activity", "Aktivität"]]],
    };
    const C = {
      time_between: ["Uhrzeit zwischen", [["from", "time", "von"], ["to", "time", "bis"]]],
      weekdays: ["Wochentage", [["days", "days", "Tage"]]],
      presence: ["Anwesenheit", [["state", "presence", "Zustand"]]],
      outdoor_below: ["Außentemperatur unter", [["temp", "temp", "°C"]]],
      outdoor_above: ["Außentemperatur über", [["temp", "temp", "°C"]]],
      entity_state: ["Entität hat Zustand", [["entity", "entity", "Entität"], ["state", "text", "Zustand"]]],
      room_activity: ["Raumaktivität aus Light Captain", [["area_id", "area_any", "Raum"], ["activity", "activity", "Aktivität"]]],
    };
    const A = {
      override: ["Vorgabe für alle Räume", [["preset", "preset", "Vorgabe"], ["minutes", "minutes0", "Dauer (min, 0 = bis auf Weiteres)"]]],
      set_profile: ["Profil wechseln", [["profile", "profile", "Profil"]]],
      set_global_mode: ["Automatik / Manuell", [["mode", "gmode", "Betrieb"]]],
      room_mode: ["Raum schalten", [["area_id", "area_any", "Raum"], ["mode", "rmode", "Betrieb"]]],
      room_boost: ["Boost", [["area_id", "area_any", "Raum"], ["minutes", "minutes", "Minuten"], ["temp", "temp_opt", "Temperatur (°C)"]]],
      set_season: ["Heizen / Kühlen", [["season", "season", "Betriebsart"]]],
      notify: ["Meldung ausgeben", [["level", "level", "Stufe"], ["text", "text", "Text"]]],
    };
    return { T, C, A };
  }

  _ruleOpts(kind) {
    const H = this.H;
    const snap = this._snap;
    const p = this._presets();
    return {
      preset: [...[["komfort", "Komfort"], ["normal", "Normal"], ["eco", "Eco"], ["nacht", "Nacht"], ["away", "Abwesenheit"], ["frost", "Frostschutz"]].map(([k, l]) => [k, `${H.t(l)} (${H.fmt(p[k])} °C)`]), ["off", "Vorgabe aufheben"]],
      profile: snap.profiles.map((x) => [x.id, x.name]),
      gmode: [["auto", "Automatik"], ["manual", "Manuell"]],
      rmode: [["auto", "Automatik"], ["manual", "Manuell"], ["off", "Aus"], ["on", "Wieder ein"]],
      season: [["heat", "Heizen"], ["cool", "Kühlen"], ["auto", "Automatisch"]],
      level: [["info", "Hinweis"], ["warn", "Warnung"], ["error", "Fehler"]],
      presence: [["away", "Niemand zu Hause"], ["home", "Jemand zu Hause"]],
      activity: ACTIVITY.map(([k, ...l]) => [k, l[Math.max(0, ["de", "en", "fr"].indexOf(H.lang()))]]),
    }[kind];
  }

  /** One editor field of a rule; path like "trigger.at", "conditions.0.temp", "actions.1.preset". */
  _ruleField(path, kind, label, value) {
    const H = this.H;
    const snap = this._snap;
    const attr = `data-rf="${path}" data-kind="${kind}"`;
    const sel = (opts) => `<select ${attr}>${opts.map(([v, l]) => `<option value="${H.esc(v)}" ${String(value ?? "") === v ? "selected" : ""}>${H.esc(H.t(l))}</option>`).join("")}</select>`;
    let ctl;
    if (kind === "time") ctl = `<input type="time" ${attr} value="${H.esc(value || "")}">`;
    else if (kind === "temp" || kind === "temp_opt") ctl = `<input type="number" step="0.5" ${attr} value="${value ?? ""}" ${kind === "temp_opt" ? `placeholder="${H.fmt(snap.settings.boost_temp ?? 24)}"` : ""}>`;
    else if (kind === "minutes" || kind === "minutes0") ctl = `<input type="number" step="1" min="${kind === "minutes0" ? 0 : 1}" ${attr} value="${value ?? ""}">`;
    else if (kind === "text") ctl = `<input type="text" ${attr} value="${H.esc(value || "")}">`;
    else if (kind === "area" || kind === "area_any") ctl = sel([...(kind === "area_any" ? [["", "– alle Räume –"]] : []), ...snap.areas.map((a) => [a.area_id, a.name])]);
    else if (kind === "entity") ctl = `<select ${attr}><option value="">– auswählen –</option>${this._entityOptions(() => true, value || "")}</select>`;
    else if (kind === "days") {
      const on = new Set(value && value.length ? value : H.DAYS);
      ctl = `<span class="days">${H.DAYS.map((d) => `<label class="day ${on.has(d) ? "on" : ""}"><input type="checkbox" data-rf-day="${path}" value="${d}" ${on.has(d) ? "checked" : ""}>${H.DAY_LABELS[d]}</label>`).join("")}</span>`;
    } else ctl = sel(this._ruleOpts(kind) || []);
    return `<label class="field ${kind === "text" || kind === "entity" ? "grow" : ""}">${label}${ctl}</label>`;
  }

  _ruleSummary(r) {
    const H = this.H;
    const { T, C, A } = this._ruleDefs();
    const area = (id) => (id ? this._areaName(id) : H.t("alle Räume"));
    const opt = (kind, v) => (this._ruleOpts(kind) || []).find(([k]) => k === v)?.[1] || v;
    const t = r.trigger;
    const trig = {
      time: () => `${t.at}${t.days && t.days.length < 7 ? ` (${t.days.map((d) => H.DAY_LABELS[d]).join(", ")})` : ""}`,
      window_open: () => area(t.area_id), window_closed: () => area(t.area_id),
      outdoor_above: () => `> ${H.fmt(t.temp)} °C`, outdoor_below: () => `< ${H.fmt(t.temp)} °C`,
      room_below: () => `${area(t.area_id)} < ${H.fmt(t.temp)} °C`, room_above: () => `${area(t.area_id)} > ${H.fmt(t.temp)} °C`,
      entity_state: () => `${this._name(t.entity)} = ${t.state}`, sensor_offline: () => this._name(t.entity),
      room_activity: () => `${area(t.area_id)}: ${H.t(opt("activity", t.activity))}`,
    }[t.type];
    const conds = (r.conditions || []).map((c) => H.t(C[c.type]?.[0] || c.type) + ({ time_between: ` ${c.from}–${c.to}`, weekdays: ` ${(c.days || []).map((d) => H.DAY_LABELS[d]).join(", ")}`, presence: `: ${H.t(opt("presence", c.state))}`, outdoor_below: ` ${H.fmt(c.temp)} °C`, outdoor_above: ` ${H.fmt(c.temp)} °C`, entity_state: ` ${this._name(c.entity)} = ${c.state}`, room_activity: ` (${area(c.area_id)}: ${H.t(opt("activity", c.activity))})` }[c.type] || ""));
    const acts = (r.actions || []).map((a) => {
      const d = {
        override: () => H.t(opt("preset", a.preset)) + (a.minutes ? ` · ${a.minutes} min` : ""),
        set_profile: () => this._profileName(a.profile), set_global_mode: () => H.t(opt("gmode", a.mode)),
        room_mode: () => `${area(a.area_id)}: ${H.t(opt("rmode", a.mode))}`, room_boost: () => `${area(a.area_id)} · ${a.minutes} min`,
        set_season: () => H.t(opt("season", a.season)), notify: () => `„${a.text}“`,
      }[a.type];
      return `${H.t(A[a.type]?.[0] || a.type)}${d ? ` (${d()})` : ""}`;
    });
    return `${H.t("Wenn")} ${H.t(T[t.type]?.[0] || t.type)}${trig ? ` (${trig()})` : ""}${conds.length ? ` ${H.t("und")} ${conds.join(` ${H.t("und")} `)}` : ""} → ${acts.join(", ")}`;
  }

  _ruleTemplates() {
    const prof = this._snap.profiles.find((p) => /urlaub|vacation/i.test(p.id + p.name))?.id || this._snap.profiles[0]?.id;
    return [
      ["Niemand zu Hause → Eco", { name: "Niemand zu Hause → Eco", trigger: { type: "presence_away" }, actions: [{ type: "override", preset: "eco", minutes: 0 }] }],
      ["Wieder zu Hause → normal", { name: "Wieder zu Hause", trigger: { type: "presence_home" }, actions: [{ type: "override", preset: "off", minutes: 0 }] }],
      ["Außen über 18 °C → reduzieren", { name: "Warm draußen → reduzieren", trigger: { type: "outdoor_above", temp: 18 }, actions: [{ type: "override", preset: "eco", minutes: 0 }] }],
      ["22:00 → Nacht", { name: "22:00 → Nacht", trigger: { type: "time", at: "22:00", days: [] }, actions: [{ type: "override", preset: "nacht", minutes: 480 }] }],
      ["Temperatur unterschritten → Komfort", { name: "Zu kalt → Komfort", trigger: { type: "room_below", area_id: this._snap.areas[0]?.area_id || "", temp: 18 }, actions: [{ type: "room_boost", area_id: this._snap.areas[0]?.area_id || "", minutes: 60, temp: this._presets().komfort }] }],
      ["Urlaub beginnt → Urlaubsprofil", { name: "Urlaub beginnt", trigger: { type: "entity_state", entity: "", state: "on" }, actions: [{ type: "set_profile", profile: prof }] }],
      ["Fernsehen → Komfort", { name: "Fernsehen → Komfort", trigger: { type: "room_activity", area_id: this._snap.areas[0]?.area_id || "", activity: "tv" }, actions: [{ type: "room_boost", area_id: this._snap.areas[0]?.area_id || "", minutes: 120, temp: this._presets().komfort }] }],
      ["Sensor offline → Warnung", { name: "Sensor offline", trigger: { type: "sensor_offline", entity: "", minutes: 10 }, actions: [{ type: "notify", level: "warn", text: "Ein Sensor ist offline" }] }],
    ];
  }

  _ruleEditor() {
    const H = this.H;
    const { T, C, A } = this._ruleDefs();
    const r = this._rulesDraft[this._ruleEdit];
    const fields = (prefix, defs, obj) => defs.map(([k, kind, label]) => this._ruleField(`${prefix}.${k}`, kind, label, obj[k])).join("");
    const conds = (r.conditions || []).map((c, i) => `
      <div class="rpart"><b>${H.t(C[c.type][0])}</b><div class="row wrap gap">${fields(`conditions.${i}`, C[c.type][1], c)}</div><button class="icon" data-rpart-del="conditions.${i}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></div>`).join("");
    const acts = (r.actions || []).map((a, i) => `
      <div class="rpart"><b>${H.t(A[a.type][0])}</b><div class="row wrap gap">${fields(`actions.${i}`, A[a.type][1], a)}</div><button class="icon" data-rpart-del="actions.${i}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></div>`).join("");
    return `<div class="card ruleedit">
      <div class="h2"><ha-icon icon="mdi:pencil-outline"></ha-icon>${this._ruleNew ? "Neue Regel" : "Regel bearbeiten"}</div>
      <div class="row wrap gap"><label class="field grow">Name<input type="text" data-rf="name" data-kind="text" value="${H.esc(r.name || "")}"></label>
        <label class="check"><input type="checkbox" data-rf="enabled" data-kind="bool" ${r.enabled !== false ? "checked" : ""}><span>Aktiv</span></label></div>
      <div class="rsec"><div class="rlabel">Wenn</div>
        <div class="row wrap gap"><label class="field">Auslöser<select data-rtrig>${Object.entries(T).map(([k, [l]]) => `<option value="${k}" ${r.trigger.type === k ? "selected" : ""}>${H.esc(H.t(l))}</option>`).join("")}</select></label>${fields("trigger", T[r.trigger.type][2], r.trigger)}</div></div>
      <div class="rsec"><div class="rlabel">Und nur wenn <span class="sub">(optional)</span></div>${conds}
        <select data-radd="conditions" class="addsel"><option value="">+ Bedingung hinzufügen</option>${Object.entries(C).map(([k, [l]]) => `<option value="${k}">${H.esc(H.t(l))}</option>`).join("")}</select></div>
      <div class="rsec"><div class="rlabel">Dann</div>${acts}
        <select data-radd="actions" class="addsel"><option value="">+ Aktion hinzufügen</option>${Object.entries(A).map(([k, [l]]) => `<option value="${k}">${H.esc(H.t(l))}</option>`).join("")}</select></div>
      <div class="row wrap gap section"><span class="grow"></span><button class="btn" data-rule-cancel>Abbrechen</button><button class="btn primary" data-rule-save>Regel speichern</button></div>
    </div>`;
  }

  _automations() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const wa = { lower: H.t("auf {t} °C absenken", { t: H.fmt(s.window_temp) }), off: H.t("Thermostat ausschalten"), pause: H.t("Heating Captain pausiert"), none: H.t("nichts tun") }[s.window_action];
    const builtin = [
      ["mdi:window-open-variant", "Fenster geöffnet", wa, s.window_action !== "none", "settings/windows"],
      ["mdi:home-export-outline", "Niemand zu Hause", H.t("höchstens {t} °C", { t: H.fmt(s.presence_temp) }), s.presence_enabled, "settings/presence"],
      ["mdi:sun-thermometer-outline", "Außentemperatur über Grenzwert", s.operation === "heat_cool" && s.season === "auto" ? H.t("ab {t} °C Kühlbetrieb", { t: H.fmt(s.season_cool_above) }) : H.t("nicht aktiv"), s.operation === "heat_cool" && s.season === "auto", "settings/climate"],
      ["mdi:calendar-clock", "Uhrzeit / Zeitprogramm", H.t("Profil „{p}“", { p: H.t(this._profileName(snap.active_profile)) }), snap.global_mode === "auto", "schedules"],
      ["mdi:rocket-launch-outline", "Boost", H.t("{t} °C für {m} min", { t: H.fmt(s.boost_temp ?? 24), m: s.boost_minutes ?? 60 }), true, "schedules"],
    ];
    const { T } = this._ruleDefs();
    const rules = snap.rules || [];
    const fmtTs = (iso) => new Date(iso).toLocaleString(H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const list = rules.map((r, i) => `
      <div class="rule own ${r.enabled ? "on" : ""}">
        <ha-icon icon="${T[r.trigger.type]?.[1] || "mdi:robot-outline"}"></ha-icon>
        <span class="grow"><b data-notr>${H.esc(r.name)}</b><span class="sub" data-notr>${H.esc(this._ruleSummary(r))}</span>${r.last_run ? `<span class="sub">${H.t("Zuletzt ausgeführt: {t}", { t: fmtTs(r.last_run) })}</span>` : ""}</span>
        <label class="check" title="Aktiv"><input type="checkbox" data-rule-toggle="${i}" ${r.enabled ? "checked" : ""}><span>aktiv</span></label>
        <button class="icon" data-rule-run="${H.esc(r.id)}" title="Jetzt ausführen"><ha-icon icon="mdi:play-outline"></ha-icon></button>
        <button class="icon" data-rule-edit="${i}" title="Bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button>
        <button class="icon" data-rule-del="${i}" title="Regel löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>`).join("");
    const p = this._presets();
    const ov = snap.override;
    return `
      ${this._overrideBanner()}
      <div class="card">
        <div class="h1">Automatisierungen</div>
        <div class="sub">Eigene Regeln ohne Programmierung: Wenn etwas passiert und die Bedingungen stimmen, führt Heating Captain die Aktionen aus. Eine Regel löst einmal aus, wenn ihr Auslöser eintritt.</div>
        <div class="rules section">${list || `<div class="sub">Noch keine eigenen Regeln. Starte mit einer Vorlage:</div>`}</div>
        <div class="hc-chips section">${this._ruleTemplates().map(([l], i) => `<button class="hc-chip" data-rule-tpl="${i}"><ha-icon icon="mdi:plus"></ha-icon>${H.esc(H.t(l))}</button>`).join("")}
          <button class="hc-chip" data-rule-add><ha-icon icon="mdi:plus-box-outline"></ha-icon>Leere Regel</button></div>
      </div>
      ${this._ruleEdit != null && this._rulesDraft ? this._ruleEditor() : ""}
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:leaf"></ha-icon>Vorgabe für alle Räume</div>
        <div class="sub">Setzt alle Räume vorübergehend auf eine Temperaturvorgabe, zum Beispiel Eco. Boost und die Mindesttemperatur eines Raums haben Vorrang.</div>
        <div class="row wrap gap section">
          <label class="field">Vorgabe<select data-ov-preset>${this._ruleOpts("preset").filter(([k]) => k !== "off").map(([k, l]) => `<option value="${k}" ${ov?.preset === k ? "selected" : ""}>${H.esc(H.t(l))}</option>`).join("")}</select></label>
          <label class="field">Dauer<select data-ov-min>${[[0, "bis auf Weiteres"], [60, "1 Stunde"], [180, "3 Stunden"], [480, "8 Stunden"], [1440, "1 Tag"], [10080, "1 Woche"]].map(([m, l]) => `<option value="${m}">${H.esc(H.t(l))}</option>`).join("")}</select></label>
          <button class="btn primary" data-ov-set><ha-icon icon="mdi:check"></ha-icon>Setzen</button>
          ${ov ? `<button class="btn" data-ov-clear>Aufheben</button>` : ""}
        </div>
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:cog-transfer-outline"></ha-icon>Eingebaute Regeln</div>
        <div class="sub">Diese Regeln sind in Heating Captain eingebaut. Ein Klick öffnet die zugehörigen Einstellungen.</div>
        <div class="rules">${builtin.map(([icon, trig, act, on, go]) => `
          <a href="#" class="rule ${on ? "on" : ""}" data-gotab="${go}">
            <ha-icon icon="${icon}"></ha-icon>
            <span class="grow"><b>${H.esc(trig)}</b><span class="sub" data-notr>→ ${H.esc(act)}</span></span>
            <span class="badge ${on ? "" : "off"}">${on ? "aktiv" : "aus"}</span>
          </a>`).join("")}</div>
      </div>
      <div class="card">
        <div class="h2">Mehr mit Home Assistant</div>
        <div class="sub"><span>Für alles Weitere nutzt du Home-Assistant-Automationen mit diesen Entitäten:</span></div>
        <ul class="sub">
          <li><span class="mono" data-notr>${H.esc(this._hcEntity("profile", "select.heating_captain_profil"))}</span> – <span>Profil wechseln (z. B. Urlaub beginnt → Urlaub)</span></li>
          <li><span class="mono" data-notr>switch.heating_captain_…</span> – <span>Automatik je Raum oder Bereich</span></li>
          <li><span class="mono">heating_captain.set_profile</span> – <span>Aktion zum Profilwechsel</span></li>
        </ul>
        <a class="btn" href="/config/automation/dashboard" target="_top"><ha-icon icon="mdi:robot-outline"></ha-icon>Automationen öffnen</a>
      </div>`;
  }

  _overrideBanner() {
    const H = this.H;
    const ov = this._snap?.override;
    if (!ov) return "";
    const name = (this._ruleOpts("preset").find(([k]) => k === ov.preset) || [ov.preset, ov.preset])[1];
    const until = ov.until ? ` · ${H.t("bis {t}", { t: new Date(ov.until).toLocaleString(H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE", { weekday: "short", hour: "2-digit", minute: "2-digit" }) })}` : "";
    const mode = ov.source === "Hausmodus" ? H.t("durch den Hausmodus") : "";
    const rule = ov.source?.startsWith("rule:") ? (this._snap.rules || []).find((r) => `rule:${r.id}` === ov.source)?.name : null;
    return `<div class="card ovbanner"><ha-icon icon="mdi:leaf"></ha-icon><span class="grow"><b>${H.t("Vorgabe für alle Räume")}: ${H.esc(H.t(name))}</b><span class="sub" data-notr>${rule ? H.esc(H.t("durch Regel „{n}“", { n: rule })) : mode}${until}</span></span><button class="btn" data-ov-clear>Aufheben</button></div>`;
  }

  _bindAutomations(root) {
    const D = this.H.DOMAIN;
    root.querySelectorAll("[data-ov-clear]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/set_override`, preset: "off" }, this.H.t("Vorgabe aufgehoben"))));
    if (this._tab !== "automations") return;
    const snap = this._snap;
    const saveAll = async (rules, msg) => {
      const ok = await this._ws({ type: `${D}/save_rules`, rules }, msg);
      if (ok) { this._ruleEdit = null; this._rulesDraft = null; this._formDirty = false; this._render(); }
      return ok;
    };
    const startEdit = (draft, idx, isNew) => { this._rulesDraft = draft; this._ruleEdit = idx; this._ruleNew = isNew; this._formDirty = true; this._render(); };
    root.querySelector("[data-ov-set]")?.addEventListener("click", () => this._ws({ type: `${D}/set_override`, preset: root.querySelector("[data-ov-preset]").value, minutes: Number(root.querySelector("[data-ov-min]").value) }, this.H.t("Vorgabe gesetzt")));
    root.querySelectorAll("[data-rule-toggle]").forEach((c) => (c.onchange = () => { const rules = structuredClone(snap.rules); rules[Number(c.dataset.ruleToggle)].enabled = c.checked; saveAll(rules); }));
    root.querySelectorAll("[data-rule-run]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/run_rule`, rule_id: b.dataset.ruleRun }, this.H.t("Regel ausgeführt"))));
    root.querySelectorAll("[data-rule-del]").forEach((b) => (b.onclick = () => { const rules = structuredClone(snap.rules); rules.splice(Number(b.dataset.ruleDel), 1); saveAll(rules, this.H.t("Regel gelöscht")); }));
    root.querySelectorAll("[data-rule-edit]").forEach((b) => (b.onclick = () => startEdit(structuredClone(snap.rules), Number(b.dataset.ruleEdit), false)));
    root.querySelectorAll("[data-rule-tpl]").forEach((b) => (b.onclick = () => { const tpl = structuredClone(this._ruleTemplates()[Number(b.dataset.ruleTpl)][1]); tpl.name = this.H.t(tpl.name); const d = [...structuredClone(snap.rules || []), { enabled: true, conditions: [], ...tpl }]; startEdit(d, d.length - 1, true); }));
    root.querySelector("[data-rule-add]")?.addEventListener("click", () => { const d = [...structuredClone(snap.rules || []), { name: "", enabled: true, trigger: { type: "time", at: "06:00", days: [] }, conditions: [], actions: [{ type: "override", preset: "komfort", minutes: 0 }] }]; startEdit(d, d.length - 1, true); });
    if (this._ruleEdit == null || !this._rulesDraft) return;
    const r = this._rulesDraft[this._ruleEdit];
    const { T, C, A } = this._ruleDefs();
    const setPath = (path, value) => { const ks = path.split("."); let o = r; while (ks.length > 1) o = o[ks.shift()]; o[ks[0]] = value; };
    const getPath = (path) => path.split(".").reduce((o, k) => o?.[k], r);
    root.querySelectorAll("[data-rf]").forEach((el) => {
      el[el.tagName === "INPUT" && el.type !== "checkbox" ? "oninput" : "onchange"] = () => {
        const k = el.dataset.kind;
        let v = el.value;
        if (k === "bool") v = el.checked;
        else if (["temp", "minutes", "minutes0"].includes(k)) v = v === "" ? null : Number(v);
        else if (k === "temp_opt") v = v === "" ? null : Number(v);
        setPath(el.dataset.rf, v);
      };
    });
    root.querySelectorAll("[data-rf-day]").forEach((el) => (el.onchange = () => {
      const path = el.dataset.rfDay;
      const days = [...root.querySelectorAll(`[data-rf-day="${path}"]`)].filter((x) => x.checked).map((x) => x.value);
      setPath(path, days.length === 7 ? [] : days);
      el.closest(".day")?.classList.toggle("on", el.checked);
    }));
    const defaults = (kind) => ({ time: "06:00", temp: 18, minutes: 60, minutes0: 0, area: snap.areas[0]?.area_id || "", area_any: "", entity: "", text: "on", days: [], preset: "eco", profile: snap.profiles[0]?.id, gmode: "auto", rmode: "auto", season: "heat", level: "warn", presence: "away", activity: "tv", temp_opt: null })[kind];
    const fill = (obj, defs) => { for (const [k, kind] of defs) if (obj[k] === undefined) obj[k] = defaults(kind); return obj; };
    root.querySelector("[data-rtrig]")?.addEventListener("change", (ev) => { r.trigger = fill({ type: ev.target.value }, T[ev.target.value][2]); this._render(); });
    root.querySelectorAll("[data-radd]").forEach((s) => (s.onchange = () => {
      if (!s.value) return;
      const list = s.dataset.radd;
      const defs = list === "conditions" ? C[s.value][1] : A[s.value][1];
      const item = fill({ type: s.value }, defs);
      if (list === "actions" && s.value === "notify") item.text = "";
      (r[list] = r[list] || []).push(item);
      this._render();
    }));
    root.querySelectorAll("[data-rpart-del]").forEach((b) => (b.onclick = () => { const [list, i] = b.dataset.rpartDel.split("."); r[list].splice(Number(i), 1); this._render(); }));
    root.querySelector("[data-rule-cancel]")?.addEventListener("click", () => { this._ruleEdit = null; this._rulesDraft = null; this._formDirty = false; this._render(); });
    root.querySelector("[data-rule-save]")?.addEventListener("click", () => {
      if (!String(r.name || "").trim()) { this._toast(this.H.t("Bitte der Regel einen Namen geben.")); return; }
      if (!(r.actions || []).length) { this._toast(this.H.t("Bitte mindestens eine Aktion hinzufügen.")); return; }
      if ("entity" in r.trigger && !r.trigger.entity) { this._toast(this.H.t("Bitte eine Entität auswählen.")); return; }
      saveAll(this._rulesDraft, this.H.t("Regel gespeichert"));
    });
    void getPath;
  }

  // ----------------------------------------------------------- Meldungen

  _messages() {
    const H = this.H;
    const snap = this._snap;
    const hass = this._hass;
    const out = [];
    const st = (id) => hass?.states?.[id];
    for (const t of snap.thermostats.filter((x) => x.enabled)) {
      const s = st(t.entity_id);
      const name = this._name(t.entity_id);
      if (!s || ["unavailable", "unknown"].includes(s.state)) out.push({ level: "error", icon: "mdi:lan-disconnect", text: H.t("{n} ist nicht erreichbar", { n: name }), room: t.area_id });
      for (const w of t.windows) if (!st(w) || st(w).state === "unavailable") out.push({ level: "warn", icon: "mdi:window-closed-variant", text: H.t("Fensterkontakt {n} ist offline", { n: st(w)?.attributes?.friendly_name || w }), room: t.area_id });
      if (t.valve_entity && (!st(t.valve_entity) || st(t.valve_entity).state === "unavailable")) out.push({ level: "warn", icon: "mdi:valve-closed", text: H.t("Ventil-Sensor {n} ist offline", { n: t.valve_entity }), room: t.area_id });
      if (t.window_state === "open") out.push({ level: "info", icon: "mdi:window-open-variant", text: H.t("Fenster offen: {n}", { n: name }), room: t.area_id });
    }
    const batt = new Set();
    for (const id of this._deviceEntities(snap.thermostats.filter((x) => x.enabled))) {
      const s = st(id);
      if (s?.attributes?.device_class === "battery" && !batt.has(id)) {
        batt.add(id);
        const n = Number(s.state);
        if ((!Number.isNaN(n) && n < 20) || s.state === "on") out.push({ level: "warn", icon: "mdi:battery-alert-variant-outline", text: H.t("Batterie schwach: {n}", { n: s.attributes.friendly_name || id }) + (Number.isNaN(n) ? "" : ` (${n} %)`) });
      }
    }
    const s = snap.settings;
    for (const c of H.components(snap)) {
      const x = st(c.entity);
      if (!x || ["unavailable", "unknown"].includes(x.state)) { out.push({ level: "warn", icon: "mdi:access-point-network-off", text: H.t("Sensor offline: {n}", { n: x?.attributes?.friendly_name || c.entity }) }); continue; }
      if (c.alarm && H.isOn(hass, c.entity)) out.push({ level: "error", icon: c.icon, text: H.t("Heizungsanlage: {n} gemeldet", { n: H.t(c.name) }) });
      if (c.id === "pressure") { const n = Number(x.state); if (!Number.isNaN(n) && (n < 1 || n > 2.8)) out.push({ level: "warn", icon: "mdi:gauge", text: H.t("Anlagendruck auffällig: {v} bar", { v: H.fmt(n, 1) }) }); }
    }
    for (const k of Object.keys(s).filter((k) => k.startsWith("flow_") && k.endsWith("_entity") && s[k])) {
      const x = st(s[k]);
      if (!x || ["unavailable", "unknown"].includes(x.state)) out.push({ level: "warn", icon: "mdi:access-point-network-off", text: H.t("Sensor offline: {n}", { n: x?.attributes?.friendly_name || s[k] }) });
    }
    for (const [key, r] of Object.entries(snap.rooms)) {
      const mould = mouldInfo(H, r.mould);
      if (mould?.warn) out.push({ level: r.mould.level === "high" ? "warn" : "info", icon: "mdi:water-alert-outline", room: key,
        text: `${H.t(r.mould.level === "high" ? "Schimmelgefahr in {n}" : "Erhöhte Feuchte in {n}", { n: this._areaName(key) })}. ${mould.tips.join(" ")}` });
      if (r.boost) out.push({ level: "info", icon: "mdi:rocket-launch", text: H.t("Boost aktiv: {n}", { n: this._areaName(key) }), room: key });
      if (r.off) out.push({ level: "info", icon: "mdi:power", text: H.t("Raum ausgeschaltet: {n}", { n: this._areaName(key) }), room: key });
    }
    if (snap.global_mode === "manual") out.push({ level: "info", icon: "mdi:hand-back-right", text: H.t("Heating Captain steht global auf Manuell") });
    if (snap.presence?.away) out.push({ level: "info", icon: "mdi:home-export-outline", text: H.t("Niemand zu Hause – Temperaturen abgesenkt") });
    const order = { error: 0, warn: 1, info: 2 };
    return out.sort((a, b) => order[a.level] - order[b.level]);
  }

  _messagesPage() {
    const H = this.H;
    const list = this._messages();
    const lv = { error: ["Fehler", "var(--error-color, #db4437)"], warn: ["Warnung", "#f59e0b"], info: ["Hinweis", "var(--primary-color)"] };
    return `
      <div class="card">
        <div class="h1">Meldungen</div>
        <div class="sub">Aktuelle Warnungen, Fehler und Ereignisse deiner Heizung.</div>
        ${list.length ? `<div class="msgs">${list.map((m) => `
          <div class="msgrow" style="--c:${lv[m.level][1]}">
            <ha-icon icon="${m.icon}"></ha-icon>
            <span class="grow" data-notr>${H.esc(m.text)}</span>
            <span class="badge lvl">${lv[m.level][0]}</span>
            ${m.room ? `<a href="#" class="icon plain" data-goroom="${H.esc(m.room)}" title="Raum öffnen"><ha-icon icon="mdi:chevron-right"></ha-icon></a>` : ""}
          </div>`).join("")}</div>` : `<div class="allgood"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>Alles in Ordnung – keine Meldungen.</span></div>`}
      </div>
      ${this._eventLog()}`;
  }

  _eventLog() {
    const H = this.H;
    const events = (this._snap.events || []).slice().reverse();
    const f = this._evFilter || "all";
    const shown = events.filter((e) => f === "all" || (f === "open" ? !e.ack && e.level !== "info" : e.level === f));
    const lv = { error: ["Fehler", "var(--error-color, #db4437)", "mdi:alert-circle-outline"], warn: ["Warnung", "#f59e0b", "mdi:alert-outline"], info: ["Hinweis", "var(--primary-color)", "mdi:information-outline"] };
    const loc = H.lang() === "en" ? "en-GB" : H.lang() === "fr" ? "fr-FR" : "de-DE";
    const src = (s) => (s?.startsWith("rule:") ? H.t("Regel") : { device: H.t("Gerät"), user: H.t("Benutzer"), system: H.t("System") }[s] || "");
    const open = events.filter((e) => !e.ack && e.level !== "info").length;
    return `<div class="card">
      <div class="row wrap gap"><div class="grow"><div class="h2"><ha-icon icon="mdi:history"></ha-icon>Ereignisprotokoll</div>
        <div class="sub">Was Heating Captain zuletzt getan oder bemerkt hat. Warnungen und Fehler bleiben offen, bis du sie bestätigst.</div></div>
        <div class="hc-seg">${[["all", "Alle"], ["open", "Offen"], ["warn", "Warnungen"], ["error", "Fehler"]].map(([k, l]) => `<button class="${f === k ? "on" : ""}" data-ev-filter="${k}">${l}</button>`).join("")}</div></div>
      ${shown.length ? `<div class="msgs section">${shown.slice(0, 100).map((e) => `
        <div class="msgrow ev ${e.ack ? "ack" : ""}" style="--c:${lv[e.level][1]}">
          <ha-icon icon="${lv[e.level][2]}"></ha-icon>
          <span class="ts" data-notr>${new Date(e.ts).toLocaleString(loc, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
          <span class="grow" data-notr>${H.esc(H.t(e.text))}</span>
          <span class="sub">${src(e.source)}</span>
          ${!e.ack ? `<button class="btn small" data-ev-ack="${H.esc(e.id)}">Bestätigen</button>` : `<span class="badge lvl">${lv[e.level][0]}</span>`}
        </div>`).join("")}</div>` : `<div class="sub section">Keine Einträge.</div>`}
      <div class="row wrap gap section"><span class="grow"></span>
        ${open ? `<button class="btn" data-ev-ackall><ha-icon icon="mdi:check-all"></ha-icon>Alle bestätigen</button>` : ""}
        ${events.length ? `<button class="btn" data-ev-clear><ha-icon icon="mdi:delete-sweep-outline"></ha-icon>Protokoll leeren</button>` : ""}
      </div>
    </div>`;
  }

  _bindMessages(root) {
    if (this._tab !== "messages") return;
    const D = this.H.DOMAIN;
    root.querySelectorAll("[data-ev-filter]").forEach((b) => (b.onclick = () => { this._evFilter = b.dataset.evFilter; this._render(); }));
    root.querySelectorAll("[data-ev-ack]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/ack_events`, ids: [b.dataset.evAck] })));
    root.querySelector("[data-ev-ackall]")?.addEventListener("click", () => this._ws({ type: `${D}/ack_events` }, this.H.t("Alle bestätigt")));
    root.querySelector("[data-ev-clear]")?.addEventListener("click", () => this._ws({ type: `${D}/clear_events` }, this.H.t("Protokoll geleert")));
  }

  // ------------------------------------------------ Benutzer & Benachrichtigungen (1.8)

  _role() {
    const u = this._hass?.user;
    if (!u) return "admin";
    if (u.is_owner) return "admin";
    if (this._snap?.role) return this._snap.role;
    const e = (this._snap?.users || []).find((x) => x.id === u.id);
    return e?.role || (u.is_admin ? "admin" : "user");
  }

  _settingsUsers() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const canRoles = !!this._hass?.user?.is_admin;
    const roles = [["admin", "Administrator"], ["user", "Benutzer"], ["readonly", "Nur-Lesen"]];
    const notify = Object.keys(this._hass?.services?.notify || {}).map((n) => `notify.${n}`).sort();
    if (s.notify_service && !notify.includes(s.notify_service)) notify.unshift(s.notify_service);
    const levels = new Set(s.notify_levels || []);
    return `<div class="card">
      <div class="h2"><ha-icon icon="mdi:account-key-outline"></ha-icon>Benutzer und Rollen</div>
      <div class="sub">Administratoren dürfen alles einstellen. Benutzer dürfen bedienen (Temperatur, Betrieb, Profil, Boost), aber keine Einstellungen ändern. Nur-Lesen darf nur ansehen. Die Rollen gelten in Heating Captain; Home-Assistant-Rechte bleiben unverändert.</div>
      <table class="utable section"><tr><th>Name</th><th>Home Assistant</th><th>Rolle in Heating Captain</th></tr>
      ${(snap.users || []).map((u) => `<tr><td data-notr>${H.esc(u.name)}</td><td>${u.is_owner ? H.t("Eigentümer") : u.is_admin ? H.t("Administrator") : H.t("Benutzer")}</td>
        <td><select data-urole="${H.esc(u.id)}" ${u.is_owner || !canRoles ? "disabled" : ""}>${roles.map(([k, l]) => `<option value="${k}" ${u.role === k ? "selected" : ""}>${H.t(l)}</option>`).join("")}</select></td></tr>`).join("")}
      </table>
      ${canRoles ? `<div class="row section"><span class="grow"></span><button class="btn primary" data-users-save>Rollen speichern</button></div>` : `<div class="sub section">Rollen kann nur ein Home-Assistant-Administrator vergeben.</div>`}
    </div>
    <div class="card">
      <div class="h2"><ha-icon icon="mdi:bell-ring-outline"></ha-icon>Benachrichtigungen</div>
      <div class="sub">Heating Captain kann Meldungen per Push (Companion-App) oder E-Mail weitergeben. Dafür nutzt es einen Benachrichtigungsdienst von Home Assistant.</div>
      <div class="row wrap gap section">
        <label class="field">Dienst<select data-nset="notify_service"><option value="">– keine Benachrichtigung –</option>${notify.map((n) => `<option value="${H.esc(n)}" ${s.notify_service === n ? "selected" : ""} data-notr>${H.esc(n)}</option>`).join("")}</select></label>
        <span class="field">Senden bei<span class="row gap">${[["error", "Fehler"], ["warn", "Warnungen"], ["info", "Hinweisen"]].map(([k, l]) => `<label class="check"><input type="checkbox" data-nlevel="${k}" ${levels.has(k) ? "checked" : ""}><span>${l}</span></label>`).join("")}</span></span>
        <label class="check"><input type="checkbox" data-nset="notify_persistent" ${s.notify_persistent ? "checked" : ""}><span>Zusätzlich als Benachrichtigung in Home Assistant</span></label>
      </div>
      <div class="row section"><span class="grow"></span><button class="btn primary" data-notify-save>Speichern</button></div>
    </div>`;
  }

  _bindUsers(root) {
    if (this._tab !== "settings" || this._stab !== "users") return;
    const D = this.H.DOMAIN;
    root.querySelectorAll("[data-urole],[data-nset],[data-nlevel]").forEach((el) => el.addEventListener("change", () => (this._formDirty = true)));
    root.querySelector("[data-users-save]")?.addEventListener("click", async () => {
      const roles = {};
      root.querySelectorAll("[data-urole]").forEach((s) => { if (!s.disabled) roles[s.dataset.urole] = s.value; });
      if (await this._ws({ type: `${D}/save_users`, roles }, this.H.t("Rollen gespeichert"))) this._formDirty = false;
    });
    root.querySelector("[data-notify-save]")?.addEventListener("click", async () => {
      const settings = {
        notify_service: root.querySelector('[data-nset="notify_service"]').value,
        notify_persistent: root.querySelector('[data-nset="notify_persistent"]').checked,
        notify_levels: [...root.querySelectorAll("[data-nlevel]")].filter((c) => c.checked).map((c) => c.dataset.nlevel),
      };
      if (await this._ws({ type: `${D}/save_settings`, settings }, this.H.t("Gespeichert"))) this._formDirty = false;
    });
  }


  // ------------------------------------------------------------------- editor

  _editor() {
    const H = this.H;
    const ed = this._ed;
    const snap = this._snap;
    const week = ed.drafts[ed.profile] || {};
    const profTabs = snap.profiles.map((p) => `<button class="hc-chip ${p.id === ed.profile ? "on" : ""}" data-ed-profile="${H.esc(p.id)}"><ha-icon icon="${H.esc(p.icon || "mdi:thermometer")}"></ha-icon>${H.esc(p.name)}${ed.dirty.has(p.id) ? " •" : ""}</button>`).join("");
    const weekRows = H.DAYS.map((d) => `
      <div class="weekrow ${d === ed.day ? "on" : ""}" data-ed-day="${d}">
        <span class="dl">${H.DAY_LABELS[d]}</span>${H.stripSvg(week, d, { height: 14 })}<span class="pc">${(week[d] || []).length}</span>
      </div>`).join("");
    const pts = week[ed.day] || [];
    const rows = pts.map((p, i) => `
      <div class="ptrow ${ed.sel === i ? "on" : ""}" data-pt-row="${i}">
        <input type="time" step="900" value="${p.time}" data-pt-time="${i}">
        <input type="number" step="${snap.settings.step}" min="${snap.settings.min_temp}" max="${snap.settings.max_temp}" value="${p.temp}" data-pt-temp="${i}"><span>°C</span>
        <span class="swatch" style="background:${H.color(p.temp)}"></span>
        <button class="icon" data-pt-del="${i}" title="Schaltpunkt löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>`).join("");
    const others = snap.thermostats.filter((t) => t.entity_id !== ed.entity_id);
    return `
      <div class="card editor">
        <div class="row wrap gap">
          <div class="grow"><div class="h1">Heizkurve · ${H.esc(this._name(ed.entity_id))}</div>
          <div class="sub">Punkte ziehen (15-Minuten- und ${H.fmt(snap.settings.step)}°-Raster), in die Fläche klicken für einen neuen Schaltpunkt.</div></div>
          <button class="btn" data-ed-discard ${ed.dirty.size ? "" : "disabled"}>Verwerfen</button>
          <button class="btn primary" data-ed-save ${ed.dirty.size ? "" : "disabled"}><ha-icon icon="mdi:content-save"></ha-icon>Speichern</button>
        </div>
        <div class="row wrap gap section"><span class="lbl">Profil</span>${profTabs}</div>
        <div class="grid2">
          <div class="week">${weekRows}<div class="hc-axis"><span></span><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div></div>
          <div>
            <div class="h2">${H.DAY_NAMES[ed.day]}</div>
            <div class="chartwrap">${this._chartSvg(week, ed.day)}</div>
          </div>
        </div>
        <div class="grid2 section">
          <div>
            <div class="h3">Schaltpunkte ${H.DAY_NAMES[ed.day]}</div>
            <div class="pts">${rows || `<div class="sub">Keine Schaltpunkte – es gilt die Temperatur vom Vortag.</div>`}</div>
            ${pts.length ? `<div class="row wrap gap small presetpick"><span class="lbl">${ed.sel != null && pts[ed.sel] ? H.t("Profil für {time}:", { time: pts[ed.sel].time }) : H.t("Schaltpunkt wählen, dann Profil:")}</span>${[["komfort", "Komfort"], ["normal", "Normal"], ["eco", "Eco"], ["nacht", "Nacht"], ["away", "Abwesenheit"], ["frost", "Frostschutz"]].map(([id, label]) => `<button class="hc-chip" data-pt-preset="${id}" ${ed.sel == null ? "disabled" : ""} style="--c:${H.color(this._presets()[id])}"><span>${label}</span> <b data-notr>${H.fmt(this._presets()[id])}°</b></button>`).join("")}</div>` : ""}
            <button class="btn" data-pt-add><ha-icon icon="mdi:plus"></ha-icon>Schaltpunkt hinzufügen</button>
          </div>
          <div>
            <div class="h3">${H.DAY_NAMES[ed.day]} kopieren nach</div>
            <div class="row wrap gap">${H.DAYS.filter((d) => d !== ed.day).map((d) => `<label class="check"><input type="checkbox" data-copy-day="${d}" ${ed.copyDays.has(d) ? "checked" : ""}>${H.DAY_LABELS[d]}</label>`).join("")}</div>
            <div class="row wrap gap small">
              <button class="btn" data-copy-preset="work">Mo–Fr</button><button class="btn" data-copy-preset="weekend">Sa–So</button><button class="btn" data-copy-preset="all">Alle</button>
              <button class="btn primary" data-copy-days ${ed.copyDays.size ? "" : "disabled"}>Übernehmen</button>
            </div>
            ${others.length ? `
            <div class="h3" style="margin-top:14px">Zeitplan auf andere Thermostate übertragen</div>
            <div class="row wrap gap">${others.map((t) => `<label class="check"><input type="checkbox" data-copy-target="${H.esc(t.entity_id)}" ${ed.copyTargets.has(t.entity_id) ? "checked" : ""}>${H.esc(this._name(t.entity_id))}</label>`).join("")}</div>
            <div class="row wrap gap small">
              <label class="check"><input type="checkbox" data-copy-allprof ${ed.copyAllProfiles ? "checked" : ""}>alle Profile (sonst nur „${H.esc(this._profileName(ed.profile))}“)</label>
              <button class="btn primary" data-copy-therms ${ed.copyTargets.size ? "" : "disabled"}>Übertragen</button>
            </div>` : ""}
          </div>
        </div>
      </div>`;
  }

  _range(week) {
    const s = this._snap.settings;
    const temps = Object.values(week).flat().map((p) => p.temp);
    const lo = Math.max(s.min_temp, Math.floor(Math.min(12, ...temps) - 1));
    const hi = Math.min(s.max_temp, Math.ceil(Math.max(25, ...temps) + 1));
    return [lo, hi];
  }

  _chartSvg(week, day) {
    const H = this.H;
    const ed = this._ed;
    const [lo, hi] = ed.range && !this._drag ? (ed.range = this._range(week)) : ed.range || (ed.range = this._range(week));
    const { w, h, l, r, t, b } = chartDims();
    const X = (m) => l + (m / 1440) * (w - l - r);
    const Y = (temp) => t + (1 - (temp - lo) / (hi - lo)) * (h - t - b);
    const segs = H.daySegments(week, day);
    let grid = "";
    for (let hr = 0; hr <= 24; hr += w < 800 ? 3 : 2) grid += `<line x1="${X(hr * 60)}" x2="${X(hr * 60)}" y1="${t}" y2="${h - b}" class="g${hr % 6 ? "" : " major"}"/><text x="${X(hr * 60)}" y="${h - 10}" class="ax" text-anchor="middle">${hr}</text>`;
    const stepT = hi - lo > 14 ? 4 : 2;
    for (let v = Math.ceil(lo / stepT) * stepT; v <= hi; v += stepT) grid += `<line x1="${l}" x2="${w - r}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${l - 8}" y="${Y(v) + 4}" class="ax" text-anchor="end">${v}°</text>`;
    let path = "";
    let area = "";
    let bars = "";
    segs.forEach((s, i) => {
      if (s.temp === null || s.temp === undefined) return;
      const x1 = X(s.from), x2 = X(s.to), y = Y(s.temp);
      path += `${i === 0 || segs[i - 1].temp == null ? "M" : "L"}${x1},${y} L${x2},${y} `;
      area += `<rect x="${x1}" y="${y}" width="${x2 - x1}" height="${h - b - y}" fill="${H.color(s.temp)}" opacity="0.22"/>`;
      bars += `<rect x="${x1}" y="${h - b - 6}" width="${x2 - x1}" height="6" fill="${H.color(s.temp)}"/>`;
    });
    const pts = (week[day] || []).map((p, i) => {
      const x = X(H.min(p.time)), y = Y(p.temp);
      return `<g class="pt ${ed.sel === i ? "sel" : ""}" data-pt="${i}">
        <circle cx="${x}" cy="${y}" r="16" class="hit"/>
        <circle cx="${x}" cy="${y}" r="8" fill="${H.color(p.temp)}" class="dot"/>
        <text x="${x}" y="${y - 14}" text-anchor="middle" class="lab">${H.fmt(p.temp)}°</text>
        <text x="${x}" y="${y + 26}" text-anchor="middle" class="lab small">${p.time}</text>
      </g>`;
    }).join("");
    const now = new Date();
    const nowLine = day === H.dayKey(now) ? `<line x1="${X(now.getHours() * 60 + now.getMinutes())}" x2="${X(now.getHours() * 60 + now.getMinutes())}" y1="${t}" y2="${h - b}" class="now"/>` : "";
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" data-chart>
      <rect x="${l}" y="${t}" width="${w - l - r}" height="${h - t - b}" class="bg" data-chart-bg/>
      ${grid}${area}${bars}${nowLine}
      <path d="${path}" class="curve"/>
      ${pts}
    </svg>`;
  }

  _svgPoint(svg, ev) {
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }

  _fromSvg(p) {
    const { w, h, l, r, t, b } = chartDims();
    const [lo, hi] = this._ed.range;
    const s = this._snap.settings;
    let m = ((p.x - l) / (w - l - r)) * 1440;
    m = Math.max(0, Math.min(1440 - SNAP_MIN, Math.round(m / SNAP_MIN) * SNAP_MIN));
    let temp = lo + (1 - (p.y - t) / (h - t - b)) * (hi - lo);
    temp = Math.max(s.min_temp, Math.min(s.max_temp, Math.round(temp / s.step) * s.step));
    return { m, temp: Math.round(temp * 100) / 100 };
  }

  _dayPoints() {
    const ed = this._ed;
    const week = ed.drafts[ed.profile] || (ed.drafts[ed.profile] = {});
    return week[ed.day] || (week[ed.day] = []);
  }

  _markDirty() {
    this._ed.dirty.add(this._ed.profile);
  }

  _sortDay(keepIndex) {
    const H = this.H;
    const pts = this._dayPoints();
    const sel = keepIndex != null ? pts[keepIndex] : null;
    pts.sort((a, b) => H.min(a.time) - H.min(b.time));
    // drop duplicates (same time): keep the later-edited one
    for (let i = pts.length - 1; i > 0; i--) if (pts[i].time === pts[i - 1].time) pts.splice(pts[i] === sel ? i - 1 : i, 1);
    this._ed.sel = sel ? pts.indexOf(sel) : null;
  }

  _redrawChart() {
    const wrap = this.shadowRoot.querySelector(".chartwrap");
    if (!wrap) return;
    wrap.innerHTML = this._chartSvg(this._ed.drafts[this._ed.profile] || {}, this._ed.day);
    this._bindChart();
  }

  _bindChart() {
    const svg = this.shadowRoot.querySelector("svg[data-chart]");
    if (!svg) return;
    svg.addEventListener("pointerdown", (ev) => {
      const g = ev.target.closest?.("g.pt");
      const H = this.H;
      if (g) {
        const i = Number(g.dataset.pt);
        const pts = this._dayPoints();
        const prev = i > 0 ? H.min(pts[i - 1].time) + SNAP_MIN : 0;
        const next = i < pts.length - 1 ? H.min(pts[i + 1].time) - SNAP_MIN : 1440 - SNAP_MIN;
        this._drag = { i, prev, next, moved: false };
        this._ed.sel = i;
        svg.setPointerCapture(ev.pointerId);
        ev.preventDefault();
        return;
      }
      if (ev.target.dataset && "chartBg" in ev.target.dataset) {
        const { m, temp } = this._fromSvg(this._svgPoint(svg, ev));
        const pts = this._dayPoints();
        if (pts.length >= 24) return this._toast(this.H.t("Maximal 24 Schaltpunkte pro Tag."));
        const time = H.time(m);
        const existing = pts.findIndex((p) => p.time === time);
        if (existing >= 0) pts[existing].temp = temp;
        else pts.push({ time, temp });
        this._sortDay(existing >= 0 ? existing : pts.length - 1);
        this._markDirty();
        this._render();
      }
    });
    svg.addEventListener("pointermove", (ev) => {
      if (!this._drag) return;
      const { m, temp } = this._fromSvg(this._svgPoint(svg, ev));
      const p = this._dayPoints()[this._drag.i];
      const mm = Math.max(this._drag.prev, Math.min(this._drag.next, m));
      const t = this.H.time(mm);
      if (p.time !== t || p.temp !== temp) {
        p.time = t;
        p.temp = temp;
        this._drag.moved = true;
        this._markDirty();
        this._redrawChart();
      }
    });
    const end = () => {
      if (!this._drag) return;
      this._drag = null;
      this._render();
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
  }

  async _saveEditor() {
    const ed = this._ed;
    const schedules = {};
    for (const pid of ed.dirty) schedules[pid] = ed.drafts[pid];
    const ok = await this._ws({ type: `${this.H.DOMAIN}/save_thermostat`, entity_id: ed.entity_id, schedules }, this.H.t("Zeitplan gespeichert"));
    if (ok && this._ed) {
      this._ed.dirty.clear();
      this._ed.drafts = structuredClone(this._ed.therm.schedules);
      this._render();
    }
  }

  // ----------------------------------------------------------------- profiles

  _profiles() {
    const H = this.H;
    const snap = this._snap;
    return `
      <div class="card">
        <div class="h1">Profile</div>
        <div class="sub">Jedes Profil hat für jedes Thermostat einen eigenen Wochenplan. Das aktive Profil gilt für alle Räume, außer ein Raum hat ein eigenes Profil gewählt. Profilwechsel per Automation: Entität <span class="mono" data-notr>${H.esc(this._hcEntity("profile", "select.heating_captain_profil"))}</span> oder Aktion <span class="mono">heating_captain.set_profile</span>.</div>
      </div>
      ${snap.profiles.map((p) => `
      <div class="card row wrap gap">
        <ha-icon icon="${H.esc(p.icon || "mdi:thermometer")}"></ha-icon>
        <label class="field">Name<input type="text" value="${H.esc(p.name)}" data-prof-name="${H.esc(p.id)}"></label>
        <label class="field">Symbol<input type="text" value="${H.esc(p.icon || "")}" placeholder="mdi:sofa" data-prof-icon="${H.esc(p.id)}"></label>
        <button class="btn" data-prof-save="${H.esc(p.id)}">Umbenennen</button>
        <span class="grow"></span>
        ${p.id === snap.active_profile ? `<span class="badge">aktiv</span>` : `<button class="btn primary" data-action="profile" data-profile="${H.esc(p.id)}">Aktivieren</button>`}
        <button class="icon" data-prof-del="${H.esc(p.id)}" ${snap.profiles.length < 2 ? "disabled" : ""} title="Profil löschen"><ha-icon icon="mdi:delete-outline"></ha-icon></button>
      </div>`).join("")}
      <div class="card row wrap gap">
        <ha-icon icon="mdi:plus-circle-outline"></ha-icon>
        <label class="field">Neues Profil<input type="text" placeholder="z. B. Gäste" data-new-name></label>
        <label class="field">Symbol<input type="text" placeholder="mdi:account-group" data-new-icon></label>
        <label class="field">Zeitpläne kopieren von<select data-new-copy>${snap.profiles.map((p) => `<option value="${H.esc(p.id)}">${H.esc(p.name)}</option>`).join("")}</select></label>
        <button class="btn primary" data-new-save>Anlegen</button>
      </div>`;
  }

  // ---------------------------------------------------------------- dashboard

  _dashDraft() {
    if (!this._dash) {
      const H = this.H;
      const d = this._snap.settings.dashboard || {};
      this._dash = {
        items: d.items && d.items.length ? [...d.items] : H.defaultLayout(this._snap, this._hass),
        hidden_rooms: [...(d.hidden_rooms || [])],
        columns: d.columns || "auto",
        compact: !!d.compact,
        show_curve: d.show_curve !== false,
        zones_side_by_side: d.zones_side_by_side !== false,
        dirty: false,
      };
    }
    return this._dash;
  }

  /** Look of the start page and the card: design, colours and pictures (moved here from General in 1.2). */
  _designCards() {
    const theme = this._snap.settings.theme || "anthracite";
    return `
      ${this._imagesCard()}
      <div class="card">
        <div class="h1">Design</div>
        <div class="sub">Gilt für die Heating-Captain-Seite und die Dashboard-Karte.</div>
        <div class="row wrap gap section">
          <label class="field">Darstellung
            <select data-theme>
              <option value="anthracite" ${theme === "anthracite" ? "selected" : ""}>Anthrazit (dunkel)</option>
              <option value="ha" ${theme === "ha" ? "selected" : ""}>Wie Home Assistant (Theme übernehmen)</option>
            </select></label>
        </div>
        ${this._colorsBlock()}
      </div>
`;
  }

  _dashboard() {
    const H = this.H;
    const snap = this._snap;
    const dd = this._dashDraft();
    const cat = H.layoutCatalog(snap, this._hass);
    const byId = Object.fromEntries(cat.map((c) => [c.id, c]));
    const shown = dd.items.filter((id) => byId[id]);
    const avail = cat.filter((c) => !shown.includes(c.id));
    const row = (c, i) => `
      <div class="dl-row" data-dl-id="${H.esc(c.id)}">
        <span class="dl-handle" title="Ziehen zum Verschieben"><ha-icon icon="mdi:drag"></ha-icon></span>
        <ha-icon icon="${H.esc(c.icon)}"></ha-icon>
        <span class="grow"${c.zone || c.single ? " data-notr" : ""}>${H.esc(c.name)}</span>
        <span class="dl-kind">${c.single ? "Raum" : c.zone ? "Bereich" : ""}</span>
        <button class="icon plain" data-dl-move="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} title="Nach oben"><ha-icon icon="mdi:chevron-up"></ha-icon></button>
        <button class="icon plain" data-dl-move="${i}" data-dir="1" ${i === shown.length - 1 ? "disabled" : ""} title="Nach unten"><ha-icon icon="mdi:chevron-down"></ha-icon></button>
        <button class="icon" data-dl-del="${H.esc(c.id)}" title="Ausblenden"><ha-icon icon="mdi:eye-off-outline"></ha-icon></button>
      </div>`;
    const rooms = H.rooms(snap, this._hass);
    const hidden = new Set(dd.hidden_rooms);
    const zoneRooms = [...snap.zones.map((z) => ({ name: z.name, rooms: rooms.filter((r) => z.areas.includes(r.key)) })), { name: H.t("Weitere Räume"), rooms: rooms.filter((r) => !snap.zones.some((z) => z.areas.includes(r.key))) }].filter((g) => g.rooms.length);
    const previewSnap = { ...snap, settings: { ...snap.settings, dashboard: { ...dd, items: shown } } };
    return `
      <div class="card homec">
        <div class="row wrap gap"><div class="grow"><div class="h1">Startseite gestalten</div>
          <div class="sub">Stelle die Heating-Captain-Startseite wie in einem Editor zusammen: Überschrift und Untertitel frei eintragen, Bild im Kopfbereich wählen (Haus, Wohnung, eigenes Foto oder keins), Widgets per Drag and Drop anordnen, vergrößern, verkleinern, minimieren oder entfernen. Beim Temperaturverlauf und den Kennzahlen wählst du selbst, welche Werte erscheinen. Notizen und Listen mit beliebigen Werten aus Home Assistant kannst du ergänzen.</div></div>
          <button class="btn primary" data-home-edit><ha-icon icon="mdi:view-dashboard-edit-outline"></ha-icon><span>Editor öffnen</span></button></div>
        <div class="sub small section">${this.H.t("{n} Widgets auf der Startseite", { n: this._homeWidgets().length })}</div>
      </div>
      ${this._designCards()}
      <div class="dash-grid">
        <div class="card">
          <div class="row gap"><div class="grow"><div class="h1">Dashboard-Karte gestalten</div>
            <div class="sub">Lege fest, was die Heating-Captain-Karte zeigt. Mit der Maus (oder dem Finger) am Griff <ha-icon icon="mdi:drag" class="inl"></ha-icon> verschieben.</div></div></div>
          <div class="h3 section">Angezeigt</div>
          <div class="dl-list" data-dl-list>${shown.map((id, i) => row(byId[id], i)).join("") || `<div class="sub">Nichts ausgewählt.</div>`}</div>
          <div class="h3 section">Verfügbar</div>
          <div class="dl-avail">${avail.map((c) => `<button class="hc-chip" data-dl-add="${H.esc(c.id)}"><ha-icon icon="mdi:plus"></ha-icon><span${c.zone || c.single ? " data-notr" : ""}>${H.esc(c.name)}</span></button>`).join("") || `<span class="sub">Alles ist bereits angezeigt.</span>`}</div>
          <div class="sub small">Tipp: Einzelne Räume kannst du zusätzlich als eigene Kachel hinzufügen, z. B. das Bad ganz oben.</div>
        </div>
        <div class="card">
          <div class="h2"><ha-icon icon="mdi:palette-outline"></ha-icon>Darstellung</div>
          <div class="row wrap gap section">
            <label class="field">Spalten je Bereich<select data-dl-opt="columns">${["auto", "1", "2", "3", "4", "5", "6"].map((v) => `<option value="${v}" ${String(dd.columns) === v ? "selected" : ""}>${v === "auto" ? H.t("automatisch") : v}</option>`).join("")}</select></label>
          </div>
          <label class="check block"><input type="checkbox" data-dl-opt="zones_side_by_side" ${dd.zones_side_by_side ? "checked" : ""}><span><b>Bereiche nebeneinander</b><br><span class="sub">Spart Platz auf dem Tablet. Aus: jeder Bereich in voller Breite untereinander.</span></span></label>
          <label class="check block"><input type="checkbox" data-dl-opt="compact" ${dd.compact ? "checked" : ""}><span><b>Kompakte Kacheln</b><br><span class="sub">Noch kleiner – für viele Thermostate.</span></span></label>
          <label class="check block"><input type="checkbox" data-dl-opt="show_curve" ${dd.show_curve ? "checked" : ""}><span><b>Heizkurve von heute</b><br><span class="sub">Schmaler Farbbalken unten in jeder Kachel.</span></span></label>
          <div class="h3 section">Räume ausblenden</div>
          ${zoneRooms.map((g) => `<div class="hide-group"><span class="lbl" data-notr>${H.esc(g.name)}</span>${g.rooms.map((r) => `<label class="check"><input type="checkbox" data-dl-room="${H.esc(r.key)}" ${hidden.has(r.key) ? "" : "checked"}><span data-notr>${H.esc(r.name)}</span></label>`).join("")}</div>`).join("")}
          <div class="row gap section">
            <button class="btn primary" data-dl-save ${dd.dirty ? "" : "disabled"}><ha-icon icon="mdi:content-save"></ha-icon>Speichern</button>
            <button class="btn" data-dl-reset><ha-icon icon="mdi:restore"></ha-icon>Standard</button>
            ${dd.dirty ? `<span class="offs">Nicht gespeichert</span>` : ""}
          </div>
        </div>
      </div>
      <div class="h2 section">Vorschau</div>
      <div class="preview-box"><div class="hc-stack">${H.layoutHtml(previewSnap, this._hass, { title: "Heizung", onImage: () => this._render() })}</div></div>
      <details class="card soft section">
        <summary class="h2">Karte ins Dashboard einfügen</summary>
        <div class="steps">
          <div><span>1</span>Dashboard öffnen und oben rechts auf <b>Bearbeiten</b> (Stift) tippen.</div>
          <div><span>2</span><b>Karte hinzufügen</b> wählen und nach <b>„Heating Captain“</b> suchen.</div>
          <div><span>3</span>Fertig – die Karte zeigt genau das, was du hier eingestellt hast. Änderungen hier erscheinen sofort auf allen Tablets.</div>
        </div>
        <pre>type: custom:heating-captain-card</pre>
        <div class="sub">Am besten in einer Ansicht vom Typ „Panel“ (eine Karte, volle Breite). Für ein einzelnes Tablet kannst du die Karte trotzdem auf einen Bereich oder eine Etage beschränken: <span class="mono" data-notr>zone: ${H.esc(snap.zones[0]?.id || "wohnbereich")}</span> oder <span class="mono" data-notr>floor: ${H.esc(snap.floors[0]?.floor_id || "erdgeschoss")}</span>.</div>
      </details>`;
  }

  _bindDashboard() {
    const root = this.shadowRoot;
    const dd = this._dash;
    if (!dd || this._tab !== "settings" || this._stab !== "dashboard") return;
    const D = this.H.DOMAIN;
    const change = () => { dd.dirty = true; this._render(); };
    const cat = new Set(this.H.layoutCatalog(this._snap, this._hass).map((c) => c.id));
    dd.items = dd.items.filter((id) => cat.has(id));
    root.querySelectorAll("[data-dl-add]").forEach((b) => (b.onclick = () => { dd.items.push(b.dataset.dlAdd); change(); }));
    root.querySelectorAll("[data-dl-del]").forEach((b) => (b.onclick = () => { dd.items = dd.items.filter((x) => x !== b.dataset.dlDel); change(); }));
    root.querySelectorAll("[data-dl-move]").forEach((b) => (b.onclick = () => {
      const i = Number(b.dataset.dlMove), j = i + Number(b.dataset.dir);
      if (j < 0 || j >= dd.items.length) return;
      [dd.items[i], dd.items[j]] = [dd.items[j], dd.items[i]]; change();
    }));
    root.querySelectorAll("[data-dl-opt]").forEach((c) => (c.onchange = () => { dd[c.dataset.dlOpt] = c.type === "checkbox" ? c.checked : c.value; change(); }));
    root.querySelectorAll("[data-dl-room]").forEach((c) => (c.onchange = () => {
      const k = c.dataset.dlRoom;
      dd.hidden_rooms = dd.hidden_rooms.filter((x) => x !== k);
      if (!c.checked) dd.hidden_rooms.push(k);
      change();
    }));
    root.querySelector("[data-dl-reset]")?.addEventListener("click", () => {
      dd.items = this.H.defaultLayout(this._snap, this._hass);
      Object.assign(dd, { hidden_rooms: [], columns: "auto", compact: false, show_curve: true, zones_side_by_side: true });
      change();
    });
    root.querySelector("[data-dl-save]")?.addEventListener("click", async () => {
      const { dirty, ...dashboard } = dd;
      const ok = await this._ws({ type: `${D}/save_settings`, settings: { dashboard } }, this.H.t("Dashboard gespeichert"));
      if (ok) { this._dash = null; this._render(); }
    });
    // drag & drop with mouse, pen or finger
    const list = root.querySelector("[data-dl-list]");
    if (!list) return;
    list.querySelectorAll(".dl-handle").forEach((h) => (h.onpointerdown = (ev) => {
      ev.preventDefault();
      const rowEl = h.closest(".dl-row");
      rowEl.classList.add("dragging");
      this._drag = true;
      const move = (e) => {
        const rows = [...list.querySelectorAll(".dl-row:not(.dragging)")];
        const after = rows.find((r) => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
        if (after) list.insertBefore(rowEl, after); else list.appendChild(rowEl);
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        rowEl.classList.remove("dragging");
        this._drag = false;
        const order = [...list.querySelectorAll(".dl-row")].map((r) => r.dataset.dlId);
        if (order.join("|") !== dd.items.join("|")) { dd.items = order; change(); }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    }));
  }

  // ----------------------------------------------------------------- settings

  _settings() {
    const sub = [
      ["general", "mdi:tune-variant", "Allgemein"],
      ["climate", "mdi:sun-snowflake-variant", "Heizen & Kühlen"],
      ["windows", "mdi:window-open-variant", "Fenster & Türen"],
      ["presence", "mdi:home-account", "Anwesenheit"],
      ["flow", "mdi:water-boiler", "Heizungsanlage"],
      ["care", "mdi:shield-check-outline", "Schutz & Sicherung"],
      ["structure", "mdi:home-group", "Bereiche & Etagen"],
      ["automations", "mdi:robot-outline", "Automatisierungen"],
      ["connect", "mdi:link-variant", "Captain Connect"],
      ["dashboard", "mdi:view-dashboard-edit-outline", "Dashboard"],
      ["users", "mdi:account-key-outline", "Benutzer & Benachrichtigungen"],
    ];
    const cur = SETTINGS_PAGES.includes(this._tab) ? this._tab : this._stab || "general";
    const body = { automations: () => this._automations(), connect: () => this._connectPage(), general: () => this._settingsGeneral(), climate: () => this._settingsClimate(), windows: () => this._settingsWindows(), presence: () => this._settingsPresence(), flow: () => this._settingsFlow(), care: () => carePage(this), structure: () => this._structure(), dashboard: () => this._dashboard(), users: () => this._settingsUsers() }[cur]();
    return `<div class="hc-chips subnav">${sub.map(([id, icon, label]) => `<button class="hc-chip ${cur === id ? "on" : ""}" data-stab="${id}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`).join("")}</div>${body}`;
  }

  /** <option>s for an entity picker. */
  _entityOptions(filter, selected, opts = {}) {
    const H = this.H;
    const list = Object.values(this._hass?.states || {}).filter(filter)
      .map((st) => ({ id: st.entity_id, name: st.attributes?.friendly_name || st.entity_id, pref: opts.prefer ? opts.prefer(st) : true }))
      .sort((a, b) => (a.pref === b.pref ? a.name.localeCompare(b.name) : a.pref ? -1 : 1));
    const opt = (e) => `<option value="${H.esc(e.id)}" ${e.id === selected ? "selected" : ""} data-notr>${H.esc(e.name)} (${H.esc(e.id)})</option>`;
    const missing = selected && !list.some((e) => e.id === selected) ? `<option value="${H.esc(selected)}" selected data-notr>${H.esc(selected)}</option>` : "";
    if (!opts.prefer) return missing + list.map(opt).join("");
    const a = list.filter((e) => e.pref), b = list.filter((e) => !e.pref);
    return missing + (a.length ? `<optgroup label="${H.esc(H.t(opts.preferLabel || "Passend"))}">${a.map(opt).join("")}</optgroup>` : "") + (b.length ? `<optgroup label="${H.esc(H.t("Weitere"))}">${b.map(opt).join("")}</optgroup>` : "");
  }

  _thermLabel(t) {
    const a = this._areaName(t.area_id || "_none"), n = this._name(t.entity_id);
    return a.toLowerCase() === n.toLowerCase() || n.toLowerCase().includes(a.toLowerCase()) ? n : `${a} · ${n}`;
  }

  _settingsClimate() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const both = s.operation === "heat_cool";
    const out = H.outdoor(this._hass, s.outdoor_entity);
    const rows = snap.thermostats.map((t) => `
      <tr class="${t.enabled ? "" : "dim"}">
        <td data-notr>${H.esc(this._thermLabel(t))}</td>
        <td class="num"><input type="checkbox" data-therm-cooling="${H.esc(t.entity_id)}" ${t.cooling ? "checked" : ""}></td>
        <td class="num"><input type="number" min="16" max="32" step="0.5" placeholder="${H.fmt(s.cool_temp)}" value="${t.cool_temp ?? ""}" data-therm-cooltemp="${H.esc(t.entity_id)}" ${t.cooling ? "" : "disabled"}></td>
      </tr>`).join("");
    return `
      <div class="card">
        <div class="h1">Heizen & Kühlen</div>
        <div class="sub">Lege fest, ob deine Anlage nur heizt oder auch kühlen kann (z. B. Wärmepumpe mit Kühlfunktion über Fußboden oder Gebläsekonvektoren).</div>
        <div class="row wrap gap section">
          <label class="check block"><input type="radio" name="op" value="heat" data-set-radio="operation" ${!both ? "checked" : ""}><span><b>Nur Heizen</b><br><span class="sub">Heating Captain sendet ausschließlich Heiz-Solltemperaturen.</span></span></label>
          <label class="check block"><input type="radio" name="op" value="heat_cool" data-set-radio="operation" ${both ? "checked" : ""}><span><b>Heizen und Kühlen</b><br><span class="sub">Zusätzlich Kühlbetrieb für ausgewählte Thermostate.</span></span></label>
        </div>
        ${both ? `
        <div class="h3 section">Betriebsart</div>
        <div class="row wrap gap">
          ${[["heat", "mdi:fire", "Heizen", "Immer Heizbetrieb"], ["cool", "mdi:snowflake", "Kühlen", "Immer Kühlbetrieb"], ["auto", "mdi:sun-snowflake-variant", "Automatisch", "Nach Außentemperatur umschalten"]].map(([v, i, l, d]) => `
            <label class="opt ${s.season === v ? "on" : ""}"><input type="radio" name="season" value="${v}" data-set-radio="season" ${s.season === v ? "checked" : ""}><ha-icon icon="${i}"></ha-icon><span><b>${l}</b><br><span class="sub">${d}</span></span></label>`).join("")}
        </div>
        <div class="row wrap gap section">
          <label class="field">Kühlen ab Außentemperatur °C<input type="number" step="0.5" value="${s.season_cool_above}" data-set-num="season_cool_above"></label>
          <label class="field">Heizen unter Außentemperatur °C<input type="number" step="0.5" value="${s.season_heat_below}" data-set-num="season_heat_below"></label>
          <label class="field">Kühl-Solltemperatur °C<input type="number" min="16" max="32" step="0.5" value="${s.cool_temp}" data-set-num="cool_temp"></label>
        </div>
        <div class="sub small"><span>${out ? H.t("Automatisch: aktuell {t} °C außen.", { t: H.fmt(out.temp) }) : H.t("Automatisch: Bitte unter „Allgemein“ eine Außentemperatur wählen.")}</span> <span>Dazwischen bleibt die zuletzt gewählte Betriebsart (kein ständiges Hin- und Herschalten).</span> <span>Jetzt aktiv:</span> <b>${snap.season === "cool" ? "Kühlen" : "Heizen"}</b></div>` : ""}
        <button class="btn primary section" data-set-save>Speichern</button>
      </div>
      ${both ? `
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:snowflake"></ha-icon>Kühlen je Thermostat</div>
        <div class="sub">Nur angehakte Thermostate werden im Kühlbetrieb auf „Kühlen“ geschaltet – alle anderen werden im Sommer ausgeschaltet bzw. nicht verändert. Leeres Feld = globale Kühl-Solltemperatur.</div>
        <div class="tablewrap"><table class="assign"><tr><th>Thermostat</th><th class="num">Kühlen</th><th class="num">Soll °C</th></tr>${rows}</table></div>
      </div>` : ""}`;
  }

  _sensorChips(list, attr, id) {
    const H = this.H;
    const chips = (list || []).map((e) => {
      const st = this._hass?.states?.[e];
      const open = st && ["on", "open", "opening"].includes(String(st.state));
      return `<span class="schip ${open ? "open" : ""}"><ha-icon icon="${open ? "mdi:window-open-variant" : "mdi:window-closed-variant"}"></ha-icon><span data-notr>${H.esc(this._name(e))}</span><button class="icon" ${attr}-del="${H.esc(id)}" data-entity="${H.esc(e)}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`;
    }).join("");
    const isContact = (st) => ["window", "door", "opening", "garage_door"].includes(st.attributes?.device_class);
    const options = this._entityOptions((st) => st.entity_id.startsWith("binary_sensor.") && !(list || []).includes(st.entity_id), "", { prefer: isContact, preferLabel: "Fenster- und Türkontakte" });
    return `<div class="schips">${chips || `<span class="sub">keine</span>`}
      <select class="addsel" ${attr}-add="${H.esc(id)}"><option value="">+ Sensor hinzufügen …</option>${options}</select></div>`;
  }

  _settingsWindows() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const act = s.window_action;
    const WA = [["", H.t("wie oben (global)")], ["lower", H.t("Absenken")], ["off", H.t("Ausschalten")], ["pause", H.t("Nur pausieren")], ["none", H.t("Nichts tun")]];
    const zones = snap.zones.filter((z) => z.areas.length).map((z) => `
      <div class="srow"><div class="sname"><ha-icon icon="${H.esc(z.icon || "mdi:home-group")}"></ha-icon><b data-notr>${H.esc(z.name)}</b><span class="sub">${z.areas.length === 1 ? H.t("Bereich · 1 Raum") : H.t("Bereich · {n} Räume", { n: z.areas.length })}</span></div>${this._sensorChips(z.windows, "data-zwin", z.id)}
        <label class="wa-zone">Bei offenem Fenster <select data-zone-wa="${H.esc(z.id)}">${WA.map(([v, l]) => `<option value="${v}" ${(z.window_action || "") === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>`).join("");
    const therms = snap.thermostats.map((t) => `
      <div class="srow"><div class="sname"><ha-icon icon="mdi:thermostat"></ha-icon><b data-notr>${H.esc(this._thermLabel(t))}</b>${t.window_state ? `<span class="badge manual">${t.window_state === "open" ? "Fenster offen" : "öffnet …"}</span>` : ""}</div>${this._sensorChips(t.windows, "data-twin", t.entity_id)}</div>`).join("");
    return `
      <div class="card">
        <div class="h1">Fenster & Türen</div>
        <div class="sub">Öffnet ein zugeordneter Kontakt, reagiert Heating Captain nach der Verzögerung. Wird er wieder geschlossen, gilt sofort wieder der Zeitplan.</div>
        <div class="row wrap gap section">
          ${[["lower", "mdi:thermometer-chevron-down", "Absenken", "Auf die Fenster-Temperatur regeln"], ["off", "mdi:power", "Ausschalten", "Thermostat aus (Frostschutz übernimmt das Gerät)"], ["pause", "mdi:hand-back-right", "Nur pausieren", "Wie „Manuell“: nichts mehr senden"], ["none", "mdi:eye-outline", "Nichts tun", "Fenster nur anzeigen, Heizung läuft normal weiter"]].map(([v, i, l, d]) => `
            <label class="opt ${act === v ? "on" : ""}"><input type="radio" name="wa" value="${v}" data-set-radio="window_action" ${act === v ? "checked" : ""}><ha-icon icon="${i}"></ha-icon><span><b>${l}</b><br><span class="sub">${d}</span></span></label>`).join("")}
        </div>
        <div class="row wrap gap section">
          <label class="field">Fenster-Temperatur °C<input type="number" step="0.5" value="${s.window_temp}" data-set-num="window_temp" ${act === "lower" ? "" : "disabled"}></label>
          <label class="field">Verzögerung (Sekunden)<input type="number" min="0" step="10" value="${s.window_delay}" data-set-num="window_delay"></label>
        </div>
        <button class="btn primary section" data-set-save>Speichern</button>
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:home-group"></ha-icon>Sensoren je Bereich</div>
        <div class="sub">Gilt für alle Thermostate im Bereich – z. B. die Terrassentür für den ganzen Wohnbereich.</div>
        ${zones || `<div class="sub section">Noch keine Bereiche mit Räumen.</div>`}
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:thermostat"></ha-icon>Sensoren je Thermostat</div>
        <div class="sub">Beliebig viele Kontakte pro Thermostat. Eine Gruppe (z. B. „alle Fenster“) funktioniert auch.</div>
        ${therms}
      </div>`;
  }

  _settingsPresence() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const p = snap.presence || {};
    const persons = Object.values(this._hass?.states || {}).filter((st) => st.entity_id.startsWith("person."));
    const extras = (s.presence_persons || []).filter((e) => !e.startsWith("person."));
    const PRES_RE = /^(group|binary_sensor|input_boolean|zone|device_tracker|sensor|switch)\./;
    const presHint = (st) => st.entity_id.startsWith("group.") || st.entity_id.startsWith("zone.") || ["presence", "occupancy"].includes(st.attributes?.device_class);
    const stateText = (st) => { if (!st) return H.t("nicht gefunden"); const v = String(st.state).toLowerCase(); if (st.entity_id.startsWith("zone.")) return H.t("{n} Personen", { n: st.state }); return ["home", "on", "true"].includes(v) ? H.t("anwesend") : ["not_home", "off", "false", "away"].includes(v) ? H.t("abwesend") : st.state; };
    const extraChips = extras.map((e) => { const st = this._hass?.states?.[e]; const info2 = info[e]; return `<span class="schip ${info2?.near ? "open" : ""}"><input type="checkbox" hidden checked data-set-list="presence_persons" value="${H.esc(e)}"><ha-icon icon="${info2?.near ? "mdi:home-account" : "mdi:home-export-outline"}"></ha-icon><span data-notr>${H.esc(this._name(e))}</span><small class="sub">${H.esc(stateText(st))}</small><button class="icon" data-pres-del="${H.esc(e)}" title="Entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`; }).join("");
    const sel = new Set(s.presence_persons || []);
    const info = Object.fromEntries((p.persons || []).map((x) => [x.entity_id, x]));
    const both = s.operation === "heat_cool";
    return `
      <div class="card">
        <div class="row gap"><div class="grow"><div class="h1">Anwesenheit</div>
          <div class="sub">Sind alle ausgewählten Personen weg, wird nach der Verzögerung abgesenkt. Sobald jemand zurückkommt, läuft sofort wieder die Automatik.</div></div>
          <label class="hc-toggle big"><input type="checkbox" data-set="presence_enabled" ${s.presence_enabled ? "checked" : ""}><span></span></label></div>
        <div class="h3 section">Personen</div>
        <div class="persons">${persons.length ? persons.map((st) => {
          const i = info[st.entity_id];
          return `<label class="person ${sel.has(st.entity_id) ? "on" : ""}"><input type="checkbox" data-set-list="presence_persons" value="${H.esc(st.entity_id)}" ${sel.has(st.entity_id) ? "checked" : ""}>
            <ha-icon icon="${st.state === "home" ? "mdi:account-check" : "mdi:account-arrow-right"}"></ha-icon><span><b data-notr>${H.esc(st.attributes?.friendly_name || st.entity_id)}</b><br><span class="sub">${st.state === "home" ? "zu Hause" : st.state === "not_home" ? "unterwegs" : H.esc(st.state)}${i && i.distance != null && !i.near ? ` · ${H.fmt(i.distance)} km` : ""}</span></span></label>`;
        }).join("") : `<span class="sub">Keine Personen in Home Assistant gefunden.</span>`}</div>
        <div class="h3 section">Weitere Entitäten</div>
        <div class="sub">Zum Beispiel eine Personen-Gruppe, „zone.home“ (Anzahl Personen zu Hause), ein Präsenzmelder oder ein Schalter „Urlaub/zu Hause“. Ein = anwesend.</div>
        <div class="schips">${extraChips || `<span class="sub">keine</span>`}
          <select class="addsel" data-pres-add><option value="">+ Entität hinzufügen …</option>${this._entityOptions((st) => PRES_RE.test(st.entity_id) && !(s.presence_persons || []).includes(st.entity_id), "", { prefer: presHint, preferLabel: "Gruppen, Zonen und Präsenz" })}</select></div>
        <div class="row wrap gap section">
          <label class="field">Absenken auf °C<input type="number" step="0.5" value="${s.presence_temp}" data-set-num="presence_temp"></label>
          ${both ? `<label class="field">Im Kühlbetrieb höchstens kühlen auf °C<input type="number" step="0.5" value="${s.presence_cool_temp}" data-set-num="presence_cool_temp"></label>` : ""}
          <label class="field">Verzögerung (Minuten)<input type="number" min="0" step="5" value="${s.presence_delay}" data-set-num="presence_delay"></label>
          <label class="field">Schon „zu Hause“ ab Entfernung km (0 = erst in der Zone)<input type="number" min="0" step="0.5" value="${s.presence_return_km}" data-set-num="presence_return_km"></label>
        </div>
        <div class="sub small">Mit einer Entfernung (z. B. 5 km) beginnt die Heizung schon auf dem Heimweg wieder – dafür braucht die Person GPS (Companion-App).</div>
        <button class="btn primary section" data-set-save>Speichern</button>
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:home-group"></ha-icon>Bereiche</div>
        <div class="sub">Abhaken, wenn ein Bereich bei Abwesenheit nicht abgesenkt werden soll (z. B. ein Gästezimmer oder ein Haustier-Bereich).</div>
        <div class="row wrap gap section">${snap.zones.map((z) => `<label class="check"><input type="checkbox" data-zone-presence="${H.esc(z.id)}" ${z.presence !== false ? "checked" : ""}><ha-icon icon="${H.esc(z.icon || "mdi:home-group")}"></ha-icon><span data-notr>${H.esc(z.name)}</span></label>`).join("")}</div>
      </div>`;
  }

  _settingsFlow() {
    const H = this.H;
    const snap = this._snap;
    const s = snap.settings;
    const isTemp = (st) => st.attributes?.device_class === "temperature";
    const sensors = (st) => /^(sensor|binary_sensor)\./.test(st.entity_id);
    const type = H.heatingType(snap).id;
    const comps = s.flow_components || {};
    const stateOk = (st) => /^(binary_sensor|sensor|switch|input_boolean|select|input_select|climate|water_heater|fan)\./.test(st.entity_id);
    const valOk = (st) => /^(sensor|number|input_number|climate|water_heater)\./.test(st.entity_id);
    const HINTS = { compressor: /verdicht|kompress|compressor/i, burner: /brenner|burner/i, flame: /flamm|modulat|brenner|burner/i, exchanger: /tauscher|exchanger|primär|primar/i, pump: /pumpe|pump/i, buffer: /puffer|buffer/i, dhw: /warmwasser|speicher|dhw|hot.?water|boiler/i, curve_slope: /steil|neigung|slope|kurve|curve/i, curve_level: /niveau|level|parallel|shift/i,
      mode: /betriebsart|mode|modus/i, supply_min: /min.*vorlauf|vorlauf.*min|flow.*min|min.*flow/i, supply_max: /max.*vorlauf|vorlauf.*max|flow.*max|max.*flow/i, heat_limit: /heizgrenze|heating.?limit|summer|sommer/i,
      pump_speed: /drehzahl|speed|pumpe.*%|pump.*%/i, volume_flow: /volumenstrom|durchfluss|flow.?rate|volume/i, mixer: /mischer|mixer/i,
      dhw_target: /warmwasser.*soll|dhw.*target|hot.?water.*target|ww.?soll/i, circulation: /zirkulation|circulation/i, legionella: /legionell|anti.?legion|thermische desinfektion/i,
      pressure: /druck|pressure|bar/i, fault: /stör|fehler|fault|error|alarm/i, overtemp: /übertemp|overtemp|stb|überhitz/i, frost: /frost/i };
    const compHint = (c) => (st) => HINTS[c.id].test(st.entity_id + " " + (st.attributes?.friendly_name || ""));
    const tempOk = (st) => /^(sensor|climate|water_heater|input_number|number)\./.test(st.entity_id);
    const isHeat = (st) => /heat|wärme|waerme|wmz/i.test(st.entity_id + " " + (st.attributes?.friendly_name || "")) || st.attributes?.device_class === "energy";
    const isPower = (st) => st.attributes?.device_class === "power";
    const isEnergy = (st) => ["energy", "gas", "volume", "water"].includes(st.attributes?.device_class);
    const srcOk = (st) => /^(sensor|binary_sensor|climate|water_heater|switch|select|input_boolean)\./.test(st.entity_id);
    const valveOk = (st) => /^(sensor|number|binary_sensor|valve|input_number|switch)\./.test(st.entity_id);
    const valveHint = (st) => /valve|ventil|level|position|stellung/i.test(st.entity_id + " " + (st.attributes?.friendly_name || ""));
    const pick = (key, filter, prefer, label, plabel = "Temperatursensoren") => `<label class="field grow">${label}<select data-set-str="${key}"><option value="">– keine –</option>${this._entityOptions(filter, s[key], prefer ? { prefer, preferLabel: plabel } : {})}</select></label>`;
    return `
      <div class="card">
        <div class="h1">Heizungsanlage</div>
        <div class="sub">Für die Seite „Heizungsanlage“: Wärmequelle und – falls vorhanden – Sensoren für Vor- und Rücklauf.</div>
        <div class="h3 section">Heizungsart</div>
        <div class="row wrap gap">
          ${H.HEATING_TYPES.map((t) => `<label class="opt ${type === t.id ? "on" : ""}"><input type="radio" name="htype" value="${t.id}" data-set-radio="flow_heating_type" ${type === t.id ? "checked" : ""}><ha-icon icon="${t.icon}"></ha-icon><span><b>${t.name}</b></span></label>`).join("")}
        </div>
        <div class="row wrap gap section">
          <label class="field">Eigener Name (optional)<input type="text" value="${H.esc(H.HEATING_TYPES.some((t) => t.name === s.flow_source_name) ? "" : s.flow_source_name)}" placeholder="${H.esc(H.heatingType(snap).name)}" data-set-str="flow_source_name"></label>
          ${pick("flow_source_entity", srcOk, null, "Status / Leistung der Wärmequelle (optional)")}
        </div>
        <div class="row wrap gap section">
          ${pick("flow_supply_entity", sensors, isTemp, "Vorlauftemperatur")}
          ${pick("flow_return_entity", sensors, isTemp, "Rücklauftemperatur")}
        </div>
        <div class="h3 section">Weitere Werte (optional)</div>
        <div class="row wrap gap section">
          ${pick("flow_outdoor_entity", (st) => /^(sensor|weather)\./.test(st.entity_id), isTemp, H.OUTDOOR_NEED[type] === "yes" ? "Außentemperatur (leer = wie unter Allgemein)" : "Außentemperatur (optional, leer = wie unter Allgemein)")}
          ${pick("flow_target_entity", tempOk, isTemp, "Soll-Temperatur der Heizung")}
          ${pick("flow_current_entity", tempOk, isTemp, "Ist-Temperatur der Heizung")}
        </div>
        <div class="row wrap gap section">
          ${pick("flow_heat_entity", sensors, isHeat, "Wärmemengenzähler", "Passend")}
          ${pick("flow_power_entity", sensors, isPower, "Aktuelle Leistung", "Passend")}
        </div>
        <div class="row wrap gap section">
          <label class="field">Verbrauch<select data-set-str="flow_energy_type">${[["power", "Strom"], ["gas", "Gas"], ["oil", "Öl"]].map(([v, l]) => `<option value="${v}" ${s.flow_energy_type === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          ${pick("flow_energy_entity", sensors, isEnergy, "Verbrauchszähler", "Passend")}
        </div>
        <button class="btn primary section" data-set-save>Speichern</button>
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="${H.heatingType(snap).icon}"></ha-icon><span>Komponenten:</span>&nbsp;<span>${H.esc(H.heatingType(snap).name)}</span></div>
        <div class="sub">Nur was zu deiner Heizungsart passt. Jede Komponente zeigt nur, was sie wirklich liefert. Zahlen-, Auswahl- und Schalter-Entitäten lassen sich auf der Seite „Heizungsanlage“ nach Bestätigung ändern.</div>
        ${H.GROUPS.map(([g, title, gicon]) => {
          const list = H.COMPONENTS.filter((c) => c.group === g && c.types[type]);
          return list.length ? `<div class="h3 section"><ha-icon class="inl" icon="${gicon}"></ha-icon> ${title}</div><div class="row wrap gap">${list.map((c) => `<label class="field grow comp"><span><ha-icon class="inl" icon="${c.icon}"></ha-icon> ${c.name}${c.types[type] === "yes" ? ` <span class="badge">typisch</span>` : ""}</span><select data-comp="${c.id}"><option value="">– keine –</option>${this._entityOptions(c.kind === "state" ? stateOk : valOk, comps[c.id] || "", { prefer: compHint(c), preferLabel: "Passend" })}</select></label>`).join("")}</div>` : "";
        }).join("")}
        <div class="sub small section">Heizkurve: Mit Steilheit, Niveau und Außentemperatur berechnet Heating Captain die Soll-Vorlauftemperatur und zeigt sie an.</div>
        <button class="btn primary section" data-set-save>Speichern</button>
      </div>
      <div class="card">
        <div class="h2"><ha-icon icon="mdi:valve"></ha-icon>Ventil je Thermostat</div>
        <div class="sub">Optional. Ohne Ventil-Sensor wird geschätzt: Wasser fließt, wenn die Solltemperatur über der Raumtemperatur liegt.</div>
        <div class="tablewrap"><table class="assign"><tr><th>Thermostat</th><th>Ventil-Sensor</th></tr>
        ${snap.thermostats.map((t) => `<tr><td data-notr>${H.esc(this._thermLabel(t))}</td><td><select data-therm-valve="${H.esc(t.entity_id)}"><option value="">– geschätzt –</option>${this._entityOptions(valveOk, t.valve_entity, { prefer: valveHint, preferLabel: "Ventile" })}</select></td></tr>`).join("")}
        </table></div>
      </div>`;
  }

  _settingsGeneral() {
    const s = this._snap.settings;
    const H = this.H;
    const cands = H.outdoorCandidates(this._hass);
    const out = H.outdoor(this._hass, s.outdoor_entity);
    const haLang = String(this._hass?.locale?.language || this._hass?.language || "").slice(0, 2).toLowerCase();
    const LANG_NAMES = { de: "Deutsch", en: "English", fr: "Français" };
    const lang = s.language || "auto";
    const theme = s.theme || "anthracite";
    return `
      ${this._role()==="admin" ? '<div data-setup-guide data-notr style="margin-bottom:16px"></div>' : ""}
      <div class="card">
        <div class="h1">Sprache</div>
        <div class="sub">Gilt für die Heating-Captain-Seite und die Dashboard-Karte. „Automatisch“ übernimmt die Sprache, die in Home Assistant eingestellt ist.</div>
        <div class="row wrap gap section">
          <label class="field">Sprache
            <select data-language>
              <option value="auto" ${lang === "auto" ? "selected" : ""} data-notr>${H.t("Automatisch (Home Assistant: {lang})", { lang: LANG_NAMES[haLang] || haLang || "?" })}</option>
              ${Object.entries(LANG_NAMES).map(([k, n]) => `<option value="${k}" ${lang === k ? "selected" : ""} data-notr>${n}</option>`).join("")}
            </select></label>
        </div>
      </div>
      <div class="card">
        <div class="h1">Außentemperatur</div>
        <div class="sub">Wird in der Übersicht und in der Dashboard-Karte angezeigt. Wetter-Entitäten zeigen zusätzlich das Wetter.</div>
        <div class="row wrap gap section">
          <label class="field grow">Entität
            <select data-outdoor>
              <option value="">– keine –</option>
              ${cands.some((c) => c.weather) ? `<optgroup label="Wetter">${cands.filter((c) => c.weather).map((c) => `<option value="${H.esc(c.entity_id)}" ${c.entity_id === s.outdoor_entity ? "selected" : ""} data-notr>${H.esc(c.name)} (${H.esc(c.entity_id)})</option>`).join("")}</optgroup>` : ""}
              ${cands.some((c) => !c.weather) ? `<optgroup label="Temperatursensoren">${cands.filter((c) => !c.weather).map((c) => `<option value="${H.esc(c.entity_id)}" ${c.entity_id === s.outdoor_entity ? "selected" : ""} data-notr>${H.esc(c.name)} (${H.esc(c.entity_id)})</option>`).join("")}</optgroup>` : ""}
            </select></label>
          ${out ? `<div class="hc-kpi preview" style="--hc-kpi:${H.color(out.temp)}"><ha-icon icon="${H.esc(out.icon)}"></ha-icon><div><div class="v">${H.fmt(out.temp)}<small> ${H.esc(out.unit)}</small></div><div class="l">${H.esc(out.label)}</div></div></div>` : ""}
        </div>
      </div>
      <div class="card">
        <div class="h1">Steuerung</div>
        <label class="check block"><input type="checkbox" data-set="force_heat_mode" ${s.force_heat_mode ? "checked" : ""}>
          <span><b>Thermostat auf „Heizen“ (manuell) schalten</b><br><span class="sub">Empfohlen für Homematic IP & Co.: so überschreibt der thermostateigene Zeitplan die Werte von Heating Captain nicht.</span></span></label>
        <label class="check block"><input type="checkbox" data-set="restore_auto_on_manual" ${s.restore_auto_on_manual ? "checked" : ""}>
          <span><b>Bei „Manuell“ den Thermostat-Zeitplan wieder aktivieren</b><br><span class="sub">Schaltet ein Raum auf Manuell, wird das Thermostat auf „Auto“ zurückgestellt. Aus: das Thermostat bleibt so, wie es ist.</span></span></label>
        <div class="row wrap gap section">
          <label class="field">Minimum °C<input type="number" step="0.5" value="${s.min_temp}" data-set-num="min_temp"></label>
          <label class="field">Maximum °C<input type="number" step="0.5" value="${s.max_temp}" data-set-num="max_temp"></label>
          <label class="field">Raster °C<select data-set-num="step">${[0.1, 0.5, 1].map((v) => `<option value="${v}" ${s.step === v ? "selected" : ""}>${H.fmt(v)}</option>`).join("")}</select></label>
          <label class="field">Erneut senden alle … Min. (0 = nur bei Schaltpunkten)<input type="number" min="0" step="5" value="${s.resend_minutes}" data-set-num="resend_minutes"></label>
        </div>
        <button class="btn primary" data-set-save>Speichern</button>
      </div>
      <div class="card soft">
        <div class="h2">So arbeitet Heating Captain</div>
        <div class="sub">Jede Minute wird für jedes Thermostat in Automatik die Temperatur aus dem Zeitplan des aktiven Profils berechnet. Ändert sie sich (Schaltpunkt, Profilwechsel, Zeitplan gespeichert), wird sie an das Thermostat gesendet. Dazwischen kannst du am Thermostat oder mit +/− frei verstellen – beim nächsten Schaltpunkt übernimmt wieder der Zeitplan. Im Modus <b>Manuell</b> (global oder je Raum) sendet Heating Captain nichts.</div>
      </div>`;
  }

  // -------------------------------------------------------------------- events

  _bind() {
    const root = this.shadowRoot;
    const H = this.H;
    const D = H.DOMAIN;
    root.querySelectorAll("[data-intel]").forEach(el => el.onchange=async()=>{
      el.disabled=true;
      if(!await this._ws({type:`${D}/save_settings`,settings:{[el.dataset.intel]:el.checked}},H.t("Gespeichert"))) el.checked=!el.checked;
      el.disabled=false;
    });
    root.querySelectorAll("[data-cc-signature]").forEach(el => el.onclick=async()=>{
      el.disabled=true;
      if(!await this._ws({type:`${D}/connect_accept`,signature:el.dataset.ccSignature,accepted:el.dataset.ccAccept==="true"},H.t("Gespeichert"))) el.disabled=false;
    });
    root.querySelectorAll("[data-follow-on],[data-follow]").forEach(el => el.addEventListener("change",()=>(this._formDirty=true)));
    root.querySelector("[data-follow-save]")?.addEventListener("click",async ev=>{
      const el=ev.currentTarget;
      el.disabled=true;
      if(await this._ws({type:`${D}/connect_follow`,...followValues(root.querySelector(".cc-follow"))},H.t("Gespeichert"))){this._formDirty=false;this._render();}
      else el.disabled=false;
    });
    root.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => {
      this._tab = b.dataset.tab; this._formDirty = false; this._render();
      this.shadowRoot.querySelector(".nav .tab.on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
      const c = this.shadowRoot.querySelector(".content"); if (c) c.scrollTop = 0;
    }));
    root.querySelectorAll("[data-set],[data-set-num],[data-set-str],[data-set-radio],[data-set-list]").forEach((c) => c.addEventListener("change", () => (this._formDirty = true)));
    root.querySelector(".content").addEventListener("click", async (ev) => {
      const path = ev.composedPath();
      const act = path.find((n) => n.dataset && n.dataset.action);
      if (act) {
        ev.stopPropagation();
        try {
          const res = await H.handleAction(act, this._hass, this._snap);
          if (res && res.thermostats) this._setSnap(res);
        } catch (err) { this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err })); }
        return;
      }
      if (path.some((n) => n.tagName === "SELECT")) return;
      const ff = path.find((n) => n.dataset && n.dataset.floorFilter !== undefined);
      if (ff) { this._floor = ff.dataset.floorFilter; this._render(); return; }
      const gt = path.find((n) => n.dataset && n.dataset.gotab);
      if (gt) { ev.preventDefault(); const [tab, sub] = gt.dataset.gotab.split("/"); this._tab = tab; if (sub) this._stab = sub; this._formDirty = false; this._render(); return; }
      const go = path.find((n) => n.dataset && n.dataset.goroom);
      if (go) { ev.preventDefault(); this._tab = "rooms"; this._room = go.dataset.goroom; this._render(); return; }
      const tile = path.find((n) => n.classList && n.classList.contains("hc-room"));
      const fr = path.find((n) => n.classList && n.classList.contains("room") && n.dataset && n.dataset.room);
      if (fr && this._tab === "flow") { this._tab = "rooms"; this._room = fr.dataset.room; this._render(); return; }
      if (tile && this._tab === "overview") { this._tab = "rooms"; this._room = tile.dataset.room; this._render(); }
    });

    root.querySelectorAll("[data-refresh]").forEach((b) => (b.onclick = async () => { b.classList.add("spin"); this._hist = {}; this._stats = {}; await this._load(); }));
    root.querySelectorAll("[data-trend]").forEach((b) => (b.onclick = () => { const [id, h] = b.dataset.trend.split("|"); this._trendHw = { ...(this._trendHw || {}), [id]: Number(h) }; this._render(); }));
    this._bindHome(root);
    root.querySelectorAll("[data-eco]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/set_override`, preset: b.dataset.eco === "on" ? "eco" : "off" }, this.H.t(b.dataset.eco === "on" ? "Eco-Modus für alle Räume aktiv" : "Vorgabe aufgehoben"))));
    root.querySelectorAll("[data-img-up]").forEach((inp) => (inp.onchange = async () => {
      const file = inp.files?.[0];
      if (!file) return;
      const header = inp.dataset.imgUp === "header";
      try {
        const data = await this._shrink(file, header ? 2400 : 900, header ? 1000 : 600);
        await this._ws({ type: `${D}/set_image`, target: inp.dataset.imgUp, data }, this.H.t("Bild gespeichert"));
      } catch (err) { this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err })); }
    }));
    root.querySelectorAll("[data-img-del]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/set_image`, target: b.dataset.imgDel, data: null }, this.H.t("Standardbild wiederhergestellt"))));
    root.querySelector("[data-room-images]")?.addEventListener("change", (ev) => this._ws({ type: `${D}/save_settings`, settings: { room_images: ev.target.checked } }, this.H.t("Gespeichert")));
    this._bindColors(root);
    root.querySelector("[data-theme]")?.addEventListener("change", (ev) => this._ws({ type: `${D}/save_settings`, settings: { theme: ev.target.value } }, this.H.t("Gespeichert")));
    root.querySelectorAll("[data-global-profile]").forEach((s) => (s.onchange = async () => {
      try { const res = await H.handleChange(s, this._hass); if (res) this._setSnap(res); this._toast(this.H.t("Profil aktiviert")); } catch (err) { this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err })); }
    }));
    root.querySelectorAll("[data-zone-profile]").forEach((s) => (s.onchange = async () => {
      try { const res = await H.handleChange(s, this._hass); if (res) this._setSnap(res); this._toast(this.H.t("Profil für den Bereich gesetzt")); } catch (err) { this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err })); }
    }));
    root.querySelector("[data-language]")?.addEventListener("change", (ev) => this._ws({ type: `${D}/save_settings`, settings: { language: ev.target.value } }));
    root.querySelectorAll("[data-offset]").forEach((s) => (s.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: s.dataset.offset, offset: Number(s.value) }, this.H.t("Offset gespeichert"))));

    // Heizungsanlage & Heizkreise (1.6)
    root.querySelectorAll("[data-plant-edit]").forEach((b) => (b.onclick = () => { this._plantEdit = this._plantEdit === b.dataset.plantEdit ? null : b.dataset.plantEdit; this._render(); }));
    root.querySelector("[data-plant-cancel]")?.addEventListener("click", () => { this._plantEdit = null; this._render(); });
    root.querySelector("[data-plant-apply]")?.addEventListener("click", (ev) => this._plantApply(ev.currentTarget.dataset.plantApply));
    this._bindCircuits(root);
    this._bindEnergy(root);
    this._bindAutomations(root);
    this._bindMessages(root);
    this._bindUsers(root);

    // Raum: Automatik / Manuell / Aus, Boost, Grenzen, Kindersicherung (1.5)
    root.querySelectorAll("[data-room-mode3]").forEach((b) => (b.onclick = async () => {
      const key = b.dataset.room, mode = b.dataset.roomMode3;
      const area = key === "_none" ? null : key;
      const room = this._snap.rooms[key] || {};
      if (mode === "off") {
        if (room.mode !== "auto") await this._ws({ type: `${D}/set_room_mode`, area_id: area, mode: "auto" });
        await this._ws({ type: `${D}/save_room_options`, area_id: area, off: true }, this.H.t("Raum ausgeschaltet"));
      } else {
        if (room.off) await this._ws({ type: `${D}/save_room_options`, area_id: area, off: false });
        await this._ws({ type: `${D}/set_room_mode`, area_id: area, mode });
      }
    }));
    root.querySelector("[data-boost-temp]")?.addEventListener("change", (ev) => { this._boostTemp = Number(ev.target.value); });
    root.querySelectorAll("[data-boost]").forEach((b) => (b.onclick = () => {
      const key = b.dataset.room, minutes = Number(b.dataset.boost);
      const temp = this._boostTemp ?? this._snap.settings.boost_temp ?? 24;
      this._ws({ type: `${D}/save_room_options`, area_id: key === "_none" ? null : key, boost_minutes: minutes, ...(minutes ? { boost_temp: temp } : {}) }, this.H.t(minutes ? "Boost gestartet" : "Boost beendet"));
    }));
    root.querySelectorAll("[data-room-limit]").forEach((sel) => (sel.onchange = () => {
      const key = sel.dataset.room;
      this._ws({ type: `${D}/save_room_options`, area_id: key === "_none" ? null : key, [sel.dataset.roomLimit]: sel.value === "" ? null : Number(sel.value) }, this.H.t("Gespeichert"));
    }));
    root.querySelectorAll("[data-child-lock]").forEach((c) => (c.onchange = async () => {
      const id = c.dataset.childLock, dom = id.split(".")[0];
      try {
        if (dom === "lock") await this._hass.callService("lock", c.checked ? "lock" : "unlock", { entity_id: id });
        else if (dom === "switch") await this._hass.callService("switch", c.checked ? "turn_on" : "turn_off", { entity_id: id });
        else { const opts = this._hass.states[id]?.attributes?.options || []; const o = opts.find((x) => (c.checked ? /on|lock|an|ein/i : /off|unlock|aus/i).test(x)); if (o) await this._hass.callService("select", "select_option", { entity_id: id, option: o }); }
        this._toast(this.H.t("Gespeichert"));
      } catch (err) { this._toast(this.H.t("Fehler: {msg}", { msg: err?.message || err })); }
    }));
    root.querySelector("[data-presets-save]")?.addEventListener("click", () => {
      const presets = {};
      root.querySelectorAll("[data-preset]").forEach((i) => { if (i.value !== "") presets[i.dataset.preset] = Number(i.value); });
      const extra = {};
      root.querySelectorAll("[data-set-num]").forEach((i) => { if (i.value !== "") extra[i.dataset.setNum] = Number(i.value); });
      this._formDirty = false;
      this._ws({ type: `${D}/save_settings`, settings: { presets, ...extra } }, this.H.t("Gespeichert"));
    });
    root.querySelectorAll("[data-preset], [data-set-num]").forEach((i) => (i.oninput = () => { this._formDirty = true; }));
    root.querySelectorAll("[data-edit-plan]").forEach((b) => (b.onclick = () => {
      const t = this._snap.thermostats.find((x) => x.entity_id === b.dataset.editPlan);
      this._tab = "rooms"; this._room = t?.area_id || "_none";
      this._openEditor(b.dataset.editPlan);
    }));

    // Bereiche & Etagen
    const zone = (id) => this._snap.zones.find((z) => z.id === id);
    root.querySelectorAll("[data-area-zone]").forEach((s) => (s.onchange = async () => {
      const area = s.dataset.areaZone;
      const target = s.value;
      if (target) {
        const z = zone(target);
        await this._ws({ type: `${D}/save_zone`, zone_id: z.id, name: z.name, areas: [...z.areas.filter((a) => a !== area), area] }, `${this._areaName(area)} → ${z.name}`);
      } else {
        const old = this._snap.zones.find((z) => z.areas.includes(area));
        if (old) await this._ws({ type: `${D}/save_zone`, zone_id: old.id, name: old.name, areas: old.areas.filter((a) => a !== area) }, this.H.t("Aus dem Bereich entfernt"));
      }
    }));
    root.querySelectorAll("[data-area-floor]").forEach((s) => (s.onchange = () => this._ws({ type: `${D}/set_area_floor`, area_id: s.dataset.areaFloor, floor_id: s.value || null }, this.H.t("Etage gespeichert"))));
    root.querySelectorAll("[data-zone-save]").forEach((b) => (b.onclick = () => {
      const id = b.dataset.zoneSave;
      this._ws({ type: `${D}/save_zone`, zone_id: id, name: root.querySelector(`[data-zone-name="${CSS.escape(id)}"]`).value, icon: root.querySelector(`[data-zone-icon="${CSS.escape(id)}"]`).value || null }, this.H.t("Bereich gespeichert"));
    }));
    root.querySelectorAll("[data-zone-del]").forEach((b) => (b.onclick = () => {
      if (!confirm(this.H.t("Bereich „{name}“ löschen? Die Räume und Zeitpläne bleiben erhalten.", { name: zone(b.dataset.zoneDel)?.name }))) return;
      this._ws({ type: `${D}/delete_zone`, zone_id: b.dataset.zoneDel }, this.H.t("Bereich gelöscht"));
    }));
    root.querySelectorAll("[data-zone-move]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/move_zone`, zone_id: b.dataset.zoneMove, offset: Number(b.dataset.offset) })));
    root.querySelector("[data-newzone-save]")?.addEventListener("click", () => {
      const name = root.querySelector("[data-newzone-name]").value.trim();
      if (!name) return this._toast(this.H.t("Bitte einen Namen eingeben."));
      this._ws({ type: `${D}/save_zone`, name, icon: root.querySelector("[data-newzone-icon]").value || null, areas: [] }, this.H.t("Bereich angelegt"));
    });
    const floorLevel = (v) => (v === "" || v == null ? null : Number(v));
    root.querySelectorAll("[data-floor-save]").forEach((b) => (b.onclick = () => {
      const id = b.dataset.floorSave;
      this._ws({ type: `${D}/save_floor`, floor_id: id, name: root.querySelector(`[data-floor-name="${CSS.escape(id)}"]`).value, level: floorLevel(root.querySelector(`[data-floor-level="${CSS.escape(id)}"]`).value), icon: root.querySelector(`[data-floor-icon="${CSS.escape(id)}"]`).value || "" }, this.H.t("Etage gespeichert"));
    }));
    root.querySelectorAll("[data-floor-preset]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/save_floor`, name: b.dataset.floorPreset, level: Number(b.dataset.level), icon: b.dataset.icon }, this.H.t("Etage „{name}“ angelegt", { name: b.dataset.floorPreset }))));
    root.querySelector("[data-newfloor-save]")?.addEventListener("click", () => {
      const name = root.querySelector("[data-newfloor-name]").value.trim();
      if (!name) return this._toast(this.H.t("Bitte einen Namen eingeben."));
      this._ws({ type: `${D}/save_floor`, name, level: floorLevel(root.querySelector("[data-newfloor-level]").value) }, this.H.t("Etage angelegt"));
    });
    root.querySelectorAll("[data-copy-yaml]").forEach((b) => (b.onclick = async () => {
      const text = root.querySelector(`[data-yaml="${b.dataset.copyYaml}"]`).textContent;
      try { await navigator.clipboard.writeText(text); this._toast(this.H.t("YAML kopiert")); } catch (_) { this._toast(this.H.t("Kopieren nicht möglich – bitte markieren und kopieren.")); }
    }));

    root.querySelectorAll("[data-ha-room]").forEach(b=>b.onclick=()=>editRoom(this,b.dataset.haRoom||null));
    root.querySelectorAll("[data-room-select]").forEach((b) => (b.onclick = () => { this._room = b.dataset.roomSelect; this._render(); }));
    root.querySelectorAll("[data-room-profile]").forEach((s) => (s.onchange = () => {
      const key = s.dataset.roomProfile;
      this._ws({ type: `${D}/set_room_profile`, area_id: key === "_none" ? null : key, profile_id: s.value || null }, this.H.t("Profil gesetzt"));
    }));
    root.querySelectorAll("[data-enable]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: c.dataset.enable, enabled: c.checked })));
    root.querySelectorAll("[data-assign]").forEach((s) => (s.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: s.dataset.assign, area_id: s.value || null }, this.H.t("Raum zugeordnet"))));
    root.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => {
      if (this._ed?.entity_id === b.dataset.edit) {
        if (this._ed.dirty.size && !confirm(this.H.t("Ungespeicherte Änderungen verwerfen?"))) return;
        this._ed = null;
        this._render();
      } else this._openEditor(b.dataset.edit);
    }));

    // editor
    if (this._ed) {
      const ed = this._ed;
      root.querySelectorAll("[data-ed-profile]").forEach((b) => (b.onclick = () => { ed.profile = b.dataset.edProfile; ed.sel = null; ed.range = null; this._render(); }));
      root.querySelectorAll("[data-ed-day]").forEach((b) => (b.onclick = () => { ed.day = b.dataset.edDay; ed.sel = null; ed.copyDays.clear(); this._render(); }));
      root.querySelector("[data-ed-save]")?.addEventListener("click", () => this._saveEditor());
      root.querySelector("[data-ed-discard]")?.addEventListener("click", () => { ed.drafts = structuredClone(ed.therm.schedules); ed.dirty.clear(); ed.sel = null; ed.range = null; this._render(); });
      root.querySelectorAll("[data-pt-time]").forEach((inp) => (inp.onchange = () => {
        const i = Number(inp.dataset.ptTime);
        if (!/^\d{2}:\d{2}$/.test(inp.value)) return;
        this._dayPoints()[i].time = inp.value;
        this._sortDay(i); this._markDirty(); this._render();
      }));
      root.querySelectorAll("[data-pt-temp]").forEach((inp) => (inp.onchange = () => {
        const i = Number(inp.dataset.ptTemp);
        const s = this._snap.settings;
        const v = Math.max(s.min_temp, Math.min(s.max_temp, Number(inp.value)));
        if (Number.isNaN(v)) return;
        this._dayPoints()[i].temp = Math.round(v / s.step) * s.step;
        ed.range = null; this._markDirty(); this._render();
      }));
      root.querySelectorAll("[data-pt-row]").forEach((r) => r.addEventListener("focusin", () => {
        if (ed.sel === Number(r.dataset.ptRow)) return;
        ed.sel = Number(r.dataset.ptRow);
        this._redrawChart();
        root.querySelectorAll("[data-pt-preset]").forEach((b) => (b.disabled = false));
      }));
      root.querySelectorAll("[data-pt-preset]").forEach((b) => (b.onclick = () => {
        const pts = this._dayPoints();
        if (ed.sel == null || !pts[ed.sel]) return;
        const s = this._snap.settings;
        const v = Number(this._presets()[b.dataset.ptPreset]);
        if (Number.isNaN(v)) return;
        pts[ed.sel].temp = Math.max(s.min_temp, Math.min(s.max_temp, Math.round(v / s.step) * s.step));
        ed.range = null; this._markDirty(); this._render();
      }));
      root.querySelectorAll("[data-pt-del]").forEach((b) => (b.onclick = () => {
        this._dayPoints().splice(Number(b.dataset.ptDel), 1);
        ed.sel = null; this._markDirty(); this._render();
      }));
      root.querySelector("[data-pt-add]")?.addEventListener("click", () => {
        const pts = this._dayPoints();
        if (pts.length >= 24) return this._toast(this.H.t("Maximal 24 Schaltpunkte pro Tag."));
        const used = new Set(pts.map((p) => p.time));
        let m = pts.length ? Math.min(1425, H.min(pts[pts.length - 1].time) + 120) : 360;
        while (used.has(H.time(m)) && m < 1425) m += SNAP_MIN;
        pts.push({ time: H.time(m), temp: pts.length ? pts[pts.length - 1].temp : 20 });
        this._sortDay(pts.length - 1); this._markDirty(); this._render();
      });
      root.querySelectorAll("[data-copy-day]").forEach((c) => (c.onchange = () => { c.checked ? ed.copyDays.add(c.dataset.copyDay) : ed.copyDays.delete(c.dataset.copyDay); this._render(); }));
      root.querySelectorAll("[data-copy-preset]").forEach((b) => (b.onclick = () => {
        const sets = { work: ["mon", "tue", "wed", "thu", "fri"], weekend: ["sat", "sun"], all: H.DAYS };
        ed.copyDays = new Set(sets[b.dataset.copyPreset].filter((d) => d !== ed.day));
        this._render();
      }));
      root.querySelector("[data-copy-days]")?.addEventListener("click", () => {
        const week = ed.drafts[ed.profile];
        for (const d of ed.copyDays) week[d] = structuredClone(week[ed.day] || []);
        const n = ed.copyDays.size;
        ed.copyDays.clear(); this._markDirty(); this._render();
        this._toast(this.H.t("Auf {n} Tag(e) kopiert – noch speichern.", { n }));
      });
      root.querySelectorAll("[data-copy-target]").forEach((c) => (c.onchange = () => { c.checked ? ed.copyTargets.add(c.dataset.copyTarget) : ed.copyTargets.delete(c.dataset.copyTarget); this._render(); }));
      root.querySelector("[data-copy-allprof]")?.addEventListener("change", (e) => { ed.copyAllProfiles = e.target.checked; });
      root.querySelector("[data-copy-therms]")?.addEventListener("click", async () => {
        if (ed.dirty.size) await this._saveEditor();
        const ok = await this._ws({ type: `${D}/copy_schedule`, source: ed.entity_id, targets: [...ed.copyTargets], profile_id: ed.copyAllProfiles ? null : ed.profile }, this.H.t("Zeitplan übertragen"));
        if (ok && this._ed) { this._ed.copyTargets.clear(); this._render(); }
      });
      this._bindChart();
    }

    // profiles
    root.querySelectorAll("[data-prof-save]").forEach((b) => (b.onclick = () => {
      const id = b.dataset.profSave;
      const name = root.querySelector(`[data-prof-name="${CSS.escape(id)}"]`).value;
      const icon = root.querySelector(`[data-prof-icon="${CSS.escape(id)}"]`).value;
      this._ws({ type: `${D}/save_profile`, profile_id: id, name, icon: icon || null }, this.H.t("Profil gespeichert"));
    }));
    root.querySelectorAll("[data-prof-del]").forEach((b) => (b.onclick = () => {
      if (!confirm(this.H.t("Profil „{name}“ mit allen Zeitplänen löschen?", { name: this._profileName(b.dataset.profDel) }))) return;
      this._ws({ type: `${D}/delete_profile`, profile_id: b.dataset.profDel }, this.H.t("Profil gelöscht"));
    }));
    root.querySelector("[data-new-save]")?.addEventListener("click", () => {
      const name = root.querySelector("[data-new-name]").value.trim();
      if (!name) return this._toast(this.H.t("Bitte einen Namen eingeben."));
      this._ws({ type: `${D}/save_profile`, name, icon: root.querySelector("[data-new-icon]").value || null, copy_from: root.querySelector("[data-new-copy]").value }, this.H.t("Profil angelegt"));
    });

    // settings
    root.querySelectorAll("[data-stab]").forEach((b) => (b.onclick = () => { const id = b.dataset.stab; if (SETTINGS_PAGES.includes(id)) this._tab = id; else { this._tab = "settings"; this._stab = id; } this._formDirty = false; this._render(); }));
    root.querySelectorAll("[data-set-save]").forEach((btn) => (btn.onclick = () => {
      const card = btn.closest(".card");
      if (card.hasAttribute("data-validate") && ![...card.querySelectorAll("input")].every((i) => i.reportValidity())) return;
      const settings = {};
      card.querySelectorAll("[data-set]").forEach((c) => (settings[c.dataset.set] = c.checked));
      card.querySelectorAll("[data-set-num]").forEach((c) => { if (!c.disabled && c.value !== "") settings[c.dataset.setNum] = Number(c.value); });
      card.querySelectorAll("[data-set-str]").forEach((c) => (settings[c.dataset.setStr] = c.value));
      card.querySelectorAll("[data-set-radio]:checked").forEach((c) => (settings[c.dataset.setRadio] = c.value));
      const lists = {};
      card.querySelectorAll("[data-set-list]").forEach((c) => { (lists[c.dataset.setList] ||= []); if (c.checked) lists[c.dataset.setList].push(c.value); });
      Object.assign(settings, lists);
      const compSel = card.querySelectorAll("[data-comp]");
      if (compSel.length) { settings.flow_components = { ...(this._snap.settings.flow_components || {}) }; compSel.forEach((c) => (settings.flow_components[c.dataset.comp] = c.value)); }
      const outdoor = card.querySelector("[data-outdoor]");
      if (outdoor) settings.outdoor_entity = outdoor.value;
      this._formDirty = false;
      this._ws({ type: `${D}/save_settings`, settings }, this.H.t("Einstellungen gespeichert"));
    }));
    // radios that change what is shown: re-render with the draft value
    root.querySelectorAll("[data-set-radio]").forEach((r) => (r.onchange = () => {
      r.closest(".row")?.querySelectorAll(".opt").forEach((o) => o.classList.toggle("on", o.contains(r)));
      if (r.dataset.setRadio === "flow_heating_type") this._formDirty = false, this._ws({ type: `${D}/save_settings`, settings: { flow_heating_type: r.value } }, this.H.t("Einstellungen gespeichert"));
      if (r.dataset.setRadio === "operation") this._formDirty = false, this._ws({ type: `${D}/save_settings`, settings: { operation: r.value } }, this.H.t("Einstellungen gespeichert"));
      if (r.dataset.setRadio === "window_action") { const t = root.querySelector('[data-set-num="window_temp"]'); if (t) t.disabled = r.value !== "lower"; }
    }));
    root.querySelectorAll("[data-set-list]").forEach((c) => (c.onchange = () => c.closest(".person")?.classList.toggle("on", c.checked)));
    bindCare(this, root);
    const therm = (id) => this._snap.thermostats.find((t) => t.entity_id === id);
    root.querySelectorAll("[data-therm-cooling]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: c.dataset.thermCooling, cooling: c.checked }, this.H.t("Gespeichert"))));
    root.querySelectorAll("[data-therm-cooltemp]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: c.dataset.thermCooltemp, cool_temp: c.value === "" ? null : Number(c.value) }, this.H.t("Gespeichert"))));
    root.querySelectorAll("[data-therm-valve]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_thermostat`, entity_id: c.dataset.thermValve, valve_entity: c.value }, this.H.t("Gespeichert"))));
    const presList = () => [...(this._snap.settings.presence_persons || [])];
    root.querySelectorAll("[data-pres-add]").forEach((sel) => (sel.onchange = () => { if (sel.value) this._ws({ type: `${D}/save_settings`, settings: { presence_persons: [...presList(), sel.value] } }, this.H.t("Gespeichert")); }));
    root.querySelectorAll("[data-pres-del]").forEach((b) => (b.onclick = () => this._ws({ type: `${D}/save_settings`, settings: { presence_persons: presList().filter((e) => e !== b.dataset.presDel) } }, this.H.t("Gespeichert"))));
    root.querySelectorAll("[data-zone-wa]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_zone_options`, zone_id: c.dataset.zoneWa, window_action: c.value }, this.H.t("Gespeichert"))));
    root.querySelectorAll("[data-zone-presence]").forEach((c) => (c.onchange = () => this._ws({ type: `${D}/save_zone_options`, zone_id: c.dataset.zonePresence, presence: c.checked }, this.H.t("Gespeichert"))));
    const winSave = (kind, id, list) => kind === "z"
      ? this._ws({ type: `${D}/save_zone_options`, zone_id: id, windows: list }, this.H.t("Sensoren gespeichert"))
      : this._ws({ type: `${D}/save_thermostat`, entity_id: id, windows: list }, this.H.t("Sensoren gespeichert"));
    const winList = (kind, id) => (kind === "z" ? zone(id)?.windows : therm(id)?.windows) || [];
    for (const kind of ["z", "t"]) {
      root.querySelectorAll(`[data-${kind}win-add]`).forEach((sel) => (sel.onchange = () => {
        const id = sel.getAttribute(`data-${kind}win-add`);
        if (sel.value) winSave(kind, id, [...winList(kind, id), sel.value]);
      }));
      root.querySelectorAll(`[data-${kind}win-del]`).forEach((b) => (b.onclick = () => {
        const id = b.getAttribute(`data-${kind}win-del`);
        winSave(kind, id, winList(kind, id).filter((e) => e !== b.dataset.entity));
      }));
    }
    this._bindDashboard();
  }
}

const PANEL_CSS = `
  .subnav { margin-bottom: 14px; display: flex; flex-wrap: wrap; gap: 6px; }
  .hc-chip.on { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: var(--primary-color); }
  .opt { display: flex; align-items: flex-start; gap: 10px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--divider-color); cursor: pointer; flex: 1 1 200px; font-size: 13px; }
  .opt.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 8%, transparent); }
  .opt input { margin-top: 3px; }
  .opt ha-icon { color: var(--primary-color); margin-top: 1px; }
  .srow { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 10px 0; border-bottom: 1px solid color-mix(in srgb, var(--divider-color) 60%, transparent); }
  .srow:last-child { border-bottom: 0; }
  .sname { display: flex; align-items: center; gap: 8px; min-width: 260px; flex: 0 1 320px; font-size: 14px; }
  .sname ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .schips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; flex: 1; }
  .schip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px 2px 10px; border-radius: 999px; background: var(--secondary-background-color); font-size: 13px; }
  .schip ha-icon { --mdc-icon-size: 16px; }
  .schip.open { background: color-mix(in srgb, #0ea5e9 18%, transparent); }
  .schip .icon ha-icon { --mdc-icon-size: 14px; }
  .flowcard .row > .grow { flex: 1 1 260px; min-width: 0; }
  .wa-zone { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--secondary-text-color); }
  .wa-zone select { font: inherit; font-size: 13px; padding: 4px 8px; border-radius: 8px; border: 1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); }
  .addsel { max-width: 240px; font-size: 13px; padding: 4px 8px; }
  .persons { display: flex; flex-wrap: wrap; gap: 8px; }
  .person { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--divider-color); cursor: pointer; font-size: 14px; }
  .person.on { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 8%, transparent); }
  .hc-toggle { position: relative; display: inline-block; width: 46px; height: 26px; flex: none; }
  .hc-toggle input { opacity: 0; width: 0; height: 0; }
  .hc-toggle span { position: absolute; inset: 0; border-radius: 999px; background: var(--divider-color); transition: .2s; cursor: pointer; }
  .hc-toggle span::after { content: ""; position: absolute; left: 3px; top: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; transition: .2s; box-shadow: 0 1px 3px rgba(0,0,0,.3); }
  .hc-toggle input:checked + span { background: var(--primary-color); }
  .hc-toggle input:checked + span::after { transform: translateX(20px); }
  .flowcard .hc-flow { margin-top: 12px; }
  .legend { display: flex; gap: 14px; font-size: 12px; color: var(--secondary-text-color); flex-wrap: wrap; }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .legend i { width: 22px; height: 6px; border-radius: 3px; display: inline-block; }
  .legend i.off { background: color-mix(in srgb, var(--primary-text-color) 22%, transparent); }
  .dash-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 16px; align-items: start; }
  .dash-grid > .card { margin-bottom: 0; }
  @media (max-width: 900px) { .dash-grid { grid-template-columns: 1fr; } }
  .dl-list { display: flex; flex-direction: column; gap: 6px; }
  .dl-row { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 12px; background: var(--secondary-background-color); font-size: 14px; border: 1px solid transparent; user-select: none; }
  .dl-row.dragging { border-color: var(--primary-color); box-shadow: 0 6px 18px rgba(0,0,0,.15); background: var(--card-background-color); }
  .dl-row > ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .dl-handle { cursor: grab; touch-action: none; display: grid; place-items: center; padding: 4px; color: var(--secondary-text-color); }
  .dl-handle:active { cursor: grabbing; }
  .dl-kind { font-size: 11px; color: var(--secondary-text-color); }
  .dl-avail { display: flex; flex-wrap: wrap; gap: 6px; }
  .icon.plain:hover { color: var(--primary-color); }
  .icon[disabled] { opacity: .3; cursor: default; }
  .hide-group { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; margin: 6px 0; }
  .hide-group .lbl { min-width: 110px; }
  .preview-box { border: 2px dashed var(--divider-color); border-radius: 18px; padding: 12px; margin-top: 8px; }
  ha-icon.inl { --mdc-icon-size: 16px; vertical-align: -3px; }
  details summary { cursor: pointer; }
  /* Home Assistant gives custom panels no height, so 100% would shrink short pages to their content. */
  :host { display: block; height: 100vh; height: 100dvh; background: var(--primary-background-color); color: var(--primary-text-color); font-family: var(--paper-font-body1_-_font-family, Roboto, "Segoe UI", sans-serif); --side-w: 248px; }
  .layout { display: grid; grid-template-columns: var(--side-w) minmax(0, 1fr); height: 100%; }

  /* sidebar */
  .side { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--divider-color, #e0e0e0); background: var(--card-background-color, #fff); }
  .brand { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 22px 12px 18px; text-align: center; position: relative; }
  .brand ha-menu-button { position: absolute; left: 4px; top: 4px; }
  .logo { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 18px; flex: none; background: rgba(255,255,255,.92); box-shadow: 0 2px 8px rgba(0,0,0,.12); }
  .logo svg { display: block; }
  .appname { font-size: 22px; font-weight: 700; line-height: 1.05; letter-spacing: -.01em; }
  .appname span { display: block; }
  .version { padding: 2px 10px; border-radius: 999px; background: var(--secondary-background-color); color: var(--secondary-text-color); font-size: 11px; font-weight: 500; letter-spacing: .03em; }
  .nav { display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; overflow-y: auto; flex: 1 1 auto; min-height: 0; }
  .nav .tab { border: 0; background: transparent; color: var(--primary-text-color); font: inherit; font-size: 14px; padding: 11px 14px; border-radius: 12px; cursor: pointer; display: flex; gap: 14px; align-items: center; text-align: left; position: relative; transition: background .15s, color .15s; }
  .nav .tab:hover { background: var(--secondary-background-color, #f2f2f2); }
  .nav .tab.on { background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-color); font-weight: 600; }
  .nav .tab ha-icon { --mdc-icon-size: 21px; flex: none; }
  .nav .tab span { flex: 1; }
  .navbadge { background: var(--error-color, #db4437); color: #fff; border-radius: 10px; font-size: 11px; padding: 1px 7px; font-weight: 600; }
  .sidestat { margin: 10px 12px 14px; padding: 12px 14px; border-radius: 14px; background: var(--secondary-background-color); font-size: 13px; display: flex; flex-direction: column; gap: 8px; }
  .ssrow { display: flex; align-items: center; gap: 8px; }
  .ssrow.lu { color: var(--secondary-text-color); font-size: 12px; justify-content: space-between; line-height: 1.35; }
  .sidestat .dot { width: 10px; height: 10px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 3px color-mix(in srgb, #22c55e 25%, transparent); flex: none; }
  .sidestat.warn .dot { background: #f59e0b; box-shadow: 0 0 0 3px color-mix(in srgb, #f59e0b 25%, transparent); }
  [data-refresh].spin ha-icon { animation: hc-spin .8s linear infinite; }

  .navtoggle, .navhide { position: absolute; right: 6px; top: 6px; width: 40px; height: 40px; display: grid; place-items: center; }
  .navtoggle { right: 46px; }
  .navshow { display: none; width: 40px; height: 40px; flex: none; place-items: center; align-self: flex-start; position: relative; z-index: 1; }
  .navoff .navshow { display: grid; }
  .navoff .side { display: none; }

  /* content + header */
  .content { padding: 18px 24px 24px; width: 100%; box-sizing: border-box; height: 100%; overflow-y: auto; }
  .content > * { max-width: 1800px; margin-left: auto; margin-right: auto; }
  .top { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; position: relative; min-height: 64px; }
  .top.hero { min-height: 150px; align-items: flex-start; padding-top: 18px; }
  .ttl { position: relative; z-index: 1; min-width: 0; }
  .top h1 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: -.02em; line-height: 1.15; }
  .top.hero h1 { font-size: 46px; letter-spacing: -.03em; }
  .top .tag { color: var(--secondary-text-color); font-size: 14px; margin-top: 4px; }
  .top.hero .tag { font-size: 19px; color: color-mix(in srgb, var(--primary-text-color) 82%, transparent); }
  .house { position: absolute; left: 38%; right: 330px; bottom: -6px; height: 168px; width: auto; max-width: 640px; margin: 0 auto; z-index: 0; pointer-events: none; }
  .house .wall { fill: #2b2f35; stroke: rgba(255,255,255,.07); }
  .house .wall.up { fill: #30353c; }
  .house .roof { fill: #3a4048; }
  .house .win { fill: url(#hcglow); opacity: .82; stroke: rgba(60,40,20,.5); stroke-width: 1.5; filter: drop-shadow(0 0 8px rgba(255,160,70,.45)); }
  .house .win.off { fill: #1a1d21; filter: none; stroke: rgba(255,255,255,.08); }
  .house .mull { stroke: rgba(40,30,20,.55); stroke-width: 2; fill: none; }
  .house .tree ellipse { fill: #1b1f1d; }
  .house .ground { fill: rgba(255,255,255,.06); }
  .house .lightstrip { fill: #ffb35c; opacity: .7; filter: blur(1.5px); }
  .house .star { fill: #fff; opacity: .5; }
  .house .wood { fill: #4a3a2c; }
  .house .woodl { stroke: rgba(0,0,0,.25); stroke-width: 1.2; }
  .house .rail { stroke: rgba(255,255,255,.18); stroke-width: 1.4; fill: none; }
  .topr { margin-left: auto; display: flex; align-items: center; gap: 16px; z-index: 1; flex: none; }
  .wx { display: flex; align-items: center; gap: 10px; }
  .wx ha-icon { --mdc-icon-size: 34px; color: var(--secondary-text-color); }
  .wx .wt { font-size: 20px; font-weight: 600; line-height: 1.1; white-space: nowrap; }
  .wx .wt.sm { font-size: 14px; }
  .wx .ws { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; }
  .vsep { width: 1px; height: 40px; background: var(--divider-color); }

  /* menu reduced to icons */
  @media (min-width: 1101px) {
    .layout { transition: grid-template-columns .18s ease; }
    .layout.navmin { --side-w: 68px; }
    .navmin .brand { padding: 10px 4px 8px; }
    .navmin .brand ha-menu-button, .navmin :is(.navtoggle, .navhide) { position: static; }
    .navmin :is(.navtoggle, .navhide) { order: -1; }
    .navmin .brand { gap: 2px; }
    .navmin .logo { margin-top: 6px; }
    .navmin .logo { width: 44px; height: 44px; border-radius: 13px; }
    .navmin .logo svg { width: 35px; height: 35px; }
    .navmin :is(.appname, .version, .nav .tab span, .sidestat b, .ssrow.lu > span) { display: none; }
    .navmin .nav .tab { justify-content: center; padding: 12px 0; }
    .navmin .navbadge { position: absolute; top: 2px; right: 1px; font-size: 10px; padding: 1px 5px; }
    .navmin .sidestat { margin: 8px 8px 12px; padding: 12px 4px 6px; align-items: center; }
  }
  @media (prefers-reduced-motion: reduce) { .layout { transition: none; } }

  .layout.navoff { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  @media (max-width: 1100px) {
    .layout:not(.navoff) { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
    .side { border-right: 0; border-bottom: 1px solid var(--divider-color, #e0e0e0); flex-direction: row; align-items: center; min-width: 0; }
    .brand { flex-direction: row; padding: 6px 4px 6px 8px; gap: 8px; }
    .brand ha-menu-button { position: static; }
    .logo { width: 38px; height: 38px; border-radius: 11px; }
    .logo svg { width: 30px; height: 30px; }
    .appname { font-size: 16px; white-space: nowrap; }
    .appname span { display: inline; }
    .version, .sidestat { display: none; }
    .nav { flex-direction: row; overflow-x: auto; overflow-y: hidden; padding: 6px 8px; scrollbar-width: thin; }
    .nav .tab { flex: none; padding: 8px 12px; gap: 8px; white-space: nowrap; }
    .navtoggle, .navhide { position: static; flex: none; }
    .brand { gap: 4px; }
    .navmin .nav .tab:not(.on) span { display: none; }
    .house { left: 34%; right: 260px; height: 140px; }
    .top.hero h1 { font-size: 36px; }
  }
  @media (max-width: 760px) {
    .house { display: none; }
    .top.hero { min-height: 0; padding-top: 0; }
    .top { flex-wrap: wrap; gap: 10px; }
    .topr { margin-left: 0; }
    .top.hero h1 { font-size: 28px; }
    .top.hero .tag { font-size: 14px; }
  }
  @media (max-width: 600px) { .content { padding: 10px; } .appname { display: none; } .nav .tab { padding: 8px 10px; font-size: 13px; } .wx .wt { font-size: 16px; } .wx ha-icon { --mdc-icon-size: 26px; } }

  /* dashboard */
  captain-house-v1 { margin-bottom: 16px; --ch-line: var(--hc-line); --ch-radius: var(--hc-radius); }
  .dash { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 16px; align-items: start; }
  .dmain { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .dmain > .card, .dmain > .hint, .dmain > .hc-strip-card { margin: 0; }
  .dside { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  .dside > .card { margin: 0; }
  .kpirow { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
  .kt { position: relative; overflow: hidden; display: flex; align-items: center; gap: 14px; padding: 16px 16px 16px 16px; border-radius: 18px; background: var(--card-background-color); border: 1px solid var(--divider-color); min-height: 96px; min-width: 0; }
  .kring { position: relative; width: 64px; height: 64px; flex: none; display: grid; place-items: center; }
  .kring .hc-ring { position: absolute; inset: 0; width: 100%; height: 100%; }
  .kring ha-icon { --mdc-icon-size: 28px; color: var(--kc); }
  .kb { min-width: 0; position: relative; z-index: 1; }
  .kl::first-letter { text-transform: uppercase; }
  .kval.txt { font-size: 22px; overflow: hidden; text-overflow: ellipsis; }
  .kl { font-size: 13px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kval { font-size: 28px; font-weight: 600; letter-spacing: -.02em; line-height: 1.15; white-space: nowrap; }
  .kval small { font-size: 16px; font-weight: 500; margin-left: 4px; color: color-mix(in srgb, var(--primary-text-color) 80%, transparent); }
  .ks { font-size: 12px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ks .good { color: #22c55e; font-weight: 600; } .ks .bad { color: #f97316; font-weight: 600; }
  .kspark { position: absolute; right: 0; bottom: 4px; width: 38%; height: 26px; opacity: .7; pointer-events: none; }
  .drow { display: grid; gap: 16px; align-items: stretch; }
  .drow.r2 { grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); }
  .dcol { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
  .dcol > .card { margin: 0; }
  .dcol > .circc { flex: 1 1 auto; display: flex; flex-direction: column; }
  .circc .gauges { flex: 1; align-content: center; }
  .drow > .card { margin: 0; min-width: 0; }
  .card.pc { padding: 16px 18px; }
  .chead { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; min-height: 32px; }
  .chead .ct { font-size: 17px; font-weight: 600; letter-spacing: -.01em; }
  .cico { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: var(--ci, var(--primary-color)); background: color-mix(in srgb, var(--ci, var(--primary-color)) 14%, transparent); flex: none; }
  .cico ha-icon { --mdc-icon-size: 18px; }
  .cctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .more { display: inline-flex; align-items: center; color: var(--secondary-text-color); text-decoration: none; font-size: 13px; }
  .more:hover { color: var(--primary-text-color); }
  .more ha-icon { --mdc-icon-size: 18px; }
  .roomsc .hc-floors { margin-bottom: 12px; }
  .gauges { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 14px 8px; }
  .gauge { display: flex; flex-direction: column; align-items: center; gap: 4px; text-decoration: none; color: inherit; padding: 6px 2px; border-radius: 14px; transition: background .15s; }
  .gauge:hover { background: var(--hc-soft); }
  .gring { position: relative; width: 88px; height: 88px; }
  .gring .gv { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 600; letter-spacing: -.02em; }
  .gring .gv small { font-size: 12px; font-weight: 500; margin-left: 1px; }
  .gauge:not(.on) .hc-ring .arc { opacity: .45; filter: none; }
  .gn { font-size: 13px; font-weight: 600; text-align: center; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .gt { font-size: 13px; color: var(--secondary-text-color); }
  .trendc .histchart { margin-top: 0; }
  .histchart.lside { display: flex; gap: 14px; align-items: center; }
  .histchart.lside svg { flex: 1 1 auto; min-width: 0; }
  .histchart.lside .legend { flex-direction: column; gap: 10px; width: 136px; flex: none; margin: 0; }
  .histchart.lside .legend i, .trendc .legend i { width: 10px; height: 10px; border-radius: 50%; margin-right: 8px; }
  .histchart .ln { filter: drop-shadow(0 0 5px color-mix(in srgb, var(--lc) 45%, transparent)); }
  .quick { display: grid; grid-template-columns: repeat(auto-fit, minmax(88px, 1fr)); gap: 10px; }
  .qt { border: 1px solid var(--divider-color); background: var(--hc-soft); color: var(--primary-text-color); border-radius: 16px; padding: 18px 4px 14px; display: flex; flex-direction: column; align-items: center; gap: 10px; cursor: pointer; font: inherit; font-size: 12px; font-weight: 500; text-align: center; transition: background .15s, border-color .15s, transform .15s; min-width: 0; }
  .qt ha-icon { --mdc-icon-size: 30px; color: var(--qc); filter: drop-shadow(0 0 8px color-mix(in srgb, var(--qc) 40%, transparent)); }
  .qt:hover { border-color: color-mix(in srgb, var(--qc) 50%, transparent); transform: translateY(-1px); }
  .qt.on { background: color-mix(in srgb, var(--qc) 16%, transparent); border-color: color-mix(in srgb, var(--qc) 60%, transparent); }
  .qt span { max-width: 100%; overflow-wrap: anywhere; hyphens: auto; line-height: 1.25; }
  .wxc .wxnow { display: flex; align-items: center; gap: 16px; padding: 6px 4px 14px; }
  .wxc .wxnow ha-icon { --mdc-icon-size: 64px; filter: drop-shadow(0 0 14px rgba(250,204,21,.35)); }
  .wxc .wxt { font-size: 32px; font-weight: 600; letter-spacing: -.02em; line-height: 1.1; }
  .wxc .wxl { color: var(--secondary-text-color); font-size: 15px; }
  .fcast { display: grid; grid-template-columns: repeat(3, 1fr); border-top: 1px solid var(--divider-color); padding-top: 12px; }
  .fd { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 13px; }
  .fd + .fd { border-left: 1px solid var(--divider-color); }
  .fdl { color: var(--secondary-text-color); font-size: 12px; }
  .fd ha-icon { --mdc-icon-size: 26px; }
  .fdt small { color: var(--secondary-text-color); }
  .wxc.empty { display: flex; align-items: center; gap: 10px; color: var(--secondary-text-color); text-decoration: none; }
  .savec { display: flex; align-items: center; gap: 12px; text-decoration: none; color: inherit; border-color: color-mix(in srgb, #22c55e 35%, var(--divider-color)); background: linear-gradient(135deg, color-mix(in srgb, #22c55e 14%, var(--card-background-color)), var(--card-background-color)); }
  .savec.bad { border-color: color-mix(in srgb, #f97316 35%, var(--divider-color)); background: linear-gradient(135deg, color-mix(in srgb, #f97316 12%, var(--card-background-color)), var(--card-background-color)); }
  .savec .grow { display: flex; flex-direction: column; gap: 2px; }
  .savec b { font-size: 15px; }
  .sico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: color-mix(in srgb, #22c55e 20%, transparent); color: #22c55e; flex: none; }
  .savec.bad .sico { background: color-mix(in srgb, #f97316 20%, transparent); color: #f97316; }
  .statc .chead { margin-bottom: 8px; }
  .sl { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 13px; }
  .sl > ha-icon { --mdc-icon-size: 20px; color: #22c55e; flex: none; }
  .sl.warn > ha-icon { color: #f59e0b; }
  .sl > span { flex: 1; }
  .sl a { color: inherit; }
  .sl .icon { padding: 2px; }
  .brandc { position: relative; overflow: hidden; display: flex; align-items: center; gap: 14px; padding: 18px 18px 26px; }
  .brandc .blogo { flex: none; display: grid; place-items: center; }
  .brandc .bt { font-size: 20px; font-weight: 700; letter-spacing: -.01em; line-height: 1.1; }
  .brandc .bs { font-size: 13px; color: var(--secondary-text-color); font-style: italic; margin-top: 4px; }
  .brandc .wave { position: absolute; left: 0; right: 0; bottom: 0; width: 100%; height: 34px; }
  .brandc .wave path { fill: color-mix(in srgb, #fb923c 18%, transparent); }
  @media (max-width: 1500px) {
    .dash { grid-template-columns: minmax(0, 1fr); }
    .dside { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); }
    .dside .brandc { display: none; }
  }
  @media (max-width: 1250px) { .drow.r2 { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 1100px) { .kpirow { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 600px) {
    .kpirow { gap: 8px; } .kt { padding: 10px; gap: 8px; min-height: 0; } .kring { width: 44px; height: 44px; } .kring ha-icon { --mdc-icon-size: 20px; }
    .kval { font-size: 20px; } .kval small { font-size: 12px; } .kspark { display: none; }
    .quick { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .histchart.lside { flex-direction: column; align-items: stretch; } .histchart.lside .legend { flex-direction: row; flex-wrap: wrap; width: auto; }
    .card.pc { padding: 12px; }
    .gauges { grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); }
  }

  .hdrimg { position: absolute; top: -18px; right: 0; bottom: -8px; width: 70%; max-width: 1100px; z-index: 0; pointer-events: none; overflow: hidden;
    -webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 35%, #000 70%, transparent 100%), linear-gradient(180deg, #000 60%, transparent 100%); -webkit-mask-composite: source-in; mask-image: linear-gradient(90deg, transparent 0%, #000 35%, #000 70%, transparent 100%), linear-gradient(180deg, #000 60%, transparent 100%); mask-composite: intersect; }
  .hdrimg img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: .9; }
  .top.hero .topr { padding: 6px 10px; border-radius: 14px; }
  :host([data-hc-theme="anthracite"]) .top.hero .topr { background: rgba(20,22,25,.45); backdrop-filter: blur(6px); }
  @media (max-width: 760px) { .hdrimg { display: none; } }
  .imgrow { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 14px; border: 1px solid var(--divider-color); min-width: 0; }
  .imgrow.head { margin-bottom: 6px; }
  .imggrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(400px, 1fr)); gap: 10px; }
  .imgrow > .grow { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .imggrid .ibtns { flex-direction: column; align-items: stretch; }
  @media (max-width: 600px) { .imggrid { grid-template-columns: minmax(0, 1fr); } }
  .ithumb { width: 110px; height: 62px; border-radius: 10px; overflow: hidden; flex: none; position: relative; background: #202328; }
  .ithumb.wide { width: 220px; height: 80px; }
  .ithumb img, .ithumb svg { width: 100%; height: 100%; object-fit: cover; display: block; }
  .ithumb .house { position: static; height: 100%; width: 100%; max-width: none; }
  .ibtns { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .btn.upl { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  @media (max-width: 600px) { .ithumb.wide { width: 120px; height: 60px; } .imgrow { flex-wrap: wrap; } }
  :host(:not([data-hc-theme="anthracite"])) .house { display: none; }
  :host(:not([data-hc-theme="anthracite"])) .ithumb .house { display: block; }
  :host(:not([data-hc-theme="anthracite"])) .top.hero { min-height: 90px; }
  /* Anthrazit: surfaces, glow, sidebar */
  :host([data-hc-theme="anthracite"]) { accent-color: #ffb53e; background: radial-gradient(1200px 600px at 70% -10%, #23272d 0%, transparent 60%), #141619; }
  :host([data-hc-theme="anthracite"]) .side { background: linear-gradient(180deg, #1a1d21, #15171a); border-right-color: rgba(255,255,255,.05); }
  :host([data-hc-theme="anthracite"]) .logo { background: transparent; box-shadow: none; }
  :host([data-hc-theme="anthracite"]) .nav .tab { color: #c9cdd3; }
  :host([data-hc-theme="anthracite"]) .nav .tab ha-icon { color: #8d949d; }
  :host([data-hc-theme="anthracite"]) .nav .tab:hover { background: rgba(255,255,255,.04); }
  :host([data-hc-theme="anthracite"]) .nav .tab.on { background: linear-gradient(90deg, #503b1e 0%, #332b20 100%); color: #fff; box-shadow: inset 0 1px 0 rgba(255,255,255,.07), 0 6px 18px rgba(0,0,0,.35); }
  :host([data-hc-theme="anthracite"]) .nav .tab.on ha-icon { color: #ffb53e; }
  :host([data-hc-theme="anthracite"]) .nav .tab.on::before { content: ""; position: absolute; left: 0; top: 10px; bottom: 10px; width: 3px; border-radius: 3px; background: #ffb53e; box-shadow: 0 0 10px #ffb53e; }
  :host([data-hc-theme="anthracite"]) .version { background: rgba(255,255,255,.06); }
  :host([data-hc-theme="anthracite"]) .sidestat { background: #202328; border: 1px solid rgba(255,255,255,.06); }
  :host([data-hc-theme="anthracite"]) .card, :host([data-hc-theme="anthracite"]) .kt { background: linear-gradient(180deg, #212429, #1c1f23); border: 1px solid rgba(255,255,255,.06); box-shadow: 0 10px 30px rgba(0,0,0,.25), inset 0 1px 0 rgba(255,255,255,.035); }
  :host([data-hc-theme="anthracite"]) .card.soft { background: transparent; box-shadow: none; }
  :host([data-hc-theme="anthracite"]) .kt { background: radial-gradient(140% 120% at 100% 100%, color-mix(in srgb, var(--kc) 9%, transparent) 0%, transparent 55%), linear-gradient(180deg, #23262b, #1d2024); }
  :host([data-hc-theme="anthracite"]) .hint { border-color: rgba(255,255,255,.1); background: rgba(255,255,255,.02); }
  :host([data-hc-theme="anthracite"]) .qt { background: linear-gradient(180deg, #282c32, #212429); border-color: rgba(255,255,255,.06); }
  :host([data-hc-theme="anthracite"]) .wxc { background: radial-gradient(120% 90% at 0% 0%, rgba(250,204,21,.08), transparent 55%), linear-gradient(180deg, #23262b, #1c1f23); }
  :host([data-hc-theme="anthracite"]) .brandc { background: linear-gradient(160deg, #23262b, #191b1f); }
  :host([data-hc-theme="anthracite"]) input[type=text], :host([data-hc-theme="anthracite"]) input[type=number], :host([data-hc-theme="anthracite"]) input[type=time], :host([data-hc-theme="anthracite"]) select { background: #17191c; border-color: rgba(255,255,255,.1); }
  :host([data-hc-theme="anthracite"]) .btn { background: #2a2e34; border-color: rgba(255,255,255,.1); }
  :host([data-hc-theme="anthracite"]) .btn:hover { background: #33383f; }
  :host([data-hc-theme="anthracite"]) .btn.primary { background: linear-gradient(180deg, #ffcb71, #ffb53e); border-color: #ffb53e; color: #16181b; }
  :host([data-hc-theme="anthracite"]) .hc-toggle input:checked + span { background: #ffb53e; }
  :host([data-hc-theme="anthracite"]) .hc-toggle input:checked + span::after { background: #16181b; }
  :host([data-hc-theme="anthracite"]) .srctag.c { color: #86efac; }
  :host([data-hc-theme="anthracite"]) .allgood, :host([data-hc-theme="anthracite"]) .okv { color: #4ade80; }
  :host([data-hc-theme="anthracite"]) .warnbox { color: #fbbf24; }
  :host([data-hc-theme="anthracite"]) table.assign tr:hover td, :host([data-hc-theme="anthracite"]) tr.circrow:hover td { background: rgba(255,255,255,.03); }
  :host([data-hc-theme="anthracite"]) tr.circchart td { background: transparent; }
  :host([data-hc-theme="anthracite"]) .opt.on, :host([data-hc-theme="anthracite"]) .person.on { border-color: #ffb53e; background: rgba(255,255,255,.05); }
  :host([data-hc-theme="anthracite"]) .opt ha-icon { color: #ffb53e; }
  :host([data-hc-theme="anthracite"]) .roomitem ha-icon { color: #8d949d; }
  :host([data-hc-theme="anthracite"]) .roomitem.on { background: linear-gradient(90deg, #3a3f47, #2b2f35); color: #fff; }
  :host([data-hc-theme="anthracite"]) .roomitem.on ha-icon { color: #ffb53e; }
  :host([data-hc-theme="anthracite"]) .steps span { background: #ffb53e; color: #16181b; }
  :host([data-hc-theme="anthracite"]) svg.chart .bg { fill: #181a1e; }
  :host([data-hc-theme="anthracite"]) .hc-flowcard, :host([data-hc-theme="anthracite"]) .flowcard { background: linear-gradient(180deg, #212429, #1c1f23); }
  :host([data-hc-theme="anthracite"]) a.card.esum:hover { box-shadow: 0 10px 30px rgba(0,0,0,.35); border-color: rgba(255,255,255,.12); }
  :host([data-hc-theme="anthracite"]) ::-webkit-scrollbar { width: 10px; height: 10px; }
  :host([data-hc-theme="anthracite"]) ::-webkit-scrollbar-thumb { background: #33383f; border-radius: 10px; border: 2px solid #15171a; }
  :host([data-hc-theme="anthracite"]) ::-webkit-scrollbar-track { background: transparent; }
  .card { background: var(--card-background-color, var(--ha-card-background)); border-radius: 18px; border: 1px solid var(--divider-color); padding: 18px 20px; margin-bottom: 16px; box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 4px 16px rgba(0,0,0,.04); }
  .hint { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--secondary-text-color); padding: 10px 14px; border-radius: 12px; border: 1px dashed var(--divider-color); margin: 12px 0; }
  .hint a { color: var(--primary-color); }
  .zones .hc-zone:first-child { margin-top: 8px; }
  .zlist { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; }
  .zrow { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border-radius: 14px; background: var(--secondary-background-color); }
  .zrow .hc-zone-ico { align-self: center; }
  .zrow.new { background: transparent; border: 1px dashed var(--divider-color); margin-top: 12px; }
  .zrow .grow { min-width: 140px; }
  .zrow .field input[type=text] { width: 100%; box-sizing: border-box; }
  .zrow .field:not(.grow) input[type=text] { width: 150px; }
  .zcount { font-size: 12px; color: var(--secondary-text-color); align-self: center; white-space: nowrap; }
  .grid2.even { grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); margin-top: 0; }
  .grid2.even > .card { margin-bottom: 0; }
  .tablewrap { overflow-x: auto; margin-top: 12px; }
  table.assign { width: 100%; border-collapse: collapse; font-size: 14px; }
  table.assign th { text-align: left; font-size: 12px; font-weight: 500; color: var(--secondary-text-color); padding: 6px 10px; border-bottom: 1px solid var(--divider-color); }
  table.assign td { padding: 7px 10px; border-bottom: 1px solid color-mix(in srgb, var(--divider-color) 50%, transparent); }
  table.assign tr:hover td { background: var(--secondary-background-color); }
  table.assign .num { text-align: center; width: 90px; }
  table.assign select { width: 100%; max-width: 240px; }
  table.assign ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); }
  .steps { display: flex; flex-direction: column; gap: 8px; margin: 12px 0; }
  .steps > div { display: flex; align-items: center; gap: 10px; font-size: 14px; }
  .steps span { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; background: var(--primary-color); color: var(--text-primary-color, #fff); font-size: 12px; font-weight: 600; flex: none; }
  .examples { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 0 16px; }
  .examples pre { margin: 12px 0 0; }
  table.opts { border-collapse: collapse; font-size: 13px; margin-top: 8px; }
  table.opts td { padding: 4px 16px 4px 0; vertical-align: top; }
  .hc-kpi.preview { flex: 0 1 220px; }
  .offs { font-size: 12px; color: var(--warning-color, #ff9800); }
  .card.soft { background: transparent; }
  .msg { color: var(--secondary-text-color); }
  .row { display: flex; align-items: center; }
  .wrap { flex-wrap: wrap; }
  .gap { gap: 10px; }
  .grow { flex: 1; min-width: 0; }
  .small { font-size: 13px; margin-top: 8px; }
  .section { margin-top: 14px; }
  .h1 { font-size: 20px; font-weight: 500; }
  .h2 { font-size: 16px; font-weight: 500; display: flex; align-items: center; gap: 6px; }
  .h3 { font-size: 14px; font-weight: 500; margin-bottom: 6px; }
  .sub { color: var(--secondary-text-color); font-size: 13px; line-height: 1.45; }
  .sub a { color: var(--primary-color); }
  .mono { font-family: var(--code-font-family, monospace); font-size: 12px; }
  .lbl { color: var(--secondary-text-color); font-size: 13px; }
  pre { background: var(--secondary-background-color); padding: 10px 12px; border-radius: 8px; font-size: 12px; overflow-x: auto; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 14px; }
  .stats > div { background: var(--secondary-background-color); border-radius: 10px; padding: 10px 12px; font-size: 12px; color: var(--secondary-text-color); }
  .stats span { display: block; font-size: 22px; color: var(--primary-text-color); }
  .content > .hc-hero, .content > .hc-strip-card, .content > .hc-zwrap, .content > .hc-chips { margin-bottom: 12px; }
  .split { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 14px; align-items: start; }
  .roomlist { padding: 6px; position: sticky; top: 0; }
  .roomitem { display: flex; width: 100%; align-items: center; gap: 10px; border: 0; background: transparent; color: inherit; font: inherit; padding: 9px 10px; border-radius: 8px; cursor: pointer; text-align: left; }
  .roomitem:hover { background: var(--secondary-background-color); }
  .roomitem.on { background: color-mix(in srgb, var(--primary-color) 14%, transparent); color: var(--primary-color); }
  .badge { font-size: 11px; border-radius: 999px; padding: 2px 8px; background: color-mix(in srgb, var(--primary-color) 16%, transparent); color: var(--primary-color); }
  .badge.manual { background: color-mix(in srgb, var(--warning-color, #ff9800) 18%, transparent); color: var(--warning-color, #ff9800); }
  .count { font-size: 12px; color: var(--secondary-text-color); min-width: 14px; text-align: right; }
  .dim { opacity: .5; }
  .therms { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 0 14px; }
  .therm.editing { border-color: var(--primary-color); }
  .therm.disabled { opacity: .6; }
  .therm .hc-strip { margin-top: 8px; }
  .big { font-size: 24px; } .big small { font-size: 12px; color: var(--secondary-text-color); }
  .kv { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; color: var(--secondary-text-color); margin-top: 8px; }
  .kv b { color: var(--primary-text-color); font-weight: 500; }
  .btn { border: 1px solid var(--divider-color); background: var(--card-background-color); color: var(--primary-text-color); font: inherit; font-size: 13px; padding: 7px 12px; border-radius: 8px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .btn.primary { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  .btn[disabled] { opacity: .45; cursor: default; }
  .btn ha-icon { --mdc-icon-size: 17px; }
  .icon { border: 0; background: transparent; color: var(--secondary-text-color); cursor: pointer; padding: 4px; border-radius: 50%; }
  .icon:hover { color: var(--error-color, #db4437); }
  .field { display: inline-flex; flex-direction: column; gap: 3px; font-size: 12px; color: var(--secondary-text-color); }
  .field.inline { flex-direction: row; align-items: center; gap: 6px; }
  input[type=text], input[type=number], input[type=time], select { font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--secondary-background-color); border: 1px solid var(--divider-color); border-radius: 8px; padding: 6px 8px; min-width: 0; }
  input[type=number] { width: 80px; }
  .check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; cursor: pointer; }
  .check.block { display: flex; align-items: flex-start; gap: 10px; margin: 12px 0; }
  .check.block input { margin-top: 3px; }
  .editor { border-color: var(--primary-color); }
  .grid2 { display: grid; grid-template-columns: minmax(240px, 340px) minmax(0, 1fr); gap: 18px; margin-top: 12px; }
  @media (max-width: 1000px) { .grid2 { grid-template-columns: 1fr; } }
  .week { display: flex; flex-direction: column; gap: 6px; }
  .weekrow { display: grid; grid-template-columns: 26px 1fr 20px; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 8px; cursor: pointer; }
  .weekrow:hover { background: var(--secondary-background-color); }
  .weekrow.on { background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
  .weekrow .dl { font-weight: 500; font-size: 13px; }
  .weekrow .pc { font-size: 11px; color: var(--secondary-text-color); text-align: right; }
  .week .hc-axis { display: grid; grid-template-columns: 34px repeat(4, 1fr) 28px; margin-top: 0; }
  .chartwrap { width: 100%; }
  svg.chart { width: 100%; height: auto; touch-action: none; user-select: none; display: block; }
  svg.chart .bg { fill: var(--secondary-background-color); cursor: crosshair; }
  svg.chart .g { stroke: var(--divider-color); stroke-width: 1; pointer-events: none; }
  svg.chart .g.major { stroke-width: 1.6; }
  svg.chart .ax { fill: var(--secondary-text-color); font-size: 13px; pointer-events: none; }
  svg.chart rect:not(.bg) { pointer-events: none; }
  svg.chart .curve { fill: none; stroke: var(--primary-text-color); stroke-width: 2.5; stroke-linejoin: round; pointer-events: none; }
  svg.chart .now { stroke: var(--error-color, #db4437); stroke-width: 2; stroke-dasharray: 5 4; pointer-events: none; }
  svg.chart .pt { cursor: grab; }
  svg.chart .pt .hit { fill: transparent; }
  svg.chart .pt .dot { stroke: var(--card-background-color, #fff); stroke-width: 3; }
  svg.chart .pt.sel .dot { stroke: var(--primary-color); stroke-width: 4; }
  svg.chart .pt:hover .dot { r: 10; }
  svg.chart .lab { fill: var(--primary-text-color); font-size: 14px; font-weight: 500; pointer-events: none; }
  svg.chart .lab.small { font-size: 12px; font-weight: 400; fill: var(--secondary-text-color); }
  .pts { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
  .ptrow { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border-radius: 8px; font-size: 13px; }
  .ptrow.on { background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  .swatch { width: 14px; height: 14px; border-radius: 4px; }
  @media (max-width: 860px) {
    .split { grid-template-columns: minmax(0, 1fr); }
    .roomlist { display: flex; overflow-x: auto; gap: 4px; position: static; }
    .roomitem { width: auto; flex: none; white-space: nowrap; }
    .roomitem .grow { flex: none; }
  }

  /* ---- 1.5 */
  .hc-kpi .l .srctag { display: inline-block; }
  .hc-kpis .hc-kpi:has(.srctag) .l { overflow: visible; text-overflow: clip; max-width: none; }
  .detail { min-width: 0; }
  .roomkpis { order: 0; margin-top: 10px; }
  .roomkpis .hc-kpi { flex: 1 1 130px; padding: 8px 12px; }
  .histchart { margin-top: 6px; }
  .histchart svg { width: 100%; display: block; }
  .histchart .g { stroke: var(--divider-color, #e5e7eb); stroke-width: 1; }
  .histchart .g.v { stroke-dasharray: 2 4; }
  .histchart text { font-size: 11px; fill: var(--secondary-text-color); }
  .histchart.empty { color: var(--secondary-text-color); font-size: 13px; padding: 30px 0; text-align: center; }
  .histchart .legend, .flowcard .legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--secondary-text-color); margin-top: 6px; }
  .histchart .legend i { display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
  .boostactive { display: flex; align-items: center; gap: 10px; margin-top: 10px; padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, #f97316 14%, transparent); color: var(--primary-text-color); }
  .boostactive ha-icon { color: #f97316; }
  .hc-seg button.on.off { background: var(--secondary-text-color); color: #fff; }
  .h2.sect { margin: 18px 4px 8px; }
  .hsbadge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px 3px 6px; border-radius: 999px; background: color-mix(in srgb, var(--c) 14%, transparent); color: var(--c); font-size: 13px; font-weight: 500; white-space: nowrap; }
  .hsbadge ha-icon { --mdc-icon-size: 16px; }
  .flowdot { width: 10px; height: 10px; border-radius: 50%; background: var(--divider-color, #d1d5db); flex: none; }
  .flowdot.on { background: #ef4444; box-shadow: 0 0 0 0 rgba(239,68,68,.6); animation: hcpulse 1.6s infinite; }
  .flowdot.on.cool { background: #3b82f6; }
  @keyframes hcpulse { 0% { box-shadow: 0 0 0 0 rgba(239,68,68,.5); } 70% { box-shadow: 0 0 0 8px rgba(239,68,68,0); } 100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); } }
  @media (prefers-reduced-motion: reduce) { .flowdot.on { animation: none; } }
  table.circuits tr.flowing td { background: color-mix(in srgb, #ef4444 5%, transparent); }
  table.assign td.err { color: var(--error-color, #db4437); }
  .presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin-top: 12px; }
  .field.preset { border: 1px solid var(--divider-color, #e5e7eb); border-left: 4px solid var(--c); border-radius: 12px; padding: 8px 10px; }
  .field.preset ha-icon { --mdc-icon-size: 18px; color: var(--c); }
  .plans { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
  .planrow { display: grid; grid-template-columns: minmax(140px, 220px) minmax(0, 1fr) auto auto; gap: 12px; align-items: center; padding: 6px 4px; border-bottom: 1px solid var(--divider-color, #eee); }
  .planname { color: inherit; text-decoration: none; display: flex; flex-direction: column; min-width: 0; }
  .planname b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .planstrip svg { width: 100%; }
  @media (max-width: 600px) { .planrow { grid-template-columns: minmax(0, 1fr) auto auto; } .planstrip { grid-column: 1 / -1; order: 5; } }
  .srctag { font-size: 10px; text-transform: uppercase; letter-spacing: .03em; padding: 0 5px; border-radius: 4px; background: var(--secondary-background-color, #eee); color: var(--secondary-text-color); margin-left: 4px; }
  .srctag.c { background: color-mix(in srgb, #22c55e 18%, transparent); color: #15803d; }
  .rules { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; }
  .rule { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 12px; border: 1px solid var(--divider-color, #e5e7eb); color: inherit; text-decoration: none; }
  .rule:hover { background: var(--secondary-background-color, #f5f5f5); }
  .rule > ha-icon { color: var(--secondary-text-color); }
  .rule.on > ha-icon { color: var(--primary-color); }
  .rule .grow { display: flex; flex-direction: column; }
  .badge.off { background: var(--secondary-background-color, #eee); color: var(--secondary-text-color); }
  .msgs { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; }
  .msgrow { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 12px; border-left: 4px solid var(--c); background: color-mix(in srgb, var(--c) 7%, transparent); }
  .msgrow > ha-icon { color: var(--c); }
  .msgrow .badge.lvl { background: color-mix(in srgb, var(--c) 18%, transparent); color: var(--c); }
  .allgood { display: flex; align-items: center; gap: 10px; padding: 20px 4px; color: #16a34a; font-weight: 500; }
  .presetpick { margin-top: 8px; }
  .presetpick .hc-chip { border-left: 3px solid var(--c); }

  /* ---- 1.6 */
  .plantgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; margin-top: 14px; }
  .plantgrid > .card { margin: 0; }
  .plantcard .h2 { display: flex; align-items: center; gap: 8px; }
  .prows { display: flex; flex-direction: column; margin-top: 8px; }
  .prow { display: flex; align-items: center; gap: 10px; padding: 8px 2px; border-bottom: 1px solid var(--divider-color, #eee); }
  .prow > ha-icon { --mdc-icon-size: 20px; color: var(--secondary-text-color); flex: none; }
  .prow .pv { white-space: nowrap; }
  .prow .pv small { color: var(--secondary-text-color); }
  .prow.calc { background: color-mix(in srgb, #22c55e 5%, transparent); }
  .prow.alarmrow { background: color-mix(in srgb, var(--error-color, #db4437) 8%, transparent); }
  .icon-sp { width: 36px; flex: none; }
  .alarm { color: var(--error-color, #db4437); font-weight: 600; }
  .okv { color: #16a34a; font-weight: 500; }
  .err { color: var(--error-color, #db4437); }
  .plantedit { padding: 10px; margin: 4px 0 8px; border-radius: 12px; background: var(--secondary-background-color, #f5f5f5); }
  .plantedit input[type=number] { width: 110px; }
  .warnbox { display: flex; gap: 8px; align-items: flex-start; color: #b45309; font-size: 13px; margin-bottom: 8px; }
  .warnbox ha-icon { --mdc-icon-size: 18px; flex: none; }
  tr.circrow { cursor: pointer; }
  tr.circrow:hover td { background: var(--secondary-background-color, #f6f6f6); }
  tr.circchart td { background: var(--card-background-color, #fff); padding: 4px 8px 12px; }
  .chev { --mdc-icon-size: 18px; color: var(--secondary-text-color); }
  .circlist { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
  .circedit { border: 1px solid var(--divider-color, #e5e7eb); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
  .circedit .field select { max-width: 260px; }
  .circedit .field.grow { flex: 1 1 200px; min-width: 0; }
  .circedit .field.grow input { width: 100%; box-sizing: border-box; }
  @media (max-width: 600px) { .circedit .field, .circedit .field select { flex: 1 1 100%; max-width: none; } }
  /* ---- 1.1 Statistik anpassen */
  .ecust .schips { flex-wrap: wrap; }
  .ecust .hc-chip:not(.on) { opacity: .6; }
  .cedit { border: 1px solid var(--divider-color); border-radius: 14px; padding: 10px 12px; margin-top: 10px; }
  .cedit .field.grow input { width: 100%; box-sizing: border-box; }
  .cedit .addsel { max-width: 340px; }
  .schip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 4px 3px 10px; border-radius: 10px; background: var(--hc-soft, rgba(127,127,127,.08)); border: 1px solid var(--divider-color); font-size: 13px; }
  .schip button.icon { width: 26px; height: 26px; }
  .btn ha-icon + span { margin-left: 2px; }
  /* ---- 1.7 */
  .share { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
  .sharerow { display: grid; grid-template-columns: minmax(0, 220px) minmax(0, 1fr) 110px 48px; gap: 12px; align-items: center; font-size: 14px; }
  .sharerow .n { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sharerow .bar { height: 10px; border-radius: 6px; background: var(--hc-soft, rgba(0,0,0,.06)); overflow: hidden; }
  .sharerow .bar i { display: block; height: 100%; border-radius: 6px; }
  .sharerow .v { font-weight: 600; text-align: right; white-space: nowrap; }
  .sharerow .p { color: var(--secondary-text-color); text-align: right; font-size: 12px; }
  @media (max-width: 600px) { .sharerow { grid-template-columns: minmax(0, 1fr) 96px 40px; } .sharerow .bar { grid-column: 1 / -1; grid-row: 2; } }
  .histchart rect:hover { opacity: .8; }
  /* ---- 1.8 */
  .ruleedit .rsec { margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--divider-color, #e5e7eb); }
  .ruleedit .rlabel { font-weight: 600; margin-bottom: 6px; }
  .ruleedit .rpart { display: flex; align-items: flex-start; gap: 10px; padding: 8px 10px; border-radius: 10px; background: var(--hc-soft, rgba(0,0,0,.04)); margin-bottom: 8px; flex-wrap: wrap; }
  .ruleedit .rpart > b { min-width: 170px; padding-top: 22px; font-weight: 500; }
  .ruleedit .rpart > .row { flex: 1 1 300px; }
  .ruleedit .addsel { margin-top: 4px; max-width: 280px; }
  .ruleedit .field input[type=text] { min-width: 220px; }
  .days { display: inline-flex; gap: 4px; flex-wrap: wrap; }
  .days .day { display: inline-flex; align-items: center; padding: 4px 9px; border-radius: 999px; border: 1px solid var(--divider-color, #e5e7eb); cursor: pointer; font-size: 12px; color: var(--secondary-text-color); }
  .days .day input { display: none; }
  .days .day.on { background: var(--primary-color); border-color: var(--primary-color); color: var(--text-primary-color, #fff); }
  .rule.own .grow .sub { display: block; }
  .rule.own:not(.on) { opacity: .65; }
  .ovbanner { display: flex; align-items: center; gap: 12px; border-left: 4px solid #22c55e; }
  .ovbanner > ha-icon { color: #22c55e; }
  .ovbanner .grow { display: flex; flex-direction: column; }
  .utable { width: 100%; border-collapse: collapse; font-size: 14px; }
  .utable th { text-align: left; font-weight: 500; color: var(--secondary-text-color); font-size: 12px; padding: 6px 8px; }
  .utable td { padding: 6px 8px; border-top: 1px solid var(--divider-color, #e5e7eb); }
  .msgrow.ev .ts { color: var(--secondary-text-color); font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .msgrow.ev.ack { opacity: .7; }
  .btn.small { padding: 4px 10px; font-size: 12px; min-height: 0; }
  .content.ro input, .content.ro select, .content.ro textarea, .content.ro button:not([data-tab]):not([data-stab]):not([data-gotab]):not([data-goroom]):not([data-eperiod]):not([data-circ-open]):not([data-room-select]):not([data-floor-filter]):not([data-ev-filter]):not([data-ed-day]):not([data-trend]):not([data-refresh]):not([data-wopen]):not([data-more]) { pointer-events: none; opacity: .5; }
  .rohint { margin-bottom: 12px; }
  @media (max-width: 600px) { .ruleedit .rpart > b { padding-top: 0; min-width: 0; width: 100%; } .msgrow.ev { flex-wrap: wrap; } }
  .ehead-t { flex: 1 1 320px; min-width: 0; }
  .sub.eperiod { margin-top: 8px; }
  a.card.esum { display: block; text-decoration: none; color: inherit; }
  a.card.esum:hover { box-shadow: 0 2px 10px rgba(0,0,0,.08); }
  .field.comp .badge { font-size: 10px; margin-left: 4px; }
  /* ---- 1.1 own colours */
  .colrow { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
  .colfield { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--secondary-text-color); }
  .colpick { display: flex; align-items: center; gap: 8px; border: 1px solid var(--divider-color); border-radius: 12px; padding: 4px 6px; color: var(--primary-text-color); }
  .colpick input[type=color] { width: 34px; height: 28px; border: 0; padding: 0; background: none; cursor: pointer; border-radius: 6px; }
  .colpick.unset input[type=color] { opacity: .55; }
  .colpick code { flex: 1; font-size: 12px; }
  .colpre { display: inline-flex; align-items: center; gap: 6px; background: none; border: 1px solid var(--divider-color); border-radius: 12px; padding: 4px 10px 4px 4px; color: var(--primary-text-color); cursor: pointer; font: inherit; font-size: 13px; }
  .colpre i { display: inline-flex; align-items: center; gap: 3px; padding: 3px; border-radius: 8px; border: 1px solid rgba(127,127,127,.3); }
  .colpre b { font-size: 11px; padding: 2px 5px; border-radius: 5px; }
  .colpre s { width: 8px; height: 16px; border-radius: 3px; }
  .captain-look { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-top:10px; }
  .topr { max-width:100%; flex-wrap:wrap; }
  :host([data-hc-theme="light"]) { background:#f7f4ed; color:var(--primary-text-color); accent-color:#995b00; }
  :host([data-hc-theme="light"]) .side { background:linear-gradient(#fffefa,#f8f2e7); }
  :host([data-hc-theme="light"]) .nav .tab.on,
  :host([data-hc-theme="light"]) .roomitem.on { background:#ffebbf; color:#764300; }
  :host([data-hc-theme="light"]) .btn.primary { background:#ffb53e; color:#261b09; border-color:#ffb53e; }
  :host([data-hc-theme="light"]) .card, :host([data-hc-theme="light"]) .kt {
    border-color:var(--hc-line); box-shadow:0 4px 16px #66460c0b;
  }
  :host([data-hc-theme="anthracite"]) .appname span:last-child { color:var(--primary-color); }
  :host([data-hc-theme="light"]) .appname span:last-child { color:var(--primary-color); }
  :host([data-hc-bg]) { background: var(--hcu-bg); }
  :host([data-hc-bg]) .side { background: color-mix(in srgb, var(--hcu-bg) 85%, var(--primary-text-color) 4%); }
  :host([data-hc-card]) .card, :host([data-hc-card]) .kt, :host([data-hc-card]) .wxc, :host([data-hc-card]) .brandc, :host([data-hc-card]) .hc-flowcard, :host([data-hc-card]) .flowcard { background: var(--hcu-card); }
  :host([data-hc-card]) .qt, :host([data-hc-card]) .sidestat, :host([data-hc-card]) .btn, :host([data-hc-card]) .ithumb { background: var(--hc-surface-2); }
  :host([data-hc-card]) .nav .tab.on, :host([data-hc-card]) .roomitem.on { background: var(--hc-surface-3); color: var(--primary-text-color); }
  :host([data-hc-card]) input[type=text], :host([data-hc-card]) input[type=number], :host([data-hc-card]) input[type=time], :host([data-hc-card]) select { background: color-mix(in srgb, var(--hcu-card) 90%, var(--primary-background-color)); color: var(--primary-text-color); }
  :host([data-hc-card]) svg.chart .bg { fill: var(--hc-surface-2); }
  :host([data-hc-card]) .house .wall { fill: var(--hc-surface-3); }
  :host([data-hc-text]) .nav .tab, :host([data-hc-text]) .nav .tab.on, :host([data-hc-text]) .roomitem.on { color: var(--hcu-text); }
  :host([data-hc-text]) .nav .tab ha-icon, :host([data-hc-text]) .roomitem ha-icon { color: var(--secondary-text-color); }
  :host([data-hc-text]) .nav .tab:hover, :host([data-hc-text]) .version, :host([data-hc-text]) .hint { background: var(--hc-soft); }
  :host([data-hc-text]) .card, :host([data-hc-text]) .kt, :host([data-hc-text]) .sidestat, :host([data-hc-text]) .btn, :host([data-hc-text]) .qt { border-color: var(--hc-line); }
  :host([data-hc-bg]) .top.hero .topr { background: color-mix(in srgb, var(--hcu-bg) 65%, transparent); }
  :host([data-hc-card]) .hc-toggle span { background: var(--hc-surface-3); }
  :host([data-hc-accent]) .btn.primary, :host([data-hc-accent]) .steps span, :host([data-hc-accent]) .hc-chip.on { background: var(--hcu-accent); border-color: var(--hcu-accent); color: var(--hcu-on-accent); }
  :host([data-hc-accent]) .hc-toggle input:checked + span { background: var(--hcu-accent); }
  :host([data-hc-accent]) .hc-toggle input:checked + span::after { background: var(--hcu-on-accent); }
  /* ---- 1.2 start page editor */
  .dmain.wgrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-flow: row dense; gap: 16px; align-items: stretch; }
  .w { min-width: 0; display: flex; flex-direction: column; position: relative; }
  .w > .card, .w > .wbody > .card, .w .wstack > * { margin: 0; }
  .w > .card, .wbody > .card { flex: 1 1 auto; }
  .wbody { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; }
  .wgrid > .w.s1 { grid-column: span 1; } .wgrid > .w.s2 { grid-column: span 2; } .wgrid > .w.s3 { grid-column: 1 / -1; }
  .wgrid > .w.tall { grid-row: span 2; }
  .wgrid > .w.ismin { align-self: start; }
  .wstack { display: flex; flex-direction: column; gap: 12px; }
  .w .circc { display: flex; flex-direction: column; }
  .dside > .w { display: block; }
  .wmin { display: flex; align-items: center; gap: 10px; width: 100%; font: inherit; color: var(--primary-text-color); cursor: pointer; text-align: left; }
  .wmin .ct { font-size: 16px; font-weight: 600; }
  .notec .ntext { font-size: 15px; line-height: 1.5; white-space: normal; overflow-wrap: anywhere; }
  .entc .erow { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 4px; border: 0; border-top: 1px solid var(--divider-color); background: none; color: var(--primary-text-color); font: inherit; cursor: pointer; text-align: left; }
  .entc .erow:first-of-type { border-top: 0; }
  .entc .erow ha-icon { color: var(--secondary-text-color); --mdc-icon-size: 20px; }
  .entc .erow b { font-weight: 600; white-space: nowrap; }
  .entc .erow.off { opacity: .55; cursor: default; }
  .btn.ghost { background: transparent; }
  .hbar { margin-bottom: 16px; border: 1px dashed color-mix(in srgb, var(--primary-color) 55%, transparent); }
  .hbar .field.grow input { width: 100%; box-sizing: border-box; }
  .dash.editing .w { outline: 1px dashed color-mix(in srgb, var(--primary-text-color) 28%, transparent); outline-offset: 4px; border-radius: 18px; }
  .dash.editing .wbody { pointer-events: none; opacity: .9; }
  .dash.editing .dside, .dash.editing .dmain { min-height: 80px; }
  .wtools { display: flex; align-items: center; gap: 4px; padding: 4px 6px; margin-bottom: 6px; border-radius: 12px; background: var(--hc-soft, rgba(127,127,127,.08)); font-size: 13px; flex-wrap: nowrap; min-width: 0; }
  .wtools > * { flex: none; }
  .wtools .wname { flex: 0 1 auto; min-width: 0; overflow: hidden; }
  .wtools .wname span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wtools .grow { flex: 1 1 0; min-width: 0; }
  .wtools .icon { width: 30px; height: 30px; }
  .wtools .whandle { cursor: grab; touch-action: none; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 8px; }
  .wtools .whandle:hover { background: var(--hc-soft); }
  .wtools .wname { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }
  .wtools .wname ha-icon { --mdc-icon-size: 16px; color: var(--secondary-text-color); }
  .wtools button.on { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 14%, transparent); }
  .wsz { display: inline-flex; border: 1px solid var(--divider-color); border-radius: 8px; overflow: hidden; }
  .wsz button { border: 0; background: none; color: var(--secondary-text-color); font: inherit; font-size: 12px; font-weight: 600; padding: 4px 8px; cursor: pointer; }
  .wsz button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .wcfg { padding: 10px 12px; margin-bottom: 8px; border-radius: 12px; border: 1px solid var(--divider-color); display: flex; flex-direction: column; gap: 8px; }
  .wcfg .field input, .wcfg .field textarea { width: 100%; box-sizing: border-box; }
  .wcfg textarea { font: inherit; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--divider-color); background: transparent; color: var(--primary-text-color); resize: vertical; }
  .wcfg .hc-chip b { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; font-size: 11px; background: color-mix(in srgb, currentColor 18%, transparent); }
  .wempty { display: flex; align-items: center; gap: 10px; color: var(--secondary-text-color); min-height: 60px; }
  .wdrop { display: none; }
  .dash.editing .wdrop { display: grid; place-items: center; grid-column: 1 / -1; min-height: 56px; border: 1px dashed var(--divider-color); border-radius: 16px; color: var(--secondary-text-color); font-size: 13px; }
  .dash.editing .w { cursor: grab; user-select: none; -webkit-user-select: none; }
  .dash.editing .wcfg { cursor: auto; user-select: text; -webkit-user-select: text; }
  .content.wmoving, .content.wmoving * { cursor: grabbing !important; }
  .w.wdragging { opacity: .35; }
  .wline { position: fixed; z-index: 49; border-radius: 2px; background: var(--primary-color); box-shadow: 0 0 10px var(--primary-color); pointer-events: none; }
  .wline[hidden] { display: none; }
  .wghost { position: fixed; z-index: 50; overflow: hidden; pointer-events: none; opacity: .9; box-shadow: 0 16px 40px rgba(0,0,0,.35); border-radius: 18px; background: var(--card-background-color); }
  @media (max-width: 1250px) { .dmain.wgrid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .wgrid > .w.s2 { grid-column: 1 / -1; } }
  @media (max-width: 760px) { .dmain.wgrid { grid-template-columns: minmax(0, 1fr); } .wgrid > .w.s1, .wgrid > .w.s2 { grid-column: 1 / -1; } .wgrid > .w.tall { grid-row: auto; } }
  @media (max-width: 1500px) { .dside > .w { display: block; } }
  .ctc .erow small { display: block; font-size: 12px; color: var(--secondary-text-color); font-weight: 400; }
  .ctc .erow.open ha-icon { color: #38bdf8; }
  .ctc .erow.open b { color: #38bdf8; }
  .ctc .erow b small { color: var(--secondary-text-color); font-weight: 400; }
  .ctc .badge.warn { background: color-mix(in srgb, #38bdf8 18%, transparent); color: #38bdf8; }
  .ctc details.ctclosed summary { cursor: pointer; font-size: 13px; color: var(--secondary-text-color); padding: 8px 4px 4px; }
`;

if (!customElements.get("heating-captain-panel")) customElements.define("heating-captain-panel", HeatingCaptainPanel);
