"""Constants for Heating Captain."""

from __future__ import annotations

DOMAIN = "heating_captain"
NAME = "Heating Captain"
VERSION = "1.11.1"

PANEL_URL = "heating-captain"
PANEL_ELEMENT = "heating-captain-panel"
STATIC_URL = "/heating_captain_static"

STORAGE_KEY = DOMAIN
STORAGE_VERSION = 1

SIGNAL_UPDATED = f"{DOMAIN}_updated"

MODE_AUTO = "auto"
MODE_MANUAL = "manual"
MODES = (MODE_AUTO, MODE_MANUAL)

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
MAX_POINTS_PER_DAY = 24

DEFAULT_SETTINGS = {
    "adaptive_preheat": False,
    "detect_airing": False,
    "captain_connect": False,
    "connect_v3": False,
    "connect_thermal": False,
    "connect_modes": False,
    "connect_geometry": False,
    "connect_light": False,
    "connect_test": False,
    "connect_solar": False,
    "connect_mode": "local",
    "connect_checks": False,
    "connect_weekly": False,
    "connect_journal": False,
    "connect_fallback": False,
    "connect_backup": "",
    "connect_predict": False,
    "connect_learn": False,
    "connect_dashboard": False,
    "connect_eco": False,
    "connect_vacation": False,
    # Holiday at home: Monday to Friday use the plan of Saturday
    "connect_holiday_week": False,
    "min_temp": 5.0,
    "max_temp": 30.0,
    "step": 0.5,
    # Switch the thermostat to "heat" (manual) so its own schedule does not interfere.
    "force_heat_mode": True,
    # When a room goes to Manuell: hand control back to the thermostat's own schedule.
    "restore_auto_on_manual": False,
    # Re-send the scheduled temperature every N minutes even without a switch point (0 = off).
    "resend_minutes": 0,
    # Entity for the outside temperature (weather.* or a temperature sensor), "" = none.
    "outdoor_entity": "",
    # UI language: "auto" (follow Home Assistant), "de", "en" or "fr".
    "language": "auto",
    # Design: "anthracite" (own dark look) or "ha" (follow the Home Assistant theme).
    "theme": "anthracite",
    "colors": {},
    "home": {},
    # Pictures in the room tiles (own picture or the built-in illustration).
    "room_images": True,
    # --- Heizen / Kühlen
    # "heat" = nur Heizen, "heat_cool" = Heizen und Kühlen möglich.
    "operation": "heat",
    # Current season when cooling is possible: "heat", "cool" or "auto" (by outdoor temperature).
    "season": "heat",
    "season_cool_above": 22.0,
    "season_heat_below": 16.0,
    # Cooling target for every thermostat that may cool (can be overridden per thermostat).
    "cool_temp": 24.0,
    # --- Fenster & Türen
    # "lower" = auf window_temp absenken, "off" = Thermostat aus, "pause" = Heating Captain sendet nichts,
    # "none" = Fenster werden nur angezeigt, es wird nichts geändert. Bereiche können das überschreiben.
    "window_action": "lower",
    "window_temp": 12.0,
    # Seconds a window must be open before reacting.
    "window_delay": 60,
    # --- Anwesenheit
    "presence_enabled": False,
    "presence_persons": [],
    # Heizen: höchstens diese Temperatur, wenn niemand zu Hause ist. Kühlen: mindestens presence_cool_temp.
    "presence_temp": 17.0,
    "presence_cool_temp": 28.0,
    # Minutes everyone must be away before lowering.
    "presence_delay": 15,
    # Back to the schedule as soon as someone is within this distance from home (km, 0 = only at home).
    "presence_return_km": 0.0,
    # --- Wasserfluss
    "flow_source_name": "Wärmepumpe",
    "flow_source_entity": "",
    "flow_supply_entity": "",
    "flow_return_entity": "",
    # Optional extras for the Wasserfluss page ('' = not shown; outdoor '' = general outdoor sensor).
    "flow_outdoor_entity": "",
    "flow_target_entity": "",
    "flow_current_entity": "",
    "flow_heat_entity": "",
    "flow_energy_entity": "",
    "flow_energy_type": "power",
    "flow_power_entity": "",
    # Heizungsart: decides which components the Wasserfluss page offers.
    "flow_heating_type": "heatpump",
    # Component -> entity (compressor, burner, flame, exchanger, pump, buffer, dhw, curve_slope, curve_level).
    "flow_components": {},
    # --- Temperaturprofile (Vorgabewerte für Zeitpläne, Boost usw.)
    "presets": {},
    # Default boost: temperature and duration in minutes.
    "boost_temp": 24.0,
    "boost_minutes": 60,
    # --- Heizkreise: [{id, name, area_id, type, thermostat, flow, supply, return, valve, radiator_temp}]
    "circuits": [],
    # --- Energie & Statistik (1.7)
    # Price per kWh of consumed energy (electricity, gas or oil), optional price entity (dynamic tariff).
    "energy_price": 0.0,
    "energy_price_entity": "",
    "energy_currency": "€",
    # Conversion to kWh when a meter counts m³ (gas) or litres (oil).
    "energy_gas_factor": 10.0,
    "energy_oil_factor": 10.0,
    # Further meters: [{id, name, kind (power|gas|oil|heat), entity, area_id}]
    "energy_meters": [],
    # --- Meldungen (1.8): notify service (e.g. notify.mobile_app_x) and which levels it gets.
    "notify_service": "",
    "notify_levels": ["error", "warn"],
    "notify_persistent": False,
    # --- Schutz (1.9)
    # Warn when a room stays so humid that mould can grow at the outer wall. Only reads and reports.
    "mould_warning": False,
    # Areas to watch, empty = every room with an active thermostat.
    "mould_rooms": [],
    "mould_building": "normal",
    # Open the chosen valves for a few minutes once a week outside the heating season.
    "valve_protect": False,
    "valve_protect_thermostats": [],
    "valve_protect_day": "sat",
    "valve_protect_time": "11:00",
    "valve_protect_minutes": 5,
    # First and last month, both included. May run over the turn of the year.
    "valve_protect_from": 5,
    "valve_protect_to": 9,
    # --- Dashboard: ordered list of visible items, rooms hidden inside zones, look.
    "dashboard": {},
    # --- Energie & Statistik: hidden key figures and charts, rooms in the indoor chart, own charts.
    "statistics": {},
}
# How well the coldest corner keeps the warmth of the room (temperature factor fRsi, 0.7 = minimum of DIN 4108-2).
MOULD_BUILDINGS = {"old": 0.6, "normal": 0.7, "new": 0.8}
STAT_KPIS = ("cons", "heat", "cop", "cost", "costheat", "compare")
STAT_CHARTS = ("bars", "climate", "flow", "gens", "rooms")
STAT_HOURS = (6, 24, 48, 168)
METER_KINDS = ("power", "gas", "oil", "heat")
PRESETS = {"komfort": 22.0, "normal": 20.5, "eco": 18.0, "nacht": 17.5, "away": 16.0, "frost": 7.0}
LANGUAGES = ("auto", "de", "en", "fr")
THEMES = ("anthracite", "ha")
OPERATIONS = ("heat", "heat_cool")
SEASONS = ("heat", "cool", "auto")
ENERGY_TYPES = ("power", "gas", "oil")
HEATING_TYPES = ("heatpump", "gas", "district")
FLOW_COMPONENTS = (
    "compressor", "burner", "flame", "exchanger", "pump", "buffer", "dhw", "curve_slope", "curve_level",
    # 1.6: Heizungsanlage – Wärmeerzeugung, Hydraulik, Warmwasser, Sicherheit
    "mode", "supply_min", "supply_max", "heat_limit",
    "pump_speed", "volume_flow", "mixer",
    "dhw_target", "circulation", "legionella",
    "pressure", "fault", "overtemp", "frost",
)
CIRCUIT_TYPES = ("floor", "radiator")
CIRCUIT_ENTITY_KEYS = ("thermostat", "flow", "supply", "return", "valve", "radiator_temp", "power", "energy")
PRESENCE_DOMAINS = ("person", "device_tracker", "binary_sensor", "input_boolean", "group", "zone", "sensor", "switch")
WINDOW_ACTIONS = ("lower", "off", "pause", "none")
DASHBOARD_FIXED_ITEMS = ("hero", "season", "presence", "floors", "flow", "rest")

# Zones ("Bereiche") group rooms. Rooms are pre-assigned by name on first start.
DEFAULT_ZONES = [
    {"id": "wohnbereich", "name": "Wohnbereich", "icon": "mdi:sofa-outline", "match": ("wohn", "kuche", "küche", "ess", "flur", "diele", "gast", "living", "lounge", "kitchen", "dining", "hall", "guest", "salon", "séjour", "sejour", "cuisine", "entrée", "entree")},
    {"id": "schlafbereich", "name": "Schlafbereich", "icon": "mdi:bed-outline", "match": ("schlaf", "bad", "ankleide", "bed", "bath", "dressing", "chambre", "salle de bain", "salle d'eau")},
    {"id": "kinderbereich", "name": "Kinderbereich", "icon": "mdi:teddy-bear", "match": ("kind", "spiel", "baby", "kid", "child", "nursery", "play", "enfant", "bébé", "bebe")},
]

# Names of the default profiles and zones in the Home Assistant language (German is the base).
DEFAULT_NAMES = {
    "en": {"komfort": "Comfort", "homeoffice": "Home office", "urlaub": "Holiday",
           "wohnbereich": "Living area", "schlafbereich": "Sleeping area", "kinderbereich": "Children's area"},
    "fr": {"komfort": "Confort", "homeoffice": "Télétravail", "urlaub": "Vacances",
           "wohnbereich": "Espace de vie", "schlafbereich": "Espace nuit", "kinderbereich": "Espace enfants"},
}

DEFAULT_PROFILES = [
    {"id": "komfort", "name": "Komfort", "icon": "mdi:sofa"},
    {"id": "homeoffice", "name": "Homeoffice", "icon": "mdi:laptop"},
    {"id": "urlaub", "name": "Urlaub", "icon": "mdi:airplane"},
]


def _p(time: str, temp: float) -> dict:
    return {"time": time, "temp": temp}


_WORKDAY = [_p("06:00", 21.0), _p("08:30", 19.0), _p("16:00", 21.0), _p("22:00", 17.0)]
_WEEKEND = [_p("07:30", 21.0), _p("23:00", 17.0)]
_HOMEOFFICE = [_p("06:30", 21.0), _p("22:00", 17.0)]
_AWAY = [_p("00:00", 16.0)]

DEFAULT_SCHEDULES = {
    "komfort": {d: (_WEEKEND if d in ("sat", "sun") else _WORKDAY) for d in DAYS},
    "homeoffice": {d: (_WEEKEND if d in ("sat", "sun") else _HOMEOFFICE) for d in DAYS},
    "urlaub": {d: _AWAY for d in DAYS},
}
FALLBACK_SCHEDULE = DEFAULT_SCHEDULES["komfort"]

# Own colours (1.1): stored centrally, so they apply to every user.
COLOR_KEYS = ("bg", "card", "text", "accent")

# Start page editor (1.2): widgets of the Heating Captain dashboard.
HOME_WIDGETS = ("connect", "contacts", "kpis", "notices", "rooms", "circuits", "quick", "trend", "weather", "saving", "status", "energy", "brand", "note", "entities")
