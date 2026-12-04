// VFRaTc Link - the page on the phone, tablet or browser: the whole VFRaTc window (cheat sheet,
// country, reference, setup). The same window as in the EFB app (src/ui/Vfrai.js), but its data
// comes from VFRaTc Link on the sim PC over one WebSocket:
//   {"t":"state", vfr: {...sim values...}, shared: {v, from, data}, si: bool, devices, ...}
//   {"t":"si", d: {...flightJSON...}}         the local SayIntentions app, when it changed
//   {"t":"bye", why}                          sent off (a fourth device, or "disconnect all")
//   -> {"t":"set", from, d: {...}}            your values, ticks, country, language: shared with
//                                             the EFB app and the other devices
// The SayIntentions API (radio history, SEND) is asked directly from here.
// Only here (not in the EFB app): the MAP page (src/web/map/, ported from BATCtoEFB) - it reads
// the aircraft from "sim" of the state message (DeviceLink.mapSim) and the Link's map API.
import { VfraiUi } from "../ui/Vfrai.js";
import { registerVmap } from "./vmap/vmap-page.js";      // the MAP (Leaflet, RESQ layout); the old one: ./map/map-page.js
import { registerResq } from "./resq-page.js";

registerVmap();
registerResq();

/* global window, document, localStorage, sessionStorage, navigator, location, WebSocket, LINK_BUILD */

// settings of this device (the sim keeps its own with GetStoredData; here the browser does)
window.GetStoredData = function (k) { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
window.SetStoredData = function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } };

// the page stayed open while VFRaTc Link was updated: load it again, once per new build
var PAGE_BUILD = (function () { try { return LINK_BUILD; } catch (e) { return ""; } })();
function checkBuild(build) {
	if (!build || !PAGE_BUILD || build === PAGE_BUILD) return false;
	var tried = "";
	try { tried = sessionStorage.getItem("VFRaTc_Link_build") || ""; } catch (e) { return false; }
	if (tried === build) return false;
	try { sessionStorage.setItem("VFRaTc_Link_build", build); } catch (e) { return false; }
	location.reload();
	return true;
}

// ---- the connection to the Link ---------------------------------------------------------------
function LinkSocket() {
	this.ws = null;
	this.onMessage = function () {};
	this.onDown = function () {};
	this.onBye = function () {};
	this.fails = 0;
	this.stopped = false;
}
LinkSocket.prototype.again = function () {
	this.stopped = false;
	this.fails = 0;
	if (!this.ws) this.connect();
};
LinkSocket.prototype.connect = function () {
	var self = this, ws;
	try { ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws"); } catch (e) { this.retry(); return; }
	this.ws = ws;
	ws.onopen = function () { self.fails = 0; };
	ws.onmessage = function (e) {
		var m;
		try { m = JSON.parse(e.data); } catch (x) { return; }
		(Array.isArray(m) ? m : [m]).forEach(function (x) {
			if (!x) return;
			if (x.t === "bye") { self.stopped = true; self.onBye(String(x.why || "")); return; }
			self.onMessage(x);
		});
	};
	ws.onclose = function () { self.ws = null; self.onDown(); if (!self.stopped) self.retry(); };
	ws.onerror = function () { /* a close follows */ };
};
LinkSocket.prototype.send = function (obj) {
	if (!this.ws || this.ws.readyState !== 1) return false;
	try { this.ws.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
};
LinkSocket.prototype.retry = function () {
	var self = this;
	if (this.stopped) return;
	this.fails++;
	setTimeout(function () { if (!self.stopped && !self.ws) self.connect(); }, Math.min(3000, 1000 * this.fails));
};
LinkSocket.prototype.nudge = function () {
	if (this.stopped || this.ws) return;
	this.fails = 0;
	this.connect();
};

// what the window takes as its link: sim values and SayIntentions from the Link, shared values both ways
function DeviceLink(sock) {
	var self = this;
	this.sock = sock;
	this.vfr = null;
	this.siData = null;
	this.at = 0;
	this.onShared = function () {};
	this.onInfo = function () {};
	this.waiting = null;          // values to send once the socket is open
	sock.onMessage = function (m) {
		if (m.t === "state") {
			if (checkBuild(m.build)) return;
			self.vfr = m.vfr || null;
			self.at = Date.now();
			self.state = m;
			if (m.shared) self.onShared(m.shared);
			if (self.waiting && self.sock.send(self.waiting)) self.waiting = null;
		} else if (m.t === "si") {
			self.siData = m.d || null;
		}
	};
	sock.onDown = function () { self.vfr = null; };
}
DeviceLink.prototype.sim = function () { return Date.now() - this.at < 5000 ? this.vfr : null; };
// the aircraft for the MAP: { lat, lon, gs, alt, vs, hdg (true), trk, windDir, windKt, fuelLb,
// flowPph, zulu, onGround } - null without the sim
DeviceLink.prototype.mapSim = function () { return Date.now() - this.at < 5000 && this.state ? this.state.sim || null : null; };
// AI / multiplayer traffic around the aircraft (SimTraffic.cs of the Link): [[lat, lon, alt, hdg, gs, ground, id, model, heli], ...]
DeviceLink.prototype.mapTraffic = function () { return Date.now() - this.at < 5000 && this.state ? this.state.traffic || null : null; };
DeviceLink.prototype.si = function () { return Date.now() - this.at < 5000 ? this.siData : null; };
DeviceLink.prototype.event = function (name, value) {
	return this.sock.send({ t: "ev", name: name, value: value });
};
DeviceLink.prototype.send = function (data, from) {
	var msg = { t: "set", from: from, d: data };
	if (!this.sock.send(msg)) this.waiting = msg;
};

// ---- full screen and "keep the screen on" -------------------------------------------------------
function setupBar() {
	var bar = document.getElementById("bar");
	var full = document.getElementById("full"), awake = document.getElementById("awake");
	var lock = null, wantAwake = true;
	try { wantAwake = localStorage.getItem("VFRaTc_Link_awake") !== "0"; } catch (e) { wantAwake = true; }
	var can = window.isSecureContext && navigator.wakeLock;
	var paint = function () {
		awake.className = "dv-btn" + (lock ? " on" : "");
		awake.textContent = lock ? "SCREEN ON" : can ? "SCREEN OFF" : "SCREEN (https only)";
	};
	setInterval(paint, 1000);
	var take = function () {
		if (!can || !wantAwake || lock || document.visibilityState !== "visible") { paint(); return; }
		navigator.wakeLock.request("screen").then(function (l) {
			lock = l;
			l.addEventListener("release", function () { lock = null; paint(); });
			paint();
		}).catch(function () { lock = null; paint(); });
	};
	awake.addEventListener("click", function () {
		if (!can) return;
		wantAwake = !lock;
		try { localStorage.setItem("VFRaTc_Link_awake", wantAwake ? "1" : "0"); } catch (e) { /* ignore */ }
		if (lock) { lock.release(); lock = null; paint(); } else take();
	});
	document.addEventListener("visibilitychange", take);
	take();
	var fs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
	if (!fs) full.style.display = "none";
	full.addEventListener("click", function () {
		var d = document;
		if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
		else fs.call(d.documentElement);
	});
	bar.style.display = "block";
}

window.addEventListener("load", function () {
	var sock = new LinkSocket();
	var link = new DeviceLink(sock);
	var ui = new VfraiUi(document.getElementById("app"), { efb: false, device: true, link: link });
	window.vfratc = ui;
	sock.onBye = function (why) {
		document.getElementById("byewhy").textContent = why || "Disconnected by VFRaTc Link.";
		document.getElementById("bye").style.display = "flex";
	};
	document.getElementById("byeagain").addEventListener("click", function () {
		document.getElementById("bye").style.display = "none";
		sock.again();
	});
	document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") sock.nudge(); });
	sock.connect();
	ui.start();
	setupBar();
});
