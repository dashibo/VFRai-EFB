// VFRaTc MAP (device page only) - copied from BATCtoEFB src/ui/basemap.js (CSS prefix bx- -> vm-; data from src/data/basemap.json, places.json; otherwise unchanged).
//
// MAP page background: land, lakes and country borders from Natural Earth
// 1:50m (public domain), built into src/data/basemap.json by tools/make-basemap.js.
//
// Drawn from filled shapes only (the sim's HTML engine draws fills reliably):
// land and lakes as even-odd paths, borders as thin lines in one path. Only
// what lies in the picture is drawn, and points closer than 1.5 px are skipped.

import DATA from "../../data/basemap.json";
import PLACES from "../../data/places.json";
import { clippedRibbon } from "./draw.js";

var Q = 100;            // the data is in 1/100 degree
var MIN_PX = 1.5;
var cache = null;

function decodeRing(r) {
	var out = new Array(r.length), x = 0, y = 0;
	for (var i = 0; i < r.length; i += 2) {
		x = i === 0 ? r[0] : x + r[i];
		y = i === 0 ? r[1] : y + r[i + 1];
		out[i] = x / Q;
		out[i + 1] = y / Q;
	}
	return out;
}

function decodeList(list) {
	return list.map(function (p) {
		var b = p[0];
		return { w: b[0] / Q, s: b[1] / Q, e: b[2] / Q, n: b[3] / Q, rings: p.slice(1).map(decodeRing) };
	});
}

function data() {
	if (!cache) cache = { land: decodeList(DATA.land), lakes: decodeList(DATA.lakes), borders: decodeList(DATA.borders) };
	return cache;
}

function visible(f, v) {
	return f.e >= v.w && f.w <= v.e && f.n >= v.s && f.s <= v.n;
}

// polygon rings -> "M..L..Z" in screen pixels. Everything outside the picture is pushed
// onto a frame just around it (the visible part stays exactly the same), so a whole
// continent costs only the piece of coast that is on screen; points closer than
// 1.5 px and points along the frame are skipped.
function ringPath(ring, P, box) {
	var out = [], lx = 0, ly = 0;
	for (var i = 0; i < ring.length; i += 2) {
		var p = P(ring[i + 1], ring[i]);
		var x = p.x < box.x0 ? box.x0 : p.x > box.x1 ? box.x1 : p.x, y = p.y < box.y0 ? box.y0 : p.y > box.y1 ? box.y1 : p.y;
		var n = out.length;
		if (n > 0 && i < ring.length - 2 && Math.abs(x - lx) < MIN_PX && Math.abs(y - ly) < MIN_PX) continue;
		// three in a row on the same side of the frame: the middle one is not needed
		if (n > 1 && ((x === lx && out[n - 2][0] === x && (x === box.x0 || x === box.x1)) || (y === ly && out[n - 2][1] === y && (y === box.y0 || y === box.y1)))) out.pop();
		out.push([x, y]);
		lx = x; ly = y;
	}
	if (out.length < 3) return "";
	// all of it on the frame (the ring does not reach the picture): only a ring that
	// surrounds the picture is kept, as the frame itself
	var inside = false, d = "";
	for (var k = 0; k < out.length; k++) {
		var q = out[k];
		if (q[0] > box.x0 && q[0] < box.x1 && q[1] > box.y0 && q[1] < box.y1) inside = true;
		d += (k === 0 ? "M" : "L") + Math.round(q[0]) + "," + Math.round(q[1]);
	}
	if (!inside && out.length < 4) return "";
	return d + "Z";
}

// a line -> thin lines for the stretches that are on screen
// (cut at the frame: a long border line that runs off the picture ends at its edge)
function linePath(ring, P, w, box) {
	var pts = [];
	for (var i = 0; i < ring.length; i += 2) pts.push(P(ring[i + 1], ring[i]));
	return clippedRibbon(pts, w, box, MIN_PX * 2, 0.6, true);
}

export var BASEMAP_COLORS = { water: "#0f1b27", land: "#1e242b", border: "#3e4752" };
// VFR chart look (device page, VFR on): light land and water, like a paper chart
export var BASEMAP_LIGHT = { water: "#b9d3e6", land: "#eef0e4", border: "#a08cb0" };

// P(lat, lon) -> {x, y}; view = { w, s, e, n } in degrees (with a margin);
// size = { w, h } of the picture in px; colors: BASEMAP_COLORS (default) or BASEMAP_LIGHT;
// part: "over" = only lakes and borders (drawn again over a terrain picture)
export function basemapSvg(P, view, size, colors, part) {
	var m = data(), land = "", lakes = "", borders = "";
	var box = { x0: -30, y0: -30, x1: (size ? size.w : 4000) + 30, y1: (size ? size.h : 4000) + 30 };
	if (part !== "over") m.land.forEach(function (f) {
		if (!visible(f, view)) return;
		f.rings.forEach(function (r) { land += ringPath(r, P, box); });
	});
	m.lakes.forEach(function (f) {
		if (!visible(f, view)) return;
		f.rings.forEach(function (r) { lakes += ringPath(r, P, box); });
	});
	m.borders.forEach(function (f) {
		if (!visible(f, view)) return;
		borders += linePath(f.rings[0], P, 1.4, box);
	});
	var c = colors || BASEMAP_COLORS;
	return (land ? '<path fill="' + c.land + '" fill-rule="evenodd" d="' + land + '"/>' : "") +
		(lakes ? '<path fill="' + c.water + '" fill-rule="evenodd" d="' + lakes + '"/>' : "") +
		(borders ? '<path fill="' + c.border + '" d="' + borders + '"/>' : "");
}

// counts for the self-test
export function basemapStats() {
	var m = data();
	return { land: m.land.length, lakes: m.lakes.length, borders: m.borders.length };
}

// ---- Country names ----------------------------------------------------------------------
// Shown like on web maps: a country from its Natural Earth MIN_LABEL zoom on
// (big countries far out, small ones closer in), and only when the country is
// big enough on screen for its name (no "MONACO" over half of Europe); more
// important names first, names that would overlap are left out.

var labelCache = null;

function labelList() {
	if (!labelCache) {
		labelCache = (DATA.labels || []).map(function (l) {
			return { name: l[0].toUpperCase().replace(/&/g, "&amp;").replace(/</g, "&lt;"), lon: l[1] / Q, lat: l[2] / Q, minZoom: l[3] / 10, size: (l[5] || 100) / Q };
		});
	}
	return labelCache;
}

// web map zoom level (256 px tiles) for "scale" px per nm at latitude "lat"
export function webZoom(scale, lat) {
	var mPerPx = 1852 / scale;
	return Math.log(156543.03 * Math.max(0.05, Math.cos(lat * Math.PI / 180)) / mPerPx) / Math.LN2;
}

// label boxes already on the map (shared by countries, cities, airports)
function free(placed, bx, by, bw, bh) {
	for (var i = 0; i < placed.length; i++) {
		var q = placed[i];
		if (bx < q.x + q.w + 8 && bx + bw + 8 > q.x && by < q.y + q.h + 4 && by + bh + 4 > q.y) return false;
	}
	return true;
}

// -> HTML labels (positioned in px), at most "max"; opts.placed collects the boxes
export function countryLabels(P, opts) {
	var z = webZoom(opts.scale, opts.lat) + 0.7, w = opts.w, h = opts.h, px = opts.fontPx || 15;
	var placed = opts.placed || [], html = "", count = 0;
	var ch = px * 0.72 * 0.68, lh = px * 0.72 * 1.3;      // estimated size of one character / line
	labelList().forEach(function (l) {
		if (l.minZoom > z || count >= (opts.max || 40)) return;
		var p = P(l.lat, l.lon);
		var bw = l.name.length * ch + 6, bx = p.x - bw / 2, by = p.y - lh / 2;
		if (l.size * 60 * opts.scale < bw * 0.6 && z < 8) return;      // too small on screen for its name
		if (bx < 2 || by < 2 || bx + bw > w - 2 || by + lh > h - 2) return;
		if (!free(placed, bx, by, bw, lh)) return;
		placed.push({ x: bx, y: by, w: bw, h: lh });
		count++;
		html += '<div class="vm-mapcountry" style="left:' + Math.round(bx) + "px;top:" + Math.round(by) + "px;width:" + Math.round(bw) + 'px">' + l.name + "</div>";
	});
	return html;
}

// ---- Cities and big airports (Natural Earth, src/data/places.json) ---------------------------
// Cities from their Natural Earth min_zoom on, airports from scalerank + 2.5 (big hubs
// far out); a dot / ring plus the name / ICAO code, never over another name.

var placesCache = null;

function placesData() {
	if (!placesCache) {
		var dec = function (l) { return { name: l[0].replace(/&/g, "&amp;").replace(/</g, "&lt;"), lon: l[1] / Q, lat: l[2] / Q, minZoom: l[3] / 10 }; };
		placesCache = { cities: (PLACES.cities || []).map(dec), airports: (PLACES.airports || []).map(dec) };
	}
	return placesCache;
}

// opts as for countryLabels, plus skip: { ICAO: true } (airports drawn by the route)
export function placesLayer(P, opts) {
	var z = webZoom(opts.scale, opts.lat) + 0.7, w = opts.w, h = opts.h, px = opts.fontPx || 15;
	var placed = opts.placed || [], svg = "", html = "", v = opts.view;
	var add = function (list, kind, max) {
		var n = 0, ch = px * (kind === "apt" ? 0.62 : 0.66) * 0.62, lh = px * 0.66 * 1.25;
		list.forEach(function (l) {
			if (n >= max || l.minZoom > z) return;
			if (v && (l.lon < v.w || l.lon > v.e || l.lat < v.s || l.lat > v.n)) return;
			if (kind === "apt" && opts.skip && opts.skip[l.name]) return;
			var p = P(l.lat, l.lon);
			if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4) return;
			var bw = l.name.length * ch + 4, bx = p.x + 5, by = p.y - lh / 2;
			if (bx + bw > w - 2 || !free(placed, p.x - 4, by, bw + 9, lh)) return;
			placed.push({ x: p.x - 4, y: by, w: bw + 9, h: lh });
			n++;
			svg += kind === "apt"
				? '<path fill="#3a8a64" fill-rule="evenodd" d="M' + (p.x - 3.5) + "," + p.y + " A3.5,3.5 0 1 0 " + (p.x + 3.5) + "," + p.y + " A3.5,3.5 0 1 0 " + (p.x - 3.5) + "," + p.y +
					" Z M" + (p.x - 2) + "," + p.y + " A2,2 0 1 0 " + (p.x + 2) + "," + p.y + " A2,2 0 1 0 " + (p.x - 2) + "," + p.y + ' Z"/>'
				: '<circle fill="#8a949e" cx="' + Math.round(p.x) + '" cy="' + Math.round(p.y) + '" r="2"/>';
			html += '<div class="vm-mapplace' + (kind === "apt" ? " apt" : "") + '" style="left:' + Math.round(bx) + "px;top:" + Math.round(by) + 'px">' + l.name + "</div>";
		});
	};
	var d = placesData();
	add(d.cities, "city", 30);
	add(d.airports, "apt", 30);
	return { svg: svg, html: html };
}
