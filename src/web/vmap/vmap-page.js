// VFRaTc - MAP page of the device page (VFRaTc Link on a tablet, phone or browser), in the layout
// of the RESQaTc map: a moving map you can drag and zoom (Leaflet), the side panel with the flight
// values, the route and NEAREST, buttons FOLLOW / ROUTE / LAYERS / LEGEND / INFO on the map.
// NOT in the EFB app: only src/web/link-app.js imports this module (registerVmap).
//
// Where the data comes from:
//   aircraft   VFRaTc Link's state message, "sim" (SimConnect, once a second) - ui.options.link.mapSim();
//              between two fixes the aircraft is moved on along its track (smooth, near real time)
//   route      SimBrief (Pilot ID of SETUP, through the Link: /api/simbrief?id=), else the
//              SayIntentions flight (origin -> destination)
//   charts     base map: Esri topo / satellite / OpenStreetMap; VFR: open flightmaps (/api/tiles/ofm);
//              obstacles /api/obst, airports and helipads of the sim /api/apt, METAR /api/wx/metar,
//              rain radar /api/wx/radar + /api/tiles/rv
// Leaflet is loaded from cdnjs when the page opens for the first time (the device has internet).
// The switches are settings of this device (key VFRATC_VMAP_V1), not shared.
//
// INFO (button on the map): hides the values and COMMS above the map (VfraiUi.headMin) - more map.

import { VfraiUi } from "../../ui/Vfrai.js";
import { distNm, bearing, windComponents, routeProgress, hhmm, zulu, parseOfp } from "../map/geo.js";
import "../maplayers.js";
import { TaxiLayer } from "./taxi-layer.js";
import { siCallsign } from "../../ui/vars.js";      // layer TAXI: airport diagram + SayIntentions taxi route      // window.MapExtras: terrain against your altitude, traffic

/* global window, document, GetStoredData, SetStoredData, XMLHttpRequest, L */

var STORE_KEY = "VFRATC_VMAP_V5";      // V5: your track off by default (V4 settings are taken over)
var DEF = { base: "topo", ofm: true, obst: false, apt: true, heli: false, metar: false, radar: false, route: true, names: true, trail: false, traffic: true, taxi: false, ifrLo: false, ifrHi: false, relief: false, terrain: false, follow: false, headMin: false, sideOff: false, routeColor: "#e040c8" };
var ROUTE_COLORS = ["#e040c8", "#ff4040", "#ff9a1f", "#ffe066", "#46c28a", "#3fd0ff", "#4a7dff", "#ffffff"];
var LEAFLET_CSS = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
var LEAFLET_JS = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
var NM = 1852, FT = 3.28084;

function esc(s) { return String(s === null || s === undefined ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function pad3(v) { var r = Math.round(((v % 360) + 360) % 360); return ("00" + (r === 0 ? 360 : r)).slice(-3); }
function th(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function rad(x) { return x * Math.PI / 180; }
function deg(x) { return x * 180 / Math.PI; }
function dest(lat, lon, b, nm) {
	var d = nm / 3440.065, t = rad(b), p1 = rad(lat), l1 = rad(lon);
	var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
	return [deg(p2), deg(l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2)))];
}
function ddm(v, pos, neg, w) { var h = v < 0 ? neg : pos, a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60; if (m >= 59.995) { d++; m = 0; } return h + ("00" + d).slice(-w) + "°" + ("0" + m.toFixed(2)).slice(-5) + "'"; }
function posTxt(lat, lon) { return ddm(lat, "N", "S", 2) + " " + ddm(lon, "E", "W", 3); }
function getJson(url, ms, done) {
	var x = new XMLHttpRequest(), fin = false;
	var end = function (e, d, st) { if (!fin) { fin = true; done(e, d, st); } };
	try {
		x.open("GET", url, true);
		x.timeout = ms || 10000;
		x.ontimeout = function () { end("timeout"); };
		x.onerror = function () { end("not reachable"); };
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			if (x.status === 202) { end(null, { loading: true }, 202); return; }
			if (x.status < 200 || x.status >= 300) { end("HTTP " + x.status, null, x.status); return; }
			try { end(null, JSON.parse(x.responseText), x.status); } catch (e) { end("bad answer"); }
		};
		x.send();
	} catch (e) { end("not reachable"); }
}
var leafletState = 0, leafletWait = [];
function withLeaflet(cb) {
	if (window.L && window.L.map) { cb(); return; }
	leafletWait.push(cb);
	if (leafletState) return;
	leafletState = 1;
	var css = document.createElement("link"); css.rel = "stylesheet"; css.href = LEAFLET_CSS; document.head.appendChild(css);
	var js = document.createElement("script"); js.src = LEAFLET_JS;
	js.onload = function () { leafletState = 2; var w = leafletWait; leafletWait = []; w.forEach(function (f) { f(); }); };
	js.onerror = function () { leafletState = 0; };
	document.head.appendChild(js);
}

var OBST = {
	power: { c: "#ffb020", n: "Power line" }, cable: { c: "#ff4fd8", n: "Cable car / lift / rope" }, catenary: { c: "#d0a060", n: "Railway catenary" }, bridge: { c: "#b0b0b0", n: "Bridge" },
	wind: { c: "#ffffff", n: "Wind turbine" }, mast: { c: "#ff5a5a", n: "Mast / antenna" }, tower: { c: "#ff5a5a", n: "Tower" }, chimney: { c: "#ff5a5a", n: "Chimney" },
	crane: { c: "#ff8a5a", n: "Crane" }, building: { c: "#ff8a5a", n: "Building" }, pole: { c: "#ff8a5a", n: "Pole" }
};
var CAT = { VFR: "#46c28a", MVFR: "#4a90e2", IFR: "#e8553f", LIFR: "#d24fd8" };

function VMap(ui) {
	this.ui = ui;
	var s = {};
	try { s = JSON.parse(GetStoredData(STORE_KEY) || "") || {}; } catch (e) {
		// first start with V4: keep the switches of V3, only traffic goes on
		try { s = JSON.parse(GetStoredData("VFRATC_VMAP_V4") || GetStoredData("VFRATC_VMAP_V3") || "{}") || {}; } catch (x) { s = {}; }
		s.traffic = true; s.trail = false;
	}
	this.st = {};
	for (var k in DEF) this.st[k] = s[k] !== undefined && typeof s[k] === typeof DEF[k] ? s[k] : DEF[k];
	ui.headMin = this.st.headMin;
	this.st.taxi = false;          // TAXI starts off every time (it zooms in on the airport)
	this.cells = { obst: {}, apt: {}, nav: {} };
	this.metars = []; this.metarKey = ""; this.metarAt = 0;
	this.trail = [];
	this.fix = null;          // newest position from the sim
	this.panel = "";          // "layers" | "legend"
	this.pick = null;         // tapped point: { lat, lon, title, html }
	this.ofp = null; this.siOfp = null; this.sbKey = null; this.sbBusy = false; this.sbInfo = "";
	var self = this;
	setInterval(function () { self.sample(); }, 1000);
}

VMap.prototype.save = function () { try { SetStoredData(STORE_KEY, JSON.stringify(this.st)); } catch (e) { /* ignore */ } };
VMap.prototype.isOn = function () { return this.ui.page === "map" && !!this.box && document.body.contains(this.box); };
VMap.prototype.plan = function () { return this.ofp || this.siOfp; };

// ---- the aircraft: a new fix once a second, moved on in between ----
VMap.prototype.sample = function () {
	var l = this.ui.options.link, s = l && l.mapSim ? l.mapSim() : null;
	if (s && typeof s.lat === "number" && (s.lat || s.lon)) {
		var same = this.fix && this.fix.lat === s.lat && this.fix.lon === s.lon;
		var shown = this.fix ? this.nowPos() : null;
		if (!same || !this.fix || this.fix.same >= 1) {
			this.fix = { lat: s.lat, lon: s.lon, gs: s.gs || 0, trk: typeof s.trk === "number" ? s.trk : s.hdg, hdg: s.hdg, alt: s.alt, vs: s.vs, windDir: s.windDir, windKt: s.windKt,
				fuelLb: s.fuelLb, flowPph: s.flowPph, zulu: s.zulu, onGround: !!s.onGround, at: Date.now(), same: same ? (this.fix.same || 0) + 1 : 0 };
			this.fix.paused = this.fix.same >= 2 && this.fix.gs > 1;
			if (shown && !same) { var dl = shown[0] - s.lat, dn = shown[1] - s.lon; if (Math.abs(dl) < 0.01 && Math.abs(dn) < 0.01) this.fix.corr = [dl, dn]; }
		} else this.fix.same = 1;
		var last = this.trail[this.trail.length - 1];
		if (!s.onGround && (!last || distNm(last[0], last[1], s.lat, s.lon) > 0.1)) { this.trail.push([s.lat, s.lon]); if (this.trail.length > 4000) this.trail.shift(); }
	} else if (this.fix && Date.now() - this.fix.at > 6000) this.fix = null;
	this.syncFlight();
	if (this.map && this.st.taxi && this.taxi) this.syncTaxi();
	if (this.map && this.st.traffic && this.tfc) { var tl = this.ui.options.link && this.ui.options.link.mapTraffic ? this.ui.options.link.mapTraffic() : null; this.tfc.update(tl || [], this.fix); }
	if (this.isOn()) { this.layout(); this.drawSide(); this.drawRoute(); this.drawTrail(); }
};
VMap.prototype.nowPos = function () {
	var f = this.fix;
	if (!f) return null;
	var now = Date.now(), dt = Math.min(1.6, (now - f.at) / 1000);
	var p = f.paused || !(f.gs > 1) ? [f.lat, f.lon] : dest(f.lat, f.lon, f.trk, f.gs * dt / 3600);
	if (f.corr) { var k = 1 - (now - f.at) / 600; if (k > 0) p = [p[0] + f.corr[0] * k, p[1] + f.corr[1] * k]; else f.corr = null; }
	return p;
};

// ---- route: SimBrief, else the SayIntentions flight ----
VMap.prototype.syncFlight = function () {
	var src = this.ui.sources;
	var aps = src && src.airports ? src.airports() : {};
	var mk = function (a) {
		if (!a || !a.icao || typeof a.lat !== "number" || !isFinite(a.lat) || (!a.lat && !a.lon)) return null;
		return { ident: a.icao, name: a.name || "", lat: a.lat, lon: a.lon, type: "apt", alt: 0, t: null };
	};
	var o = mk(aps.orig), d = mk(aps.dest);
	var key = o && d && o.ident !== d.ident ? o.ident + "|" + d.ident + "|" + o.lat.toFixed(3) + "|" + d.lat.toFixed(3) : "";
	if (key !== this.siKey) { this.siKey = key; this.siOfp = key ? { si: true, origin: o, dest: d, fixes: [o, d] } : null; this.routeSig = ""; }
	var id = String(this.ui.settings.simbriefId || "").trim(), sb = src && src.sb;
	var sbKey = id + "|" + (sb ? (sb.orig ? sb.orig.icao : "") + "-" + (sb.dest ? sb.dest.icao : "") : "");
	if (sbKey !== this.sbKey && !this.sbBusy) { this.sbKey = sbKey; if (id) this.loadSimBrief(true); else { this.ofp = null; this.sbInfo = ""; this.routeSig = ""; } }
};
VMap.prototype.loadSimBrief = function (silent) {
	var self = this, id = String(this.ui.settings.simbriefId || "").trim();
	if (!id) { if (!silent) this.ui.flash("Enter your SimBrief Pilot ID on SETTINGS first.", true); return; }
	if (this.sbBusy) return;
	this.sbBusy = true; this.sbInfo = "loading SimBrief ...";
	getJson("/api/simbrief?id=" + encodeURIComponent(id), 20000, function (err, d) {
		self.sbBusy = false;
		var o = d ? parseOfp(d) : { error: "SimBrief not reachable (" + err + ")" };
		if (o.error) { self.sbInfo = o.error; if (!silent) self.ui.flash(o.error, true); }
		else { self.ofp = o; self.sbInfo = o.origin.ident + " - " + o.dest.ident + ", " + (o.fixes.length - 2) + " waypoints"; if (!silent) self.ui.flash("SimBrief plan loaded"); }
		self.routeSig = "";
		if (self.isOn()) { self.drawRoute(); self.drawSide(); }
	});
};

// ---- page life ----
VMap.prototype.mount = function (box) {
	var self = this;
	this.box = box;
	box.innerHTML = '<div class="vm2"><div class="vm2-mapbox"><div class="vm2-map"><div class="vm2-wait">loading the map ...</div></div>' +
		'<div class="vm2-btns" data-r="btns"></div><div class="vm2-float" data-r="float"></div></div><div class="vm2-side" data-r="side"></div></div>';
	this.sideEl = box.querySelector('[data-r="side"]');
	this.btnEl = box.querySelector('[data-r="btns"]');
	this.floatEl = box.querySelector('[data-r="float"]');
	this.mapEl = box.querySelector(".vm2-map");
	this.layout();
	this.drawButtons(); this.drawFloat(); this.drawSide(); this.sideShow();
	withLeaflet(function () { if (self.box === box) self.initMap(); });
	if (!this.resizeHooked) { this.resizeHooked = true; window.addEventListener("resize", function () { if (self.isOn()) self.layout(); }); }
};
VMap.prototype.hidden = function () {
	if (this.map) { try { this.map.remove(); } catch (e) { /* gone */ } }
	this.map = null; this.box = null; this.layers = null;
	if (this.anim) { clearInterval(this.anim); this.anim = null; }
};
VMap.prototype.render = function () {
	if (!this.isOn()) return;
	this.layout();
	this.drawButtons(); this.drawFloat(); this.drawSide();
};
// the map fills the screen below the window header
VMap.prototype.layout = function () {
	var b = this.box && this.box.querySelector(".vm2");
	if (!b) return;
	var top = b.getBoundingClientRect().top, h = Math.max(260, Math.round(window.innerHeight - top - 40));     // above SCREEN OFF / FULL SCREEN
	if (b._h !== h) { b._h = h; b.style.height = h + "px"; if (this.map) this.map.invalidateSize(); }
};

VMap.prototype.initMap = function () {
	var self = this, st = this.st;
	this.mapEl.innerHTML = "";
	var p = this.nowPos(), o = this.plan();
	var map = this.map = L.map(this.mapEl, { zoomControl: true, attributionControl: true, zoomSnap: 0.5 });
	if (p) map.setView(p, 10); else if (o) map.fitBounds(L.latLngBounds(o.fixes.map(function (f) { return [f.lat, f.lon]; })).pad(0.15)); else map.setView([50.5, 9], 6);
	this.bases = {
		topo: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Topo &copy; Esri, OpenStreetMap contributors" }),
		sat: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 18, attribution: "Imagery &copy; Esri" }),
		osm: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap" }),
		// IFR: a plain dark grey map (coast, borders, cities) under the airways
		ifr: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 16, attribution: "&copy; Esri" })
	};
	this.ofmLayer = L.tileLayer("/api/tiles/ofm/{z}/{x}/{y}.png", { minZoom: 7, maxZoom: 14, maxNativeZoom: 12, opacity: 0.85, attribution: "VFR: open flightmaps" });
	this.g = {};
	this.reliefLayer = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, maxNativeZoom: 13, opacity: 0.3, keepBuffer: 1, updateWhenZooming: false, className: "vm2-relief", attribution: "Relief &copy; Esri" });
	this.terrainLayer = window.MapExtras.terrain(L, "/api/tiles/dem/{z}/{x}/{y}.png");
	["radar", "ifr", "metar", "obst", "apt", "route", "trail", "traffic", "pick", "plane"].forEach(function (k) { self.g[k] = L.layerGroup().addTo(map); });
	this.taxi = new TaxiLayer(map);
	this.tfc = window.MapExtras.traffic(L, this.g.traffic, map, {
		color: function () { return self.st.ifrLo || self.st.ifrHi ? "#4fd1ff" : "#ff9a1f"; },     // VFR: orange, IFR: cyan
		onSelect: function (id) { self.selTfc = id; if (id && self.st.sideOff) { self.st.sideOff = false; self.save(); self.sideShow(); self.drawButtons(); } if (id) self.pick = null; self.drawSide(true); }
	});
	map.on("dragstart", function () { if (self.st.follow) { self.st.follow = false; self.save(); self.drawButtons(); } });
	map.on("zoomend", function () { self.fadeOfm(); });
	map.on("moveend", function () { self.loadAround(); self.drawObst(); self.drawApt(); self.drawMetar(); self.drawIfr(); });
	map.on("click", function (e) {
		if (self.panel) return;                                              // the click only closed LAYERS / LEGEND
		if (self.tfc && self.tfc.selected()) { self.tfc.select(null); return; }   // away from an aircraft: deselect
		if (self.taxiDraw && self.st.taxi && self.taxi) {                     // drawing your taxi route: the tap is the next point
			var terr = self.taxiAllowed() ? self.taxi.addTap(e.latlng.lat, e.latlng.lng, self.nowPos()) : self.taxiWhyNot();
			if (terr) self.ui.flash(terr, true);
			self.drawSide(); return;
		}
		self.tapAt(e.latlng.lat, e.latlng.lng, null);
	});
	this.routeSig = "";
	this.applyLayers();
	this.drawRoute(); this.drawTrail();
	// the aircraft: moved on 12 times a second
	this.anim = setInterval(function () { self.animate(); }, 80);
	setTimeout(function () { if (self.map) self.map.invalidateSize(); }, 50);
};
VMap.prototype.applyLayers = function () {
	var map = this.map, st = this.st, self = this;
	if (!map) return;
	var ifr = st.ifrLo || st.ifrHi, base = ifr ? "ifr" : st.base;        // IFR charts: no VFR background
	Object.keys(this.bases).forEach(function (k) { var l = self.bases[k]; if (k === base) { if (!map.hasLayer(l)) l.addTo(map).bringToBack(); } else if (map.hasLayer(l)) map.removeLayer(l); });
	var onOff = function (on, l) { if (on) { if (!map.hasLayer(l)) l.addTo(map); } else if (map.hasLayer(l)) map.removeLayer(l); };
	onOff(st.relief, this.reliefLayer);
	onOff(st.terrain, this.terrainLayer);
	onOff(st.ofm && !ifr, this.ofmLayer);
	if (!st.traffic && this.tfc) this.tfc.clear();
	if (this.taxi) { this.taxi.setOn(st.taxi); this.taxiSig = ""; }
	this.fadeOfm();
	this.drawIfr();
	this.loadRadar();
	this.loadAround(); this.drawObst(); this.drawApt(); this.drawMetar(); this.drawRoute(true); this.drawTrail();
};

// TAXI close in (zoom 14+): the VFR chart pale, so that it does not cover the airport diagram
VMap.prototype.fadeOfm = function () {
	if (!this.map || !this.ofmLayer) return;
	var o = this.st.taxi && this.map.getZoom() >= 14 ? 0.2 : 0.85;
	if (this.ofmLayer.options.opacity !== o) this.ofmLayer.setOpacity(o);
};
VMap.prototype.animate = function () {
	var map = this.map, p = this.nowPos(), f = this.fix;
	if (!map) return;
	if (!p) { this.g.plane.clearLayers(); this.planeMk = null; return; }
	if (!this.planeMk) {
		var icon = L.divIcon({ className: "", html: '<div class="vm2-plane"><svg viewBox="0 0 30 30" width="30" height="30"><polygon points="15,1 22,27 15,21 8,27" fill="#ffffff" stroke="#000" stroke-width="1.2"/></svg></div>', iconSize: [30, 30], iconAnchor: [15, 15] });
		this.planeMk = L.marker(p, { icon: icon, interactive: false, zIndexOffset: 1000 }).addTo(this.g.plane);
		this.nextLn = L.polyline([p, p], { color: this.st.routeColor, weight: 2, dashArray: "6 6", interactive: false }).addTo(this.g.plane);
	}
	this.planeMk.setLatLng(p);
	var el = this.planeMk.getElement(), r = el && el.querySelector(".vm2-plane");
	if (r) r.style.transform = "rotate(" + (f.hdg || 0).toFixed(1) + "deg)";
	var o = this.plan(), prog = o ? routeProgress(o.fixes, p[0], p[1]) : null;
	if (prog && this.st.route) { var nf = o.fixes[prog.next]; this.nextLn.setLatLngs([p, [nf.lat, nf.lon]]); } else this.nextLn.setLatLngs([p, p]);
	if (this.pickLn && this.pick) this.pickLn.setLatLngs([p, [this.pick.lat, this.pick.lon]]);
	if (this.st.traffic && this.tfc) this.tfc.animate();
	// terrain check live: your height moved on with the vertical speed
	if (this.st.terrain && this.terrainLayer && f) this.terrainLayer.setAlt(f.onGround ? "ground" : f.alt === null ? null : f.alt + (f.paused ? 0 : (f.vs || 0) * Math.min(1.6, (Date.now() - f.at) / 1000) / 60));
	var t = Date.now();
	if (this.st.follow && (!this.followAt || t - this.followAt > 200)) { this.followAt = t; map.panTo(p, { animate: false }); }
};

// ---- TAXI: the airport of SayIntentions (or the nearest within 3 NM) and its taxi route ----
VMap.prototype.syncTaxi = function () {
	var src = this.ui.sources, fd = src && src.si && src.si.ok ? src.si.fd || {} : {}, p = this.nowPos();
	var icao = String(fd.current_airport || "").toUpperCase();
	var list = this.aptList(), near = null;
	if (p) list.forEach(function (a) { var d = distNm(p[0], p[1], a[2], a[3]); if (d < 3 && (!near || d < near.d)) near = { a: a, d: d }; });
	var si = icao && list.filter(function (a) { return a[0] === icao; })[0];
	if (si && p && distNm(p[0], p[1], si[2], si[3]) > 5) icao = "";          // SayIntentions airport far away: the nearest
	if (!icao && near) icao = near.a[0];
	if (!icao && fd.current_airport) icao = String(fd.current_airport).toUpperCase();
	if (icao) this.taxi.want(icao);
	if (this.taxi.ap) {
		this.loadCell("apt", Math.floor(this.taxi.ap.lat), Math.floor(this.taxi.ap.lon));
		this.taxi.setHeli(list);
		var hs = (this.taxi.heli || []).map(function (a) { return a[0]; }).join(",") + "|" + this.taxi.ap.icao;
		if (hs !== this.heliSig) { this.heliSig = hs; this.taxi.draw(); }
	}
	var cf = fd.current_flight || {};
	var sig = JSON.stringify([cf.taxi_path, cf.assigned_gate_lat, cf.flight_plan_origin_hold_point_lat, cf.flight_plan_origin_runway_entry_lat]);
	if (sig !== this.taxiSig) { this.taxiSig = sig; this.taxi.drawRoute(cf); }
};

// ---- route and trail ----
VMap.prototype.drawRoute = function (force) {
	if (!this.map) return;
	var o = this.plan(), st = this.st;
	var sig = (o ? o.fixes.length + o.origin.ident + o.dest.ident + (o.si ? "si" : "sb") : "") + st.route + st.names + st.routeColor;
	if (!force && sig === this.routeSig) return;
	this.routeSig = sig;
	var g = this.g.route; g.clearLayers();
	if (!o || !st.route) return;
	var ll = o.fixes.map(function (f) { return [f.lat, f.lon]; });
	L.polyline(ll, { color: st.routeColor, weight: 3.5, opacity: 0.9, interactive: false }).addTo(g);
	o.fixes.forEach(function (f, i) {
		var apt = i === 0 || i === o.fixes.length - 1;
		var mk = L.circleMarker([f.lat, f.lon], { radius: apt ? 7 : 4, color: "#fff", weight: 2, fillColor: st.routeColor, fillOpacity: 1 }).addTo(g)
			.bindPopup("<b>" + esc(f.ident) + "</b> " + esc(f.name || "") + (f.alt ? "<br>planned " + th(f.alt) + " ft" : "") + "<br>" + posTxt(f.lat, f.lon));
		if (st.names && (apt || f.type !== "ltlg") && f.ident && f.ident !== "TOC" || apt) mk.bindTooltip(esc(f.ident), { permanent: true, direction: "right", className: "vm2-lbl", offset: [8, 0] });
	});
};
VMap.prototype.drawTrail = function () {
	if (!this.map) return;
	var g = this.g.trail; g.clearLayers();
	if (!this.st.trail || this.trail.length < 2) return;
	L.polyline(this.trail, { color: "#ffe066", weight: 2, opacity: 0.85, dashArray: "2 5", interactive: false }).addTo(g);
};

// ---- obstacles, airports (Link, per 1 x 1 degree cell) ----
VMap.prototype.cellKeys = function () {
	var b = this.map.getBounds(), out = [];
	for (var la = Math.floor(b.getSouth()); la <= Math.floor(b.getNorth()); la++) for (var lo = Math.floor(b.getWest()); lo <= Math.floor(b.getEast()); lo++) out.push([la, lo]);
	return out.slice(0, 9);
};
VMap.prototype.loadCell = function (kind, la, lo) {
	if (kind === "nav" && this.navAt && Date.now() - this.navAt < 3000) { var me0 = this; setTimeout(function () { me0.loadCell(kind, la, lo); }, 3000); return; }
	var self = this, key = la + "/" + lo, c = this.cells[kind][key];
	if (c && (c.data || c.busy || (c.failed && Date.now() - c.failed < 60000))) return;
	this.cells[kind][key] = { busy: true };
	getJson("/api/" + kind + "/" + key, 30000, function (err, d) {
		if (d && d.loading) { self.cells[kind][key] = {}; setTimeout(function () { self.loadCell(kind, la, lo); }, 4000); return; }
		if (err || !d || d.error) { self.cells[kind][key] = { failed: Date.now() }; return; }
		self.cells[kind][key] = { data: d };
		if (kind === "obst") self.drawObst(); else if (kind === "nav") self.drawIfr(); else self.drawApt();
	});
};
VMap.prototype.loadAround = function () {
	if (!this.map) return;
	var self = this, z = this.map.getZoom();
	this.cellKeys().forEach(function (k) {
		if (self.st.obst && z >= 10) self.loadCell("obst", k[0], k[1]);
		if ((self.st.apt || self.st.heli) && z >= 7) self.loadCell("apt", k[0], k[1]);
	});
	if (this.st.metar) this.loadMetar();
};
VMap.prototype.obstList = function () {
	var out = [], cells = this.cells.obst;
	Object.keys(cells).forEach(function (k) {
		var d = cells[k].data; if (!d) return;
		(d.p || []).forEach(function (o) { out.push({ t: "p", kind: o[0], lat: o[1], lon: o[2], h: o[3], top: o[4], est: o[5] }); });
		(d.l || []).forEach(function (o) { out.push({ t: "l", kind: o[0], h: o[1], top: o[2], est: o[3], c: o[4] }); });
	});
	return out;
};
function obstPopup(o) {
	var t = OBST[o.kind] || { n: o.kind };
	return "<b>" + esc(t.n) + "</b><br>" + (o.h ? (o.est ? "about " : "") + th(o.h * FT) + " ft AGL" : "height unknown") + (o.top ? "<br>top " + th(o.top * FT) + " ft MSL" : "");
}
VMap.prototype.drawObst = function () {
	if (!this.map) return;
	var g = this.g.obst; g.clearLayers();
	if (!this.st.obst || this.map.getZoom() < 10) return;
	var b = this.map.getBounds().pad(0.3);
	this.obstList().forEach(function (o) {
		var s = OBST[o.kind] || { c: "#ff8a5a" };
		if (o.t === "l") {
			var ll = []; for (var i = 0; i + 1 < o.c.length; i += 2) ll.push([o.c[i], o.c[i + 1]]);
			if (!ll.some(function (q) { return b.contains(q); })) return;
			L.polyline(ll, { color: s.c, weight: o.kind === "cable" ? 3 : 2.2, dashArray: o.kind === "cable" ? "8 4" : null }).addTo(g).bindPopup(obstPopup(o));
		} else {
			if (!b.contains([o.lat, o.lon])) return;
			var html = o.kind === "wind" ? '<svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="2" fill="#fff"/><path d="M9 9 L9 1 M9 9 L2 13 M9 9 L16 13" stroke="#fff" stroke-width="2"/></svg>'
				: '<svg width="14" height="16" viewBox="0 0 14 16"><polygon points="7,1 13,15 1,15" fill="' + s.c + '" stroke="#000" stroke-width="1"/></svg>';
			L.marker([o.lat, o.lon], { icon: L.divIcon({ className: "", html: html, iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(g).bindPopup(obstPopup(o));
		}
	});
};
VMap.prototype.aptList = function () {
	var out = [], cells = this.cells.apt;
	Object.keys(cells).forEach(function (k) { var d = cells[k].data; if (d) (d.apt || []).forEach(function (a) { out.push(a); }); });
	return out;
};
function isHeli(a) { return (a[7] || []).length > 0 && !(a[5] || []).length; }
function aptPopup(a) {
	var f = (a[6] || []).slice(0, 6).map(function (x) { return esc(x[0]) + " " + Number(x[1]).toFixed(3) + (x[2] ? " " + esc(x[2]) : ""); }).join("<br>");
	return "<b>" + esc(a[0]) + "</b> " + esc(a[1] || "") + "<br>elevation " + th(a[4]) + " ft" +
		((a[5] || []).length ? "<br>runways " + a[5].map(function (r) { return esc(r[0]) + " " + th(r[1]) + " ft"; }).join(", ") : "") +
		((a[7] || []).length ? "<br>helipads " + a[7].length : "") + (f ? "<br>" + f : "");
}
VMap.prototype.drawApt = function () {
	if (!this.map) return;
	var self = this, g = this.g.apt; g.clearLayers();
	var z = this.map.getZoom(), b = this.map.getBounds().pad(0.2), st = this.st;
	if (z < 7) return;
	this.aptList().forEach(function (a) {
		if (!b.contains([a[2], a[3]])) return;
		var heli = isHeli(a);
		if (heli ? !st.heli : !st.apt) return;
		if (!heli && z < 8 && !(a[5] || []).some(function (r) { return r[1] >= 4000; })) return;
		var hard = (a[5] || []).some(function (r) { return r[3]; });
		var icon = heli ? L.divIcon({ className: "", html: '<div class="vm2-heli">H</div>', iconSize: [18, 18], iconAnchor: [9, 9] })
			: L.divIcon({ className: "", html: '<div class="vm2-apt' + (hard ? " hard" : "") + '"></div>', iconSize: [14, 14], iconAnchor: [7, 7] });
		var mk = L.marker([a[2], a[3]], { icon: icon, zIndexOffset: heli ? 300 : 200 }).addTo(g);
		mk.on("click", function (e) { L.DomEvent.stopPropagation(e); self.tapAt(a[2], a[3], a); });
		if (z >= 9) mk.bindTooltip(esc(a[0]), { permanent: true, direction: "right", className: "vm2-lbls", offset: [8, 0] });
	});
};

// ---- IFR LO / HI: the sim's navigation data (/api/nav, airways, VOR, NDB) ----
VMap.prototype.drawIfr = function () {
	if (!this.map) return;
	var self = this, g = this.g.ifr, st = this.st, z = this.map.getZoom();
	g.clearLayers();
	if (!st.ifrLo && !st.ifrHi) return;
	if (z < 6) return;
	this.cellKeys().forEach(function (k) { self.loadCell("nav", k[0], k[1]); });
	var b = this.map.getBounds().pad(0.2), seenFix = {};
	Object.keys(this.cells.nav).forEach(function (key) {
		var d = self.cells.nav[key].data;
		if (!d) return;
		(d.awy || []).forEach(function (a) {
			var lo = a[1] === 1 || a[1] === 3, hi = a[1] === 2 || a[1] === 3;
			if (!((st.ifrLo && lo) || (st.ifrHi && hi))) return;
			if (!b.contains([a[3], a[4]]) && !b.contains([a[6], a[7]])) return;
			var col = st.ifrLo && lo ? "#4a90c0" : "#3cb878";
			var ln = L.polyline([[a[3], a[4]], [a[6], a[7]]], { color: col, weight: 1.6, opacity: 0.85 }).addTo(g).bindPopup("<b>" + esc(a[0]) + "</b> " + esc(a[2]) + " - " + esc(a[5]) + (a[8] ? "<br>minimum " + th(a[8]) + " ft" : ""));
			if (z >= 9) ln.bindTooltip(esc(a[0]) + (a[8] ? " " + Math.round(a[8] / 100) : ""), { permanent: true, direction: "center", className: "vm2-awy" });
			if (st.ifrLo && z >= 10) [[a[2], a[3], a[4]], [a[5], a[6], a[7]]].forEach(function (f) {
				if (seenFix[f[0]] || !b.contains([f[1], f[2]])) return;
				seenFix[f[0]] = 1;
				L.marker([f[1], f[2]], { icon: L.divIcon({ className: "", html: "<svg width=\"10\" height=\"10\" viewBox=\"0 0 10 10\"><polygon points=\"5,1 9,9 1,9\" fill=\"none\" stroke=\"#8fb8d8\" stroke-width=\"1.4\"/></svg>", iconSize: [10, 10], iconAnchor: [5, 6] }), interactive: false }).addTo(g)
					.bindTooltip(esc(f[0]), { permanent: true, direction: "right", className: "vm2-fix", offset: [4, 0] });
			});
		});
		(d.vor || []).forEach(function (v) {
			if (!b.contains([v[3], v[4]])) return;
			if (!st.ifrLo && !(v[5] === 3 || v[5] === 0)) return;
			L.marker([v[3], v[4]], { icon: L.divIcon({ className: "", html: "<svg width=\"16\" height=\"16\" viewBox=\"0 0 16 16\"><polygon points=\"4,1 12,1 15,8 12,15 4,15 1,8\" fill=\"rgba(63,198,216,0.25)\" stroke=\"#3fc6d8\" stroke-width=\"1.6\"/><circle cx=\"8\" cy=\"8\" r=\"1.6\" fill=\"#3fc6d8\"/></svg>", iconSize: [16, 16], iconAnchor: [8, 8] }) }).addTo(g)
				.bindPopup("<b>" + esc(v[0]) + "</b> " + esc(v[1]) + "<br>VOR " + Number(v[2]).toFixed(2))
				.bindTooltip(esc(v[0]) + " " + Number(v[2]).toFixed(2), { permanent: z >= 8, direction: "right", className: "vm2-vor", offset: [8, 0] });
		});
		if (st.ifrLo) (d.ndb || []).forEach(function (n) {
			if (!b.contains([n[2], n[3]])) return;
			L.circleMarker([n[2], n[3]], { radius: 5, color: "#b07ad8", weight: 2, fillColor: "#b07ad8", fillOpacity: 0.3 }).addTo(g)
				.bindPopup("<b>" + esc(n[0]) + "</b><br>NDB " + Math.round(n[1]) + " kHz")
				.bindTooltip(esc(n[0]) + " " + Math.round(n[1]), { permanent: z >= 9, direction: "right", className: "vm2-vor", offset: [6, 0] });
		});
	});
};

// ---- METAR, rain radar ----
VMap.prototype.loadMetar = function () {
	var self = this, b = this.map.getBounds().pad(0.3);
	var box = [Math.floor(b.getSouth()), Math.floor(b.getWest()), Math.ceil(b.getNorth()), Math.ceil(b.getEast())];
	if (box[2] - box[0] > 12 || box[3] - box[1] > 16) return;
	var key = box.join(",");
	if (key === this.metarKey && Date.now() - this.metarAt < 600000) return;
	this.metarKey = key; this.metarAt = Date.now();
	getJson("/api/wx/metar?bbox=" + key, 15000, function (err, d) { if (err) { self.metarAt = 0; return; } self.metars = Array.isArray(d) ? d : []; self.drawMetar(); });
};
VMap.prototype.drawMetar = function () {
	if (!this.map) return;
	var g = this.g.metar; g.clearLayers();
	if (!this.st.metar) return;
	this.metars.forEach(function (m) {
		if (!isFinite(m.lat)) return;
		L.circleMarker([m.lat, m.lon], { radius: 6, color: "#000", weight: 1, fillColor: CAT[m.fltCat] || "#888", fillOpacity: 1 }).addTo(g)
			.bindPopup("<b>" + esc(m.icaoId) + "</b> " + esc(m.fltCat || "") + "<br>" + esc(m.rawOb || ""));
	});
};
VMap.prototype.loadRadar = function () {
	var self = this, g = this.g.radar;
	g.clearLayers();
	if (!this.st.radar) return;
	getJson("/api/wx/radar", 15000, function (err, d) {
		var fr = d && d.radar && d.radar.past ? d.radar.past[d.radar.past.length - 1] : null;
		if (!fr || !self.map || !self.st.radar) return;
		var id = String(fr.path || "").split("/").pop();
		L.tileLayer("/api/tiles/rv/" + id + "/{z}/{x}/{y}.png", { maxNativeZoom: 7, maxZoom: 19, opacity: 0.6, attribution: "Radar: RainViewer" }).addTo(g);
	});
};

// ---- tap: bearing and distance from you, the airport there ----
VMap.prototype.tapAt = function (lat, lon, apt) {
	if (!this.map) return;
	this.pick = { lat: lat, lon: lon, apt: apt };
	var g = this.g.pick; g.clearLayers();
	L.circleMarker([lat, lon], { radius: 8, color: "#3fd0ff", weight: 2, fill: false }).addTo(g);
	var p = this.nowPos();
	this.pickLn = p ? L.polyline([p, [lat, lon]], { color: "#3fd0ff", weight: 2, dashArray: "4 5", interactive: false }).addTo(g) : null;
	this.drawSide();
};

// ---- the panels ----
VMap.prototype.drawButtons = function () {
	if (!this.btnEl) return;
	var st = this.st, ui = this.ui;
	var b = function (a, label, on) { return '<button type="button" class="' + (on ? "on" : "") + '" data-a="' + a + '">' + label + "</button>"; };
	this.btnEl.innerHTML = b("vm-info", ui.headMin ? "INFO &#9660;" : "INFO &#9650;", ui.headMin) + b("vm-follow", "FOLLOW", st.follow) + b("vm-fit", "ROUTE", false) +
		b("vm-side", st.sideOff ? "PANEL &#9664;" : "PANEL &#9654;", st.sideOff) + b("vm-panel-layers", "LAYERS", this.panel === "layers") + b("vm-panel-legend", "LEGEND", this.panel === "legend");
};
VMap.prototype.drawFloat = function () {
	var el = this.floatEl, st = this.st;
	if (!el) return;
	if (!this.panel) { el.style.display = "none"; el.innerHTML = ""; return; }
	el.style.display = "block";
	el.className = "vm2-float " + this.panel;
	if (this.panel === "layers") {
		var tg = function (k, t) { return '<button type="button" class="vm2-tg' + (st[k] ? " on" : "") + '" data-a="vm-tg" data-x="' + k + '"><i></i>' + t + "</button>"; };
		var bs = function (k, t) { return '<button type="button" class="vm2-tg' + (st.base === k && !(st.ifrLo || st.ifrHi) ? " on" : "") + '" data-a="vm-base" data-x="' + k + '"><i></i>' + t + "</button>"; };
		var ifr = st.ifrLo || st.ifrHi;
		el.innerHTML = "<h4>IFR</h4>" + tg("ifrLo", "IFR LO (low airways, VOR, NDB)") + tg("ifrHi", "IFR HI (high airways, VOR)") +
			(ifr ? '<div class="vm2-mut" style="margin:2px 0 4px">IFR on: plain grey base map, no VFR chart.</div>' : "") +
			"<h4>VFR</h4>" + bs("topo", "Terrain map") + bs("sat", "Satellite") + bs("osm", "Streets") +
			tg("ofm", "VFR chart (airspaces, frequencies)") + tg("relief", "Relief (hill shading)") + tg("terrain", "Terrain check (your altitude, as on the GTN)") +
			tg("apt", "Airports") + tg("heli", "Heliports") + tg("obst", "Obstacles (wires, cable cars, masts, wind)") + tg("metar", "Weather (METAR dots)") + tg("radar", "Rain radar") +
			"<h4>SIM / SAYINTENTIONS</h4>" + tg("route", "Route (SimBrief / SayIntentions)") +
			'<div class="vm2-cols"><span class="vm2-mut" style="margin:0 8px 0 0">Route colour</span>' + ROUTE_COLORS.map(function (c) { return '<button type="button" class="vm2-col' + (st.routeColor === c ? " on" : "") + '" data-a="vm-rcol" data-x="' + c + '" style="background:' + c + '"></button>'; }).join("") + "</div>" +
			tg("names", "Waypoint names") + tg("trail", "Your track") + '<button type="button" class="vm2-tg vm2-clr" data-a="vm-clrtrail"><i></i>Clear my track</button>' + tg("traffic", "Traffic (AI / multiplayer, 100 km)") + tg("taxi", "Taxi (airport layout + SayIntentions taxi route)") +
			'<div class="vm2-mut">Taxi from zoom 13. Obstacles from zoom 10, traffic names from zoom 9. Tap the map: bearing and distance from you.</div>';
	} else {
		var ln = function (c, t, dash) { return '<div class="vm2-lg"><span class="sw" style="border-color:' + c + (dash ? ";border-top-style:dashed" : "") + '"></span>' + t + "</div>"; };
		var dt = function (c, t, extra) { return '<div class="vm2-lg"><span class="dot" style="background:' + c + (extra || "") + '"></span>' + t + "</div>"; };
		var tcol = st.ifrLo || st.ifrHi ? "#4fd1ff" : "#ff9a1f";
		var tf = function (k, t) { return '<div class="vm2-lg"><svg width="24" height="24" viewBox="0 0 32 32" fill="' + tcol + '" stroke="#1a1208" stroke-width="0.9" style="margin-right:8px">' + window.MapExtras.SHAPE[k] + "</svg>" + t + "</div>"; };
		el.innerHTML = "<h4>IFR</h4>" + ln("#4a90c0", "Low airway (victor), name + minimum") + ln("#3cb878", "High airway (jet)") + dt("#3fc6d8", "VOR") + dt("#b07ad8", "NDB") +
			'<div class="vm2-lg"><svg width="12" height="12" viewBox="0 0 10 10" style="margin-right:10px"><polygon points="5,1 9,9 1,9" fill="none" stroke="#8fb8d8" stroke-width="1.4"/></svg>Fix</div>' +
			"<h4>VFR - TERRAIN CHECK</h4>" + dt("rgba(230,40,30,0.85)", "Within 100 ft below you or higher") + dt("rgba(245,205,35,0.85)", "100 - 1000 ft below you") + dt("rgba(40,170,70,0.85)", "1000 - 2000 ft below you") + dt("rgba(150,230,160,0.6)", "On the ground: all terrain light green") +
			'<div class="vm2-mut" style="margin:0 0 4px">no colour: more than 2000 ft below - clear</div>' +
			"<h4>VFR - OBSTACLES</h4>" + ln("#ffb020", "Power line") + ln("#ff4fd8", "Cable car, chair lift, goods rope", true) + ln("#d0a060", "Railway catenary") +
			'<div class="vm2-lg"><svg width="14" height="16" viewBox="0 0 14 16" style="margin-right:10px"><polygon points="7,1 13,15 1,15" fill="#ff5a5a" stroke="#000"/></svg>Mast, tower, chimney</div>' +
			'<div class="vm2-lg"><svg width="18" height="18" viewBox="0 0 18 18" style="margin-right:8px"><circle cx="9" cy="9" r="2" fill="#fff"/><path d="M9 9 L9 1 M9 9 L2 13 M9 9 L16 13" stroke="#fff" stroke-width="2"/></svg>Wind turbine</div>' +
			"<h4>VFR - AIRFIELDS</h4>" + '<div class="vm2-lg"><span class="vm2-apt hard" style="display:inline-block;margin-right:10px"></span>Airport, hard runway</div>' +
			'<div class="vm2-lg"><span class="vm2-apt" style="display:inline-block;margin-right:10px"></span>Airfield, grass</div>' +
			'<div class="vm2-lg"><span class="vm2-heli" style="display:inline-block;margin-right:8px">H</span>Heliport</div>' +
			"<h4>VFR - WEATHER</h4>" + dt(CAT.VFR, "VFR") + dt(CAT.MVFR, "MVFR") + dt(CAT.IFR, "IFR") + dt(CAT.LIFR, "LIFR") +
			"<h4>SIM / SAYINTENTIONS</h4>" + '<div class="vm2-lg"><svg width="18" height="18" viewBox="0 0 30 30" style="margin-right:8px"><polygon points="15,1 22,27 15,21 8,27" fill="#fff"/></svg>You (heading)</div>' +
			ln(st.routeColor, "Route, waypoints") + ln(st.routeColor, "To the next waypoint", true) + ln("#ffe066", "Your track", true) + ln("#3fd0ff", "Tapped point", true) +
			tf(0, "Traffic: GA / propeller") + tf(1, "Traffic: jet") + tf(2, "Traffic: helicopter") +
			'<div class="vm2-mut">Traffic: name, type and level from zoom 9 (orange VFR, cyan IFR, grey on the ground). Tap one: its details on the right; tap the map: away.</div>';
	}
};
// the selected AI / multiplayer aircraft: everything the sim tells about it, and the radio messages
// of your SayIntentions log that name it
VMap.prototype.trafficHtml = function (p) {
	var t = this.tfc && this.st.traffic ? this.tfc.selected() : null;
	if (!t) return "";
	var X = window.MapExtras, self = this;
	var row = function (k, v) { return v ? '<div class="vm2-row"><span class="k">' + k + '</span><span class="v">' + v + "</span></div>" : ""; };
	var aptName = function (icao) {
		if (!icao) return "";
		var a = self.aptList().filter(function (q) { return q[0] === icao; })[0];
		return "<b>" + esc(icao) + "</b>" + (a && a[1] ? ' <span class="vm2-dim">' + esc(a[1]) + "</span>" : "");
	};
	var name = t[11] || t[6] || "?";
	var vs = t[10] || 0;
	var h = '<div class="vm2-panel vm2-tfcp"><div class="vm2-cap">TRAFFIC <span class="r"><button type="button" class="vm2-x" data-a="vm-tfc-close">CLOSE X</button></span></div>' +
		'<div class="vm2-big">' + esc(name) + "</div>" +
		'<div class="vm2-mut" style="margin:0 0 6px">' + esc(t[7] || "") + " - " + X.KIND[t[9] || 0] + (t[11] && t[6] ? " - " + esc(t[6]) : "") + "</div>";
	h += row("ROUTE", t[12] || t[13] ? aptName(t[12]) + " &#8594; " + aptName(t[13]) : '<span class="vm2-dim">not given by the sim (no AI flight plan, or multiplayer)</span>');
	h += row("AI STATE", t[14] ? esc(X.stateTxt(t[14])) : "");
	h += row("RUNWAY", t[15] ? esc(t[15]) : "");
	h += row("LEVEL", X.level(t) + (t[5] ? "" : ' <span class="vm2-dim">' + th(t[2]) + " ft</span>") + (Math.abs(vs) >= 200 ? " " + (vs > 0 ? "&#8593; " : "&#8595; ") + th(Math.abs(Math.round(vs / 100) * 100)) + " fpm" : ""));
	h += row("SPEED / HDG", Math.round(t[4]) + " kt GS - " + pad3(t[3]) + "°");
	if (p) {
		var d = distNm(p[0], p[1], t[0], t[1]), b = bearing(p[0], p[1], t[0], t[1]), f = this.fix;
		h += row("FROM YOU", d.toFixed(1) + " NM " + pad3(b) + "°T" + (f && f.alt !== null && !t[5] ? ' <span class="vm2-dim">' + (t[2] - f.alt >= 0 ? "+" : "-") + th(Math.abs(Math.round((t[2] - f.alt) / 100) * 100)) + " ft</span>" : ""));
	}
	// the radio: your SayIntentions log, messages that name this aircraft (newest 5)
	var keys = [t[6], t[11], t[11] ? t[11].replace(/\s+/g, "") : ""].filter(function (k) { return k && k.length >= 3; }).map(function (k) { return k.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
	var comms = (this.ui.sources && this.ui.sources.sapi && this.ui.sources.sapi.comms) || [];
	var hits = keys.length ? comms.filter(function (c) {
		var txt = ((c.incoming_message || "") + " " + (c.outgoing_message || "")).toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, "");
		return keys.some(function (k) { return txt.indexOf(k) >= 0; });
	}).slice(-5).reverse() : [];
	h += '<div class="vm2-cap" style="margin:10px 0 4px">ATC - LAST 5</div>';
	if (!hits.length) h += '<div class="vm2-mut" style="margin:0">Nothing on your frequency named it yet. SayIntentions gives only your own radio log - the AI aircraft talk on it only when ATC speaks about them (traffic information).</div>';
	else hits.forEach(function (c) {
		h += '<div class="vm2-row"><span class="k">' + esc(String(c.stamp_zulu || "").slice(11, 16)) + "Z " + esc(c.station_name || c.position || "") + '</span><span class="v">' +
			(c.incoming_message ? '<span class="vm2-dim">you: ' + esc(c.incoming_message) + "</span><br>" : "") + esc(c.outgoing_message || "") + "</span></div>";
	});
	return h + "</div>";
};
// your own taxi route: only on the ground at the airport of the TAXI view
VMap.prototype.taxiAllowed = function () {
	var f = this.fix, ap = this.taxi && this.taxi.ap, p = this.nowPos();
	return !!(f && f.onGround && ap && p && distNm(p[0], p[1], ap.lat, ap.lon) < 3);
};
VMap.prototype.taxiWhyNot = function () {
	var ap = this.taxi && this.taxi.ap;
	if (!ap) return "No airport layout loaded.";
	if (!this.fix) return "No position from the sim.";
	if (!this.fix.onGround) return "Only on the ground - you are in the air.";
	return "Only on the ground at " + ap.icao + " - you are not at this airport.";
};
// the departure runway: what SayIntentions cleared / planned, else the active one
VMap.prototype.depRunway = function () {
	var src = this.ui.sources, fd = src && src.si && src.si.ok ? src.si.fd || {} : {}, cf = fd.current_flight || {};
	var g = fd.atc && fd.atc.ground || {}, wx = fd.departure_wx || {};
	var r = String(g.cleared_for_runway || cf.flight_plan_departing_runway || String(wx.active_runways_departing || "").split(/[ ,]+/)[0] || "").trim();
	if (!r && this.taxi && this.taxi.ap && this.taxi.ap.runways[0]) r = this.taxi.ap.runways[0].a.id;
	return r;
};
// the radio call for your own route: "D-4411, request taxi to holding point runway 26 via L, A, B."
VMap.prototype.taxiCall = function (info) {
	var ui = this.ui, fd = ui.sources && ui.sources.si && ui.sources.si.ok ? ui.sources.si.fd || {} : {};
	var cs = (ui.val && ui.val("callsign")) || "";
	if (fd.callsign) cs = siCallsign(fd.callsign) || cs;          // as SayIntentions calls you: D-4411
	var via = info.names.filter(function (n) { return !/^RWY /.test(n); }).join(", ");
	return (cs ? cs + ", " : "") + "request taxi" + (info.rwy ? " to holding point runway " + info.rwy : "") + (via ? " via " + via : "") + ".";
};
VMap.prototype.taxiHtml = function () {
	if (!this.st.taxi || !this.taxi) return "";
	var t = this.taxi, src = this.ui.sources, fd = src && src.si && src.si.ok ? src.si.fd || {} : {}, cf = fd.current_flight || {};
	var row = function (k, v) { return v ? '<div class="vm2-row"><span class="k">' + k + '</span><span class="v">' + v + "</span></div>" : ""; };
	var h = '<div class="vm2-panel"><div class="vm2-cap">TAXI <span class="r">' + esc(t.ap ? t.ap.icao : t.loading || "") + "</span></div>";
	if (t.busy && !t.ap) h += '<div class="vm2-mut" style="margin:0">Loading the airport from the sim ...</div>';
	else if (!t.ap) h += '<div class="vm2-mut" style="margin:0">' + esc(t.err ? "No airport layout: " + t.err : "No airport near you.") + "</div>";
	else h += row("AIRPORT", esc(t.ap.name || t.ap.icao) + ' <span class="vm2-dim">' + t.ap.runways.length + " runways, " + t.ap.edges.length + " taxi paths</span>");
	h += row("SI ROUTE", cf.taxi_route ? esc(cf.taxi_route) : t.pathLen >= 2 ? "shown in cyan" : '<span class="vm2-dim">none yet - ask SayIntentions for taxi</span>');
	h += row("GATE", cf.assigned_gate ? esc(cf.assigned_gate) : "");
	h += row("RUNWAY", cf.flight_plan_departing_runway ? esc(cf.flight_plan_departing_runway) : "");
	if (this.map && this.map.getZoom() < 13) h += '<div class="vm2-mut">Zoom in (13+) to see the airport.</div>';
	// your own route
	if (t.ap) {
		var ok = this.taxiAllowed(), info = t.routeInfo(), cls = function (on) { return "vm2-btn" + (ok ? "" : " off") + (on ? " on" : ""); };
		h += '<div class="vm2-cap" style="margin:10px 0 4px">CREATE YOUR TAXI ROUTE</div>';
		if (!ok) h += '<div class="vm2-mut" style="margin:0">' + esc(this.taxiWhyNot()) + "</div>";
		else h += '<div class="vm2-mut" style="margin:0">' + (this.taxiDraw ? "<b style=\"color:#ff9a1f\">Drawing:</b> tap the map - each tap is the next point, the way follows the taxiways." : "DRAW: tap your way on the map. SUGGEST: the shortest way to the holding point of runway " + esc(this.depRunway() || "?") + ".") + "</div>";
		h += '<div class="vm2-tbtns"><button type="button" class="' + cls(this.taxiDraw) + '" data-a="vm-tdraw">DRAW</button><button type="button" class="' + cls(false) + '" data-a="vm-tsug">SUGGEST</button>' +
			(info ? '<button type="button" class="vm2-btn" data-a="vm-tundo">UNDO</button><button type="button" class="vm2-btn" data-a="vm-tclr">CLEAR</button>' : "") + "</div>";
		var call = info ? this.taxiCall(info) : "";
		if (call) h += row("SAY", esc(call)) + '<div class="vm2-tbtns"><button type="button" class="vm2-btn green" data-a="vm-tsend">SEND TO ATC</button><button type="button" class="vm2-btn" data-a="vm-tcopy">COPY</button></div>';
		if (info) h += row("YOUR ROUTE", (info.names.length ? esc(info.names.join(", ")) : "along the taxiways") + (info.rwy ? " &#8594; holding point " + esc(info.rwy) : "") + ' <span class="vm2-dim">' + Math.round(info.len) + " m</span>");
	}
	return h + "</div>";
};
// ATC LOG (first in the side panel): your SayIntentions radio, newest first - the same rows and
// highlighting as the log of the window (COMMS > LOG); 6 messages, ALL: 30
VMap.prototype.atcLogHtml = function () {
	var ui = this.ui;
	if (!ui.atcLogRows) return "";
	var rows = ui.atcLogRows(), cs = [ui.val ? ui.val("callsign") : ""];
	var n = 3, off = this.st.logOff;
	var h = '<div class="vm2-panel vm2-log"><div class="vm2-cap">ATC LOG <span class="r"><button type="button" class="vm2-x" data-a="vm-logtog">' + (off ? "SHOW &#9660;" : "HIDE &#9650;") + "</button></span></div>";
	if (off) return h + "</div>";
	var note = ui.sources && ui.sources.siNotice ? ui.sources.siNotice() : null;
	if (note) h += '<div class="vf-sinote"><b>' + esc(note.title) + "</b> " + esc(note.message) + "</div>";
	if (!rows.length) h += '<div class="vm2-mut" style="margin:0">No radio messages in this SayIntentions flight yet.</div>';
	else h += '<div class="vm2-logbox">' + rows.slice(0, n).map(function (e, i) { return ui.atcRowHtml(e, i, cs); }).join("") + "</div>";
	return h + "</div>";
};
VMap.prototype.sideShow = function () {
	if (!this.sideEl) return;
	this.sideEl.style.display = this.st.sideOff ? "none" : "";
	var self = this;
	if (this.map) setTimeout(function () { if (self.map) self.map.invalidateSize(); }, 30);
};
VMap.prototype.drawSide = function () {
	var el = this.sideEl;
	if (!el) return;
	var f = this.fix, p = this.nowPos(), o = this.plan(), dash = '<span class="vm2-dim">--</span>';
	var prog = p && o ? routeProgress(o.fixes, p[0], p[1]) : null, moving = f && f.gs > 30;
	var tile = function (k, v, sub) { return '<div class="vm2-tile"><small>' + k + "</small><b>" + v + "</b>" + (sub ? "<em>" + sub + "</em>" : "") + "</div>"; };
	var h = this.atcLogHtml() + this.trafficHtml(p) + this.taxiHtml() + '<div class="vm2-panel"><div class="vm2-cap">FLIGHT <span class="r ' + (f ? (f.paused ? "w" : "ok") : "w") + '">' + (f ? (f.paused ? "SIM PAUSED" : "LIVE SIM") : "no sim") + "</span></div><div class=\"vm2-tiles\">" +
		tile("GS", f ? Math.round(f.gs) + " kt" : dash) +
		tile("ALT", f && f.alt !== null ? th(Math.round(f.alt / 10) * 10) : dash, f && f.vs !== null && Math.abs(f.vs) >= 200 ? (f.vs > 0 ? "+" : "-") + th(Math.round(Math.abs(f.vs) / 50) * 50) + " fpm" : "") +
		tile("HDG / TRK", f && f.hdg !== null ? pad3(f.hdg) + "°" : dash, f ? "TRK " + pad3(f.trk) : "") + "</div><div class=\"vm2-tiles\">";
	var wind = dash, wsub = "";
	if (f && f.windDir !== null && f.windKt !== null) { var wc = windComponents(f.windDir, f.windKt, f.trk || 0); wind = pad3(f.windDir) + "/" + Math.round(f.windKt); wsub = (wc.head >= 0 ? "head " + wc.head : "tail " + -wc.head) + " x" + Math.abs(wc.cross); }
	var terr = "";
	if (this.st.terrain && this.terrainLayer && f && f.alt !== null && p) {
		var mx = this.terrainLayer.ahead(p[0], p[1], f.trk || 0, 10);
		if (mx === null) terr = tile("TERRAIN 10 NM", "<span class=\"vm2-dim\">...</span>");
		else { var room = f.alt - mx; terr = tile("TERRAIN 10 NM", th(Math.round(mx / 10) * 10), f.onGround ? "" : "<span style=\"color:" + (room < 100 ? "#e8553f" : room < 1000 ? "#f0c890" : "#9aa3ad") + "\">" + (room < 0 ? "ABOVE YOU" : "+" + th(Math.round(room / 10) * 10)) + "</span>"); }
	}
	h += tile("WIND", wind, wsub) + (terr || tile("UTC", f && f.zulu !== null ? zulu(f.zulu) : dash));
	var fuel = dash, fsub = "";
	if (f && f.fuelLb > 0) { fuel = th(f.fuelLb * 0.4536) + " kg"; if (f.flowPph > 1) fsub = Math.round(f.fuelLb / f.flowPph * 60) + " min"; }
	h += tile("FUEL", fuel, fsub) + "</div></div>";
	// route
	h += '<div class="vm2-panel"><div class="vm2-cap">ROUTE <span class="r">' + (this.ofp ? "SimBrief" : o ? "SayIntentions" : "") + "</span></div>";
	if (!o) h += '<div class="vm2-mut">No route: enter your SimBrief Pilot ID on SETTINGS, or start a SayIntentions flight.</div>';
	else {
		h += '<div class="vm2-row"><span class="k">FROM - TO</span><span class="v">' + esc(o.origin.ident) + " - " + esc(o.dest.ident) + "</span></div>";
		if (prog && !o.si) { var nf = o.fixes[prog.next]; h += '<div class="vm2-row"><span class="k">NEXT</span><span class="v">' + esc(nf.ident) + " " + prog.nextDist.toFixed(prog.nextDist < 10 ? 1 : 0) + " NM " + pad3(bearing(p[0], p[1], nf.lat, nf.lon)) + "°T" + (moving ? ' <span class="vm2-dim">' + hhmm(prog.nextDist / f.gs * 3600) + "</span>" : "") + "</span></div>"; }
		if (prog) {
			var ete = moving ? prog.dtg / f.gs * 3600 : null;
			h += '<div class="vm2-row"><span class="k">DEST</span><span class="v">' + esc(o.dest.ident) + " " + th(prog.dtg) + " NM " + pad3(bearing(p[0], p[1], o.dest.lat, o.dest.lon)) + "°T</span></div>";
			h += '<div class="vm2-row"><span class="k">ETE / ETA</span><span class="v">' + (ete !== null ? hhmm(ete) + ' <span class="vm2-dim">ETA ' + (f.zulu !== null ? zulu(f.zulu + ete) : "--") + "</span>" : dash) + "</span></div>";
			if (ete !== null && f.fuelLb > 0 && f.flowPph > 0) h += '<div class="vm2-row"><span class="k">FUEL AT DEST</span><span class="v">' + th(Math.max(0, f.fuelLb - f.flowPph * ete / 3600) * 0.4536) + " kg</span></div>";
		}
		if (this.sbInfo) h += '<div class="vm2-mut">' + esc(this.sbInfo) + "</div>";
	}
	h += '<div class="vm2-acts"><button type="button" class="vm2-btn" data-a="vm-sb">' + (this.ofp ? "RELOAD SIMBRIEF" : "LOAD SIMBRIEF") + "</button></div></div>";
	// tapped point
	if (this.pick) {
		var k = this.pick, a = k.apt;
		h += '<div class="vm2-panel"><div class="vm2-cap">' + (a ? esc(a[0]) : "POINT") + ' <span class="r"><button type="button" class="vm2-x" data-a="vm-unpick">CLOSE X</button></span></div>' +
			(a ? '<div class="vm2-h1">' + esc(a[1] || "") + "</div>" : "") +
			(p ? '<div class="vm2-big">' + pad3(bearing(p[0], p[1], k.lat, k.lon)) + "°T &nbsp;" + distNm(p[0], p[1], k.lat, k.lon).toFixed(1) + " NM</div>" + (moving ? '<div class="vm2-mut">' + hhmm(distNm(p[0], p[1], k.lat, k.lon) / f.gs * 3600) + " at " + Math.round(f.gs) + " kt</div>" : "") : "") +
			'<div class="vm2-row"><span class="k">POSITION</span><span class="v">' + posTxt(k.lat, k.lon) + "</span></div>" +
			(a ? '<div class="vm2-row"><span class="k">ELEVATION</span><span class="v">' + th(a[4]) + " ft</span></div>" +
				((a[5] || []).length ? '<div class="vm2-row"><span class="k">RUNWAYS</span><span class="v">' + a[5].map(function (r) { return esc(r[0]) + " " + th(r[1]) + " ft" + (r[3] ? "" : " grass"); }).join("<br>") + "</span></div>" : "") +
				((a[6] || []).length ? '<div class="vm2-row"><span class="k">FREQUENCIES</span><span class="v">' + a[6].slice(0, 6).map(function (x) { return esc(x[0]) + " " + Number(x[1]).toFixed(3); }).join("<br>") + "</span></div>" : "") : "") + "</div>";
	}
	else h += "<div class=\"vm2-panel\"><div class=\"vm2-mut\" style=\"margin:0\">Tap the map or an airport: bearing, distance and time from you - and the airport info.</div></div>";
	// nearest airports
	if (p) {
		var near = this.aptList().filter(function (a) { return (a[5] || []).length; }).map(function (a) { return { a: a, d: distNm(p[0], p[1], a[2], a[3]), b: bearing(p[0], p[1], a[2], a[3]) }; })
			.sort(function (x, y) { return x.d - y.d; }).slice(0, 5);
		if (near.length) h += '<div class="vm2-panel"><div class="vm2-cap">NEAREST</div>' + near.map(function (x) {
			var lr = (x.a[5] || []).reduce(function (m, r) { return Math.max(m, r[1]); }, 0);
			return '<button type="button" class="vm2-near" data-a="vm-near" data-x="' + esc(x.a[0]) + '"><span class="n"><b>' + esc(x.a[0]) + "</b> " + esc(String(x.a[1] || "").slice(0, 22)) + '</span><span class="d">' + x.d.toFixed(1) + " NM " + pad3(x.b) + "° <span class=\"vm2-dim\">" + th(lr) + " ft</span></span></button>";
		}).join("") + "</div>";
	}
	if (el._html !== h) {
		var lb = el.querySelector(".vm2-logbox"), ls = lb ? lb.scrollTop : 0;      // the log keeps its scroll position
		el._html = h; el.innerHTML = h;
		var nb = el.querySelector(".vm2-logbox"); if (nb) nb.scrollTop = ls;
	}
};

// ---- buttons ----
VMap.prototype.action = function (a, x) {
	var st = this.st;
	if (a === "vm-info") { this.ui.headMin = st.headMin = !this.ui.headMin; this.save(); this.ui.render(); var b = this.box && this.box.querySelector(".vm2"); if (b) b._h = 0; this.layout(); return true; }
	if (a === "vm-side") { st.sideOff = !st.sideOff; this.save(); this.sideShow(); this.drawButtons(); return true; }
	if (a === "vm-follow") { st.follow = !st.follow; this.save(); var p = this.nowPos(); if (st.follow && p && this.map) this.map.setView(p, Math.max(this.map.getZoom(), 11)); this.drawButtons(); return true; }
	if (a === "vm-fit") {
		var o = this.plan(); st.follow = false; this.save();
		if (o && this.map) this.map.fitBounds(L.latLngBounds(o.fixes.map(function (f2) { return [f2.lat, f2.lon]; })).pad(0.1));
		else this.ui.flash("No route yet", true);
		this.drawButtons(); return true;
	}
	if (a === "vm-panel-layers" || a === "vm-panel-legend") { var n = a.slice(9); this.panel = this.panel === n ? "" : n; this.drawButtons(); this.drawFloat(); return true; }
	if (a === "vm-tg" && x === "taxi" && this.map) {
		// TAXI on: close in on the airport, off: back to the view before
		if (!st.taxi) { this.taxiView = { c: this.map.getCenter(), z: this.map.getZoom(), follow: st.follow }; st.follow = false; }
		else if (this.taxiView) { var tv = this.taxiView; this.taxiView = null; st.follow = tv.follow; this.map.setView(tv.c, tv.z); }
	}
	if (a === "vm-tg") { st[x] = !st[x]; this.save(); if (x === "taxi" && st.taxi && this.taxi) { this.syncTaxi(); this.taxi.focus(); } if (x === "taxi" && !st.taxi) this.taxiDraw = false; if (this.tfc) this.tfc.restyle(); this.applyLayers(); this.drawFloat(); return true; }
	if (a === "vm-logtog") { st.logOff = !st.logOff; this.save(); this.drawSide(); return true; }
	if (a === "vm-tdraw") { if (!this.taxiAllowed()) { this.ui.flash(this.taxiWhyNot(), true); return true; } this.taxiDraw = !this.taxiDraw; if (this.taxiDraw) this.ui.flash("Tap the map: each tap is the next point of your taxi route"); this.drawSide(); return true; }
	if (a === "vm-tsug") { if (!this.taxiAllowed()) { this.ui.flash(this.taxiWhyNot(), true); return true; } var rw = this.depRunway(); var er = rw ? this.taxi.suggest(this.nowPos(), rw) : "No runway known - SayIntentions gives it with the taxi clearance."; if (er) this.ui.flash(er, true); else this.ui.flash("Suggested: to the holding point of runway " + rw); this.taxiDraw = false; this.drawSide(); return true; }
	if (a === "vm-tsend" || a === "vm-tcopy") {
		var inf = this.taxi && this.taxi.routeInfo(), txt = inf ? this.taxiCall(inf) : "";
		if (!txt) return true;
		if (a === "vm-tcopy") { try { navigator.clipboard.writeText(txt); this.ui.flash("Copied: " + txt); } catch (e) { this.ui.flash(txt); } return true; }
		var me = this;
		if (!this.ui.sources.apiKey()) { this.ui.flash("Sending needs a SayIntentions flight (api_key).", true); return true; }
		if (this.tSendAt && Date.now() - this.tSendAt < 3000) return true;
		this.tSendAt = Date.now();
		this.ui.flash("Sending: " + txt);
		this.ui.sources.sendToAtc(txt, function (err) { me.ui.flash(err ? "Not sent: " + err : "Sent to SayIntentions on COM1", !!err); });
		return true;
	}
	if (a === "vm-tundo") { if (this.taxi) this.taxi.undo(); this.drawSide(); return true; }
	if (a === "vm-tclr") { if (this.taxi) this.taxi.clearMine(); this.taxiDraw = false; this.drawSide(); return true; }
	if (a === "vm-clrtrail") { this.trail = []; this.drawTrail(); this.ui.flash("Track cleared"); return true; }
	if (a === "vm-rcol") { st.routeColor = x; this.save(); this.drawRoute(true); if (this.nextLn) this.nextLn.setStyle({ color: x }); this.drawFloat(); return true; }
	if (a === "vm-base") { st.base = x; this.save(); this.applyLayers(); this.drawFloat(); return true; }
	if (a === "vm-sb") { this.sbKey = null; this.loadSimBrief(false); return true; }
	if (a === "vm-tfc-close") { if (this.tfc) this.tfc.select(null); return true; }
	if (a === "vm-unpick") { this.pick = null; if (this.g) this.g.pick.clearLayers(); this.pickLn = null; this.drawSide(); return true; }
	if (a === "vm-near") { var ap = this.aptList().filter(function (q) { return q[0] === x; })[0]; if (ap) { this.tapAt(ap[2], ap[3], ap); if (this.map) this.map.panTo([ap[2], ap[3]]); } return true; }
	return false;
};
// a tap that is no button: LAYERS / LEGEND close when it is outside them
VMap.prototype.tap = function (e) {
	if (this.panel && this.floatEl && !this.floatEl.contains(e.target)) {
		var self = this;
		setTimeout(function () { self.panel = ""; self.drawFloat(); self.drawButtons(); }, 0);      // after the map saw the click
	}
	return false;
};

export function registerVmap() {
	VfraiUi.addPage({ id: "map", label: "Map", create: function (ui) { return new VMap(ui); } });
}
