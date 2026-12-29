# Changelog

## 1.11.1

**Update from 1.2.2:** Rooms, schedules, profiles, zones, rules and settings are kept. Everything new, such as
Captain Connect, adaptive preheating, mould warning and valve protection, stays off until you switch it on. Restart Home Assistant after
the update and reload the page once with Ctrl+F5. The sections 1.3.0 to 1.11.1 below were not released separately.

- Sicherheit: Das Symbol eines Profils wird in den Kacheln der Übersicht jetzt sicher ausgegeben. Bisher konnte ein Benutzer mit der Administratorrolle in Heating Captain dort eigenen Code hinterlegen.
- Aktivierst du ein weiteres Thermostat in einem Raum oder eines ohne Raum, erscheint sein Sensor für die Solltemperatur sofort. Bisher war dafür ein Neustart nötig.
- Captain Connect: keine neuen oder geänderten Felder. Die gemeinsamen Dateien sind unverändert, die anderen Captains brauchen kein Update.

## 1.11.0

- **Urlaub zu Hause heizt wie am Wochenende**: Hast du frei und bist da, kann Montag bis Freitag der Plan vom Samstag gelten. So senkt die Heizung nicht ab, nur weil sonst Arbeitstag wäre. Es zählt „Urlaub zu Hause“ im Hausmodus von 3D Captain oder in Shutter Captain ab 4.13.0. Dein gespeicherter Zeitplan bleibt unverändert. Die Funktion ist aus, bis du sie unter **Captain Connect** oder im Einrichtungsassistenten einschaltest.
- Bei „Verreist“ ändert sich nichts. Die Option „Gemeinsamer Urlaub“ heißt jetzt „Absenken, wenn du verreist bist“ und behält ihre Einstellung. Mit Shutter Captain ab 4.13.0 senkt sie nicht mehr ab, wenn du nur frei hast und zu Hause bist.
- Captain Connect: keine neuen oder geänderten Felder. Die gemeinsamen Dateien sind unverändert, die anderen Captains brauchen kein Update.

## 1.10.0

- **Urlaub mit Rückkehr**: Trägst du in 3D Captain ein, wann du zurückkommst, ist das Haus bis dahin wieder warm. Heating Captain rechnet mit den gelernten Aufheizzeiten der Räume und fängt früh genug an, höchstens 48 Stunden vorher. Kennt es einen Raum noch nicht, plant es vorsichtig mehr Zeit ein, bei Fußbodenheizung doppelt so viel.
- Geheizt wird auf die Temperatur, die der Raum rund um deine Rückkehr laut Plan haben soll. Bis drei Stunden nach der Rückkehr bleibt sie, auch wenn noch niemand zu Hause erkannt wird, zum Beispiel wegen einer Verspätung.
- Die Übersicht zeigt, wann du zurückkommst und wann die Heizung voraussichtlich anfängt. An der Heizung steht als Grund „Rückkehr“.
- Voraussetzung ist, dass Heating Captain dem Hausmodus folgt (Captain Connect → Hausmodus). Hast du das Profil von Hand geändert, gilt deine Einstellung. Offene Fenster, ausgeschaltete Räume und die Grenzen der Räume gelten weiter.
- Captain Connect: neue Felder `until` und `start` im Hausmodus. Die gemeinsamen Dateien sind in allen vier Plugins gleich. Alle vier gemeinsam aktualisieren.

## 1.9.0

- Neue Seite unter Einstellungen: „Schutz & Sicherung“.
- Schimmelwarnung: Heating Captain schätzt aus Raumtemperatur, Luftfeuchte und Außentemperatur, wie feucht es an der Außenwand ist. Bleibt es über Stunden zu feucht, bekommst du eine Meldung mit einem Tipp zum Lüften. Du schaltest die Warnung ein und aus und wählst auf Wunsch einzelne Räume.
- Ventilschutz im Sommer: Gewählte Ventile öffnen einmal pro Woche für ein paar Minuten, damit sie nicht festsitzen. Du schaltest ihn ein und aus und wählst die Thermostate. Danach gilt wieder die vorherige Temperatur. Räume auf Manuell und Klimageräte werden ausgelassen.
- Einstellungen sichern: Zeitpläne, Räume, Regeln und Einstellungen als Datei speichern und wieder einlesen. Vor dem Einlesen siehst du den Inhalt, danach kannst du es einmal rückgängig machen.
- Beide Schutzfunktionen sind aus, bis du sie einschaltest. Der Einrichtungsassistent erklärt alle drei Themen.
- Captain Connect: keine neuen oder geänderten Felder. Während ein Ventil bewegt wird, melden wir weiter die eigentliche Solltemperatur, und die Partner warten ab.

## 1.8.1

- Der Hausmodus auf der Übersicht ist jetzt klein: Du siehst nur noch den Modus für das ganze Haus. Ein Tipp öffnet ein Fenster mit der Auswahl. Darunter steht, in welchem Modus Heizung, Licht und Rollläden sind, mit „Übernehmen“ und „So lassen“.
- Steht ein Captain anders als das Haus, zeigt das ein kleiner Hinweis neben dem Hausmodus.
- Captain Connect: keine neuen oder geänderten Felder. Die gemeinsame Anzeige ist in allen vier Plugins gleich.

## 1.8.0

- Neu auf der Übersicht: der Hausmodus mit Auswahlmenü. Deine Wahl gilt für das ganze Haus, genau wie in 3D Captain.
- Daneben siehst du, in welchem Modus Heizung, Licht und Rollläden gerade sind und ob er zum Hausmodus passt. Ein Tipp öffnet den anderen Captain. Passt etwas nicht, kannst du gleich hier „Übernehmen“ oder „So lassen“ wählen.
- Die Anzeige braucht 3D Captain ab 1.32.0. Ohne 3D Captain erscheint sie nicht, Heating Captain arbeitet wie bisher.
- Captain Connect: Die gemeinsamen Dateien sind in allen vier Plugins gleich. Alle vier gemeinsam aktualisieren.

## 1.7.1

- Hausmodus: Hast du das Profil von Hand geändert und passt es nicht zum Hausmodus, bleibt es auch beim nächsten Hausmodus stehen. In 3D Captain wählst du „Übernehmen“ oder „So lassen“.
- Eine eigene Zuordnung gilt genau. Steht die Heizung so, wie du es für den Modus festgelegt hast, erscheint keine Abweichung mehr.
- Captain Connect: Die gemeinsamen Dateien sind in allen vier Plugins gleich. Alle vier gemeinsam aktualisieren.

## 1.7.0

- Hausmodus übernehmen: Unter Captain Connect → Hausmodus legst du fest, was Heating Captain bei jedem Hausmodus aus 3D Captain tut. Zur Wahl stehen deine vorhandenen Profile, zum Beispiel Komfort, Homeoffice und Urlaub, und die Vorgaben für alle Räume. Eigene Hausmodi erscheinen ebenfalls.
- Passende Vorschläge sind eingetragen: Anwesend, Gäste und Urlaub zu Hause nutzen Komfort, Homeoffice nutzt Homeoffice, Verreist nutzt Urlaub, Abwesend setzt die Vorgabe Abwesenheit. Das Übernehmen ist aus, bis du es einschaltest. Was du von Hand änderst, bleibt bis zur nächsten Wahl.
- Raumaktivität aus Light Captain als Auslöser und Bedingung in den Automatisierungen, zum Beispiel Fernsehen oder Schlafen in einem Raum. Dazu die Vorlage „Fernsehen → Komfort“.
- Captain Connect: Heating Captain meldet, ob die Vorgabe Nacht für alle Räume gilt. Light Captain kann daraus den Hauszustand Schlafen übernehmen. Voraussetzung ist die vorhandene Freigabe der gemeinsamen Profile.

## 1.6.0

- Captain Connect: Heating Captain meldet sein aktives Profil an den neuen Hausmodus in 3D Captain. Voraussetzung ist die vorhandene Freigabe der Betriebsart.
- Passt das Profil nicht zum Hausmodus, erscheint das unter Captain Connect → Abweichungen. „So lassen“ gilt für diese Wahl. Heating Captain stellt dadurch nichts um.
- Eigene Profile werden nur angezeigt und nicht verglichen.

## 1.5.2

- Zusammengeführt mit dem neuen Seitenmenü und dem Verschieben der Widgets auf der Startseite.

## 1.5.1

- 3D Captain mit Detailfreigabe wird wieder gelesen. Die Namen seiner alten 3.0-Schnittstelle führten bisher zu einem Kommunikationsfehler.
- Die 3.1-Werte von 3D Captain und Light Captain hängen nicht mehr vom Freigabestatus der alten Schnittstelle ab.

## 1.5.0

- Captain Connect 3.1: ein gemeinsames Format für alle Plugins. Shutter Captain kann damit auch die thermischen Daten lesen, die es bisher als ungültig abgelehnt hat. 3.0 bleibt parallel für noch nicht umgestellte Plugins.
- Neuer Bereich Captain Connect → Abweichungen: zeigt, wenn Raum, Etage, Fensterausrichtung, Thermostat, Fensterkontakt, Urlaub oder Raumtemperatur in einem anderen Plugin oder in Home Assistant anders ist. Gespeicherte Einstellungen erscheinen zusätzlich in den Reparaturen von Home Assistant.
- Solange Raum, Ausrichtung oder Thermostat abweichen, pausiert nur die gemeinsame Automatik für dieses Gerät. Zeitpläne und Schutzfunktionen laufen weiter. „Ist so gewollt“ gilt für alle Plugins.
- Bei Handbetrieb, offenem Fenster, Abwesenheit, Boost oder Testmodus meldet Heating Captain „keine gemeinsame Steuerung“, damit Rollläden nicht auf einen abgesenkten Sollwert reagieren.
- Ein einzelner ungültiger Partnerwert wird übersprungen, statt den ganzen Partner abzulehnen.
- Freigaben bleiben unverändert. Neue Werte werden nur unter den vorhandenen Schaltern geteilt.

## 1.4.0

- Einrichtungsassistent für Einsteiger: eine Übersicht mit zehn Themen zeigt, was schon eingerichtet ist und was als Nächstes sinnvoll ist. Jede Einstellung hat eine Erklärung, dazu kommen Tipps, einfach erklärte Begriffe und passende Vorschläge. Vorschläge werden nur auf Knopfdruck übernommen.
- Neu im Assistenten: Grundlagen, Lüften, Anwesenheit, Vorheizen und Boost, Heizungsanlage und Kosten, Heizkreise, Benachrichtigungen, Captain Connect und ein Rundgang. Beim Thermostat kommen Raumvorlagen für den Wochenplan und die Ventilstellung dazu.
- Der Knopf „Bearbeiten“ auf der Übersicht ist entfernt. Die Startseite wird unter Einstellungen → Dashboard → „Editor öffnen“ bearbeitet.
- Seitenmenü: Automatisierungen und Captain Connect liegen jetzt unter Einstellungen. Das Menü lässt sich auf Symbole einklappen oder ganz ausblenden, der Browser merkt sich die Auswahl.
- Kurze Seiten wie Heizkreise füllen jetzt die ganze Fensterhöhe. Vorher blieb darunter eine leere Fläche.
- Startseite bearbeiten: Widgets lassen sich mit der Maus an jeder Stelle anfassen und verschieben, nicht mehr nur am kleinen Griff. Eine Linie zeigt, wo das Widget landet, Esc bricht ab.
- Optionales thermisches Format für Shutter Captain 4.3 mit getrennten Plan- und Gerätesollwerten, Betriebszuständen, Heizkreisen und Beschattungsempfehlungen.
- Neue Connect-Ansicht für Raumzuordnungen, Modellschätzungen und eine Solarvorschau. Freigaben für 3D- und Lichtdaten, gemeinsame Profile, Testmodus und zusätzliche Solargrenzen sind anfangs ausgeschaltet.

- Captain Connect 3.0 bringt einen lokalen Leseadapter mit versionierten Raumdaten und gebündelten Änderungsereignissen. Die zusätzliche Freigabe ist auch nach einem Update aus.
- Der Connect-Reiter zeigt Administratoren Partner, API-Versionen, Räume, Geräte und Zuordnungskonflikte auf Deutsch und Englisch. Ungültige Prognosen werden bei der Vorhersage ignoriert.

- Administratoren finden den Einrichtungsassistenten unter Einstellungen → Allgemein. Das Dashboard öffnet ihn auch beim ersten Besuch nicht mehr.
- Captain Connect hat eine eigene Seite mit Gerätepaaren, Wetterdiagnose, Tagesverbrauch und optionaler Dashboard-Kachel. Bei ausgeschalteter Freigabe bleibt die Auswahl sichtbar und gespeichert.

## 1.3.1

- Optionaler, lesender Austausch von Heizlast und Außentemperatur mit Shutter Captain 4.0.
- Gemeinsamer Urlaub muss unter Raumanalyse separat freigegeben werden. Ohne Partner gilt die lokale Anwesenheitserkennung.

## 1.3.0

- Raumanalyse mit bis zu drei Stunden lokalem Verlauf, Feuchte, Thermostatdiagnose und Restzeit beim Heizen.
- Optionales Vorheizen lernt aus mindestens drei 20-Minuten-Intervallen und startet maximal 90 Minuten früher. Ohne Fensterkontakt kann ein Temperaturabfall von 1,5 °C in fünf Minuten die Fensteraktion für zehn Minuten auslösen. Beide Funktionen setzen Celsius voraus.
- Heizkreise zeigen die gemessene Temperaturspreizung. Die Tageskosten sind eine Näherung aus Gesamtverbrauch, aktuellem Preis und anteiliger Ventilöffnung oder Heizdauer. Bei Raumzählern zeigt Energie & Statistik den Verbrauch zum aktuellen Preis.
- Unter Raumanalyse kann ein Administrator Captain Connect und den gemeinsamen Energiesparmodus freigeben. Die Zuordnung erfolgt in Shutter Captain ab 3.5.0. Alle neuen Schalter sind zunächst aus.
- Enforce room limits on heating and cooling setpoints, including overrides and boost.
- Reject invalid room, thermostat and zone changes without partially updating live settings.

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
