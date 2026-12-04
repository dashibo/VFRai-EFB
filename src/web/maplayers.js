// Extra layers for the Leaflet maps of VFRaTc Link (VFRaTc MAP: src/web/vmap, RESQ: src/web/resq.html).
// A plain script: the device page bundles it, resq.html loads it as /maplayers.js. Gives window.MapExtras:
//   terrain(L, demUrl)  terrain check as on the GTN: the ground against YOUR altitude, live -
//                       red within 100 ft below you or higher, yellow 100 - 1000 ft below, green 1000 - 2000 ft below, else clear.
//                       From the elevation tiles of the Link (/api/tiles/dem, Terrain Tiles "terrarium").
//                       layer.setAlt(ft | "ground" | null) repaints ("ground": all land light green); layer.elevAt(lat, lon) ft; layer.ahead(lat, lon, trk, nm) highest ft
//   traffic(L, group, map)  AI / multiplayer aircraft of the sim (state message "traffic" of the Link): a symbol
//                       for GA, jet and helicopter, the name (zoom 9+), tap = details. t.update(list, me) once a second,
//                       t.animate() often (moved on along the heading)
/* global window, document, Image */
(function () {
	"use strict";
	var FT = 3.28084;
	function rad(x) { return x * Math.PI / 180; }
	function dest(lat, lon, b, nm) {
		var d = nm / 3440.065, t = rad(b), p1 = rad(lat), l1 = rad(lon);
		var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
		return [p2 * 180 / Math.PI, (l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2))) * 180 / Math.PI];
	}
	function distNm(a, b, c, d) { var dl = rad(c - a), dn = rad(d - b); var h = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(dn / 2) * Math.sin(dn / 2); return 2 * 3440.065 * Math.asin(Math.sqrt(h)); }

	// ---- elevation tiles: feet on a 128 x 128 grid (every second pixel), zoom 11, kept in memory ----
	// Fast enough for a tablet: one zoom level for all (a tile covers ~20 km), a quarter of the pixels,
	// whole-pixel writes (Uint32) when the colours change with your height.
	var DEM_Z = 11, N = 128;
	function DemCache(url) { this.url = url; this.map = {}; this.order = []; }
	DemCache.prototype.get = function (z, x, y, cb) {
		var key = z + "/" + x + "/" + y, e = this.map[key], self = this;
		if (e && e.ft) { if (cb) cb(e.ft); return; }
		if (e) { if (cb) e.wait.push(cb); return; }
		e = this.map[key] = { ft: null, wait: cb ? [cb] : [] };
		var img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = function () {
			try {
				var c = document.createElement("canvas"); c.width = 256; c.height = 256;
				var g = c.getContext("2d"); g.drawImage(img, 0, 0);
				var d = g.getImageData(0, 0, 256, 256).data, ft = new Int16Array(N * N);
				for (var yy = 0; yy < N; yy++) for (var xx = 0; xx < N; xx++) {
					var o = ((yy * 2) * 256 + xx * 2) * 4;
					ft[yy * N + xx] = Math.max(-1000, Math.min(32000, Math.round(((d[o] * 256 + d[o + 1] + d[o + 2] / 256) - 32768) * FT)));
				}
				e.ft = ft;
				self.order.push(key);
				if (self.order.length > 60) delete self.map[self.order.shift()];
				var w = e.wait; e.wait = []; w.forEach(function (f) { f(ft); });
			} catch (x) { delete self.map[key]; }
		};
		img.onerror = function () { delete self.map[key]; };
		img.src = this.url.replace("{z}", z).replace("{x}", x).replace("{y}", y);
	};
	// feet at a position, null while the tile loads
	DemCache.prototype.at = function (lat, lon) {
		var n = Math.pow(2, DEM_Z), xf = (lon + 180) / 360 * n, lr = rad(lat), yf = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n;
		var x = Math.floor(xf), y = Math.floor(yf), e = this.map[DEM_Z + "/" + x + "/" + y];
		if (!e || !e.ft) { this.get(DEM_Z, x, y, null); return null; }
		return e.ft[Math.min(N - 1, Math.floor((yf - y) * N)) * N + Math.min(N - 1, Math.floor((xf - x) * N))];
	};

	// colours as on the GTN (ABGR for a Uint32 pixel, little endian)
	function rgba(r, g, b, a) { return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0; }
	var C_RED = rgba(230, 40, 30, 160), C_YEL = rgba(245, 205, 35, 130), C_GRN = rgba(40, 170, 70, 100), C_GND = rgba(150, 230, 160, 70);
	// alt: feet, "ground" (all land light green), or null (nothing)
	function paint(canvas, ft, alt) {
		var g = canvas.getContext("2d");
		if (alt === null || alt === undefined || !ft) { g.clearRect(0, 0, N, N); return; }
		var img = g.createImageData(N, N), px = new Uint32Array(img.data.buffer), i, e;
		if (alt === "ground") { for (i = 0; i < N * N; i++) if (ft[i] > 1) px[i] = C_GND; }
		else {
			var r = alt - 100, y = alt - 1000, gr = alt - 2000;
			for (i = 0; i < N * N; i++) {
				e = ft[i];
				if (e <= 1 || e < gr) continue;                      // sea, or more than 2000 ft below you: clear
				px[i] = e >= r ? C_RED : e >= y ? C_YEL : C_GRN;      // red: within 100 ft below or higher, yellow: 100 - 1000, green: 1000 - 2000
			}
		}
		g.putImageData(img, 0, 0);
	}

	function terrain(L, demUrl) {
		var cache = new DemCache(demUrl);
		var Layer = L.GridLayer.extend({
			createTile: function (coords, done) {
				var c = document.createElement("canvas"), self = this;
				c.width = N; c.height = N;                 // drawn at half resolution, shown at full size
				c.style.imageRendering = "auto";
				cache.get(coords.z, coords.x, coords.y, function (ft) { c._ft = ft; paint(c, ft, self.alt); done(null, c); });
				return c;
			},
			// your height in feet, "ground" or null; repainted when it changed by 50 ft (at most 4 times a second)
			setAlt: function (ft) {
				var b = ft === null || ft === undefined ? null : ft === "ground" ? "ground" : Math.round(ft / 50) * 50;
				if (b === this.alt) return;
				var now = Date.now(), self = this;
				if (this.paintAt && now - this.paintAt < 250) { clearTimeout(this.paintT); this.paintT = setTimeout(function () { self.setAlt(ft); }, 260); return; }
				this.paintAt = now;
				this.alt = b;
				var tiles = this._tiles || {};
				for (var k in tiles) if (tiles[k].el && tiles[k].el._ft) paint(tiles[k].el, tiles[k].el._ft, b);
			},
			elevAt: function (lat, lon) { return cache.at(lat, lon); },
			// highest ground along the track (every 0.25 NM), null while tiles load
			ahead: function (lat, lon, trk, nm) {
				var mx = -1e9;
				for (var s = 0; s <= nm; s += 0.25) {
					var p = dest(lat, lon, trk, s), e = cache.at(p[0], p[1]);
					if (e === null) return null;
					if (e > mx) mx = e;
				}
				return mx;
			}
		});
		// one zoom level of elevation for every map zoom: few tiles to load and to paint
		var l = new Layer({ minZoom: 8, maxZoom: 19, minNativeZoom: 9, maxNativeZoom: DEM_Z,      // zoom 9 - 11 elevation: few tiles at every map zoom (from 8)
			 opacity: 1, zIndex: 250, keepBuffer: 1, updateWhenZooming: false });
		l.alt = null;
		l.cache = cache;
		return l;
	}

	// ---- traffic: one symbol per aircraft (GA, jet, helicopter), name / type / level; tap = select ----
	// list item: [lat, lon, alt, hdg, gs, ground, atcId, model, heli, kind 0 GA / 1 jet / 2 heli, vs, flight, from, to, aiState, runway]
	var SHAPE = {
		// GA: straight long wing, short nose with the propeller, big tail
		0: '<path d="M14.6 4.2 h2.8 v5.3 h11.6 v3.6 H17.4 l-0.5 9.4 4.6 1.8 v2.6 H10.9 v-2.6 l4.6-1.8 -0.5-9.4 H3 V9.5 h11.6 Z"/><path d="M11 2.6 h10" stroke-width="2" fill="none"/>',
		// jet: swept wings with two engines, long body
		1: '<path d="M16 1.5 c1.2 0 1.8 2 1.8 4.6 v6.2 l11.7 7.2 v2.8 l-11.7-4.2 -0.3 7.3 4.2 2.8 v2.1 L16 29 l-5.7 1.3 v-2.1 l4.2-2.8 -0.3-7.3 -11.7 4.2 v-2.8 l11.7-7.2 V6.1 c0-2.6 0.6-4.6 1.8-4.6 Z"/><rect x="8" y="14.8" width="2.4" height="4.4" rx="1.1"/><rect x="21.6" y="14.8" width="2.4" height="4.4" rx="1.1"/>',
		// helicopter: body, tail boom, the rotor
		2: '<ellipse cx="16" cy="14.5" rx="4.6" ry="6.2"/><rect x="15.1" y="19" width="1.8" height="10"/><rect x="12" y="27.6" width="8" height="1.8"/><path d="M4 5 L28 24 M28 5 L4 24" stroke-width="2.2" fill="none"/>'
	};
	var KIND = { 0: "GA / propeller", 1: "jet", 2: "helicopter" };
	// "STATE_WAIT_INIT_CONFIRM" -> "wait init confirm"
	function stateTxt(v) { return String(v || "").replace(/^STATE_/i, "").replace(/_/g, " ").toLowerCase(); }
	function esc(s) { return String(s === null || s === undefined ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
	function level(t) { return t[5] ? "GND" : t[2] >= 6000 ? "FL" + ("00" + Math.round(t[2] / 100)).slice(-3) : Math.round(t[2] / 100) * 100 + " ft"; }
	// opts: color() -> the colour in the air; onSelect(id) when one is tapped
	function traffic(L, group, map, opts) {
		opts = opts || {};
		var marks = {}, data = {}, me = null, sel = null;
		var color = function (t) { return t[5] ? "#8a96a3" : (opts.color ? opts.color() : "#ff9a1f"); };
		var icon = function (id, t) {
			var col = color(t), big = sel === id;
			return L.divIcon({ className: "", iconSize: [32, 32], iconAnchor: [16, 16],
				html: '<div class="mx-tfc' + (big ? " sel" : "") + '" style="transform:rotate(' + Math.round(t[3]) + 'deg)"><svg viewBox="0 0 32 32" width="32" height="32" fill="' + col + '" stroke="#1a1208" stroke-width="0.9" stroke-linejoin="round">' + (SHAPE[t[9]] || SHAPE[0]) + "</svg></div>" });
		};
		var name = function (t) { return t[11] || t[6] || "?"; };
		var labelHtml = function (t) { return "<b>" + esc(name(t)) + "</b><br>" + esc(t[7] || KIND[t[9] || 0]) + "<br>" + level(t); };
		var labels = function () { return !map || map.getZoom() >= 9; };
		var label = function (id) {
			var m = marks[id], t = data[id].t, want = labels() && !t[5] || sel === id;
			if (want && !m._lbl) { m.bindTooltip(labelHtml(t), { permanent: true, direction: "right", className: "mx-tfclbl", offset: [15, 0] }); m._lbl = true; }
			else if (!want && m._lbl) { m.unbindTooltip(); m._lbl = false; }
			else if (m._lbl) m.setTooltipContent(labelHtml(t));
		};
		if (map) map.on("zoomend", function () { Object.keys(marks).forEach(label); });
		var api = {
			update: function (list, mine) {
				var seen = {}, now = Date.now();
				me = mine || null;
				(list || []).forEach(function (t, i) {
					var id = (t[6] || "?") + "|" + (t[7] || "") + "|" + (t[9] || 0);
					if (seen[id]) id += "|" + i;
					seen[id] = true;
					data[id] = { t: t, lat: t[0], lon: t[1], hdg: t[3], gs: t[4], ground: t[5], at: now };
					var m = marks[id], key = Math.round(t[3] / 3) + "|" + t[5] + "|" + color(t) + "|" + (sel === id);
					if (!m) {
						m = marks[id] = L.marker([t[0], t[1]], { icon: icon(id, t), zIndexOffset: 500 }).addTo(group);
						m._k = key; m._lbl = false;
						m.on("click", function (e) { if (L.DomEvent) L.DomEvent.stopPropagation(e); api.select(id); });
					} else {
						if (m._k !== key) { m.setIcon(icon(id, t)); m._k = key; }
						m.setLatLng([t[0], t[1]]);
					}
					label(id);
				});
				Object.keys(marks).forEach(function (id) { if (!seen[id]) { group.removeLayer(marks[id]); delete marks[id]; delete data[id]; if (sel === id) { sel = null; if (opts.onSelect) opts.onSelect(null); } } });
			},
			animate: function () {
				var now = Date.now();
				Object.keys(marks).forEach(function (id) {
					var d = data[id];
					if (!d || d.ground || !(d.gs > 20)) return;
					var dt = Math.min(2.5, (now - d.at) / 1000);
					marks[id].setLatLng(dest(d.lat, d.lon, d.hdg, d.gs * dt / 3600));
				});
			},
			// one aircraft at a time: bigger, always labelled; null = none
			select: function (id) {
				var old = sel;
				sel = id && data[id] ? id : null;
				[old, sel].forEach(function (k) { if (k && marks[k] && data[k]) { var t = data[k].t; marks[k].setIcon(icon(k, t)); marks[k]._k = ""; label(k); } });
				if (opts.onSelect) opts.onSelect(sel);
			},
			selected: function () { return sel && data[sel] ? data[sel].t : null; },
			restyle: function () { Object.keys(marks).forEach(function (k) { marks[k]._k = ""; }); },
			clear: function () { group.clearLayers(); marks = {}; data = {}; sel = null; }
		};
		return api;
	}

	window.MapExtras = { terrain: terrain, traffic: traffic, level: level, KIND: KIND, SHAPE: SHAPE, stateTxt: stateTxt };
})();
