// Both integrations ship this module independently. Only the browser preference is shared.
const KEY = "captain.appearance.v1";
const EVENT = "captain-appearance-change";
const choices = ["light", "dark", "default"];
let fallback;

export function appearance() {
  if (fallback) return fallback;
  try {
    const value = localStorage.getItem(KEY);
    if (choices.includes(value)) return value;
  } catch { /* Storage may be disabled in an embedded dashboard. */ }
  return "default";
}

function choose(mode) {
  try {
    if (mode === "default") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
    fallback = undefined;
  } catch { fallback = mode; }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { mode, transient: !!fallback } }));
}

export function observeAppearance(refresh) {
  const update = (event) => {
    if (event.type === "storage" && event.key !== KEY && event.key !== null) return;
    fallback = event.detail?.transient ? event.detail.mode : undefined;
    refresh();
  };
  window.addEventListener(EVENT, update);
  window.addEventListener("storage", update);
  refresh();
  return () => {
    window.removeEventListener(EVENT, update);
    window.removeEventListener("storage", update);
  };
}

const labels = {
  de: ["Hell", "Dunkel", "Standard", "Darstellung in diesem Browser", "Einstellungen der Integration verwenden"],
  en: ["Light", "Dark", "Default", "Appearance in this browser", "Use integration settings"],
  fr: ["Clair", "Sombre", "Défaut", "Apparence dans ce navigateur", "Utiliser les paramètres de l’intégration"],
};

class CaptainAppearance extends HTMLElement {
  connectedCallback() {
    const [light, dark, standard, group, hint] = labels[this.lang] || labels.en;
    const root = this.shadowRoot || this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display:inline-flex; vertical-align:middle; max-width:100%; }
        div { display:flex; flex-wrap:wrap; gap:3px; padding:4px; border-radius:14px;
          background:color-mix(in srgb,var(--primary-text-color) 7%,var(--card-background-color,#202125)); }
        button { display:inline-flex; align-items:center; justify-content:center; gap:5px;
          font:inherit; font-size:13px; font-weight:600; color:var(--primary-text-color); background:transparent;
          padding:7px 10px; min-height:32px; border:none; border-radius:10px; cursor:pointer; }
        button:hover { background:rgba(255,181,62,.17); }
        button[aria-pressed=true] { background:#ffb53e; color:#261b09; box-shadow:0 2px 8px #ad640325; }
        ha-icon { --mdc-icon-size:16px; }
        @media (pointer:coarse) { button { min-height:44px; } }
        @media (max-width:480px) { button { padding:6px; font-size:12px; } }
      </style>
      <div role="group" aria-label="${group}">
        <button type="button" data-mode="light"><ha-icon icon="mdi:white-balance-sunny"></ha-icon>${light}</button>
        <button type="button" data-mode="dark"><ha-icon icon="mdi:weather-night"></ha-icon>${dark}</button>
        <button type="button" data-mode="default" title="${hint}">${standard}</button>
      </div>`;
    const buttons = root.querySelectorAll("button");
    buttons.forEach(button => { button.onclick = () => choose(button.dataset.mode); });
    this._stop = observeAppearance(() => {
      const mode = appearance();
      buttons.forEach(button => button.setAttribute("aria-pressed", String(mode === button.dataset.mode)));
    });
  }
  disconnectedCallback() { this._stop?.(); }
}

if (!customElements.get("captain-appearance-v1")) customElements.define("captain-appearance-v1", CaptainAppearance);
