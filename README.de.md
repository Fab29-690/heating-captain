# Heating Captain

[![Home Assistant Marketplace](https://img.shields.io/badge/Home%20Assistant-Marketplace-41BDF5.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Fab29-690&repository=heating-captain&category=integration)

**Wochenpläne, Profile, Automatisierungen und Energiestatistik für jedes Thermostat in Home Assistant –
alles in einem Seitenleisten-Panel, ohne YAML.**

Unter **Captain Connect** können Administratoren die [Raumfreigabe für Connect 3.0](docs/CAPTAIN-CONNECT.md) zusätzlich aktivieren.
Sie teilt Istwert, Sollwert und Heizaktivität aller aktivierten Thermostate mit gültigem Bereich lokal. Die Freigabe ist anfangs aus.

🇬🇧 [English version](README.md)

### ▶️ Erklärvideo (2 Min.)

<a href="https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-de.mp4"><img src="brand/icon@2x.png" width="96" alt="Erklärvideo abspielen" align="left"></a>

**[▶️ Erklärvideo ansehen (Deutsch)](https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-de.mp4)**<br>
🇬🇧 [Englische Version des Videos](https://github.com/Fab29-690/heating-captain/blob/main/docs/video/heating-captain-en.mp4)
<br clear="left">

## Funktionen

| | |
|---|---|
| **Dashboard** | Alle Räume auf einen Blick: Ist- und Solltemperatur, +/- Tasten, Modus, Fenster, Anwesenheit und Heizungsanlage. Anordnung und Reihenfolge sind anpassbar. |
| **Räume & Thermostate** | Jede `climate`-Entität funktioniert. Räume kommen aus deinen Home-Assistant-Bereichen und werden in Zonen gruppiert (Wohn-, Schlaf-, Kinderbereich – umbenennbar und erweiterbar). |
| **Zeitprogramme** | Wochenpläne je Raum mit bis zu 24 Schaltpunkten pro Tag, grafisch bearbeitet. Profile wie *Komfort*, *Homeoffice* und *Urlaub* schalten alle Pläne auf einmal um – global oder je Zone. |
| **Automatik / Manuell** | Je Raum, je Zone oder global. Änderungen direkt am Thermostat oder im Panel werden sofort übernommen; ein Raum auf Manuell wird in Ruhe gelassen. |
| **Fenster & Türen** | Auf Absenktemperatur absenken, Thermostat ausschalten, pausieren oder nur anzeigen – mit Verzögerung, je Zone überschreibbar. |
| **Anwesenheit** | Absenken, wenn niemand zu Hause ist, zurück zum Zeitplan, sobald jemand heimkommt (optional schon ab einer Entfernung). |
| **Heizen & Kühlen** | Nur Heizen oder Heizen und Kühlen, Saison manuell oder nach Außentemperatur. |
| **Heizungsanlage** | Wärmepumpe, Gas oder Fernwärme: Vor-/Rücklauf, Verdichter oder Brenner, Pumpe, Puffer, Warmwasser, Heizkurve, Druck und Störungen – mit deinen eigenen Sensoren. |
| **Heizkreise** | Fußbodenheizung und Heizkörper mit Durchfluss-, Vorlauf-, Rücklauf- und Ventilsensoren. |
| **Energie & Statistik** | Strom-, Gas-, Öl- und Wärmezähler, Preis je kWh (fest oder aus einer Entität), Tages- bis Jahresverbrauch, Kosten und COP. |
| **Automatisierungen** | Regel-Editor ohne Programmierung (z. B. *Temperatur unterschritten → Komfort*) und Aktionen für eigene Home-Assistant-Automationen. |
| **Meldungen** | Warnungen, Fehler und Ereignisse deiner Heizung, optional an einen Benachrichtigungsdienst. |
| **Schutz & Sicherung** | Schimmelwarnung je Raum mit Tipp zum Lüften, Ventilschutz im Sommer und eine Sicherung aller Einstellungen als Datei. Die beiden Schutzfunktionen sind zunächst aus. |
| **Karte** | Eine Lovelace-Karte (`custom:heating-captain-card`) für deine Dashboards. |

Oberfläche auf Deutsch, Englisch und Französisch, helles und dunkles Design.

Nichts ist auf ein bestimmtes Zuhause voreingestellt: Nach der Installation startet Heating Captain leer und
jede Installation wird im Panel individuell eingerichtet. Alle Einstellungen liegen im Speicher von Home Assistant.

## Installation

### Marketplace (empfohlen)

[![Im Marketplace öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=Fab29-690&repository=heating-captain&category=integration)

1. *Einstellungen → Marketplace*, nach **Heating Captain** suchen und öffnen (oder den Button oben nutzen).
2. *Installieren* klicken. Wenn Home Assistant einen Neustart verlangt, neu starten.
3. *Einstellungen → Geräte & Dienste → Integration hinzufügen → Heating Captain*.

### Manuell

1. `heating_captain.zip` aus dem [neuesten Release](https://github.com/Fab29-690/heating-captain/releases/latest) herunterladen.
2. Nach `config/custom_components/heating_captain/` entpacken.
3. Home Assistant neu starten und die Integration unter *Einstellungen → Geräte & Dienste* hinzufügen.

## Erste Schritte

1. **Heating Captain** in der Seitenleiste öffnen.
2. *Räume & Thermostate*: Thermostate den Räumen und Räume den Zonen zuordnen. Heating Captain startet im manuellen Modus. Aktiviere *Von Heating Captain steuern* für jedes gewünschte Thermostat. Auch später erkannte Thermostate sind zunächst deaktiviert.
3. *Zeitprogramme*: den Wochenplan jedes Profils anpassen.
4. *Einstellungen*: Außensensor, Fenster, Anwesenheit, Heizen/Kühlen und Sprache.
5. *Automatik* einschalten – Heating Captain sendet jetzt die geplanten Temperaturen an deine Thermostate.

## Entitäten und Dienste

- `switch` *Automatik* (global), je Raum und je Zone, dazu *Absenken bei Abwesenheit*.
- `select` *Profil* und *Betriebsart* (Heizen / Kühlen / Automatisch).
- `sensor` geplante Solltemperatur je Raum.
- Dienste `heating_captain.set_mode`, `heating_captain.set_profile` und `heating_captain.refresh`.

## Entfernen

Die Integration unter *Einstellungen → Geräte & Dienste* löschen. Ihre gespeicherten Einstellungen werden mit entfernt.

## Lizenz

[GNU General Public License v3.0](LICENSE)
