// VFRaTc MAP (device page only) - the MAP tools, ported from BATCtoEFB src/ui/maps-tools.js.
// Each one is switched on the FILTER column:
//   tap      a tap on the map: the airport / heliport / obstacle under it, or a place - with
//            distance, bearing and time from the aircraft (a line on the map); airports with
//            runways, frequencies and METAR
//   NEAREST  the nearest airports (or heliports), tap one for the line and its info
//   wind     the wind of the sim as an arrow
// Changed for VFRaTc: no traffic (no TRAFFIC alert, no traffic list - VFRaTc has no traffic
// feed), frequencies are shown, not tuned; ASCII only (no degree sign). Only the HTML and the
// state here; charts-extra.js draws and finds things.

import { esc, attr, ascii } from "./text.js";

function tip(text) { return text ? ' title="' + attr(ascii(text)) + '"' : ""; }
function wrapDeg(d) { return ((d + 540) % 360 + 360) % 360 - 180; }
function thou(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function deg3(d) { return ("00" + Math.round(((d % 360) + 360) % 360 || 360)).slice(-3); }

export function distBrg(a, b) {
	var cosLat = Math.cos((a.lat + b.lat) / 2 * Math.PI / 180);
	var e = wrapDeg(b.lon - a.lon) * 60 * cosLat, n = (b.lat - a.lat) * 60;
	return { dist: Math.sqrt(e * e + n * n), brg: (Math.atan2(e, n) * 180 / Math.PI + 360) % 360 };
}

var FREQ_NAME = { 1: "ATIS", 2: "MULTICOM", 3: "UNICOM", 4: "CTAF", 5: "GND", 6: "TWR", 7: "CLR", 8: "APP", 9: "DEP", 10: "CTR", 11: "FSS", 12: "AWOS", 13: "ASOS" };
var OBST_NAME = { wind: "Wind turbine", mast: "Mast", tower: "Tower", chimney: "Chimney", crane: "Crane", building: "Building", bridge: "Bridge" };
export var GLIDE_RATIOS = [6, 8, 10, 12, 15, 18, 20, 25, 30, 40];

// time for a distance at the ground speed: "0:23" (empty when slow)
function ete(nm, gs) {
	if (!(gs > 30)) return "";
	var m = Math.round(nm / gs * 60);
	return Math.floor(m / 60) + ":" + ("0" + (m % 60)).slice(-2);
}

// where a point of the map is (a tap converts back through the projection)
function unproject(v, x, y) {
	var ra = v.rot * Math.PI / 180, rc = Math.cos(ra), rs = Math.sin(ra), cosLat = Math.max(0.2, Math.cos(v.lat * Math.PI / 180));
	var dx = (x - v.cx) / v.scale, dy = (v.cy - y) / v.scale;
	var qx = dx * rc + dy * rs, qy = -dx * rs + dy * rc;
	return { lat: v.lat + qy / 60, lon: wrapDeg(v.lon + qx / 60 / cosLat) };
}

function fmtLat(v) { var a = Math.abs(v); return Math.floor(a) + " " + ((a % 1) * 60).toFixed(1) + "'" + (v >= 0 ? "N" : "S"); }
function fmtLon(v) { var a = Math.abs(v); return ("00" + Math.floor(a)).slice(-3) + " " + ((a % 1) * 60).toFixed(1) + "'" + (v >= 0 ? "E" : "W"); }

// the tools as methods of the MAP page (map-page.js)
export function addTools(P) {
	// a click that is no button -> true when it was a tap on the map
	P.mapsTap = function (e) {
		var c = this.options.charts, st = this.settings;
		if (!this.isOn() || !c || !st.mapTap || !this.mapView) return false;
		var box = this.root.querySelector(".vm-mapbox");
		if (!box || !box.contains(e.target)) return false;
		var t = e.target;
		while (t && t !== box) { if (t.classList && (t.classList.contains("vm-mappop") || t.classList.contains("vm-mapside"))) return false; t = t.parentNode; }
		var r = box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
		var o = this.chartOpts() || {};
		var hit = c.pickAt ? c.pickAt(this.mapView, x, y, o) : null;
		if (hit && hit.kind === "apt") this.mapPick = { kind: "apt", a: hit.a, lat: hit.a[2], lon: hit.a[3] };
		else if (hit && hit.kind === "obst") this.mapPick = { kind: "obst", q: hit.q, top: hit.top, lat: hit.q[1], lon: hit.q[2] };
		else {
			var p = unproject(this.mapView, x, y);
			this.mapPick = { kind: "pt", lat: p.lat, lon: p.lon, ground: c.heightFt ? c.heightFt(p.lat, p.lon, 10) : null };
		}
		this.dirty();
		return true;
	};

	P.mapsToolAction = function (a, x) {
		var s = this.settings;
		switch (a) {
			case "map-tapclose": this.mapPick = null; return true;
			case "map-glide": {
				var i = GLIDE_RATIOS.indexOf(s.mapGlideRatio);
				if (i < 0) i = 2;
				s.mapGlideRatio = GLIDE_RATIOS[Math.max(0, Math.min(GLIDE_RATIOS.length - 1, i + (x === "+" ? 1 : -1)))];
				this.save();
				return true;
			}
			case "map-nearmin":
				s.mapNearMin = Math.max(0, Math.min(10000, parseInt(x, 10) || 0));
				this.save();
				return true;
			case "map-near": {
				var n = (this.nearList || []).filter(function (q) { return q.id === x; })[0];
				if (n) this.mapPick = { kind: "apt", a: [n.id, n.name, n.lat, n.lon, n.elev, n.rwys, n.freqs, n.helis], lat: n.lat, lon: n.lon };
				return true;
			}
		}
		return false;
	};

	// what the overlay of the map shows (popup, NEAREST, wind)
	P.mapToolsHtml = function () {
		var c = this.options.charts, st = this.settings, sim = this.sim, h = "";
		if (!c) return "";
		// wind of the sim
		if (st.mapWind && sim && sim.windKt !== undefined && sim.windKt !== null) {
			var rot = this.mapView ? this.mapView.rot || 0 : 0;
			// in the arrow's own em (0.7 of the map's): a note line is about 1.45 of them, the sources line 2
			var up = (this.mapNotesN || 0) * 1.45 + 2.1;
			h += '<div class="vm-mapwind" style="bottom:' + up.toFixed(2) + 'em"' + tip("Wind of the sim: from " + deg3(sim.windDir || 0) + " at " + Math.round(sim.windKt) + " kt") + '><svg viewBox="-10 -10 20 20" width="18" height="18">' +
				'<path transform="rotate(' + Math.round((sim.windDir || 0) + 180 + rot) + ')" d="M0,-8 L4,2 L1,1 L1,8 L-1,8 L-1,1 L-4,2 Z" fill="currentColor"/></svg>' +
				deg3(sim.windDir || 0) + " / " + Math.round(sim.windKt) + " KT</div>";
		}
		// NEAREST on the right
		if (st.mapNearest) h += '<div class="vm-mapside">' + this.nearestHtml() + "</div>";
		if (this.mapPick && st.mapTap) h += this.pickHtml();
		return h;
	};

	P.pickHtml = function () {
		var p = this.mapPick, sim = this.sim, c = this.options.charts, title = "", rows = [];
		var from = sim ? distBrg(sim, p) : null;
		var fromTxt = from ? deg3(from.brg) + " " + (from.dist < 10 ? from.dist.toFixed(1) : Math.round(from.dist)) + " NM" + (ete(from.dist, sim.gs) ? " - " + ete(from.dist, sim.gs) : "") : "";
		if (p.kind === "apt") {
			var a = p.a;
			title = a[0] + " " + a[1];
			rows.push("Elevation " + thou(a[4]) + " ft");
			(a[5] || []).forEach(function (r) { rows.push("RWY " + r[0] + " - " + thou(r[1]) + " ft" + (r[3] ? "" : " (soft)")); });
			if ((a[7] || []).length) rows.push((a[7].length === 1 ? "1 helipad" : a[7].length + " helipads"));
			var fq = (a[6] || []).map(function (f) {
				var mhz = Number(f[1]).toFixed(3);
				return '<span class="vm-popfq"' + tip(mhz + (f[2] ? " (" + f[2] + ")" : "")) + ">" + (FREQ_NAME[f[0]] || "FREQ") + " " + mhz + "</span>";
			}).join("");
			if (fq) rows.push('<div class="vm-popfqs">' + fq + "</div>");
			var m = c && c.metarOf ? c.metarOf(a[0]) : null;
			if (m && m.rawOb) rows.push('<span class="vm-popwx ' + esc(m.fltCat || "") + '">' + esc(m.rawOb) + "</span>");
		} else if (p.kind === "obst") {
			var q = p.q;
			title = OBST_NAME[q[0]] || "Obstacle";
			rows.push("Height " + Math.round(q[3] * 3.28084) + " ft" + (q[5] ? " (estimated)" : ""));
			if (p.top !== null && p.top !== undefined) rows.push("Top " + thou(p.top) + " ft" + (q[4] === null ? " (ground + height)" : ""));
			if (sim && p.top !== null && p.top !== undefined && !sim.onGround) rows.push((sim.alt - p.top >= 0 ? thou(sim.alt - p.top) + " ft below you" : thou(p.top - sim.alt) + " ft ABOVE you"));
		} else {
			title = "Place";
			rows.push(fmtLat(p.lat) + " " + fmtLon(p.lon));
			if (p.ground !== null && p.ground !== undefined) rows.push("Ground " + thou(p.ground) + " ft");
		}
		if (fromTxt) rows.push('<b class="vm-popfrom">' + fromTxt + "</b>");
		return '<div class="vm-mappop"><div class="vm-poph"><span>' + esc(title) + '</span><button type="button" class="vm-popx" data-a="map-tapclose"' + tip("Close (and the line)") + ">X</button></div>" +
			rows.map(function (r) { return '<div class="vm-popr">' + (r.charAt(0) === "<" ? r : esc(r)) + "</div>"; }).join("") + "</div>";
	};

	P.nearestHtml = function () {
		var c = this.options.charts, st = this.settings, sim = this.sim;
		if (!sim || !c.nearest) return '<div class="vm-sidebox"><div class="vm-sideh">NEAREST</div><div class="vm-dim">No position</div></div>';
		var list = c.nearest(sim, { heli: st.mapNearHeli, minFt: st.mapNearMin, n: 7 });
		this.nearList = list;
		var ring = st.mapGlide ? c.glideLast : null, self = this;
		var reach = function (q) {
			if (!ring) return false;
			// within the glide range: the ring's distance in that direction
			var k = Math.round(q.brg / 10) % 36;
			return ring.pts[k] && q.dist <= ring.pts[k].d;
		};
		var rows = list.map(function (q) {
			return '<button type="button" class="vm-nearrow' + (self.mapPick && self.mapPick.kind === "apt" && self.mapPick.a[0] === q.id ? " on" : "") + '" data-a="map-near" data-x="' + esc(q.id) + '"' +
				tip(q.name + (q.rwy ? " - RWY " + q.rwy[0] + " " + thou(q.rwy[1]) + " ft" + (q.rwy[2] ? "" : " soft") : " - heliport") + " - show the line and the info") + ">" +
				'<span class="vm-nid">' + esc(q.id) + '</span><span class="vm-ndist">' + (q.dist < 10 ? q.dist.toFixed(1) : Math.round(q.dist)) + " NM</span>" +
				'<span class="vm-nbrg">' + deg3(q.brg) + '</span><span class="vm-nrwy">' + (q.rwy ? thou(q.rwy[1]) : "H") + "</span>" +
				(reach(q) ? '<span class="vm-nreach"' + tip("Within your glide range") + ">GLIDE</span>" : "") + "</button>";
		}).join("");
		return '<div class="vm-sidebox"><div class="vm-sideh">NEAREST' + (st.mapNearHeli ? " + HELI" : "") + (st.mapNearMin ? " >=" + thou(st.mapNearMin) + " FT" : "") + "</div>" +
			(rows || '<div class="vm-dim">Reading the airports from the sim ...</div>') + "</div>";
	};
}
