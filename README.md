# Heating Captain

[![Home Assistant Marketplace](https://img.shields.io/badge/Home%20Assistant-Marketplace-41BDF5.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Fab29-690&repository=heating-captain&category=integration)
[![Validate](https://github.com/Fab29-690/heating-captain/actions/workflows/validate.yml/badge.svg)](https://github.com/Fab29-690/heating-captain/actions/workflows/validate.yml)

**Weekly schedules, profiles, automations and energy statistics for every thermostat in Home Assistant –
all in one sidebar panel, no YAML.**

Under **Captain Connect**, administrators can opt into [Connect 3.0 room sharing](docs/CAPTAIN-CONNECT.md).
This shares current temperature, setpoint and heating activity locally for every enabled thermostat assigned to a valid area. Sharing is off by default.

🇩🇪 [Deutsche Anleitung](README.de.md)

### ▶️ Explainer video (2 min)

<a href="https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-en.mp4"><img src="brand/icon@2x.png" width="96" alt="Play the explainer video" align="left"></a>

**[▶️ Watch the explainer video (English)](https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-en.mp4)**<br>
🇩🇪 [German version of the video](https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-de.mp4)
<br clear="left">

## Features

| | |
|---|---|
| **Dashboard** | All rooms at a glance: current and target temperature, +/- buttons, mode, windows, presence and the heating system. Layout and order can be customised. |
| **Rooms & thermostats** | Any `climate` entity works. Rooms come from your Home Assistant areas and are grouped into zones (living, sleeping, children's area – rename or add your own). |
| **Schedules** | Weekly schedules per room with up to 24 switch points per day, edited graphically. Profiles such as *Comfort*, *Home office* and *Holiday* switch all schedules at once – globally or per zone. |
| **Automatic / manual** | Per room, per zone or globally. Changes made directly on the thermostat or in the panel are taken over immediately; a room in manual mode is left alone. |
| **Windows & doors** | Lower to a setback temperature, switch the thermostat off, pause, or only display – with delay, overridable per zone. |
| **Presence** | Setback when nobody is home, back to the schedule when someone returns (optionally already within a distance from home). |
| **Heating & cooling** | Heating only or heating and cooling, season switched manually or by outdoor temperature. |
| **Heating system** | Heat pump, gas boiler or district heating: supply/return, compressor or burner, pump, buffer, hot water, heating curve, pressure and faults – using your own sensors. |
| **Heating circuits** | Underfloor and radiator circuits with flow, supply, return and valve sensors. |
| **Energy & statistics** | Electricity, gas, oil and heat meters, price per kWh (fixed or from an entity), daily to yearly consumption, costs and COP. |
| **Automations** | Rule editor without programming (e.g. *temperature below limit → Comfort*), plus actions for your own Home Assistant automations. |
| **Messages** | Warnings, errors and events of your heating, optionally sent to a notify service. |
| **Protection & backup** | Mould warning per room with an airing tip, valve protection in summer and a backup of all settings as a file. Both protections are off at first. |
| **Card** | A Lovelace card (`custom:heating-captain-card`) for your dashboards. |

German, English and French user interface, light and dark theme.

Nothing is preconfigured for a particular home: after installation Heating Captain starts empty and every
installation is set up individually in the panel. All settings are stored in Home Assistant's own storage.

## Installation

### Marketplace (recommended)

[![Open in the Marketplace](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Fab29-690&repository=heating-captain&category=integration)

1. *Settings → Marketplace*, search for **Heating Captain** and open it (or use the button above).
2. Click *Install*. If Home Assistant asks for a restart, restart it.
3. *Settings → Devices & services → Add integration → Heating Captain*.

### Manual

1. Download `heating_captain.zip` from the [latest release](https://github.com/Fab29-690/heating-captain/releases/latest).
2. Unpack it into `config/custom_components/heating_captain/`.
3. Restart Home Assistant and add the integration under *Settings → Devices & services*.

## Getting started

1. Open **Heating Captain** in the sidebar.
2. *Rooms & thermostats*: assign your thermostats to rooms and rooms to zones. Heating Captain starts in manual mode. Enable *Control with Heating Captain* for each thermostat you want to manage. Newly discovered thermostats also start disabled.
3. *Schedules*: adjust the weekly schedule of each profile.
4. *Settings*: outdoor sensor, windows, presence, heating/cooling and language.
5. Switch *Automatic* on – Heating Captain now sends the scheduled temperatures to your thermostats.

## Entities and services

- `switch` *Automatic* (global), one per room and one per zone, plus *Setback when away*.
- `select` *Profile* and *Operating mode* (heating / cooling / automatic).
- `sensor` scheduled target temperature per room.
- Services `heating_captain.set_mode`, `heating_captain.set_profile` and `heating_captain.refresh`.

## Removing

Delete the integration under *Settings → Devices & services*. Its stored settings are removed with it.

## License

[GNU General Public License v3.0](LICENSE)
