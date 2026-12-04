// VFRaTc - MAP page of the device page (VFRaTc Link on a phone, tablet or browser).
// NOT in the EFB app: only src/web/link-app.js imports this module and calls registerMap();
// the EFB bundle (src/efb/VfraiEfb.js) never sees it.
//
// Ported from BATCtoEFB src/ui/pages-maps.js (the MAP page; TAXI left out): the moving map with
// the VFR chart (open flightmaps) and TERRAIN (or IFR HI / LO) under the own route, airports of
// the sim, obstacles, METAR dots, rain radar, the FILTER column, range / zoom, track up or north
// up, the flown track, the info boxes, the profile (or terrain ahead), tap info / measure,
// NEAREST and glide range (maps-tools.js). Left out: traffic, TCAS, BeyondATC's station and
// its flight (VFRaTc has no traffic feed and no BeyondATC).
//
// Where the data comes from:
//   aircraft   VFRaTc Link's state message, "sim" (lat, lon, gs, alt, vs, hdg true, trk, wind,
//              fuel, zulu, onGround) - ui.options.link.mapSim()
//   route      SimBrief (the Pilot ID of VFRaTc SETUP, through the Link: /api/simbrief?id=);
//              without a plan the SayIntentions flight (origin -> destination, a straight line)
//   charts     the Link's API (/api/tiles, /api/apt, /api/obst, /api/nav, /api/wx, /api/metar)
// The switches of the map are settings of this device (GetStoredData / SetStoredData, key
// VFRATC_MAP_V1) - not shared with the EFB app or the other devices.
//
// How it sits in the window: VfraiUi (src/ui/Vfrai.js) keeps a registry of extra pages
// (VfraiUi.addPage). For such a page it draws only its header again; the page body is the
// page's own and survives the window's re-renders. Here the body is a stack of regions (as in
// BATCtoEFB: the big background is only replaced when the view changes), drawn once a second.

import { VfraiUi } from "../../ui/Vfrai.js";
import { ascii, esc, attr, thousands } from "./text.js";
import { distNm, windComponents, routeProgress, hhmm, zulu, parseOfp } from "./geo.js";
import { mapHtml, profileHtml, aheadProfileHtml, RANGES } from "./map.js";
import { ChartLayer } from "./charts-extra.js";
import { addTools } from "./maps-tools.js";

/* global GetStoredData, SetStoredData, XMLHttpRequest, window */

var STORE_KEY = "VFRATC_MAP_V1";
var FONT_PX = { S: 13, M: 15, L: 17, XL: 20 };

var DEFAULTS = {
	mapTrail: true, mapTod: true, mapPlan: true, mapPlaces: true, mapMetar: true, mapProfile: true, mapTrackUp: false,
	mapVfr: true, mapTerrain: false, mapIfrHi: false, mapIfrLo: false,      // one chart at a time
	// the FILTER column (what the map shows in detail)
	mapFilter: true, mapRoute: true, mapRouteNames: true,
	mapVfrOver: true, mapVfrTint: true, mapRelief: true, mapVfrDetail: "N",
	mapIfrAwy: true, mapIfrAwyNames: true, mapIfrVor: true, mapIfrNdb: true, mapIfrFix: true, mapIfrFixNames: true,
	mapObst: false, obstWind: true, obstPower: true, obstCable: true, obstMast: true,
	mapApt: true, mapHeli: false, mapWxDots: false, mapRadar: false, mapWind: true,
	mapGlide: false, mapGlideRatio: 10, mapNearest: false, mapNearHeli: false, mapNearMin: 0, mapTap: true,
	mapRange: 20,
};

function loadSettings() {
	var s = {};
	try {
		var raw = typeof GetStoredData === "function" ? GetStoredData(STORE_KEY) : "";
		s = raw ? JSON.parse(raw) : null;
	} catch (e) { s = null; }
	var first = !s;
	s = s || {};
	var out = {};
	Object.keys(DEFAULTS).forEach(function (k) { out[k] = s[k] !== undefined && typeof s[k] === typeof DEFAULTS[k] ? s[k] : DEFAULTS[k]; });
	// a phone: the FILTER column would cover the map - closed the first time
	if (first) { try { out.mapFilter = window.innerWidth > 600; } catch (e) { /* default */ } }
	if (RANGES.indexOf(out.mapRange) < 0) out.mapRange = DEFAULTS.mapRange;
	return out;
}

// ---- small helpers (Batc.js has them in BATCtoEFB) ---------------------------------------------

// hover information: the browser's own tooltip (title)
function tip(text) { return text ? ' title="' + attr(ascii(text)) + '"' : ""; }

function seg(items, cls) {
	return '<div class="vm-seg' + (cls ? " " + cls : "") + '">' + items.map(function (it) {
		return '<button type="button" class="' + (it.on ? "on" : "") + '" data-a="' + it.a + '" data-x="' + attr(it.x) + '"' + tip(it.tip) + ">" + it.html + "</button>";
	}).join("") + "</div>";
}

function insideClass(el, stop, cls) {
	while (el && el !== stop) {
		if (el.className && typeof el.className === "string" && el.className.indexOf(cls) >= 0) return true;
		el = el.parentNode;
	}
	return false;
}

// XHR with a timeout, one callback only
function getJson(url, timeoutMs, done) {
	var xhr = new XMLHttpRequest(), finished = false;
	var guard = setTimeout(function () { finish("timeout"); try { xhr.abort(); } catch (e) { /* ignore */ } }, (timeoutMs || 10000) + 2000);
	var finish = function (err, data) { if (!finished) { finished = true; clearTimeout(guard); done(err, data); } };
	try {
		xhr.open("GET", url, true);
		xhr.timeout = timeoutMs || 10000;
		xhr.ontimeout = function () { finish("timeout"); };
		xhr.onerror = function () { finish("not reachable"); };
		xhr.onreadystatechange = function () {
			if (xhr.readyState !== 4) return;
			var data = null;
			try { data = JSON.parse(xhr.responseText); } catch (e) { data = null; }
			if (xhr.status < 200 || xhr.status >= 300) { finish("HTTP " + xhr.status, data); return; }
			finish(null, data);
		};
		xhr.send();
	} catch (e) { finish("request failed"); }
}

function getText(url, timeoutMs, done) {
	var xhr = new XMLHttpRequest(), finished = false;
	var guard = setTimeout(function () { finish("timeout"); try { xhr.abort(); } catch (e) { /* ignore */ } }, (timeoutMs || 10000) + 2000);
	var finish = function (err, text) { if (!finished) { finished = true; clearTimeout(guard); done(err, text); } };
	try {
		xhr.open("GET", url, true);
		xhr.timeout = timeoutMs || 10000;
		xhr.ontimeout = function () { finish("timeout"); };
		xhr.onerror = function () { finish("not reachable"); };
		xhr.onreadystatechange = function () {
			if (xhr.readyState !== 4) return;
			if (xhr.status < 200 || xhr.status >= 300) { finish("HTTP " + xhr.status); return; }
			finish(null, xhr.responseText);
		};
		xhr.send();
	} catch (e) { finish("request failed"); }
}

// ---- the page ------------------------------------------------------------------------------------

export function MapPage(ui) {
	var self = this;
	this.ui = ui;
	this.root = ui.root;
	this.settings = loadSettings();
	// VFR chart and terrain under the map (tiles through the Link); a tile that arrives draws
	// the map again - at most every 200 ms, not once per tile
	var redrawTimer = null;
	this.options = {
		metarUrl: "/api/metar/",
		charts: new ChartLayer({ base: "/api/tiles/", onChange: function () {
			if (redrawTimer) return;
			redrawTimer = setTimeout(function () { redrawTimer = null; self.dirty(); }, 200);
		} }),
	};
	this.box = null;            // the page body (given by the window: mount)
	this.regions = {};
	this.cache = {};
	this.ofp = null;            // SimBrief plan
	this.siOfp = null;          // without a plan: the SayIntentions flight as a straight line
	this.siKey = "";
	this.progress = null;       // the SayIntentions flight { from, to }
	this.sbInfo = "";
	this.sbBusy = false;
	this.sbKey = "";
	this.sim = null;
	this.mapMode = "plane";     // "plane" (follow the aircraft) or "route" (whole route)
	this.mapRange = this.settings.mapRange;
	this.mapW = 0;
	this.mapH = 0;
	this.trail = [];            // flown track
	this.takeoffZulu = null;
	this.wasOnGround = null;
	this.metars = [];
	this.metarAt = 0;
	this.metarKey = "";
	this.metarBusy = false;
	this.mapPick = null;
	this.hook();
	// once a second: position and trail always, the map only while it is on screen
	setInterval(function () { self.tick(); }, 1000);
}

addTools(MapPage.prototype);

// the aircraft now (from VFRaTc Link; null without the sim)
MapPage.prototype.readSimNow = function () {
	var l = this.ui.options.link;
	var s = l && l.mapSim ? l.mapSim() : null;
	return s && typeof s.lat === "number" && typeof s.lon === "number" && (s.lat || s.lon) ? s : null;
};

MapPage.prototype.isOn = function () {
	return this.ui.page === "map" && !!this.box && this.ui.scroll.contains(this.box);
};

// the window made a new body for the page (the page was opened, or another page was shown before)
MapPage.prototype.mount = function (box) {
	this.box = box;
	this.regions = {};
	this.cache = {};
	this.mapW = 0;
	this.mapH = 0;
	box.innerHTML = '<div data-r="mapinfo"></div><div data-r="mapctl"></div>' +
		'<div class="vm-maprow"><div class="vm-mapfilt" data-r="mapfilt"></div><div class="vm-mapbox">' +
		["mapbg", "mapchart", "maprt", "maptr", "mapfg", "mapovl"].map(function (n) { return '<div class="vm-maplayer" data-r="' + n + '"></div>'; }).join("") +
		'</div></div><div class="vm-mapprof" data-r="mapprof"></div>';
	this.sim = this.readSimNow();
	this.syncFlight();
	this.pollMetar(false);
};

MapPage.prototype.hidden = function () { this.box = null; };

MapPage.prototype.dirty = function () {
	var self = this;
	if (!this.isOn() || this.renderTimer) return;
	this.renderTimer = setTimeout(function () { self.renderTimer = null; self.render(); }, 60);
};

MapPage.prototype.save = function () {
	this.settings.mapRange = this.mapRange;
	try { if (typeof SetStoredData === "function") SetStoredData(STORE_KEY, JSON.stringify(this.settings)); } catch (e) { /* ignore */ }
};

MapPage.prototype.flash = function (text, isError) { this.ui.flash(ascii(text), isError); };

// replace a region only when its HTML changed
MapPage.prototype.region = function (name, html) {
	var el = this.regions[name];
	if (!el || !this.box.contains(el)) {
		el = this.box.querySelector('[data-r="' + name + '"]');
		this.regions[name] = el;
		this.cache[name] = null;
	}
	if (!el || this.cache[name] === html) return false;
	el.innerHTML = html;
	this.cache[name] = html;
	return true;
};

MapPage.prototype.render = function () {
	clearTimeout(this.renderTimer);
	this.renderTimer = null;
	if (!this.isOn()) return;
	this.region("mapinfo", this.mapInfoHtml());
	this.region("mapctl", this.mapCtlHtml());
	this.region("mapfilt", this.mapFiltHtml());
	var mb = this.mapBoxHtml();
	this.region("mapbg", mb.bg);
	this.region("maprt", mb.rt || "");
	this.drawCharts();
	this.region("maptr", mb.tr);
	this.region("mapfg", mb.fg);
	this.region("mapovl", mb.ovl);
	this.region("mapprof", this.mapProfHtml());
	this.layout();
};

// the map fills the rest of the screen (at least 14 lines); a new size draws it again
MapPage.prototype.layout = function () {
	var scroll = this.ui.scroll, px = FONT_PX[this.ui.settings.font] || 15;
	var mb = this.box && this.box.querySelector(".vm-mapbox");
	if (!mb || !scroll.clientHeight) return;
	var topOf = function (el) { return el.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop; };
	var padB = 24;
	try { padB = parseFloat(window.getComputedStyle(scroll).paddingBottom) || 24; } catch (e) { /* default */ }
	// the profile (when shown) sits under the map
	var pb = this.box.querySelector(".vm-mapprof"), ph = pb && pb.innerHTML ? this.profH() : 0;
	if (pb && pb._h !== ph) { pb._h = ph; pb.style.height = ph + "px"; pb.style.display = ph ? "block" : "none"; }
	var mh = Math.max(Math.round(scroll.clientHeight - topOf(mb) - padB - (ph ? ph + px * 0.5 : 0)), px * 14);
	if (mb._h !== mh) { mb._h = mh; mb.style.height = mh + "px"; }
	// the FILTER column: as high as the map, shown or not
	var fc = this.box.querySelector(".vm-mapfilt");
	if (fc) {
		var fon = this.settings.mapFilter ? "block" : "none";
		if (fc._h !== mh) { fc._h = mh; fc.style.height = mh + "px"; }
		if (fc.style.display !== fon) fc.style.display = fon;
	}
	var mw = mb.clientWidth;
	if (mw && (mw !== this.mapW || mh !== this.mapH)) { this.mapW = mw; this.mapH = mh; this.dirty(); }
};

// once a second
MapPage.prototype.tick = function () {
	var s = this.sampleFlight();
	if (!this.isOn()) return;
	this.sim = s;
	this.syncFlight();
	this.pollMetar(false);
	this.render();
};

// position, take-off, trail: once a second, on every page
MapPage.prototype.sampleFlight = function () {
	var s = this.readSimNow();
	if (!s) return null;
	if (this.wasOnGround === true && !s.onGround && s.zulu !== null) this.takeoffZulu = s.zulu;
	this.wasOnGround = s.onGround;
	var last = this.trail[this.trail.length - 1];
	if (!s.onGround && (!last || distNm(last.lat, last.lon, s.lat, s.lon) > 0.25)) {
		this.trail.push({ lat: s.lat, lon: s.lon });
		if (this.trail.length > 3000) this.trail = this.trail.filter(function (p, i) { return i % 2 === 0; });
	}
	return s;
};

// The SayIntentions flight, and SimBrief: loaded when the page is open and the Pilot ID is set,
// again when the Pilot ID changes or SETUP loaded another plan.
MapPage.prototype.syncFlight = function () {
	var src = this.ui.sources, fd = src && src.si && src.si.ok ? src.si.fd : null, cf = (fd && fd.current_flight) || {};
	var up = function (v) { return String(v === null || v === undefined ? "" : v).trim().toUpperCase(); };
	var from = up(cf.flight_origin || cf.flight_plan_origin), to = up(cf.flight_destination);
	this.progress = from && to ? { from: from, to: to } : null;
	// origin / destination with their position (SayIntentions first, SimBrief of SETUP second)
	var aps = src && src.airports ? src.airports() : {};
	var mk = function (a) {
		if (!a || !a.icao || typeof a.lat !== "number" || typeof a.lon !== "number" || !isFinite(a.lat) || !isFinite(a.lon) || (!a.lat && !a.lon)) return null;
		return { ident: a.icao, name: a.name || "", lat: a.lat, lon: a.lon, type: "apt", alt: 0, t: null };
	};
	var o = mk(aps.orig), d = mk(aps.dest);
	var key = o && d && o.ident !== d.ident ? [o.ident, o.lat.toFixed(3), o.lon.toFixed(3), d.ident, d.lat.toFixed(3), d.lon.toFixed(3)].join("|") : "";
	if (key !== this.siKey) {
		this.siKey = key;
		this.siOfp = key ? { si: true, origin: o, dest: d, fixes: [o, d], alternate: null, schedOff: null, route: "", callsign: "", units: "kg" } : null;
		if (!this.ofp) this.metarKey = "";
	}
	var id = String(this.ui.settings.simbriefId || "").trim(), sb = src && src.sb;
	var sbKey = id + "|" + (sb ? (sb.orig ? sb.orig.icao : "") + "-" + (sb.dest ? sb.dest.icao : "") : "");
	if (sbKey !== this.sbKey && !this.sbBusy) {
		this.sbKey = sbKey;
		if (id) this.loadSimBrief(true);
		else { this.ofp = null; this.sbInfo = ""; this.metarKey = ""; }
	}
};

// the route on the map: SimBrief, else the SayIntentions flight
MapPage.prototype.plan = function () { return this.ofp || this.siOfp; };

MapPage.prototype.loadSimBrief = function (silent) {
	var self = this, id = String(this.ui.settings.simbriefId || "").trim();
	if (!id) { if (!silent) this.flash("Enter your SimBrief Pilot ID on SETUP first.", true); return; }
	if (this.sbBusy) return;
	this.sbBusy = true;
	this.sbInfo = "Loading from SimBrief...";
	this.dirty();
	getJson("/api/simbrief?id=" + encodeURIComponent(id), 20000, function (err, d) {
		self.sbBusy = false;
		var o = d ? parseOfp(d) : { error: "SimBrief not reachable (" + err + ")" };
		if (o.error) {
			self.sbInfo = o.error;
			if (!silent) self.flash(o.error, true);
		} else {
			self.ofp = o;
			self.metarKey = "";
			self.sbInfo = o.origin.ident + " - " + o.dest.ident + ", " + (o.fixes.length - 2) + " waypoints";
			if (!silent) self.flash("SimBrief plan loaded: " + o.origin.ident + " - " + o.dest.ident);
		}
		self.dirty();
	});
};

// a button of the page -> true when it was one of the map's
MapPage.prototype.action = function (a, x) {
	var s = this.settings;
	if (this.mapsToolAction(a, x)) return true;
	switch (a) {
		case "map-mode": this.mapMode = x; return true;
		case "map-layer":
			if (DEFAULTS[x] === undefined || typeof DEFAULTS[x] !== "boolean") return true;
			s[x] = !s[x];
			if (s[x] && isChart(x)) oneChart(s, x);      // one chart at a time: VFR, TERRAIN, IFR HI or IFR LO
			this.save();
			if (x === "mapMetar" && s.mapMetar) this.pollMetar(true);
			return true;
		case "map-detail":
			if (VFR_DETAIL[x] === undefined) return true;
			s.mapVfrDetail = x;
			this.save();
			return true;
		case "map-zoom":
			this.zoom(Number(x));
			return true;
		case "map-sbload": this.ui.releaseFocus(); this.loadSimBrief(false); return true;
	}
	return false;
};

MapPage.prototype.zoom = function (dir) {
	var ri = RANGES.indexOf(this.mapRange);
	if (ri < 0) ri = 2;
	this.mapRange = RANGES[Math.max(0, Math.min(RANGES.length - 1, ri + dir))];
	this.mapMode = "plane";
	this.save();
};

// a tap that is no button
MapPage.prototype.tap = function (e) { return this.mapsTap(e); };

// wheel over the map zooms; two fingers zoom (one step each time the gap grows or shrinks by a third)
MapPage.prototype.hook = function () {
	var self = this, root = this.root;
	var wheel = function (e) {
		if (!self.isOn() || !insideClass(e.target, root, "vm-mapbox")) return;
		var dir = e.deltaY !== undefined ? e.deltaY : -(e.wheelDelta || 0);
		if (e.preventDefault) e.preventDefault();
		if (e.stopPropagation) e.stopPropagation();
		if (!dir || Date.now() - (self.mapWheelAt || 0) < 180) return;      // touchpads send many events
		self.mapWheelAt = Date.now();
		self.zoom(dir < 0 ? -1 : 1);
		self.render();
	};
	root.addEventListener("wheel", wheel, { passive: false });
	var pinch = null;
	var gap = function (t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy) || 1; };
	root.addEventListener("touchstart", function (e) {
		if (!self.isOn() || !insideClass(e.target, root, "vm-mapbox")) return;
		if (e.touches.length >= 2) { pinch = { d: gap(e.touches) }; if (e.cancelable) e.preventDefault(); }
	}, { passive: false });
	root.addEventListener("touchmove", function (e) {
		if (!pinch || e.touches.length < 2) return;
		var r = gap(e.touches) / pinch.d;
		if (r > 1.33 || r < 0.75) {
			pinch.d = gap(e.touches);
			self.zoom(r > 1 ? -1 : 1);
			self.render();
		}
		if (e.cancelable) e.preventDefault();
	}, { passive: false });
	var end = function (e) { if (e.touches.length < 2) pinch = null; };
	root.addEventListener("touchend", end);
	root.addEventListener("touchcancel", end);
	window.addEventListener("resize", function () { if (self.isOn()) self.layout(); });
};

// ---- the info boxes --------------------------------------------------------------------------

function infoBox(title, value, cls) { return { title: title, value: value, cls: cls || "" }; }

function infoRows(rows) {
	return '<div class="vm-chips">' + rows.map(function (r) {
		var w = Math.floor(1000 / r.length) / 10;
		return '<div class="vm-chiprow">' + r.map(function (b) {
			return '<div class="vm-chip" style="width:' + (b.w || w) + '%"><div class="vm-chipin' + (b.cls ? " " + b.cls : "") + '">' +
				'<div class="vm-chipt">' + esc(b.title) + '</div><div class="vm-chipv">' + b.value + "</div></div></div>";
		}).join("") + "</div>";
	}).join("") + "</div>";
}

function pad3(n) {
	n = Math.round(((n % 360) + 360) % 360) || 360;
	return (n < 10 ? "00" : n < 100 ? "0" : "") + n;
}

// UTC seconds of the take-off: seen here (in the air after being on the ground), else the
// planned take-off of the SimBrief plan
MapPage.prototype.planBase = function () {
	if (this.takeoffZulu !== null) return this.takeoffZulu;
	return this.ofp && this.ofp.schedOff !== null ? this.ofp.schedOff : null;
};

// seconds a - b on a 24 h clock, -12 h .. +12 h
function clockDiff(a, b) {
	var d = ((a - b) % 86400 + 86400) % 86400;
	return d > 43200 ? d - 86400 : d;
}

MapPage.prototype.mapInfoHtml = function () {
	var s = this.sim, o = this.plan(), st = this.settings, dash = '<span class="vm-dim">--</span>';
	var prog = s && o ? routeProgress(o.fixes, s.lat, s.lon) : null;
	var moving = s && s.gs > 30;
	var gs = s ? Math.round(s.gs) + " kt" : dash;
	var alt = dash;
	if (s && s.alt !== null) {
		alt = thousands(Math.round(s.alt / 10) * 10) + " ft";
		if (s.vs !== null && Math.abs(s.vs) >= 200) alt += ' <span class="vm-dim">' + (s.vs > 0 ? "+" : "-") + thousands(Math.round(Math.abs(s.vs) / 50) * 50) + "</span>";
	}
	var hdg = s && s.hdg !== null ? pad3(s.hdg) + ' <span class="vm-dim">/ ' + pad3(s.trk) + "</span>" : dash;
	var wind = dash;
	if (s && s.windDir !== null && s.windKt !== null) {
		var wc = windComponents(s.windDir, s.windKt, s.trk || 0);
		wind = pad3(s.windDir) + "/" + Math.round(s.windKt) + ' <span class="vm-dim">' + (wc.head >= 0 ? "H" + wc.head : "T" + -wc.head) +
			" X" + Math.abs(wc.cross) + (wc.cross > 0 ? "R" : wc.cross < 0 ? "L" : "") + "</span>";
	}
	var utc = s && s.zulu !== null ? zulu(s.zulu) : dash;
	var next = dash;
	if (prog) {
		var nf = o.fixes[prog.next];
		next = esc(nf.ident) + " " + Math.round(prog.nextDist) + " nm" + (moving ? ' <span class="vm-dim">' + hhmm(prog.nextDist / s.gs * 3600) + "</span>" : "");
		// PLAN: early / late at the next waypoint against the plan
		var base = this.planBase();
		if (st.mapPlan && moving && !o.si && base !== null && nf.t !== null && nf.t !== undefined && s.zulu !== null) {
			var late = Math.round(clockDiff(s.zulu + prog.nextDist / s.gs * 3600, base + nf.t) / 60);
			next += Math.abs(late) < 1 ? ' <span class="vm-ok">on time</span>'
				: late > 0 ? ' <span class="vm-late">+' + late + " min</span>" : ' <span class="vm-ok">' + late + " min</span>";
		}
	}
	var dest = o ? esc(o.dest.ident) + (prog ? " " + thousands(Math.round(prog.dtg)) + " nm" : "") : dash;
	var ete = moving && prog ? prog.dtg / s.gs * 3600 : null;
	var eta = ete !== null ? hhmm(ete) + ' <span class="vm-dim">ETA</span> ' + (s.zulu !== null ? zulu(s.zulu + ete) : "--") : dash;
	var fuel = dash;
	if (s && s.fuelLb !== null && s.fuelLb !== undefined) {
		var lb = this.ofp && this.ofp.units === "lb", k = lb ? 1 : 0.45359237, unit = lb ? " lb" : " kg";
		fuel = thousands(Math.round(s.fuelLb * k)) + unit;
		if (ete !== null && s.flowPph > 0) {
			var left = (s.fuelLb - s.flowPph * ete / 3600) * k;
			fuel += ' <span class="vm-dim">DEST ~' + thousands(Math.max(0, Math.round(left))) + "</span>";
		}
	}
	var row2 = [infoBox(o && o.si ? "DEST (SAYINTENTIONS)" : "NEXT WPT", o && o.si ? dest : next), infoBox("ETE / ETA", eta), infoBox("FUEL / AT DEST", fuel)];
	if (!(o && o.si)) row2.splice(1, 0, infoBox("DEST / DTG", dest));
	// TOD: distance and time to the top of descent of the SimBrief plan
	if (st.mapTod && this.ofp && o === this.ofp) {
		var tod = dash, ti = o.fixes.map(function (x) { return x.ident; }).indexOf("TOD");
		if (ti < 0) tod = '<span class="vm-dim">not in plan</span>';
		else if (prog) {
			if (prog.next > ti) tod = '<span class="vm-dim">passed</span>';
			else {
				var dt = prog.nextDist;
				for (var q = prog.next; q < ti; q++) dt += distNm(o.fixes[q].lat, o.fixes[q].lon, o.fixes[q + 1].lat, o.fixes[q + 1].lon);
				tod = Math.round(dt) + " nm" + (moving ? ' <span class="vm-dim">' + hhmm(dt / s.gs * 3600) + "</span>" : "");
			}
		}
		row2.splice(2, 0, infoBox("TOD", tod));
	}
	var row1 = [infoBox("GS", gs), infoBox("ALT / VS", alt), infoBox("HDG / TRK", hdg), infoBox("WIND / HEAD-X", wind), infoBox("UTC", utc)];
	// TERRAIN: the highest ground in the next 10 nm along the track and the room above it
	if (st.mapTerrain) {
		var ta = s ? this.options.charts.ahead(s, 10) : null, tv = dash, tcls = "";
		if (ta) {
			var room = s.alt !== null ? s.alt - ta.maxFt : null;
			tv = thousands(Math.round(ta.maxFt / 10) * 10) + " ft";
			if (room !== null && !s.onGround) {
				tv += ' <span class="' + (room < 100 ? "vm-late" : room < 1000 ? "vm-warnt" : "vm-dim") + '">' + (room < 0 ? "ABOVE YOU" : "+" + thousands(Math.round(room / 10) * 10)) + "</span>";
				tcls = room < 100 ? "warn" : room < 1000 ? "caution" : "";
			}
		} else if (s) tv = '<span class="vm-dim">loading</span>';
		row1.splice(2, 0, infoBox("TERRAIN 10 NM", tv, tcls));
	}
	return infoRows([row1, row2]);
};

// ---- the FILTER column ------------------------------------------------------------------------

var LAYERS = [
	["mapTrail", "Trail", "Your flown track"],
	["mapTod", "TOD", "Distance and time to the top of descent of the SimBrief plan"],
	["mapPlan", "Plan", "Planned level and time at the waypoints of the SimBrief plan; early or late at the next one"],
	["mapPlaces", "Places", "Cities and big airports"],
	["mapMetar", "METAR", "Weather at departure, destination and alternate (real-world METAR through VFRaTc Link)"],
	["mapProfile", "Profile", "Vertical profile of the route under the map (without a SimBrief plan and TERRAIN on: the terrain ahead)"],
];
var CHART_LAYERS = [
	["mapVfr", "VFR", "VFR chart: open flightmaps airspaces, airfields and frequencies (Europe) on a terrain map - in the chosen detail up to 150 NM, above an overview"],
	["mapTerrain", "Terrain", "Terrain against your altitude: grey more than 1000 ft below you, yellow within 1000 ft, red within 100 ft or higher, green on the ground; terrain ahead and in the profile"],
	["mapIfrHi", "IFR HI", "IFR high: airways for high levels, high VORs - from the sim's navigation data, 160 NM range or less"],
	["mapIfrLo", "IFR LO", "IFR low: airways for low levels, VORs, NDBs, fix names - from the sim's navigation data, 80 NM range or less"],
];
var VFR_DETAIL = { L: -1, N: 0, H: 1 };
var VFR_FULL_NM = 150;      // the VFR chart in the chosen detail up to here, above: the overview only
var FILTER_VFR = [
	["mapVfrOver", "Chart overlay", "open flightmaps: airspaces, airfields, frequencies, reporting points (off: the terrain map only)"],
	["mapVfrTint", "Height colours", "Terrain tinted by height like a paper chart (off: plain land)"],
	["mapRelief", "Relief", "Hill shading (VFR and TERRAIN)"],
];
var FILTER_IFR = [
	["mapIfrAwy", "Airways", "Airway lines"],
	["mapIfrAwyNames", "Airway names", "Airway name and minimum altitude in boxes"],
	["mapIfrVor", "VOR", "VORs with ident and frequency"],
	["mapIfrNdb", "NDB", "NDBs with ident and frequency (IFR LO)"],
	["mapIfrFix", "Fixes", "Waypoints on the airways (triangles)"],
	["mapIfrFixNames", "Fix names", "Names of the waypoints when zoomed in"],
];
var FILTER_OBST = [
	["obstWind", "Wind turbines", "Wind turbines (OpenStreetMap, BAZL): 150 m when the height is not known"],
	["obstPower", "Power lines", "High voltage lines and railway wires - height by voltage when not known"],
	["obstCable", "Cable cars", "Cable cars, gondolas, chair lifts, goods ropes - deadly in the valleys"],
	["obstMast", "Masts / towers", "Masts, towers, chimneys, cranes, buildings (30 m and higher; far out only 100 m and higher)"],
];
var FILTER_APT = [
	["mapApt", "Airports", "Airports of the sim: filled ring = hard runway, the line = the longest runway; runways to scale when close"],
	["mapHeli", "Heliports / helipads", "Heliports of the sim (H in a ring), helipads at airports when close"],
];
var FILTER_WX = [
	["mapWxDots", "METAR dots", "Real-world METAR at the airports: green VFR, blue MVFR, red IFR, magenta LIFR (aviationweather.gov) - the sim's weather is the same only with live weather"],
	["mapRadar", "Rain radar", "Real-world rain radar (RainViewer), the newest picture (every 10 minutes)"],
	["mapWind", "Wind", "The wind of the sim, bottom right of the map"],
];
var FILTER_TOOLS = [
	["mapTap", "Tap info / measure", "Tap the map: the airport (runways, frequencies, METAR), heliport or obstacle there, or a place - with the line, bearing, distance and time from you"],
	["mapNearest", "Nearest", "The nearest airports, tap one for the line and the info; GLIDE: within your glide range"],
	["mapGlide", "Glide range", "How far you glide at the glide ratio, with the wind, staying 500 ft above the terrain"],
];
var FILTER_MAP = [
	["mapRoute", "Route", "Your route in magenta: the SimBrief plan, else the SayIntentions flight (a straight line)"],
	["mapRouteNames", "Waypoint names", "Names of the waypoints of your route"],
].concat(LAYERS);

function isChart(k) { return CHART_LAYERS.some(function (l) { return l[0] === k; }); }
// only one chart is on: "keep", or else the first one that is on
function oneChart(st, keep) {
	CHART_LAYERS.forEach(function (l) {
		if (!keep && st[l[0]]) keep = l[0];
		else if (l[0] !== keep) st[l[0]] = false;
	});
}

MapPage.prototype.mapFiltHtml = function () {
	var st = this.settings;
	var row = function (l, off) {
		return '<button type="button" class="vm-filt' + (st[l[0]] ? " on" : "") + (off ? " off" : "") + '" data-a="map-layer" data-x="' + l[0] + '"' + tip(l[2]) + ">" +
			'<span class="vm-filtbox"></span>' + esc(l[1]) + "</button>";
	};
	var head = function (s) { return '<div class="vm-filth">' + s + "</div>"; };
	var vfrOff = !st.mapVfr, ifrOff = !st.mapIfrHi && !st.mapIfrLo;
	var h = head("CHART") + '<div class="vm-filtcharts">' + CHART_LAYERS.map(function (l) {
		return '<button type="button" class="vm-layer' + (st[l[0]] ? " on" : "") + '" data-a="map-layer" data-x="' + l[0] + '"' + tip(l[2] + " - one chart at a time") + ">" + l[1] + "</button>";
	}).join("") + "</div>";
	h += head("VFR") + FILTER_VFR.map(function (l) { return row(l, l[0] === "mapRelief" ? vfrOff && !st.mapTerrain : vfrOff); }).join("");
	h += '<div class="vm-filtsub">DETAIL</div><div class="vm-filtseg">' + seg([
		{ a: "map-detail", x: "L", html: "LOW", on: st.mapVfrDetail === "L", tip: "VFR chart: less detail, bigger text (one zoom level coarser)" },
		{ a: "map-detail", x: "N", html: "NORM", on: st.mapVfrDetail === "N", tip: "VFR chart: normal detail for the range" },
		{ a: "map-detail", x: "H", html: "HIGH", on: st.mapVfrDetail === "H", tip: "VFR chart: more detail, smaller text (one zoom level finer)" },
	]) + "</div>" + '<div class="vm-filtnote">Up to ' + VFR_FULL_NM + " NM as chosen, above: overview</div>";
	h += head("OBSTACLES") + row(["mapObst", "Obstacles", "Obstacles coloured against your altitude like TERRAIN: grey more than 1000 ft below you, yellow within 1000 ft, red within 100 ft or higher - 40 NM range or less (lines 25 NM)"]) +
		FILTER_OBST.map(function (l) { return row(l, !st.mapObst); }).join("");
	h += head("AIRPORTS") + FILTER_APT.map(function (l) { return row(l); }).join("");
	h += head("WEATHER") + FILTER_WX.map(function (l) { return row(l); }).join("");
	h += head("TOOLS") + FILTER_TOOLS.map(function (l) {
		var r = row(l);
		if (l[0] === "mapGlide") {
			r += '<div class="vm-filtstep' + (st.mapGlide ? "" : " off") + '"><span>GLIDE 1:' + st.mapGlideRatio + "</span>" +
				'<button type="button" class="vm-step" data-a="map-glide" data-x="-"' + tip("Worse glide (a steeper descent)") + ">-</button>" +
				'<button type="button" class="vm-step" data-a="map-glide" data-x="+"' + tip("Better glide (glider: 30 - 40, light aircraft about 8 - 10)") + ">+</button></div>";
		}
		if (l[0] === "mapNearest") {
			r += row(["mapNearHeli", "with heliports", "NEAREST also lists heliports (helicopters)"], !st.mapNearest) +
				'<div class="vm-filtseg' + (st.mapNearest ? "" : " off") + '">' + seg([0, 2000, 4000, 6000].map(function (ft) {
					return { a: "map-nearmin", x: String(ft), html: ft ? ft / 1000 + "K" : "ANY", on: st.mapNearMin === ft, tip: ft ? "NEAREST: runways of " + ft + " ft and longer" : "NEAREST: every runway" };
				})) + "</div>";
		}
		return r;
	}).join("");
	h += head("MAP") + FILTER_MAP.map(function (l) { return row(l, l[0] === "mapRouteNames" && !st.mapRoute); }).join("");
	h += head("IFR") + FILTER_IFR.map(function (l) { return row(l, ifrOff || (l[0] === "mapIfrNdb" && !st.mapIfrLo)); }).join("");
	return h;
};

// ---- the control row ---------------------------------------------------------------------------

MapPage.prototype.mapCtlHtml = function () {
	var o = this.plan(), pr = this.progress, st = this.settings, id = String(this.ui.settings.simbriefId || "").trim();
	oneChart(st);
	var h = '<div class="vm-mapctl"><div class="vm-mapseg">' + seg([
		{ a: "map-mode", x: "plane", html: "Plane", on: this.mapMode === "plane", tip: "Follow the aircraft" },
		{ a: "map-mode", x: "route", html: "Route", on: this.mapMode === "route", tip: "Show the whole route" },
	]) + "</div>" +
		'<button type="button" class="vm-step" data-a="map-zoom" data-x="-1"' + tip("Zoom in (or mouse wheel / two fingers on the map)") + ">-</button>" +
		'<span class="vm-maprange">' + (this.mapMode === "route" && o ? "FIT" : this.mapRange + " NM") + "</span>" +
		'<button type="button" class="vm-step" data-a="map-zoom" data-x="1"' + tip("Zoom out (or mouse wheel / two fingers on the map)") + ">+</button>" +
		'<button type="button" class="vm-toggle' + (st.mapTrackUp ? " on" : "") + '" data-a="map-layer" data-x="mapTrackUp"' +
		tip("Track up: the map turns with your track (PLANE mode). Off: north up") + ">" + (st.mapTrackUp ? "TRK UP" : "N UP") + "</button>";
	var info, warn = false;
	if (this.sbBusy) info = "Loading from SimBrief...";
	else if (this.ofp) {
		info = "SimBrief " + this.ofp.origin.ident + " - " + this.ofp.dest.ident + (this.ofp.route ? ": " + this.ofp.route : "");
		if (pr && (pr.from !== this.ofp.origin.ident || pr.to !== this.ofp.dest.ident)) {
			info = "SimBrief plan " + this.ofp.origin.ident + " - " + this.ofp.dest.ident + " is not the SayIntentions flight " + pr.from + " - " + pr.to + ". Reload it?";
			warn = true;
		}
	} else if (o) info = "SayIntentions flight " + o.origin.ident + " - " + o.dest.ident + (id ? " (SimBrief: " + (this.sbInfo || "no plan") + ")" : " - a SimBrief Pilot ID on SETUP shows the whole route");
	else if (id) { info = this.sbInfo || "No SimBrief plan loaded."; warn = !!this.sbInfo && !this.ofp; }
	else info = "No route: enter your SimBrief Pilot ID on SETUP, or start a SayIntentions flight.";
	h += '<span class="vm-mapinfo' + (warn ? " warn" : "") + '"' + tip(info) + ">" + esc(info) + "</span>";
	if (id) h += '<button type="button" class="vm-mini" data-a="map-sbload"' + tip("Load your latest SimBrief flight plan") + ">" + (this.ofp ? "RELOAD" : "LOAD") + "</button>";
	else h += '<button type="button" class="vm-mini" data-a="page" data-x="setup"' + tip("Open SETUP to enter your SimBrief Pilot ID") + ">SETUP</button>";
	return h + '<button type="button" class="vm-mini' + (st.mapFilter ? " on" : "") + '" data-a="map-layer" data-x="mapFilter"' +
		tip((st.mapFilter ? "Hide" : "Show") + " the FILTER column: what the map shows (chart, VFR detail, obstacles, airports, weather, tools ...)") + ">FILTER</button></div>";
};

// METAR for departure, destination and alternate: when the page opens and every 10 minutes
MapPage.prototype.pollMetar = function (force) {
	var self = this, o = this.plan();
	if (!this.settings.mapMetar || this.metarBusy) return;
	var list = o ? [["DEP", o.origin.ident], ["DEST", o.dest.ident]].concat(o.alternate ? [["ALTN", o.alternate.ident]] : []) : [];
	var key = list.map(function (x) { return x[1]; }).join(",");
	if (!list.length) { this.metars = []; this.metarKey = ""; return; }
	if (!force && key === this.metarKey && Date.now() - this.metarAt < 600000) return;
	this.metarBusy = true;
	this.metarKey = key;
	this.metarAt = Date.now();
	var left = list.length, res = [];
	list.forEach(function (x, i) {
		getText(self.options.metarUrl + encodeURIComponent(x[1]), 10000, function (err, text) {
			var line = !err && text ? String(text).split("\n")[0].trim() : "";
			res[i] = { role: x[0], icao: x[1], text: /^[A-Z0-9]{4} /.test(line) ? line : "" };
			if (--left === 0) { self.metars = res; self.metarBusy = false; self.dirty(); }
		});
	});
};

// ---- the map ----------------------------------------------------------------------------------

MapPage.prototype.chartOpts = function () {
	var st = this.settings;
	oneChart(st);
	var o = { vfr: !!st.mapVfr, terrain: !!st.mapTerrain, light: !!st.mapVfr, ifrHi: !!st.mapIfrHi, ifrLo: !!st.mapIfrLo,
		alt: this.sim ? this.sim.alt : null, onGround: this.sim ? !!this.sim.onGround : true,
		vfrOver: !!st.mapVfrOver, vfrTint: !!st.mapVfrTint, relief: !!st.mapRelief, detail: VFR_DETAIL[st.mapVfrDetail] || 0, vfrFullNm: VFR_FULL_NM,
		awy: !!st.mapIfrAwy, awyNames: !!st.mapIfrAwyNames, vor: !!st.mapIfrVor, ndb: !!st.mapIfrNdb, fix: !!st.mapIfrFix, fixNames: !!st.mapIfrFixNames };
	// the extra layers (charts-extra.js)
	var sim = this.sim, pick = st.mapTap ? this.mapPick : null;
	o.obst = !!st.mapObst; o.obstWind = !!st.obstWind; o.obstPower = !!st.obstPower; o.obstCable = !!st.obstCable; o.obstMast = !!st.obstMast;
	o.apt = !!st.mapApt; o.heli = !!st.mapHeli; o.wxDots = !!st.mapWxDots; o.radar = !!st.mapRadar;
	o.glide = !!st.mapGlide && !!sim && !sim.onGround; o.glideRatio = st.mapGlideRatio;
	o.measure = pick && sim ? { lat: pick.lat, lon: pick.lon } : null;
	o.sim = sim || null;
	if (sim) { o.windDir = sim.windDir; o.windKt = sim.windKt; }
	o.extra = o.obst || o.apt || o.heli || o.wxDots || o.radar || o.glide || !!o.measure;
	o.needDem = o.obst || o.glide;
	o.extraKey = [o.obst, o.obstWind, o.obstPower, o.obstCable, o.obstMast, o.apt, o.heli, o.wxDots, o.radar, o.glide ? o.glideRatio : 0,
		o.measure ? o.measure.lat.toFixed(4) + "," + o.measure.lon.toFixed(4) : "", (o.glide || o.measure) && sim ? sim.lat.toFixed(3) + "," + sim.lon.toFixed(3) : "",
		o.obst && o.alt !== null ? Math.floor(o.alt / 100) : "", o.onGround].join(",");
	return o;
};

MapPage.prototype.drawCharts = function () {
	var c = this.options.charts, o = this.chartOpts();
	var box = this.box.querySelector('[data-r="mapchart"]'), mb = this.box.querySelector(".vm-mapbox");
	if (mb) { var v = o.vfr && this.mapView ? " vfr" : ""; if (mb._v !== v) { mb._v = v; mb.className = "vm-mapbox" + v; } }
	c.obstOn = !!o.obst;
	c.draw(box, this.mapView, o);
};

// why there is no aircraft: no Link, or no sim
MapPage.prototype.waitText = function () {
	var l = this.ui.options.link, st = l && l.state, up = l && Date.now() - (l.at || 0) < 5000;
	if (!up) return "Waiting for VFRaTc Link on the sim PC ...";
	var ss = st && st.simState ? String(st.simState) : "";
	return "Waiting for the sim" + (ss ? " (" + ss + ")" : "") + " - your aircraft shows up here when MSFS runs.";
};

MapPage.prototype.mapBoxHtml = function () {
	var st = this.settings, co = this.chartOpts(), o = this.plan();
	if (!this.sim && !o) {
		this.mapView = null;
		return { bg: "", rt: "", tr: "", fg: "", ovl: '<div class="vm-mapempty"><div class="vm-mapwait">' + esc(this.waitText()) + "</div>" +
			'<div class="vm-dim">The map shows your aircraft, and your route once a SimBrief plan is loaded (SETUP) or a SayIntentions flight runs.</div></div>' };
	}
	var mode = this.mapMode === "route" && o ? "route" : "plane";
	var r = mapHtml({ w: this.mapW || 800, h: this.mapH || 420, ofp: o, sim: this.sim, mode: mode, range: this.mapRange,
		fontPx: FONT_PX[this.ui.settings.font] || 15, traffic: null, trackUp: st.mapTrackUp,
		trail: st.mapTrail ? this.trail : null, places: st.mapPlaces, planBase: st.mapPlan && o && !o.si ? this.planBase() : null, light: !!co.light,
		route: st.mapRoute, routeNames: st.mapRouteNames, over: !!(co.vfr || co.terrain) });
	this.mapView = r.view || null;
	// notes, legend and METAR: a layer of their own on top (they change rarely)
	var html = "", notes = [];
	if (!this.sim) notes.push(this.waitText());
	if (co.vfr || co.terrain || co.ifrHi || co.ifrLo || co.obst || co.radar || co.wxDots) {
		var c = this.options.charts;
		if (c.vfrNote) notes.push(c.vfrNote);
		if (c.ifrNote) notes.push(c.ifrNote);
		if (c.extraNote) notes.push(c.extraNote);
		if (co.radar && c.radarAge && c.radarAge() !== null) notes.push("Radar " + c.radarAge() + " min old");
		html += '<div class="vm-mapattr">' + esc(c.attribution(co)) + "</div>";
		// what the terrain colours mean (TERRAIN on the dark map)
		if (co.terrain && !co.vfr) {
			html += '<div class="vm-terlegend">' + (this.sim && this.sim.onGround
				? '<span class="vm-tl g"></span>ON GROUND'
				: '<span class="vm-tl n"></span>&gt;1000 FT BELOW<span class="vm-tl y"></span>&lt;1000 FT<span class="vm-tl r"></span>&lt;100 FT / ABOVE') + "</div>";
		}
	}
	if (notes.length) html += '<div class="vm-mapnote">' + notes.map(esc).join("<br/>") + "</div>";
	// METAR bottom left
	if (st.mapMetar && this.metars && this.metars.length) {
		html += '<div class="vm-mapmetar">' + this.metars.map(function (m) {
			return '<div><span class="vm-mapatck">' + m.role + "</span>" + (m.text ? esc(m.text) : esc(m.icao) + ' <span class="vm-dim">no METAR</span>') + "</div>";
		}).join("") + "</div>";
	}
	this.mapNotesN = notes.length;      // the wind arrow goes above the notes
	html += this.mapToolsHtml();
	return { bg: r.bg, rt: r.rt, tr: r.tr, fg: r.fg, ovl: html };
};

// the profile: the SimBrief route (with the terrain under it when TERRAIN is on), or without a
// plan and TERRAIN on, the ground straight ahead (20 nm)
MapPage.prototype.mapProfHtml = function () {
	var st = this.settings, c = this.options.charts, w = this.mapW || 800;
	if (!st.mapProfile) return "";
	var terrainOn = st.mapTerrain;
	if (this.ofp) {
		return profileHtml({ w: w, h: this.profH(), ofp: this.ofp, sim: this.sim, fontPx: FONT_PX[this.ui.settings.font] || 15,
			terrain: terrainOn ? c.routeProfile(this.ofp.fixes, Math.min(240, Math.round(w / 4))) : null });
	}
	if (terrainOn && this.sim) return aheadProfileHtml({ w: w, h: this.profH(), sim: this.sim, terrain: c.trackProfile(this.sim, 20, 80) });
	return "";
};

MapPage.prototype.profH = function () {
	return Math.round((FONT_PX[this.ui.settings.font] || 15) * 6.5);
};

// ---- into the window ------------------------------------------------------------------------------
// called once by src/web/link-app.js (the device page): the window gets a MAP page
export function registerMap() {
	VfraiUi.addPage({ id: "map", label: "Map", create: function (ui) { return new MapPage(ui); } });
}
