VFRaTc Link  (part of VFRaTc, optional)
=======================================

VFRaTc Link puts VFRaTc on your phone, tablet or a browser - the cheat sheet,
COUNTRY, REFERENCE, SETUP and the MAP (moving map with VFR chart, terrain,
airports, obstacles, weather). Your values, ticks, country and language are
SHARED with the tablet app in the sim: tick a call off on the phone and it is
ticked off in the sim too, and the other way round. You do not need VFRaTc Link
for the tablet app in the sim.

START IT
- By hand: double-click VFRaTc-Link.exe (this folder). A window shows a QR
  code; scan it with the phone or tablet (same Wi-Fi as this PC). The QR code
  is also in the tablet app in the sim: SETUP > PHONE / TABLET.
- With the sim: double-click Install-Autostart.cmd once. From the next sim
  start, the sim starts VFRaTc Link (in the notification area next to the
  clock) and it closes with the sim. Remove-Autostart.cmd takes that out
  again. Run Install-Autostart.cmd again if you move the package folder.

FIRST TIME
- Click "Allow devices" in the window (Windows asks for permission once:
  firewall rule for the home network only). The rule belongs to the folder
  VFRaTc Link runs from: after moving or copying the package (e.g. into
  Community) click "Allow devices" again. Until then SETUP > PHONE / TABLET
  in the tablet app says "Phones and tablets cannot connect".
- Your Wi-Fi must be a "Private" network in Windows.
- The browser warns about the certificate once: Advanced - Proceed. That is
  expected (your own PC, nothing leaves the home network). The plain http
  address works as well, but then the screen of the device may switch off.

GOOD TO KNOW
- At most 3 devices at a time. A fourth one sends the one connected longest
  off; that one shows RECONNECT. "Disconnect all" (window, or SETUP > PHONE /
  TABLET in the tablet app) disconnects all of them.
- On the phone COPY puts a call into the clipboard, SEND and READBACK send it
  to SayIntentions like in the sim.
- Every sim start (a new flight) clears the shared values, as in the sim.
- Updating VFRaTc by hand: close the sim and VFRaTc Link first (else Windows
  cannot replace VFRaTc-Link.exe).

UPDATES (optional, off until you turn them on)
- Settings > "Check for updates on GitHub (once a day)", or "Check now".
  VFRaTc Link then asks GitHub (github.com/dashibo/VFRai-EFB) for the newest
  release - nothing about you is sent.
- A new version shows in the window ("Install update") and in the tablet app:
  SETTINGS > PHONE / TABLET. Nothing is installed by itself.
- Install update: close the sim, click "Install update", confirm. VFRaTc Link
  downloads the package, checks it (SHA-256 checksum), replaces the whole
  kobiwaldi-vfratc folder (EFB app and Link, same version) and starts again.
  If anything goes wrong, the old version is put back.
- Works only when VFRaTc Link runs from the package (kobiwaldi-vfratc\Link).
- Settings and the log file: %APPDATA%\VFRaTc-Link
- Freeware by kobiwaldi - not made by SayIntentions.AI.
