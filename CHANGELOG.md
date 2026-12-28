# Changelog

## 1.2.2

- Escape the profile icon in the key figure tiles of the panel.
- Create or remove the target temperature sensor as soon as a thermostat is enabled or disabled, without a manual reload.

## 1.2.1

This patch addresses the four items from the HACS review.

- Start new installations in manual mode and require explicit opt-in for every newly discovered thermostat.
- Escape entity names, units and thermostat input attributes in the panel.
- Restrict notification actions to `notify.*`, including previously stored settings.
- Limit the Home Assistant user list and area and floor changes to Home Assistant administrators.

## 1.2.0

Start page editor, windows & doors live.

- Design your own start page like in an editor: drag tiles into the main area or the side column,
  change their size, hide them or add new ones (key figures, notices and presence, rooms, heating
  circuits, quick access, temperature history, energy, weather, windows & doors, energy saving,
  system status, logo, notes and values from Home Assistant).
- Own heading and subtitle; header picture: house, flat, own photo or none.
- Design, colours and pictures moved to Settings → Dashboard.
- Windows & doors: open contacts are counted directly and a new tile shows which windows and doors
  are open right now.

## 1.1.0

New anthracite design.

- Modern dark anthracite look for the panel and the dashboard card (Settings → General → Design;
  "Like Home Assistant" keeps the previous look that follows your theme).
- New sidebar with logo, system status and last update; page header with weather, date and time.
- Redesigned dashboard: key figure tiles with 24 h sparklines (outside, supply temperature, heat
  pump power, energy today – or indoor temperature, heating rooms, windows and profile when no
  meters are set up), heating circuit gauges, temperature history (6 h / 24 h / 7 days), quick
  access with one-click Eco mode, weather forecast, energy comparison with yesterday and system
  status.
- Room tiles show a room icon and a picture (built-in room illustrations by default).
- Own pictures: upload a header picture and one picture per room (Settings → General → Pictures).
  Pictures are shrunk in the browser, stored in Home Assistant and only served to signed-in users.
- Own colours for background, cards, text and accent, with presets (Graphite, Slate, Light,
  Forest, Night blue). Stored centrally, so they apply to every user, in the panel and the card.
- Customisable statistics page: show or hide each key figure and chart, choose which rooms appear
  in "Indoor vs. outdoor temperature", and build your own line charts from any temperature, power,
  energy or other numeric sensor (6 h, 24 h, 48 h or 7 days).

## 1.0.0

First public release.

- Sidebar panel with dashboard, rooms & thermostats, heating system, heating circuits, schedules,
  energy & statistics, automations, messages and settings – no YAML needed.
- Weekly schedules per room with up to 24 switch points per day, profiles (Comfort, Home office,
  Holiday) and zones (living, sleeping, children's area).
- Automatic or manual per room, zone or globally; manual changes on the thermostat are respected
  immediately.
- Window/door contacts (lower, off, pause or display only), presence setback, boost, heating and
  cooling with seasonal switching.
- Heating system view (heat pump, gas, district heating), heating circuits, energy meters, prices
  and statistics.
- Rule editor without programming, messages with optional push notifications.
- Lovelace card, German, English and French user interface.
