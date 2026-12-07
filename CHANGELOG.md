# Changelog

All notable changes to VFRaTc & RESQaTc.

## [2.0.0] - Unreleased
### Added
- BusTie-Link: one small Windows program on the sim PC for phone, tablet and browser, with an update center. Your address (port 41730 / 41731), bookmarks and home screen icons keep working.
- One installer, `VFRaTc-Setup.exe`: it installs VFRaTc and BusTie-Link and takes over the old VFRaTc Link (map cache, recorded flights, certificate).
- New layout for CHEAT SHEET, FLOW GUIDE and FREQ: the ATC log on the left (the newest 4 messages, ATC calls to you in green), the READBACK / NEXT and the calls on the right.
- New calls for uncontrolled / AFIS fields: ready for departure, downwind / base, go-around, leaving the circuit (91 calls now).
- NEXT also moves on when you speak yourself (the call shows in the SayIntentions log).
- Ko-fi card at the bottom of SETTINGS (QR code in the cockpit).
### Changed
- Calmer controls: one green button per page, the values in a phrase as coloured text, one phrase per card - the other ways to say it on request.
- The font of the MSFS 2024 EFB on every device.
- Updates come from BusTie-Link; a new version shows quietly in SETTINGS, never as a popup.
- The QR code to connect a phone or tablet is in the BusTie-Link window (IP and port can be changed there).
- In VR the EFB tablet shows a note and the QR code for your phone or tablet instead of the app.
- Phraseology: "cleared touch-and-go", "cleared low approach"; MAYDAY / PAN PAN order (nature, intentions, then position); inadvertent IMC as PAN PAN; "squawk 7000"; numbers digit by digit, whole thousands as a word; "pass your message" only in the UK and Ireland.
### Fixed
- After landing the taxi instruction to the gate was taken for the taxi to the runway.
- A new flight now starts clean (radio log, squawk and parking of the last flight no longer count).
- Readbacks after "roger, taxi to ..." and greetings; no wind, traffic information or "stay with me" in a readback.
- Squawk "0000" from SayIntentions was shown as an assignment.
- "Contact ..." and "Taxi ..." with a capital letter, "runway 24 right downwind" and spoken callsigns are understood.
- Cut-off texts and boxes instead of "..." in the EFB tablet.
- Values set on the phone were overwritten when the EFB app was opened.

## [1.1.1] - 2026-12-05
### Fixed
- Installer: the Community folder field shows only the path; where it was found (Store / Game Pass or Steam) is shown below it.

## [1.1.0] - 2026-12-05
### Added
- Installer `VFRaTc-Setup-1.1.0.exe`: finds the Community folder (Store / Game Pass and Steam), replaces an older version, and if you want: starts VFRaTc Link with the sim, allows phones and tablets in the firewall, adds shortcuts. Uninstall in Windows "Installed apps".
- Update check in VFRaTc Link (off until you turn it on).

## [1.0.0] - 2026-12-04
### Added
- FLOW GUIDE: the standard VFR flight step by step, with your values, COPY / SEND and ticks.
- FREQ: all frequencies SayIntentions knows around you - tap to tune COM1.
- Button control: NEXT, READBACK after ATC instructions, FIX squawk / QNH / COM1, TUNE after "contact ...", SEND with one tap.
- Phone and tablet via VFRaTc Link: the live map (VFR and IFR charts, terrain check, obstacles, METAR, rain radar, AI and multiplayer traffic, taxi diagrams with your own taxi route).
- RESQaTc: SkyOps rescue missions (mission page, map with search patterns, radio, crew intercom, reference).
- New cards: taxi request without a reporting point; UK service changes.
### Changed
- SETUP is now SETTINGS; a cleaner look with value tiles.
### Fixed
- Values could stay empty in the sim (SayIntentions flight data request).

## [0.9.6] - 2026-12-03
### Fixed
- The connection to the local SayIntentions app failed in the sim - callsign, station, runway, ATIS and the other values come through again.
- The SayIntentions callsign is written like in the SayIntentions app (D-4411).
