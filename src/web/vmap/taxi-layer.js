// VFRaTc MAP - layer TAXI: the airport as an airport diagram (runways, taxiways with their names,
// parking spots) from the sim's facility data, read by VFRaTc Link (/api/airport/<ICAO>), and the
// taxi route of SayIntentions on top (flightJSON current_flight: taxi_path, taxi_route, assigned
// gate, hold point, runway entry) - when SayIntentions gives one.
// The airport building (runways, points, paths, which way BIAS_X / BIAS_Z go) is the one of
// BATCtoEFB src/ui/taxi.js (TAXI page), taken over for Leaflet.

/* global L, XMLHttpRequest */

var D2R = Math.PI / 180, M_LAT = 110540;
var DESIG = ["", "L", "R", "C", "W", "A", "B"];
var DIRS = { 37: "N", 38: "NE", 39: "E", 40: "SE", 41: "S", 42: "SW", 43: "W", 44: "NW" };
var ORIENT = [[1, 1, 0], [1, -1, 0], [-1, 1, 0], [-1, -1, 0], [1, 1, 1], [1, -1, 1], [-1, 1, 1], [-1, -1, 1]];

function rwyName(num, des) {
	if (!num) return "";
	var n = DIRS[num] || (num < 10 ? "0" + num : String(num));
	return n + (DESIG[des] || "");
}
function toXY(ap, lat, lon) { return { x: (lon - ap.lon) * M_LAT * Math.cos(ap.lat * D2R), y: (lat - ap.lat) * M_LAT }; }
function toLL(ap, p) { return [ap.lat + p.y / M_LAT, ap.lon + p.x / (M_LAT * Math.cos(ap.lat * D2R))]; }
function segDist(p, a, b) {
	var dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
	var t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
	var qx = a.x + dx * t - p.x, qy = a.y + dy * t - p.y;
	return Math.sqrt(qx * qx + qy * qy);
}
function pickOrientation(ap, pts, pas) {
	var rw = (ap.runways || []).filter(function (r) { return r.len > 0; });
	if (!rw.length || !pts.length) return 0;
	var idx = [];
	pas.forEach(function (q) { if (Number(q[0]) === 2) { idx.push(Number(q[4])); idx.push(Number(q[5])); } });
	var near = 60;
	if (!idx.length) { pts.forEach(function (q, i) { if (Number(q[0]) === 2 || Number(q[0]) === 4) idx.push(i); }); near = 200; }
	idx = idx.filter(function (i) { return pts[i]; }).slice(0, 400);
	if (!idx.length) return 0;
	var best = 0, bestScore = -1;
	ORIENT.forEach(function (o, k) {
		var hit = 0;
		idx.forEach(function (i) {
			var bx = Number(pts[i][2]) || 0, bz = Number(pts[i][3]) || 0;
			var p = { x: o[0] * (o[2] ? bz : bx), y: o[1] * (o[2] ? bx : bz) };
			var d = Math.min.apply(null, rw.map(function (r) { return segDist(p, r.a, r.b); }));
			if (d < near) hit++;
		});
		if (hit > bestScore) { bestScore = hit; best = k; }
	});
	return best;
}
// the raw JSON of the Link -> { icao, name, lat, lon, runways, nodes, edges }
export function buildAirport(raw) {
	var ap = { icao: String(raw.icao || ""), name: String(raw.name || ""), lat: Number(raw.lat) || 0, lon: Number(raw.lon) || 0 };
	ap.runways = (raw.rwy || []).map(function (r) {
		var c = toXY(ap, r[0], r[1]), h = (Number(r[2]) || 0) * D2R, half = (Number(r[3]) || 0) / 2;
		var ux = Math.sin(h), uy = Math.cos(h);
		var p = rwyName(r[5], r[6]), s = rwyName(r[7], r[8]);
		return { id: p + (s ? "/" + s : ""), width: Number(r[4]) || 45, hdg: Number(r[2]) || 0, len: half * 2,
			a: { x: c.x - ux * half, y: c.y - uy * half, id: p }, b: { x: c.x + ux * half, y: c.y + uy * half, id: s } };
	});
	var pts = raw.pt || [], pks = raw.pk || [], pas = raw.pa || [], names = raw.nm || [];
	var orient = pickOrientation(ap, pts, pas);
	var conv = function (bx, bz) { var o = ORIENT[orient]; return { x: o[0] * (o[2] ? bz : bx), y: o[1] * (o[2] ? bx : bz) }; };
	ap.nodes = pts.map(function (q) { var p = conv(Number(q[2]) || 0, Number(q[3]) || 0); p.type = Number(q[0]) || 0; return p; });
	var parkBase = ap.nodes.length;
	ap.parks = [];
	pks.forEach(function (q) {
		var p = conv(Number(q[5]) || 0, Number(q[6]) || 0), nm = Number(q[1]) || 0;
		p.type = -1; p.park = true; p.r = Number(q[4]) || 15;
		p.label = (nm >= 12 && nm <= 37 ? String.fromCharCode(53 + nm) : "") + (Number(q[2]) || "");
		ap.nodes.push(p);
		ap.parks.push(p);
	});
	ap.edges = [];
	pas.forEach(function (q) {
		var type = Number(q[0]) || 0;
		if (type < 1 || type > 4) return;
		var a = Number(q[4]), b = Number(q[5]);
		if (type === 3) b = parkBase + b;
		if (!ap.nodes[a] || !ap.nodes[b] || a === b) return;
		var name = type === 2 ? rwyName(q[2], q[3]) : type === 3 ? "" : String(names[Number(q[6])] || "").trim().toUpperCase();
		if (name === "0" || name === "NONE") name = "";
		ap.edges.push({ a: a, b: b, type: type, w: Number(q[1]) || (type === 2 ? 45 : 20), name: name });
	});
	return ap;
}

function getJson(url, done) {
	var x = new XMLHttpRequest();
	x.open("GET", url, true);
	x.timeout = 30000;
	x.onreadystatechange = function () {
		if (x.readyState !== 4) return;
		if (x.status === 202) { done(null, null, true); return; }
		try { done(x.status === 200 ? null : "HTTP " + x.status, JSON.parse(x.responseText)); } catch (e) { done("bad answer"); }
	};
	x.ontimeout = function () { done("timeout"); };
	try { x.send(); } catch (e) { done("not reachable"); }
}

// SayIntentions taxi path: "[]", [[lat, lon] ...], [{lat, lon} ...], ["lat,lon" ...]
export function siTaxiPath(cf) {
	var raw = cf && cf.taxi_path, list = raw;
	if (typeof raw === "string") { try { list = JSON.parse(raw); } catch (e) { list = raw.split(/[;|]/); } }
	if (!Array.isArray(list)) return [];
	var out = [];
	list.forEach(function (p) {
		var la = null, lo = null;
		if (Array.isArray(p)) { la = Number(p[0]); lo = Number(p[1]); }
		else if (p && typeof p === "object") { la = Number(p.lat !== undefined ? p.lat : p.latitude); lo = Number(p.lon !== undefined ? p.lon : p.lng !== undefined ? p.lng : p.longitude); }
		else if (typeof p === "string") { var s = p.split(","); la = Number(s[0]); lo = Number(s[1]); }
		if (isFinite(la) && isFinite(lo) && (la || lo)) out.push([la, lo]);
	});
	return out;
}

// the layer: one airport at a time, drawn from zoom 13
export function TaxiLayer(map) {
	this.map = map;
	this.g = L.layerGroup().addTo(map);
	this.route = L.layerGroup().addTo(map);
	this.renderer = L.canvas({ padding: 0.3 });
	this.ap = null; this.icao = ""; this.busy = false; this.err = "";
	var self = this;
	map.on("zoomend", function () { if (self.on) self.draw(); });
}
TaxiLayer.prototype.setOn = function (on) { this.on = on; if (!on) { this.g.clearLayers(); this.route.clearLayers(); if (this.mineG) this.mineG.clearLayers(); } else { this.draw(); this.drawMine(); } };
// which airport: the one of SayIntentions, else the nearest one of the map (within 3 NM)
TaxiLayer.prototype.want = function (icao) {
	icao = String(icao || "").toUpperCase();
	if (!icao || icao === this.icao || this.busy) return;
	var self = this;
	this.busy = true; this.err = ""; this.loading = icao;
	getJson("/api/airport/" + encodeURIComponent(icao), function (err, d, wait) {
		self.busy = false;
		if (wait) { setTimeout(function () { self.want(icao); }, 3000); return; }
		if (err || !d || d.error) { self.err = (d && d.error) || err || "no data"; self.icao = icao; self.ap = null; return; }
		try { self.ap = buildAirport(d); self.icao = icao; self.loading = ""; self.myRoute = null; } catch (e) { self.err = "airport data unreadable"; }
		if (self.on) self.draw();
		if (self.on && self.wantFocus) self.focus();
	});
};
// close in on the airport (runways and taxi paths); without the airport yet: as soon as it is loaded
TaxiLayer.prototype.focus = function () {
	var ap = this.ap;
	if (!ap) { this.wantFocus = true; return; }
	this.wantFocus = false;
	var pts = [];
	ap.runways.forEach(function (r) { if (r.len) { pts.push(toLL(ap, r.a)); pts.push(toLL(ap, r.b)); } });
	ap.nodes.forEach(function (n, i) { if (i % 4 === 0) pts.push(toLL(ap, n)); });
	if (!pts.length) pts.push([ap.lat, ap.lon]);
	this.map.fitBounds(L.latLngBounds(pts).pad(0.05), { maxZoom: 16 });
};
TaxiLayer.prototype.draw = function () {
	var g = this.g, ap = this.ap, map = this.map;
	g.clearLayers();
	if (!this.on || !ap || map.getZoom() < 13) return;
	var mpp = 40075016 * Math.cos(ap.lat * D2R) / Math.pow(2, map.getZoom() + 8);       // metres per pixel
	var px = function (m, min) { return Math.max(min, m / mpp); };
	var R = this.renderer, z = map.getZoom();
	// runways: dark surface, white centre line, the numbers at both ends
	ap.runways.forEach(function (r) {
		if (!r.len) return;
		var a = toLL(ap, r.a), b = toLL(ap, r.b);
		L.polyline([a, b], { renderer: R, color: "#3a3f46", weight: px(r.width, 6), opacity: 0.95, lineCap: "butt", interactive: false }).addTo(g);
		L.polyline([a, b], { renderer: R, color: "#ffffff", weight: 1.5, dashArray: "10 10", opacity: 0.9, interactive: false }).addTo(g);
		if (z >= 13) [[r.a, r.a.id, r.hdg], [r.b, r.b.id, r.hdg + 180]].forEach(function (e) {
			if (!e[1]) return;
			L.marker(toLL(ap, e[0]), { icon: L.divIcon({ className: "", html: '<div class="vm2-rwylbl">' + e[1] + "</div>", iconSize: null }), interactive: false, zIndexOffset: 400 }).addTo(g);
		});
	});
	// taxiways (paths 1, 4) and parking lanes (3): thin grey lines
	var named = {};
	ap.edges.forEach(function (e) {
		if (e.type === 2) return;
		var a = toLL(ap, ap.nodes[e.a]), b = toLL(ap, ap.nodes[e.b]);
		// thin grey lines: taxiways (1, 4) a bit stronger than parking lanes (3)
		L.polyline([a, b], { renderer: R, color: e.type === 3 ? "#8d949c" : "#6d747c", weight: e.type === 3 ? 1.2 : z >= 16 ? 2.4 : 1.8, opacity: 0.95, interactive: false }).addTo(g);
		if (e.name && z >= 15) {
			var k = e.name, mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
			// one label per name and ~150 m
			var near = (named[k] || []).some(function (q) { return Math.abs(q[0] - mid[0]) < 0.0014 && Math.abs(q[1] - mid[1]) < 0.002; });
			if (!near) { (named[k] = named[k] || []).push(mid); L.marker(mid, { icon: L.divIcon({ className: "vm2-twylbl", html: k, iconSize: null }), interactive: false }).addTo(g); }
		}
	});
	// helipads (of the airport, and heliports close by)
	this.drawHeli(g, mpp, z);
	// parking spots from zoom 16
	if (z >= 16) ap.parks.forEach(function (p) {
		var ll = toLL(ap, p);
		L.circleMarker(ll, { renderer: R, radius: Math.max(3, Math.min(10, p.r / mpp)), color: "#9aa3ad", weight: 1, fillColor: "#2a3037", fillOpacity: 0.9, interactive: false }).addTo(g);
		if (p.label && z >= 17) L.marker(ll, { icon: L.divIcon({ className: "vm2-parklbl", html: p.label, iconSize: null }), interactive: false }).addTo(g);
	});
};
// SayIntentions: the taxi path and the points it gave (gate, hold point, runway entry)
TaxiLayer.prototype.drawRoute = function (cf) {
	var r = this.route;
	r.clearLayers();
	if (!this.on || !cf) return;
	var path = siTaxiPath(cf);
	if (path.length >= 2) {
		L.polyline(path, { color: "#000", weight: 9, opacity: 0.5, interactive: false }).addTo(r);
		L.polyline(path, { color: "#3fd0ff", weight: 5, opacity: 0.95, interactive: false }).addTo(r);
	}
	var pin = function (la, lo, txt, col) {
		la = Number(la); lo = Number(lo);
		if (!isFinite(la) || !isFinite(lo) || (!la && !lo)) return;
		L.circleMarker([la, lo], { radius: 7, color: "#fff", weight: 2, fillColor: col, fillOpacity: 1 }).addTo(r)
			.bindTooltip(txt, { permanent: true, direction: "right", className: "vm2-lbl", offset: [9, 0] });
	};
	pin(cf.assigned_gate_lat, cf.assigned_gate_lon, "GATE " + (cf.assigned_gate || ""), "#46c28a");
	pin(cf.flight_plan_origin_hold_point_lat, cf.flight_plan_origin_hold_point_lon, "HOLD " + (cf.flight_plan_departing_runway || ""), "#e8553f");
	pin(cf.flight_plan_origin_runway_entry_lat, cf.flight_plan_origin_runway_entry_lon, "RWY ENTRY", "#f0c040");
	this.pathLen = path.length;
};

// ---- helipads and heliports of the airport (from the sim's airport cells: /api/apt) ----
// list: airports of the cells, [ident, name, lat, lon, elev, runways, freqs, helipads [[lat, lon, hdg, len m, wid m, type]]]
TaxiLayer.prototype.setHeli = function (list) {
	var ap = this.ap;
	if (!ap) { this.heli = []; return; }
	this.heli = (list || []).filter(function (a) {
		if (!(a[7] || []).length) return false;
		var d = toXY(ap, a[2], a[3]);
		return Math.sqrt(d.x * d.x + d.y * d.y) < 4000;           // the airport and heliports within 4 km
	});
};
TaxiLayer.prototype.drawHeli = function (g, mpp, z) {
	var ap = this.ap;
	(this.heli || []).forEach(function (a) {
		var own = a[0] === ap.icao;
		(a[7] || []).forEach(function (h) {
			var c = toXY(ap, h[0], h[1]), hd = (Number(h[2]) || 0) * D2R, l = (Number(h[3]) || 20) / 2, w = (Number(h[4]) || 20) / 2;
			var ux = Math.sin(hd), uy = Math.cos(hd), vx = uy, vy = -ux;
			var corner = function (sl, sw) { return toLL(ap, { x: c.x + ux * l * sl + vx * w * sw, y: c.y + uy * l * sl + vy * w * sw }); };
			L.polygon([corner(1, 1), corner(1, -1), corner(-1, -1), corner(-1, 1)], { color: "#ffffff", weight: 1.5, fillColor: "#2f6b3a", fillOpacity: 0.85, interactive: false }).addTo(g);
			var size = Math.max(14, Math.min(26, (Math.min(l, w) * 2) / mpp));
			L.marker([h[0], h[1]], { icon: L.divIcon({ className: "", html: '<div class="vm2-hpad" style="width:' + size + "px;height:" + size + "px;line-height:" + size + "px;font-size:" + Math.round(size * 0.7) + 'px">H</div>', iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), interactive: false, zIndexOffset: 350 }).addTo(g);
		});
		if (!own && z >= 14) L.marker([a[2], a[3]], { icon: L.divIcon({ className: "", html: '<div class="vm2-twylbl">' + a[0] + "</div>", iconSize: null }), interactive: false }).addTo(g);
	});
};

// ---- your own taxi route: tap points on the map, or a suggestion to the holding point ----
// The route runs along the taxi network of the sim (shortest way between the taps; runways only
// when there is no other way). nodes / edges as in buildAirport.
TaxiLayer.prototype.graph = function () {
	var ap = this.ap;
	if (!ap) return null;
	if (ap._g) return ap._g;
	var adj = ap.nodes.map(function () { return []; });
	ap.edges.forEach(function (e) {
		var A = ap.nodes[e.a], B = ap.nodes[e.b], len = Math.sqrt((A.x - B.x) * (A.x - B.x) + (A.y - B.y) * (A.y - B.y));
		var cost = len * (e.type === 2 ? 6 : 1);          // along a runway only when there is no other way
		adj[e.a].push({ to: e.b, cost: cost, len: len, name: e.name, type: e.type });
		adj[e.b].push({ to: e.a, cost: cost, len: len, name: e.name, type: e.type });
	});
	ap._g = adj;
	return adj;
};
// the nearest node with a taxi path (latlng -> index), -1
TaxiLayer.prototype.nearest = function (lat, lon, maxM) {
	var ap = this.ap, adj = this.graph();
	if (!ap) return -1;
	var p = toXY(ap, lat, lon), best = -1, bd = maxM || 400;
	ap.nodes.forEach(function (n, i) {
		if (!adj[i].length) return;
		var d = Math.sqrt((n.x - p.x) * (n.x - p.x) + (n.y - p.y) * (n.y - p.y));
		if (d < bd) { bd = d; best = i; }
	});
	return best;
};
// shortest way a -> b along the network (Dijkstra), node list or null
TaxiLayer.prototype.shortest = function (a, b) {
	var adj = this.graph();
	if (!adj || a < 0 || b < 0) return null;
	if (a === b) return [a];
	var n = adj.length, dist = new Float64Array(n), prev = new Int32Array(n), done = new Uint8Array(n);
	for (var i = 0; i < n; i++) { dist[i] = Infinity; prev[i] = -1; }
	dist[a] = 0;
	for (;;) {
		var u = -1, du = Infinity;
		for (var k = 0; k < n; k++) if (!done[k] && dist[k] < du) { du = dist[k]; u = k; }
		if (u < 0 || u === b) break;
		done[u] = 1;
		adj[u].forEach(function (e) { var nd = du + e.cost; if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; } });
	}
	if (dist[b] === Infinity) return null;
	var path = [];
	for (var v = b; v >= 0; v = prev[v]) path.unshift(v);
	return path;
};
TaxiLayer.prototype.mine = function () { return this.myRoute || (this.myRoute = { path: [], taps: [] }); };
// start at the aircraft, then every tap: the way along the network to it. "" or an error text
TaxiLayer.prototype.addTap = function (lat, lon, from) {
	var r = this.mine(), to = this.nearest(lat, lon, 250);
	if (to < 0) return "No taxiway near this point - tap closer to a taxiway.";
	if (!r.path.length) {
		var s = from ? this.nearest(from[0], from[1], 400) : -1;
		if (s < 0) return "Your aircraft is not near a taxiway of " + (this.ap ? this.ap.icao : "the airport") + ".";
		r.path = [s];
	}
	var seg = this.shortest(r.path[r.path.length - 1], to);
	if (!seg) return "No way along the taxiways to this point.";
	r.taps.push(r.path.length - 1);
	r.path = r.path.concat(seg.slice(1));
	r.rwy = "";
	this.drawMine();
	return "";
};
TaxiLayer.prototype.undo = function () {
	var r = this.mine();
	if (!r.taps.length) r.path = [];
	else r.path = r.path.slice(0, r.taps.pop() + 1);
	if (!r.taps.length) r.path = [];
	this.drawMine();
};
TaxiLayer.prototype.clearMine = function () { this.myRoute = { path: [], taps: [] }; this.drawMine(); };
// the holding point of a runway end ("26"): a hold short point near that runway, nearest to its threshold
TaxiLayer.prototype.holdFor = function (rwyId) {
	var ap = this.ap;
	if (!ap) return null;
	var id = String(rwyId || "").toUpperCase().replace(/^0/, ""), end = null;
	ap.runways.forEach(function (r) {
		if (!r.len || end) return;
		if (r.a.id.replace(/^0/, "") === id) end = { rw: r, thr: r.a };
		else if (r.b.id.replace(/^0/, "") === id) end = { rw: r, thr: r.b };
	});
	if (!end) return null;
	var adj = this.graph(), best = -1, bd = Infinity;
	ap.nodes.forEach(function (n, i) {
		if (!adj[i].length || !(n.type === 2 || n.type === 4 || n.type === 5 || n.type === 6)) return;
		if (segDist(n, end.rw.a, end.rw.b) > 250) return;
		var d = Math.sqrt((n.x - end.thr.x) * (n.x - end.thr.x) + (n.y - end.thr.y) * (n.y - end.thr.y));
		if (d < bd) { bd = d; best = i; }
	});
	return best >= 0 ? best : null;
};
// suggestion: from the aircraft along the taxiways to the holding point of the runway. "" or an error text
TaxiLayer.prototype.suggest = function (from, rwyId) {
	var s = this.nearest(from[0], from[1], 400);
	if (s < 0) return "Your aircraft is not near a taxiway.";
	var h = this.holdFor(rwyId);
	if (h === null) return "No holding point found for runway " + rwyId + ".";
	var path = this.shortest(s, h);
	if (!path || path.length < 2) return "No way along the taxiways to runway " + rwyId + ".";
	this.myRoute = { path: path, taps: [0], rwy: rwyId };
	this.drawMine();
	return "";
};
// the route in words: taxiway names, length, runway
TaxiLayer.prototype.routeInfo = function () {
	var r = this.mine(), ap = this.ap, adj = this.graph();
	if (!ap || r.path.length < 2) return null;
	var names = [], len = 0;
	for (var i = 1; i < r.path.length; i++) {
		var to = r.path[i], e = adj[r.path[i - 1]].filter(function (x) { return x.to === to; })[0];
		if (!e) continue;
		len += e.len;
		var nm = e.type === 2 ? "RWY " + e.name : e.name;
		if (nm && names[names.length - 1] !== nm) names.push(nm);
	}
	return { names: names, len: len, rwy: r.rwy || "" };
};
TaxiLayer.prototype.drawMine = function () {
	var ap = this.ap, g = this.mineG || (this.mineG = L.layerGroup().addTo(this.map));
	g.clearLayers();
	var r = this.mine();
	if (!this.on || !ap || r.path.length < 2) return;
	var ll = r.path.map(function (i) { return toLL(ap, ap.nodes[i]); });
	L.polyline(ll, { color: "#000", weight: 8, opacity: 0.45, interactive: false }).addTo(g);
	L.polyline(ll, { color: "#ff9a1f", weight: 4.5, opacity: 0.95, interactive: false }).addTo(g);
	r.taps.forEach(function (t) { L.circleMarker(ll[Math.min(ll.length - 1, t)], { radius: 4, color: "#000", weight: 1, fillColor: "#ff9a1f", fillOpacity: 1, interactive: false }).addTo(g); });
	L.circleMarker(ll[ll.length - 1], { radius: 7, color: "#fff", weight: 2, fillColor: "#ff9a1f", fillOpacity: 1, interactive: false }).addTo(g);
};
