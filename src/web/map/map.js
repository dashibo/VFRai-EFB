// VFRaTc MAP (device page only) - copied from BATCtoEFB src/ui/map.js (CSS prefix bx- -> vm-; SimVar / traffic readers removed (VFRaTc: aircraft from VFRaTc Link, no traffic); otherwise unchanged).
//
// MAP page: aircraft data from the sim and the vector map (SVG) on a Natural Earth background.
//
// The map is drawn from filled shapes only (lines are thin polygons, rings are
// even-odd paths) - the sim's HTML engine draws fills reliably, strokes not.
// Labels are HTML on top of the SVG. North up, or track up in PLANE mode.

import { projectNm, routeProgress, distNm } from "./geo.js";
import { basemapSvg, countryLabels, placesLayer, BASEMAP_LIGHT } from "./basemap.js";
import { esc } from "./text.js";
import { px, simplify, ribbon, bar, diamond, ringPath, dart, planePath, svgOpen, clipBox, inBox, clippedRibbon } from "./draw.js";

// ---- Drawing helpers ---------------------------------------------------------------------

var RANGES = [5, 10, 20, 40, 80, 160, 320, 640];
export { RANGES };

function flText(ft) {
	if (ft === null || ft === undefined || !isFinite(ft)) return "";
	return ft >= 18000 ? "FL" + Math.round(ft / 100) : String(Math.round(ft / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// traffic altitude always as a flight level with three digits: 6,800 ft -> FL068
function tfcLevel(ft) {
	if (ft === null || ft === undefined || !isFinite(ft)) return "";
	var n = Math.max(0, Math.round(ft / 100));
	return "FL" + (n < 10 ? "00" : n < 100 ? "0" : "") + n;
}

function hhmmZ(sec) {
	var s = ((Math.round(sec) % 86400) + 86400) % 86400;
	var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
	return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m + "Z";
}

// ---- The map -----------------------------------------------------------------------------
// The picture is cut into layers so that little changes per second (the sim, VR above
// all, pays for every big new shape):
//   bg  land, borders, names, route, waypoints   built only when the view, the plan or the
//                                                active leg changes (cached here)
//   tr  flown track                              every 20 new track points
//   tf  traffic                                  when the traffic moved
//   fg  range rings, own aircraft                small, every second
// In PLANE mode the view does not follow every second: it is centred a little ahead of
// the aircraft and stays there until the aircraft is 0.2 x range from the centre; track
// up turns only when the track is more than 4 degrees off.
//
// opts: { w, h, ofp, sim, mode: "plane" | "route", range (nm, radius of the smaller side),
//         fontPx, traffic: [{ id, lat, lon, altFt, hdg, cs }] or null,
//         trackUp (rotate with the track, PLANE mode only), trail: [{lat, lon}] or null,
//         places (cities + big airports), planBase (UTC seconds of the take-off: planned
//         level and time at the waypoints ahead) or null, light (VFR chart colours),
//         over (a terrain picture lies over the land: lakes and borders again on top) }
// -> { bg (map), rt (route and names), tr, tf, fg, range (actually used, e.g. when the route
//      is fitted), view: { lat, lon, scale (px per nm), rot, cx, cy, w, h } - the projection }

// the own route is magenta in every mode (map, VFR, TERRAIN, IFR, profile), with a rim so it stands
// out from charts and airspaces: dark on the dark map, white on the light VFR map
var COL = { ring: "#4a5560", trail: "#c8a24a", flown: "#a63ca6", active: "#ff4dff", route: "#ff1fe0", rim: "#120612", rimLight: "#ffffff", fix: "#d8d8e0", apt: "#3cb878",
	tfc: "#ff6ec7", radio: "#b77ee0", own: "#f0c890", ownLight: "#e0701a", shadow: "#0e1114" };
var TRAIL_STEP = 20;
var plane = { key: "", lat: 0, lon: 0, rot: 0 };       // where the PLANE view is centred now
var bgCache = { key: "", ofp: null, html: "" };
var trCache = { key: "", html: "" };

export function mapHtml(opts) {
	var w = opts.w, h = opts.h, ofp = opts.ofp, sim = opts.sim;
	var none = { bg: "", tr: "", tf: "", fg: "", range: opts.range };
	if (!w || !h) return none;
	var fixes = ofp ? ofp.fixes : [];
	var c, range = opts.range, rot = 0;
	if (opts.mode === "route" && fixes.length) {
		// longitudes counted from the first fix the short way round (a route across 180 degrees)
		var lon0 = fixes[0].lon, near = function (lon) { return lon0 + (((lon - lon0 + 540) % 360 + 360) % 360 - 180); };
		var la = fixes.map(function (x) { return x.lat; }), lo = fixes.map(function (x) { return near(x.lon); });
		// the aircraft too, on a quarter-degree grid (the view must not change every second)
		if (sim) { la.push(Math.round(sim.lat * 4) / 4); lo.push(near(Math.round(sim.lon * 4) / 4)); }
		var minLa = Math.min.apply(null, la), maxLa = Math.max.apply(null, la), minLo = Math.min.apply(null, lo), maxLo = Math.max.apply(null, lo);
		c = { lat: (minLa + maxLa) / 2, lon: (minLo + maxLo) / 2 };
		var sw = projectNm(minLa, minLo, c.lat, c.lon), ne = projectNm(maxLa, maxLo, c.lat, c.lon);
		// nm per px so that the route fits with a margin
		var need = Math.max((ne.x - sw.x) / (w * 0.86), (ne.y - sw.y) / (h * 0.8), 0.01);
		range = need * Math.min(w, h) / 2;
	} else if (sim) {
		var pk = [range, w, h, !!opts.trackUp].join("|");
		var off = projectNm(sim.lat, sim.lon, plane.lat, plane.lon);
		var trk = sim.trk || 0, turn = Math.abs(((trk - plane.rot) % 360 + 540) % 360 - 180);
		if (plane.key !== pk || Math.sqrt(off.x * off.x + off.y * off.y) > range * 0.2 || (opts.trackUp && turn > 4)) {
			// a new centre: a little ahead of the aircraft when it moves
			var ahead = sim.gs > 30 ? range * 0.12 : 0, tr0 = trk * Math.PI / 180;
			plane.key = pk;
			plane.lat = sim.lat + ahead * Math.cos(tr0) / 60;
			plane.lon = sim.lon + ahead * Math.sin(tr0) / 60 / Math.max(0.2, Math.cos(sim.lat * Math.PI / 180));
			plane.rot = opts.trackUp ? Math.round(trk) : 0;
		}
		c = { lat: plane.lat, lon: plane.lon };
		rot = opts.trackUp ? plane.rot : 0;
	} else if (fixes.length) {
		c = { lat: fixes[0].lat, lon: fixes[0].lon };
	} else {
		return none;
	}
	var cx = w / 2, cy = rot ? h * 0.6 : h / 2;     // track-up: the centre lower, more to see ahead
	var scale = Math.min(w, h) / 2 / range;       // px per nm
	var ra = rot * Math.PI / 180, rc0 = Math.cos(ra), rs0 = Math.sin(ra);
	var P = function (lat, lon) {
		var q = projectNm(lat, lon, c.lat, c.lon);
		var x = q.x * rc0 - q.y * rs0, y = q.x * rs0 + q.y * rc0;      // track points up
		return { x: cx + x * scale, y: cy - y * scale };
	};
	var open = svgOpen(w, h);
	// every line is cut to this frame: nothing far outside the picture reaches the sim
	var box = clipBox(w, h, 40);
	var prog = sim && fixes.length > 1 ? routeProgress(fixes, sim.lat, sim.lon) : null;
	var planOn = opts.planBase !== null && opts.planBase !== undefined;
	var viewKey = [c.lat.toFixed(5), c.lon.toFixed(5), range.toFixed(4), rot, w, h].join("|");

	// ---- background: the map itself (bg), and the route with its names over it (rt) - two
	// layers, so that the device page can lay its chart / terrain picture in between ----
	var key = [viewKey, !!opts.places, !!opts.light, !!opts.over, opts.route === false, opts.routeNames === false, opts.fontPx || 0, prog ? prog.leg + "/" + prog.next : "-", planOn ? Math.round(opts.planBase / 60) : "-"].join("|");
	if (bgCache.key !== key || bgCache.ofp !== ofp) {
		bgCache.key = key;
		bgCache.ofp = ofp;
		var b = background();
		bgCache.html = b.base;
		bgCache.route = b.route;
	}

	function background() {
		// land, lakes, borders (Natural Earth) in the view plus a margin
		var reach = (rot ? Math.sqrt(w * w + h * h) : Math.max(w, h)) / scale / 60 * 0.6;
		var latSpan = (rot ? reach : h / 2 / scale / 60 * 1.15), lonSpan = (rot ? reach : w / 2 / scale / 60 * 1.15) / Math.max(0.2, Math.cos(c.lat * Math.PI / 180));
		var view = { w: c.lon - lonSpan, e: c.lon + lonSpan, s: c.lat - latSpan, n: c.lat + latSpan };
		var base = basemapSvg(P, view, { w: w, h: h }, opts.light ? BASEMAP_LIGHT : null);
		// names: countries, then cities and airports (no overlaps), then the route on top
		var placed = [];
		var zopts = { scale: scale, lat: c.lat, w: w, h: h, fontPx: opts.fontPx, placed: placed, view: view };
		var baseLabels = countryLabels(P, zopts);
		// a terrain picture lies over the land (device page): lakes and borders again on top of it
		var svg = opts.light || opts.over ? basemapSvg(P, view, { w: w, h: h }, opts.light ? BASEMAP_LIGHT : null, "over") : "", labels = "";
		if (opts.places) {
			var skip = {};
			[ofp && ofp.origin, ofp && ofp.dest, ofp && ofp.alternate].forEach(function (a) { if (a) skip[a.ident] = true; });
			zopts.skip = skip;
			var pl = placesLayer(P, zopts);
			svg += pl.svg;
			labels += pl.html;
		}
		// the own route, magenta: flown part darker and thinner, the rest strong, the active leg wider -
		// each on a rim (the same line wider, dark or white) so it stands out on every chart
		var routeOn = opts.route !== false, namesOn = routeOn && opts.routeNames !== false;
		var pts = fixes.map(function (x) { return P(x.lat, x.lon); });
		if (pts.length > 1 && routeOn) {
			var leg = prog ? prog.leg : -1, rim = opts.light ? COL.rimLight : COL.rim;
			var flown = leg > 0 ? pts.slice(0, leg + 1) : null;
			var rimFlown = flown ? clippedRibbon(flown, 5, box, 2, 0.5) : "", dFlown = flown ? clippedRibbon(flown, 2.5, box, 2, 0.5) : "";
			var rest = pts.slice(Math.max(0, leg + 1));
			var rimRest = rest.length > 1 ? clippedRibbon(rest, 7, box, 2, 0.5) : "";
			var dRest = rest.length > 1 ? clippedRibbon(rest, 4, box, 2, 0.5) : "";
			var a0 = leg >= 0 && pts[leg + 1] ? pts[leg] : null, a1 = a0 && pts[leg + 1];
			var rimLeg = a0 ? bar(a0, a1, 9, false, box) : "", dLeg = a0 ? bar(a0, a1, 5.5, false, box) : "";
			if (rimFlown || rimRest || rimLeg) svg += '<path class="vm-routerim" fill="' + rim + '" fill-opacity="0.85" d="' + rimFlown + rimRest + rimLeg + '"/>';
			if (dFlown) svg += '<path class="vm-route flown" fill="' + COL.flown + '" d="' + dFlown + '"/>';
			if (dRest) svg += '<path class="vm-route" fill="' + COL.route + '" d="' + dRest + '"/>';
			if (dLeg) svg += '<path class="vm-route" fill="' + COL.active + '" d="' + dLeg + '"/>';
		}
		// waypoints and labels (thinned out where they would overlap); ahead of us with the
		// planned level and time when "planBase" is given
		var dots = "", apts = "", nextDot = "", lastLbl = null;
		if (routeOn) fixes.forEach(function (x, k) {
			var p = pts[k], apt = x.type === "apt", next = prog && k === prog.next;
			if (p.x < -20 || p.y < -20 || p.x > w + 20 || p.y > h + 20) return;
			if (apt) apts += ringPath(p, 6, 2.5);
			else if (next) nextDot += diamond(p, 5);
			else dots += diamond(p, 3.5);
			var far = !lastLbl || Math.abs(p.x - lastLbl.x) + Math.abs(p.y - lastLbl.y) > (planOn ? 70 : 46);
			if (namesOn && (apt || next || far)) {
				var ahead2 = !prog || k >= prog.next;
				var sub = planOn && ahead2 && x.t !== null && x.t !== undefined && k > 0
					? (apt ? "" : flText(x.alt) + " ") + hhmmZ(opts.planBase + x.t) : "";
				labels += '<div class="vm-maplbl' + (apt ? " apt" : next ? " next" : "") + '" style="left:' + Math.round(p.x + 7) + "px;top:" + Math.round(p.y - 7) + 'px">' + esc(x.ident) +
					(sub ? '<div class="vm-mapplan">' + sub + "</div>" : "") + "</div>";
				lastLbl = p;
			}
		});
		if (dots) svg += '<path fill="' + COL.fix + '" d="' + dots + '"/>';
		if (nextDot) svg += '<path fill="' + COL.active + '" d="' + nextDot + '"/>';
		if (apts) svg += '<path fill="' + COL.apt + '" fill-rule="evenodd" d="' + apts + '"/>';
		// north: "N" (north up) or an arrow pointing north (track up)
		var north;
		if (rot) {
			var nx = -rs0, ny = -rc0;      // screen direction of north
			svg += '<path fill="' + COL.fix + '" d="M' + Math.round(22 + nx * 12) + "," + Math.round(22 + ny * 12) + "L" + Math.round(22 - ny * 5 - nx * 4) + "," + Math.round(22 + nx * 5 - ny * 4) + "L" +
				Math.round(22 + ny * 5 - nx * 4) + "," + Math.round(22 - nx * 5 - ny * 4) + 'Z"/>';
			north = '<div class="vm-mapnorth" style="left:' + Math.round(17 + nx * 24) + "px;top:" + Math.round(13 + ny * 24) + 'px">N</div>';
		} else {
			north = '<div class="vm-mapnorth">N</div>';
		}
		return {
			base: open + base + '</svg><div class="vm-maplabels">' + baseLabels + "</div>",
			route: open + svg + '</svg><div class="vm-maplabels">' + labels + "</div>" + north,
		};
	}

	// ---- flown track: a layer of its own, redrawn every TRAIL_STEP points; the newest
	// points up to the aircraft are in the foreground ----
	var trail = opts.trail && opts.trail.length > 1 ? opts.trail : null;
	var tn = trail ? Math.floor(trail.length / TRAIL_STEP) * TRAIL_STEP : 0;
	var tkey = viewKey + "|" + tn;
	if (trCache.key !== tkey) {
		trCache.key = tkey;
		var td = tn > 1 ? clippedRibbon(trail.slice(0, tn).map(function (x) { return P(x.lat, x.lon); }), 2, box, 3, 0.6) : "";
		trCache.html = td ? open + '<path fill="' + COL.trail + '" d="' + td + '"/></svg>' : "";
	}

	// ---- traffic: arrow heads, pink when in the sim, purple when BeyondATC flies it on the
	// radio only; label: callsign ("AI" from the sim, which sends none) over the flight
	// level (FL070) and the route (RJTT-RCTP, from BeyondATC); bold within 1000 ft of us ----
	var rcP = sim ? P(sim.lat, sim.lon) : { x: cx, y: cy };
	var tf = "";
	if (opts.traffic && opts.traffic.length) {
		var inSim = "", radio = "", tl = "", shown = 0;
		opts.traffic.forEach(function (t) {
			if (shown >= 120) return;
			var p = P(t.lat, t.lon);
			if (p.x < -10 || p.y < -10 || p.x > w + 10 || p.y > h + 10) return;
			var d = sim && sim.alt !== null ? t.altFt - sim.alt : null;
			if (sim && Math.abs(p.x - rcP.x) < 3 && Math.abs(p.y - rcP.y) < 3 && (d === null || Math.abs(d) < 300)) return;   // that is us
			var dd = dart(p, ((t.hdg || 0) - rot) * Math.PI / 180, 0.95);
			if (t.radio) radio += dd; else inSim += dd;
			shown++;
			if (shown > 40) return;
			var near = d !== null && Math.abs(d) <= 1000;
			tl += '<div class="vm-maptfc' + (near ? " near" : "") + (t.radio ? " radio" : "") + '" style="left:' + Math.round(p.x + 8) + "px;top:" + Math.round(p.y - 6) + 'px">' +
				'<div class="vm-maptfccs">' + (t.cs ? esc(t.cs) : "AI") + "</div>" + tfcLevel(t.altFt) +
				(t.from && t.to ? " " + esc(t.from) + "-" + esc(t.to) : "") + "</div>";
		});
		if (shown) tf = open + (radio ? '<path fill="' + COL.radio + '" d="' + radio + '"/>' : "") + (inSim ? '<path fill="' + COL.tfc + '" d="' + inSim + '"/>' : "") +
			'</svg><div class="vm-maplabels">' + tl + "</div>";
	}

	// ---- foreground: range rings around the aircraft, newest track, own aircraft ----
	var svg = "", labels = "";
	if (opts.mode !== "route") {
		var rings = "";
		[0.5, 1].forEach(function (k) {
			var rr = Math.min(w, h) / 2 * k;
			rings += ringPath(rcP, rr, 1.4);
			labels += '<div class="vm-mapring" style="left:' + Math.round(rcP.x + 4) + "px;top:" + Math.round(rcP.y - rr + 2) + 'px">' +
				(range * k >= 10 ? Math.round(range * k) : Math.round(range * k * 10) / 10) + " NM</div>";
		});
		svg += '<path fill="' + COL.ring + '" fill-rule="evenodd" d="' + rings + '"/>';
	}
	if (trail && sim) {
		var tp = trail.slice(Math.max(0, tn - 1)).map(function (x) { return P(x.lat, x.lon); });
		tp.push(rcP);
		var nd = clippedRibbon(tp, 2, box, 2, 0.5);
		if (nd) svg += '<path fill="' + COL.trail + '" d="' + nd + '"/>';
	}
	if (sim) {
		var hr = ((sim.hdg || 0) - rot) * Math.PI / 180;
		if (inBox(rcP, box)) svg += '<path fill="' + COL.shadow + '" d="' + planePath({ x: rcP.x + 1.5, y: rcP.y + 1.5 }, hr, 1.1) + '"/><path fill="' + (opts.light ? COL.ownLight : COL.own) + '" d="' + planePath(rcP, hr, 1.1) + '"/>';
	}
	// view: the projection used, for pictures drawn under the map (device page: chart, terrain)
	return { bg: bgCache.html, rt: bgCache.route, tr: trCache.html, tf: tf, fg: open + svg + '</svg><div class="vm-maplabels">' + labels + "</div>", range: range,
		view: { lat: c.lat, lon: c.lon, scale: scale, rot: rot, cx: cx, cy: cy, w: w, h: h } };
}

// ---- Vertical profile ------------------------------------------------------------------------
// Planned altitude along the route (SimBrief navlog) and where we are in it.
// opts: { w, h, ofp, sim, fontPx } -> html ("" without a plan)

export function profileHtml(opts) {
	var ofp = opts.ofp, w = opts.w, h = opts.h, sim = opts.sim;
	if (!ofp || ofp.fixes.length < 2 || !w || !h) return "";
	var fx = ofp.fixes, dist = [0], total = 0, maxAlt = 1000;
	for (var i = 1; i < fx.length; i++) {
		total += distNm(fx[i - 1].lat, fx[i - 1].lon, fx[i].lat, fx[i].lon);
		dist.push(total);
	}
	var alts = fx.map(function (x, k) {
		var a = x.alt;
		if (a === null || a === undefined || !isFinite(a)) a = k === 0 || k === fx.length - 1 ? 0 : null;
		return a;
	});
	// fill gaps from the neighbours
	for (var j = 0; j < alts.length; j++) if (alts[j] === null) alts[j] = alts[j - 1] || 0;
	alts.forEach(function (a) { maxAlt = Math.max(maxAlt, a); });
	if (sim && sim.alt !== null) maxAlt = Math.max(maxAlt, sim.alt);
	var ter = opts.terrain && opts.terrain.total ? opts.terrain : null;
	if (ter) ter.pts.forEach(function (q) { if (q.ft !== null) maxAlt = Math.max(maxAlt, q.ft + 500); });
	var top = 14, bottom = h - 16, left = 4, right = w - 4;
	var X = function (d) { return left + (total ? d / total : 0) * (right - left); };
	var Y = function (a) { return bottom - Math.max(0, a) / maxAlt * (bottom - top); };
	var pts = alts.map(function (a, k) { return { x: X(dist[k]), y: Y(a) }; });
	var area = "M" + px(pts[0].x) + "," + px(bottom) + pts.map(function (p) { return "L" + px(p.x) + "," + px(p.y); }).join("") + "L" + px(pts[pts.length - 1].x) + "," + px(bottom) + "Z";
	var svg = '<path fill="#1b2a3a" d="' + area + '"/>';
	// the terrain under the route (device page, TERRAIN on), coloured against the planned altitude there
	if (ter) {
		var planAt = function (d) {
			var dd = d / ter.total * total, j = 1;
			while (j < dist.length - 1 && dist[j] < dd) j++;
			var span = dist[j] - dist[j - 1], f = span > 0 ? Math.max(0, Math.min(1, (dd - dist[j - 1]) / span)) : 0;
			return alts[j - 1] + (alts[j] - alts[j - 1]) * f;
		};
		// at the departure and the destination the ground is where the plan is (no warning there)
		svg += terrainArea(ter, function (d) { return X(d / ter.total * total); }, Y, bottom, function (d, ft) {
			var dd = d / ter.total * total;
			return dd < 5 || total - dd < 5 ? "n" : terrainClass(ft, planAt(d));
		});
	}
	var prt = simplify(pts, 1, 0);      // the own route, magenta as on the map
	svg += '<path fill="' + COL.rim + '" fill-opacity="0.85" d="' + ribbon(prt, 5) + '"/><path fill="' + COL.route + '" d="' + ribbon(prt, 3) + '"/>';
	var labels = "", marks = "", aptMarks = "";
	var lastX = -100;
	fx.forEach(function (x, k) {
		var important = k === 0 || k === fx.length - 1 || x.ident === "TOC" || x.ident === "TOD";
		if (!important) return;
		var p = pts[k];
		if (x.type === "apt") aptMarks += diamond(p, 4); else marks += diamond(p, 4);
		if (Math.abs(p.x - lastX) < 44) return;
		lastX = p.x;
		var lx = Math.max(0, Math.min(w - 40, p.x - 18));
		labels += '<div class="vm-proflbl' + (x.type === "apt" ? " apt" : "") + '" style="left:' + Math.round(lx) + 'px;bottom:0">' + esc(x.ident) + "</div>";
	});
	if (marks) svg += '<path fill="#d8d8e0" d="' + marks + '"/>';
	if (aptMarks) svg += '<path fill="#3cb878" d="' + aptMarks + '"/>';
	labels += '<div class="vm-profmax" style="left:6px;top:0">' + flText(maxAlt) + "</div>";
	if (sim) {
		var prog = routeProgress(fx, sim.lat, sim.lon);
		if (prog) {
			var ax = px(X(Math.max(0, Math.min(total, total - prog.dtg)))), ay = px(Y(sim.alt || 0));
			svg += '<path fill="#7a6a48" d="M' + ax + "," + top + "L" + (ax + 1) + "," + top + "L" + (ax + 1) + "," + px(bottom) + "L" + ax + "," + px(bottom) + 'Z"/>' +
				'<path fill="#f0c890" d="M' + (ax - 6) + "," + (ay - 4) + "L" + (ax + 7) + "," + ay + "L" + (ax - 6) + "," + (ay + 4) + 'Z"/>';
		}
	}
	return '<svg class="vm-profsvg" width="' + w + '" height="' + h + '" style="width:' + w + "px;height:" + h + 'px" viewBox="0 0 ' + w + " " + h + '">' + svg + "</svg>" + labels;
}

// terrain colours against an altitude (as on the map): grey - more than 1000 ft below, fine;
// yellow - within 1000 ft; red - within 100 ft or higher; green - on the ground
var TER_COL = { n: "#6e767f", y: "#c8a428", r: "#c83a30", g: "#3d8a55" };

function terrainClass(ft, alt) {
	if (alt === null || alt === undefined) return "n";
	return ft >= alt - 100 ? "r" : ft >= alt - 1000 ? "y" : "n";
}

// terrain as a filled silhouette: ter = { total, pts: [{ d, ft }] } (ft null: not loaded yet,
// left out); X(d) and Y(ft) of the profile; cls(d, ft) -> "n" | "y" | "r" | "g" (the colour of
// each piece between two points: the worse of both ends)
function terrainArea(ter, X, Y, bottom, cls) {
	var paths = { n: "", y: "", r: "", g: "" }, rank = { g: 0, n: 1, y: 2, r: 3 };
	for (var k = 0; k < ter.pts.length - 1; k++) {
		var a = ter.pts[k], b = ter.pts[k + 1];
		if (a.ft === null || b.ft === null) continue;
		var ca = cls ? cls(a.d, a.ft) : "n", cb = cls ? cls(b.d, b.ft) : "n", c = rank[ca] >= rank[cb] ? ca : cb;
		var x0 = px(X(a.d)), x1 = px(X(b.d));
		paths[c] += "M" + x0 + "," + px(bottom) + "L" + x0 + "," + px(Y(a.ft)) + "L" + x1 + "," + px(Y(b.ft)) + "L" + x1 + "," + px(bottom) + "Z";
	}
	return ["g", "n", "y", "r"].map(function (c) { return paths[c] ? '<path fill="' + TER_COL[c] + '" d="' + paths[c] + '"/>' : ""; }).join("");
}

// ---- Terrain ahead (device page, TERRAIN on, no plan): the ground along the track ----------------
// opts: { w, h, sim, terrain: { total (nm), pts: [{ d, ft }] } } -> html
export function aheadProfileHtml(opts) {
	var w = opts.w, h = opts.h, sim = opts.sim, ter = opts.terrain;
	if (!w || !h || !sim || !ter || !ter.total) return "";
	var alt = sim.alt !== null && sim.alt !== undefined ? sim.alt : 0, maxAlt = Math.max(1000, alt + 1000);
	ter.pts.forEach(function (q) { if (q.ft !== null) maxAlt = Math.max(maxAlt, q.ft + 500); });
	var top = 14, bottom = h - 16, left = 4, right = w - 4;
	var X = function (d) { return left + d / ter.total * (right - left); };
	var Y = function (a) { return bottom - Math.max(0, a) / maxAlt * (bottom - top); };
	// coloured against our altitude: grey fine, yellow within 1000 ft, red within 100 ft or
	// higher; green on the ground
	var svg = terrainArea(ter, X, Y, bottom, function (d, ft) { return sim.onGround ? "g" : terrainClass(ft, sim.alt); });
	// our altitude, straight ahead
	var ay = px(Y(alt));
	svg += '<path fill="#f0c890" d="M' + left + "," + (ay - 1) + "L" + right + "," + (ay - 1) + "L" + right + "," + (ay + 1) + "L" + left + "," + (ay + 1) + 'Z"/>' +
		'<path fill="#f0c890" d="M' + left + "," + (ay - 5) + "L" + (left + 12) + "," + ay + "L" + left + "," + (ay + 5) + 'Z"/>';
	var labels = '<div class="vm-profmax" style="left:6px;top:0">' + thousandsFt(maxAlt) + "</div>";
	[0.25, 0.5, 0.75, 1].forEach(function (f) {
		var lx = Math.max(0, Math.min(w - 40, X(ter.total * f) - 18));
		labels += '<div class="vm-proflbl" style="left:' + Math.round(lx) + 'px;bottom:0">' + Math.round(ter.total * f) + " NM</div>";
	});
	labels += '<div class="vm-proflbl" style="left:6px;bottom:0">TERRAIN AHEAD</div>';
	return '<svg class="vm-profsvg" width="' + w + '" height="' + h + '" style="width:' + w + "px;height:" + h + 'px" viewBox="0 0 ' + w + " " + h + '">' + svg + "</svg>" + labels;
}

function thousandsFt(ft) {
	return String(Math.round(ft / 100) * 100).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + " ft";
}
