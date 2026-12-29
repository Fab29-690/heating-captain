import { appearance, observeAppearance } from "./captain-appearance.js";

/* Heating Captain – dashboard card and shared UI helpers.
 *
 *   type: custom:heating-captain-card
 *   title: Heizung            # optional
 *   areas: [wohnzimmer, kuche] # optional, empty = every room with a thermostat
 *   show_header: true          # global Automatik/Manuell + profile
 *   show_curve: true           # today's heating curve per room
 *   columns: auto              # auto | 1 | 2 | 3
 *   group_zones: true          # rooms grouped by Bereich (Wohn-, Schlaf-, Kinderbereich …)
 *   zone: kinderbereich        # optional: only this Bereich
 *   floor: erdgeschoss         # optional: only this Etage (ID or name)
 *   show_outdoor: true         # outside temperature (entity from the settings)
 *   outdoor_entity: weather.home # optional: own entity for this card
 *   show_floors: true          # Etagen-Auswahl (when rooms are assigned to floors)
 *   compact: false             # smaller tiles without curve
 *   show_images: true          # room pictures (own upload or built-in illustration)
 *
 * Loaded automatically by the integration – no dashboard resource needed.
 */

const HC_DOMAIN = "heating_captain";
const HC_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const HC_DAY_LABELS = { mon: "Mo", tue: "Di", wed: "Mi", thu: "Do", fri: "Fr", sat: "Sa", sun: "So" };
const HC_DAY_NAMES = { mon: "Montag", tue: "Dienstag", wed: "Mittwoch", thu: "Donnerstag", fri: "Freitag", sat: "Samstag", sun: "Sonntag" };

const hcEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hcMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const hcTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const hcFmt = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "–" : HC_LANG === "en" ? Number(v).toFixed(d) : Number(v).toFixed(d).replace(".", ","));
const hcDayKey = (date = new Date()) => HC_DAYS[(date.getDay() + 6) % 7];

/* ---------------------------------------------------------------- languages
 * The UI is written in German; HC_I18N holds English and French.
 * hcTranslate() translates a rendered shadow root (text nodes, title,
 * placeholder), hcT() translates a single string, with {name} placeholders.
 */
let HC_LANG = "de";
const HC_LANGS = ["de", "en", "fr"];
let HC_MISSING = null; // set to a Set() for development: collects untranslated texts

/** Language from the settings ("auto" follows Home Assistant). */
function hcSetLang(snap, hass) {
  const pref = snap?.settings?.language || "auto";
  let lang = pref !== "auto" ? pref : (hass?.locale?.language || hass?.language || navigator.language || "de");
  lang = String(lang).slice(0, 2).toLowerCase();
  HC_LANG = HC_LANGS.includes(lang) ? lang : "en";
  return HC_LANG;
}

function hcFill(s, vars) {
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m)) : s;
}

function hcLookup(text) {
  const dict = HC_I18N[HC_LANG];
  if (!dict) return null;
  if (Object.prototype.hasOwnProperty.call(dict, text)) return dict[text];
  for (const [re, out] of HC_I18N_PATTERNS[HC_LANG] || []) if (re.test(text)) return text.replace(re, out);
  return null;
}

/** Translate one German UI string. */
function hcT(text, vars) {
  if (HC_LANG === "de") return hcFill(text, vars);
  const hit = hcLookup(text);
  if (hit === null && HC_MISSING) HC_MISSING.add(text);
  return hcFill(hit ?? text, vars);
}

function hcTranslateText(raw) {
  const text = raw.trim();
  if (!text || !/[A-Za-zÄÖÜäöüß]/.test(text)) return raw;
  let hit = hcLookup(text);
  if (hit === null && text.includes(" · ")) {
    const parts = text.split(" · ").map((p) => hcLookup(p) ?? p);
    if (parts.join(" · ") !== text) hit = parts.join(" · ");
  }
  if (hit === null) { if (HC_MISSING) HC_MISSING.add(text); return raw; }
  const lead = raw.match(/^\s*/)[0];
  const trail = raw.match(/\s*$/)[0];
  return lead + hit + trail;
}

/** Translate everything that was rendered into root (no-op in German). */
function hcTranslate(root) {
  if (HC_LANG === "de" || !root) return;
  const skip = new Set(["STYLE", "SCRIPT", "PRE", "TEXTAREA"]);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n = walker.currentNode;
  while (n) {
    if (n.nodeType === 3) {
      if (!skip.has(n.parentNode?.nodeName) && !n.parentNode?.closest?.("[data-notr]")) {
        const v = hcTranslateText(n.nodeValue);
        if (v !== n.nodeValue) n.nodeValue = v;
      }
    } else if (n.nodeType === 1 && !n.hasAttribute("data-notr")) {
      for (const attr of ["title", "placeholder", "aria-label"]) {
        if (n.hasAttribute(attr)) {
          const v = hcTranslateText(n.getAttribute(attr));
          if (v !== n.getAttribute(attr)) n.setAttribute(attr, v);
        }
      }
    }
    n = walker.nextNode();
  }
}

const HC_I18N = {
  en: {
    "Übersicht": "Overview", "Bereiche & Etagen": "Zones & floors", "Räume & Zeitpläne": "Rooms & schedules", "Profile": "Profiles", "Dashboard": "Dashboard", "Einstellungen": "Settings",
    "Lade …": "Loading …", "Heizung": "Heating", "Automatik aktiv": "Automatic mode", "Manueller Betrieb": "Manual mode",
    "Manueller Betrieb – es werden keine Temperaturen gesendet": "Manual mode – no temperatures are sent", "Automatik · Profil „{p}“": "Automatic · profile “{p}”",
    "Automatik": "Automatic", "Manuell": "Manual", "Auto": "Auto", "Komfort": "Comfort", "Homeoffice": "Home office", "Urlaub": "Holiday",
    "Ø innen": "Ø indoors", "Räume heizen": "rooms heating", "in Automatik": "in automatic mode", "Außen": "Outside",
    "Alle Etagen": "All floors", "Ohne Etage": "No floor", "Erdgeschoss": "Ground floor", "Untergeschoss": "Basement", "Obergeschoss": "Upper floor", "1. Obergeschoss": "1st floor", "2. Obergeschoss": "2nd floor", "Dachgeschoss": "Attic",
    "Wohnbereich": "Living area", "Schlafbereich": "Sleeping area", "Kinderbereich": "Children's area", "Weitere Räume": "Other rooms", "Ohne Raum": "No room",
    "Profil für alle Räume im Bereich": "Profile for all rooms in this zone", "Profil: global": "Profile: global", "Profil: gemischt": "Profile: mixed",
    "Räume dieses Bereichs sind unterschiedlich eingestellt": "Rooms in this zone have different settings",
    "Automatik aktiv – klicken für Manuell": "Automatic – click for manual", "Manuell – klicken für Automatik": "Manual – click for automatic",
    "Zeitplan": "Schedule", "Heizt": "Heating", "Nicht erreichbar": "Unavailable", "Global manuell": "Globally manual",
    "Kälter": "Cooler", "Wärmer": "Warmer", "Solltemperatur am Thermostat": "Target temperature at the thermostat", "Soll": "Target",
    "Plan jetzt": "Schedule now", "Zeitplan pausiert": "Schedule paused", "Plan wäre": "Schedule would be", "24 Uhr": "24 h",
    "Mo": "Mon", "Di": "Tue", "Mi": "Wed", "Do": "Thu", "Fr": "Fri", "Sa": "Sat", "So": "Sun",
    "Montag": "Monday", "Dienstag": "Tuesday", "Mittwoch": "Wednesday", "Donnerstag": "Thursday", "Freitag": "Friday", "Samstag": "Saturday", "Sonntag": "Sunday",
    "morgen": "tomorrow", "ab {when} → {temp}°": "from {when} → {temp}°",
    "Klar": "Clear", "Bewölkt": "Cloudy", "Unwetter": "Severe weather", "Nebel": "Fog", "Hagel": "Hail", "Gewitter": "Thunderstorm", "Teils bewölkt": "Partly cloudy",
    "Starkregen": "Heavy rain", "Regen": "Rain", "Schnee": "Snow", "Schneeregen": "Sleet", "Sonnig": "Sunny", "Windig": "Windy",
    "Tipp: Unter": "Tip: under", "eine Wetter-Entität oder einen Außenfühler wählen, dann siehst du hier die Außentemperatur.": "choose a weather entity or an outdoor sensor to see the outside temperature here.",
    "Keine Räume mit Thermostat.": "No rooms with a thermostat.", "Keine Räume mit Thermostat auf dieser Etage.": "No rooms with a thermostat on this floor.",
    "Räume zuordnen": "Assign rooms", "Raum": "Room", "Räume": "Rooms", "Thermostate": "Thermostats", "Etage": "Floor", "Bereich": "Zone", "Bereiche": "Zones", "Etagen": "Floors",
    "Jeder Raum kann zu genau einem Bereich und einer Etage gehören. Die Etagen sind die Etagen von Home Assistant – sie gelten also auch im übrigen Home Assistant (Einstellungen → Bereiche & Zonen).": "Each room can belong to exactly one zone and one floor. Floors are Home Assistant's own floors, so they also apply everywhere else in Home Assistant (Settings → Areas & zones).",
    "– keine Etage –": "– no floor –", "– kein Bereich –": "– no zone –", "– keine –": "– none –",
    "Fassen Räume zusammen, z. B. Kinder-, Wohn- oder Schlafbereich. In der Übersicht kannst du je Bereich Automatik/Manuell und ein Profil setzen. Für Automationen gibt es je Bereich einen Schalter": "Group rooms together, e.g. children's, living or sleeping area. In the overview you can set automatic/manual and a profile per zone. For automations there is one switch per zone:",
    "Name": "Name", "Symbol": "Icon", "Nach oben": "Move up", "Nach unten": "Move down", "Speichern": "Save", "Bereich löschen": "Delete zone",
    "Neuer Bereich": "New zone", "z. B. Gästebereich": "e.g. guest area", "Anlegen": "Create", "Noch keine Bereiche.": "No zones yet.",
    "Ebene: 0 = Erdgeschoss, negative Zahlen für Keller/Untergeschoss. Die Übersicht lässt sich danach nach Etage filtern.": "Level: 0 = ground floor, negative numbers for basement levels. The overview can then be filtered by floor.",
    "Ebene": "Level", "Schnell anlegen": "Quick add", "Neue Etage": "New floor", "z. B. Spitzboden": "e.g. loft", "In Home Assistant sind noch keine Etagen angelegt.": "No floors have been created in Home Assistant yet.",
    "Keine Räume in Home Assistant.": "No rooms in Home Assistant.", "Kein Thermostat zugeordnet": "No thermostat assigned", "Profil für diesen Raum": "Profile for this room",
    "Diesem Raum ist kein Thermostat zugeordnet.": "No thermostat is assigned to this room.",
    "ist": "now", "Soll am Thermostat": "Target at thermostat", "Modus Thermostat": "Thermostat mode", "Von Heating Captain steuern": "Control with Heating Captain",
    "Wie in Home Assistant (kein Raum)": "As in Home Assistant (no room)",
    "Wird zur Plantemperatur addiert, bevor sie ans Thermostat geht. Beispiel: −1 °C, wenn das Thermostat zu warm misst.": "Added to the scheduled temperature before it is sent to the thermostat. Example: −1 °C if the thermostat reads too warm.",
    "Offset": "Offset", "Heizkurve bearbeiten": "Edit heating curve", "Editor schließen": "Close editor",
    "Verwerfen": "Discard", "Profil": "Profile", "Schaltpunkt löschen": "Delete switch point", "Schaltpunkt hinzufügen": "Add switch point",
    "Keine Schaltpunkte – es gilt die Temperatur vom Vortag.": "No switch points – the previous day's temperature applies.",
    "Mo–Fr": "Mon–Fri", "Sa–So": "Sat–Sun", "Alle": "All", "Übernehmen": "Apply", "Zeitplan auf andere Thermostate übertragen": "Copy schedule to other thermostats", "Übertragen": "Copy",
    "Jedes Profil hat für jedes Thermostat einen eigenen Wochenplan. Das aktive Profil gilt für alle Räume, außer ein Raum hat ein eigenes Profil gewählt. Profilwechsel per Automation: Entität": "Each profile has its own weekly schedule for every thermostat. The active profile applies to all rooms unless a room has chosen its own profile. Switch profiles in automations with the entity",
    "oder Aktion": "or the action", "Umbenennen": "Rename", "aktiv": "active", "Profil löschen": "Delete profile", "Aktivieren": "Activate", "Neues Profil": "New profile", "z. B. Gäste": "e.g. guests", "Zeitpläne kopieren von": "Copy schedules from",
    "Ins Dashboard einfügen": "Add to a dashboard", "Dashboard öffnen und oben rechts auf": "Open a dashboard and tap", "Bearbeiten": "Edit", "(Stift) tippen.": "(pencil) in the top right.",
    "Karte hinzufügen": "Add card", "wählen und nach": "and search for", "„Heating Captain“": "“Heating Captain”", "suchen.": ".",
    "Optionen im Karten-Editor einstellen – oder unten ein Beispiel kopieren und im Code-Editor einfügen.": "Set the options in the card editor – or copy an example below and paste it into the code editor.",
    "Die Karte wird von der Integration automatisch geladen, eine Dashboard-Ressource ist nicht nötig. Am schönsten wirkt sie in einer Ansicht vom Typ „Panel“ oder als volle Breite in einer Abschnittsansicht.": "The card is loaded automatically by the integration, no dashboard resource is needed. It looks best in a “Panel” view or at full width in a sections view.",
    "Komplette Übersicht": "Complete overview", "Alle Räume nach Bereichen, mit Außentemperatur, Automatik/Manuell und Profilen.": "All rooms by zone, with outside temperature, automatic/manual and profiles.",
    "Kopieren": "Copy", "Ein Bereich": "One zone", "Nur die Räume eines Bereichs – praktisch z. B. für ein Tablet im Kinderzimmer.": "Only the rooms of one zone – handy e.g. for a tablet in the children's room.",
    "Eine Etage": "One floor", "Nur die Räume einer Etage.": "Only the rooms of one floor.", "Kompakt": "Compact", "Kleine Kacheln ohne Heizkurve, ohne Kopfbereich – passt gut in eine Seitenleiste.": "Small tiles without heating curve or header – fits nicely into a sidebar.",
    "Alle Optionen": "All options", "Überschrift": "Heading", "nur ein Bereich (ID oder Name)": "only one zone (ID or name)", "nur eine Etage (ID oder Name)": "only one floor (ID or name)",
    "nur bestimmte Räume (Liste von Raum-IDs)": "only certain rooms (list of room IDs)", "eigene Wetter-Entität oder eigener Außenfühler für diese Karte": "own weather entity or outdoor sensor for this card",
    "Kopfbereich mit Automatik/Manuell, Profilen und Kennzahlen (Standard: true)": "header with automatic/manual, profiles and key figures (default: true)",
    "Außentemperatur zeigen (Standard: true)": "show outside temperature (default: true)", "nach Bereichen gruppieren (Standard: true)": "group by zone (default: true)",
    "Etagen-Auswahl zeigen (Standard: true)": "show floor selection (default: true)", "Heizkurve von heute in jeder Kachel (Standard: true)": "today's heating curve in every tile (default: true)",
    "kleine Kacheln (Standard: false)": "small tiles (default: false)", "auto, 1, 2 oder 3": "auto, 1, 2 or 3",
    "Sprache": "Language", "Automatisch (Home Assistant: {lang})": "Automatic (Home Assistant: {lang})",
    "Gilt für die Heating-Captain-Seite und die Dashboard-Karte. „Automatisch“ übernimmt die Sprache, die in Home Assistant eingestellt ist.": "Applies to the Heating Captain page and the dashboard card. “Automatic” uses the language set in Home Assistant.",
    "Außentemperatur": "Outside temperature", "Wird in der Übersicht und in der Dashboard-Karte angezeigt. Wetter-Entitäten zeigen zusätzlich das Wetter.": "Shown in the overview and in the dashboard card. Weather entities also show the weather.",
    "Entität": "Entity", "Wetter": "Weather", "Temperatursensoren": "Temperature sensors", "Steuerung": "Control",
    "Thermostat auf „Heizen“ (manuell) schalten": "Switch the thermostat to “heat” (manual)",
    "Empfohlen für Homematic IP & Co.: so überschreibt der thermostateigene Zeitplan die Werte von Heating Captain nicht.": "Recommended for Homematic IP and similar: this stops the thermostat's own schedule from overriding Heating Captain.",
    "Bei „Manuell“ den Thermostat-Zeitplan wieder aktivieren": "Re-enable the thermostat's own schedule on “manual”",
    "Schaltet ein Raum auf Manuell, wird das Thermostat auf „Auto“ zurückgestellt. Aus: das Thermostat bleibt so, wie es ist.": "When a room switches to manual, the thermostat is set back to “auto”. Off: the thermostat stays as it is.",
    "Minimum °C": "Minimum °C", "Maximum °C": "Maximum °C", "Raster °C": "Step °C", "Erneut senden alle … Min. (0 = nur bei Schaltpunkten)": "Re-send every … min (0 = only at switch points)",
    "So arbeitet Heating Captain": "How Heating Captain works",
    "Jede Minute wird für jedes Thermostat in Automatik die Temperatur aus dem Zeitplan des aktiven Profils berechnet. Ändert sie sich (Schaltpunkt, Profilwechsel, Zeitplan gespeichert), wird sie an das Thermostat gesendet. Dazwischen kannst du am Thermostat oder mit +/− frei verstellen – beim nächsten Schaltpunkt übernimmt wieder der Zeitplan. Im Modus": "Every minute, the temperature from the active profile's schedule is calculated for each thermostat in automatic mode. When it changes (switch point, profile change, schedule saved), it is sent to the thermostat. In between you can adjust freely at the thermostat or with +/− – the schedule takes over again at the next switch point. In",
    "(global oder je Raum) sendet Heating Captain nichts.": "mode (global or per room) Heating Captain sends nothing.",
    "Heating Captain ist nicht eingerichtet.": "Heating Captain is not set up.",
    "Ist die Integration „Heating Captain“ unter Einstellungen → Geräte & Dienste hinzugefügt?": "Has the “Heating Captain” integration been added under Settings → Devices & services?",
    "Fehler: {msg}": "Error: {msg}", "Ungespeicherte Änderungen verwerfen?": "Discard unsaved changes?", "Bitte einen Namen eingeben.": "Please enter a name.",
    "Maximal 24 Schaltpunkte pro Tag.": "At most 24 switch points per day.", "Zeitplan gespeichert": "Schedule saved", "Zeitplan übertragen": "Schedule copied", "Profil gesetzt": "Profile set",
    "Profil für den Bereich gesetzt": "Profile set for the zone", "Offset gespeichert": "Offset saved", "Aus dem Bereich entfernt": "Removed from the zone", "Etage gespeichert": "Floor saved",
    "Bereich gespeichert": "Zone saved", "Bereich gelöscht": "Zone deleted", "Bereich angelegt": "Zone created", "Etage angelegt": "Floor created", "Etage „{name}“ angelegt": "Floor “{name}” created",
    "YAML kopiert": "YAML copied", "Kopieren nicht möglich – bitte markieren und kopieren.": "Copying is not possible – please select and copy.", "Raum zugeordnet": "Room assigned",
    "Profil gespeichert": "Profile saved", "Profil gelöscht": "Profile deleted", "Profil angelegt": "Profile created", "Einstellungen gespeichert": "Settings saved",
    "Bereich „{name}“ löschen? Die Räume und Zeitpläne bleiben erhalten.": "Delete zone “{name}”? Rooms and schedules are kept.",
    "Profil „{name}“ mit allen Zeitplänen löschen?": "Delete profile “{name}” with all its schedules?", "Auf {n} Tag(e) kopiert – noch speichern.": "Copied to {n} day(s) – remember to save.",
    "Titel": "Title", "Räume (leer = alle mit Thermostat)": "Rooms (empty = all with a thermostat)", "Nur ein Bereich (ID oder Name, z. B. Kinderbereich)": "Only one zone (ID or name, e.g. kinderbereich)", "Nur eine Etage": "Only one floor",
    "Außentemperatur (leer = aus den Heating-Captain-Einstellungen)": "Outside temperature (empty = from the Heating Captain settings)", "Kopfbereich mit Automatik/Manuell und Profilen": "Header with automatic/manual and profiles",
    "Außentemperatur zeigen": "Show outside temperature", "Nach Bereichen gruppieren": "Group by zone", "Etagen-Auswahl zeigen": "Show floor selection", "Heizkurve von heute zeigen": "Show today's heating curve",
    "Kompakte Kacheln": "Compact tiles", "Spalten": "Columns", "Automatisch": "Automatic",
    "Übersicht aller Räume nach Bereichen, mit Außentemperatur, Ist-/Solltemperatur, Heizkurve und Automatik/Manuell.": "Overview of all rooms by zone, with outside temperature, current/target temperature, heating curve and automatic/manual.",
    "Global auf Manuell": "Global mode is manual", "– Raum-Automatik ruht": "– room automatic paused",
  },
  fr: {
    "Übersicht": "Aperçu", "Bereiche & Etagen": "Zones et étages", "Räume & Zeitpläne": "Pièces et programmes", "Profile": "Profils", "Dashboard": "Tableau de bord", "Einstellungen": "Paramètres",
    "Lade …": "Chargement …", "Heizung": "Chauffage", "Automatik aktiv": "Mode automatique", "Manueller Betrieb": "Mode manuel",
    "Manueller Betrieb – es werden keine Temperaturen gesendet": "Mode manuel – aucune température n'est envoyée", "Automatik · Profil „{p}“": "Automatique · profil « {p} »",
    "Automatik": "Automatique", "Manuell": "Manuel", "Auto": "Auto", "Komfort": "Confort", "Homeoffice": "Télétravail", "Urlaub": "Vacances",
    "Ø innen": "Ø intérieur", "Räume heizen": "pièces chauffent", "in Automatik": "en automatique", "Außen": "Extérieur",
    "Alle Etagen": "Tous les étages", "Ohne Etage": "Sans étage", "Erdgeschoss": "Rez-de-chaussée", "Untergeschoss": "Sous-sol", "Obergeschoss": "Étage", "1. Obergeschoss": "1er étage", "2. Obergeschoss": "2e étage", "Dachgeschoss": "Combles",
    "Wohnbereich": "Espace de vie", "Schlafbereich": "Espace nuit", "Kinderbereich": "Espace enfants", "Weitere Räume": "Autres pièces", "Ohne Raum": "Sans pièce",
    "Profil für alle Räume im Bereich": "Profil pour toutes les pièces de la zone", "Profil: global": "Profil : global", "Profil: gemischt": "Profil : mixte",
    "Räume dieses Bereichs sind unterschiedlich eingestellt": "Les pièces de cette zone ont des réglages différents",
    "Automatik aktiv – klicken für Manuell": "Automatique – cliquer pour manuel", "Manuell – klicken für Automatik": "Manuel – cliquer pour automatique",
    "Zeitplan": "Programme", "Heizt": "Chauffe", "Nicht erreichbar": "Indisponible", "Global manuell": "Manuel global",
    "Kälter": "Plus froid", "Wärmer": "Plus chaud", "Solltemperatur am Thermostat": "Consigne du thermostat", "Soll": "Consigne",
    "Plan jetzt": "Programme actuel", "Zeitplan pausiert": "Programme en pause", "Plan wäre": "Le programme serait", "24 Uhr": "24 h",
    "Mo": "Lu", "Di": "Ma", "Mi": "Me", "Do": "Je", "Fr": "Ve", "Sa": "Sa", "So": "Di",
    "Montag": "Lundi", "Dienstag": "Mardi", "Mittwoch": "Mercredi", "Donnerstag": "Jeudi", "Freitag": "Vendredi", "Samstag": "Samedi", "Sonntag": "Dimanche",
    "morgen": "demain", "ab {when} → {temp}°": "dès {when} → {temp}°",
    "Klar": "Dégagé", "Bewölkt": "Nuageux", "Unwetter": "Intempéries", "Nebel": "Brouillard", "Hagel": "Grêle", "Gewitter": "Orage", "Teils bewölkt": "Partiellement nuageux",
    "Starkregen": "Forte pluie", "Regen": "Pluie", "Schnee": "Neige", "Schneeregen": "Neige fondue", "Sonnig": "Ensoleillé", "Windig": "Venteux",
    "Tipp: Unter": "Astuce : dans", "eine Wetter-Entität oder einen Außenfühler wählen, dann siehst du hier die Außentemperatur.": "choisissez une entité météo ou une sonde extérieure pour voir ici la température extérieure.",
    "Keine Räume mit Thermostat.": "Aucune pièce avec thermostat.", "Keine Räume mit Thermostat auf dieser Etage.": "Aucune pièce avec thermostat à cet étage.",
    "Räume zuordnen": "Attribuer les pièces", "Raum": "Pièce", "Räume": "Pièces", "Thermostate": "Thermostats", "Etage": "Étage", "Bereich": "Zone", "Bereiche": "Zones", "Etagen": "Étages",
    "Jeder Raum kann zu genau einem Bereich und einer Etage gehören. Die Etagen sind die Etagen von Home Assistant – sie gelten also auch im übrigen Home Assistant (Einstellungen → Bereiche & Zonen).": "Chaque pièce peut appartenir à une seule zone et à un seul étage. Les étages sont ceux de Home Assistant : ils s'appliquent donc aussi partout ailleurs dans Home Assistant (Paramètres → Pièces et zones).",
    "– keine Etage –": "– aucun étage –", "– kein Bereich –": "– aucune zone –", "– keine –": "– aucune –",
    "Fassen Räume zusammen, z. B. Kinder-, Wohn- oder Schlafbereich. In der Übersicht kannst du je Bereich Automatik/Manuell und ein Profil setzen. Für Automationen gibt es je Bereich einen Schalter": "Regroupent des pièces, par ex. espace enfants, espace de vie ou espace nuit. Dans l'aperçu, vous pouvez régler automatique/manuel et un profil par zone. Pour les automatisations, chaque zone a un interrupteur",
    "Name": "Nom", "Symbol": "Icône", "Nach oben": "Monter", "Nach unten": "Descendre", "Speichern": "Enregistrer", "Bereich löschen": "Supprimer la zone",
    "Neuer Bereich": "Nouvelle zone", "z. B. Gästebereich": "par ex. espace invités", "Anlegen": "Créer", "Noch keine Bereiche.": "Pas encore de zones.",
    "Ebene: 0 = Erdgeschoss, negative Zahlen für Keller/Untergeschoss. Die Übersicht lässt sich danach nach Etage filtern.": "Niveau : 0 = rez-de-chaussée, nombres négatifs pour la cave/le sous-sol. L'aperçu peut ensuite être filtré par étage.",
    "Ebene": "Niveau", "Schnell anlegen": "Ajout rapide", "Neue Etage": "Nouvel étage", "z. B. Spitzboden": "par ex. grenier", "In Home Assistant sind noch keine Etagen angelegt.": "Aucun étage n'a encore été créé dans Home Assistant.",
    "Keine Räume in Home Assistant.": "Aucune pièce dans Home Assistant.", "Kein Thermostat zugeordnet": "Aucun thermostat attribué", "Profil für diesen Raum": "Profil pour cette pièce",
    "Diesem Raum ist kein Thermostat zugeordnet.": "Aucun thermostat n'est attribué à cette pièce.",
    "ist": "actuel", "Soll am Thermostat": "Consigne au thermostat", "Modus Thermostat": "Mode du thermostat", "Von Heating Captain steuern": "Piloter avec Heating Captain",
    "Wie in Home Assistant (kein Raum)": "Comme dans Home Assistant (aucune pièce)",
    "Wird zur Plantemperatur addiert, bevor sie ans Thermostat geht. Beispiel: −1 °C, wenn das Thermostat zu warm misst.": "Ajouté à la température programmée avant l'envoi au thermostat. Exemple : −1 °C si le thermostat mesure trop chaud.",
    "Offset": "Décalage", "Heizkurve bearbeiten": "Modifier la courbe de chauffe", "Editor schließen": "Fermer l'éditeur",
    "Verwerfen": "Annuler", "Profil": "Profil", "Schaltpunkt löschen": "Supprimer le point", "Schaltpunkt hinzufügen": "Ajouter un point",
    "Keine Schaltpunkte – es gilt die Temperatur vom Vortag.": "Aucun point – la température de la veille s'applique.",
    "Mo–Fr": "Lu–Ve", "Sa–So": "Sa–Di", "Alle": "Tous", "Übernehmen": "Appliquer", "Zeitplan auf andere Thermostate übertragen": "Copier le programme vers d'autres thermostats", "Übertragen": "Copier",
    "Jedes Profil hat für jedes Thermostat einen eigenen Wochenplan. Das aktive Profil gilt für alle Räume, außer ein Raum hat ein eigenes Profil gewählt. Profilwechsel per Automation: Entität": "Chaque profil a son propre programme hebdomadaire pour chaque thermostat. Le profil actif s'applique à toutes les pièces, sauf si une pièce a choisi son propre profil. Changer de profil par automatisation : entité",
    "oder Aktion": "ou action", "Umbenennen": "Renommer", "aktiv": "actif", "Profil löschen": "Supprimer le profil", "Aktivieren": "Activer", "Neues Profil": "Nouveau profil", "z. B. Gäste": "par ex. invités", "Zeitpläne kopieren von": "Copier les programmes de",
    "Ins Dashboard einfügen": "Ajouter à un tableau de bord", "Dashboard öffnen und oben rechts auf": "Ouvrez un tableau de bord et touchez", "Bearbeiten": "Modifier", "(Stift) tippen.": "(crayon) en haut à droite.",
    "Karte hinzufügen": "Ajouter une carte", "wählen und nach": "puis recherchez", "„Heating Captain“": "« Heating Captain »", "suchen.": ".",
    "Optionen im Karten-Editor einstellen – oder unten ein Beispiel kopieren und im Code-Editor einfügen.": "Réglez les options dans l'éditeur de carte – ou copiez un exemple ci-dessous dans l'éditeur de code.",
    "Die Karte wird von der Integration automatisch geladen, eine Dashboard-Ressource ist nicht nötig. Am schönsten wirkt sie in einer Ansicht vom Typ „Panel“ oder als volle Breite in einer Abschnittsansicht.": "La carte est chargée automatiquement par l'intégration, aucune ressource n'est nécessaire. Elle rend le mieux dans une vue « Panneau » ou en pleine largeur dans une vue en sections.",
    "Komplette Übersicht": "Aperçu complet", "Alle Räume nach Bereichen, mit Außentemperatur, Automatik/Manuell und Profilen.": "Toutes les pièces par zone, avec température extérieure, automatique/manuel et profils.",
    "Kopieren": "Copier", "Ein Bereich": "Une zone", "Nur die Räume eines Bereichs – praktisch z. B. für ein Tablet im Kinderzimmer.": "Seulement les pièces d'une zone – pratique par ex. pour une tablette dans la chambre d'enfant.",
    "Eine Etage": "Un étage", "Nur die Räume einer Etage.": "Seulement les pièces d'un étage.", "Kompakt": "Compact", "Kleine Kacheln ohne Heizkurve, ohne Kopfbereich – passt gut in eine Seitenleiste.": "Petites tuiles sans courbe ni en-tête – idéal dans une barre latérale.",
    "Alle Optionen": "Toutes les options", "Überschrift": "Titre", "nur ein Bereich (ID oder Name)": "une seule zone (ID ou nom)", "nur eine Etage (ID oder Name)": "un seul étage (ID ou nom)",
    "nur bestimmte Räume (Liste von Raum-IDs)": "seulement certaines pièces (liste d'ID)", "eigene Wetter-Entität oder eigener Außenfühler für diese Karte": "entité météo ou sonde extérieure propre à cette carte",
    "Kopfbereich mit Automatik/Manuell, Profilen und Kennzahlen (Standard: true)": "en-tête avec automatique/manuel, profils et indicateurs (par défaut : true)",
    "Außentemperatur zeigen (Standard: true)": "afficher la température extérieure (par défaut : true)", "nach Bereichen gruppieren (Standard: true)": "grouper par zone (par défaut : true)",
    "Etagen-Auswahl zeigen (Standard: true)": "afficher le choix d'étage (par défaut : true)", "Heizkurve von heute in jeder Kachel (Standard: true)": "courbe du jour dans chaque tuile (par défaut : true)",
    "kleine Kacheln (Standard: false)": "petites tuiles (par défaut : false)", "auto, 1, 2 oder 3": "auto, 1, 2 ou 3",
    "Sprache": "Langue", "Automatisch (Home Assistant: {lang})": "Automatique (Home Assistant : {lang})",
    "Gilt für die Heating-Captain-Seite und die Dashboard-Karte. „Automatisch“ übernimmt die Sprache, die in Home Assistant eingestellt ist.": "S'applique à la page Heating Captain et à la carte du tableau de bord. « Automatique » reprend la langue réglée dans Home Assistant.",
    "Außentemperatur": "Température extérieure", "Wird in der Übersicht und in der Dashboard-Karte angezeigt. Wetter-Entitäten zeigen zusätzlich das Wetter.": "Affichée dans l'aperçu et dans la carte. Les entités météo affichent aussi la météo.",
    "Entität": "Entité", "Wetter": "Météo", "Temperatursensoren": "Capteurs de température", "Steuerung": "Pilotage",
    "Thermostat auf „Heizen“ (manuell) schalten": "Passer le thermostat en « chauffage » (manuel)",
    "Empfohlen für Homematic IP & Co.: so überschreibt der thermostateigene Zeitplan die Werte von Heating Captain nicht.": "Recommandé pour Homematic IP et similaires : le programme propre au thermostat n'écrase ainsi pas les valeurs de Heating Captain.",
    "Bei „Manuell“ den Thermostat-Zeitplan wieder aktivieren": "Réactiver le programme du thermostat en « manuel »",
    "Schaltet ein Raum auf Manuell, wird das Thermostat auf „Auto“ zurückgestellt. Aus: das Thermostat bleibt so, wie es ist.": "Quand une pièce passe en manuel, le thermostat repasse en « auto ». Désactivé : le thermostat reste tel quel.",
    "Minimum °C": "Minimum °C", "Maximum °C": "Maximum °C", "Raster °C": "Pas °C", "Erneut senden alle … Min. (0 = nur bei Schaltpunkten)": "Renvoyer toutes les … min (0 = seulement aux points)",
    "So arbeitet Heating Captain": "Fonctionnement de Heating Captain",
    "Jede Minute wird für jedes Thermostat in Automatik die Temperatur aus dem Zeitplan des aktiven Profils berechnet. Ändert sie sich (Schaltpunkt, Profilwechsel, Zeitplan gespeichert), wird sie an das Thermostat gesendet. Dazwischen kannst du am Thermostat oder mit +/− frei verstellen – beim nächsten Schaltpunkt übernimmt wieder der Zeitplan. Im Modus": "Chaque minute, la température du programme du profil actif est calculée pour chaque thermostat en automatique. Si elle change (point, changement de profil, programme enregistré), elle est envoyée au thermostat. Entre-temps, vous pouvez régler librement au thermostat ou avec +/− ; au point suivant, le programme reprend la main. En mode",
    "(global oder je Raum) sendet Heating Captain nichts.": "(global ou par pièce), Heating Captain n'envoie rien.",
    "Heating Captain ist nicht eingerichtet.": "Heating Captain n'est pas configuré.",
    "Ist die Integration „Heating Captain“ unter Einstellungen → Geräte & Dienste hinzugefügt?": "L'intégration « Heating Captain » a-t-elle été ajoutée dans Paramètres → Appareils et services ?",
    "Fehler: {msg}": "Erreur : {msg}", "Ungespeicherte Änderungen verwerfen?": "Abandonner les modifications non enregistrées ?", "Bitte einen Namen eingeben.": "Veuillez saisir un nom.",
    "Maximal 24 Schaltpunkte pro Tag.": "24 points par jour au maximum.", "Zeitplan gespeichert": "Programme enregistré", "Zeitplan übertragen": "Programme copié", "Profil gesetzt": "Profil défini",
    "Profil für den Bereich gesetzt": "Profil défini pour la zone", "Offset gespeichert": "Décalage enregistré", "Aus dem Bereich entfernt": "Retiré de la zone", "Etage gespeichert": "Étage enregistré",
    "Bereich gespeichert": "Zone enregistrée", "Bereich gelöscht": "Zone supprimée", "Bereich angelegt": "Zone créée", "Etage angelegt": "Étage créé", "Etage „{name}“ angelegt": "Étage « {name} » créé",
    "YAML kopiert": "YAML copié", "Kopieren nicht möglich – bitte markieren und kopieren.": "Copie impossible – veuillez sélectionner et copier.", "Raum zugeordnet": "Pièce attribuée",
    "Profil gespeichert": "Profil enregistré", "Profil gelöscht": "Profil supprimé", "Profil angelegt": "Profil créé", "Einstellungen gespeichert": "Paramètres enregistrés",
    "Bereich „{name}“ löschen? Die Räume und Zeitpläne bleiben erhalten.": "Supprimer la zone « {name} » ? Les pièces et programmes sont conservés.",
    "Profil „{name}“ mit allen Zeitplänen löschen?": "Supprimer le profil « {name} » et tous ses programmes ?", "Auf {n} Tag(e) kopiert – noch speichern.": "Copié sur {n} jour(s) – pensez à enregistrer.",
    "Titel": "Titre", "Räume (leer = alle mit Thermostat)": "Pièces (vide = toutes avec thermostat)", "Nur ein Bereich (ID oder Name, z. B. Kinderbereich)": "Une seule zone (ID ou nom, par ex. kinderbereich)", "Nur eine Etage": "Un seul étage",
    "Außentemperatur (leer = aus den Heating-Captain-Einstellungen)": "Température extérieure (vide = selon les paramètres Heating Captain)", "Kopfbereich mit Automatik/Manuell und Profilen": "En-tête avec automatique/manuel et profils",
    "Außentemperatur zeigen": "Afficher la température extérieure", "Nach Bereichen gruppieren": "Grouper par zone", "Etagen-Auswahl zeigen": "Afficher le choix d'étage", "Heizkurve von heute zeigen": "Afficher la courbe du jour",
    "Kompakte Kacheln": "Tuiles compactes", "Spalten": "Colonnes", "Automatisch": "Automatique",
    "Übersicht aller Räume nach Bereichen, mit Außentemperatur, Ist-/Solltemperatur, Heizkurve und Automatik/Manuell.": "Aperçu de toutes les pièces par zone, avec température extérieure, température actuelle/consigne, courbe de chauffe et automatique/manuel.",
    "Global auf Manuell": "Mode global manuel", "– Raum-Automatik ruht": "– automatique de la pièce en pause",
  },
};

/* Texts with numbers or names. */
const HC_I18N_PATTERNS = {
  en: [
    [/^(\d+) Raum$/, "$1 room"], [/^(\d+) Räume$/, "$1 rooms"], [/^(\d+) heizt$/, "$1 heating"], [/^(\d+) Thermostate?$/, "$1 thermostat(s)"],
    [/^Profil: (.+)$/, "Profile: $1"], [/^Global \((.+)\)$/, "Global ($1)"], [/^Wie in Home Assistant \((.+)\)$/, "As in Home Assistant ($1)"],
    [/^Heizkurve · (.+)$/, "Heating curve · $1"], [/^Schaltpunkte (.+)$/, "Switch points $1"], [/^(.+) kopieren nach$/, "Copy $1 to"],
    [/^alle Profile \(sonst nur „(.+)“\)$/, "all profiles (otherwise only “$1”)"], [/^Automatik · Profil „(.*)“$/, "Automatic · profile “$1”"],
    [/^Bereich „(.+)“ nicht gefunden\.$/, "Zone “$1” not found."], [/^Außen$/, "Outside"],
    [/^Punkte ziehen \(15-Minuten- und (.+)°-Raster\), in die Fläche klicken für einen neuen Schaltpunkt\.$/, "Drag points (15-minute and $1° grid), click into the chart for a new switch point."],
    [/^ab morgen (.+) → (.+)$/, "from tomorrow $1 → $2"], [/^ab (.+) → (.+)$/, "from $1 → $2"],
    [/^(\d+) % rF$/, "$1 % RH"],
    [/^Unter „Ohne Raum“ warten (\d+) Thermostat\(e\) darauf, einem Raum zugeordnet zu werden\.$/, "$1 thermostat(s) under “No room” are waiting to be assigned to a room."],
  ],
  fr: [
    [/^(\d+) Raum$/, "$1 pièce"], [/^(\d+) Räume$/, "$1 pièces"], [/^(\d+) heizt$/, "$1 chauffe(nt)"], [/^(\d+) Thermostate?$/, "$1 thermostat(s)"],
    [/^Profil: (.+)$/, "Profil : $1"], [/^Global \((.+)\)$/, "Global ($1)"], [/^Wie in Home Assistant \((.+)\)$/, "Comme dans Home Assistant ($1)"],
    [/^Heizkurve · (.+)$/, "Courbe de chauffe · $1"], [/^Schaltpunkte (.+)$/, "Points $1"], [/^(.+) kopieren nach$/, "Copier $1 vers"],
    [/^alle Profile \(sonst nur „(.+)“\)$/, "tous les profils (sinon seulement « $1 »)"], [/^Automatik · Profil „(.*)“$/, "Automatique · profil « $1 »"],
    [/^Bereich „(.+)“ nicht gefunden\.$/, "Zone « $1 » introuvable."],
    [/^Punkte ziehen \(15-Minuten- und (.+)°-Raster\), in die Fläche klicken für einen neuen Schaltpunkt\.$/, "Faites glisser les points (grille de 15 min et $1°), cliquez dans le graphique pour un nouveau point."],
    [/^ab morgen (.+) → (.+)$/, "dès demain $1 → $2"], [/^ab (.+) → (.+)$/, "dès $1 → $2"],
    [/^(\d+) % rF$/, "$1 % HR"],
    [/^Unter „Ohne Raum“ warten (\d+) Thermostat\(e\) darauf, einem Raum zugeordnet zu werden\.$/, "$1 thermostat(s) sous « Sans pièce » attendent d'être attribués à une pièce."],
  ],
};

/* v1.3: cooling, windows, presence, water flow, dashboard editor */
const HC_I18N_13 = [
  ["Absenken, wenn du verreist bist", "Lower while you are travelling", "Réduire quand vous êtes en voyage"],
  ["Ist in Shutter Captain „Verreist“ eingeschaltet, senkt die Heizung bei aktiver Kopplung alle anwesenheitsgesteuerten Räume ab. „Urlaub zu Hause“ senkt nicht ab.", "While Travelling is on in Shutter Captain, all presence-controlled rooms are lowered when paired. Holiday at home does not lower anything.", "Si « En voyage » est activé dans Shutter Captain, les pièces pilotées par la présence sont réduites. « Vacances à la maison » ne réduit rien."],
  ["Wochenendplan bei „Urlaub zu Hause“", "Weekend plan for “Holiday at home”", "Programme du week-end pour « Vacances à la maison »"],
  ["Du hast frei und bist da: Montag bis Freitag gilt dann der Plan vom Samstag. So bleibt es auch vormittags warm. Es zählt „Urlaub zu Hause“ im Hausmodus von 3D Captain oder in Shutter Captain. Dein Zeitplan wird nicht geändert.", "You are off work and at home: Monday to Friday then use the plan of Saturday, so mornings stay warm too. Holiday at home counts in the house mode of 3D Captain or in Shutter Captain. Your schedule is not changed.", "Vous êtes en congé et à la maison : du lundi au vendredi, le programme du samedi s'applique, il fait donc aussi chaud le matin. Le mode « Vacances à la maison » de 3D Captain ou de Shutter Captain compte. Votre programme n'est pas modifié."],
  ["Raumanalyse", "Room analysis", "Analyse des pièces"],
  ["Temperaturverlauf, Diagnose und Prognose", "Temperature history, diagnostics and forecast", "Historique, diagnostic et prévision"],
  ["Lernendes Vorheizen", "Adaptive preheating", "Préchauffage adaptatif"],
  ["Lüften erkennen", "Detect airing", "Détection d’aération"],
  ["Gemeinsamer Energiesparmodus", "Shared energy saving", "Économie d’énergie partagée"],
  ["Nach drei gemessenen Heizintervallen bis zu 90 Minuten früher starten.", "Start up to 90 minutes early after three measured heating intervals.", "Démarrer jusqu’à 90 minutes plus tôt après trois périodes de chauffe mesurées."],
  ["Ohne Fensterkontakt gilt bei 1,5 °C Abfall in fünf Minuten die Fensteraktion für zehn Minuten.", "Without a contact, apply the window action for ten minutes after a 1.5 °C drop in five minutes.", "Sans contact, appliquer l’action fenêtre pendant dix minutes après une baisse de 1,5 °C en cinq minutes."],
  ["Bei aktiver Kopplung früher verschatten oder Sonnenwärme nutzen, sobald die Raumtemperatur um 0,5 °C vom Soll abweicht.", "When paired, shade or use solar gain earlier at 0.5 °C from target.", "Après couplage, anticiper la protection ou les apports solaires à 0,5 °C de la consigne."],
  ["Raumtemperatur und Sollwert für gekoppelte Rollläden freigeben. Zuordnung im Shutter Captain Cockpit.", "Share room temperature and target with paired shutters. Pair in the Shutter Captain cockpit.", "Partager les températures et consignes avec les volets associés dans Shutter Captain."],
  ["Kostenanteil heute", "Estimated share today", "Part estimée du jour"],
  ["Keine Feuchtemessung", "No humidity reading", "Humidité indisponible"],
  ["Verlauf wird aufgezeichnet …", "Recording history …", "Enregistrement en cours …"],
  ["Keine Auffälligkeit", "No issues detected", "Aucune anomalie"],
  ["Seit einer Stunde kaum Erwärmung", "Little warming in one hour", "Faible réchauffement en une heure"],
  ["Heizung aktiv bei geschlossenem Ventil", "Heating with the valve closed", "Chauffage actif avec vanne fermée"],
  ["Wasserfluss", "Water flow", "Circuit d'eau"],
  ["Fenster offen", "Window open", "Fenêtre ouverte"],
  ["zu Hause", "at home", "à la maison"],
  ["Niemand zu Hause", "Nobody at home", "Personne à la maison"],
  ["Heizen", "Heat", "Chauffer"],
  ["Kühlen", "Cool", "Refroidir"],
  ["Auto", "Auto", "Auto"],
  ["Gemischt", "Mixed", "Mixte"],
  ["Aktives Profil", "Active profile", "Profil actif"],
  ["Profil aktiviert", "Profile activated", "Profil activé"],
  ["Jemand ist zu Hause", "Someone is at home", "Quelqu'un est à la maison"],
  ["Niemand zu Hause – Heizung abgesenkt", "Nobody at home – heating set back", "Personne à la maison – chauffage abaissé"],
  ["Alle weg – Absenkung startet gleich", "Everybody left – setback starts shortly", "Tout le monde est parti – l'abaissement commence bientôt"],
  ["Räume heizen", "rooms heating", "pièces chauffent"],
  ["Räume kühlen", "rooms cooling", "pièces refroidissent"],
  ["Ø innen", "Ø inside", "Ø intérieur"],
  ["Kühlbetrieb", "Cooling mode", "Mode refroidissement"],
  ["Kühlbetrieb aktiv", "Cooling active", "Refroidissement actif"],
  ["Manuell – es werden keine Temperaturen gesendet", "Manual – no temperatures are sent", "Manuel – aucune température n'est envoyée"],
  ["Automatik aktiv – klicken für Manuell", "Automatic active – click for manual", "Automatique actif – cliquer pour manuel"],
  ["Manuell – klicken für Automatik", "Manual – click for automatic", "Manuel – cliquer pour automatique"],
  ["Nicht erreichbar", "Unavailable", "Indisponible"],
  ["Abwesend", "Away", "Absent"],
  ["Kühlt", "Cooling", "Refroidit"],
  ["Heizt", "Heating", "Chauffe"],
  ["Zeitplan", "Schedule", "Programme"],
  ["Kein Kühlen", "No cooling", "Pas de refroidissement"],
  // water flow
  ["Wärmepumpe", "Heat pump", "Pompe à chaleur"],
  ["Bereit", "Ready", "Prête"],
  ["heizt", "heating", "chauffe"],
  ["kühlt", "cooling", "refroidit"],
  ["fließt", "flowing", "circule"],
  ["fließt (geschätzt)", "flowing (estimated)", "circule (estimé)"],
  ["Ventil zu", "valve closed", "vanne fermée"],
  ["zu", "closed", "fermé"],
  ["Vorlauf", "Supply", "Départ"],
  ["Rücklauf", "Return", "Retour"],
  ["kein Durchfluss", "no flow", "pas de débit"],
  ["Von der Wärmequelle über Vor- und Rücklauf zu den einzelnen Räumen. Animierte Leitungen = warmes Wasser fließt.", "From the heat pump via supply and return to each room. Animated pipes = warm water is flowing.", "De la pompe à chaleur, par le départ et le retour, jusqu'à chaque pièce. Tuyaux animés = l'eau chaude circule."],
  ["Von der Wärmequelle über Vor- und Rücklauf zu den einzelnen Räumen. Animierte Leitungen = kaltes Wasser fließt.", "From the heat pump via supply and return to each room. Animated pipes = cold water is flowing.", "De la pompe à chaleur, par le départ et le retour, jusqu'à chaque pièce. Tuyaux animés = l'eau froide circule."],
  ["Vor- und Rücklauftemperatur der Wärmepumpe lassen sich unter", "The heat pump's supply and return temperatures can be assigned under", "Les températures de départ et de retour se configurent sous"],
  ["Einstellungen → Wasserfluss", "Settings → Water flow", "Paramètres → Circuit d'eau"],
  ["zuordnen. Deine Thermostate melden keine Ventilstellung – ob Wasser fließt, wird aus Soll- und Ist-Temperatur geschätzt. Falls es einen Ventil-Sensor gibt, kannst du ihn je Thermostat zuordnen.", ". Your thermostats don't report a valve position – whether water flows is estimated from target and current temperature. If there is a valve sensor, you can assign it per thermostat.", ". Vos thermostats n'indiquent pas la position de la vanne – le débit est estimé à partir de la consigne et de la température actuelle. S'il existe un capteur de vanne, vous pouvez l'attribuer par thermostat."],
  ["zuordnen.", ".", "."],
  ["Deine Thermostate melden keine Ventilstellung – ob Wasser fließt, wird aus Soll- und Ist-Temperatur geschätzt. Falls es einen Ventil-Sensor gibt, kannst du ihn je Thermostat zuordnen.", "Your thermostats don't report a valve position – whether water flows is estimated from target and current temperature. If there is a valve sensor, you can assign it per thermostat.", "Vos thermostats n'indiquent pas la position de la vanne – le débit est estimé à partir de la consigne et de la température actuelle. S'il existe un capteur de vanne, vous pouvez l'attribuer par thermostat."],
  // settings navigation
  ["Allgemein", "General", "Général"],
  ["Heizen & Kühlen", "Heating & cooling", "Chauffage & refroidissement"],
  ["Fenster & Türen", "Windows & doors", "Fenêtres & portes"],
  ["Anwesenheit", "Presence", "Présence"],
  ["Gespeichert", "Saved", "Enregistré"],
  ["Sensoren gespeichert", "Sensors saved", "Capteurs enregistrés"],
  ["Passend", "Suggested", "Suggérés"],
  ["Weitere", "Others", "Autres"],
  // heating & cooling
  ["Lege fest, ob deine Anlage nur heizt oder auch kühlen kann (z. B. Wärmepumpe mit Kühlfunktion über Fußboden oder Gebläsekonvektoren).", "Choose whether your system only heats or can also cool (e.g. a heat pump with cooling via floor or fan coils).", "Indiquez si votre installation chauffe seulement ou peut aussi refroidir (p. ex. pompe à chaleur avec refroidissement par le sol ou ventilo-convecteurs)."],
  ["Nur Heizen", "Heating only", "Chauffage uniquement"],
  ["Heating Captain sendet ausschließlich Heiz-Solltemperaturen.", "Heating Captain only sends heating setpoints.", "Heating Captain n'envoie que des consignes de chauffage."],
  ["Heizen und Kühlen", "Heating and cooling", "Chauffage et refroidissement"],
  ["Zusätzlich Kühlbetrieb für ausgewählte Thermostate.", "Additional cooling mode for selected thermostats.", "Mode refroidissement en plus pour les thermostats choisis."],
  ["Betriebsart", "Operating mode", "Mode de fonctionnement"],
  ["Immer Heizbetrieb", "Always heating", "Toujours en chauffage"],
  ["Immer Kühlbetrieb", "Always cooling", "Toujours en refroidissement"],
  ["Nach Außentemperatur umschalten", "Switch by outside temperature", "Selon la température extérieure"],
  ["Kühlen ab Außentemperatur °C", "Cool above outside temperature °C", "Refroidir au-dessus de (ext.) °C"],
  ["Heizen unter Außentemperatur °C", "Heat below outside temperature °C", "Chauffer en dessous de (ext.) °C"],
  ["Kühl-Solltemperatur °C", "Cooling setpoint °C", "Consigne de refroidissement °C"],
  ["Automatisch: aktuell {t} °C außen.", "Automatic: currently {t} °C outside.", "Automatique : actuellement {t} °C dehors."],
  ["Automatisch: Bitte unter „Allgemein“ eine Außentemperatur wählen.", "Automatic: please choose an outside temperature under “General”.", "Automatique : choisissez une température extérieure sous « Général »."],
  ["Dazwischen bleibt die zuletzt gewählte Betriebsart (kein ständiges Hin- und Herschalten).", "In between, the last mode stays active (no constant switching back and forth).", "Entre les deux, le dernier mode reste actif (pas de basculements incessants)."],
  ["Jetzt aktiv:", "Active now:", "Actif maintenant :"],
  ["Kühlen je Thermostat", "Cooling per thermostat", "Refroidissement par thermostat"],
  ["Nur angehakte Thermostate werden im Kühlbetrieb auf „Kühlen“ geschaltet – alle anderen werden im Sommer ausgeschaltet bzw. nicht verändert. Leeres Feld = globale Kühl-Solltemperatur.", "Only ticked thermostats are switched to “cool” in cooling mode – all others are turned off or left alone. Empty field = global cooling setpoint.", "Seuls les thermostats cochés passent en « refroidir » – les autres sont éteints ou laissés tels quels. Champ vide = consigne de refroidissement globale."],
  ["Thermostat", "Thermostat", "Thermostat"],
  ["Soll °C", "Target °C", "Consigne °C"],
  // windows
  ["Öffnet ein zugeordneter Kontakt, reagiert Heating Captain nach der Verzögerung. Wird er wieder geschlossen, gilt sofort wieder der Zeitplan.", "When an assigned contact opens, Heating Captain reacts after the delay. Once it closes, the schedule applies again immediately.", "Quand un contact attribué s'ouvre, Heating Captain réagit après le délai. Dès qu'il se referme, le programme s'applique de nouveau."],
  ["Absenken", "Set back", "Abaisser"],
  ["Auf die Fenster-Temperatur regeln", "Use the window temperature", "Régler sur la température fenêtre"],
  ["Ausschalten", "Turn off", "Éteindre"],
  ["Thermostat aus (Frostschutz übernimmt das Gerät)", "Thermostat off (the device handles frost protection)", "Thermostat éteint (l'appareil assure le hors-gel)"],
  ["Nur pausieren", "Pause only", "Mettre en pause"],
  ["Wie „Manuell“: nichts mehr senden", "Like “manual”: send nothing", "Comme « manuel » : ne rien envoyer"],
  ["Fenster-Temperatur °C", "Window temperature °C", "Température fenêtre °C"],
  ["Verzögerung (Sekunden)", "Delay (seconds)", "Délai (secondes)"],
  ["Sensoren je Bereich", "Sensors per zone", "Capteurs par zone"],
  ["Gilt für alle Thermostate im Bereich – z. B. die Terrassentür für den ganzen Wohnbereich.", "Applies to all thermostats in the zone – e.g. the patio door for the whole living area.", "S'applique à tous les thermostats de la zone – p. ex. la porte-fenêtre pour tout le séjour."],
  ["Bereich · {n} Räume", "Zone · {n} rooms", "Zone · {n} pièces"],
  ["Bereich · 1 Raum", "Zone · 1 room", "Zone · 1 pièce"],
  ["Noch keine Bereiche mit Räumen.", "No zones with rooms yet.", "Pas encore de zones avec des pièces."],
  ["keine", "none", "aucun"],
  ["+ Sensor hinzufügen …", "+ Add sensor …", "+ Ajouter un capteur …"],
  ["Entfernen", "Remove", "Retirer"],
  ["Fenster- und Türkontakte", "Window and door contacts", "Contacts de fenêtres et portes"],
  ["Sensoren je Thermostat", "Sensors per thermostat", "Capteurs par thermostat"],
  ["Beliebig viele Kontakte pro Thermostat. Eine Gruppe (z. B. „alle Fenster“) funktioniert auch.", "Any number of contacts per thermostat. A group (e.g. “all windows”) works too.", "Autant de contacts que nécessaire par thermostat. Un groupe (p. ex. « toutes les fenêtres ») fonctionne aussi."],
  ["öffnet …", "opening …", "ouverture …"],
  // presence
  ["Sind alle ausgewählten Personen weg, wird nach der Verzögerung abgesenkt. Sobald jemand zurückkommt, läuft sofort wieder die Automatik.", "When all selected people are away, the heating is set back after the delay. As soon as someone returns, automatic mode resumes.", "Quand toutes les personnes choisies sont absentes, le chauffage est abaissé après le délai. Dès que quelqu'un revient, l'automatique reprend."],
  ["Personen", "People", "Personnes"],
  ["unterwegs", "away", "absent"],
  ["Keine Personen in Home Assistant gefunden.", "No people found in Home Assistant.", "Aucune personne trouvée dans Home Assistant."],
  ["Absenken auf °C", "Set back to °C", "Abaisser à °C"],
  ["Im Kühlbetrieb höchstens kühlen auf °C", "In cooling mode cool no lower than °C", "En refroidissement, pas en dessous de °C"],
  ["Verzögerung (Minuten)", "Delay (minutes)", "Délai (minutes)"],
  ["Schon „zu Hause“ ab Entfernung km (0 = erst in der Zone)", "Count as “home” within km (0 = only inside the zone)", "« À la maison » dès km (0 = seulement dans la zone)"],
  ["Mit einer Entfernung (z. B. 5 km) beginnt die Heizung schon auf dem Heimweg wieder – dafür braucht die Person GPS (Companion-App).", "With a distance (e.g. 5 km) heating resumes on the way home – this needs GPS (Companion app).", "Avec une distance (p. ex. 5 km), le chauffage reprend sur le chemin du retour – il faut le GPS (application Companion)."],
  ["Abhaken, wenn ein Bereich bei Abwesenheit nicht abgesenkt werden soll (z. B. ein Gästezimmer oder ein Haustier-Bereich).", "Untick a zone that should not be set back when everybody is away (e.g. a guest room or a pet area).", "Décochez une zone qui ne doit pas être abaissée en cas d'absence (p. ex. chambre d'amis ou espace animaux)."],
  // water flow settings
  ["Für die Seite „Wasserfluss“: Wärmequelle und – falls vorhanden – Sensoren für Vor- und Rücklauf.", "For the “Water flow” page: heat source and – if available – supply and return sensors.", "Pour la page « Circuit d'eau » : source de chaleur et – si disponibles – capteurs de départ et de retour."],
  ["Name der Wärmequelle", "Name of the heat source", "Nom de la source de chaleur"],
  ["Status / Leistung der Wärmequelle (optional)", "Heat source state / power (optional)", "État / puissance de la source (facultatif)"],
  ["Vorlauftemperatur", "Supply temperature", "Température de départ"],
  ["Rücklauftemperatur", "Return temperature", "Température de retour"],
  ["Temperatursensoren", "Temperature sensors", "Capteurs de température"],
  ["Ventil je Thermostat", "Valve per thermostat", "Vanne par thermostat"],
  ["Optional. Ohne Ventil-Sensor wird geschätzt: Wasser fließt, wenn die Solltemperatur über der Raumtemperatur liegt.", "Optional. Without a valve sensor it is estimated: water flows when the target is above the room temperature.", "Facultatif. Sans capteur de vanne, c'est estimé : l'eau circule si la consigne dépasse la température de la pièce."],
  ["Ventil-Sensor", "Valve sensor", "Capteur de vanne"],
  ["– geschätzt –", "– estimated –", "– estimé –"],
  ["Ventile", "Valves", "Vannes"],
  // dashboard editor
  ["Dashboard gestalten", "Design the dashboard", "Personnaliser le tableau de bord"],
  ["Lege fest, was die Heating-Captain-Karte zeigt. Mit der Maus (oder dem Finger) am Griff", "Choose what the Heating Captain card shows. Drag with the mouse (or your finger) by the handle", "Choisissez ce qu'affiche la carte Heating Captain. Faites glisser avec la souris (ou le doigt) par la poignée"],
  ["verschieben.", "to reorder.", "pour réordonner."],
  ["Angezeigt", "Shown", "Affiché"],
  ["Verfügbar", "Available", "Disponible"],
  ["Ziehen zum Verschieben", "Drag to move", "Glisser pour déplacer"],
  ["Ausblenden", "Hide", "Masquer"],
  ["Nichts ausgewählt.", "Nothing selected.", "Rien de sélectionné."],
  ["Alles ist bereits angezeigt.", "Everything is already shown.", "Tout est déjà affiché."],
  ["Kopfbereich (Status, Automatik/Manuell, Profil)", "Header (status, automatic/manual, profile)", "En-tête (état, automatique/manuel, profil)"],
  ["Etagen-Auswahl", "Floor selection", "Choix de l'étage"],
  ["Weitere Räume", "Other rooms", "Autres pièces"],
  ["Raum", "Room", "Pièce"],
  ["Bereich", "Zone", "Zone"],
  ["Tipp: Einzelne Räume kannst du zusätzlich als eigene Kachel hinzufügen, z. B. das Bad ganz oben.", "Tip: you can also add single rooms as their own tile, e.g. the bathroom at the very top.", "Astuce : vous pouvez aussi ajouter une pièce seule comme tuile, p. ex. la salle de bain tout en haut."],
  ["Darstellung", "Appearance", "Apparence"],
  ["Spalten je Bereich", "Columns per zone", "Colonnes par zone"],
  ["automatisch", "automatic", "automatique"],
  ["Bereiche nebeneinander", "Zones side by side", "Zones côte à côte"],
  ["Spart Platz auf dem Tablet. Aus: jeder Bereich in voller Breite untereinander.", "Saves space on a tablet. Off: each zone full width, one below the other.", "Gagne de la place sur tablette. Désactivé : chaque zone en pleine largeur, l'une sous l'autre."],
  ["Noch kleiner – für viele Thermostate.", "Even smaller – for many thermostats.", "Encore plus petit – pour de nombreux thermostats."],
  ["Heizkurve von heute", "Today's heating curve", "Courbe de chauffe du jour"],
  ["Schmaler Farbbalken unten in jeder Kachel.", "Slim colour bar at the bottom of each tile.", "Fine barre de couleur en bas de chaque tuile."],
  ["Räume ausblenden", "Hide rooms", "Masquer des pièces"],
  ["Standard", "Default", "Par défaut"],
  ["Nicht gespeichert", "Not saved", "Non enregistré"],
  ["Dashboard gespeichert", "Dashboard saved", "Tableau de bord enregistré"],
  ["Vorschau", "Preview", "Aperçu"],
  ["Karte ins Dashboard einfügen", "Add the card to a dashboard", "Ajouter la carte à un tableau de bord"],
  ["Fertig – die Karte zeigt genau das, was du hier eingestellt hast. Änderungen hier erscheinen sofort auf allen Tablets.", "Done – the card shows exactly what you set up here. Changes appear immediately on every tablet.", "Terminé – la carte affiche exactement ce que vous avez réglé ici. Les modifications apparaissent aussitôt sur toutes les tablettes."],
  ["Am besten in einer Ansicht vom Typ „Panel“ (eine Karte, volle Breite). Für ein einzelnes Tablet kannst du die Karte trotzdem auf einen Bereich oder eine Etage beschränken:", "Works best in a “Panel” view (one card, full width). For a single tablet you can still limit the card to one zone or floor:", "Idéal dans une vue de type « Panneau » (une carte, pleine largeur). Pour une tablette précise, vous pouvez limiter la carte à une zone ou un étage :"],
  ["oder", "or", "ou"],
  ["Nur bestimmte Räume (leer = Aufbau aus Heating Captain → Dashboard)", "Only certain rooms (empty = layout from Heating Captain → Dashboard)", "Seulement certaines pièces (vide = disposition de Heating Captain → Tableau de bord)"],
  ["Von der Wärmequelle über Vor- und Rücklauf zu den einzelnen Räumen.", "From the heat pump via supply and return to the individual rooms.", "De la pompe à chaleur, par l'aller et le retour, jusqu'à chaque pièce."],
  ["Gefüllte Leitungen mit wanderndem Wasser = hier fließt gerade warmes Wasser.", "Filled pipes with moving water = warm water is flowing here right now.", "Tuyaux remplis avec de l'eau en mouvement = de l'eau chaude circule ici en ce moment."],
  ["Gefüllte Leitungen mit wanderndem Wasser = hier fließt gerade kaltes Wasser.", "Filled pipes with moving water = cold water is flowing here right now.", "Tuyaux remplis avec de l'eau en mouvement = de l'eau froide circule ici en ce moment."],
  ["Soll", "Target", "Consigne"],
  ["Ist", "Actual", "Réel"],
  ["Spreizung", "Spread", "Écart"],
  ["Vorlauf − Rücklauf", "Supply − return", "Aller − retour"],
  ["Leistung", "Power", "Puissance"],
  ["Wärmemenge", "Heat", "Chaleur"],
  ["Stromverbrauch", "Electricity", "Électricité"],
  ["Gasverbrauch", "Gas", "Gaz"],
  ["Ölverbrauch", "Oil", "Fioul"],
  ["Ventil zu", "valve closed", "vanne fermée"],
  ["Offen", "Open", "Ouvert"],
  ["Fenster offen – eingestellt: keine Aktion", "Window open – set to: no action", "Fenêtre ouverte – réglé sur : aucune action"],
  ["wie oben (global)", "as above (global)", "comme ci-dessus (global)"],
  ["Nichts tun", "Do nothing", "Ne rien faire"],
  ["Fenster nur anzeigen, Heizung läuft normal weiter", "Only show the window, heating continues as normal", "Afficher seulement la fenêtre, le chauffage continue normalement"],
  ["Bei offenem Fenster", "When a window is open", "Fenêtre ouverte"],
  ["Weitere Entitäten", "Other entities", "Autres entités"],
  ["Zum Beispiel eine Personen-Gruppe, „zone.home“ (Anzahl Personen zu Hause), ein Präsenzmelder oder ein Schalter „Urlaub/zu Hause“. Ein = anwesend.", "For example a group of persons, “zone.home” (number of people at home), a presence sensor or a “holiday/at home” switch. On = present.", "Par exemple un groupe de personnes, « zone.home » (nombre de personnes à la maison), un détecteur de présence ou un interrupteur « vacances/à la maison ». Allumé = présent."],
  ["+ Entität hinzufügen …", "+ Add entity …", "+ Ajouter une entité …"],
  ["Gruppen, Zonen und Präsenz", "Groups, zones and presence", "Groupes, zones et présence"],
  ["anwesend", "present", "présent"],
  ["abwesend", "away", "absent"],
  ["nicht gefunden", "not found", "introuvable"],
  ["{n} Personen", "{n} people", "{n} personnes"],
  ["Weitere Werte (optional)", "More values (optional)", "Autres valeurs (facultatif)"],
  ["Außentemperatur (leer = wie unter Allgemein)", "Outdoor temperature (empty = as under General)", "Température extérieure (vide = comme dans Général)"],
  ["Soll-Temperatur der Heizung", "Heating target temperature", "Température de consigne du chauffage"],
  ["Ist-Temperatur der Heizung", "Heating actual temperature", "Température réelle du chauffage"],
  ["Wärmemengenzähler", "Heat meter", "Compteur de chaleur"],
  ["Aktuelle Leistung", "Current power", "Puissance actuelle"],
  ["Verbrauch", "Consumption", "Consommation"],
  ["Verbrauchszähler", "Consumption meter", "Compteur de consommation"],
  ["Strom", "Electricity", "Électricité"],
  ["Gas", "Gas", "Gaz"],
  ["Öl", "Oil", "Fioul"],
  ["Von der Wärmequelle über Vor- und Rücklauf zu den einzelnen Räumen.", "From the heat source via supply and return to the individual rooms.", "De la source de chaleur, par l'aller et le retour, jusqu'à chaque pièce."],
  ["läuft", "running", "en marche"],
  ["aus", "off", "arrêt"],
  ["Verdichter", "Compressor", "Compresseur"],
  ["Verdichter läuft", "compressor running", "compresseur en marche"],
  ["Brenner an", "burner on", "brûleur allumé"],
  ["Brennerstatus", "Burner status", "État du brûleur"],
  ["Flamme / Brennerleistung", "Flame / burner output", "Flamme / puissance du brûleur"],
  ["Wärmetauscher", "Heat exchanger", "Échangeur de chaleur"],
  ["Umwälzpumpe", "Circulation pump", "Circulateur"],
  ["Pufferspeicher", "Buffer tank", "Ballon tampon"],
  ["Puffer", "Buffer", "Tampon"],
  ["Warmwasser", "Hot water", "Eau chaude"],
  ["Heizkurve", "Heating curve", "Courbe de chauffe"],
  ["Heizkurve: Steilheit", "Heating curve: slope", "Courbe de chauffe : pente"],
  ["Heizkurve: Niveau", "Heating curve: level", "Courbe de chauffe : niveau"],
  ["Steilheit / Niveau", "Slope / level", "Pente / niveau"],
  ["Soll-Vorlauf (Heizkurve)", "Target supply (curve)", "Départ cible (courbe)"],
  ["Wärmepumpe", "Heat pump", "Pompe à chaleur"],
  ["Gasheizung", "Gas heating", "Chaudière gaz"],
  ["Fernwärme", "District heating", "Chauffage urbain"],
  ["Heizungsart", "Heating type", "Type de chauffage"],
  ["Eigener Name (optional)", "Custom name (optional)", "Nom personnalisé (facultatif)"],
  ["Außentemperatur (optional, leer = wie unter Allgemein)", "Outdoor temperature (optional, empty = as under General)", "Température extérieure (facultatif, vide = comme dans Général)"],
  ["Komponenten:", "Components:", "Composants :"],
  ["Nur was zu deiner Heizungsart passt. Was du zuordnest, erscheint auf der Seite „Wasserfluss“.", "Only what fits your heating type. What you assign appears on the “Water flow” page.", "Uniquement ce qui correspond à votre type de chauffage. Ce que vous attribuez apparaît sur la page « Circuit d'eau »."],
  ["Typisch für diese Heizungsart", "Typical for this heating type", "Typique pour ce type de chauffage"],
  ["Optional", "Optional", "Facultatif"],
  ["Heizkurve: Mit Steilheit, Niveau und Außentemperatur berechnet Heating Captain die Soll-Vorlauftemperatur und zeigt sie an.", "Heating curve: from slope, level and outdoor temperature Heating Captain calculates and shows the target supply temperature.", "Courbe de chauffe : à partir de la pente, du niveau et de la température extérieure, Heating Captain calcule et affiche la température de départ cible."],
  // 1.5
  ["Räume & Thermostate", "Rooms & thermostats", "Pièces & thermostats"],
  ["Heizungsanlage", "Heating system", "Installation de chauffage"],
  ["Heizkreise", "Heating circuits", "Circuits de chauffage"],
  ["Zeitprogramme", "Schedules", "Programmes horaires"],
  ["Energie & Statistik", "Energy & statistics", "Énergie & statistiques"],
  ["Automatisierungen", "Automations", "Automatisations"],
  ["Menü einklappen", "Collapse menu", "Réduire le menu"],
  ["Menü ausklappen", "Expand menu", "Développer le menu"],
  ["Menü ausblenden", "Hide menu", "Masquer le menu"],
  ["Menü anzeigen", "Show menu", "Afficher le menu"],
  ["Meldungen", "Messages", "Messages"],
  ["Aus", "Off", "Arrêt"],
  ["Raumzustand", "Room status", "État de la pièce"],
  ["Luftfeuchte", "Humidity", "Humidité"],
  ["Heizstatus", "Heating status", "État du chauffage"],
  ["Zeitprogramm", "Schedule", "Programme horaire"],
  ["Verlauf der letzten 24 Stunden", "Last 24 hours", "Dernières 24 heures"],
  ["Verlauf wird geladen …", "Loading history …", "Chargement de l'historique …"],
  ["Für die letzten 24 Stunden gibt es keine aufgezeichneten Werte.", "There are no recorded values for the last 24 hours.", "Aucune valeur enregistrée pour les dernières 24 heures."],
  ["Boost", "Boost", "Boost"],
  ["Heizt den Raum für eine begrenzte Zeit auf eine feste Temperatur. Danach geht es automatisch mit dem Zeitprogramm weiter.", "Heats the room to a fixed temperature for a limited time. Afterwards the schedule continues automatically.", "Chauffe la pièce à une température fixe pendant une durée limitée. Ensuite, le programme horaire reprend automatiquement."],
  ["Temperatur", "Temperature", "Température"],
  ["Grenzen & Schutz", "Limits & protection", "Limites & protection"],
  ["Mindest- und Höchsttemperatur gelten für alles, was Heating Captain an die Thermostate dieses Raums schickt.", "Minimum and maximum temperature apply to everything Heating Captain sends to the thermostats in this room.", "Les températures minimale et maximale s'appliquent à tout ce que Heating Captain envoie aux thermostats de cette pièce."],
  ["Mindesttemperatur", "Minimum temperature", "Température minimale"],
  ["Höchsttemperatur", "Maximum temperature", "Température maximale"],
  ["Kindersicherung", "Child lock", "Sécurité enfants"],
  ["Die Thermostate in diesem Raum bieten in Home Assistant keine Kindersicherung an.", "The thermostats in this room do not offer a child lock in Home Assistant.", "Les thermostats de cette pièce ne proposent pas de sécurité enfants dans Home Assistant."],
  ["Temperaturkorrektur (Offset) und Fenster-Automatik stellst du je Thermostat unten bzw. unter", "You set the temperature correction (offset) per thermostat below, and the window automation under", "La correction de température (offset) se règle par thermostat ci-dessous, l'automatisme des fenêtres sous"],
  ["Einstellungen → Fenster & Türen", "Settings → Windows & doors", "Paramètres → Fenêtres & portes"],
  ["ein.", ".", "."],
  ["Thermostate & Zeitplan", "Thermostats & schedule", "Thermostats & programme"],
  ["Geräte", "Devices", "Appareils"],
  ["Rolle", "Role", "Rôle"],
  ["Gerät", "Device", "Appareil"],
  ["Wert", "Value", "Valeur"],
  ["Fensterkontakt", "Window contact", "Contact de fenêtre"],
  ["Stellantrieb / Ventil", "Actuator / valve", "Actionneur / vanne"],
  ["Temperatursensor", "Temperature sensor", "Capteur de température"],
  ["Feuchtesensor", "Humidity sensor", "Capteur d'humidité"],
  ["CO₂-Sensor", "CO₂ sensor", "Capteur de CO₂"],
  ["Batterie", "Battery", "Batterie"],
  ["Jeder Raumthermostat ist hier ein Heizkreis. Ventilstellung kommt vom Thermostat oder vom zugeordneten Ventil-Sensor; ohne Sensor wird aus Soll und Ist geschätzt (≈).", "Each room thermostat is a heating circuit here. The valve position comes from the thermostat or the assigned valve sensor; without a sensor it is estimated from target and current temperature (≈).", "Chaque thermostat de pièce est ici un circuit de chauffage. La position de la vanne vient du thermostat ou du capteur de vanne associé ; sans capteur, elle est estimée à partir de la consigne et de la température réelle (≈)."],
  ["Aktiv", "Active", "Actif"],
  ["Heizkreis", "Heating circuit", "Circuit"],
  ["Ventil", "Valve", "Vanne"],
  ["Status", "Status", "État"],
  ["geschätzt aus Soll und Ist", "estimated from target and current", "estimé à partir de la consigne et du réel"],
  ["Warten", "Waiting", "En attente"],
  ["Temperaturprofile", "Temperature presets", "Profils de température"],
  ["Vorgabewerte, die du im Zeitplan-Editor mit einem Klick setzen kannst. Frostschutz ist die Untergrenze für Räume, die ausgeschaltet sind oder lange gelüftet werden.", "Preset values you can set with one click in the schedule editor. Frost protection is the lower limit for rooms that are switched off or aired for a long time.", "Valeurs prédéfinies applicables en un clic dans l'éditeur de programme. Le hors-gel est la limite basse pour les pièces éteintes ou aérées longtemps."],
  ["Komfort", "Comfort", "Confort"],
  ["Normal", "Normal", "Normal"],
  ["Eco", "Eco", "Éco"],
  ["Nacht", "Night", "Nuit"],
  ["Abwesenheit", "Away", "Absence"],
  ["Frostschutz", "Frost protection", "Hors-gel"],
  ["Boost-Temperatur", "Boost temperature", "Température boost"],
  ["Boost-Dauer (min)", "Boost duration (min)", "Durée du boost (min)"],
  ["Wochenpläne heute", "Today's schedules", "Programmes du jour"],
  ["Der heutige Verlauf jedes Thermostats im aktiven Profil. Mit dem Stift öffnest du den Editor im Raum.", "Today's curve of every thermostat in the active profile. The pencil opens the editor in the room.", "La courbe du jour de chaque thermostat dans le profil actif. Le crayon ouvre l'éditeur dans la pièce."],
  ["Es werden nur Werte gezeigt, die deine Anlage tatsächlich liefert. Gemessene, berechnete und geschätzte Werte sind gekennzeichnet. Die Zähler ordnest du unter", "Only values your system actually provides are shown. Measured, calculated and estimated values are marked. You assign the meters under", "Seules les valeurs réellement fournies par votre installation sont affichées. Les valeurs mesurées, calculées et estimées sont signalées. Les compteurs s'attribuent sous"],
  ["Einstellungen → Heizungsanlage", "Settings → Heating system", "Paramètres → Installation de chauffage"],
  ["zu.", ".", "."],
  ["gemessen", "measured", "mesuré"],
  ["berechnet", "calculated", "calculé"],
  ["geschätzt", "estimated", "estimé"],
  ["Wärmemenge ÷ Stromverbrauch", "Heat ÷ electricity", "Chaleur ÷ électricité"],
  ["COP (Gesamt)", "COP (total)", "COP (total)"],
  ["Noch keine Zähler zugeordnet.", "No meters assigned yet.", "Aucun compteur attribué pour l'instant."],
  ["Vor- und Rücklauf über den Tag", "Supply and return over the day", "Départ et retour sur la journée"],
  ["Innentemperatur gegenüber Außentemperatur", "Indoor vs. outdoor temperature", "Température intérieure vs extérieure"],
  ["auf {t} °C absenken", "lower to {t} °C", "abaisser à {t} °C"],
  ["Thermostat ausschalten", "turn thermostat off", "éteindre le thermostat"],
  ["Heating Captain pausiert", "Heating Captain pauses", "Heating Captain se met en pause"],
  ["nichts tun", "do nothing", "ne rien faire"],
  ["höchstens {t} °C", "at most {t} °C", "au plus {t} °C"],
  ["nicht aktiv", "not active", "inactif"],
  ["Profil „{p}“", "profile “{p}”", "profil « {p} »"],
  ["{t} °C für {m} min", "{t} °C for {m} min", "{t} °C pendant {m} min"],
  ["ab {t} °C Kühlbetrieb", "cooling from {t} °C", "refroidissement à partir de {t} °C"],
  ["Diese Regeln sind in Heating Captain eingebaut. Ein Klick öffnet die zugehörigen Einstellungen.", "These rules are built into Heating Captain. A click opens the related settings.", "Ces règles sont intégrées à Heating Captain. Un clic ouvre les paramètres correspondants."],
  ["Fenster geöffnet", "Window opened", "Fenêtre ouverte"],
  ["Außentemperatur über Grenzwert", "Outdoor temperature above limit", "Température extérieure au-dessus du seuil"],
  ["Uhrzeit / Zeitprogramm", "Time / schedule", "Heure / programme"],
  ["aktiv", "active", "actif"],
  ["Eigene Regeln mit Home Assistant", "Your own rules with Home Assistant", "Vos propres règles avec Home Assistant"],
  ["Für eigene Regeln nutzt du Home-Assistant-Automationen mit diesen Entitäten:", "For your own rules, use Home Assistant automations with these entities:", "Pour vos propres règles, utilisez des automatisations Home Assistant avec ces entités :"],
  ["Profil wechseln (z. B. Urlaub beginnt → Urlaub)", "switch profile (e.g. holiday starts → Holiday)", "changer de profil (p. ex. début des vacances → Vacances)"],
  ["Automatik je Raum oder Bereich", "automatic mode per room or zone", "mode automatique par pièce ou zone"],
  ["Aktion zum Profilwechsel", "action to switch the profile", "action pour changer de profil"],
  ["Automationen öffnen", "Open automations", "Ouvrir les automatisations"],
  ["Aktuelle Warnungen, Fehler und Ereignisse deiner Heizung.", "Current warnings, errors and events of your heating.", "Avertissements, erreurs et événements actuels de votre chauffage."],
  ["Fehler", "Error", "Erreur"],
  ["Warnung", "Warning", "Avertissement"],
  ["Hinweis", "Note", "Info"],
  ["Raum öffnen", "Open room", "Ouvrir la pièce"],
  ["Alles in Ordnung – keine Meldungen.", "All good – no messages.", "Tout va bien – aucun message."],
  ["Fenster offen: {n}", "Window open: {n}", "Fenêtre ouverte : {n}"],
  ["{n} ist nicht erreichbar", "{n} is unreachable", "{n} est injoignable"],
  ["Fensterkontakt {n} ist offline", "Window contact {n} is offline", "Le contact de fenêtre {n} est hors ligne"],
  ["Ventil-Sensor {n} ist offline", "Valve sensor {n} is offline", "Le capteur de vanne {n} est hors ligne"],
  ["Batterie schwach: {n}", "Battery low: {n}", "Batterie faible : {n}"],
  ["Sensor offline: {n}", "Sensor offline: {n}", "Capteur hors ligne : {n}"],
  ["Boost aktiv: {n}", "Boost active: {n}", "Boost actif : {n}"],
  ["Raum ausgeschaltet: {n}", "Room switched off: {n}", "Pièce éteinte : {n}"],
  ["Heating Captain steht global auf Manuell", "Heating Captain is set to manual globally", "Heating Captain est en manuel global"],
  ["Niemand zu Hause – Temperaturen abgesenkt", "Nobody at home – temperatures lowered", "Personne à la maison – températures abaissées"],
  ["Fenster", "Window", "Fenêtre"],
  ["Geschlossen", "Closed", "Fermé"],
  ["Boost beenden", "Stop boost", "Arrêter le boost"],
  ["bis", "until", "jusqu'à"],
  ["Boost gestartet", "Boost started", "Boost démarré"],
  ["Boost beendet", "Boost stopped", "Boost arrêté"],
  ["Raum ausgeschaltet", "Room switched off", "Pièce éteinte"],
  ["Schaltpunkt wählen, dann Profil:", "Pick a switch point, then a preset:", "Choisissez un point, puis un profil :"],
  ["Profil für {time}:", "Preset for {time}:", "Profil pour {time} :"],
  ["CO₂", "CO₂", "CO₂"],
  // 1.6
  ["Wärmeerzeugung", "Heat generation", "Production de chaleur"],
  ["Ändern", "Change", "Modifier"],
  ["Min. Vorlauftemperatur", "Min. supply temperature", "Température de départ min."],
  ["Max. Vorlauftemperatur", "Max. supply temperature", "Température de départ max."],
  ["Heizgrenze", "Heating limit", "Limite de chauffage"],
  ["Soll-Vorlauf aus Heizkurve", "Target supply from heating curve", "Départ consigne selon la courbe"],
  ["Hydraulik", "Hydraulics", "Hydraulique"],
  ["Temperaturspreizung", "Temperature spread", "Écart de température"],
  ["Pumpendrehzahl", "Pump speed", "Vitesse de la pompe"],
  ["Volumenstrom", "Flow rate", "Débit volumique"],
  ["Mischerstellung", "Mixer position", "Position du mélangeur"],
  ["Warmwasser-Soll", "Hot water target", "Consigne eau chaude"],
  ["Zirkulationspumpe", "Circulation pump", "Pompe de circulation"],
  ["Legionellenprogramm", "Legionella programme", "Programme anti-légionelles"],
  ["Sicherheit", "Safety", "Sécurité"],
  ["Anlagendruck", "System pressure", "Pression de l'installation"],
  ["Störmeldung", "Fault", "Défaut"],
  ["Übertemperatur", "Overtemperature", "Surchauffe"],
  ["OK", "OK", "OK"],
  ["Sensorfehler", "Sensor errors", "Erreurs de capteur"],
  ["Störung", "Fault", "Défaut"],
  ["Ausgelöst", "Triggered", "Déclenché"],
  ["offline", "offline", "hors ligne"],
  ["Keine Werte zugeordnet.", "No values assigned.", "Aucune valeur attribuée."],
  ["Zuordnen", "Assign", "Attribuer"],
  ["Heating Captain zeigt nur, was deine Anlage liefert, und ändert Werte nur nach Bestätigung. Die Sicherheitsfunktionen der Heizungssteuerung bleiben unberührt.", "Heating Captain only shows what your system provides and changes values only after confirmation. The safety functions of the heating controller stay untouched.", "Heating Captain n'affiche que ce que fournit votre installation et ne modifie des valeurs qu'après confirmation. Les fonctions de sécurité de la régulation restent intactes."],
  ["Kritischer Parameter: Die Änderung wirkt direkt auf die Heizungsanlage. Werte außerhalb des zulässigen Bereichs werden abgelehnt.", "Critical parameter: the change acts directly on the heating system. Values outside the allowed range are rejected.", "Paramètre critique : la modification agit directement sur l'installation. Les valeurs hors plage autorisée sont refusées."],
  ["Abbrechen", "Cancel", "Annuler"],
  ["Bestätigen", "Confirm", "Confirmer"],
  ["Wird ausgeschaltet.", "Will be switched off.", "Sera éteint."],
  ["Wird eingeschaltet.", "Will be switched on.", "Sera allumé."],
  ["Nicht plausibel: erlaubt sind {lo} bis {hi}.", "Not plausible: allowed are {lo} to {hi}.", "Non plausible : valeurs autorisées de {lo} à {hi}."],
  ["Übernommen", "Applied", "Appliqué"],
  ["Heizungsanlage: {n} gemeldet", "Heating system: {n} reported", "Installation : {n} signalé"],
  ["Anlagendruck auffällig: {v} bar", "System pressure unusual: {v} bar", "Pression inhabituelle : {v} bar"],
  ["Ein Klick auf einen Heizkreis zeigt den Temperaturverlauf der letzten 24 Stunden.", "Click a heating circuit to see its temperatures over the last 24 hours.", "Cliquez sur un circuit pour voir ses températures des dernières 24 heures."],
  ["Noch keine eigenen Heizkreise angelegt – jeder Raumthermostat wird als Heizkreis gezeigt. Unten kannst du Heizkreise mit Durchfluss, Vor- und Rücklauf anlegen.", "No heating circuits created yet – every room thermostat is shown as a circuit. Below you can create circuits with flow, supply and return.", "Aucun circuit créé pour l'instant – chaque thermostat est affiché comme un circuit. Ci-dessous, vous pouvez créer des circuits avec débit, départ et retour."],
  ["Durchfluss", "Flow", "Débit"],
  ["Kein Durchfluss", "No flow", "Pas de débit"],
  ["Zu", "Closed", "Fermé"],
  ["Fußbodenheizung", "Underfloor heating", "Plancher chauffant"],
  ["Heizkörper", "Radiator", "Radiateur"],
  ["Für diesen Heizkreis sind keine Temperaturen zugeordnet.", "No temperatures are assigned to this circuit.", "Aucune température n'est attribuée à ce circuit."],
  ["Heizkreise verwalten", "Manage heating circuits", "Gérer les circuits"],
  ["Lege für jeden Heizkreis (z. B. jede Schleife der Fußbodenheizung) fest, welche Sensoren dazugehören. Alles ist optional.", "For each heating circuit (e.g. each underfloor loop), choose which sensors belong to it. Everything is optional.", "Pour chaque circuit (p. ex. chaque boucle du plancher chauffant), choisissez les capteurs associés. Tout est facultatif."],
  ["z. B. Wohnzimmer 1", "e.g. Living room 1", "p. ex. Séjour 1"],
  ["Art", "Type", "Type"],
  ["– kein Raum –", "– no room –", "– aucune pièce –"],
  ["Raumthermostat", "Room thermostat", "Thermostat de pièce"],
  ["– keiner –", "– none –", "– aucun –"],
  ["Heizkreis löschen", "Delete circuit", "Supprimer le circuit"],
  ["Durchfluss (l/min)", "Flow (l/min)", "Débit (l/min)"],
  ["Ventil / Stellantrieb", "Valve / actuator", "Vanne / actionneur"],
  ["Heizkörpertemperatur", "Radiator temperature", "Température du radiateur"],
  ["Heizkreis hinzufügen", "Add circuit", "Ajouter un circuit"],
  ["Aus Thermostaten anlegen", "Create from thermostats", "Créer depuis les thermostats"],
  ["Verwerfen", "Discard", "Annuler les modifications"],
  ["Bitte jedem Heizkreis einen Namen geben.", "Please give every circuit a name.", "Veuillez nommer chaque circuit."],
  ["Heizkreise gespeichert", "Heating circuits saved", "Circuits enregistrés"],
  ["Für die Seite „Heizungsanlage“: Wärmequelle und – falls vorhanden – Sensoren für Vor- und Rücklauf.", "For the “Heating system” page: heat source and – if available – supply and return sensors.", "Pour la page « Installation de chauffage » : source de chaleur et, si disponibles, capteurs de départ et de retour."],
  ["Nur was zu deiner Heizungsart passt. Jede Komponente zeigt nur, was sie wirklich liefert. Zahlen-, Auswahl- und Schalter-Entitäten lassen sich auf der Seite „Heizungsanlage“ nach Bestätigung ändern.", "Only what fits your heating type. Each component only shows what it really provides. Number, select and switch entities can be changed on the “Heating system” page after confirmation.", "Uniquement ce qui correspond à votre type de chauffage. Chaque composant n'affiche que ce qu'il fournit réellement. Les entités nombre, sélection et interrupteur peuvent être modifiées sur la page « Installation de chauffage » après confirmation."],
  ["typisch", "typical", "typique"],
  // 1.7
  ["Energie", "Energy", "Énergie"],
  ["Verbrauch heute", "Consumption today", "Consommation aujourd'hui"],
  ["Verbrauch Monat", "Consumption this month", "Consommation du mois"],
  ["Kosten Monat", "Costs this month", "Coûts du mois"],
  ["COP Monat", "COP this month", "COP du mois"],
  ["Tag", "Day", "Jour"],
  ["Woche", "Week", "Semaine"],
  ["Monat", "Month", "Mois"],
  ["Jahr", "Year", "Année"],
  ["Statistik wird geladen …", "Loading statistics …", "Chargement des statistiques …"],
  ["Preise und weitere Zähler", "Prices and further meters", "Prix et compteurs supplémentaires"],
  ["Mit einem Preis je kWh berechnet Heating Captain die Heizkosten. Weitere Zähler, zum Beispiel ein Heizstab oder ein Zwischenzähler je Raum, erscheinen in den Auswertungen oben.", "With a price per kWh, Heating Captain calculates your heating costs. Further meters, for example a heating rod or a sub-meter per room, appear in the evaluations above.", "Avec un prix par kWh, Heating Captain calcule les coûts de chauffage. Les compteurs supplémentaires, par exemple une résistance électrique ou un sous-compteur par pièce, apparaissent dans les analyses ci-dessus."],
  ["Preis je kWh", "Price per kWh", "Prix par kWh"],
  ["Währung", "Currency", "Devise"],
  ["Preis-Entität (dynamischer Tarif)", "Price entity (dynamic tariff)", "Entité de prix (tarif dynamique)"],
  ["Gas: kWh je m³", "Gas: kWh per m³", "Gaz : kWh par m³"],
  ["Öl: kWh je Liter", "Oil: kWh per litre", "Fioul : kWh par litre"],
  ["z. B. Heizstab", "e.g. heating rod", "p. ex. résistance électrique"],
  ["Wärme", "Heat", "Chaleur"],
  ["Zähler", "Meter", "Compteur"],
  ["– Wärmeerzeuger –", "– heat generator –", "– générateur de chaleur –"],
  ["Zähler löschen", "Delete meter", "Supprimer le compteur"],
  ["Zähler hinzufügen", "Add meter", "Ajouter un compteur"],
  ["Bitte jedem Zähler einen Namen geben.", "Please give every meter a name.", "Veuillez nommer chaque compteur."],
  ["JAZ / SCOP", "SPF / SCOP", "SCOP"],
  ["COP", "COP", "COP"],
  ["Wirkungsgrad", "Efficiency", "Rendement"],
  ["Heizkosten", "Heating costs", "Coûts de chauffage"],
  ["Kosten je kWh Wärme", "Cost per kWh of heat", "Coût par kWh de chaleur"],
  ["ct", "ct", "ct"],
  ["ggü. Vortag", "vs. previous day", "vs. veille"],
  ["ggü. Vorwoche", "vs. previous week", "vs. semaine précédente"],
  ["ggü. Vormonat", "vs. previous month", "vs. mois précédent"],
  ["ggü. Vorjahr", "vs. previous year", "vs. année précédente"],
  ["bis jetzt", "so far", "jusqu'à présent"],
  ["Strom gegenüber erzeugter Wärme", "Electricity vs. generated heat", "Électricité vs chaleur produite"],
  ["Brennstoff gegenüber erzeugter Wärme", "Fuel vs. generated heat", "Combustible vs chaleur produite"],
  ["Verbrauch je Wärmeerzeuger", "Consumption per heat generator", "Consommation par générateur"],
  ["Verbrauch je Raum", "Consumption per room", "Consommation par pièce"],
  ["Aus der mittleren Leistung berechnet", "Calculated from the average power", "Calculé à partir de la puissance moyenne"],
  ["Wärmemenge ÷ Brennstoff", "Heat quantity ÷ fuel", "Chaleur ÷ combustible"],
  ["{p} {cur}/kWh", "{p} {cur}/kWh", "{p} {cur}/kWh"],
  ["Gleicher Zeitraum: {a} kWh statt {b} kWh", "Same span: {a} kWh instead of {b} kWh", "Même période : {a} kWh au lieu de {b} kWh"],
  ["{n}: Einheit „{u}“ lässt sich nicht in kWh umrechnen.", "{n}: unit “{u}” cannot be converted to kWh.", "{n} : l'unité « {u} » ne peut pas être convertie en kWh."],
  ["{n}: keine Langzeitstatistik vorhanden (der Sensor braucht eine state_class).", "{n}: no long-term statistics available (the sensor needs a state_class).", "{n} : aucune statistique à long terme (le capteur a besoin d'une state_class)."],
  // 1.8
  ["Uhrzeit", "Time", "Heure"],
  ["Tage", "Days", "Jours"],
  ["Fenster geschlossen", "Window closed", "Fenêtre fermée"],
  ["Jemand kommt nach Hause", "Someone comes home", "Quelqu'un rentre"],
  ["Außentemperatur unter Grenzwert", "Outdoor temperature below limit", "Température extérieure en dessous du seuil"],
  ["Grenzwert (°C)", "Limit (°C)", "Seuil (°C)"],
  ["Raumtemperatur unterschritten", "Room temperature below", "Température de la pièce trop basse"],
  ["Raumtemperatur überschritten", "Room temperature above", "Température de la pièce trop haute"],
  ["Entität wechselt den Zustand", "Entity changes state", "L'entité change d'état"],
  ["Entität", "Entity", "Entité"],
  ["Zustand", "State", "État"],
  ["Sensor offline", "Sensor offline", "Capteur hors ligne"],
  ["Raumaktivität aus Light Captain", "Room activity from Light Captain", "Activité de la pièce selon Light Captain"],
  ["Aktivität", "Activity", "Activité"],
  ["Fernsehen → Komfort", "Watching TV → comfort", "Télévision → confort"],
  ["durch den Hausmodus", "by the house mode", "par le mode de la maison"],
  ["Sensor", "Sensor", "Capteur"],
  ["seit Minuten", "for minutes", "depuis minutes"],
  ["Uhrzeit zwischen", "Time between", "Heure entre"],
  ["von", "from", "de"],
  ["Wochentage", "Weekdays", "Jours de la semaine"],
  ["Außentemperatur unter", "Outdoor temperature below", "Température extérieure sous"],
  ["Außentemperatur über", "Outdoor temperature above", "Température extérieure au-dessus de"],
  ["Entität hat Zustand", "Entity has state", "L'entité a l'état"],
  ["Vorgabe für alle Räume", "Setting for all rooms", "Consigne pour toutes les pièces"],
  ["Vorgabe", "Setting", "Consigne"],
  ["Dauer (min, 0 = bis auf Weiteres)", "Duration (min, 0 = until further notice)", "Durée (min, 0 = jusqu'à nouvel ordre)"],
  ["Profil wechseln", "Switch profile", "Changer de profil"],
  ["Profil", "Profile", "Profil"],
  ["Automatik / Manuell", "Automatic / manual", "Automatique / manuel"],
  ["Betrieb", "Operation", "Fonctionnement"],
  ["Raum schalten", "Switch room", "Commuter la pièce"],
  ["Minuten", "Minutes", "Minutes"],
  ["Temperatur (°C)", "Temperature (°C)", "Température (°C)"],
  ["Heizen / Kühlen", "Heating / cooling", "Chauffer / refroidir"],
  ["Meldung ausgeben", "Show message", "Afficher un message"],
  ["Stufe", "Level", "Niveau"],
  ["Text", "Text", "Texte"],
  ["Vorgabe aufheben", "Clear setting", "Annuler la consigne"],
  ["Automatik", "Automatic", "Automatique"],
  ["Manuell", "Manual", "Manuel"],
  ["Wieder ein", "On again", "Remettre en marche"],
  ["Automatisch", "Automatic", "Automatique"],
  ["Jemand zu Hause", "Someone at home", "Quelqu'un à la maison"],
  ["– alle Räume –", "– all rooms –", "– toutes les pièces –"],
  ["– auswählen –", "– select –", "– choisir –"],
  ["alle Räume", "all rooms", "toutes les pièces"],
  ["Wenn", "If", "Si"],
  ["und", "and", "et"],
  ["Niemand zu Hause → Eco", "Nobody at home → Eco", "Personne à la maison → Éco"],
  ["Wieder zu Hause → normal", "Back home → normal", "De retour → normal"],
  ["Wieder zu Hause", "Back home", "De retour"],
  ["Außen über 18 °C → reduzieren", "Outside above 18 °C → reduce", "Dehors au-dessus de 18 °C → réduire"],
  ["Warm draußen → reduzieren", "Warm outside → reduce", "Chaud dehors → réduire"],
  ["22:00 → Nacht", "22:00 → Night", "22:00 → Nuit"],
  ["Temperatur unterschritten → Komfort", "Temperature too low → Comfort", "Température trop basse → Confort"],
  ["Zu kalt → Komfort", "Too cold → Comfort", "Trop froid → Confort"],
  ["Urlaub beginnt → Urlaubsprofil", "Holiday starts → holiday profile", "Début des vacances → profil vacances"],
  ["Urlaub beginnt", "Holiday starts", "Début des vacances"],
  ["Sensor offline → Warnung", "Sensor offline → warning", "Capteur hors ligne → avertissement"],
  ["Ein Sensor ist offline", "A sensor is offline", "Un capteur est hors ligne"],
  ["Neue Regel", "New rule", "Nouvelle règle"],
  ["Regel bearbeiten", "Edit rule", "Modifier la règle"],
  ["Name", "Name", "Nom"],
  ["Auslöser", "Trigger", "Déclencheur"],
  ["Und nur wenn", "And only if", "Et seulement si"],
  ["(optional)", "(optional)", "(facultatif)"],
  ["+ Bedingung hinzufügen", "+ Add condition", "+ Ajouter une condition"],
  ["Dann", "Then", "Alors"],
  ["+ Aktion hinzufügen", "+ Add action", "+ Ajouter une action"],
  ["Regel speichern", "Save rule", "Enregistrer la règle"],
  ["Zuletzt ausgeführt: {t}", "Last run: {t}", "Dernière exécution : {t}"],
  ["Jetzt ausführen", "Run now", "Exécuter maintenant"],
  ["Bearbeiten", "Edit", "Modifier"],
  ["Regel löschen", "Delete rule", "Supprimer la règle"],
  ["Eigene Regeln ohne Programmierung: Wenn etwas passiert und die Bedingungen stimmen, führt Heating Captain die Aktionen aus. Eine Regel löst einmal aus, wenn ihr Auslöser eintritt.", "Your own rules without programming: when something happens and the conditions are met, Heating Captain runs the actions. A rule fires once when its trigger occurs.", "Vos propres règles sans programmation : quand quelque chose se produit et que les conditions sont remplies, Heating Captain exécute les actions. Une règle se déclenche une fois quand son déclencheur survient."],
  ["Noch keine eigenen Regeln. Starte mit einer Vorlage:", "No rules yet. Start with a template:", "Aucune règle pour l'instant. Commencez avec un modèle :"],
  ["Leere Regel", "Empty rule", "Règle vide"],
  ["Setzt alle Räume vorübergehend auf eine Temperaturvorgabe, zum Beispiel Eco. Boost und die Mindesttemperatur eines Raums haben Vorrang.", "Temporarily sets all rooms to one temperature setting, for example Eco. Boost and a room's minimum temperature take precedence.", "Règle temporairement toutes les pièces sur une consigne, par exemple Éco. Le boost et la température minimale d'une pièce sont prioritaires."],
  ["Dauer", "Duration", "Durée"],
  ["bis auf Weiteres", "until further notice", "jusqu'à nouvel ordre"],
  ["1 Stunde", "1 hour", "1 heure"],
  ["3 Stunden", "3 hours", "3 heures"],
  ["8 Stunden", "8 hours", "8 heures"],
  ["1 Tag", "1 day", "1 jour"],
  ["1 Woche", "1 week", "1 semaine"],
  ["Setzen", "Set", "Appliquer"],
  ["Aufheben", "Clear", "Annuler"],
  ["Eingebaute Regeln", "Built-in rules", "Règles intégrées"],
  ["Mehr mit Home Assistant", "More with Home Assistant", "Plus avec Home Assistant"],
  ["Für alles Weitere nutzt du Home-Assistant-Automationen mit diesen Entitäten:", "For anything else, use Home Assistant automations with these entities:", "Pour tout le reste, utilisez des automatisations Home Assistant avec ces entités :"],
  ["bis {t}", "until {t}", "jusqu'à {t}"],
  ["durch Regel „{n}“", "by rule “{n}”", "par la règle « {n} »"],
  ["Vorgabe aufgehoben", "Setting cleared", "Consigne annulée"],
  ["Vorgabe gesetzt", "Setting applied", "Consigne appliquée"],
  ["Regel ausgeführt", "Rule run", "Règle exécutée"],
  ["Regel gelöscht", "Rule deleted", "Règle supprimée"],
  ["Regel gespeichert", "Rule saved", "Règle enregistrée"],
  ["Bitte der Regel einen Namen geben.", "Please give the rule a name.", "Veuillez nommer la règle."],
  ["Bitte mindestens eine Aktion hinzufügen.", "Please add at least one action.", "Veuillez ajouter au moins une action."],
  ["Bitte eine Entität auswählen.", "Please select an entity.", "Veuillez choisir une entité."],
  ["Ereignisprotokoll", "Event log", "Journal des événements"],
  ["Was Heating Captain zuletzt getan oder bemerkt hat. Warnungen und Fehler bleiben offen, bis du sie bestätigst.", "What Heating Captain recently did or noticed. Warnings and errors stay open until you acknowledge them.", "Ce que Heating Captain a fait ou remarqué récemment. Les avertissements et erreurs restent ouverts jusqu'à ce que vous les confirmiez."],
  ["Alle", "All", "Tous"],
  ["Warnungen", "Warnings", "Avertissements"],
  ["Keine Einträge.", "No entries.", "Aucune entrée."],
  ["Alle bestätigen", "Acknowledge all", "Tout confirmer"],
  ["Protokoll leeren", "Clear log", "Vider le journal"],
  ["Alle bestätigt", "All acknowledged", "Tout confirmé"],
  ["Protokoll geleert", "Log cleared", "Journal vidé"],
  ["Regel", "Rule", "Règle"],
  ["Benutzer", "User", "Utilisateur"],
  ["System", "System", "Système"],
  ["Benutzer & Benachrichtigungen", "Users & notifications", "Utilisateurs & notifications"],
  ["Benutzer und Rollen", "Users and roles", "Utilisateurs et rôles"],
  ["Administratoren dürfen alles einstellen. Benutzer dürfen bedienen (Temperatur, Betrieb, Profil, Boost), aber keine Einstellungen ändern. Nur-Lesen darf nur ansehen. Die Rollen gelten in Heating Captain; Home-Assistant-Rechte bleiben unverändert.", "Administrators may configure everything. Users may operate (temperature, operation, profile, boost) but not change settings. Read-only may only view. The roles apply in Heating Captain; Home Assistant permissions stay unchanged.", "Les administrateurs peuvent tout configurer. Les utilisateurs peuvent piloter (température, fonctionnement, profil, boost) mais pas modifier les réglages. Lecture seule permet uniquement de consulter. Les rôles s'appliquent dans Heating Captain ; les droits Home Assistant restent inchangés."],
  ["Home Assistant", "Home Assistant", "Home Assistant"],
  ["Rolle in Heating Captain", "Role in Heating Captain", "Rôle dans Heating Captain"],
  ["Eigentümer", "Owner", "Propriétaire"],
  ["Administrator", "Administrator", "Administrateur"],
  ["Nur-Lesen", "Read-only", "Lecture seule"],
  ["Rollen speichern", "Save roles", "Enregistrer les rôles"],
  ["Rollen gespeichert", "Roles saved", "Rôles enregistrés"],
  ["Rollen kann nur ein Home-Assistant-Administrator vergeben.", "Only a Home Assistant administrator can assign roles.", "Seul un administrateur Home Assistant peut attribuer des rôles."],
  ["Benachrichtigungen", "Notifications", "Notifications"],
  ["Heating Captain kann Meldungen per Push (Companion-App) oder E-Mail weitergeben. Dafür nutzt es einen Benachrichtigungsdienst von Home Assistant.", "Heating Captain can forward messages by push (Companion app) or e-mail, using a Home Assistant notify service.", "Heating Captain peut transmettre les messages par push (application Companion) ou e-mail via un service de notification de Home Assistant."],
  ["Dienst", "Service", "Service"],
  ["– keine Benachrichtigung –", "– no notification –", "– aucune notification –"],
  ["Senden bei", "Send for", "Envoyer pour"],
  ["Hinweisen", "Notices", "Infos"],
  ["Zusätzlich als Benachrichtigung in Home Assistant", "Also as a Home Assistant notification", "Aussi comme notification Home Assistant"],
  ["Nur-Lesen: Du kannst alles ansehen, aber nichts ändern.", "Read-only: you can view everything but change nothing.", "Lecture seule : vous pouvez tout consulter mais rien modifier."],
  ["Einstellungen kann nur ein Administrator von Heating Captain ändern.", "Only a Heating Captain administrator can change settings.", "Seul un administrateur de Heating Captain peut modifier les réglages."],
];
for (const [de, en, fr] of HC_I18N_13) { HC_I18N.en[de] = en; HC_I18N.fr[de] = fr; }
/* 1.9 – Schutz & Sicherung */
const HC_I18N_19 = [
  ["Schutz & Sicherung", "Protection & backup", "Protection et sauvegarde"],
  ["Schimmel", "Mould", "Moisissure"],
  ["Unbedenklich", "Fine", "Sans risque"],
  ["Im Auge behalten", "Keep an eye on it", "À surveiller"],
  ["Schimmelgefahr", "Risk of mould", "Risque de moisissure"],
  ["Schimmelgefahr in {n}", "Risk of mould in {n}", "Risque de moisissure : {n}"],
  ["Erhöhte Feuchte in {n}", "Raised humidity in {n}", "Humidité élevée : {n}"],
  ["Misst noch", "Still measuring", "Mesure en cours"],
  ["Lüfte 5 bis 10 Minuten mit weit offenem Fenster, am besten mehrmals am Tag.", "Air for 5 to 10 minutes with windows wide open, ideally several times a day.", "Aérez 5 à 10 minutes fenêtres grandes ouvertes, de préférence plusieurs fois par jour."],
  ["Draußen ist die Luft gerade fast genauso feucht. Lüften hilft im Moment wenig, warte auf kühlere oder trockenere Luft.", "The air outside is almost as humid right now. Airing helps little at the moment, wait for cooler or drier air.", "L'air extérieur est presque aussi humide. Aérer aide peu pour le moment, attendez un air plus frais ou plus sec."],
  ["Ein Fenster ist offen. Schließe es nach 5 bis 10 Minuten wieder, damit die Wände nicht auskühlen.", "A window is open. Close it after 5 to 10 minutes so the walls do not cool down.", "Une fenêtre est ouverte. Refermez-la après 5 à 10 minutes pour que les murs ne refroidissent pas."],
  ["Der Raum ist recht kühl. Auf 18 °C oder etwas mehr geheizt, trocknen die Wände leichter.", "The room is rather cool. Heated to 18 °C or a little more, the walls dry more easily.", "La pièce est plutôt fraîche. Chauffés à 18 °C ou un peu plus, les murs sèchent mieux."],
  ["Wird von Heating Captain nicht gesteuert", "Not controlled by Heating Captain", "Non piloté par Heating Captain"],
  ["Steht auf Manuell, Pause beim Ventilschutz", "Set to Manual, valve protection paused", "En mode manuel, protection de la vanne en pause"],
  ["Gerade nicht erreichbar", "Not reachable right now", "Injoignable pour le moment"],
  ["Klimagerät, hat kein Heizungsventil", "Air conditioner, has no heating valve", "Climatiseur, sans vanne de chauffage"],
  ["Kühlt gerade, Pause beim Ventilschutz", "Cooling right now, valve protection paused", "En refroidissement, protection de la vanne en pause"],
  ["Meldet keine Temperatur, Ventilschutz nicht möglich", "Reports no temperature, valve protection not possible", "N'indique pas de température, protection de la vanne impossible"],
  ["Es wird gerade schon ein Ventil bewegt.", "A valve is already being moved.", "Une vanne est déjà en mouvement."],
  ["Das ist keine Sicherung von Heating Captain. Wähle die Datei, die du hier gespeichert hast.", "This is not a Heating Captain backup. Choose the file you saved here.", "Ce n'est pas une sauvegarde de Heating Captain. Choisissez le fichier enregistré ici."],
  ["Die Sicherung stammt aus einer neueren Version. Aktualisiere zuerst Heating Captain.", "The backup comes from a newer version. Update Heating Captain first.", "La sauvegarde provient d'une version plus récente. Mettez d'abord Heating Captain à jour."],
  ["Es gibt keinen vorherigen Stand mehr.", "There is no previous state any more.", "Il n'y a plus d'état précédent."],
  ["Wird nicht geprüft", "Not checked", "Non vérifiée"],
  ["Kein Messwert für die Luftfeuchte. Wähle einen Sensor aus.", "No humidity reading. Choose a sensor.", "Aucune mesure d'humidité. Choisissez un capteur."],
  ["ohne Außentemperatur geschätzt", "estimated without outdoor temperature", "estimé sans température extérieure"],
  ["an der Außenwand etwa {v} %", "about {v} % at the outer wall", "environ {v} % au mur extérieur"],
  ["Automatisch erkennen", "Detect automatically", "Détecter automatiquement"],
  ["Schimmelwarnung", "Mould warning", "Alerte moisissure"],
  ["Schimmel wächst dort, wo warme, feuchte Luft auf eine kalte Wand trifft. Heating Captain schätzt aus Raumtemperatur, Luftfeuchte und Außentemperatur, wie feucht es an der kältesten Stelle der Außenwand ist, und warnt dich rechtzeitig mit einem Tipp zum Lüften.", "Mould grows where warm, humid air meets a cold wall. From room temperature, humidity and outdoor temperature, Heating Captain estimates how damp the coldest spot of the outer wall is and warns you in time with an airing tip.", "La moisissure apparaît là où un air chaud et humide rencontre un mur froid. À partir de la température, de l'humidité et de la température extérieure, Heating Captain estime l'humidité au point le plus froid du mur et vous prévient à temps avec un conseil d'aération."],
  ["Vor Schimmel warnen", "Warn about mould", "Alerter en cas de risque de moisissure"],
  ["Prüft nur und verstellt nichts. Eine Warnung kommt erst, wenn es über Stunden zu feucht ist. Kurzes Duschen löst nichts aus.", "Only checks and changes nothing. A warning only appears when it is too humid for hours. A short shower has no effect.", "Vérifie seulement, ne modifie rien. L'alerte n'apparaît que si l'humidité reste trop élevée pendant des heures. Une douche rapide ne déclenche rien."],
  ["Wie gut ist dein Haus gedämmt?", "How well is your home insulated?", "Votre logement est-il bien isolé ?"],
  ["Älteres Haus, kaum gedämmt", "Older house, hardly insulated", "Maison ancienne, peu isolée"],
  ["Normal oder ich weiß es nicht", "Average or I don't know", "Moyenne ou je ne sais pas"],
  ["Neubau oder gut gedämmt", "New or well insulated", "Neuve ou bien isolée"],
  ["Hake die Räume an, die geprüft werden sollen. Ohne Haken werden alle Räume geprüft. Viele Thermostate messen die Luftfeuchte selbst, dann brauchst du keinen eigenen Sensor.", "Tick the rooms to check. Without a tick all rooms are checked. Many thermostats measure humidity themselves, so you need no extra sensor.", "Cochez les pièces à vérifier. Sans coche, toutes les pièces sont vérifiées. Beaucoup de thermostats mesurent eux-mêmes l'humidité, aucun capteur supplémentaire n'est alors nécessaire."],
  ["Noch kein aktives Thermostat mit Raum.", "No active thermostat with a room yet.", "Aucun thermostat actif associé à une pièce."],
  ["Das ist eine Schätzung und ersetzt keine Messung an der Wand. Siehst du bereits Schimmel, hole dir fachlichen Rat.", "This is an estimate and does not replace a measurement at the wall. If you already see mould, get expert advice.", "C'est une estimation qui ne remplace pas une mesure au mur. Si vous voyez déjà de la moisissure, demandez conseil à un spécialiste."],
  ["Ventilschutz im Sommer", "Valve protection in summer", "Protection des vannes en été"],
  ["Wird monatelang nicht geheizt, kann ein Heizungsventil festsitzen. Dann bleibt der Heizkörper im Herbst kalt. Der Ventilschutz öffnet die gewählten Ventile einmal pro Woche für ein paar Minuten und stellt danach alles zurück.", "If the heating is off for months, a valve can get stuck and the radiator stays cold in autumn. Valve protection opens the chosen valves for a few minutes once a week and then puts everything back.", "Après des mois sans chauffage, une vanne peut se bloquer et le radiateur reste froid à l'automne. La protection ouvre les vannes choisies quelques minutes par semaine, puis remet tout en place."],
  ["Ventile einmal pro Woche bewegen", "Move valves once a week", "Actionner les vannes une fois par semaine"],
  ["Nur für die Thermostate, die du unten anhakst. Räume auf Manuell werden ausgelassen.", "Only for the thermostats ticked below. Rooms set to Manual are skipped.", "Uniquement pour les thermostats cochés ci-dessous. Les pièces en mode manuel sont ignorées."],
  ["Wochentag", "Weekday", "Jour de la semaine"],
  ["Dauer (Minuten)", "Duration (minutes)", "Durée (minutes)"],
  ["Jetzt testen", "Test now", "Tester"],
  ["Wird gerade bewegt, bis {t}", "Being moved, until {t}", "En mouvement, jusqu'à {t}"],
  ["Zuletzt bewegt: {t}", "Last moved: {t}", "Dernier mouvement : {t}"],
  ["Laut Hersteller bewegen Heizkörperthermostate dieser Marke ihr Ventil selbst einmal pro Woche. Dann brauchst du den Ventilschutz hier nicht.", "According to the maker, radiator thermostats of this brand move their valve themselves once a week. Then you do not need valve protection here.", "Selon le fabricant, les têtes thermostatiques de cette marque actionnent elles-mêmes leur vanne chaque semaine. La protection est alors inutile ici."],
  ["Fußbodenheizung: Die Stellantriebe öffnen langsam, 10 bis 15 Minuten sind hier sinnvoll.", "Underfloor heating: the actuators open slowly, 10 to 15 minutes make sense here.", "Plancher chauffant : les moteurs s'ouvrent lentement, prévoyez 10 à 15 minutes."],
  ["Noch kein aktives Thermostat.", "No active thermostat yet.", "Aucun thermostat actif."],
  ["Läuft die Heizung noch, wird der Heizkörper dabei kurz warm. Wähle deshalb Monate, in denen du nicht heizt. Die Ventile kommen nacheinander dran.", "If the heating still runs, the radiator gets warm briefly. So choose months when you do not heat. The valves take turns.", "Si le chauffage fonctionne encore, le radiateur chauffe brièvement. Choisissez donc des mois sans chauffage. Les vannes sont actionnées l'une après l'autre."],
  ["Ventilschutz läuft gerade", "Valve protection is running", "Protection de la vanne en cours"],
  ["Das Ventil öffnet jetzt für ein paar Minuten.", "The valve now opens for a few minutes.", "La vanne s'ouvre pendant quelques minutes."],
  ["Einstellungen sichern", "Back up settings", "Sauvegarder les réglages"],
  ["Speichert Zeitpläne, Profile, Räume, Bereiche, Automatisierungen und alle Einstellungen in einer Datei. Damit stellst du Heating Captain nach einem Fehler oder auf einem neuen Home Assistant wieder her. Am einfachsten geht das am Computer.", "Saves schedules, profiles, rooms, zones, automations and all settings to a file. Use it to restore Heating Captain after a mistake or on a new Home Assistant. It is easiest on a computer.", "Enregistre programmes, profils, pièces, zones, automatisations et tous les réglages dans un fichier. Il permet de restaurer Heating Captain après une erreur ou sur un nouveau Home Assistant. Le plus simple est de le faire sur un ordinateur."],
  ["Sicherung speichern", "Save backup", "Enregistrer la sauvegarde"],
  ["Sicherung auswählen", "Choose backup", "Choisir une sauvegarde"],
  ["Letztes Einlesen rückgängig machen", "Undo last restore", "Annuler la dernière restauration"],
  ["Das steht in der Sicherung", "Contents of the backup", "Contenu de la sauvegarde"],
  ["Gespeichert am", "Saved on", "Enregistrée le"],
  ["Diese Thermostate gibt es hier nicht, sie werden ausgelassen:", "These thermostats do not exist here and are skipped:", "Ces thermostats n'existent pas ici et sont ignorés :"],
  ["Diese Räume gibt es hier nicht, sie werden ausgelassen:", "These rooms do not exist here and are skipped:", "Ces pièces n'existent pas ici et sont ignorées :"],
  ["Deine jetzigen Einstellungen werden ersetzt. Temperaturen an den Thermostaten können sich sofort ändern, und die Freigaben für Captain Connect gelten wieder wie in der Datei. Der jetzige Stand wird aufgehoben, du kannst das Einlesen einmal rückgängig machen.", "Your current settings are replaced. Thermostat temperatures may change right away, and Captain Connect sharing is set as in the file. The current state is kept, you can undo this once.", "Vos réglages actuels sont remplacés. Les températures peuvent changer immédiatement et les partages Captain Connect redeviennent ceux du fichier. L'état actuel est conservé, vous pouvez annuler une fois."],
  ["Jetzt einlesen", "Restore now", "Restaurer"],
  ["Nicht enthalten sind Bilder, Benutzerrollen, das Protokoll und gelernte Werte. In der Datei stehen Namen deiner Räume und Geräte, gib sie nicht an Fremde weiter.", "Pictures, user roles, the log and learned values are not included. The file contains the names of your rooms and devices, do not share it with strangers.", "Les images, rôles, journal et valeurs apprises ne sont pas inclus. Le fichier contient les noms de vos pièces et appareils, ne le partagez pas avec des inconnus."],
  ["Die Sicherung ist beschädigt oder wurde verändert. Es wurde nichts übernommen.", "The backup is damaged or was changed. Nothing was applied.", "La sauvegarde est endommagée ou modifiée. Rien n'a été appliqué."],
  ["Sicherung eingelesen. Heating Captain startet kurz neu.", "Backup restored. Heating Captain restarts briefly.", "Sauvegarde restaurée. Heating Captain redémarre brièvement."],
  ["Vorherige Einstellungen wiederhergestellt", "Previous settings restored", "Réglages précédents restaurés"],
  ["Einstellungen aus einer Sicherung übernommen", "Settings restored from a backup", "Réglages repris d'une sauvegarde"],
  ["Januar", "January", "Janvier"],
  ["Februar", "February", "Février"],
  ["März", "March", "Mars"],
  ["April", "April", "Avril"],
  ["Mai", "May", "Mai"],
  ["Juni", "June", "Juin"],
  ["Juli", "July", "Juillet"],
  ["August", "August", "Août"],
  ["September", "September", "Septembre"],
  ["Oktober", "October", "Octobre"],
  ["November", "November", "Novembre"],
  ["Dezember", "December", "Décembre"],
  ["Von", "From", "De"],
  ["Bis", "To", "À"],
];
for (const [de, en, fr] of HC_I18N_19) { HC_I18N.en[de] = en; HC_I18N.fr[de] = fr; }
/* 1.1 – Anthrazit-Design */
const HC_I18N_11 = [
  ["Intelligente Heizungssteuerung für dein Zuhause", "Smart heating control for your home", "Pilotage intelligent du chauffage pour votre maison"],
  ["Temperaturen, Sollwerte und Regelung", "Temperatures, set points and control", "Températures, consignes et régulation"],
  ["Wärmeerzeuger und technische Daten", "Heat generator and technical data", "Générateur de chaleur et données techniques"],
  ["Fußbodenheizung, Heizkörper, Pumpen und Ventile", "Underfloor heating, radiators, pumps and valves", "Plancher chauffant, radiateurs, pompes et vannes"],
  ["Wochenpläne und Betriebszeiten", "Weekly plans and operating times", "Programmes hebdomadaires et horaires"],
  ["Verbrauch, Kosten und Effizienz", "Consumption, costs and efficiency", "Consommation, coûts et efficacité"],
  ["Intelligente Regeln und Szenarien", "Smart rules and scenarios", "Règles et scénarios intelligents"],
  ["Warnungen, Fehler und Ereignisse", "Warnings, errors and events", "Avertissements, erreurs et événements"],
  ["Geräte, Schnittstellen und Systemkonfiguration", "Devices, interfaces and system configuration", "Appareils, interfaces et configuration du système"],
  ["Räume & Bereiche", "Rooms & zones", "Pièces & espaces"],
  ["Temperaturverlauf", "Temperature history", "Historique des températures"],
  ["Schnellzugriff", "Quick access", "Accès rapide"],
  ["Systemstatus", "System status", "État du système"],
  ["System OK", "System OK", "Système OK"],
  ["Letzte Aktualisierung", "Last update", "Dernière mise à jour"],
  ["Aktualisieren", "Refresh", "Actualiser"],
  ["{t} Uhr", "{t}", "{t}"],
  ["Alle {m} Thermostate erreichbar", "All {m} thermostats reachable", "Les {m} thermostats sont joignables"],
  ["{n} von {m} Thermostaten nicht erreichbar", "{n} of {m} thermostats unreachable", "{n} thermostat(s) sur {m} injoignable(s)"],
  ["{n} nicht erreichbar", "{n} unreachable", "{n} injoignable(s)"],
  ["{n} Meldungen", "{n} messages", "{n} messages"],
  ["Keine Störungen", "No faults", "Aucune panne"],
  ["Energie heute", "Energy today", "Énergie aujourd'hui"],
  ["ggü. gestern", "vs. yesterday", "par rapport à hier"],
  ["im Monat", "this month", "ce mois-ci"],
  ["Ø Innentemperatur", "Ø indoor temperature", "Ø température intérieure"],
  ["Energiesparend", "Saving energy", "Économie d'énergie"],
  ["Mehrverbrauch", "Higher consumption", "Surconsommation"],
  ["Heute {n} % weniger Verbrauch als gestern.", "Today {n} % less consumption than yesterday.", "Aujourd'hui {n} % de consommation en moins qu'hier."],
  ["Heute {n} % mehr Verbrauch als gestern.", "Today {n} % more consumption than yesterday.", "Aujourd'hui {n} % de consommation en plus qu'hier."],
  ["Eco-Modus", "Eco mode", "Mode éco"],
  ["Eco aktiv", "Eco active", "Éco actif"],
  ["Eco-Modus für alle Räume aktiv", "Eco mode active for all rooms", "Mode éco actif pour toutes les pièces"],
  ["Wetter-Entität wählen", "Choose a weather entity", "Choisir une entité météo"],
  ["Keine Heizkreise.", "No heating circuits.", "Aucun circuit."],
  ["7 Tage", "7 days", "7 jours"],
  ["6 h", "6 h", "6 h"],
  ["Für diesen Zeitraum gibt es keine aufgezeichneten Werte.", "There are no recorded values for this period.", "Aucune valeur enregistrée pour cette période."],
  ["Design", "Design", "Apparence"],
  ["Gilt für die Heating-Captain-Seite und die Dashboard-Karte.", "Applies to the Heating Captain page and the dashboard card.", "S'applique à la page Heating Captain et à la carte du tableau de bord."],
  ["Darstellung", "Appearance", "Affichage"],
  ["Anthrazit (dunkel)", "Anthracite (dark)", "Anthracite (sombre)"],
  ["Wie Home Assistant (Theme übernehmen)", "Like Home Assistant (use its theme)", "Comme Home Assistant (reprendre son thème)"],
  ["Fenster offen", "Windows open", "Fenêtres ouvertes"],
  ["Alle geschlossen", "All closed", "Toutes fermées"],
  ["Aktives Profil", "Active profile", "Profil actif"],
  ["Bilder", "Pictures", "Images"],
  ["Eigene Fotos für den Kopfbereich des Dashboards und für die Räume. Solange kein eigenes Bild hochgeladen ist, zeigt Heating Captain passende Standardbilder. Bilder werden verkleinert und nur in deinem Home Assistant gespeichert.", "Own photos for the dashboard header and for the rooms. Until you upload your own, Heating Captain shows matching default pictures. Pictures are scaled down and stored only in your Home Assistant.", "Vos propres photos pour l'en-tête du tableau de bord et pour les pièces. Tant qu'aucune image n'est chargée, Heating Captain affiche des images par défaut adaptées. Les images sont réduites et enregistrées uniquement dans votre Home Assistant."],
  ["Kopfbereich", "Header", "En-tête"],
  ["Breites Bild, z. B. ein Foto deines Hauses (Querformat).", "Wide picture, e.g. a photo of your house (landscape).", "Image large, p. ex. une photo de votre maison (paysage)."],
  ["Bilder in den Raumkacheln anzeigen", "Show pictures in the room tiles", "Afficher les images dans les tuiles des pièces"],
  ["Gilt für das Dashboard und die Dashboard-Karte.", "Applies to the dashboard and the dashboard card.", "S'applique au tableau de bord et à la carte."],
  ["Eigenes Bild", "Own picture", "Image perso"],
  ["Ändern", "Change", "Modifier"],
  ["Standardbild", "Default picture", "Image par défaut"],
  ["Bild gespeichert", "Picture saved", "Image enregistrée"],
  ["Standardbild wiederhergestellt", "Default picture restored", "Image par défaut rétablie"],
  ["Das Bild konnte nicht gelesen werden.", "The picture could not be read.", "Impossible de lire l'image."],
  ["Anpassen", "Customise", "Personnaliser"],
  ["Statistik anpassen", "Customise statistics", "Personnaliser les statistiques"],
  ["Wähle aus, welche Kennzahlen und Diagramme angezeigt werden, und stelle eigene Diagramme aus beliebigen Werten zusammen.", "Choose which key figures and charts are shown, and build your own charts from any values.", "Choisissez les indicateurs et graphiques affichés et composez vos propres graphiques à partir de n'importe quelles valeurs."],
  ["Kennzahlen", "Key figures", "Indicateurs"],
  ["Diagramme", "Charts", "Graphiques"],
  ["Verbrauch", "Consumption", "Consommation"],
  ["COP / Wirkungsgrad", "COP / efficiency", "COP / rendement"],
  ["Vergleich mit Vorzeitraum", "Comparison with previous period", "Comparaison avec la période précédente"],
  ["Verbrauch gegenüber Wärme", "Consumption vs. heat", "Consommation vs chaleur"],
  ["Räume im Diagramm „Innentemperatur gegenüber Außentemperatur“", "Rooms in the chart “Indoor vs. outdoor temperature”", "Pièces dans le graphique « Température intérieure vs extérieure »"],
  ["Eigene Diagramme", "Own charts", "Graphiques personnalisés"],
  ["Eigenes Diagramm", "Own chart", "Graphique personnalisé"],
  ["Noch keine eigenen Diagramme.", "No own charts yet.", "Pas encore de graphique personnalisé."],
  ["Diagramm hinzufügen", "Add chart", "Ajouter un graphique"],
  ["Diagramm löschen", "Delete chart", "Supprimer le graphique"],
  ["Titel", "Title", "Titre"],
  ["Zeitraum", "Period", "Période"],
  ["z. B. Wohnzimmer und Vorlauf", "e.g. living room and supply", "p. ex. séjour et départ"],
  ["+ Wert hinzufügen …", "+ Add value …", "+ Ajouter une valeur …"],
  ["Temperatur, Leistung, Energie", "Temperature, power, energy", "Température, puissance, énergie"],
  ["Noch keine Werte ausgewählt.", "No values selected yet.", "Aucune valeur sélectionnée."],
  ["Statistik gespeichert", "Statistics saved", "Statistiques enregistrées"],
  ["Nach oben", "Move up", "Monter"],
  ["Nach unten", "Move down", "Descendre"],
  ["Entfernen", "Remove", "Retirer"],
  ["48 h", "48 h", "48 h"],
  ["Farben", "Colours", "Couleurs"],
  ["Eigene Farben gelten für alle Benutzer und überschreiben die gewählte Darstellung. Leere Felder nutzen die Standardfarbe.", "Own colours apply to every user and override the chosen look. Empty fields use the default colour.", "Les couleurs personnalisées s'appliquent à tous les utilisateurs et remplacent l'apparence choisie. Les champs vides utilisent la couleur par défaut."],
  ["Hintergrund", "Background", "Arrière-plan"],
  ["Karten", "Cards", "Cartes"],
  ["Schrift", "Text", "Texte"],
  ["Akzent (Schaltflächen)", "Accent (buttons)", "Accent (boutons)"],
  ["Standard", "Default", "Par défaut"],
  ["Vorlagen", "Presets", "Modèles"],
  ["Alle Farben zurücksetzen", "Reset all colours", "Réinitialiser toutes les couleurs"],
  ["Graphit", "Graphite", "Graphite"],
  ["Schiefer", "Slate", "Ardoise"],
  ["Hell", "Light", "Clair"],
  ["Waldgrün", "Forest", "Forêt"],
  ["Nachtblau", "Night blue", "Bleu nuit"],
  ["Startseite gestalten", "Design the start page", "Personnaliser la page d'accueil"],
  ["Stelle die Heating-Captain-Startseite wie in einem Editor zusammen: Überschrift und Untertitel frei eintragen, Bild im Kopfbereich wählen (Haus, Wohnung, eigenes Foto oder keins), Widgets per Drag and Drop anordnen, vergrößern, verkleinern, minimieren oder entfernen. Beim Temperaturverlauf und den Kennzahlen wählst du selbst, welche Werte erscheinen. Notizen und Listen mit beliebigen Werten aus Home Assistant kannst du ergänzen.", "Build the Heating Captain start page like in an editor: enter your own heading and subtitle, choose the header picture (house, flat, own photo or none), arrange widgets by drag and drop, make them wider or narrower, minimise or remove them. For the temperature history and the key figures you choose which values appear. Add notes and lists with any values from Home Assistant.", "Composez la page d'accueil de Heating Captain comme dans un éditeur : titre et sous-titre libres, image d'en-tête au choix (maison, appartement, photo personnelle ou aucune), widgets à déplacer par glisser-déposer, à élargir, réduire, minimiser ou retirer. Pour l'historique des températures et les indicateurs, vous choisissez les valeurs affichées. Ajoutez des notes et des listes avec n'importe quelles valeurs de Home Assistant."],
  ["Editor öffnen", "Open editor", "Ouvrir l'éditeur"],
  ["{n} Widgets auf der Startseite", "{n} widgets on the start page", "{n} widgets sur la page d'accueil"],
  ["Dashboard-Karte gestalten", "Design the dashboard card", "Personnaliser la carte du tableau de bord"],
  ["Startseite bearbeiten", "Edit start page", "Modifier la page d'accueil"],
  ["Widgets mit der Maus anfassen und verschieben, auf dem Touchscreen am Griff", "Grab widgets with the mouse and move them, on a touchscreen use the handle", "Saisissez les widgets avec la souris et déplacez-les, sur écran tactile avec la poignée"],
  ["ziehen. Mit S / M / L die Breite ändern, minimieren oder entfernen. Gilt für alle Benutzer.", ". Change the width with S / M / L, minimise or remove them. Applies to every user.", ". Changez la largeur avec S / M / L, minimisez-les ou retirez-les. S'applique à tous les utilisateurs."],
  ["Bearbeiten", "Edit", "Modifier"],
  ["Überschrift", "Heading", "Titre"],
  ["Untertitel", "Subtitle", "Sous-titre"],
  ["Intelligente Heizungssteuerung für dein Zuhause", "Smart heating control for your home", "Pilotage intelligent du chauffage pour votre maison"],
  ["Bild im Kopfbereich", "Header picture", "Image d'en-tête"],
  ["Haus", "House", "Maison"],
  ["Wohnung", "Flat", "Appartement"],
  ["Kein Bild", "No picture", "Aucune image"],
  ["Widget hinzufügen", "Add widget", "Ajouter un widget"],
  ["Alle Widgets sind bereits auf der Seite.", "All widgets are already on the page.", "Tous les widgets sont déjà sur la page."],
  ["Widgets hierher ziehen", "Drag widgets here", "Glissez des widgets ici"],
  ["Ziehen zum Verschieben", "Drag to move", "Glisser pour déplacer"],
  ["Breite", "Width", "Largeur"],
  ["Doppelte Höhe", "Double height", "Double hauteur"],
  ["Minimieren", "Minimise", "Minimiser"],
  ["Inhalt bearbeiten", "Edit content", "Modifier le contenu"],
  ["Zurzeit nichts anzuzeigen", "Nothing to show right now", "Rien à afficher pour le moment"],
  ["Startseite gespeichert", "Start page saved", "Page d'accueil enregistrée"],
  ["Hinweise und Anwesenheit", "Notices and presence", "Avis et présence"],
  ["Energie", "Energy", "Énergie"],
  ["Wetter", "Weather", "Météo"],
  ["Energiesparen", "Energy saving", "Économies d'énergie"],
  ["Heating-Captain-Logo", "Heating Captain logo", "Logo Heating Captain"],
  ["Notiz", "Note", "Note"],
  ["Werte aus Home Assistant", "Values from Home Assistant", "Valeurs de Home Assistant"],
  ["Werte", "Values", "Valeurs"],
  ["Noch kein Text.", "No text yet.", "Pas encore de texte."],
  ["Text", "Text", "Texte"],
  ["z. B. Heizung wird am Montag gewartet.", "e.g. heating service on Monday.", "p. ex. entretien du chauffage lundi."],
  ["Standard-Zeitraum", "Default period", "Période par défaut"],
  ["Alle Räume", "All rooms", "Toutes les pièces"],
  ["Ist-Temperatur jedes Raums (bis 8)", "Current temperature of each room (up to 8)", "Température actuelle de chaque pièce (jusqu'à 8)"],
  ["Eigene Auswahl", "Own selection", "Sélection personnalisée"],
  ["Räume, Außentemperatur, Vorlauf oder beliebige Sensoren", "Rooms, outdoor temperature, supply or any sensors", "Pièces, température extérieure, départ ou n'importe quels capteurs"],
  ["Keine Werte ausgewählt.", "No values selected.", "Aucune valeur sélectionnée."],
  ["Wähle die Kacheln und ihre Reihenfolge. Ohne Auswahl zeigt Heating Captain die vier passendsten.", "Choose the tiles and their order. Without a selection Heating Captain shows the four most suitable.", "Choisissez les tuiles et leur ordre. Sans sélection, Heating Captain affiche les quatre plus pertinentes."],
  ["Wärmepumpe / Leistung", "Heat pump / power", "Pompe à chaleur / puissance"],
  ["nicht verfügbar", "unavailable", "indisponible"],
  ["geschlossen", "closed", "fermé"],
  ["offen", "open", "ouvert"],
  ["abwesend", "away", "absent"],
  ["unbekannt", "unknown", "inconnu"],
  ["Fenster & Türen offen", "Windows & doors open", "Fenêtres et portes ouvertes"],
  ["Fenster & Türen", "Windows & doors", "Fenêtres et portes"],
  ["Noch keine Fenster- oder Türkontakte.", "No window or door contacts yet.", "Pas encore de contacts de fenêtre ou de porte."],
  ["Einstellungen → Fenster & Türen", "Settings → Windows & doors", "Paramètres → Fenêtres et portes"],
  ["Tür offen", "door open", "porte ouverte"],
  ["zu", "closed", "fermé"],
  ["Geschlossen", "Closed", "Fermés"],
  ["{n} von {m} offen", "{n} of {m} open", "{n} sur {m} ouvert(s)"],
  ["Alle {m} geschlossen", "All {m} closed", "Les {m} sont fermés"],
  ["offen:", "open:", "ouvert :"],
  ["an", "on", "marche"],
  ["aus", "off", "arrêt"],
];
for (const [de, en, fr] of HC_I18N_11) { HC_I18N.en[de] = en; HC_I18N.fr[de] = fr; }

HC_I18N_PATTERNS.en.push([/^([+\-–]?[\d.,]+ ?(?:°C|K|W|kW|kWh|%|min|h|bar|l\/min))$/, "$1"], [/^(l\/min|bar|K|W|kWh|°C|OK)$/, "$1"], [/^– wie global \(([\d.,]+ °C)\) –$/, "– as global ($1) –"], [/^(\d+) Thermostate? ·$/, "$1 thermostat(s) ·"], [/^max\. (.+) °C$/, "max. $1 °C"], [/^Ventil (\d+) %$/, "Valve $1 %"], [/^Boost ([\d.,]+°)$/, "Boost $1"]);
HC_I18N_PATTERNS.fr.push([/^([+\-–]?[\d.,]+ ?(?:°C|K|W|kW|kWh|%|min|h|bar|l\/min))$/, "$1"], [/^(l\/min|bar|K|W|kWh|°C|OK)$/, "$1"], [/^– wie global \(([\d.,]+ °C)\) –$/, "– comme global ($1) –"], [/^(\d+) Thermostate? ·$/, "$1 thermostat(s) ·"], [/^max\. (.+) °C$/, "max. $1 °C"], [/^Ventil (\d+) %$/, "Vanne $1 %"], [/^Boost ([\d.,]+°)$/, "Boost $1"]);
// 1.8 – event log texts written by the backend
HC_I18N_PATTERNS.en.push([/^Regel „(.+)“ ausgeführt$/, "Rule “$1” run"], [/^Regel „(.+)“: Aktion fehlgeschlagen \((.+)\)$/, "Rule “$1”: action failed ($2)"], [/^(.+) ist nicht erreichbar$/, "$1 is unreachable"], [/^(.+) ist wieder erreichbar$/, "$1 is reachable again"], [/^Vorgabe „(.+)“ für alle Räume aktiv$/, "Setting “$1” active for all rooms"], [/^Vorgabe aufgehoben$/, "Setting cleared"]);
HC_I18N_PATTERNS.fr.push([/^Regel „(.+)“ ausgeführt$/, "Règle « $1 » exécutée"], [/^Regel „(.+)“: Aktion fehlgeschlagen \((.+)\)$/, "Règle « $1 » : action échouée ($2)"], [/^(.+) ist nicht erreichbar$/, "$1 est injoignable"], [/^(.+) ist wieder erreichbar$/, "$1 est de nouveau joignable"], [/^Vorgabe „(.+)“ für alle Räume aktiv$/, "Consigne « $1 » active pour toutes les pièces"], [/^Vorgabe aufgehoben$/, "Consigne annulée"]);

/** Heating Captain logo (ship's wheel with a flame) as inline SVG. */
let hcLogoSeq = 0;
function hcLogo(size = 32) {
  const id = `hcg${++hcLogoSeq}`;
  const spokes = [], knobs = [];
  for (let k = 0; k < 8; k++) {
    const a = ((k * 45 + 22.5) * Math.PI) / 180;
    const p = (r) => [(128 + r * Math.cos(a)).toFixed(1), (128 + r * Math.sin(a)).toFixed(1)];
    const [x1, y1] = p(52), [x2, y2] = p(108), [kx, ky] = p(112);
    spokes.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
    knobs.push(`<circle cx="${kx}" cy="${ky}" r="12"/>`);
  }
  return `<svg class="hc-logo" viewBox="0 0 256 256" width="${size}" height="${size}" role="img" aria-label="Heating Captain"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb03a"/><stop offset=".55" stop-color="#ff6a2b"/><stop offset="1" stop-color="#e0342a"/></linearGradient></defs><g fill="url(#${id})" stroke="url(#${id})"><g stroke-width="13" stroke-linecap="round">${spokes.join("")}</g><g stroke="none">${knobs.join("")}</g><circle cx="128" cy="128" r="84" fill="none" stroke-width="15"/><circle cx="128" cy="128" r="54" stroke="none"/></g><path fill="#fff" d="M128 94c9 14 25 24 25 46c0 17-11 28-25 28s-25-11-25-27c0-12 6-20 13-27c1 10 5 15 11 17c-3-11-4-24 1-37z"/></svg>`;
}

/** Temperature → colour (blue = cold … red = warm). */
const HC_STOPS = [[12, [59, 130, 246]], [16, [6, 182, 212]], [18, [16, 185, 129]], [19.5, [234, 179, 8]], [21, [249, 115, 22]], [23, [239, 68, 68]]];
function hcColor(temp) {
  if (temp === null || temp === undefined || Number.isNaN(Number(temp))) return "var(--disabled-text-color, #999)";
  const t = Number(temp);
  if (t <= HC_STOPS[0][0]) return `rgb(${HC_STOPS[0][1]})`;
  for (let i = 1; i < HC_STOPS.length; i++) {
    const [t1, c1] = HC_STOPS[i];
    if (t <= t1) {
      const [t0, c0] = HC_STOPS[i - 1];
      const f = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(",")})`;
    }
  }
  return `rgb(${HC_STOPS[HC_STOPS.length - 1][1]})`;
}

/** Points in effect over one day, including the carry-over from the previous day. */
function hcDaySegments(week, day) {
  const idx = HC_DAYS.indexOf(day);
  let carry = null;
  for (let back = 1; back <= 7 && carry === null; back++) {
    const pts = week[HC_DAYS[(idx - back + 7) % 7]] || [];
    if (pts.length) carry = pts[pts.length - 1].temp;
  }
  const pts = (week[day] || []).map((p) => ({ m: hcMin(p.time), temp: p.temp }));
  const segs = [];
  let start = 0;
  let temp = carry;
  for (const p of pts) {
    if (p.m > start) segs.push({ from: start, to: p.m, temp });
    start = p.m;
    temp = p.temp;
  }
  segs.push({ from: start, to: 1440, temp });
  return segs.filter((s) => s.to > s.from);
}

function hcStripSvg(week, day, opts = {}) {
  const segs = hcDaySegments(week, day);
  const h = opts.height || 8;
  const now = new Date();
  const nowM = now.getHours() * 60 + now.getMinutes();
  const rects = segs
    .map((s) => `<rect x="${(s.from / 1440) * 100}" y="0" width="${((s.to - s.from) / 1440) * 100}" height="${h}" fill="${hcColor(s.temp)}"><title>${hcTime(s.from)}–${s.to === 1440 ? "24:00" : hcTime(s.to)} · ${hcFmt(s.temp)} °C</title></rect>`)
    .join("");
  const marker = opts.now !== false && day === hcDayKey(now) ? `<rect x="${(nowM / 1440) * 100 - 0.3}" y="0" width="0.6" height="${h}" fill="var(--primary-text-color)"/>` : "";
  return `<svg class="hc-strip" viewBox="0 0 100 ${h}" preserveAspectRatio="none" style="height:${h}px;border-radius:${Math.min(h / 2, 6)}px">${rects}${marker}</svg>`;
}

function hcAvg(values) {
  const v = values.filter((x) => typeof x === "number" && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Group a snapshot into rooms that have thermostats. */
function hcRooms(snap, hass, onlyAreas) {
  if (!snap) return [];
  const byArea = new Map();
  for (const t of snap.thermostats) {
    if (!t.enabled) continue;
    const key = t.area_id || "_none";
    if (!byArea.has(key)) byArea.set(key, []);
    byArea.get(key).push(t);
  }
  const rooms = [];
  const areaName = (id) => snap.areas.find((a) => a.area_id === id);
  for (const [key, therms] of byArea) {
    if (onlyAreas && onlyAreas.length && !onlyAreas.includes(key)) continue;
    const area = key === "_none" ? null : areaName(key);
    const states = therms.map((t) => hass?.states?.[t.entity_id]).filter(Boolean);
    rooms.push({
      key,
      area_id: key === "_none" ? null : key,
      name: area ? area.name : "Ohne Raum",
      icon: area?.icon || (key === "_none" ? "mdi:help-circle-outline" : hcRoomIcon(area?.name)),
      image: snap.images?.rooms?.[key] || "",
      thermostats: therms,
      room: snap.rooms[key] || { mode: "auto", profile: snap.active_profile },
      current: hcAvg(states.map((s) => s.attributes.current_temperature)),
      humidity: hcAvg(states.map((s) => s.attributes.current_humidity)),
      setpoint: hcPendingSetpoint(key, states) ?? hcAvg(states.map((s) => s.attributes.temperature)),
      pending: HC_PENDING.has(key),
      plan: hcAvg(therms.map((t) => t.target)),
      next: therms.map((t) => t.next).filter(Boolean).sort((a, b) => a.at.localeCompare(b.at))[0] || null,
      unavailable: states.length === 0 || states.every((s) => s.state === "unavailable"),
      heating: states.some((s) => s.attributes.hvac_action === "heating"),
      cooling: states.some((s) => s.attributes.hvac_action === "cooling"),
      windowOpen: therms.some((t) => t.window_state === "open"),
      windowInfo: therms.some((t) => t.window_state === "open") && therms.filter((t) => t.window_state === "open").every((t) => t.window_action === "none"),
      away: therms.some((t) => t.reason === "away"),
      zone: (snap.zones || []).find((z) => z.areas.includes(key))?.id || null,
      floor: area?.floor_id || null,
    });
  }
  rooms.sort((a, b) => (a.key === "_none") - (b.key === "_none") || a.name.localeCompare(b.name, "de"));
  return rooms;
}

function hcNextText(next) {
  if (!next) return "";
  const at = new Date(next.at);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  let when = at.toLocaleTimeString(HC_LANG === "en" ? "en-GB" : HC_LANG === "fr" ? "fr-FR" : "de-DE", { hour: "2-digit", minute: "2-digit" });
  if (at >= tomorrow) when = `${at.toDateString() === tomorrow.toDateString() ? hcT("morgen") : hcT(HC_DAY_LABELS[hcDayKey(at)])} ${when}`;
  return hcT("ab {when} → {temp}°", { when, temp: hcFmt(next.temp) });
}

/* ------------------------------------------------------------------ weather */

const HC_WEATHER = {
  "clear-night": ["mdi:weather-night", "Klar"], cloudy: ["mdi:weather-cloudy", "Bewölkt"], exceptional: ["mdi:alert-circle-outline", "Unwetter"],
  fog: ["mdi:weather-fog", "Nebel"], hail: ["mdi:weather-hail", "Hagel"], lightning: ["mdi:weather-lightning", "Gewitter"],
  "lightning-rainy": ["mdi:weather-lightning-rainy", "Gewitter"], partlycloudy: ["mdi:weather-partly-cloudy", "Teils bewölkt"],
  pouring: ["mdi:weather-pouring", "Starkregen"], rainy: ["mdi:weather-rainy", "Regen"], snowy: ["mdi:weather-snowy", "Schnee"],
  "snowy-rainy": ["mdi:weather-snowy-rainy", "Schneeregen"], sunny: ["mdi:weather-sunny", "Sonnig"], windy: ["mdi:weather-windy", "Windig"],
  "windy-variant": ["mdi:weather-windy-variant", "Windig"],
};

/** Outside temperature from a weather entity or a temperature sensor. */
function hcOutdoor(hass, entityId) {
  const st = entityId && hass?.states?.[entityId];
  if (!st) return null;
  const a = st.attributes || {};
  if (entityId.startsWith("weather.")) {
    const [icon, label] = HC_WEATHER[st.state] || ["mdi:weather-partly-cloudy", st.state];
    return { temp: a.temperature != null ? Number(a.temperature) : null, unit: a.temperature_unit || "°C", icon, label, humidity: a.humidity ?? null, name: a.friendly_name || entityId };
  }
  const v = Number(st.state);
  return { temp: Number.isNaN(v) ? null : v, unit: a.unit_of_measurement || "°C", icon: "mdi:thermometer", label: a.friendly_name || "Außen", humidity: null, name: a.friendly_name || entityId };
}

/** Entities that can deliver an outside temperature. */
function hcOutdoorCandidates(hass) {
  return Object.values(hass?.states || {})
    .filter((s) => s.entity_id.startsWith("weather.") || (s.entity_id.startsWith("sensor.") && (s.attributes.device_class === "temperature" || /°[CF]/.test(s.attributes.unit_of_measurement || ""))))
    .map((s) => ({ entity_id: s.entity_id, name: s.attributes.friendly_name || s.entity_id, weather: s.entity_id.startsWith("weather.") }))
    .sort((a, b) => (b.weather - a.weather) || a.name.localeCompare(b.name, "de"));
}

/** Rooms grouped by Bereich; rooms outside any Bereich go to "Weitere Räume". */
function hcZoneGroups(snap, rooms) {
  const groups = [];
  const used = new Set();
  for (const z of snap.zones || []) {
    const zr = rooms.filter((r) => z.areas.includes(r.key));
    zr.forEach((r) => used.add(r.key));
    if (zr.length) groups.push({ zone: z, rooms: zr });
  }
  const rest = rooms.filter((r) => !used.has(r.key));
  if (rest.length) groups.push({ zone: null, rooms: rest });
  return groups;
}

const HC_SHARED_CSS = `
  :host {
    --hc-radius: var(--ha-card-border-radius, 16px);
    --hc-card: var(--card-background-color, var(--ha-card-background, #fff));
    --hc-soft: color-mix(in srgb, var(--primary-text-color) 5%, transparent);
    --hc-line: color-mix(in srgb, var(--primary-text-color) 10%, transparent);
    --hc-manual: var(--warning-color, #f59e0b);
    --hc-heat: #f97316;
    font-variant-numeric: tabular-nums;
  }
  .hc-strip { width: 100%; display: block; overflow: hidden; }
  .hc-seg { display: inline-flex; border-radius: 999px; background: var(--hc-soft); padding: 3px; gap: 2px; border: 1px solid var(--hc-line); }
  .hc-seg button { border: 0; background: transparent; color: var(--secondary-text-color); font: inherit; font-size: 13px; font-weight: 500; padding: 6px 14px; border-radius: 999px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; transition: background .15s, color .15s; }
  .hc-seg button:hover { color: var(--primary-text-color); }
  .hc-seg button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); box-shadow: 0 1px 3px rgba(0,0,0,.18); }
  .hc-seg button.on.manual { background: var(--hc-manual); }
  .hc-seg.small button { font-size: 12px; padding: 4px 10px; }
  .hc-seg.mixed { border-style: dashed; }
  .hc-seg ha-icon { --mdc-icon-size: 16px; }
  .hc-chip { display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; padding: 6px 12px; font-size: 13px; font-weight: 500; background: var(--hc-soft); color: var(--primary-text-color); border: 1px solid var(--hc-line); cursor: pointer; font-family: inherit; transition: all .15s; }
  .hc-chip:hover { border-color: color-mix(in srgb, var(--primary-color) 50%, transparent); }
  .hc-chip.on { border-color: var(--primary-color); color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  .hc-chip ha-icon { --mdc-icon-size: 16px; }
  .hc-select { font: inherit; font-size: 13px; color: var(--primary-text-color); background: var(--hc-soft); border: 1px solid var(--hc-line); border-radius: 999px; padding: 6px 12px; cursor: pointer; }

  /* hero: one compact bar */
  .hc-hero { position: relative; overflow: hidden; border-radius: var(--hc-radius); padding: 12px 14px; color: var(--primary-text-color);
    background: linear-gradient(120deg, color-mix(in srgb, var(--hc-hero, var(--primary-color)) 14%, var(--hc-card)) 0%, var(--hc-card) 60%);
    border: 1px solid var(--hc-line); display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; }
  .hc-hero.manual { --hc-hero: var(--hc-manual); }
  .hc-hero.cool { --hc-hero: #3b82f6; }
  .hc-hero-title { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .hc-hero-title .hc-badge-ico { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--hc-hero, var(--primary-color)); color: #fff; flex: none; }
  .hc-hero-title .hc-badge-ico ha-icon { --mdc-icon-size: 22px; }
  .hc-hero-title .hc-badge-ico.logo { background: var(--hc-card); border: 1px solid var(--hc-line); box-shadow: 0 4px 12px rgba(255, 106, 43, .22); }
  .hc-hero h2 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -.01em; white-space: nowrap; }
  .hc-hero .hc-hero-sub { color: var(--secondary-text-color); font-size: 12px; white-space: nowrap; }
  .hc-kpis { display: flex; gap: 6px; flex-wrap: wrap; flex: 1 1 100%; order: 3; }
  .hc-kpi { min-width: 0; background: color-mix(in srgb, var(--hc-card) 70%, transparent); border: 1px solid var(--hc-line); border-radius: 12px; padding: 5px 10px 5px 8px; display: flex; align-items: center; gap: 8px; }
  .hc-kpi ha-icon { --mdc-icon-size: 22px; color: var(--hc-kpi, var(--secondary-text-color)); flex: none; }
  .hc-kpi .v { font-size: 16px; font-weight: 600; line-height: 1.1; white-space: nowrap; }
  .hc-kpi .v small { font-size: 11px; font-weight: 400; color: var(--secondary-text-color); }
  .hc-kpi .l { font-size: 11px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
  .hc-hero-controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-left: auto; }
  .hc-seg.season button.on.heat { background: var(--hc-heat); }
  .hc-seg.season button.on.cool { background: #3b82f6; }
  .hc-seg.season button.on.auto { background: #14b8a6; }

  /* zones + rooms: one responsive grid. Columns follow the available width (phone, tablet, PC). */
  .hc-zwrap { container-type: inline-size; container-name: hczones; }
  .hc-zones { --cols: 7; --c: min(var(--cols), var(--maxcols, 99)); display: grid; grid-template-columns: repeat(var(--c), minmax(0, 1fr)); gap: 10px; align-items: stretch; }
  @container hczones (max-width: 1704px) { .hc-zones { --cols: 6; } }
  @container hczones (max-width: 1459px) { .hc-zones { --cols: 5; } }
  @container hczones (max-width: 1214px) { .hc-zones { --cols: 4; } }
  @container hczones (max-width: 969px) { .hc-zones { --cols: 3; } }
  @container hczones (max-width: 724px) { .hc-zones { --cols: 2; } }
  @container hczones (max-width: 329px) { .hc-zones { --cols: 1; } }
  .hc-zone { --span: min(var(--n, 1), var(--c)); grid-column: span var(--span); min-width: 0; border-radius: var(--hc-radius); background: color-mix(in srgb, var(--hc-zone, var(--primary-color)) 6%, var(--hc-card)); border: 1px solid color-mix(in srgb, var(--hc-zone, var(--primary-color)) 22%, var(--hc-line)); padding: 8px; box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; }
  .hc-zones.stack .hc-zone { grid-column: 1 / -1; --span: var(--c); }
  .hc-zone > .hc-rooms { grid-template-columns: repeat(var(--span), minmax(0, 1fr)); }
  .hc-zone.single { background: transparent; border: 0; padding: 0; }
  .hc-zone-head { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; margin: 0 2px; min-width: 0; }
  .hc-zone-ico { width: 28px; height: 28px; border-radius: 8px; display: grid; place-items: center; color: var(--hc-zone, var(--primary-color)); background: color-mix(in srgb, var(--hc-zone, var(--primary-color)) 16%, transparent); flex: none; }
  .hc-zone-ico ha-icon { --mdc-icon-size: 17px; }
  .hc-zone-title { min-width: 0; flex: 0 1 auto; }
  .hc-zone-name { font-size: 14px; font-weight: 600; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hc-zone-sub { font-size: 11px; color: var(--secondary-text-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hc-zone-actions { display: flex; gap: 6px; align-items: center; flex-wrap: nowrap; min-width: 0; }
  .hc-zone-actions .hc-select { padding: 3px 6px; font-size: 12px; max-width: 120px; min-width: 0; }
  .hc-zone-actions .hc-modeswitch span { padding-right: 4px; }

  /* rooms: compact tiles */
  .hc-rooms { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); }
  .hc-room { border-radius: 14px; background: var(--hc-card); border: 1px solid var(--hc-line); padding: 10px 11px; display: flex; flex-direction: column; gap: 6px; position: relative; overflow: hidden; min-width: 0;
    box-shadow: 0 1px 2px rgba(0,0,0,.04); transition: transform .15s, box-shadow .15s, border-color .15s; border-top: 3px solid var(--hc-accent); }
  .hc-room > * { position: relative; z-index: 1; }
  .hc-room.clickable { cursor: pointer; }
  .hc-room.clickable:hover { box-shadow: 0 2px 4px rgba(0,0,0,.05), 0 8px 20px rgba(0,0,0,.07); border-color: color-mix(in srgb, var(--hc-accent) 45%, transparent); border-top-color: var(--hc-accent); }
  .hc-room.dim { opacity: .55; }
  .hc-room.paused { --hc-accent: var(--hc-manual) !important; }
  .hc-room-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hc-room-name { font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; }
  .hc-hum { font-size: 11px; color: var(--secondary-text-color); white-space: nowrap; }
  .hc-temps { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .hc-current { font-size: 28px; font-weight: 300; line-height: 1; letter-spacing: -.03em; white-space: nowrap; }
  .hc-current sup { font-size: 14px; font-weight: 400; color: var(--secondary-text-color); vertical-align: top; margin-left: 1px; letter-spacing: 0; }
  .hc-state { display: flex; gap: 6px; align-items: center; justify-content: space-between; font-size: 11px; color: var(--secondary-text-color); min-width: 0; }
  .hc-next { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .hc-pill { display: inline-flex; align-items: center; gap: 3px; border-radius: 999px; padding: 1px 7px 1px 5px; font-size: 11px; font-weight: 600; letter-spacing: .02em; white-space: nowrap; flex: none; }
  .hc-pill ha-icon { --mdc-icon-size: 13px; }
  .hc-pill.heat { color: var(--hc-heat); background: color-mix(in srgb, var(--hc-heat) 14%, transparent); }
  .hc-pill.heat ha-icon { animation: hc-flicker 1.6s ease-in-out infinite; }
  .hc-pill.cool { color: #3b82f6; background: color-mix(in srgb, #3b82f6 14%, transparent); }
  .hc-pill.window { color: #0284c7; background: color-mix(in srgb, #0ea5e9 16%, transparent); }
  .hc-pill.away { color: #7c3aed; background: color-mix(in srgb, #8b5cf6 14%, transparent); }
  .hc-pill.manual { color: var(--hc-manual); background: color-mix(in srgb, var(--hc-manual) 15%, transparent); }
  .hc-pill.auto { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  @keyframes hc-flicker { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.15); opacity: .75; } }
  .hc-target { display: flex; align-items: center; border-radius: 999px; background: var(--hc-soft); border: 1px solid var(--hc-line); padding: 2px; flex: none; }
  .hc-target span { font-size: 13px; font-weight: 600; min-width: 40px; text-align: center; }
  .hc-target span.pending { color: var(--hc-accent, #f97316); }
  .hc-target button { border: 0; background: var(--hc-card); color: var(--primary-text-color); width: 28px; height: 28px; border-radius: 50%; cursor: pointer; font-size: 16px; line-height: 1; box-shadow: 0 1px 2px rgba(0,0,0,.12); transition: background .15s; }
  .hc-target button:hover { background: color-mix(in srgb, var(--hc-accent) 18%, var(--hc-card)); }
  .hc-curve { margin-top: 1px; }
  .hc-curve .hc-strip { border-radius: 3px; }
  .hc-axis { display: flex; justify-content: space-between; font-size: 10px; color: var(--secondary-text-color); opacity: .8; }
  .hc-modeswitch { border: 1px solid var(--hc-line); background: var(--hc-soft); color: var(--secondary-text-color); border-radius: 999px; padding: 3px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; transition: all .15s; flex: none; }
  .hc-modeswitch span { padding-right: 6px; }
  .hc-modeswitch i { width: 30px; height: 18px; border-radius: 999px; background: color-mix(in srgb, var(--hc-manual) 60%, var(--hc-line)); position: relative; transition: background .15s; }
  .hc-modeswitch i::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.3); transition: left .15s; }
  .hc-modeswitch.on { color: var(--primary-color); }
  .hc-modeswitch.on i { background: var(--primary-color); }
  .hc-modeswitch.on i::after { left: 14px; }
  .hc-modeswitch.mixed i { background: repeating-linear-gradient(45deg, var(--primary-color) 0 4px, var(--hc-manual) 4px 8px); }
  .hc-modeswitch.mixed i::after { left: 8px; }
  .hc-room.compact { gap: 4px; padding: 8px 10px; }
  .hc-room.compact .hc-current { font-size: 24px; }
  .hc-empty { color: var(--secondary-text-color); padding: 10px 2px; }
  .hc-floors { display: flex; gap: 6px; flex-wrap: wrap; }
  .hc-floors .n { font-size: 11px; opacity: .7; margin-left: 2px; }
  .hc-strip-card { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; border: 1px solid var(--hc-line); background: var(--hc-card); border-radius: var(--hc-radius); padding: 8px 12px; font-size: 13px; }
  .hc-strip-card > ha-icon { color: #8b5cf6; }
  .hc-grow { flex: 1; }
  .hc-person { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 2px 8px 2px 4px; background: var(--hc-soft); color: var(--secondary-text-color); }
  .hc-person.home { color: #15803d; background: color-mix(in srgb, #22c55e 14%, transparent); }
  .hc-person ha-icon { --mdc-icon-size: 16px; }
  .hc-stack { display: flex; flex-direction: column; gap: 12px; }

  /* water flow */
  .hc-flowcard { border: 1px solid var(--hc-line); background: var(--hc-card); border-radius: var(--hc-radius); padding: 8px; }
  .hc-flowstats { margin: 4px 0 8px; }
  .hc-flowstats .hc-kpi .l { max-width: 240px; }
  .hc-flow { width: 100%; display: block; color: color-mix(in srgb, var(--primary-text-color) 13%, transparent); }
  .hc-flow path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
  .hc-flow .tube { stroke: currentColor; stroke-width: 13; }
  .hc-flow .water { stroke-width: 7; }
  .hc-flow .bubbles { stroke: rgba(255,255,255,.9); stroke-width: 4; stroke-dasharray: 0.1 18; animation: hc-flow var(--spd, .8s) linear infinite; }
  .hc-flow .bubbles.rev { animation-direction: reverse; }
  .hc-flow .thin.tube { stroke-width: 9; }
  .hc-flow .thin.water { stroke-width: 5; }
  .hc-flow .thin.bubbles { stroke-width: 3; }
  @keyframes hc-flow { to { stroke-dashoffset: -18.1; } }
  .hc-flow .box { fill: color-mix(in srgb, var(--primary-text-color) 3%, var(--hc-card)); stroke: color-mix(in srgb, var(--primary-text-color) 14%, transparent); stroke-width: 2; }
  .hc-flow .room { cursor: pointer; }
  .hc-flow .room.on .box { stroke: var(--c); fill: color-mix(in srgb, var(--c) 7%, var(--hc-card)); animation: hc-pulse 2.4s ease-in-out infinite; }
  .hc-flow .room:hover .box { stroke: var(--primary-color); }
  @keyframes hc-pulse { 50% { stroke-opacity: .45; } }
  .hc-flow .valve { fill: var(--hc-card); stroke: color-mix(in srgb, var(--primary-text-color) 30%, transparent); stroke-width: 2.5; }
  .hc-flow .valve.open { stroke: var(--c); fill: var(--c); }
  .hc-flow .src.run .box { stroke: var(--c); }
  .hc-flow .fanring { fill: color-mix(in srgb, var(--primary-text-color) 5%, var(--hc-card)); stroke: color-mix(in srgb, var(--primary-text-color) 18%, transparent); stroke-width: 3; }
  .hc-flow .blades path { fill: color-mix(in srgb, var(--primary-text-color) 35%, transparent); stroke: none; }
  .hc-flow .src.run .blades { animation: hc-spin 1.2s linear infinite; }
  .hc-flow .src.run .blades path { fill: var(--c); }
  .hc-flow .flame path { fill: color-mix(in srgb, var(--primary-text-color) 30%, transparent); }
  .hc-flow .flame { transform-box: fill-box; transform-origin: 50% 100%; }
  .hc-flow .src.run .flame path { fill: #f97316; }
  .hc-flow .src.run .flame path.core { fill: #fde047; }
  .hc-flow .src.run .flame { animation: hc-flame .9s ease-in-out infinite alternate; }
  @keyframes hc-flame { from { filter: brightness(1); } to { filter: brightness(1.25); translate: 0 -2px; } }
  .hc-flow .plate.a { fill: #ef4444; opacity: .75; }
  .hc-flow .plate.b { fill: #3b82f6; opacity: .75; }
  .hc-flow .src:not(.run) .plate { opacity: .3; }
  .hc-flow .pumpc { fill: var(--hc-card); stroke: color-mix(in srgb, var(--primary-text-color) 40%, transparent); stroke-width: 3; }
  .hc-flow .pumpt { fill: color-mix(in srgb, var(--primary-text-color) 40%, transparent); }
  .hc-flow .pump.on .pumpc { stroke: #22c55e; }
  .hc-flow .pump.on .pumpt { fill: #22c55e; }
  .hc-flow .hub { fill: var(--primary-text-color); opacity: .6; }
  @keyframes hc-spin { to { transform: rotate(360deg); } }
  .hc-flow text { fill: var(--primary-text-color); font-family: inherit; stroke: none; }
  .hc-flow .t1 { font-size: 15px; font-weight: 600; }
  .hc-flow .t2 { font-size: 12px; fill: var(--secondary-text-color); }
  .hc-flow .t3 { font-size: 14px; font-weight: 600; }
  .hc-flow .t4 { font-size: 20px; font-weight: 300; }
  @media (prefers-reduced-motion: reduce) { .hc-flow .bubbles, .hc-flow .blades, .hc-flow .room.on .box { animation: none !important; } }
  @container hczones (max-width: 540px) {
    .hc-zones { gap: 8px; }
    .hc-zone { padding: 5px; gap: 6px; }
    .hc-rooms { gap: 6px; }
    .hc-room { padding: 7px; gap: 5px; }
    .hc-temps { gap: 4px; }
    .hc-zone-actions .hc-modeswitch span { display: none; }
    .hc-zone-actions .hc-select { max-width: 96px; }
    .hc-current { font-size: 22px !important; }
    .hc-hum, .hc-next { display: none; }
    .hc-target button { width: 22px; height: 22px; font-size: 14px; }
    .hc-target span { min-width: 32px; font-size: 12px; }
    .hc-modeswitch { padding: 2px; }
    .hc-room-name { font-size: 13px; }
    .hc-room-ico { display: none; }
  }
  @media (max-width: 600px) {
    .hc-hero { padding: 10px; gap: 8px; }
    .hc-hero h2 { font-size: 16px; }
    .hc-hero-title .hc-badge-ico { width: 34px; height: 34px; }
    .hc-hero-controls { margin-left: 0; gap: 6px; }
    .hc-seg button { padding: 5px 10px; font-size: 12px; }
    .hc-kpi { padding: 3px 8px 3px 6px; gap: 6px; }
    .hc-kpi .v { font-size: 14px; }
    .hc-kpi ha-icon { --mdc-icon-size: 18px; }
    .hc-strip-card { padding: 6px 10px; gap: 6px; }
  }

  /* ------------------------------------------------ room icon (all designs) */
  .hc-room-ico { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; flex: none; color: var(--hc-accent); background: color-mix(in srgb, var(--hc-accent) 16%, transparent); }
  .hc-room-ico ha-icon { --mdc-icon-size: 16px; }
  .hc-ring { display: block; overflow: visible; }
  .hc-ring .trk { fill: none; stroke: var(--hc-line); }
  .hc-ring .arc { fill: none; stroke: var(--rc); stroke-linecap: round; transition: stroke-dashoffset .6s ease; filter: drop-shadow(0 0 4px color-mix(in srgb, var(--rc) 55%, transparent)); }
  .hc-spark { display: block; width: 100%; height: 100%; overflow: visible; }
  .hc-room-img { position: relative; margin: -10px -11px 0; height: 76px; overflow: hidden; border-radius: 13px 13px 0 0; }
  .hc-room-img img, .hc-room-img svg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
  .hc-room-img::after { content: ""; position: absolute; inset: 0; background: linear-gradient(180deg, transparent 45%, var(--hc-card) 100%); }
  .hc-room.has-img .hc-room-ico { display: none; }
  .hc-room.has-img { border-top-width: 1px; }
  @container hczones (max-width: 540px) { .hc-room-img { height: 54px; margin: -7px -7px 0; } }

  /* ------------------------------------------------ Anthrazit design */
  :host([data-hc-theme="anthracite"]) {
    color-scheme: dark;
    --primary-color: #ffb53e;
    --text-primary-color: #15171a;
    --primary-text-color: #f5f5f4;
    --secondary-text-color: #afb5bf;
    --disabled-text-color: #5f666e;
    --card-background-color: #1f2226;
    --ha-card-background: #1f2226;
    --primary-background-color: #141619;
    --secondary-background-color: #2a2e34;
    --divider-color: rgba(255, 255, 255, .08);
    --warning-color: #f59e0b;
    --error-color: #f05252;
    --success-color: #22c55e;
    --code-font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
    --hc-card: #1f2226;
    --hc-soft: rgba(255, 255, 255, .045);
    --hc-line: rgba(255, 255, 255, .075);
    --hc-surface: #1f2226;
    --hc-surface-2: #262a2f;
    --hc-surface-3: #2f343a;
    --hc-radius: 18px;
    --hc-manual: #f59e0b;
    --hc-heat: #ffb53e;
    --hc-ok: #4ade80;
  }
  :host([data-hc-theme="anthracite"]) .hc-seg { background: rgba(0,0,0,.25); border-color: var(--hc-line); }
  :host([data-hc-theme="anthracite"]) .hc-seg button.on { background: linear-gradient(180deg, #ffcb71, #ffb53e); color: #16181b; box-shadow: 0 2px 8px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.6); }
  :host([data-hc-theme="anthracite"]) .hc-seg button.on.manual { background: linear-gradient(180deg, #fbbf24, #f59e0b); }
  :host([data-hc-theme="anthracite"]) .hc-seg.season button.on.heat { background: linear-gradient(180deg, #fdba74, #f97316); color: #1a1205; }
  :host([data-hc-theme="anthracite"]) .hc-seg.season button.on.cool { background: linear-gradient(180deg, #e2e8f0, #94a3b8); color: #0f172a; }
  :host([data-hc-theme="anthracite"]) .hc-chip { background: rgba(255,255,255,.04); }
  :host([data-hc-theme="anthracite"]) .hc-chip.on { background: #e3e6ea; color: #16181b; border-color: #e3e6ea; }
  :host([data-hc-theme="anthracite"]) .hc-select { background: rgba(0,0,0,.25); }
  :host([data-hc-theme="anthracite"]) .hc-select option, :host([data-hc-theme="anthracite"]) select option { background: #22262b; color: #f5f5f4; }
  :host([data-hc-theme="anthracite"]) .hc-hero { background: linear-gradient(120deg, color-mix(in srgb, var(--hc-hero, #9ca3af) 10%, #23272c) 0%, #1f2226 60%); }
  :host([data-hc-theme="anthracite"]) .hc-hero.manual { --hc-hero: var(--hc-manual); }
  :host([data-hc-theme="anthracite"]) .hc-hero.cool { --hc-hero: #94a3b8; }
  :host([data-hc-theme="anthracite"]) .hc-hero-title .hc-badge-ico.logo { background: #15171a; box-shadow: 0 4px 16px rgba(255, 106, 43, .18); }
  :host([data-hc-theme="anthracite"]) .hc-kpi { background: rgba(0,0,0,.18); }
  :host([data-hc-theme="anthracite"]) .hc-zone { background: rgba(255,255,255,.018); border: 1px solid var(--hc-line); }
  :host([data-hc-theme="anthracite"]) .hc-zone.single { background: transparent; border: 0; }
  :host([data-hc-theme="anthracite"]) .hc-room { background: linear-gradient(180deg, #262a30, #202328); border: 1px solid rgba(255,255,255,.06); border-top: 1px solid rgba(255,255,255,.09); box-shadow: 0 6px 18px rgba(0,0,0,.22); }
  :host([data-hc-theme="anthracite"]) .hc-room::after { content: ""; position: absolute; left: 12px; right: 12px; top: 0; height: 2px; border-radius: 0 0 3px 3px; background: var(--hc-accent); opacity: .85; box-shadow: 0 0 12px var(--hc-accent); }
  :host([data-hc-theme="anthracite"]) .hc-room.clickable:hover { border-color: rgba(255,255,255,.14); box-shadow: 0 10px 26px rgba(0,0,0,.35); transform: translateY(-1px); }
  :host([data-hc-theme="anthracite"]) .hc-room-ico { background: linear-gradient(145deg, color-mix(in srgb, var(--hc-accent) 30%, #2f343a), #24282d); box-shadow: inset 0 1px 0 rgba(255,255,255,.08); }
  :host([data-hc-theme="anthracite"]) .hc-current { font-weight: 300; }
  :host([data-hc-theme="anthracite"]) .hc-target { background: rgba(0,0,0,.28); }
  :host([data-hc-theme="anthracite"]) .hc-target button { background: #2f343a; color: #f5f5f4; box-shadow: 0 1px 2px rgba(0,0,0,.4), inset 0 1px 0 rgba(255,255,255,.06); }
  :host([data-hc-theme="anthracite"]) .hc-target button:hover { background: #3a4047; }
  :host([data-hc-theme="anthracite"]) .hc-modeswitch { background: rgba(0,0,0,.25); }
  :host([data-hc-theme="anthracite"]) .hc-modeswitch.on { color: #e3e6ea; }
  :host([data-hc-theme="anthracite"]) .hc-modeswitch.on i { background: linear-gradient(90deg, #e59617, #ffb53e); }
  :host([data-hc-theme="anthracite"]) .hc-modeswitch.on i::after { background: #16181b; box-shadow: 0 0 0 2px #e3e6ea inset; }
  :host([data-hc-theme="anthracite"]) .hc-pill.auto { color: #cfd4da; background: rgba(255,255,255,.07); }
  :host([data-hc-theme="anthracite"]) .hc-pill.window { color: #67e8f9; background: rgba(103,232,249,.1); }
  :host([data-hc-theme="anthracite"]) .hc-pill.away { color: #c4b5fd; }
  :host([data-hc-theme="anthracite"]) .hc-pill.cool { color: #cbd5e1; background: rgba(203,213,225,.1); }
  :host([data-hc-theme="anthracite"]) .hc-person.home { color: #86efac; background: rgba(74,222,128,.12); }
  :host([data-hc-theme="anthracite"]) .hc-strip-card, :host([data-hc-theme="anthracite"]) .hc-flowcard { background: var(--hc-surface); }
  :host([data-hc-theme="anthracite"]) .hc-strip-card > ha-icon { color: #c4b5fd; }
  :host([data-hc-theme="anthracite"]) .hc-flow .box { fill: #22262b; stroke: rgba(255,255,255,.12); }
  :host([data-hc-theme="anthracite"]) .hc-flow .room:hover .box { stroke: #ffb53e; }
  @container hczones (max-width: 540px) { .hc-room-ico { display: none; } }
  :host([data-hc-theme="light"]) {
    color-scheme: light;
    --primary-color: #895000; --text-primary-color: #fff;
    --primary-text-color: #29251f; --secondary-text-color: #645e53; --disabled-text-color: #746e65;
    --card-background-color: #fffefa; --ha-card-background: #fffefa;
    --primary-background-color: #f7f4ed; --secondary-background-color: #f2ede2;
    --divider-color: #e6dfd0; --hc-card: #fffefa; --hc-soft: #f6f1e7; --hc-line: #e6dfd0;
    --hc-surface: #fffefa; --hc-surface-2: #f2ede2; --hc-surface-3: #ffebbf;
    --hc-radius: 18px; --hc-manual: #905108; --hc-heat: #aa5200; --hc-ok: #007456;
    --warning-color: #965100; --success-color: #007456; --error-color: #bd3629;
    --input-fill-color: #f2ede2;
  }
  :host([data-hc-theme="light"]) .hc-seg button.on {
    background: #ffb53e; color: #261b09;
  }
  :host([data-hc-theme="light"]) .hc-hero {
    background: linear-gradient(140deg,#fff5df,#fffefa 55%);
  }
  /* ---- 1.1 own colours (settings.colors, same for every user) */
  :host([data-hc-bg]) { --primary-background-color: var(--hcu-bg); }
  :host([data-hc-card]) {
    --card-background-color: var(--hcu-card); --ha-card-background: var(--hcu-card); --hc-card: var(--hcu-card); --hc-surface: var(--hcu-card);
    --hc-surface-2: color-mix(in srgb, var(--hcu-card) 92%, var(--primary-text-color)); --hc-surface-3: color-mix(in srgb, var(--hcu-card) 84%, var(--primary-text-color));
    --secondary-background-color: var(--hc-surface-2);
  }
  :host([data-hc-text]) {
    --primary-text-color: var(--hcu-text); --secondary-text-color: color-mix(in srgb, var(--hcu-text) 64%, transparent); --disabled-text-color: color-mix(in srgb, var(--hcu-text) 38%, transparent);
    --divider-color: color-mix(in srgb, var(--hcu-text) 10%, transparent); --hc-line: color-mix(in srgb, var(--hcu-text) 9%, transparent); --hc-soft: color-mix(in srgb, var(--hcu-text) 5%, transparent);
  }
  :host([data-hc-accent]) { --primary-color: var(--hcu-accent); --text-primary-color: var(--hcu-on-accent); }
  :host([data-hc-card]) .hc-room { background: linear-gradient(180deg, var(--hc-surface-2), var(--hcu-card)); }
  :host([data-hc-card]) .hc-hero { background: linear-gradient(120deg, color-mix(in srgb, var(--hc-hero, #9ca3af) 10%, var(--hc-surface-2)) 0%, var(--hcu-card) 60%); }
  :host([data-hc-card]) .hc-room-ico { background: linear-gradient(145deg, color-mix(in srgb, var(--hc-accent) 30%, var(--hc-surface-3)), var(--hc-surface-2)); }
  :host([data-hc-card]) .hc-target button { background: var(--hc-surface-3); color: var(--primary-text-color); }
  :host([data-hc-card]) .hc-flow .box { fill: var(--hc-surface-2); }
  :host([data-hc-card]) .hc-select option, :host([data-hc-card]) select option { background: var(--hc-surface-2); color: var(--primary-text-color); }
  :host([data-hc-card]) .hc-kpi, :host([data-hc-card]) .hc-seg, :host([data-hc-card]) .hc-select, :host([data-hc-card]) .hc-modeswitch { background: var(--hc-soft); }
  :host([data-hc-text]) .hc-modeswitch.on { color: var(--primary-text-color); }
  :host([data-hc-accent]) .hc-modeswitch.on i { background: var(--hcu-accent); }
  :host([data-hc-accent]) .hc-modeswitch.on i::after { background: var(--hcu-on-accent); box-shadow: none; }
  :host([data-hc-accent]) .hc-seg button.on:not(.manual):not(.heat):not(.cool), :host([data-hc-accent]) .hc-chip.on { background: var(--hcu-accent); color: var(--hcu-on-accent); border-color: var(--hcu-accent); }
`;

/** Own colours from settings.colors as host attributes + variables (1.1). */
const hcLum = (hex) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
function hcApplyColors(el, snap) {
  const col = snap?.settings?.colors || {};
  for (const k of ["bg", "card", "text", "accent"]) {
    const v = /^#[0-9a-f]{6}$/i.test(col[k] || "") ? col[k] : "";
    if (v) { el.setAttribute(`data-hc-${k}`, ""); el.style.setProperty(`--hcu-${k}`, v); } else { el.removeAttribute(`data-hc-${k}`); el.style.removeProperty(`--hcu-${k}`); }
  }
  if (col.accent) el.style.setProperty("--hcu-on-accent", hcLum(col.accent) > 0.35 ? "#16181b" : "#ffffff"); else el.style.removeProperty("--hcu-on-accent");
  const base = col.bg || col.card;
  if (base) el.style.setProperty("color-scheme", hcLum(base) > 0.4 ? "light" : "dark"); else el.style.removeProperty("color-scheme");
}

const HC_ZONE_COLORS = ["#f97316", "#a78bfa", "#f472b6", "#2dd4bf", "#eab308", "#94a3b8", "#4ade80"];
/** Series colours for rooms in charts and gauges (anthracite design: no blue). */
const HC_PALETTE = ["#ffb53e", "#e2e8f0", "#4ade80", "#a78bfa", "#f472b6", "#facc15", "#2dd4bf", "#f87171", "#94a3b8"];

/** Room icon from its name (used when the Home Assistant area has no icon). */
const HC_ROOM_ICONS = [
  [/wohn|living|lounge|salon|séjour|sejour/i, "mdi:sofa-outline"], [/küche|kuche|kueche|kitchen|cuisine/i, "mdi:stove"],
  [/ess|dining|salle à manger/i, "mdi:silverware-fork-knife"], [/schlaf|bed|chambre/i, "mdi:bed-outline"],
  [/bad|bath|dusche|shower|salle de bain|salle d'eau/i, "mdi:shower"], [/wc|toilet|gäste-wc/i, "mdi:toilet"],
  [/kind|kid|child|baby|nursery|enfant|bébé/i, "mdi:teddy-bear"], [/büro|buero|arbeit|office|bureau|study/i, "mdi:desk"],
  [/flur|diele|hall|entrée|entree|corridor/i, "mdi:door"], [/gast|guest|invité/i, "mdi:bed-single-outline"],
  [/keller|basement|cave/i, "mdi:stairs-down"], [/garage/i, "mdi:garage"], [/hobby|fitness|gym|sport/i, "mdi:dumbbell"],
  [/wintergarten|terrasse|terasse|veranda/i, "mdi:flower-outline"], [/dach|attic|grenier/i, "mdi:home-roof"],
];
function hcRoomIcon(name) {
  const hit = HC_ROOM_ICONS.find(([re]) => re.test(String(name || "")));
  return hit ? hit[1] : "mdi:home-thermometer-outline";
}


/* ------------------------------------------------------------ room pictures
 * Built-in illustrations (used until an own picture is uploaded) and the
 * loader for uploaded pictures (served only to logged-in users).
 */
const HC_ART_KINDS = [
  [/wohn|living|lounge|salon|séjour|sejour/i, "living"], [/küche|kuche|kueche|kitchen|cuisine/i, "kitchen"],
  [/ess|dining|salle à manger/i, "dining"], [/schlaf|bed|chambre|gast|guest|invité/i, "bed"],
  [/bad|bath|dusche|shower|salle de bain|salle d'eau|wc|toilet/i, "bath"],
  [/kind|kid|child|baby|nursery|enfant|bébé/i, "kids"], [/büro|buero|arbeit|office|bureau|study/i, "office"],
];
const hcArtKind = (name) => (HC_ART_KINDS.find(([re]) => re.test(String(name || ""))) || [null, "hall"])[1];
let hcArtSeq = 0;

/** Illustrated room scene (SVG) – warm light in an anthracite room. */
function hcRoomArt(name, kind = hcArtKind(name)) {
  const id = `hca${++hcArtSeq}`;
  const glow = (x, y, r, o = 0.55) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${id}g)" opacity="${o}"/>`;
  const lamp = (x, y) => `${glow(x, y + 8, 34)}<path d="M${x} 0V${y - 6}" stroke="#4a4f57" stroke-width="1.2"/><path d="M${x - 8} ${y + 2}L${x - 4} ${y - 6}H${x + 4}L${x + 8} ${y + 2}Z" fill="#ffcf8a"/>`;
  const win = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="#191b1f" stroke="#454a52" stroke-width="2"/><path d="M${x + w / 2} ${y}v${h}M${x} ${y + h * 0.45}h${w}" stroke="#454a52" stroke-width="1.5"/><circle cx="${x + w * 0.72}" cy="${y + h * 0.22}" r="3" fill="#e5e7eb" opacity=".55"/>`;
  const rad = (x, y, w) => `<rect x="${x}" y="${y}" width="${w}" height="14" rx="2" fill="#5a6068"/>${Array.from({ length: Math.floor(w / 5) }, (_, i) => `<rect x="${x + 2 + i * 5}" y="${y + 1.5}" width="2.4" height="11" rx="1" fill="#6b727b"/>`).join("")}`;
  const plant = (x, y) => `<path d="M${x - 5} ${y}h10l-2 10h-6z" fill="#6b5340"/><path d="M${x} ${y}c-8-6-9-14-4-18c2 6 4 10 4 18zM${x} ${y}c7-5 10-12 6-17c-3 5-5 10-6 17zM${x} ${y}c0-8 1-14 0-20" fill="#4d7c5a" stroke="#4d7c5a"/>`;
  const scenes = {
    living: `${win(14, 14, 34, 34)}${rad(16, 54, 30)}${glow(168, 40, 44, .6)}
      <path d="M168 76V30" stroke="#4a4f57" stroke-width="1.5"/><path d="M160 30l3-9h10l3 9z" fill="#ffcf8a"/>
      <ellipse cx="110" cy="80" rx="52" ry="5" fill="#3a3330"/>
      <rect x="66" y="44" width="88" height="20" rx="6" fill="#6e5a52"/><rect x="62" y="56" width="96" height="16" rx="5" fill="#7d675e"/>
      <rect x="62" y="52" width="10" height="22" rx="4" fill="#6e5a52"/><rect x="148" y="52" width="10" height="22" rx="4" fill="#6e5a52"/>
      <rect x="78" y="47" width="22" height="12" rx="4" fill="#c2763b"/><rect x="118" y="47" width="22" height="12" rx="4" fill="#9a8a7c"/>${plant(190, 66)}`,
    kitchen: `<rect x="10" y="10" width="180" height="20" rx="2" fill="#3b4047"/>${[0, 1, 2, 3, 4].map((i) => `<rect x="${12 + i * 36}" y="12" width="32" height="16" rx="1.5" fill="#444a52"/>`).join("")}
      <rect x="10" y="30" width="180" height="22" fill="#2f3439"/>${lamp(70, 34)}${lamp(130, 34)}
      <rect x="10" y="52" width="180" height="4" fill="#8a7a68"/><rect x="10" y="56" width="180" height="20" fill="#3b4047"/>
      ${[0, 1, 2, 3, 4].map((i) => `<rect x="${12 + i * 36}" y="58" width="32" height="16" rx="1.5" fill="#444a52"/><rect x="${24 + i * 36}" y="61" width="8" height="1.6" rx=".8" fill="#9aa1aa"/>`).join("")}
      <rect x="84" y="58" width="32" height="16" rx="1.5" fill="#1d2024" stroke="#555b63"/><rect x="88" y="62" width="24" height="9" rx="1" fill="#c2763b" opacity=".55"/>`,
    dining: `${win(150, 12, 36, 36)}${lamp(90, 30)}
      <rect x="46" y="52" width="88" height="5" rx="2" fill="#7a5f49"/><path d="M54 57v20M126 57v20" stroke="#6b5340" stroke-width="3"/>
      ${[40, 140].map((x) => `<path d="M${x} 46v32M${x} 62h${x < 90 ? 10 : -10}v14" stroke="#555b63" stroke-width="3" fill="none"/>`).join("")}
      <circle cx="78" cy="49" r="3" fill="#e5e7eb" opacity=".6"/><rect x="96" y="45" width="6" height="7" rx="1" fill="#c2763b"/>${plant(20, 66)}`,
    bed: `<rect x="70" y="14" width="40" height="24" rx="1" fill="#3b4047" stroke="#555b63"/><path d="M74 34l10-10 8 7 6-5 8 8" stroke="#8a7a68" fill="none" stroke-width="1.5"/>
      ${glow(38, 48, 30)}${glow(152, 48, 30)}<rect x="28" y="52" width="20" height="22" rx="2" fill="#4a4f57"/><rect x="142" y="52" width="20" height="22" rx="2" fill="#4a4f57"/>
      <path d="M33 52l3-8h4l3 8z" fill="#ffcf8a"/><path d="M147 52l3-8h4l3 8z" fill="#ffcf8a"/>
      <rect x="58" y="40" width="74" height="22" rx="4" fill="#5b5552"/><rect x="54" y="58" width="82" height="18" rx="4" fill="#e7e2da"/>
      <rect x="62" y="50" width="28" height="10" rx="4" fill="#f3f0eb"/><rect x="100" y="50" width="28" height="10" rx="4" fill="#f3f0eb"/>
      <path d="M54 64h82v8a4 4 0 0 1-4 4H58a4 4 0 0 1-4-4z" fill="#8c6a8f"/>`,
    bath: `<ellipse cx="160" cy="30" rx="14" ry="18" fill="#2f3439" stroke="#8a8f96" stroke-width="2"/>${glow(160, 26, 26, .35)}
      <rect x="146" y="52" width="28" height="24" rx="2" fill="#4a4f57"/><rect x="144" y="48" width="32" height="5" rx="2" fill="#e5e7eb"/>
      <path d="M24 50h88v10a16 16 0 0 1-16 16H40a16 16 0 0 1-16-16z" fill="#e7e2da"/><rect x="22" y="47" width="92" height="5" rx="2.5" fill="#f3f0eb"/>
      <path d="M100 47V30h8" stroke="#9aa1aa" stroke-width="2" fill="none"/>
      <rect x="120" y="16" width="16" height="46" rx="2" fill="none" stroke="#6b727b" stroke-width="2"/>${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M120 ${22 + i * 7}h16" stroke="#6b727b" stroke-width="2"/>`).join("")}<rect x="122" y="26" width="12" height="16" rx="1.5" fill="#4f7a74"/>
      ${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<path d="M${10 + i * 22} 0v46" stroke="#33383f" stroke-width=".8"/>`).join("")}`,
    kids: `${win(150, 12, 34, 32)}${glow(40, 30, 30, .45)}
      ${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${18 + i * 18} ${12 + (i % 2) * 4}l2 4 4 .5-3 3 .8 4-3.8-2-3.8 2 .8-4-3-3 4-.5z" fill="${["#facc15", "#ffb53e", "#f472b6"][i % 3]}" opacity=".8"/>`).join("")}
      <rect x="20" y="46" width="70" height="16" rx="4" fill="#e7e2da"/><rect x="20" y="56" width="70" height="18" rx="3" fill="#8a7a3c"/><rect x="16" y="38" width="6" height="38" rx="2" fill="#6b5340"/><rect x="88" y="44" width="6" height="32" rx="2" fill="#6b5340"/>
      <circle cx="118" cy="62" r="9" fill="#a0764e"/><circle cx="118" cy="49" r="7" fill="#a0764e"/><circle cx="113" cy="43" r="2.6" fill="#a0764e"/><circle cx="123" cy="43" r="2.6" fill="#a0764e"/><circle cx="118" cy="51" r="2" fill="#5c4330"/>
      <rect x="142" y="64" width="11" height="11" rx="1.5" fill="#ffb53e"/><rect x="155" y="64" width="11" height="11" rx="1.5" fill="#4ade80"/><rect x="148" y="53" width="11" height="11" rx="1.5" fill="#facc15"/>`,
    office: `<rect x="16" y="14" width="54" height="4" fill="#6b5340"/><rect x="16" y="32" width="54" height="4" fill="#6b5340"/>${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${18 + i * 6}" y="${4 + (i % 3)}" width="4.5" height="${10 - (i % 3)}" fill="${["#8a5a44", "#6e7681", "#8a7a3c"][i % 3]}"/>`).join("")}${plant(58, 22)}
      ${glow(150, 36, 26, .5)}<path d="M146 50l8-14 6 4" stroke="#9aa1aa" stroke-width="2" fill="none"/><path d="M156 36l8-4 2 6z" fill="#ffcf8a"/>
      <rect x="70" y="24" width="56" height="32" rx="2" fill="#15171a" stroke="#555b63" stroke-width="2"/><rect x="73" y="27" width="50" height="26" rx="1" fill="#2a2620"/><path d="M78 46l8-8 6 5 9-11 8 9" stroke="#ffb53e" stroke-width="1.5" fill="none"/>
      <path d="M98 56v6" stroke="#555b63" stroke-width="3"/><rect x="40" y="62" width="130" height="5" rx="2" fill="#7a5f49"/><path d="M48 67v11M162 67v11" stroke="#6b5340" stroke-width="3"/>`,
    hall: `${win(150, 14, 30, 34)}${rad(150, 54, 30)}${lamp(100, 24)}
      <rect x="20" y="16" width="34" height="60" rx="2" fill="#3b4047" stroke="#555b63" stroke-width="2"/><circle cx="48" cy="48" r="2" fill="#c9a26b"/>
      <path d="M72 30h46" stroke="#6b5340" stroke-width="3"/>${[78, 94, 110].map((x) => `<circle cx="${x}" cy="33" r="1.8" fill="#9aa1aa"/>`).join("")}<path d="M76 34c-3 6-3 16 2 22h8c4-6 3-16-2-22z" fill="#6e5a52"/>
      <rect x="66" y="62" width="60" height="6" rx="2" fill="#7a5f49"/><path d="M70 68v8M122 68v8" stroke="#6b5340" stroke-width="3"/>${plant(138, 66)}`,
  };
  return `<svg class="hc-art" viewBox="0 0 200 84" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><linearGradient id="${id}w" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2c3036"/><stop offset="1" stop-color="#22252a"/></linearGradient>
    <radialGradient id="${id}g"><stop offset="0" stop-color="#ffb35c" stop-opacity=".9"/><stop offset="1" stop-color="#ffb35c" stop-opacity="0"/></radialGradient></defs>
    <rect width="200" height="84" fill="url(#${id}w)"/><rect y="76" width="200" height="8" fill="#1b1d21"/><rect y="75" width="200" height="1.5" fill="#3a3f46"/>
    ${scenes[kind] || scenes.hall}</svg>`;
}

/** Uploaded pictures: fetched with the user's login, kept as blob URLs. */
const HC_IMG = new Map(); // name -> { url, pending, waiters }
function hcImageUrl(hass, name, onLoad) {
  if (!name || !hass) return null;
  const hit = HC_IMG.get(name);
  if (hit?.url) return hit.url;
  if (hit?.pending) { if (onLoad) hit.waiters.add(onLoad); return null; }
  const entry = { pending: true, waiters: new Set(onLoad ? [onLoad] : []) };
  HC_IMG.set(name, entry);
  const path = `/api/${HC_DOMAIN}/image/${encodeURIComponent(name)}`;
  const req = hass.fetchWithAuth ? hass.fetchWithAuth(path) : fetch(path, { headers: { Authorization: `Bearer ${hass.auth?.data?.access_token || ""}` } });
  req.then((r) => (r.ok ? r.blob() : Promise.reject(r.status)))
    .then((b) => { entry.url = URL.createObjectURL(b); })
    .catch(() => { entry.failed = true; })
    .finally(() => { entry.pending = false; entry.waiters.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); entry.waiters.clear(); });
  return null;
}

/** Design: "anthracite" (own dark look, default) or "ha" (follow the Home Assistant theme). */
const hcTheme = (snap) => {
  const mode = appearance();
  if (mode === "light") return "light";
  if (mode === "dark") return "anthracite";
  return snap?.settings?.theme === "ha" ? "ha" : "anthracite";
};

/** Ring gauge (0–100 %) with text in the middle. */
function hcRing(pct, color, opts = {}) {
  const size = opts.size || 84, sw = opts.stroke || 7, r = (size - sw) / 2 - 2, c = 2 * Math.PI * r;
  const v = pct == null || Number.isNaN(Number(pct)) ? null : Math.max(0, Math.min(100, Number(pct)));
  const off = v == null ? c : c * (1 - v / 100);
  const mid = size / 2;
  return `<svg class="hc-ring" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="--rc:${color}">
    <circle cx="${mid}" cy="${mid}" r="${r}" class="trk" stroke-width="${sw}"/>
    <circle cx="${mid}" cy="${mid}" r="${r}" class="arc" stroke-width="${sw}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 ${mid} ${mid})"/>
    ${opts.inner || ""}</svg>`;
}

/** Small area sparkline from [[t, v], …]. */
let hcSparkSeq = 0;
function hcSpark(pts, color, w = 120, h = 34) {
  if (!pts || pts.length < 2) return "";
  const id = `hcsp${++hcSparkSeq}`;
  const ts = pts.map((p) => p[0]), vs = pts.map((p) => p[1]);
  const t0 = Math.min(...ts), t1 = Math.max(...ts), lo = Math.min(...vs), hi = Math.max(...vs);
  const span = hi - lo || 1;
  const x = (t) => ((t - t0) / (t1 - t0 || 1)) * w, y = (v) => h - 3 - ((v - lo) / span) * (h - 8);
  const xy = pts.map(([t, v]) => [x(t), y(v)]);
  const line = hcSmoothPath(xy);
  return `<svg class="hc-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${line} L${w},${h} L0,${h} Z" fill="url(#${id})" stroke="none"/><path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

/** Smooth path through points (Catmull-Rom → cubic Bézier). */
function hcSmoothPath(xy) {
  if (!xy.length) return "";
  let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
  for (let i = 0; i < xy.length - 1; i++) {
    const p0 = xy[i - 1] || xy[i], p1 = xy[i], p2 = xy[i + 1], p3 = xy[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
const hcZoneColor = (snap, zone) => (zone ? HC_ZONE_COLORS[Math.max(0, (snap.zones || []).findIndex((z) => z.id === zone.id)) % HC_ZONE_COLORS.length] : "#64748b");

/** Room tile HTML (used by the card and the panel's overview). Compact, tablet-friendly. */
function hcRoomTile(room, snap, opts = {}) {
  const globalManual = snap.global_mode === "manual";
  const auto = room.room.mode === "auto";
  const effAuto = auto && !globalManual;
  const today = hcDayKey();
  const first = room.thermostats[0];
  const week = first?.schedules?.[room.room.profile] || {};
  const cool = snap.season === "cool";
  const accent = room.windowOpen ? "#0ea5e9" : cool ? "#3b82f6" : hcColor(room.setpoint ?? room.plan);
  const key = hcEsc(room.key);
  let pill;
  if (room.unavailable) pill = `<span class="hc-pill manual"><ha-icon icon="mdi:lan-disconnect"></ha-icon>Nicht erreichbar</span>`;
  else if (room.room.off && effAuto) pill = `<span class="hc-pill manual"><ha-icon icon="mdi:power"></ha-icon>Aus</span>`;
  else if (room.room.boost && effAuto && !room.windowOpen) pill = `<span class="hc-pill heat" title="Boost"><ha-icon icon="mdi:rocket-launch"></ha-icon>Boost ${hcFmt(room.room.boost.temp)}°</span>`;
  else if (room.windowInfo && effAuto) pill = `<span class="hc-pill window" title="Fenster offen – eingestellt: keine Aktion"><ha-icon icon="mdi:window-open-variant"></ha-icon>Offen</span>`;
  else if (room.windowOpen && effAuto) pill = `<span class="hc-pill window"><ha-icon icon="mdi:window-open-variant"></ha-icon>Fenster offen</span>`;
  else if (room.away && effAuto) pill = `<span class="hc-pill away"><ha-icon icon="mdi:home-export-outline"></ha-icon>Abwesend</span>`;
  else if (room.cooling) pill = `<span class="hc-pill cool"><ha-icon icon="mdi:snowflake"></ha-icon>Kühlt</span>`;
  else if (room.heating) pill = `<span class="hc-pill heat"><ha-icon icon="mdi:fire"></ha-icon>Heizt</span>`;
  else if (!effAuto) pill = `<span class="hc-pill manual"><ha-icon icon="mdi:hand-back-right"></ha-icon>${globalManual ? "Global manuell" : "Manuell"}</span>`;
  else pill = `<span class="hc-pill auto"><ha-icon icon="${cool ? "mdi:snowflake" : "mdi:calendar-clock"}"></ha-icon>${cool ? "Kühlbetrieb" : "Zeitplan"}</span>`;
  const next = effAuto && !cool && room.next ? hcNextText(room.next) : "";
  const compact = opts.compact;
  const curve = opts.curve !== false && !compact && !cool;
  const showImg = !compact && opts.images !== false && snap.settings?.room_images !== false;
  const imgUrl = showImg && room.image ? hcImageUrl(opts.hass, room.image, opts.onImage) : null;
  const banner = showImg ? `<div class="hc-room-img">${imgUrl ? `<img src="${hcEsc(imgUrl)}" alt="">` : hcRoomArt(room.name)}</div>` : "";
  return `
  <div class="hc-room ${opts.clickable ? "clickable" : ""} ${room.unavailable ? "dim" : ""} ${effAuto ? "" : "paused"} ${compact ? "compact" : ""} ${banner ? "has-img" : ""}" style="--hc-accent:${accent}" data-room="${key}">
    ${banner}
    <div class="hc-room-head">
      <span class="hc-room-ico"><ha-icon icon="${hcEsc(room.icon)}"></ha-icon></span>
      <div class="hc-room-name" title="${hcEsc(room.name)}">${hcEsc(room.name)}</div>
      ${room.humidity !== null && !compact ? `<span class="hc-hum">${hcFmt(room.humidity, 0)} %</span>` : ""}
      <button class="hc-modeswitch ${auto ? "on" : ""}" data-action="room-mode" data-room="${key}" data-mode="${auto ? "manual" : "auto"}" title="${auto ? "Automatik aktiv – klicken für Manuell" : "Manuell – klicken für Automatik"}"><i></i></button>
    </div>
    <div class="hc-temps">
      <div class="hc-current">${hcFmt(room.current)}<sup>°</sup></div>
      <div class="hc-target" data-stop>
        <button data-action="temp" data-room="${key}" data-delta="-0.5" title="Kälter">−</button>
        <span data-setpoint class="${room.pending ? "pending" : ""}" title="Solltemperatur am Thermostat">${hcFmt(room.setpoint)}°</span>
        <button data-action="temp" data-room="${key}" data-delta="0.5" title="Wärmer">+</button>
      </div>
    </div>
    <div class="hc-state">${pill}${next ? `<span class="hc-next">${hcEsc(next)}</span>` : ""}</div>
    ${room.thermostats.length===1 && first?.insight?.points?.length>1 ? `<div style="height:25px;margin:6px 0" title="Temperaturverlauf">${hcSpark(first.insight.points,"var(--primary-color)")}</div>
    <small>${first.insight.drop?"Temperaturabfall · ":""}${first.insight.valve!=null?"Ventil "+first.insight.valve+" % ":""}${first.insight.eta>0 && first.insight.heating && !first.insight.issue && !first.insight.drop?"≈ "+first.insight.eta+" min":""}</small>`:""}
    ${curve ? `<div class="hc-curve">${hcStripSvg(week, today, { height: 6 })}</div>` : ""}
  </div>`;
}

/** Bereich heading with its own Automatik/Manuell and profile – kept next to the name. */
function hcZoneHead(group, snap, opts = {}) {
  const z = group.zone;
  const avg = hcAvg(group.rooms.map((r) => r.current));
  const heating = group.rooms.filter((r) => r.heating).length;
  const sub = [`${group.rooms.length} ${group.rooms.length === 1 ? "Raum" : "Räume"}`, avg !== null ? `Ø ${hcFmt(avg)} °C` : null, heating ? `${heating} heizt` : null].filter(Boolean).join(" · ");
  if (!z) {
    return `<div class="hc-zone-head" style="--hc-zone:${hcZoneColor(snap, null)}"><div class="hc-zone-ico"><ha-icon icon="mdi:home-outline"></ha-icon></div><div class="hc-zone-title"><div class="hc-zone-name">Weitere Räume</div><div class="hc-zone-sub">${hcEsc(sub)}</div></div></div>`;
  }
  const id = hcEsc(z.id);
  const controls = opts.controls === false ? "" : `
    <div class="hc-zone-actions">
      <button class="hc-modeswitch ${z.mode === "auto" ? "on" : ""} ${z.mode === "mixed" ? "mixed" : ""}" data-action="zone-mode" data-zone="${id}" data-mode="${z.mode === "auto" ? "manual" : "auto"}" title="${z.mode === "mixed" ? "Räume dieses Bereichs sind unterschiedlich eingestellt" : z.mode === "auto" ? "Automatik aktiv – klicken für Manuell" : "Manuell – klicken für Automatik"}"><i></i><span>${z.mode === "auto" ? "Auto" : z.mode === "mixed" ? "Gemischt" : "Manuell"}</span></button>
      ${opts.profile === false ? "" : `<select class="hc-select" data-zone-profile="${id}" title="Profil für alle Räume im Bereich">
        <option value="" ${z.profile === null ? "selected" : ""}>Profil: global</option>
        ${z.profile === "mixed" ? `<option value="__mixed" selected disabled>Profil: gemischt</option>` : ""}
        ${snap.profiles.map((p) => `<option value="${hcEsc(p.id)}" ${z.profile === p.id ? "selected" : ""}>${hcEsc(p.name)}</option>`).join("")}
      </select>`}
    </div>`;
  return `<div class="hc-zone-head" style="--hc-zone:${hcZoneColor(snap, z)}">
    <div class="hc-zone-ico"><ha-icon icon="${hcEsc(z.icon || "mdi:home-group")}"></ha-icon></div>
    <div class="hc-zone-title"><div class="hc-zone-name">${hcEsc(z.name)}</div><div class="hc-zone-sub">${hcEsc(sub)}</div></div>
    ${controls}
  </div>`;
}

/** Zones and rooms in one responsive grid: a Bereich spans as many columns as it has rooms (as far as they fit). */
function hcZonesHtml(snap, groups, opts = {}) {
  const tile = (r) => hcRoomTile(r, snap, { clickable: true, curve: opts.curve, compact: opts.compact, images: opts.images, hass: opts.hass, onImage: opts.onImage });
  const max = opts.columns && opts.columns !== "auto" ? `--maxcols:${Number(opts.columns)}` : "";
  return `<div class="hc-zwrap"><div class="hc-zones ${opts.stack ? "stack" : ""}" style="${max}">${groups.map((g) => {
    const n = Math.max(1, g.rooms.length);
    if (g.single) return `<section class="hc-zone single" style="--n:1">${tile(g.rooms[0])}</section>`;
    return `<section class="hc-zone" style="--n:${n};--hc-zone:${hcZoneColor(snap, g.zone)}">${hcZoneHead(g, snap, opts)}<div class="hc-rooms">${g.rooms.map(tile).join("")}</div></section>`;
  }).join("")}</div></div>`;
}

/** Heizen / Kühlen / Automatisch. */
function hcSeasonSeg(snap) {
  if (snap.settings.operation !== "heat_cool") return "";
  const s = snap.settings.season || "heat";
  const b = (id, icon, label) => `<button class="${s === id ? `on ${id}` : ""}" data-action="season" data-season="${id}"><ha-icon icon="${icon}"></ha-icon>${label}</button>`;
  return `<div class="hc-seg season">${b("heat", "mdi:fire", "Heizen")}${b("cool", "mdi:snowflake", "Kühlen")}${b("auto", "mdi:sun-snowflake-variant", "Auto")}</div>`;
}

/** Compact status bar: logo, state, key figures, Automatik/Manuell, profile, season. */
function hcHeroHtml(snap, hass, rooms, opts = {}) {
  const manual = snap.global_mode === "manual";
  const cool = snap.season === "cool";
  const out = opts.outdoor === false ? null : hcOutdoor(hass, opts.outdoorEntity ?? snap.settings.outdoor_entity);
  const avgIn = hcAvg(rooms.map((r) => r.current));
  const heating = rooms.filter((r) => (cool ? r.cooling : r.heating)).length;
  const windows = rooms.filter((r) => r.windowOpen).length;
  const profile = snap.profiles.find((p) => p.id === snap.active_profile);
  const title = opts.title ?? "Heating Captain";
  const pres = snap.presence || {};
  const kpi = (icon, color, v, unit, l, tip = "") => `<div class="hc-kpi" style="--hc-kpi:${color}" ${tip ? `title="${hcEsc(tip)}"` : ""}><ha-icon icon="${icon}"></ha-icon><div><div class="v">${v}${unit ? `<small> ${unit}</small>` : ""}</div><div class="l">${l}</div></div></div>`;
  const kpis = [];
  if (out) kpis.push(kpi(hcEsc(out.icon), hcColor(out.temp), hcFmt(out.temp), hcEsc(out.unit), `Außen · ${hcEsc(out.label)}`, out.name));
  kpis.push(kpi("mdi:home-thermometer-outline", hcColor(avgIn), hcFmt(avgIn), "°C", "Ø innen"));
  kpis.push(kpi(cool ? "mdi:snowflake" : heating ? "mdi:fire" : "mdi:fire-off", heating ? (cool ? "#3b82f6" : "var(--hc-heat)") : "var(--secondary-text-color)", heating, `/ ${rooms.length}`, cool ? "Räume kühlen" : "Räume heizen"));
  if (windows) kpis.push(kpi("mdi:window-open-variant", "#0ea5e9", windows, "", windows === 1 ? "Fenster offen" : "Fenster offen"));
  if (pres.enabled) {
    const home = (pres.persons || []).filter((p) => p.near).length;
    kpis.push(kpi(pres.away ? "mdi:home-export-outline" : "mdi:home-account", pres.away ? "var(--hc-manual)" : "#22c55e", home, `/ ${(pres.persons || []).length}`, pres.away ? "Niemand zu Hause" : "zu Hause"));
  }
  const profSel = opts.profiles === false ? "" : `<select class="hc-select" data-global-profile title="Aktives Profil">${snap.profiles.map((p) => `<option value="${hcEsc(p.id)}" ${p.id === snap.active_profile ? "selected" : ""}>${hcEsc(p.name)}</option>`).join("")}</select>`;
  return `
  <div class="hc-hero ${manual ? "manual" : ""} ${cool ? "cool" : ""}">
    <div class="hc-hero-title">
      <div class="hc-badge-ico ${manual ? "" : "logo"}">${manual ? `<ha-icon icon="mdi:hand-back-right"></ha-icon>` : hcLogo(28)}</div>
      <div><h2>${hcEsc(title)}</h2><div class="hc-hero-sub">${manual ? "Manuell – es werden keine Temperaturen gesendet" : cool ? "Kühlbetrieb" : `Automatik · Profil „${hcEsc(hcT(profile?.name || ""))}“`}</div></div>
    </div>
    <div class="hc-kpis">${kpis.join("")}</div>
    ${opts.controls === false ? "" : `<div class="hc-hero-controls">${hcSeasonSeg(snap)}${hcModeSeg(snap)}${profSel}</div>`}
  </div>`;
}

/** Anwesenheit: who is home. */
function hcPresenceHtml(snap) {
  const p = snap.presence || {};
  if (!p.enabled) return "";
  const s = snap.settings;
  return `<div class="hc-strip-card"><ha-icon icon="${p.away ? "mdi:home-export-outline" : "mdi:home-account"}"></ha-icon>
    <b>${p.away ? "Niemand zu Hause – Heizung abgesenkt" : p.pending ? "Alle weg – Absenkung startet gleich" : "Jemand ist zu Hause"}</b>
    ${(p.persons || []).map((x) => `<span class="hc-person ${x.near ? "home" : ""}"><ha-icon icon="${x.near ? "mdi:account-check" : "mdi:account-arrow-right"}"></ha-icon><span data-notr>${hcEsc(x.name)}</span>${x.distance != null && !x.near ? ` <small data-notr>${hcFmt(x.distance)} km</small>` : ""}</span>`).join("")}
    <span class="hc-grow"></span><small>${p.away ? `max. ${hcFmt(s.presence_temp)} °C` : ""}</small></div>`;
}

/* ---------------------------------------------------------------- water flow */

/** Is warm (or cold) water flowing to this thermostat? */
function hcDemand(t, hass) {
  const st = hass?.states?.[t.entity_id];
  const a = st?.attributes || {};
  if (t.valve_entity) {
    const v = hass?.states?.[t.valve_entity];
    if (v) {
      const raw = String(v.state).toLowerCase();
      if (["on", "open", "opening", "true"].includes(raw)) return { active: true, level: null, source: "valve" };
      if (["off", "closed", "closing", "false"].includes(raw)) return { active: false, level: 0, source: "valve" };
      let n = Number(v.state);
      if (!Number.isNaN(n)) {
        if (n <= 1 && v.attributes?.unit_of_measurement !== "%") n *= 100;
        return { active: n > 1, level: Math.round(n), source: "valve" };
      }
    }
  }
  for (const k of ["valve_position", "level", "valve", "heating_level"]) {
    if (typeof a[k] === "number") { const n = a[k] <= 1 ? a[k] * 100 : a[k]; return { active: n > 1, level: Math.round(n), source: "attr" }; }
  }
  if (a.hvac_action) return { active: a.hvac_action === "heating" || a.hvac_action === "cooling", level: null, source: "action", cooling: a.hvac_action === "cooling" };
  if (st && a.temperature != null && a.current_temperature != null && st.state !== "off") {
    const cool = st.state === "cool";
    const need = cool ? a.current_temperature - a.temperature : a.temperature - a.current_temperature;
    return { active: need > 0.2, level: null, source: "estimate", cooling: cool };
  }
  return { active: false, level: null, source: "none" };
}

function hcNum(hass, id) {
  const st = id && hass?.states?.[id];
  if (!st) return null;
  const n = Number(st.state);
  return Number.isNaN(n) ? (["on", "heat", "heating", "cool", "cooling"].includes(String(st.state).toLowerCase()) ? st.state : null) : n;
}

/** Heizungsarten and which components each one shows ("yes" = typical, "opt" = optional). */
const HC_HEATING_TYPES = [
  { id: "heatpump", name: "Wärmepumpe", icon: "mdi:heat-pump-outline" },
  { id: "gas", name: "Gasheizung", icon: "mdi:fire" },
  { id: "district", name: "Fernwärme", icon: "mdi:transmission-tower-import" },
];
const HC_ALL = { heatpump: "opt", gas: "opt", district: "opt" };
/* group: gen = Wärmeerzeugung, hyd = Hydraulik, dhw = Warmwasser, safe = Sicherheit.
 * stat: shown as figure above the water-flow scheme. range: plausible values when changing it. */
const HC_COMPONENTS = [
  { id: "compressor", name: "Verdichter", icon: "mdi:fan", kind: "state", group: "gen", stat: true, types: { heatpump: "yes" } },
  { id: "burner", name: "Brennerstatus", icon: "mdi:fire-circle", kind: "state", group: "gen", stat: true, types: { gas: "yes" } },
  { id: "flame", name: "Flamme / Brennerleistung", icon: "mdi:fire", kind: "value", group: "gen", stat: true, types: { gas: "yes" } },
  { id: "mode", name: "Betriebsart", icon: "mdi:cog-transfer-outline", kind: "state", group: "gen", types: HC_ALL },
  { id: "curve_slope", name: "Heizkurve: Steilheit", icon: "mdi:chart-bell-curve-cumulative", kind: "value", group: "gen", stat: true, range: [0.1, 4], critical: true, types: { heatpump: "yes", gas: "yes", district: "opt" } },
  { id: "curve_level", name: "Heizkurve: Niveau", icon: "mdi:arrow-up-down", kind: "value", group: "gen", stat: true, range: [-15, 15], critical: true, types: { heatpump: "yes", gas: "yes", district: "opt" } },
  { id: "supply_min", name: "Min. Vorlauftemperatur", icon: "mdi:thermometer-chevron-down", kind: "value", group: "gen", range: [10, 50], critical: true, types: HC_ALL },
  { id: "supply_max", name: "Max. Vorlauftemperatur", icon: "mdi:thermometer-chevron-up", kind: "value", group: "gen", range: [25, 80], critical: true, types: HC_ALL },
  { id: "heat_limit", name: "Heizgrenze", icon: "mdi:thermometer-lines", kind: "value", group: "gen", range: [5, 25], critical: true, types: HC_ALL },
  { id: "exchanger", name: "Wärmetauscher", icon: "mdi:swap-horizontal-bold", kind: "value", group: "gen", stat: true, types: { heatpump: "opt", gas: "opt", district: "yes" } },
  { id: "pump", name: "Umwälzpumpe", icon: "mdi:pump", kind: "state", group: "hyd", stat: true, types: { heatpump: "yes", gas: "yes", district: "yes" } },
  { id: "pump_speed", name: "Pumpendrehzahl", icon: "mdi:speedometer", kind: "value", group: "hyd", range: [0, 100], critical: true, types: HC_ALL },
  { id: "volume_flow", name: "Volumenstrom", icon: "mdi:waves-arrow-right", kind: "value", group: "hyd", types: HC_ALL },
  { id: "mixer", name: "Mischerstellung", icon: "mdi:valve", kind: "value", group: "hyd", types: HC_ALL },
  { id: "buffer", name: "Pufferspeicher", icon: "mdi:storage-tank-outline", kind: "value", group: "hyd", stat: true, types: HC_ALL },
  { id: "dhw", name: "Warmwasser", icon: "mdi:water-boiler", kind: "value", group: "dhw", stat: true, types: HC_ALL },
  { id: "dhw_target", name: "Warmwasser-Soll", icon: "mdi:water-thermometer", kind: "value", group: "dhw", range: [35, 65], critical: true, types: HC_ALL },
  { id: "circulation", name: "Zirkulationspumpe", icon: "mdi:sync", kind: "state", group: "dhw", types: HC_ALL },
  { id: "legionella", name: "Legionellenprogramm", icon: "mdi:bacteria-outline", kind: "state", group: "dhw", types: HC_ALL },
  { id: "pressure", name: "Anlagendruck", icon: "mdi:gauge", kind: "value", group: "safe", types: HC_ALL },
  { id: "fault", name: "Störmeldung", icon: "mdi:alert-octagon-outline", kind: "state", group: "safe", alarm: true, types: HC_ALL },
  { id: "overtemp", name: "Übertemperatur", icon: "mdi:thermometer-alert", kind: "state", group: "safe", alarm: true, types: HC_ALL },
  { id: "frost", name: "Frostschutz", icon: "mdi:snowflake-alert", kind: "state", group: "safe", types: HC_ALL },
];
const HC_GROUPS = [["gen", "Wärmeerzeugung", "mdi:fire"], ["hyd", "Hydraulik", "mdi:pipe"], ["dhw", "Warmwasser", "mdi:water-boiler"], ["safe", "Sicherheit", "mdi:shield-check-outline"]];
const HC_OUTDOOR_NEED = { heatpump: "yes", gas: "opt", district: "opt" };
const hcHeatingType = (snap) => HC_HEATING_TYPES.find((t) => t.id === snap.settings.flow_heating_type) || HC_HEATING_TYPES[0];
/** Components that apply to the current Heizungsart and have an entity. */
function hcComponents(snap) {
  const type = hcHeatingType(snap).id;
  const map = snap.settings.flow_components || {};
  return HC_COMPONENTS.filter((c) => c.types[type] && map[c.id]).map((c) => ({ ...c, entity: map[c.id] }));
}
function hcIsOn(hass, id) {
  const st = id && hass?.states?.[id];
  if (!st) return null;
  const v = String(st.state).toLowerCase();
  if (["on", "true", "heat", "heating", "running", "an", "ein", "active", "open", "cool", "cooling"].includes(v)) return true;
  const n = Number(st.state);
  if (!Number.isNaN(n)) return n > 0;
  return false;
}
/** Supply temperature from a heating curve (typical formula used by many controllers). */
function hcCurveSupply(slope, level, outdoor, room = 20) {
  const dar = outdoor - room;
  return room + level - slope * dar * (1.4347 + 0.021 * dar + 247.9e-6 * dar * dar);
}

/** A sensor's value with unit (climate/water_heater: target or current temperature). */
function hcEntityValue(hass, id, which = "state") {
  const st = id && hass?.states?.[id];
  if (!st) return null;
  const a = st.attributes || {};
  const isClimate = /^(climate|water_heater)\./.test(id);
  let raw = st.state, unit = a.unit_of_measurement || "";
  if (isClimate) { raw = which === "current" ? a.current_temperature : a.temperature; unit = "°C"; }
  const n = Number(raw);
  if (raw === null || raw === undefined || raw === "" || ["unavailable", "unknown"].includes(String(raw))) return { text: "–", num: null, unit: "", name: a.friendly_name || id };
  if (Number.isNaN(n)) return { text: String(raw), num: null, unit: "", name: a.friendly_name || id };
  const d = Math.abs(n) >= 100 ? 0 : 1;
  return { text: hcFmt(n, d), num: n, unit, name: a.friendly_name || id };
}

/** Figures shown above the water-flow scheme. */
function hcFlowStats(snap, hass) {
  const s = snap.settings;
  const cool = snap.season === "cool";
  const out = [];
  const add = (icon, color, label, v, tip) => { if (v) out.push(`<div class="hc-kpi" style="--hc-kpi:${color}" title="${hcEsc(tip || v.name || "")}"><ha-icon icon="${icon}"></ha-icon><div><div class="v">${hcEsc(v.text)}${v.unit ? `<small> ${hcEsc(v.unit)}</small>` : ""}</div><div class="l">${label}</div></div></div>`); };
  const o = hcOutdoor(hass, s.flow_outdoor_entity || s.outdoor_entity);
  if (o) add(o.icon, hcColor(o.temp), "Außen", { text: hcFmt(o.temp), unit: o.unit, name: o.name });
  add("mdi:target", "#8b5cf6", "Soll", hcEntityValue(hass, s.flow_target_entity, "target"));
  add("mdi:thermometer", "#14b8a6", "Ist", hcEntityValue(hass, s.flow_current_entity, "current"));
  const sup = hcEntityValue(hass, s.flow_supply_entity), ret = hcEntityValue(hass, s.flow_return_entity);
  add("mdi:arrow-up-bold-circle-outline", cool ? "#3b82f6" : "#ef4444", "Vorlauf", sup);
  add("mdi:arrow-down-bold-circle-outline", cool ? "#06b6d4" : "#3b82f6", "Rücklauf", ret);
  if (sup?.num != null && ret?.num != null) add("mdi:delta", "#f59e0b", "Spreizung", { text: hcFmt(Math.abs(sup.num - ret.num)), unit: "K", name: "Vorlauf − Rücklauf" });
  add("mdi:lightning-bolt", "#eab308", "Leistung", hcEntityValue(hass, s.flow_power_entity));
  add("mdi:heat-wave", "#f97316", "Wärmemenge", hcEntityValue(hass, s.flow_heat_entity));
  const comps = hcComponents(snap);
  for (const c of comps) {
    if (!c.stat || c.id === "curve_slope" || c.id === "curve_level") continue;
    if (c.kind === "state") { const on = hcIsOn(hass, c.entity); add(c.icon, on ? "#22c55e" : "var(--secondary-text-color)", c.name, { text: on == null ? "–" : on ? "läuft" : "aus", unit: "", name: hass?.states?.[c.entity]?.attributes?.friendly_name || c.entity }); }
    else add(c.icon, { flame: "#f97316", exchanger: "#a855f7", buffer: "#ef4444", dhw: "#0ea5e9" }[c.id] || "#64748b", c.name, hcEntityValue(hass, c.entity));
  }
  const slope = comps.find((c) => c.id === "curve_slope"), level = comps.find((c) => c.id === "curve_level");
  if (slope || level) {
    const sv = slope ? hcEntityValue(hass, slope.entity) : null, lv = level ? hcEntityValue(hass, level.entity) : null;
    const parts = [sv?.num != null ? `${hcFmt(sv.num, 1)}` : null, lv?.num != null ? `${lv.num > 0 ? "+" : ""}${hcFmt(lv.num, 0)}` : null].filter(Boolean);
    const curve = sv?.num != null && o?.temp != null ? hcCurveSupply(sv.num, lv?.num || 0, o.temp) : null;
    add("mdi:chart-bell-curve-cumulative", "#8b5cf6", "Heizkurve", { text: parts.join(" / ") || "–", unit: "", name: "Steilheit / Niveau" });
    if (curve != null) add("mdi:thermometer-chevron-up", "#ef4444", "Soll-Vorlauf (Heizkurve)", { text: hcFmt(curve), unit: "°C", name: "Steilheit / Niveau" });
  }
  const et = s.flow_energy_type || "power";
  add({ power: "mdi:transmission-tower", gas: "mdi:fire", oil: "mdi:barrel" }[et], { power: "#0ea5e9", gas: "#f59e0b", oil: "#78716c" }[et], { power: "Stromverbrauch", gas: "Gasverbrauch", oil: "Ölverbrauch" }[et], hcEntityValue(hass, s.flow_energy_entity));
  return out.length ? `<div class="hc-kpis hc-flowstats">${out.join("")}</div>` : "";
}

/** Hydraulic scheme: heat source → supply/return manifold → a heating loop per room, with moving water. */
function hcFlowSvg(snap, hass, opts = {}) {
  const s = snap.settings;
  const rooms = hcRooms(snap, hass);
  const cool = snap.season === "cool";
  const items = rooms.map((r) => {
    const d = r.thermostats.map((t) => hcDemand(t, hass));
    const lv = d.map((x) => x.level).filter((x) => x != null);
    return { r, active: d.some((x) => x.active), level: lv.length ? Math.max(...lv) : null, estimate: d.every((x) => x.source === "estimate" || x.source === "none") };
  });
  const sup = hcNum(hass, s.flow_supply_entity), ret = hcNum(hass, s.flow_return_entity), src = hcNum(hass, s.flow_source_entity);
  const srcSt = s.flow_source_entity ? hass?.states?.[s.flow_source_entity] : null;
  const anyActive = items.some((i) => i.active);
  const htype = hcHeatingType(snap).id;
  const comp = Object.fromEntries(hcComponents(snap).map((c) => [c.id, c.entity]));
  const gen = htype === "heatpump" ? comp.compressor : htype === "gas" ? comp.burner : null;
  const genOn = gen ? hcIsOn(hass, gen) : null;
  const running = genOn != null ? genOn : srcSt ? (typeof src === "number" ? src > 0 : ["on", "heat", "heating", "cool", "cooling", "true"].includes(String(srcSt.state).toLowerCase())) : anyActive;
  const pumpOn = comp.pump ? hcIsOn(hass, comp.pump) : null;
  const tanks = ["buffer", "dhw"].filter((k) => comp[k]);
  const per = Math.max(1, Math.min(items.length || 1, opts.perRow || 6));
  const rows = Math.max(1, Math.ceil(items.length / per));
  const left = 250, W = Math.max(640, left + per * 172 + 10), colW = (W - left - 10) / per, rowH = 230, top = 40, H = Math.max(top + rows * rowH, tanks.length ? top + 380 : 0);
  const hot = cool ? "#3b82f6" : "#ef4444", back = cool ? "#06b6d4" : "#3b82f6";
  const uid = Math.random().toString(36).slice(2, 7);
  const pipe = (d, color, on, cls = "") => `<path d="${d}" class="tube"/>${on ? `<path d="${d}" class="water ${cls}" stroke="${color}"/><path d="${d}" class="bubbles ${cls}"/>` : ""}`;
  let svg = `<defs><linearGradient id="hcg${uid}" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="${hot}"/><stop offset="1" stop-color="${back}"/></linearGradient>
    </defs>`;
  // risers from the source to every row
  const ySupOf = (row) => top + row * rowH, yRetOf = (row) => top + row * rowH + 22;
  const lastSup = ySupOf(rows - 1), lastRet = yRetOf(rows - 1);
  let back1 = "", front = "";
  back1 += pipe(`M206 ${yRetOf(0)} L${left - 30} ${yRetOf(0)}${rows > 1 ? ` M${left - 30} ${yRetOf(0)} L${left - 30} ${lastRet}` : ""}`, back, anyActive, "rev");
  front += pipe(`M206 ${ySupOf(0)} L${left - 14} ${ySupOf(0)}${rows > 1 ? ` M${left - 14} ${ySupOf(0)} L${left - 14} ${lastSup}` : ""}`, hot, anyActive);
  for (let row = 0; row < rows; row++) {
    const ySup = ySupOf(row), yRet = yRetOf(row);
    const slice = items.slice(row * per, row * per + per);
    const xEnd = left + (slice.length - 1) * colW + colW / 2 + Math.min(colW - 12, 168) / 2 - 22;
    const rowOn = slice.some((i) => i.active);
    back1 += pipe(`M${left - 30} ${yRet} L${xEnd} ${yRet}`, back, rowOn, "rev");
    front += pipe(`M${left - 14} ${ySup} L${xEnd} ${ySup}`, hot, rowOn);
    slice.forEach((it, i) => {
      const cx = left + i * colW + colW / 2;
      const on = it.active;
      const bw = Math.min(colW - 12, 168), bx = cx - bw / 2, by = ySup + 50, bh = 166;
      const st = it.r;
      const speed = it.level != null ? Math.max(0.35, 1.6 - it.level / 80) : 0.8;
      // supply drop → heating loop (serpentine) → return rise
      const lx1 = bx + 22, lx2 = bx + bw - 22, yt = by + 16, yb = by + 70, runs = 6;
      let loop = `M${lx1} ${by}`;
      for (let k = 0; k < runs; k++) {
        const x = lx1 + (k * (lx2 - lx1)) / (runs - 1);
        const down = k % 2 === 0;
        if (k) loop += ` L${x} ${down ? yt : yb}`;
        loop += ` L${x} ${k === runs - 1 ? by : down ? yb : yt}`;
      }
      const label = on ? (it.level != null ? `Ventil ${it.level} %` : it.estimate ? "fließt (geschätzt)" : "fließt") : it.level != null ? "Ventil zu" : "kein Durchfluss";
      front += `<g class="room ${on ? "on" : ""}" data-room="${hcEsc(st.key)}" style="--c:${hot};--spd:${speed}s">
        <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="16" class="box"/>
        ${pipe(`M${lx1} ${ySup} L${lx1} ${by}`, hot, on)}
        <path d="${loop}" class="tube thin"/>
        ${on ? `<path d="${loop}" class="water thin" stroke="url(#hcg${uid})"/><path d="${loop}" class="bubbles thin"/>` : ""}
        ${pipe(`M${lx2} ${by} L${lx2} ${yRet}`, back, on)}
        <circle cx="${lx1}" cy="${by}" r="6" class="valve ${on ? "open" : ""}"/>
        <text x="${cx}" y="${by + 100}" text-anchor="middle" class="t1" data-notr>${hcEsc(st.name.length > 17 ? st.name.slice(0, 16) + "…" : st.name)}</text>
        <text x="${cx}" y="${by + 128}" text-anchor="middle" class="t4">${hcFmt(st.current)}°<tspan class="t2" dx="4">→ ${hcFmt(st.setpoint)}°</tspan></text>
        <text x="${cx}" y="${by + 150}" text-anchor="middle" class="t2 st" style="${on ? `fill:${hot}` : ""}">${label}</text>
      </g>`;
    });
  }
  // heat source: fan (heat pump), flame (gas) or plate exchanger (district heating)
  const typeName = hcHeatingType(snap).name;
  const defaults = HC_HEATING_TYPES.map((t) => t.name);
  const name = s.flow_source_name && !defaults.includes(s.flow_source_name) ? s.flow_source_name : typeName;
  const genVal = htype === "gas" && comp.flame ? hcEntityValue(hass, comp.flame) : null;
  const srcTxt = srcSt ? (typeof src === "number" ? `${hcFmt(src, 0)} ${hcEsc(srcSt.attributes?.unit_of_measurement || "")}` : hcEsc(srcSt.state)) : running ? (cool ? "kühlt" : htype === "gas" ? "Brenner an" : htype === "heatpump" && gen ? "Verdichter läuft" : "heizt") : "Bereit";
  const sh = 230;
  const cy = top + 72;
  let art;
  if (htype === "gas") {
    const scale = genVal?.num != null ? 0.6 + Math.min(100, genVal.num) / 250 : 1;
    art = `<g class="burner" transform="translate(111 ${cy})"><circle r="38" class="fanring"/><g class="flame" style="transform:scale(${scale})"><path d="M0 26 C-20 26 -24 6 -12 -8 C-10 2 -4 4 -2 0 C-6 -14 2 -26 8 -30 C6 -16 22 -8 18 10 C16 22 8 26 0 26 Z"/><path class="core" d="M0 24 C-8 24 -10 14 -4 6 C-2 12 2 12 4 8 C10 14 8 24 0 24 Z"/></g></g>`;
  } else if (htype === "district") {
    art = `<g class="hx" transform="translate(111 ${cy})"><rect x="-34" y="-34" width="68" height="68" rx="10" class="fanring"/>${[-20, -8, 4, 16].map((x, i) => `<rect x="${x}" y="-24" width="6" height="48" rx="2" class="plate ${i % 2 ? "b" : "a"}"/>`).join("")}</g>
      <path d="M2 ${cy - 22} L72 ${cy - 22}" class="tube"/>${running ? `<path d="M2 ${cy - 22} L72 ${cy - 22}" class="water" stroke="#b91c1c"/><path d="M2 ${cy - 22} L72 ${cy - 22}" class="bubbles"/>` : ""}
      <path d="M72 ${cy + 22} L2 ${cy + 22}" class="tube"/>${running ? `<path d="M72 ${cy + 22} L2 ${cy + 22}" class="water" stroke="#7c3aed"/><path d="M72 ${cy + 22} L2 ${cy + 22}" class="bubbles"/>` : ""}`;
  } else {
    art = `<g class="fan" transform="translate(111 ${cy})"><circle r="38" class="fanring"/><g class="blades"><path d="M0 -30 C14 -26 14 -8 0 0 Z"/><path d="M0 -30 C14 -26 14 -8 0 0 Z" transform="rotate(120)"/><path d="M0 -30 C14 -26 14 -8 0 0 Z" transform="rotate(240)"/></g><circle r="5" class="hub"/></g>`;
  }
  front += `<g class="src ${running ? "run" : ""} ${htype}" style="--c:${hot}">
    <rect x="16" y="${top - 24}" width="190" height="${sh}" rx="20" class="box"/>
    <text x="111" y="${top + 10}" text-anchor="middle" class="t1" ${name !== typeName ? "data-notr" : ""}>${hcEsc(name)}</text>
    ${art}
    <text x="111" y="${top + 134}" text-anchor="middle" class="t2"><tspan ${srcSt && !gen ? "data-notr" : ""}>${srcTxt}</tspan>${genVal?.num != null ? `<tspan data-notr> · ${hcFmt(genVal.num, 0)} %</tspan>` : ""}</text>
    ${sup != null && typeof sup === "number" ? `<text x="111" y="${top + 158}" text-anchor="middle" class="t3" style="fill:${hot}">▲ ${hcFmt(sup)}°</text>` : ""}
    ${ret != null && typeof ret === "number" ? `<text x="111" y="${top + 178}" text-anchor="middle" class="t3" style="fill:${back}">▼ ${hcFmt(ret)}°</text>` : ""}
  </g>`;
  // circulation pump on the supply line
  if (comp.pump) {
    const px = 228, py = ySupOf(0);
    front += `<g class="pump ${pumpOn ? "on" : ""}" transform="translate(${px} ${py})"><circle r="13" class="pumpc"/><path d="M-6 -7 L8 0 L-6 7 Z" class="pumpt"/><title>Umwälzpumpe</title></g>`;
  }
  // buffer and hot-water tanks below the source
  tanks.forEach((k, i) => {
    const v = hcEntityValue(hass, comp[k]);
    const x = 16 + i * 100, y = top + 222, w = 90, h = 110;
    const fill = v?.num != null ? Math.max(0.1, Math.min(1, (v.num - 15) / 50)) : 0.5;
    const c = k === "dhw" ? "#0ea5e9" : "#ef4444";
    front += `<g class="tank"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="20" class="box"/>
      <rect x="${x + 6}" y="${y + 6 + (h - 12) * (1 - fill)}" width="${w - 12}" height="${(h - 12) * fill}" rx="14" fill="${c}" opacity=".18"/>
      <text x="${x + w / 2}" y="${y + 30}" text-anchor="middle" class="t2">${k === "dhw" ? "Warmwasser" : "Puffer"}</text>
      <text x="${x + w / 2}" y="${y + 66}" text-anchor="middle" class="t4" style="fill:${c}">${v?.num != null ? `${hcFmt(v.num)}°` : hcEsc(v?.text || "–")}</text></g>`;
  });
  return `<svg class="hc-flow" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMin meet">${svg}${back1}${front}</svg>`;
}

/* ---------------------------------------------------------------- layout */

/** Every element the dashboard can show, in a sensible default order. */
function hcLayoutCatalog(snap, hass) {
  const rooms = hcRooms(snap, hass);
  const zoned = new Set((snap.zones || []).flatMap((z) => z.areas));
  const list = [
    { id: "hero", icon: "mdi:view-dashboard-outline", name: "Kopfbereich (Status, Automatik/Manuell, Profil)" },
    { id: "presence", icon: "mdi:home-account", name: "Anwesenheit" },
    { id: "floors", icon: "mdi:home-city-outline", name: "Etagen-Auswahl" },
  ];
  for (const z of snap.zones || []) if (rooms.some((r) => z.areas.includes(r.key))) list.push({ id: `zone:${z.id}`, icon: z.icon || "mdi:home-group", name: z.name, zone: z });
  if (rooms.some((r) => !zoned.has(r.key))) list.push({ id: "rest", icon: "mdi:home-outline", name: "Weitere Räume" });
  list.push({ id: "flow", icon: "mdi:pipe", name: "Wasserfluss" });
  for (const r of rooms) list.push({ id: `room:${r.key}`, icon: r.icon, name: r.name, single: true });
  return list;
}

function hcDefaultLayout(snap, hass) {
  return hcLayoutCatalog(snap, hass).filter((i) => !i.single && i.id !== "flow" && i.id !== "floors" && (i.id !== "presence" || snap.presence?.enabled)).map((i) => i.id);
}

/** Render the dashboard as configured in Heating Captain (Dashboard tab). */
function hcLayoutHtml(snap, hass, opts = {}) {
  const d = snap.settings.dashboard || {};
  const items = (d.items && d.items.length ? d.items : hcDefaultLayout(snap, hass));
  const hidden = new Set(d.hidden_rooms || []);
  let rooms = hcRooms(snap, hass).filter((r) => !hidden.has(r.key));
  const all = rooms;
  if (opts.floor) rooms = rooms.filter((r) => (opts.floor === "_none" ? !r.floor : r.floor === opts.floor));
  const zoned = new Set((snap.zones || []).flatMap((z) => z.areas));
  const look = { curve: d.show_curve !== false, compact: !!d.compact, columns: d.columns || "auto", stack: d.zones_side_by_side === false, hass, images: opts.images, onImage: opts.onImage };
  const out = [];
  let groups = [];
  const flush = () => { if (groups.length) out.push(hcZonesHtml(snap, groups, look)); groups = []; };
  for (const id of items) {
    if (id.startsWith("zone:") || id === "rest") {
      const z = id === "rest" ? null : (snap.zones || []).find((x) => x.id === id.slice(5));
      if (id !== "rest" && !z) continue;
      const zr = rooms.filter((r) => (z ? z.areas.includes(r.key) : !zoned.has(r.key)));
      if (zr.length) groups.push({ zone: z, rooms: zr });
      continue;
    }
    if (id.startsWith("room:")) {
      const r = rooms.find((x) => x.key === id.slice(5));
      if (r) groups.push({ zone: null, rooms: [r], single: true });
      continue;
    }
    flush();
    if (id === "hero") out.push(hcHeroHtml(snap, hass, all, { title: opts.title || "Heizung" }));
    else if (id === "presence") out.push(hcPresenceHtml(snap));
    else if (id === "floors") out.push(hcFloorChips(snap, all, opts.floor || ""));
    else if (id === "flow") out.push(`<div class="hc-flowcard">${hcFlowStats(snap, hass)}${hcFlowSvg(snap, hass, { perRow: opts.flowPerRow })}</div>`);
  }
  flush();
  return out.filter(Boolean).join("");
}

/**
 * +/- on a room tile. Thermostats like Homematic IP need a few seconds until their new setpoint
 * comes back to Home Assistant. So the tile shows the new value at once, counts further clicks
 * from it and sends only the final value once the clicks stop.
 */
const HC_PENDING = new Map(); // room key -> { value, until, timer }
const HC_TEMP_DEBOUNCE_MS = 800;
const HC_PENDING_HOLD_MS = 20000;

function hcPendingSetpoint(key, states) {
  const p = HC_PENDING.get(key);
  if (!p) return null;
  if (Date.now() > p.until) { HC_PENDING.delete(key); return null; }
  if (!p.timer && states.length && states.every((s) => Number(s.attributes.temperature) === p.value)) {
    HC_PENDING.delete(key); // every thermostat reports the new value
    return null;
  }
  return p.value;
}

function hcTempClick(el, hass, snap) {
  const key = el.dataset.room;
  const therms = snap.thermostats.filter((t) => (t.area_id || "_none") === key && t.enabled);
  const states = therms.map((t) => hass.states[t.entity_id]).filter((st) => st && st.attributes.temperature != null);
  if (!states.length) return null;
  const lo = Math.max(...states.map((st) => Number(st.attributes.min_temp ?? 5)));
  const hi = Math.min(...states.map((st) => Number(st.attributes.max_temp ?? 30)));
  const prev = HC_PENDING.get(key);
  const base = prev && Date.now() <= prev.until ? prev.value : hcAvg(states.map((st) => st.attributes.temperature));
  const value = Math.max(lo, Math.min(hi, Math.round((Number(base) + Number(el.dataset.delta)) * 2) / 2));
  if (prev?.timer) { clearTimeout(prev.timer); prev.done?.(null); }
  const entry = { value, until: Date.now() + HC_PENDING_HOLD_MS, timer: null };
  HC_PENDING.set(key, entry);
  const shown = el.closest(".hc-target")?.querySelector("[data-setpoint]");
  if (shown) { shown.textContent = `${hcFmt(value)}°`; shown.classList.add("pending"); }
  return new Promise((resolve, reject) => {
    entry.done = resolve; // a newer click takes over: this one is finished
    entry.timer = setTimeout(async () => {
      entry.timer = null;
      entry.until = Date.now() + HC_PENDING_HOLD_MS;
      try {
        await Promise.all(states.map((st) => hass.callService("climate", "set_temperature", { entity_id: st.entity_id, temperature: value })));
        resolve(null);
      } catch (err) {
        if (HC_PENDING.get(key) === entry) HC_PENDING.delete(key);
        reject(err);
      }
    }, HC_TEMP_DEBOUNCE_MS);
  });
}

/** Shared actions (mode toggles, +/-) used by card and panel. */
async function hcHandleAction(el, hass, snap) {
  const action = el.dataset.action;
  if (action === "global-mode") {
    return hass.callWS({ type: `${HC_DOMAIN}/set_global_mode`, mode: el.dataset.mode });
  }
  if (action === "profile") {
    return hass.callWS({ type: `${HC_DOMAIN}/set_active_profile`, profile_id: el.dataset.profile });
  }
  if (action === "room-mode") {
    const area = el.dataset.room === "_none" ? null : el.dataset.room;
    return hass.callWS({ type: `${HC_DOMAIN}/set_room_mode`, area_id: area, mode: el.dataset.mode });
  }
  if (action === "season") {
    return hass.callWS({ type: `${HC_DOMAIN}/set_season`, season: el.dataset.season });
  }
  if (action === "zone-mode") {
    return hass.callWS({ type: `${HC_DOMAIN}/set_zone_mode`, zone_id: el.dataset.zone, mode: el.dataset.mode });
  }
  if (action === "temp") return hcTempClick(el, hass, snap);
  return null;
}

/** Change handler for <select data-zone-profile>. */
function hcHandleChange(el, hass) {
  if (el.dataset.globalProfile !== undefined) {
    return hass.callWS({ type: `${HC_DOMAIN}/set_active_profile`, profile_id: el.value });
  }
  if (el.dataset.zoneProfile !== undefined) {
    return hass.callWS({ type: `${HC_DOMAIN}/set_zone_profile`, zone_id: el.dataset.zoneProfile, profile_id: el.value || null });
  }
  return null;
}

function hcModeSeg(snap) {
  const manual = snap.global_mode === "manual";
  return `<div class="hc-seg">
    <button class="${!manual ? "on" : ""}" data-action="global-mode" data-mode="auto"><ha-icon icon="mdi:calendar-clock"></ha-icon>Automatik</button>
    <button class="${manual ? "on manual" : ""}" data-action="global-mode" data-mode="manual"><ha-icon icon="mdi:hand-back-right"></ha-icon>Manuell</button>
  </div>`;
}

function hcProfileChips(snap) {
  return `<div class="hc-profiles">${snap.profiles
    .map((p) => `<button class="hc-chip ${p.id === snap.active_profile ? "on" : ""}" data-action="profile" data-profile="${hcEsc(p.id)}"><ha-icon icon="${hcEsc(p.icon || "mdi:thermometer")}"></ha-icon>${hcEsc(p.name)}</button>`)
    .join("")}</div>`;
}

/** Compact header (kept for backwards compatibility). */
function hcHeaderHtml(snap, opts = {}) {
  return `<div class="hc-header">${hcModeSeg(snap)}${opts.profiles === false ? "" : hcProfileChips(snap)}</div>`;
}

/** Etagen-Filter (only floors that have rooms with thermostats). */
function hcFloorChips(snap, rooms, current) {
  const used = (snap.floors || []).filter((f) => rooms.some((r) => r.floor === f.floor_id));
  if (!used.length) return "";
  const none = rooms.some((r) => !r.floor);
  const chip = (id, icon, label, n) => `<button class="hc-chip ${current === id ? "on" : ""}" data-floor-filter="${hcEsc(id)}"><ha-icon icon="${hcEsc(icon)}"></ha-icon>${hcEsc(label)}<span class="n">${n}</span></button>`;
  return `<div class="hc-floors">${chip("", "mdi:home-city-outline", "Alle Etagen", rooms.length)}${used
    .map((f) => chip(f.floor_id, f.icon || "mdi:home-floor-" + (f.level ?? "g"), f.name, rooms.filter((r) => r.floor === f.floor_id).length))
    .join("")}${none ? chip("_none", "mdi:help-circle-outline", "Ohne Etage", rooms.filter((r) => !r.floor).length) : ""}</div>`;
}

window.HeatingCaptain = Object.assign(window.HeatingCaptain || {}, {
  DOMAIN: HC_DOMAIN, DAYS: HC_DAYS, DAY_LABELS: HC_DAY_LABELS, DAY_NAMES: HC_DAY_NAMES,
  esc: hcEsc, min: hcMin, time: hcTime, fmt: hcFmt, dayKey: hcDayKey, color: hcColor, avg: hcAvg,
  daySegments: hcDaySegments, stripSvg: hcStripSvg, rooms: hcRooms, roomTile: hcRoomTile, zoneHead: hcZoneHead,
  zoneGroups: hcZoneGroups, floorChips: hcFloorChips, zoneColor: hcZoneColor, outdoor: hcOutdoor, outdoorCandidates: hcOutdoorCandidates,
  zonesHtml: hcZonesHtml, seasonSeg: hcSeasonSeg, presenceHtml: hcPresenceHtml, demand: hcDemand, flowSvg: hcFlowSvg, flowStats: hcFlowStats, entityValue: hcEntityValue, HEATING_TYPES: HC_HEATING_TYPES, COMPONENTS: HC_COMPONENTS, GROUPS: HC_GROUPS, components: (snap) => hcComponents(snap), isOn: hcIsOn, OUTDOOR_NEED: HC_OUTDOOR_NEED, heatingType: hcHeatingType, curveSupply: hcCurveSupply,
  layoutCatalog: hcLayoutCatalog, defaultLayout: hcDefaultLayout, layoutHtml: hcLayoutHtml,
  headerHtml: hcHeaderHtml, heroHtml: hcHeroHtml, handleAction: hcHandleAction, handleChange: hcHandleChange,
  nextText: hcNextText, SHARED_CSS: HC_SHARED_CSS, WEATHER: HC_WEATHER,
  modeSeg: hcModeSeg, theme: hcTheme, applyColors: hcApplyColors, roomArt: hcRoomArt, imageUrl: hcImageUrl, roomIcon: hcRoomIcon, ring: hcRing, spark: hcSpark, smoothPath: hcSmoothPath, PALETTE: HC_PALETTE,
  t: hcT, translate: hcTranslate, setLang: hcSetLang, logo: hcLogo, lang: () => HC_LANG,
  collectMissing: (on = true) => (HC_MISSING = on ? new Set() : null), missing: () => HC_MISSING,
});

class HeatingCaptainCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._snap = null;
    this._error = null;
    this._raf = null;
    this._lastRender = 0;
  }

  setConfig(config) {
    this._config = { show_header: true, show_curve: true, show_outdoor: true, group_zones: true, compact: false, columns: "auto", areas: [], ...config };
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._connect();
    // Live values: re-render at most every 3 s.
    if (Date.now() - this._lastRender > 3000) this._schedule();
  }

  connectedCallback() {
    this._stopAppearance = observeAppearance(() => this.setAttribute("data-hc-theme", hcTheme(this._snap)));
    if (this._hass && !this._unsub) this._connect();
    this._timer = setInterval(() => this._load(), 60000);
  }

  disconnectedCallback() {
    this._stopAppearance?.();
    clearInterval(this._timer);
    if (this._unsub) this._unsub.then((u) => u && u()).catch(() => {});
    this._unsub = null;
  }

  async _connect() {
    if (!this._hass || this._unsub) return;
    await this._load();
    this._unsub = this._hass.connection
      .subscribeMessage((snap) => { this._snap = snap; this._schedule(); }, { type: `${HC_DOMAIN}/subscribe` })
      .catch(() => null);
  }

  async _load() {
    if (!this._hass) return;
    try {
      this._snap = await this._hass.callWS({ type: `${HC_DOMAIN}/get` });
      this._error = null;
    } catch (err) {
      this._error = err?.message || "Heating Captain ist nicht eingerichtet.";
    }
    this._schedule();
  }

  _schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = null; this._render(); });
  }

  getCardSize() { return 6; }
  getGridOptions() { return { columns: 12, min_columns: 6 }; }

  static getConfigForm() {
    return {
      schema: [
        { name: "title", selector: { text: {} } },
        { name: "areas", selector: { area: { multiple: true } } },
        { name: "zone", selector: { text: {} } },
        { name: "floor", selector: { floor: {} } },
        { name: "outdoor_entity", selector: { entity: { filter: [{ domain: "weather" }, { domain: "sensor", device_class: "temperature" }] } } },
        {
          type: "grid", name: "", schema: [
            { name: "show_header", selector: { boolean: {} } },
            { name: "show_outdoor", selector: { boolean: {} } },
            { name: "group_zones", selector: { boolean: {} } },
            { name: "show_floors", selector: { boolean: {} } },
            { name: "show_curve", selector: { boolean: {} } },
            { name: "compact", selector: { boolean: {} } },
          ],
        },
        { name: "columns", selector: { select: { mode: "dropdown", options: [
          { value: "auto", label: hcT("Automatisch") }, { value: "1", label: "1" }, { value: "2", label: "2" }, { value: "3", label: "3" },
        ] } } },
      ],
      computeLabel: (s) => hcT({
        title: "Titel", areas: "Nur bestimmte Räume (leer = Aufbau aus Heating Captain → Dashboard)", zone: "Nur ein Bereich (ID oder Name, z. B. Kinderbereich)", floor: "Nur eine Etage",
        outdoor_entity: "Außentemperatur (leer = aus den Heating-Captain-Einstellungen)", show_header: "Kopfbereich mit Automatik/Manuell und Profilen",
        show_outdoor: "Außentemperatur zeigen", group_zones: "Nach Bereichen gruppieren", show_floors: "Etagen-Auswahl zeigen", show_curve: "Heizkurve von heute zeigen",
        compact: "Kompakte Kacheln", columns: "Spalten",
      }[s.name] || s.name),
    };
  }

  static getStubConfig() { return { title: "Heizung", show_header: true, show_curve: true, group_zones: true }; }

  _render() {
    if (!this._config) return;
    this._lastRender = Date.now();
    hcSetLang(this._snap, this._hass);
    const c = this._config;
    let body;
    if (this._error) body = `<div class="hc-empty">${hcEsc(this._error)}</div>`;
    else if (!this._snap) body = `<div class="hc-empty">${hcT("Lade …")}</div>`;
    else {
      const snap = this._snap;
      const filtered = c.zone || c.floor || (c.areas && c.areas.length) || c.layout === false;
      if (!filtered) {
        // Layout from Heating Captain → Dashboard (elements, order, hidden rooms).
        body = `<div class="hc-stack">${hcLayoutHtml(snap, this._hass, { title: c.title, floor: this._floor || "", images: c.show_images !== false, onImage: () => this._render() }) || `<div class="hc-empty">${hcT("Keine Räume mit Thermostat.")}</div>`}</div>`;
      } else {
      let rooms = hcRooms(snap, this._hass, c.areas);
      let zoneFilter = null;
      if (c.zone) {
        zoneFilter = (snap.zones || []).find((z) => z.id === c.zone || z.name.toLowerCase() === String(c.zone).toLowerCase());
        rooms = zoneFilter ? rooms.filter((r) => zoneFilter.areas.includes(r.key)) : [];
      }
      if (c.floor) {
        const fl = (snap.floors || []).find((f) => f.floor_id === c.floor || f.name.toLowerCase() === String(c.floor).toLowerCase());
        rooms = fl ? rooms.filter((r) => r.floor === fl.floor_id) : [];
      }
      const allRooms = rooms;
      const floorBar = !c.floor && c.show_floors !== false ? hcFloorChips(snap, rooms, this._floor || "") : "";
      if (floorBar && this._floor) rooms = rooms.filter((r) => (this._floor === "_none" ? !r.floor : r.floor === this._floor));
      const look = { curve: c.show_curve, compact: c.compact, columns: c.columns, hass: this._hass, images: c.show_images !== false, onImage: () => this._render() };
      let grid;
      if (!rooms.length) grid = `<div class="hc-empty">${c.zone && !zoneFilter ? `Bereich „${hcEsc(c.zone)}“ nicht gefunden.` : "Keine Räume mit Thermostat."}</div>`;
      else if (zoneFilter) grid = hcZonesHtml(snap, [{ zone: zoneFilter, rooms }], look);
      else if (c.group_zones && (snap.zones || []).length) grid = hcZonesHtml(snap, hcZoneGroups(snap, rooms), look);
      else grid = hcZonesHtml(snap, [{ zone: null, rooms }], { ...look, controls: false });
      const hero = c.show_header
        ? hcHeroHtml(snap, this._hass, allRooms, { title: c.title || "Heizung", outdoor: c.show_outdoor, outdoorEntity: c.outdoor_entity || undefined })
        : (c.title ? `<div class="title">${hcLogo(24)}<span data-notr>${hcEsc(c.title)}</span></div>` : "");
      body = `<div class="hc-stack">${hero}${floorBar}${grid}</div>`;
      }
    }
    this.setAttribute("data-hc-theme", hcTheme(this._snap));
    hcApplyColors(this, this._snap);
    this.shadowRoot.innerHTML = `
      <style>${HC_SHARED_CSS}
        ha-card { padding: 0; background: transparent; border: 0; box-shadow: none; }
        :host([data-hc-theme="anthracite"]) ha-card { display: block; padding: 12px; border-radius: 20px; color: var(--primary-text-color);
          background: radial-gradient(120% 80% at 100% 0%, #2a2e34 0%, transparent 55%), linear-gradient(160deg, #1d2024, #15171a); border: 1px solid rgba(255,255,255,.06); box-shadow: 0 10px 30px rgba(0,0,0,.25); }
        :host([data-hc-theme="light"]) ha-card {
          display: block; padding: 12px; border-radius: 20px; color: var(--primary-text-color);
          background: linear-gradient(145deg,#fffefa,#f7f4ed); border: 1px solid var(--hc-line);
          box-shadow: 0 5px 16px #67450b0d;
        }
        :host([data-hc-card]) ha-card { background: var(--hcu-card); color: var(--primary-text-color); }
        :host([data-hc-bg]:not([data-hc-card])) ha-card { background: var(--hcu-bg); }
        .title { font-size: 18px; font-weight: 600; margin: 2px; display: flex; align-items: center; gap: 8px; }
        .hc-empty { padding: 12px; }
      </style>
      <ha-card>${body}</ha-card>`;
    hcTranslate(this.shadowRoot);
    const card = this.shadowRoot.querySelector("ha-card");
    card.onclick = (ev) => this._click(ev);
    card.onchange = (ev) => this._change(ev);
  }

  async _change(ev) {
    const el = ev.composedPath()[0];
    try { await hcHandleChange(el, this._hass); } catch (err) { this._toast(err?.message || String(err)); }
  }

  async _click(ev) {
    const path = ev.composedPath();
    if (path.some((n) => n.tagName === "SELECT")) return;
    const ff = path.find((n) => n.dataset && n.dataset.floorFilter !== undefined);
    if (ff) { this._floor = ff.dataset.floorFilter; this._render(); return; }
    const btn = path.find((n) => n.dataset && n.dataset.action);
    if (btn) {
      ev.stopPropagation();
      try { await hcHandleAction(btn, this._hass, this._snap); } catch (err) { this._toast(err?.message || String(err)); }
      return;
    }
    const tile = path.find((n) => n.classList && n.classList.contains("hc-room"));
    if (tile && this._snap) {
      const therm = this._snap.thermostats.find((t) => (t.area_id || "_none") === tile.dataset.room);
      if (therm) this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: therm.entity_id }, bubbles: true, composed: true }));
    }
  }

  _toast(message) {
    this.dispatchEvent(new CustomEvent("hass-notification", { detail: { message }, bubbles: true, composed: true }));
  }
}

if (!customElements.get("heating-captain-card")) customElements.define("heating-captain-card", HeatingCaptainCard);

hcSetLang(null, null);
window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === "heating-captain-card")) {
  window.customCards.push({
    type: "heating-captain-card",
    name: "Heating Captain",
    description: hcT("Übersicht aller Räume nach Bereichen, mit Außentemperatur, Ist-/Solltemperatur, Heizkurve und Automatik/Manuell."),
    preview: true,
  });
}
