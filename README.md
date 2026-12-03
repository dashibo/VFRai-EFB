# VFRaTc - VFR Radio Companion for SayIntentions.AI

An app for the **Microsoft Flight Simulator 2024 EFB tablet**. It gives you the right VFR radio call at the right moment when you fly with [SayIntentions.AI](https://www.sayintentions.ai) ATC, filled with your live flight data. Made for **Europe and the UK**.

- 86 VFR calls sorted by flight phase, each with variants and the expected ATC response. Every call has an explanation (i).
- Live values from the sim and from SayIntentions: callsign, station on COM1, runway, ATIS, QNH, squawk and what ATC told you.
- COPY or SEND any call, plus a READBACK of the last ATC message, straight to SayIntentions with no headset needed.
- 19 country profiles with VFR pattern diagrams, a reference page, English / German.

**Download:** see [Releases](../../releases). Copy `kobiwaldi-vfratc` into your MSFS 2024 Community folder.
User guide and changelog: [`README - VFRaTc.txt`](README%20-%20VFRaTc.txt).

## Build

Needs Node.js and the MSFS 2024 SDK (EFB samples):

```powershell
npm install
.\build.ps1
```

`build\` then contains the release (package folder + README). Details: [`BUILD.md`](BUILD.md).
A browser preview with fake data: `node tools\preview\serve.js`, then open http://127.0.0.1:8767/.

For flight simulation only. Not affiliated with SayIntentions.AI.
