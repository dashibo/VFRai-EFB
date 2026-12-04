// Store images for flightsim.to (1920 x 1080 PNG) from the LIVE pages of VFRaTc Link:
// the device page (cheat sheet, flow guide, freq, map, taxi) and RESQ, shot at tablet size
// (1280 x 800, scale 1.5) with headless Edge (DevTools protocol), then set into an image with
// caption. Needs: VFRaTc Link running on 41730, the sim and a SayIntentions flight (live data).
//   node tools/make-store-shots.js [scene ...]  -> shots\VFRaTc-1-sheet.png ... VFRaTc-7-resqmap.png
// (RESQ images need an active SkyOps mission)
// Not part of the package.
"use strict";
const fs = require("fs"), path = require("path"), http = require("http"), { spawn } = require("child_process");

const root = path.resolve(__dirname, "..");
const out = path.join(root, "shots");
const LINK = "http://127.0.0.1:41730";
const PORT = 9333;
fs.mkdirSync(out, { recursive: true });

const EDGE = [process.env["ProgramFiles(x86)"] + "\\Microsoft\\Edge\\Application\\msedge.exe", process.env.ProgramFiles + "\\Microsoft\\Edge\\Application\\msedge.exe"].filter((p) => fs.existsSync(p))[0];
if (!EDGE) throw new Error("Microsoft Edge not found");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const getJson = (url) => new Promise((res, rej) => http.get(url, (r) => { let s = ""; r.on("data", (d) => (s += d)); r.on("end", () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); }).on("error", rej));

// values a pilot types in (only in this browser - no save(), nothing goes to the sim)
const MAN = 'Object.assign(vfratc.manual, { direction: "north", parking: "general aviation parking", taxiway: "B", holdingPoint: "B" });';
// ---- the scenes: page, set-up in the page, caption ----
const SCENES = [
	{ name: "sheet", url: LINK + "/", wait: 7000,
		setup: `vfratc.page = "sheet"; vfratc.phase = "GROUND"; vfratc.open = { FIRST_DEP_NORP: true }; vfratc.render(); await sleep(1500); ${MAN} vfratc.render();`,
		head: 'The right call<br>at the <span>right moment</span>',
		points: ["87 VFR calls sorted by flight phase", "Your live SayIntentions values in every phrase", "NEXT: the next call - readback first", "COPY or SEND with one tap"] },
	{ name: "flow", url: LINK + "/", wait: 7000,
		setup: `vfratc.page = "flight"; vfratc.render(); await sleep(1500); ${MAN} vfratc.render();`,
		head: 'Your VFR flight<br><span>step by step</span>',
		points: ["From ATIS to parking", "The step NOW follows your flight", "What to say - and what ATC answers", "Tower or no tower, detected"] },
	{ name: "freq", url: LINK + "/", wait: 7000,
		setup: `vfratc.page = "freq"; vfratc.render(); await sleep(5000); vfratc.render();`,
		head: 'Every frequency<br><span>one tap</span>',
		points: ["Airport, airspace and SayIntentions services", "Active frequency in green", "Suggested now - as in the SayIntentions app", "TUNE COM1 or standby from the tablet"] },
	{ name: "map", url: LINK + "/", wait: 6000, storage: { VFRATC_VMAP_V5: JSON.stringify({ base: "topo", ofm: true, apt: true, heli: false, obst: false, route: true, names: true, trail: false, traffic: true, taxi: false, follow: false, headMin: true, sideOff: false, logOff: false }) },
		setup: `document.querySelector('button[data-x=map]').click(); await sleep(6000); var m = vfratc.extPages.map; m.map.setView([47.32, 11.35], 10, { animate: false }); await sleep(9000);`,
		head: 'Live map<br>on your <span>tablet</span>',
		points: ["VFR and IFR charts, relief, obstacles", "AI and multiplayer traffic from the sim", "GTN-style terrain check", "Your aircraft in real time"] },
	{ name: "taxi", url: LINK + "/", wait: 6000, storage: { VFRATC_VMAP_V5: JSON.stringify({ base: "topo", ofm: true, apt: true, route: false, names: true, trail: false, traffic: true, headMin: true, sideOff: false, logOff: true }) },
		setup: `document.querySelector('button[data-x=map]').click(); await sleep(5000); var m = vfratc.extPages.map; m.action("vm-tg", "taxi"); vfratc.render(); await sleep(8000); m.action("vm-tsug", ""); await sleep(2500);`,
		head: 'Taxi diagrams<br>and <span>your own route</span>',
		points: ["Airport layout from the sim", "SayIntentions taxi route, gate, holding point", "Draw or suggest your taxi route", "Send it to ATC"] },
	{ name: "resq", url: LINK + "/resq.html", wait: 8000, storage: { "resq.app": JSON.stringify({ page: "mission" }) },
		setup: `document.querySelector('[data-page=mission]').click(); await sleep(2500);`,
		head: 'SkyOps rescue<br><span>missions</span>',
		points: ["Mission, scene, hospital and status", "Mission flow - what to do now", "SkyOps, ATC and crew intercom", "SEND only on the right frequency"] },
	{ name: "resqmap", url: LINK + "/resq.html", wait: 8000, storage: { "resq.app": JSON.stringify({ page: "map" }), "resq.settings": JSON.stringify({ base: "topo", ofm: true, obst: true, apt: true, metar: false, area: true, rings: false, track: false, terrain: false, traffic: true, pattern: "ss", spacing: 0.3, patBrg: 0, v2: 1 }) },
		setup: `document.querySelector('[data-page=map]').click(); await sleep(1500); R.fit(); await sleep(7000);`,
		head: 'Search and rescue<br><span>map</span>',
		points: ["Site, search radius, hospital and base", "Six IAMSAR search patterns", "Course, distance and ETE live", "GPS entry for the GTN750 and standard avionics"] },
];

// ---- DevTools protocol over the global WebSocket of Node 22 ----
function cdp(wsUrl) {
	const ws = new WebSocket(wsUrl);
	let id = 0;
	const wait = {};
	ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait[m.id]) { wait[m.id](m); delete wait[m.id]; } };
	// every command answers within 40 s, or it counts as done (a hanging page must not stop the run)
	const send = (method, params) => new Promise((res) => { const i = ++id; const t = setTimeout(() => { if (wait[i]) { delete wait[i]; console.log("   timeout: " + method); res({ result: {} }); } }, 40000); wait[i] = (m) => { clearTimeout(t); res(m); }; ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
	return new Promise((res) => { ws.onopen = () => res({ send, close: () => ws.close() }); });
}
async function evalIn(c, js) {
	const r = await c.send("Runtime.evaluate", { expression: "(async () => { const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); " + js + " })()", awaitPromise: true });
	if (r.result && r.result.exceptionDetails) console.log("   script error:", JSON.stringify(r.result.exceptionDetails).slice(0, 300));
}
async function shot(c, file) {
	const r = await c.send("Page.captureScreenshot", { format: "png" });
	if (r.result && r.result.data) fs.writeFileSync(file, Buffer.from(r.result.data, "base64")); else console.log("   no picture: " + file);
}

function composeHtml(sc, img) {
	return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; }
body { background: #0e1114; font-family: Consolas, "Courier New", monospace; position: relative; }
.glow { position: absolute; left: -220px; top: -220px; width: 900px; height: 900px; border-radius: 50%; background: radial-gradient(circle, rgba(40,92,144,.35) 0%, rgba(40,92,144,0) 70%); }
.bar { position: absolute; left: 0; right: 0; bottom: 0; height: 10px; background: #285c90; }
.side { position: absolute; left: 64px; top: 0; width: 470px; height: 1080px; display: flex; flex-direction: column; justify-content: center; }
.name { font-size: 64px; font-weight: bold; color: #e6e8ec; letter-spacing: 1px; } .name span { color: #6aa7e0; }
.tag { font-size: 16px; color: #7d8690; letter-spacing: 2px; margin: 6px 0 64px; }
.head { font-size: 42px; font-weight: bold; color: #e6e8ec; line-height: 1.2; margin-bottom: 30px; } .head span { color: #6aa7e0; }
ul { list-style: none; margin: 0; padding: 0; }
li { font-size: 21px; color: #c3c9d0; line-height: 1.45; margin-bottom: 16px; padding-left: 30px; position: relative; }
li:before { content: ""; position: absolute; left: 0; top: 9px; width: 12px; height: 12px; background: #46c28a; border-radius: 3px; }
.foot { position: absolute; left: 64px; bottom: 40px; font-size: 15px; color: #5c646c; letter-spacing: 1px; }
.tablet { position: absolute; right: 56px; top: 138px; width: 1252px; height: 782px; border: 14px solid #050607; border-radius: 28px; box-shadow: 0 20px 60px rgba(0,0,0,.6), 0 0 0 2px #2a2e33; overflow: hidden; background: #121519; }
.tablet img { width: 100%; height: 100%; display: block; }
</style></head><body><div class="glow"></div>
<div class="side"><div class="name">VFR<span>aTc</span></div><div class="tag">VFR RADIO COMPANION FOR SAYINTENTIONS.AI</div>
<div class="head">${sc.head}</div><ul>${sc.points.map((p) => "<li>" + p + "</li>").join("")}</ul></div>
<div class="foot">MSFS 2024 EFB APP + PHONE / TABLET COMPANION &nbsp;-&nbsp; EUROPE + UK</div>
<div class="tablet"><img src="${img}"></div><div class="bar"></div></body></html>`;
}

(async () => {
	const profile = path.join(root, "obj", "edge-store");
	const edge = spawn(EDGE, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=" + PORT, "--user-data-dir=" + profile, "--window-size=1280,800", "about:blank"], { stdio: "ignore" });
	let page = null;
	for (let i = 0; i < 40 && !page; i++) { await sleep(500); try { page = (await getJson("http://127.0.0.1:" + PORT + "/json/list")).filter((t) => t.type === "page")[0]; } catch (e) { /* not yet */ } }
	if (!page) throw new Error("Edge did not start");
	const c = await cdp(page.webSocketDebuggerUrl);
	await c.send("Page.enable");
	await c.send("Runtime.enable");
	let n = 0;
	const only = process.argv.slice(2);
	for (const sc of SCENES) {
		n++;
		if (only.length && only.indexOf(sc.name) < 0) continue;
		console.log(n + " " + sc.name);
		await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1.5, mobile: false });
		await c.send("Page.navigate", { url: sc.url });
		await sleep(1500);
		if (sc.storage) {
			await evalIn(c, Object.keys(sc.storage).map((k) => "localStorage.setItem(" + JSON.stringify(k) + ", " + JSON.stringify(sc.storage[k]) + ");").join(""));
			await c.send("Page.reload", {});
		}
		await sleep(sc.wait);
		await evalIn(c, sc.setup);
		const raw = path.join(out, "raw-" + n + "-" + sc.name + ".png");
		await shot(c, raw);
		// the store image
		const html = path.join(out, "compose-" + n + ".html");
		fs.writeFileSync(html, composeHtml(sc, "raw-" + n + "-" + sc.name + ".png"));
		await c.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
		await c.send("Page.navigate", { url: "file:///" + html.replace(/\\/g, "/") });
		await sleep(1500);
		const png = path.join(out, "VFRaTc-" + n + "-" + sc.name + ".png");
		await shot(c, png);
		console.log("   " + png);
	}
	c.close();
	edge.kill();
})().catch((e) => { console.error(e); process.exit(1); });
