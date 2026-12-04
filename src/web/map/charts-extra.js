// VFRaTc MAP (device page only) - copied from BATCtoEFB src/web/charts-extra.js (CSS prefix bx- -> vm-; otherwise unchanged).
//
// BATCtoEFB Link - device page: the extra map layers, drawn into the chart canvas after the
// charts (charts.js calls drawExtras), each one switched on the FILTER column:
//   obstacles   wind turbines, power lines, cable cars, masts (/api/obst, OpenStreetMap + BAZL),
//               coloured against your altitude like TERRAIN: grey / yellow / red
//   airports    of the sim (/api/apt): symbol by runway, runways when close, heliports and helipads
//   radar       rain radar of RainViewer (the newest frame, zoom 7 at most)
//   wxDots      METAR at the airports, coloured by flight category (VFR, MVFR, IFR, LIFR)
//   glide       how far you glide (glide ratio, wind, terrain + 500 ft)
//   measure     a line from the aircraft to a tapped place (or the chosen NEAREST airport)
// Also: obstacles ahead (TERRAIN 10 NM), NEAREST airports, what is under a tap.

/* global XMLHttpRequest */

import { ChartLayer } from "./charts.js";
import { projector, viewBounds, placeTile, lonTile, latTile, text, wrap } from "./charts.js";

var OBST_PTS_NM = 40, OBST_LINES_NM = 25, OBST_LABEL_NM = 12, CATENARY_NM = 8;
var APT_NM = 80, APT_LABEL_NM = 40, RWY_NM = 12, HELIPAD_NM = 8, CELLS_MAX = 30;
var WX_NM = 300, WX_LABEL_NM = 80, RADAR_MAX_Z = 7;
var FT = 3.28084;

// colours: dark map / light (VFR) map
var OBST_COL = { dark: { n: "#a4adb6", y: "#e8be30", r: "#ff4d3d" }, light: { n: "#46505a", y: "#b07e08", r: "#d0201a" } };
var APT_COL = { dark: { apt: "#8ab4d8", heli: "#c890ff", text: "#d8e6f0", halo: "#0e1114" }, light: { apt: "#1b4f86", heli: "#7a2a9a", text: "#10202c", halo: "#ffffff" } };
var CAT_COL = { VFR: "#3cb878", MVFR: "#4a90e2", IFR: "#e04a3a", LIFR: "#d040d0" };

// ---- cells of 1 x 1 degree from the Link: "apt" (airports of the sim), "obst" (obstacles) -------
ChartLayer.prototype.cell = function (kind, lat, lon) {
	this.cells = this.cells || { apt: {}, obst: {} };
	var all = this.cells[kind], key = lat + "/" + lon, c = all[key], self = this;
	if (c) {
		c.used = Date.now();
		if (c.state !== "err" || Date.now() - c.at < 60000) return c;
	}
	c = all[key] = { state: "loading", at: Date.now(), used: Date.now() };
	var keys = Object.keys(all);
	if (keys.length > 80) {
		keys.sort(function (a, b) { return all[a].used - all[b].used; });
		keys.slice(0, keys.length - 80).forEach(function (k) { if (k !== key) delete all[k]; });
	}
	var ask = function () {
		var x = new XMLHttpRequest();
		x.open("GET", "/api/" + kind + "/" + key, true);
		x.timeout = 30000;
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			if (x.status === 202) { setTimeout(ask, 2000); return; }      // the Link is still fetching it
			var d = null;
			try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
			if (x.status !== 200 || !d || d.error) { c.state = "err"; c.at = Date.now(); c.why = d && d.error; return; }
			c.data = d;
			c.state = "ok";
			self.extraVersion = (self.extraVersion || 0) + 1;
			self.changed = true;
			self.onChange();
		};
		try { x.send(); } catch (e) { c.state = "err"; c.at = Date.now(); }
	};
	ask();
	return c;
};

// the loaded cells of a kind that cover the view (asked for when missing) -> { list, loading, err }
ChartLayer.prototype.cellsIn = function (kind, view) {
	var bb = viewBounds(view), out = { list: [], loading: 0, err: "" };
	var la0 = Math.floor(bb.s), la1 = Math.floor(bb.n), lo0 = Math.floor(bb.w), lo1 = Math.floor(bb.e);
	if ((la1 - la0 + 1) * (lo1 - lo0 + 1) > CELLS_MAX) return out;
	for (var la = Math.max(-90, la0); la <= Math.min(89, la1); la++) {
		for (var lg = lo0; lg <= lo1; lg++) {
			var c = this.cell(kind, la, ((lg + 180) % 360 + 360) % 360 - 180);
			if (c.state === "ok") out.list.push(c.data);
			else if (c.state === "loading") out.loading++;
			else if (c.why) out.err = c.why;
		}
	}
	return out;
};

// the cells around a place (NEAREST, glide range): r = 1 -> 3 x 3
ChartLayer.prototype.cellsAround = function (kind, lat, lon, r) {
	var out = [], la0 = Math.floor(lat), lo0 = Math.floor(lon);
	for (var la = la0 - r; la <= la0 + r; la++)
		for (var lo = lo0 - r; lo <= lo0 + r; lo++) {
			if (la < -90 || la > 89) continue;
			var c = this.cell(kind, la, ((lo + 180) % 360 + 360) % 360 - 180);
			if (c.state === "ok") out.push(c.data);
		}
	return out;
};

function rangeOf(view) { return Math.min(view.w, view.h) / 2 / view.scale; }

// ---- drawing ------------------------------------------------------------------------------------
ChartLayer.prototype.drawExtras = function (g, P, dpr, o, view) {
	var range = rangeOf(view), light = !!o.light;
	this.extraNote = "";
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	if (o.radar) this.drawRadar(g, P, dpr, view);
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	if (o.glide && o.sim) this.drawGlide(g, P, o, light);
	if ((o.apt || o.heli) && range <= APT_NM) this.drawAirports(g, P, o, view, range, light);
	if (o.obst) this.drawObstacles(g, P, o, view, range, light);
	if (o.wxDots && range <= WX_NM) this.drawWx(g, P, view, range, light);
	if (o.measure && o.sim) this.drawMeasure(g, P, o, light);
};

// ---- obstacles ----------------------------------------------------------------------------------
// the top in ft: given (BAZL) or ground + height (the ground from the terrain tiles); null: unknown
ChartLayer.prototype.obstTop = function (lat, lon, h, top) {
	if (top !== null && top !== undefined) return top * FT;
	var gr = this.heightFt(lat, lon, 10);
	return gr === null ? null : gr + h * FT;
};

function obstClass(topFt, o) {
	if (topFt === null || o.onGround || o.alt === null || o.alt === undefined) return "n";
	return topFt >= o.alt - 100 ? "r" : topFt >= o.alt - 1000 ? "y" : "n";
}

ChartLayer.prototype.drawObstacles = function (g, P, o, view, range, light) {
	if (range > OBST_PTS_NM) { this.extraNote = "Obstacles: " + OBST_PTS_NM + " NM range or less"; return; }
	var got = this.cellsIn("obst", view);
	if (got.loading) this.extraNote = "Obstacles: loading (" + got.loading + ")";
	else if (got.err) this.extraNote = "Obstacles: " + got.err;
	var col = light ? OBST_COL.light : OBST_COL.dark, W = view.w, H = view.h, M = 30, self = this;
	var inView = function (p) { return p.x > -M && p.y > -M && p.x < W + M && p.y < H + M; };
	var show = { wind: o.obstWind !== false, power: o.obstPower !== false, cable: o.obstCable !== false, mast: o.obstMast !== false };
	// lines: power (dashed), cable cars (with dots), catenary (thin, close only)
	if (range <= OBST_LINES_NM) {
		var paths = {};
		got.list.forEach(function (c) {
			(c.l || []).forEach(function (l) {
				var kind = l[0];
				var group = kind === "power" ? "power" : kind === "cable" ? "cable" : kind === "catenary" ? "power" : "mast";
				if (!show[group]) return;
				if (kind === "catenary" && range > CATENARY_NM) return;
				var ll = l[4], pts = [], any = false, top = -1;
				for (var i = 0; i + 1 < ll.length; i += 2) {
					var p = P(ll[i], ll[i + 1]);
					pts.push(p);
					if (inView(p)) any = true;
				}
				if (!any) return;
				// the top: given, or the highest ground under the line + its height
				if (l[2] !== null) top = l[2] * FT;
				else for (var k = 0; k + 1 < ll.length; k += 2) { var t = self.obstTop(ll[k], ll[k + 1], l[1], null); if (t !== null && t > top) top = t; }
				var cls = obstClass(top < 0 ? null : top, o), pk = (kind === "cable" ? "c" : kind === "catenary" ? "t" : "p") + cls;
				(paths[pk] = paths[pk] || []).push(pts);
			});
		});
		Object.keys(paths).forEach(function (pk) {
			var kind = pk.charAt(0), cls = pk.charAt(1);
			g.strokeStyle = col[cls];
			g.lineWidth = kind === "t" ? 1 : cls === "n" ? 1.4 : 2.2;
			g.setLineDash(kind === "p" ? [7, 4] : kind === "t" ? [2, 3] : []);
			g.beginPath();
			paths[pk].forEach(function (pts) { g.moveTo(pts[0].x, pts[0].y); for (var i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y); });
			g.stroke();
			g.setLineDash([]);
			if (kind === "c") {
				// cable cars: a dot at each end
				g.fillStyle = col[cls];
				paths[pk].forEach(function (pts) { [pts[0], pts[pts.length - 1]].forEach(function (p) { g.beginPath(); g.arc(p.x, p.y, 2.4, 0, Math.PI * 2); g.fill(); }); });
			}
		});
	}
	// points: wind turbines (three blades), masts / towers / chimneys / cranes (a peak with a dot)
	g.font = 'bold 10px "Roboto Mono", Consolas, monospace';
	g.textBaseline = "middle";
	var labels = [];
	got.list.forEach(function (c) {
		(c.p || []).forEach(function (q) {
			var kind = q[0], isWind = kind === "wind";
			if (isWind ? !show.wind : !show.mast) return;
			if (range > 20 && !isWind && q[3] < 100) return;        // far out: only the high ones
			var p = P(q[1], q[2]);
			if (!(p.x > -10 && p.y > -10 && p.x < W + 10 && p.y < H + 10)) return;
			var top = self.obstTop(q[1], q[2], q[3], q[4]), cls = obstClass(top, o);
			g.strokeStyle = col[cls];
			g.fillStyle = col[cls];
			g.lineWidth = cls === "n" ? 1.3 : 1.8;
			if (isWind) {
				g.beginPath();
				for (var b = 0; b < 3; b++) { var a = Math.PI * 2 / 3 * b - Math.PI / 2; g.moveTo(p.x, p.y); g.lineTo(p.x + 6 * Math.cos(a), p.y + 6 * Math.sin(a)); }
				g.stroke();
				g.beginPath(); g.arc(p.x, p.y, 1.6, 0, Math.PI * 2); g.fill();
			} else {
				g.beginPath(); g.moveTo(p.x - 4, p.y + 5); g.lineTo(p.x, p.y - 5); g.lineTo(p.x + 4, p.y + 5); g.stroke();
				g.beginPath(); g.arc(p.x, p.y - 5, 1.5, 0, Math.PI * 2); g.fill();
			}
			if (range <= OBST_LABEL_NM && top !== null && q[3] >= 50) labels.push({ p: p, t: String(Math.round(top / 10) * 10), c: col[cls] });
		});
	});
	var taken = [];
	labels.forEach(function (l) {
		var tw = g.measureText(l.t).width, x = l.p.x + 6, y = l.p.y - 8;
		for (var i = 0; i < taken.length; i++) { var r = taken[i]; if (x < r.x + r.w && x + tw > r.x && y - 6 < r.y + 12 && y + 6 > r.y) return; }
		taken.push({ x: x, y: y - 6, w: tw, h: 12 });
		text(g, l.t, x, y, l.c, light ? "#ffffff" : "#0e1114");
	});
};

// the highest obstacle near the track in the next nm (half a mile either side) -> { topFt, kind } or null
ChartLayer.prototype.obstAhead = function (sim, nm) {
	if (!this.obstOn || !sim || sim.lat === null || !this.cells) return null;
	var list = [], self = this;
	Object.keys(this.cells.obst).forEach(function (k) { var c = self.cells.obst[k]; if (c.state === "ok") list.push(c.data); });
	if (!list.length) return null;
	var trk = (sim.gs > 30 ? sim.trk : sim.hdg) * Math.PI / 180, cosLat = Math.max(0.2, Math.cos(sim.lat * Math.PI / 180));
	var ux = Math.sin(trk), uy = Math.cos(trk), best = null;
	var test = function (lat, lon, h, top, kind) {
		var e = wrap(lon - sim.lon) * 60 * cosLat, n = (lat - sim.lat) * 60;
		var along = e * ux + n * uy, side = Math.abs(-e * uy + n * ux);
		if (along < 0 || along > nm || side > 0.5) return;
		var t = self.obstTop(lat, lon, h, top);
		if (t !== null && (!best || t > best.topFt)) best = { topFt: t, kind: kind };
	};
	list.forEach(function (c) {
		(c.p || []).forEach(function (q) { test(q[1], q[2], q[3], q[4], q[0]); });
		(c.l || []).forEach(function (l) { for (var i = 0; i + 1 < l[4].length; i += 2) test(l[4][i], l[4][i + 1], l[1], l[2], l[0]); });
	});
	return best;
};

// ---- airports, heliports, helipads -----------------------------------------------------------------
ChartLayer.prototype.drawAirports = function (g, P, o, view, range, light) {
	var got = this.cellsIn("apt", view);
	if (got.loading && !this.extraNote) this.extraNote = "Airports: reading them from the sim (" + got.loading + ")";
	var col = light ? APT_COL.light : APT_COL.dark, W = view.w, H = view.h;
	g.font = 'bold 10px "Roboto Mono", Consolas, monospace';
	g.textBaseline = "middle";
	var taken = [];
	var label = function (s, x, y, c) {
		var tw = g.measureText(s).width;
		for (var i = 0; i < taken.length; i++) { var r = taken[i]; if (x < r.x + r.w && x + tw > r.x && y - 6 < r.y + 12 && y + 6 > r.y) return; }
		taken.push({ x: x, y: y - 6, w: tw, h: 12 });
		text(g, s, x, y, c, col.halo);
	};
	got.list.forEach(function (c) {
		(c.apt || []).forEach(function (a) {
			var p = P(a[2], a[3]);
			if (p.x < -20 || p.y < -20 || p.x > W + 20 || p.y > H + 20) return;
			var rwys = a[5] || [], helis = a[7] || [], heliport = rwys.length === 0 && helis.length > 0;
			if (heliport) {
				if (!o.heli) return;
				g.strokeStyle = col.heli; g.fillStyle = col.heli; g.lineWidth = 1.4;
				g.beginPath(); g.arc(p.x, p.y, 6, 0, Math.PI * 2); g.stroke();
				g.beginPath(); g.moveTo(p.x - 2.6, p.y - 3.2); g.lineTo(p.x - 2.6, p.y + 3.2); g.moveTo(p.x + 2.6, p.y - 3.2); g.lineTo(p.x + 2.6, p.y + 3.2);
				g.moveTo(p.x - 2.6, p.y); g.lineTo(p.x + 2.6, p.y); g.stroke();
				if (range <= 20) label(a[0], p.x + 8, p.y, col.heli);
				return;
			}
			if (!o.apt || !rwys.length) return;
			var longest = rwys.reduce(function (m, r) { return r[1] > m[1] ? r : m; }, rwys[0]);
			if (range <= RWY_NM) {
				// the runways themselves, to scale
				g.fillStyle = col.apt;
				rwys.forEach(function (r) {
					var half = r[1] / 2 / 6076.1, hd = (r[4] || 0) * Math.PI / 180, cl = Math.cos(r[5] * Math.PI / 180);
					var a1 = P(r[5] - half * Math.cos(hd) / 60, r[6] - half * Math.sin(hd) / 60 / cl), a2 = P(r[5] + half * Math.cos(hd) / 60, r[6] + half * Math.sin(hd) / 60 / cl);
					g.strokeStyle = col.apt; g.lineWidth = Math.max(2.5, (r[2] || 100) / 6076.1 * view.scale);
					if (!r[3]) g.setLineDash([4, 3]);
					g.beginPath(); g.moveTo(a1.x, a1.y); g.lineTo(a2.x, a2.y); g.stroke();
					g.setLineDash([]);
				});
			} else {
				// a symbol: ring, filled for hard runways, with the longest runway's direction
				var hd2 = ((longest[4] || 0) + (view.rot || 0)) * Math.PI / 180;
				g.strokeStyle = col.apt; g.lineWidth = 1.6;
				g.beginPath(); g.arc(p.x, p.y, 5, 0, Math.PI * 2);
				if (longest[3]) { g.fillStyle = col.apt; g.globalAlpha = 0.35; g.fill(); g.globalAlpha = 1; }
				g.stroke();
				g.beginPath(); g.moveTo(p.x - 7.5 * Math.sin(hd2), p.y + 7.5 * Math.cos(hd2)); g.lineTo(p.x + 7.5 * Math.sin(hd2), p.y - 7.5 * Math.cos(hd2)); g.stroke();
			}
			if (range <= APT_LABEL_NM && (range <= 20 || longest[1] >= 3000)) label(a[0], p.x + 9, p.y - 1, col.text);
			// helipads of the airport, close in
			if (o.heli && range <= HELIPAD_NM) helis.forEach(function (h) {
				var hp = P(h[0], h[1]);
				g.strokeStyle = col.heli; g.lineWidth = 1.2;
				g.beginPath(); g.moveTo(hp.x - 2, hp.y - 3); g.lineTo(hp.x - 2, hp.y + 3); g.moveTo(hp.x + 2, hp.y - 3); g.lineTo(hp.x + 2, hp.y + 3); g.moveTo(hp.x - 2, hp.y); g.lineTo(hp.x + 2, hp.y); g.stroke();
			});
		});
	});
};

// ---- NEAREST: airports (or heliports) around the aircraft, nearest first -----------------------------
// -> [{ id, name, lat, lon, elev, dist (nm), brg (deg true), rwy: longest [name, ft, hard], heli, freqs }]
ChartLayer.prototype.nearest = function (sim, opts) {
	if (!sim || sim.lat === null) return [];
	opts = opts || {};
	var cells = this.cellsAround("apt", sim.lat, sim.lon, 1), out = [], cosLat = Math.cos(sim.lat * Math.PI / 180);
	cells.forEach(function (c) {
		(c.apt || []).forEach(function (a) {
			var rwys = a[5] || [], helis = a[7] || [], heliport = rwys.length === 0 && helis.length > 0;
			if (heliport && !opts.heli) return;
			if (!heliport && !rwys.length) return;
			var longest = rwys.length ? rwys.reduce(function (m, r) { return r[1] > m[1] ? r : m; }, rwys[0]) : null;
			if (!heliport && opts.minFt && longest[1] < opts.minFt) return;
			if (!heliport && opts.hard && !longest[3]) return;
			var e = wrap(a[3] - sim.lon) * 60 * cosLat, n = (a[2] - sim.lat) * 60;
			out.push({ id: a[0], name: a[1], lat: a[2], lon: a[3], elev: a[4], dist: Math.sqrt(e * e + n * n), brg: (Math.atan2(e, n) * 180 / Math.PI + 360) % 360,
				rwy: longest ? [longest[0], longest[1], longest[3]] : null, heli: heliport, rwys: rwys, freqs: a[6] || [], helis: helis });
		});
	});
	out.sort(function (a, b) { return a.dist - b.dist; });
	return out.slice(0, opts.n || 8);
};

// ---- a tap on the map: the airport, heliport or obstacle under it (within px) ---------------------
ChartLayer.prototype.pickAt = function (view, x, y, o) {
	var P = projector(view), best = null, bestD = 22;
	if (!this.cells) return null;
	var self = this, range = rangeOf(view);
	if (o.apt || o.heli) Object.keys(this.cells.apt).forEach(function (k) {
		var c = self.cells.apt[k];
		if (c.state !== "ok") return;
		(c.data.apt || []).forEach(function (a) {
			var heliport = !(a[5] || []).length;
			if (heliport ? !o.heli : !o.apt) return;
			// an airport goes before a heliport on it (the hospital pad next to the runway)
			var p = P(a[2], a[3]), d = Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y)) + (heliport ? 8 : 0);
			if (d < bestD) { bestD = d; best = { kind: "apt", a: a }; }
		});
	});
	if (o.obst && range <= OBST_PTS_NM) Object.keys(this.cells.obst).forEach(function (k) {
		var c = self.cells.obst[k];
		if (c.state !== "ok") return;
		(c.data.p || []).forEach(function (q) {
			var p = P(q[1], q[2]), d = Math.sqrt((p.x - x) * (p.x - x) + (p.y - y) * (p.y - y));
			if (d < bestD - 6) { bestD = d + 6; best = { kind: "obst", q: q, top: self.obstTop(q[1], q[2], q[3], q[4]) }; }
		});
	});
	return best;
};

// ---- glide range: how far you get from here at the glide ratio (terrain + 500 ft, wind) ----------
ChartLayer.prototype.glideRing = function (sim, ratio, windDir, windKt) {
	if (!sim || sim.lat === null || sim.onGround || !ratio) return null;
	var cosLat = Math.max(0.2, Math.cos(sim.lat * Math.PI / 180)), vg = Math.max(65, sim.gs || 0), pts = [], self = this, partial = false;
	var windTo = ((windDir || 0) + 180) * Math.PI / 180, w = windKt || 0;
	for (var b = 0; b < 360; b += 10) {
		var br = b * Math.PI / 180, f = Math.max(0.3, (vg + w * Math.cos(br - windTo)) / vg);
		var d = 0, step = 0.5, reach = 0;
		// over the ground: the distance through the air (height x ratio) stretched or shortened by the wind
		var maxD = sim.alt * ratio / 6076.1 * f;
		for (d = step; d <= maxD + step; d += step) {
			var lat = sim.lat + d * Math.cos(br) / 60, lon = sim.lon + d * Math.sin(br) / 60 / cosLat;
			var alt = sim.alt - (d / f) * 6076.1 / ratio;
			var gr = self.heightFt(lat, lon, 9);
			if (gr === null) { partial = true; gr = 0; }
			if (alt < gr + 500) break;
			reach = d;
		}
		pts.push({ lat: sim.lat + reach * Math.cos(br) / 60, lon: sim.lon + reach * Math.sin(br) / 60 / cosLat, d: reach });
	}
	return { pts: pts, partial: partial };
};

ChartLayer.prototype.drawGlide = function (g, P, o, light) {
	var ring = this.glideRing(o.sim, o.glideRatio, o.windDir, o.windKt);
	if (!ring) return;
	var c = light ? "#1f7a45" : "#5fd38a";
	g.beginPath();
	ring.pts.forEach(function (q, i) { var p = P(q.lat, q.lon); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); });
	g.closePath();
	g.fillStyle = c; g.globalAlpha = 0.08; g.fill(); g.globalAlpha = 1;
	g.strokeStyle = c; g.lineWidth = 1.8; g.setLineDash([8, 5]); g.stroke(); g.setLineDash([]);
	var top = ring.pts[0], p0 = P(top.lat, top.lon);
	g.font = 'bold 10px "Roboto Mono", Consolas, monospace';
	g.textBaseline = "middle";
	text(g, "GLIDE 1:" + o.glideRatio + (ring.partial ? " ~" : ""), p0.x + 4, p0.y + 10, c, light ? "#ffffff" : "#0e1114");
	this.glideLast = ring;
};

// ---- measuring: a line from the aircraft to the place (tap, or the NEAREST airport) ------------------
ChartLayer.prototype.drawMeasure = function (g, P, o, light) {
	var a = P(o.sim.lat, o.sim.lon), b = P(o.measure.lat, o.measure.lon);
	g.strokeStyle = light ? "#0a6a9a" : "#4fd2ff"; g.lineWidth = 2; g.setLineDash([6, 4]);
	g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.setLineDash([]);
	g.fillStyle = g.strokeStyle;
	g.beginPath(); g.arc(b.x, b.y, 3.5, 0, Math.PI * 2); g.fill();
};

// distance (nm) and bearing (deg true) from a to b
export function distBrg(a, b) {
	var cosLat = Math.cos((a.lat + b.lat) / 2 * Math.PI / 180);
	var e = wrap(b.lon - a.lon) * 60 * cosLat, n = (b.lat - a.lat) * 60;
	return { dist: Math.sqrt(e * e + n * n), brg: (Math.atan2(e, n) * 180 / Math.PI + 360) % 360 };
}

// ---- METAR dots -------------------------------------------------------------------------------------
ChartLayer.prototype.drawWx = function (g, P, view, range, light) {
	var bb = viewBounds(view), self = this;
	var box = [Math.floor(bb.s), Math.floor(bb.w), Math.ceil(bb.n), Math.ceil(bb.e)];
	if (box[2] - box[0] > 12) { box[0] = Math.floor(view.lat) - 6; box[2] = box[0] + 12; }
	if (box[3] - box[1] > 16) { box[1] = Math.floor(view.lon) - 8; box[3] = box[1] + 16; }
	var key = box.join(","), w = this.wx || {};
	var covered = w.box && box[0] >= w.box[0] && box[1] >= w.box[1] && box[2] <= w.box[2] && box[3] <= w.box[3];
	if ((!covered || Date.now() - w.at > 600000) && !w.busy && Date.now() - (w.failedAt || 0) > 60000) {
		w.busy = true;
		var x = new XMLHttpRequest();
		x.open("GET", "/api/wx/metar?bbox=" + key, true);
		x.timeout = 30000;
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			w.busy = false;
			var d = null;
			try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
			if (x.status !== 200 || !Array.isArray(d)) { w.failedAt = Date.now(); return; }
			w.list = d; w.box = box; w.at = Date.now();
			self.extraVersion = (self.extraVersion || 0) + 1;
			self.changed = true;
			self.onChange();
		};
		try { x.send(); } catch (e) { w.busy = false; }
		this.wx = w;
	}
	if (!w.list) return;
	g.font = 'bold 10px "Roboto Mono", Consolas, monospace';
	g.textBaseline = "middle";
	var taken = [];
	w.list.forEach(function (m) {
		if (typeof m.lat !== "number" || !CAT_COL[m.fltCat]) return;
		var p = P(m.lat, m.lon);
		if (p.x < -10 || p.y < -10 || p.x > view.w + 10 || p.y > view.h + 10) return;
		g.fillStyle = CAT_COL[m.fltCat];
		g.strokeStyle = light ? "#ffffff" : "#0e1114"; g.lineWidth = 1.5;
		g.beginPath(); g.arc(p.x, p.y, 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
		if (range <= WX_LABEL_NM) {
			var t = m.icaoId, tw = g.measureText(t).width, x2 = p.x - tw / 2, y2 = p.y + 11;
			for (var i = 0; i < taken.length; i++) { var r = taken[i]; if (x2 < r.x + r.w && x2 + tw > r.x && y2 - 6 < r.y + 12 && y2 + 6 > r.y) return; }
			taken.push({ x: x2, y: y2 - 6, w: tw, h: 12 });
			text(g, t, x2, y2, CAT_COL[m.fltCat], light ? "#ffffff" : "#0e1114");
		}
	});
};

// the METAR of an airport, if the dots have it
ChartLayer.prototype.metarOf = function (icao) {
	var w = this.wx;
	if (!w || !w.list) return null;
	for (var i = 0; i < w.list.length; i++) if (w.list[i].icaoId === icao) return w.list[i];
	return null;
};

// ---- rain radar -------------------------------------------------------------------------------------
ChartLayer.prototype.drawRadar = function (g, P, dpr, view) {
	var r = this.radar || {}, self = this;
	if ((!r.at || Date.now() - r.at > 300000) && !r.busy && Date.now() - (r.failedAt || 0) > 60000) {
		r.busy = true;
		var x = new XMLHttpRequest();
		x.open("GET", "/api/wx/radar", true);
		x.timeout = 20000;
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			r.busy = false;
			var d = null;
			try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
			var past = d && d.radar && d.radar.past;
			if (x.status !== 200 || !past || !past.length) { r.failedAt = Date.now(); return; }
			var last = past[past.length - 1], frame = String(last.path || "").split("/").pop();
			if (frame && frame !== r.frame) {
				// the pictures of the frame before are not needed any more
				Object.keys(self.tiles).forEach(function (k) { if (k.indexOf("rv/") === 0 && k.indexOf("rv/" + frame + "/") !== 0) delete self.tiles[k]; });
			}
			r.frame = frame; r.time = last.time; r.at = Date.now();
			self.extraVersion = (self.extraVersion || 0) + 1;
			self.changed = true;
			self.onChange();
		};
		try { x.send(); } catch (e) { r.busy = false; }
		this.radar = r;
	}
	if (!r.frame) return;
	var mpp = 1852 / view.scale, z = Math.max(0, Math.min(RADAR_MAX_Z, Math.round(Math.log(156543.03 * Math.cos(view.lat * Math.PI / 180) / mpp) / Math.LN2)));
	var bb = viewBounds(view), n = 1 << z;
	var x0 = Math.floor(lonTile(bb.w, n)), x1 = Math.floor(lonTile(bb.e, n)), y0 = Math.floor(latTile(bb.n, n)), y1 = Math.floor(latTile(bb.s, n));
	if ((x1 - x0 + 1) * (y1 - y0 + 1) > 60) return;
	g.globalAlpha = 0.7;
	for (var y = y0; y <= y1; y++) for (var xx = x0; xx <= x1; xx++) {
		var t = this.tile("rv/" + r.frame, z, xx, y);
		if (t && t.state === "ok" && t.img) placeTile(g, P, t.img, t, dpr);
	}
	g.globalAlpha = 1;
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
};

// minutes since the radar picture was taken (null: none yet)
ChartLayer.prototype.radarAge = function () {
	return this.radar && this.radar.time ? Math.round((Date.now() / 1000 - this.radar.time) / 60) : null;
};

export { ChartLayer };
