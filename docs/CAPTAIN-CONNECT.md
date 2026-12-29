# Captain Connect 3.0 in Heating Captain

## Urlaub zu Hause (ab 1.11.0)

Mit `connect_holiday_week` (anfangs aus) gilt bei Urlaub zu Hause von Montag bis Freitag der Plan vom Samstag. Gelesen wird der Block `house`: `base` von 3D Captain oder `mode` `vacation_home` von Shutter Captain ab 4.13.0, das dafür bei mindestens einem Rollladen die Details freigeben muss. Meldet 3D Captain `away` oder `vacation_away`, gilt der normale Plan. Das Profil `urlaub` und der gespeicherte Zeitplan bleiben unberührt, der Testmodus pausiert die Funktion.

## Urlaub mit Rückkehr (ab 1.10.0)

3D Captain ab 1.40.0 kann im Block `house` von 3.1 das optionale Feld `until`
senden: die Rückkehr in UTC. Hat Heating Captain diesen Urlaub übernommen, heizt
es rechtzeitig vor und sendet `until` zurück, dazu `start`: ab wann es
voraussichtlich heizt, auf 15 Minuten abgerundet. Ziel ist die wärmste geplante
Temperatur im Umkreis von zwei Stunden um die Rückkehr. Die Vorlaufzeit kommt aus
den gelernten Aufheizraten mit 50 Prozent Reserve und einer Stunde Zuschlag. Ohne
gelernte Werte gelten 0,5 °C je Stunde, bei Fußbodenheizung 0,25 °C je Stunde.
Mehr als 48 Stunden sind es nie. Ältere Versionen überlesen die Felder, die
Version bleibt 3.1.

## Erweiterung der thermischen Schnittstelle – Bestandsanalyse

Der Vergleich mit dem lokalen Shutter Captain 4.3.0 zeigt zwei Formate für 3.0.
operations.climate prüft temp, target, cool und optional eco, studio.linked prüft
cool sowie optionale Zahlen für temp, target, outdoor und load. Diese Aufrufe
bleiben bestehen. studio.room_outlook liefert nur bei optisch und technisch
geeigneten Fenstern eine Sonnenprognose. Der Adapter in Shutters connect.py
erwartet connected und benannte Teilwerte mit observed_at. Der erste lokale
Heating-Entwurf liefert ready und flache Stichproben mit measured_at.

Geplant ist ein explizit freizugebendes thermisches Format neben diesem Entwurf.
Die bisherige Zeitplanung in logic.py, Regeln in rules.py und die Dienste in
services.yaml bleiben maßgeblich. Der Hub besitzt bereits Lernreihen, Fenster,
Overrides, Heizkreise und einen begrenzten Solarabschlag. Es fehlen eine Trennung
von Plan und Rückmeldung im Adapter, Sensoren für Leistung und Energie je Kreis,
validierte Partnerdaten und ein befehlsfreier Test der Connect-Optimierung.
Die Erweiterung verwendet den bestehenden Store, das Admin-Settings-WebSocket
und den Connect-Reiter. Die anderen Projekte bleiben unverändert.

## Bestandsaufnahme vor dem Umbau

Die lokale Entwicklungsversion 1.4.0 registriert über __init__.py einen HeatingHub
als runtime_data. Der Hub verwaltet Zeitpläne, Freigaben, Geräte und Schutzregeln
im HA Store v1. Er bewertet Änderungen und Minutenintervalle. Die Dienste set_mode,
set_profile und refresh sowie die WebSocket-Befehle bleiben die Steuerwege.
Die Plattformen select, switch und sensor und das Panel nutzen denselben Hub.
get und subscribe liefern rollenabhängige Ansichten über den Dispatcher.
Das Panel hat bereits einen eigenen Connect-Reiter und eine optionale Dashboard-Kachel.
Die lokale Diagnose in connect.py ergänzt die Auswertung in insights.py.

Öffentlich bestehen captain_profile, captain_rooms, captain_climate,
captain_energy und captain_connections_status. Der Hub liest bei Shutter Captain
optional captain_connections, captain_outlook und captain_vacation. Diese Wege
arbeiten mit Entitäten und einzelnen Funktionsfreigaben. Es fehlen eine generische
Partnererkennung, ein versionierter Raumvertrag und gemeinsame Änderungsereignisse.
ha_area nutzt die Entität vor dem Gerät, area_of erlaubt eine lokale Zuordnung.
Konflikte sind bisher in der Connect-Ansicht nicht erkennbar.

## Geplante Änderungen

1. Einen separaten Leseadapter am bestehenden Hub ergänzen. Die Freigabe
   connect_v3 bleibt auch bei bestehenden Kopplungen zunächst aus.
2. Registrierte Räume, Etagen und Quellen auflösen, Konflikte sichtbar machen
   und optionale Partner über ihre öffentlichen Adapter prüfen.
3. Änderungen bündeln und ausschließlich Metadaten über den Event Bus senden.
   Partnerdaten dienen hier nur der Diagnose. Keine neuen Heizentscheidungen.
4. Die vorhandene WebSocket-Ansicht und den Connect-Reiter zweisprachig erweitern.
   Verträge, Beispiele, Kompatibilität, Entzug und Fehlerfälle lokal testen.

## Thermisches Format und Migration

Unter **Einstellungen → Captain Connect** zuerst die lokale Kopplung, dann **Raumdaten für
Connect 3.0 freigeben** und für Shutter 4.3 zusätzlich **Thermische Daten für
Shutter 4.3** einschalten. Das erweiterte Format ist wegen der zusätzlichen
Informationen nach einem Update aus. Ohne diese dritte Freigabe bleibt der
flache Entwurf aktiv. Shutter 4.3 kann dessen Status ready nicht interpretieren.
Die beiden älteren Methoden bleiben in beiden Fällen auf dem Hub erhalten.
Ein laufender Store v1 benötigt keine Umschreibung. Sämtliche neuen Schalter
starten mit false. Heizkreise erhalten optionale Schlüssel power und energy.

Mit connect_thermal wird get_snapshot() auf die benannten Messwerte von
Shutter umgestellt. Bestehende reine Heating-Leser können vorher auf
get_snapshot_flat(area_id=None) wechseln. Der Adapter ergänzt config_entry_id
am Manifest und Snapshot und meldet connected bei Freigabe. Ein Raum enthält
pro Capability eine Liste mit jeweils einer source und benannten Feldern.
Jeder Teilwert enthält value, unit, kind, quality und observed_at. Der Adapter
nutzt last_reported, ersatzweise last_updated. Nach 60 Minuten wird der Wert
null mit Qualität stale. Die Uhrzeit des Snapshot-Abrufs ist generated_at.
Bei abgeleiteten oder geplanten Werten ist observed_at die Berechnungszeit.

| Gruppe | Inhalt je Quelle |
| --- | --- |
| room.temperature | temperature als Gerätemessung |
| heating.target | planned als Zeitplan ohne Offset bzw. Kühlsoll, reported als Rückmeldung, deviation als Ist minus Rückmeldung in K |
| heating.demand | heating und cooling als abgeleiteter Bedarf, heating_active und cooling_active aus hvac_action, shade und solar_gain als Empfehlungen |
| heating.control | automatic, mode, profile, boost, eco, reason, test |
| room.climate | humidity, outdoor, valve |
| window.state | opened pro contact_id und Thermostat |
| building.mode | Optional presence als Hausanwesenheit, vacation und comfort ohne Personendaten |
| heating.circuit | circuit_type, supply, return, spread, flow, valve, power und energy pro circuit_id |

Die Heizkreise werden einem freigegebenen Bereich zugeordnet. Ein angegebener
Thermostat muss ebenfalls für diesen Bereich freigegeben sein. Die Spreizung
erfordert zwei gültige Messungen in derselben Einheit. Leistung und Energie
stammen aus den im Heizkreis eingetragenen Sensoren. Ein kumulativer Zähler
bleibt ein Zählerstand. Die Legacy-Angabe load entspricht gewichteten
Öffnungsminuten und ist kein Energiemesswert.

## Partnerdaten und Freigaben

Die Tabellen in [partner_data.py](../custom_components/heating_captain/partner_data.py)
legen für jeden Anbieter die erlaubten Felder und Einheiten fest. Nur gültige
Beobachtungen werden im Adminbereich angezeigt. Mehrdeutige Felder werden für
das Modell ausgelassen. Partnerdaten werden nicht als eigene Messwerte erneut
veröffentlicht. Aktualisierungsereignisse starten keine Gerätesteuerung.

- Shutter 4.3 liefert über shutter.state den tatsächlichen Zustand und die
  Position. Über captain_connections kommen die expliziten Zuordnungen,
  über captain_outlook die Sonnenprognose und Tagesminuten für Beschattung,
  Sonnengewinn und Nacht. Über captain_vacation bleibt der bisherige
  Urlaubsmodus optional. Die Felder tilt, window_id, shade, sun_protection
  und night_shade sind für spätere Lieferanten vorbereitet. Aus einer
  geschlossenen Position folgt kein bekannter Beschattungsgrund.
- connect_geometry liest room.geometry und window.geometry aus captain_3d.
  Flächen werden in m², Höhe in m, Volumen in m³ und Azimut in Grad erwartet.
  material, insulation, flooring, radiator_position, floor_zones und adjacent
  sind beschreibende Textfelder. Sie erzeugen keine impliziten U-Werte.
- connect_light akzeptiert room.occupancy, lighting.state, energy.consumption
  und mit connect_modes auch building.mode. Belegung, Schlaf, Homeoffice,
  Komfort, Urlaub und Gebäudemodi bleiben Hinweise. Die Lichtenergie in kWh
  wird getrennt von der gemessenen Leistung in W angezeigt. Ausschließlich
  gemessene Leistung wird als potenzieller innerer Wärmegewinn angesetzt.
- connect_modes erlaubt die Ausgabe aggregierter Anwesenheit und gemeinsamer
  Profile. Es werden keine Personen-IDs, Entfernungen oder Positionen geteilt.

## Modell, Solaroptimierung und Testmodus

Die Ansicht gruppiert nach HA-Bereich und zeigt jedes Thermostat separat.
Die Temperaturentwicklung nutzt mindestens elf aktuelle Minutenpunkte.
Nach drei gültigen Heizintervallen liefert die Medianrate eine Aufheizzeit und
Minuten pro Kelvin als Näherung der Trägheit. Die Komfortabweichung ist
Ist minus Gerätesoll. Eine fehlende Raumhöhe wird nicht geschätzt.

Das Modell berechnet die Transmissionsverluste aus Netto-Außenwandfläche und
Fensterfläche mal dem jeweiligen U-Wert und der positiven Temperaturdifferenz.
Für den Wärmebedarf gilt die Solltemperatur als Bezug. Verfügbare Gewinne aus
Licht und Fensterfläche mal Einstrahlung auf die Fensterebene mal
Gesamtenergiedurchlassgrad werden abgezogen. Lüftung, Wärmebrücken und
Speichermassen sind nicht modelliert. Diese Werte sind Schätzungen und keine
normgerechte Heizlastberechnung. Sie verändern weder Heizkurve noch Vorlauf.

connect_solar begrenzt die bereits vorhandene vorausschauende Heizung.
Erforderlich sind die thermische Freigabe, 3D-Geometrie, Sonnenlernen,
aktuelle Daten, ein freigegebener Shutter mit bestätigter Kopplung, die lokale
Stundenprognose und geeignete Lernreihen. Bei mehreren zugeordneten Rollläden
müssen alle mindestens 75 Prozent geöffnet sein. Es muss genau eine eindeutige
Fensterausrichtung vorliegen. Die Sonne muss über dem Horizont und vor der
Fassade stehen. Im Heizbetrieb muss die Außentemperatur über 5 °C und unter
dem Soll liegen. Abschlag und Erholung werden durch die Lernraten begrenzt,
der bisherige Höchstwert von 0,5 °C bleibt bestehen. Vor der Anwendung werden
die Partnerdaten erneut abgefragt. Shutter entscheidet allein über Bewegungen.
Ein Partnerverlust verhindert weitere Abschläge bei der nächsten Auswertung.

connect_test unterdrückt die gegenseitigen Regelungseingriffe und lässt eine
Vorschau zu. Die normalen lokalen Zeitpläne, Regeln und Schutzfunktionen laufen
weiter. Der Testmodus ist keine Abschaltung der gesamten Heizung oder einer
eigenständigen Rollladenautomatik. Der Haken für Testmodus allein sendet keinen
Gerätebefehl.

## Bisheriges flaches Format

Unter **Einstellungen → Captain Connect** zuerst die bestehende lokale Kopplung aktivieren.
Für die neue Schnittstelle zusätzlich **Raumdaten für Connect 3.0 freigeben**
einschalten. Diese Freigabe gilt für alle aktivierten Thermostate mit gültigem
HA-Bereich. Sie ist keine individuelle Freigabe für einzelne Empfänger.
Der Schalter ist für die Rolle Heating-Captain-Administrator verfügbar.
Die bisherige Kopplung bleibt separat nutzbar. Deren optionale Steuerfunktionen
sind in [der bisherigen Anleitung](../CAPTAIN-CONNECT.md) erklärt.

Die vorhandene Zusammenführung der Store-v1-Einstellungen ergänzt
`connect_v3: false`. Es ist keine Konvertierung gespeicherter Zuordnungen nötig.
Nur zwei ausdrücklich gesetzte boolesche Freigaben öffnen den Adapter.
Der Hauptschalter pausiert die Auswahl, die Unteroption bleibt gespeichert.
Für ein dauerhaftes Abschalten die Unteroption ausschalten. Beim Entzug liefert
der Adapter sofort leere Räume. Ein laufender Zeitplan bleibt unverändert.
Die reine Raumfreigabe löst ohne aktive erweiterte Optimierung keine Sollwertberechnung aus.

## Vertrag 3.0

Das [JSON-Schema](contracts/3.0/captain-connect.schema.json) definiert Manifest,
Snapshot und Event. Die [Testdaten](../tests/fixtures/connect/3.0) sind Beispiele
eines simulierten Partners. Beim Abspielen müssen ihre festen Zeitstempel auf
die aktuelle UTC-Zeit gesetzt werden. [contract_v3.py](../custom_components/heating_captain/contract_v3.py)
prüft zusätzlich Zeitfenster, Querverweise und eindeutige Bereichs-IDs.

Der Hub stellt nach erfolgreichem Setup synchrone, lokale Lesezugriffe bereit.
Im HA-Event-Loop dürfen diese weder blockieren noch Geräte steuern.

```python
for entry in hass.config_entries.async_loaded_entries("heating_captain"):
    adapter = getattr(entry.runtime_data, "captain_connect", None)
    if adapter is None:
        continue
    info = adapter.get_manifest()
    if info["connect_version"] == "3.0" and info["status"] == "ready":
        snapshot = adapter.get_snapshot(area_id="living")
```

Das Manifest beschreibt die unterstützten Felder unabhängig von der aktuellen
Geräteverfügbarkeit. Ohne Freigabe lautet der Status `permission_required`.
Ein Snapshot ohne Filter enthält alle freigegebenen Räume. Eine unbekannte
ID liefert eine leere Liste. Jeder Raum enthält pro Capability eine Liste
einzelner Quellen. Es wird kein Mittelwert über mehrere Thermostate gebildet.

| Capability | HA-Attribut | Bedeutung | Einheit |
| --- | --- | --- | --- |
| room.temperature | current_temperature | gemeldete Isttemperatur, measured | °C, °F oder K |
| heating.target | temperature | angeforderter Gerätesollwert, requested | °C, °F oder K |
| heating.demand | hvac_action | gemeldete aktive Heizung, measured | boolesch, unit null |

Die Heizaktivität beschreibt keinen berechneten Leistungsbedarf. Bei unbekannter
Aktion bleibt der Wert null. Der Vertrag erlaubt auch calculated und estimated.
Der Zeitstempel measured_at entspricht HA last_updated der Entität. HA liefert
hier keinen individuellen Messzeitpunkt pro Attribut. generated_at bezeichnet
den Abruf. Alle Zeitstempel sind ISO 8601 in UTC. Nach einer Stunde wird eine
Beobachtung als stale gekennzeichnet. Bei fehlenden, unbekannten oder nicht
endlichen Werten gelten null und unavailable. Alte Werte werden nie zur Regelung
aus einem 3.0-Snapshot herangezogen.

Die Quelle enthält die Domain und Config-Entry-ID des Anbieters, die HA-IDs
von Bereich und Etage sowie Entität, Registry-Eintrag und Gerät, soweit vorhanden.
Die Entitätszuordnung hat Vorrang vor der Gerätezuordnung. Eine gültige lokale
Abweichung gilt nur in Heating Captain. Die Diagnose nennt beide IDs.
Bei entfernter lokaler Zuordnung zu einem nicht mehr existierenden Bereich
wird die Quelle ausgelassen. Es gibt keine automatische Neuzuordnung anhand
eines Namens. Umbenannte Entitäten mit neuer entity_id benötigen wie bisher
eine Überprüfung und gegebenenfalls erneute Aktivierung.

## Ereignisse und Partner

`captain_connect_updated` enthält nur schema_version, source (Domain),
timestamp, area_ids, changed_capabilities und gegebenenfalls correlation_id
aus dem HA-Kontext. Mehrere Änderungen innerhalb einer Sekunde werden gebündelt.
Reine Zeitstempeländerungen sind kein Delta. Beim Entzug der Freigabe bedeutet
eine leere Bereichsliste, dass der gesamte vorherige Stand zu verwerfen ist.
Empfänger lesen neu. Eigene, fremde unbekannte und ungültige Ereignisse werden
ignoriert. Eingehende Messungen werden nicht als lokale Änderungen weitergesendet.
Beim Entladen werden Timer und Listener entfernt.

Die Suche prüft beim Start und spätestens im nächsten Minutenzyklus konfigurierte
Einträge. Sie nutzt ausschließlich öffentliche Adapter und die bekannten
Legacy-Lesemethoden. Ein installiertes Dateiverzeichnis ohne Config Entry
ist nicht erkennbar. Für die Anzeige ohne Eintrag sind shutter_captain,
captain_3d und light_captain als erwartete Domains hinterlegt. Weitere geladene
Adapter werden über ihre Domain erkannt. Ihre Capabilities sind nicht auf
Heizungswerte beschränkt. Snapshots und Ereignisse dürfen höchstens fünf Minuten
alt sein, mit 30 Sekunden Toleranz für abweichende Uhren.

| Anzeige | Bedingung |
| --- | --- |
| Nicht installiert | Kein Config Entry für die erwartete Domain |
| Nicht geladen | Eintrag vorhanden, Zustand ungleich loaded |
| Verbunden | Freigaben und gültiger 3.0-Abruf |
| Freigabe erforderlich | Freigabe fehlt oder Zugriff abgewiesen |
| Eingeschränkt kompatibel | Bisherige Schnittstelle, abweichende 2.x/3.x-Version oder Datenwarnung |
| Inkompatibel | Kein nutzbarer Adapter oder andere Hauptversion |
| Kommunikationsfehler | Ausnahme, ungültige Antwort oder veralteter Snapshot |

Eine abweichende Version führt zu keinem 3.0-Snapshot-Abruf. Die bestehende
Shutter-Kopplung bleibt unabhängig davon verfügbar. Der letzte Abruf bezeichnet
den letzten gültigen Manifestkontakt im laufenden Prozess. Ohne Manifest bleiben
Versionsnummer und Kontaktzeit unbekannt. Die WebSocket-Ansicht connect_network
ist auf die Administratorrolle in Heating Captain begrenzt. Sie überträgt
Diagnosecodes und Zuordnungen, keine Rohantworten, Ausnahmeinhalte oder
Benutzerlisten. Die 3.0-Schnittstelle setzt vertrauenswürdige lokale Integrationen
voraus. Sie ist keine Sicherheitsgrenze zwischen Python-Komponenten im HA-Prozess.

## Lokale Prüfung und offene Punkte

- `python -B -m unittest discover -s tests` bestand mit 40 Tests unter Python 3.12.
  Sie simulieren HA-Registries, Dienste, Event Bus und Partner. Geprüft wurden
  unter anderem Rollen, Freigabeentzug, Filter, alte APIs, Offlinefälle,
  Versionsabweichungen, manuelle Vorgaben und ausbleibende Befehle und Echos.
- `node --test tests/panel-settings.mjs` bestand einschließlich HTML-Escaping.
  Edge prüfte tests/solar-panel.html auf Deutsch und Englisch mit 320, 768
  und 1280 Pixeln sowie ausgeschalteter Freigabe.
- PowerShell Test-Json akzeptierte alle vier Fixtures und einen generierten thermischen Snapshot mit dem Schema und
  verwarf einen Wert null mit Qualität ok. Python-, JS- und JSON-Syntax sowie
  git diff --check wurden lokal geprüft.
- Ein zusätzlicher lokaler Test lud den tatsächlichen Shutter-Code 4.3.0
  mit simulierten HA-Registries. ConnectManager.inspect_partner und der
  Heating-Adapter meldeten mit vollständigen Sensordaten connected. Ohne
  Außen- und Ventilsensor meldete Shutter limited/offline. operations.climate
  und studio.linked konnten die Legacy-Daten lesen.
- Ein echter HA-Neustart und Live-Gerätetests stehen aus. 3D und Light wurden
  mit simulierten Anbietern geprüft. Ihre tatsächlichen Datennamen und
  Einheiten sind mit den Partnerprojekten abzugleichen.
  Es gab keine Installation, Veröffentlichung oder Änderung an Partnerprojekten.

## Ventilschutz und Captain Connect (1.9.0)

Während der Ventilschutz ein Ventil öffnet, steht das Thermostat kurz auf der
höchsten Temperatur. Partner sollen darauf nicht reagieren. Es gibt dafür keine
neuen Felder:

- heating.target meldet weiter die Solltemperatur von vor dem Lauf, in 3.0 und 3.1.
- Der Grund in 3.0 ist override, available und eligible sind falsch.
- captain_climate und captain_energy liefern None, die Empfehlung in 3.1 ist hold.
- Der Lauf zählt nicht für das Lernen der Heizdauer.

Schimmelwarnung und Sicherung werden nicht geteilt. Eine eingelesene Sicherung
setzt die Freigaben so, wie sie in der Datei stehen.
