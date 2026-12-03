# VFRaTc – Quellcode & Build

VFRaTc ist eine reine **EFB-App** (kein WASM-Modul): ein Spickzettel für
VFR-Sprechfunk mit SayIntentions.AI.

```
build.ps1                    baut alles und füllt build\ mit dem fertigen Release
package.json                 Node-Werkzeug (esbuild)
src/data/procedures.json     Europa-Basis: Phasen, Prozeduren, Varianten, ATC-Antworten
src/data/profiles.json       Länderprofile (EU, DE, UK, FR, NL, CH, AT, IT, ES, SE, NO, DK, FI, BE, PL, CZ, GR, PT, IE): nur Abweichungen zur Basis
src/data/patterns.json       VFR-Pattern je Land (Seite COUNTRY): Diagramm + Schritte
src/ui/diagram.js            zeichnet die Platzrunden-Diagramme (SVG nur aus Füllflächen)
src/ui/profiles.js           wendet ein Profil an (override / add / hide / only), ICAO-Präfix -> Land
src/ui/vars.js               Platzhalter ({runway} ...), Spoken-Form, Hilfen
src/ui/sources.js            Datenquellen: SimVars, SimBrief, SayIntentions lokal + SAPI
src/ui/Vfrai.js + Vfrai.css  das Fenster: Cheat Sheet, Setup, Picker
src/efb/                     EFB-App-Hülle: VfraiEfb.js, efb.css
src/icons/                   EFB-Icon und Thumbnail (SVG)
tools/build-efb.js           bündelt die EFB-App ins Paket
tools/test-core.js           Selbsttest (Platzhalter, ASCII, Spoken-Formen)
tools/make-thumbnail.ps1     rendert das Thumbnail per Edge
tools/make-layout.ps1        erzeugt layout.json + total_package_size
tools/preview/               Browser-Vorschau mit Fake-Daten
kobiwaldi-vfratc/             Paket-Ordner (wird von build.ps1 befüllt)
build/                       Release: kobiwaldi-vfratc\ + README (wird neu erzeugt)
```

## Voraussetzung

- MSFS 2024 SDK **mit Samples** (`efb_api` unter
  `Samples\DevmodeProjects\EFB\PackageSources\efb_api`), erwartet unter
  `C:\MSFS 2024 SDK` oder über `MSFS2024_SDK`.
- Node.js (esbuild liegt in `node_modules`, sonst `npm install`).
- Microsoft Edge (für das Thumbnail).

## Bauen

```powershell
.\build.ps1
```

Ergebnis: `build\kobiwaldi-vfratc\` (Community-Paket) und `build\README - VFRaTc.txt`.
Zum Testen `build\kobiwaldi-vfratc` in den Community-Ordner kopieren, zum
Veröffentlichen den Inhalt von `build\` als ZIP packen.

Es wird kein Key eingebaut: Die SayIntentions-API wird nur mit dem
persönlichen `api_key` des Nutzers gelesen (kommt automatisch aus der
lokalen SayIntentions-App). Ein Developer-Key ist zum Lesen nicht nötig
(getestet 2026-11-28: getCommsHistory, getTransponder, getParking,
getAirSpaceFrequencies, getAirport, getWX).

## Vorschau

`node tools\preview\serve.js` → http://127.0.0.1:8767/ – bündelt bei jedem
Neuladen frisch, mit Fake-Daten (SETUP > About:
SayIntentions an/aus, am Boden/in der Luft; SimBrief-Load mit beliebiger ID).

## Daten

- **Phrasen** in `src/data/procedures.json`: `v` = 3 Varianten, `atc` =
  typische ATC-Antwort, `at` = ground / air / both (Filter SHOW AUTO nach
  SIM ON GROUND), `first` = Erstanruf oben in der Phase, `call`/`reply` = Schritt 1
  (nur Station + Rufzeichen, DFS NfL 1-1694-19 §7) und Antwort,
  `fixed` = nie zufällige Variante. Platzhalter `{key}` müssen in
  `VARS` (`src/ui/vars.js`) stehen – `tools/test-core.js` prüft das.
- **SimVars**: ATC ID/TYPE/MODEL, INDICATED ALTITUDE, PLANE HEADING DEGREES
  MAGNETIC, E:ZULU TIME, TRANSPONDER CODE:1, SEA LEVEL PRESSURE, SIM ON GROUND,
  PLANE LATITUDE/LONGITUDE, COM ACTIVE FREQUENCY:1.
- **SayIntentions lokal**: `http://127.0.0.1:43117/flightJSON` (nur IPv4 - nicht localhost) (callsign,
  runway, origin/destination, assigned_gate, api_key).
- **SAPI** (`https://apipri.sayintentions.ai/sapi/`, nur Parameter `api_key`,
  kein Developer-Key): `getCommsHistory`, `getTransponder`, `getParking`,
  `getAirSpaceFrequencies`, `getAirport`, `getWX` – lesen; dazu `sayAs` (channel COM1) nur wenn der Nutzer SEND drückt (zweimal tippen).

## Länderprofile

`src/data/profiles.json` → `profiles.<ID>`:
- `name`, `icao` (Präfixe für AUTO, z. B. ["ED","ET"]), `source` (Quellenangabe)
- `vars`: Vorgabewerte für Platzhalter (`unc` Radio/Information/Traffic, `fis`)
- `phaseNotes`: ersetzte Phasenhinweise
- `override`: geänderte Felder einer Basiskarte (`title`, `call`, `reply`, `v`, `atc`, `note`, `at`);
  `call: ""` = Erstanruf einteilig
- `add`: zusätzliche Karten (`after` = Karte, nach der sie stehen)
- `hide`: Basiskarten, die im Land nicht gelten
Basiskarten mit `only: ["UK"]` gibt es nur in diesen Profilen. `tools/test-core.js` prüft alle Profile.

## VFR-Pattern (Seite COUNTRY)

`src/data/patterns.json` → `patterns.<Profil-ID>` = Liste von
`{ id, title, diagram: { side: "left"|"right", joins: [...], rp, hold }, steps: [{ t, call }], source }`.
`joins`: `dw45` (Gegenanflug 45 Grad), `overhead` (Overhead Join mit Dead Side), `rp` (vom Meldepunkt,
mit `rp`-Bezeichnung, `hold: true` = Warteschleife), `straight`, `base`. `call` ist eine Phrase mit
Platzhaltern (live befüllt). Ohne eigene Pattern zeigt ein Land die EU-Pattern. Die Seite folgt der
Platzrundenrichtung des Fluges (`side`). `tools/test-core.js` prüft die Datei.

## Regeln für das Fenster (Coherent GT)

- Nur ASCII-Text; kein `gap`, `grid`, `flex-wrap`, `:empty`.
- Cheat Sheet: eine Karte pro Zeile über die volle Breite, Varianten untereinander.
- Neue Werte werden an Ort und Stelle aktualisiert; die Seite wird nur bei
  Strukturänderungen neu aufgebaut (sonst gehen Klicks verloren).
- Textfelder: Fokus per Enter/Escape, Klick daneben, `mousePressOutsideView`.
- Icons nur aus gefüllten Formen.
