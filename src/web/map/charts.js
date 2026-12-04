// VFRaTc MAP (device page only) - copied from BATCtoEFB src/web/charts.js (CSS prefix bx- -> vm-; otherwise unchanged).
//
// BATCtoEFB Link - device page: pictures under the MAP (not in the sim's EFB app):
//   VFR      the open flightmaps overlay (airspaces, airfields, frequencies; Europe, zoom 7 - 12)
//   TERRAIN  shaded relief from elevation tiles, coloured against your altitude (the pilot's
//            wish): grey - more than 1000 ft below you, fine; yellow - within 1000 ft below you,
//            warning; red - within 100 ft below you or higher, collision danger; green - you are
//            on the ground, all fine. With VFR on, the relief is tinted by height like a VFR
//            chart instead, with yellow / red on top.
// Both come through the Link (/api/tiles/<ofm|dem>/z/x/y.png, kept on the sim PC's disk).
// Drawn into one canvas between the map (land, water) and the route, in the map's own projection
// (nm from the centre, optionally turned for track up): each tile is placed by its corners, in
// four strips, so the Web Mercator tiles fit the map to a pixel.
// Also the heights for the profile and "terrain ahead".

/* global document, window, Image, XMLHttpRequest */

var DEM_MAX = 12, OFM_MIN = 7, OFM_MAX = 12;
// tiles kept per source (memory: a phone must manage it) and at most drawn at once
var CAP = { dem: 260, ofm: 140, rv: 80 }, DRAW_MAX = { dem: 200, ofm: 120, rv: 80 };

function tileLon(x, n) { return x / n * 360 - 180; }
function tileLat(y, n) { return Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI; }
function lonTile(lon, n) { return (lon + 180) / 360 * n; }
function latTile(lat, n) {
	var r = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
	return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
}
// metres per px of a 256 px tile at zoom z
function tileRes(lat, z) { return 156543.03 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z); }

// colour of the height (VFR look, metres) - bands like on a paper chart
var TINT = [[150, [205, 224, 182]], [300, [222, 230, 188]], [600, [234, 228, 182]], [1000, [236, 216, 168]],
	[1500, [226, 200, 150]], [2000, [214, 182, 134]], [3000, [198, 164, 122]], [99999, [236, 236, 240]]];
function tint(m) {
	for (var i = 0; i < TINT.length; i++) if (m < TINT[i][0]) return TINT[i][1];
	return TINT[TINT.length - 1][1];
}

export function ChartLayer(opts) {
	opts = opts || {};
	this.base = opts.base || "/api/tiles/";
	this.navBase = opts.navBase || "/api/nav/";
	this.onChange = opts.onChange || function () {};
	this.tiles = {};           // "src/z/x/y" -> { img, state: "loading" | "ok" | "err", used, elev, shade, pics: {mode: canvas} }
	this.drawId = 0;
	this.changed = true;
	this.lastKey = "";
	this.vfrNote = "";
	this.profCache = null;
}

// a tile: loads it the first time (the page is told when it is there)
ChartLayer.prototype.tile = function (src, z, x, y) {
	var n = 1 << z;
	x = ((x % n) + n) % n;
	if (y < 0 || y >= n) return null;
	var key = src + "/" + z + "/" + x + "/" + y, t = this.tiles[key], self = this;
	if (t) { t.used = Date.now(); return t; }
	t = this.tiles[key] = { key: key, src: src, z: z, x: x, y: y, state: "loading", used: Date.now(), pics: {} };
	this.trim(src);
	var img = new Image();
	img.onload = function () {
		t.img = img;
		t.state = "ok";
		if (src === "dem") self.readDem(t);
		self.changed = true;
		self.onChange();
	};
	img.onerror = function () { t.state = "err"; t.failedAt = Date.now(); };
	img.src = this.base + key + ".png";
	return t;
};

// at most CAP[src] tiles of a source: the ones not used for the longest time go
ChartLayer.prototype.trim = function (src) {
	var self = this, cap = CAP[src] || CAP[src.split("/")[0]] || 100;
	var keys = Object.keys(this.tiles).filter(function (k) { return self.tiles[k].src === src; });
	if (keys.length > cap) {
		keys.sort(function (a, b) { return self.tiles[a].used - self.tiles[b].used; });
		keys.slice(0, keys.length - cap).forEach(function (k) { delete self.tiles[k]; });
	}
	// a failed tile is asked again after a minute
	var now = Date.now();
	if (now - (this.retryAt || 0) < 10000) return;
	this.retryAt = now;
	Object.keys(this.tiles).forEach(function (k) {
		var t = self.tiles[k];
		if (t.state === "err" && now - t.failedAt > 60000) delete self.tiles[k];
	});
};

// terrarium PNG -> heights (m) and the hillshade (0..1, light from the north west)
ChartLayer.prototype.readDem = function (t) {
	var c = document.createElement("canvas");
	c.width = 256; c.height = 256;
	var g = c.getContext("2d", { willReadFrequently: true });
	g.drawImage(t.img, 0, 0, 256, 256);
	var d;
	try { d = g.getImageData(0, 0, 256, 256).data; } catch (e) { t.state = "err"; return; }
	var elev = new Float32Array(65536);
	for (var i = 0, p = 0; i < 65536; i++, p += 4) elev[i] = d[p] * 256 + d[p + 1] + d[p + 2] / 256 - 32768;
	var n = 1 << t.z, lat = tileLat(t.y + 0.5, n);
	var cell = tileRes(lat, t.z) * 2;                  // the slope over two cells
	var exag = t.z < 9 ? 2.2 : t.z < 11 ? 1.6 : 1.2;   // flat at small scales: a bit more relief
	var shade = new Uint8Array(65536);                 // 0..255 (small: many tiles are kept)
	// light from the north west, 45 degrees high: L = (east, north, up)
	var zen = 45 * Math.PI / 180, az = 315 * Math.PI / 180;
	var Le = Math.sin(zen) * Math.sin(az), Ln = Math.sin(zen) * Math.cos(az), Lu = Math.cos(zen);
	for (var yy = 0; yy < 256; yy++) {
		for (var xx = 0; xx < 256; xx++) {
			var l = elev[yy * 256 + Math.max(0, xx - 1)], r = elev[yy * 256 + Math.min(255, xx + 1)];
			var north = elev[Math.max(0, yy - 1) * 256 + xx], south = elev[Math.min(255, yy + 1) * 256 + xx];
			// rise to the east and to the north; the surface normal is (-dE, -dN, 1)
			var dE = (r - l) / cell * exag, dN = (north - south) / cell * exag;
			var s = (-dE * Le - dN * Ln + Lu) / Math.sqrt(dE * dE + dN * dN + 1);
			shade[yy * 256 + xx] = Math.round(Math.max(0, Math.min(1, s)) * 255);
		}
	}
	// whole metres in 16 bits: half the memory of the floats, plenty for terrain
	var e16 = new Int16Array(65536);
	for (var j = 0; j < 65536; j++) e16[j] = Math.max(-32768, Math.min(32767, Math.round(elev[j])));
	t.elev = e16;
	t.shade = shade;
	t.img = null;      // the heights are kept, the picture is made from them
};

// the colours against your altitude (TERRAIN, dark map) - relief shading on top of each
var GREY = [128, 136, 146], YELLOW = [226, 184, 44], RED = [212, 50, 42], GREEN = [70, 150, 92];

// the picture of a terrain tile for a mode: light (VFR tint) or dark (the colours above), and
// band: 100 ft steps of the aircraft altitude, -1 on the ground ("G": green) or without a
// position (plain grey); look (FILTER column): { tint: height colours (VFR), relief: hill shading }
var PLAIN = [226, 230, 214];
ChartLayer.prototype.demPicture = function (t, light, band, ground, look) {
	var tintOn = !look || look.tint !== false, reliefOn = !look || look.relief !== false;
	var mode = (light ? "L" : "D") + band + (ground ? "G" : "") + (tintOn ? "t" : "") + (reliefOn ? "r" : "");
	if (t.pics[mode]) return t.pics[mode];
	t.pics = {};       // one mode at a time per tile (the band changes as you climb)
	var c = document.createElement("canvas");
	c.width = 256; c.height = 256;
	var g = c.getContext("2d");
	var im = g.createImageData(256, 256), o = im.data;
	var red = band >= 0 ? (band * 100 - 100) / 3.28084 : Infinity, yellow = band >= 0 ? (band * 100 - 1000) / 3.28084 : Infinity;
	for (var i = 0, p = 0; i < 65536; i++, p += 4) {
		var m = t.elev[i], s = reliefOn ? t.shade[i] / 255 : 0.72;
		if (m <= 0.5) { o[p + 3] = 0; continue; }          // sea and coast: the map's own water and land show
		var k = 0.55 + 0.6 * s;                             // darkened / lit by the relief
		if (light) {
			// VFR chart: tinted by height, yellow / red over it
			if (m >= red) { o[p] = 214; o[p + 1] = 48; o[p + 2] = 40; o[p + 3] = 190; continue; }
			if (m >= yellow) { o[p] = 228; o[p + 1] = 186; o[p + 2] = 40; o[p + 3] = 170; continue; }
			var col = tintOn ? tint(m) : PLAIN, kl = 0.62 + 0.5 * s;
			o[p] = Math.min(255, col[0] * kl); o[p + 1] = Math.min(255, col[1] * kl); o[p + 2] = Math.min(255, col[2] * kl); o[p + 3] = 235;
			continue;
		}
		var cc = ground ? GREEN : m >= red ? RED : m >= yellow ? YELLOW : GREY;
		o[p] = Math.min(255, cc[0] * k); o[p + 1] = Math.min(255, cc[1] * k); o[p + 2] = Math.min(255, cc[2] * k);
		o[p + 3] = cc === GREY ? 215 : 235;
	}
	g.putImageData(im, 0, 0);
	t.pics[mode] = c;
	return c;
};

// ---- drawing ------------------------------------------------------------------------------------
// box: the map layer element (the canvas is made in it); view: mapHtml().view;
// o: { vfr, terrain, light, alt (ft), onGround }
ChartLayer.prototype.draw = function (box, view, o) {
	if (!box) return;
	var canvas = box.querySelector("canvas.vm-mapchart");
	// switched off, or no map (no position and no plan): nothing from an earlier picture stays
	if ((!o.vfr && !o.terrain && !o.ifrHi && !o.ifrLo && !o.extra) || !view) {
		if (canvas) canvas.style.display = "none";
		this.vfrNote = "";
		this.lastKey = "";
		return;
	}
	var dpr = Math.min(2, window.devicePixelRatio || 1);
	// some browsers (Safari above all) leave a canvas over ~16 million pixels blank: a big
	// screen gets a little less sharpness instead
	while (dpr > 1 && view.w * view.h * dpr * dpr > 15e6) dpr = Math.max(1, dpr - 0.25);
	if (view.w * view.h > 15e6) dpr = Math.sqrt(15e6 / (view.w * view.h));
	if (!canvas) {
		canvas = document.createElement("canvas");
		canvas.className = "vm-mapchart";
		box.appendChild(canvas);
	}
	canvas.style.display = "block";
	var W = Math.round(view.w * dpr), H = Math.round(view.h * dpr);
	if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; canvas.style.width = view.w + "px"; canvas.style.height = view.h + "px"; this.changed = true; }
	var hasAlt = o.alt !== null && o.alt !== undefined;
	var band = o.terrain && !o.onGround && hasAlt ? Math.floor(o.alt / 100) : -1;
	var ground = !!(o.terrain && o.onGround && hasAlt);
	var look = { tint: o.vfrTint !== false, relief: o.relief !== false };
	var key = [view.lat.toFixed(5), view.lon.toFixed(5), view.scale.toFixed(4), view.rot, view.w, view.h, !!o.vfr, !!o.terrain, !!o.light, band, ground, !!o.ifrHi, !!o.ifrLo,
		o.vfrOver !== false, look.tint, look.relief, o.detail || 0, o.awy !== false, o.awyNames !== false, o.vor !== false, o.ndb !== false, o.fix !== false, o.fixNames !== false,
		o.extraKey || "", this.extraVersion || 0].join("|");
	var list = this.cover(view, o);
	var navCells = this.navCover(view, o);
	if (key === this.lastKey && !this.changed) return;
	this.lastKey = key;
	this.changed = false;
	var g = canvas.getContext("2d");
	g.setTransform(1, 0, 0, 1, 0, 0);
	g.clearRect(0, 0, W, H);
	g.imageSmoothingEnabled = true;
	var P = projector(view), self = this, id = ++this.drawId;
	if (o.terrain || o.vfr) list.dem.forEach(function (t) {
		var pic = t.state === "ok" && t.elev ? self.demPicture(t, o.light, band, ground, look) : self.parentDem(t, o.light, band, ground, look);
		if (t.state === "ok" && t.elev) t.drawn = id;
		if (pic) placeTile(g, P, pic.canvas || pic, pic.t || t, dpr, pic.sub);
	});
	// above the full-detail range the overview is drawn a little lighter (calmer under the route)
	g.globalAlpha = list.overview ? 0.8 : 1;
	list.ofm.forEach(function (t) {
		if (t.state === "ok" && t.img) placeTile(g, P, t.img, t, dpr);
	});
	g.globalAlpha = 1;
	if (navCells.length) this.drawIfr(g, P, dpr, navCells, o, view);
	if (o.extra && this.drawExtras) { this.drawExtras(g, P, dpr, o, view); g.globalAlpha = 1; }
	g.setTransform(1, 0, 0, 1, 0, 0);
	// the coloured pictures only of the tiles on screen (the heights stay): less memory
	Object.keys(this.tiles).forEach(function (k) {
		var t = self.tiles[k];
		if (t.src === "dem" && t.drawn !== id && t.drawnParent !== id) t.pics = {};
	});
};

// a terrain tile not there yet: a part of a loaded tile of a smaller zoom instead
ChartLayer.prototype.parentDem = function (t, light, band, ground, look) {
	for (var up = 1; up <= 3 && t.z - up >= 0; up++) {
		var f = 1 << up, k = "dem/" + (t.z - up) + "/" + Math.floor(t.x / f) + "/" + Math.floor(t.y / f), p = this.tiles[k];
		if (p && p.state === "ok" && p.elev) {
			var s = 256 / f;
			p.drawnParent = this.drawId;
			p.used = Date.now();
			return { canvas: this.demPicture(p, light, band, ground, look), t: t, sub: { x: (t.x % f) * s, y: (t.y % f) * s, w: s, h: s } };
		}
	}
	return null;
};

// the tiles that cover the view: { dem: [...], ofm: [...] }
ChartLayer.prototype.cover = function (view, o) {
	var out = { dem: [], ofm: [] };
	var mpp = 1852 / view.scale;              // metres per CSS px
	var bb = viewBounds(view);
	var zIdeal = Math.log(156543.03 * Math.cos(view.lat * Math.PI / 180) / mpp) / Math.LN2;
	var self = this;
	// how many tiles of zoom z cover the view
	var count = function (z) {
		var n = 1 << z;
		return (Math.floor(lonTile(bb.e, n)) - Math.floor(lonTile(bb.w, n)) + 1) * (Math.floor(latTile(bb.s, n)) - Math.floor(latTile(bb.n, n)) + 1);
	};
	var add = function (src, z, list) {
		var n = 1 << z;
		var x0 = Math.floor(lonTile(bb.w, n)), x1 = Math.floor(lonTile(bb.e, n));
		var y0 = Math.floor(latTile(bb.n, n)), y1 = Math.floor(latTile(bb.s, n));
		for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) { var t = self.tile(src, z, x, y); if (t) list.push(t); }
	};
	// the zoom that fits the screen; on a big screen (full screen, a monitor) with too many tiles
	// one or two steps coarser instead of nothing
	var pick = function (src, zWant, zMin) {
		for (var z = zWant; z >= Math.max(zMin, zWant - 2); z--) if (count(z) <= DRAW_MAX[src]) return z;
		return -1;
	};
	// the heights are also needed for the colours of obstacles and the glide range (not drawn then)
	if (o.terrain || o.vfr || o.needDem) {
		var zd = pick("dem", Math.max(0, Math.min(o.terrain || o.vfr ? DEM_MAX : 10, Math.round(zIdeal))), 0);
		if (zd >= 0) add("dem", zd, out.dem);
	}
	this.vfrNote = "";
	if (o.vfr && o.vfrOver !== false) {
		// up to vfrFullNm range: the zoom of the range, one finer / coarser by the chosen detail;
		// above: the overview - open flightmaps' coarsest level (zoom 7) with the least on it
		var range = Math.min(view.w, view.h) / 2 / view.scale, full = o.vfrFullNm || 150;
		out.overview = range > full;
		var zo = out.overview ? OFM_MIN : Math.max(OFM_MIN, Math.min(OFM_MAX, Math.round(zIdeal) + (o.detail || 0)));
		var zf = pick("ofm", zo, OFM_MIN);
		if (zf >= 0) {
			add("ofm", zf, out.ofm);
			if (out.overview) this.vfrNote = "VFR chart: overview above " + full + " NM";
		} else this.vfrNote = "VFR chart: zoom in (" + (full * 2) + " NM or less)";
	}
	return out;
};

// ---- heights ----------------------------------------------------------------------------------
// height in ft at a place from the loaded terrain tiles (null: not loaded yet - it is asked for)
ChartLayer.prototype.heightFt = function (lat, lon, z) {
	var n = 1 << z, fx = lonTile(lon, n), fy = latTile(lat, n);
	var t = this.tile("dem", z, Math.floor(fx), Math.floor(fy));
	if (!t || t.state !== "ok" || !t.elev) return null;
	var px = Math.min(255, Math.max(0, Math.floor((fx - Math.floor(fx)) * 256))), py = Math.min(255, Math.max(0, Math.floor((fy - Math.floor(fy)) * 256)));
	return Math.max(0, t.elev[py * 256 + px]) * 3.28084;
};

// the highest terrain in the next "nm" ahead along the track, half a mile either side
// -> { maxFt, partial } or null
ChartLayer.prototype.ahead = function (sim, nm) {
	if (!sim || sim.lat === null) return null;
	var trk = (sim.gs > 30 ? sim.trk : sim.hdg) * Math.PI / 180, cosLat = Math.max(0.2, Math.cos(sim.lat * Math.PI / 180));
	var max = -1, missing = 0;
	for (var d = 0; d <= nm; d += 0.5) {
		for (var side = -0.5; side <= 0.5; side += 0.5) {
			var e = d * Math.sin(trk) + side * Math.cos(trk), nn = d * Math.cos(trk) - side * Math.sin(trk);
			var h = this.heightFt(sim.lat + nn / 60, sim.lon + e / 60 / cosLat, 10);
			if (h === null) missing++; else max = Math.max(max, h);
		}
	}
	var ob = this.obstAhead ? this.obstAhead(sim, nm) : null;
	if (ob && ob.topFt > max) return { maxFt: ob.topFt, partial: missing > 0, obst: ob.kind };
	return max < 0 ? null : { maxFt: max, partial: missing > 0 };
};

// heights along the route of the plan for the profile: [{ d (nm), ft }] (ft null: not loaded yet)
ChartLayer.prototype.routeProfile = function (fixes, samples) {
	if (!fixes || fixes.length < 2) return null;
	var legs = [], total = 0;
	for (var i = 1; i < fixes.length; i++) {
		var a = fixes[i - 1], b = fixes[i];
		var dl = Math.sqrt(Math.pow((b.lat - a.lat) * 60, 2) + Math.pow(wrap(b.lon - a.lon) * 60 * Math.cos((a.lat + b.lat) / 2 * Math.PI / 180), 2));
		legs.push({ a: a, b: b, d0: total, len: dl });
		total += dl;
	}
	if (!total) return null;
	var z = total < 250 ? 10 : total < 700 ? 9 : total < 1500 ? 8 : 7;
	var out = [], li = 0;
	for (var k = 0; k <= samples; k++) {
		var d = total * k / samples;
		while (li < legs.length - 1 && legs[li].d0 + legs[li].len < d) li++;
		var L = legs[li], f = L.len ? Math.max(0, Math.min(1, (d - L.d0) / L.len)) : 0;
		out.push({ d: d, ft: this.heightFt(L.a.lat + (L.b.lat - L.a.lat) * f, L.a.lon + wrap(L.b.lon - L.a.lon) * f, z) });
	}
	return { total: total, pts: out };
};

// heights straight ahead along the track (VFR without a plan): { total, pts: [{ d, ft }] }
ChartLayer.prototype.trackProfile = function (sim, nm, samples) {
	if (!sim || sim.lat === null) return null;
	var trk = (sim.gs > 30 ? sim.trk : sim.hdg) * Math.PI / 180, cosLat = Math.max(0.2, Math.cos(sim.lat * Math.PI / 180));
	var out = [];
	for (var k = 0; k <= samples; k++) {
		var d = nm * k / samples;
		out.push({ d: d, ft: this.heightFt(sim.lat + d * Math.cos(trk) / 60, sim.lon + d * Math.sin(trk) / 60 / cosLat, 10) });
	}
	return { total: nm, pts: out };
};

ChartLayer.prototype.attribution = function (o) {
	var a = [];
	if (o.vfr) a.push("VFR: open flightmaps (openflightmaps.org)");
	if (o.terrain || o.vfr) a.push("Terrain: Mapzen / Terrain Tiles on AWS (USGS, others)");
	if (o.ifrHi || o.ifrLo) a.push("IFR: navigation data of the simulator");
	if (o.obst) a.push("Obstacles: OpenStreetMap contributors (ODbL), BAZL");
	if (o.radar) a.push("Radar: RainViewer");
	if (o.wxDots) a.push("METAR: aviationweather.gov");
	return a.join(" - ");
};

// ---- IFR charts (navigation data of the sim, cells of 1 x 1 degree from /api/nav/<lat>/<lon>) ---
//   IFR HI  airways JET + BOTH, high VORs, minimum altitude as FL - 160 NM range or less
//   IFR LO  airways VICTOR + BOTH, all VORs, NDBs, fix names, minimum altitude in ft - 80 NM or less
var IFR_HI_NM = 160, IFR_LO_NM = 80, NAV_CELLS_MAX = 90;

// the cells of the view (loaded the first time): [{ data }] of the loaded ones
ChartLayer.prototype.navCover = function (view, o) {
	this.ifrNote = "";
	if (!o.ifrHi && !o.ifrLo) return [];
	var range = Math.min(view.w, view.h) / 2 / view.scale;
	var hi = o.ifrHi && range <= IFR_HI_NM, lo = o.ifrLo && range <= IFR_LO_NM;
	if (!hi && !lo) { this.ifrNote = "IFR " + (o.ifrHi ? "HI: " + IFR_HI_NM : "LO: " + IFR_LO_NM) + " NM range or less"; return []; }
	if (o.ifrLo && !lo) this.ifrNote = "IFR LO: " + IFR_LO_NM + " NM range or less";
	var bb = viewBounds(view);
	var la0 = Math.floor(bb.s - 0.3), la1 = Math.floor(bb.n + 0.3), lo0 = Math.floor(bb.w - 0.5), lo1 = Math.floor(bb.e + 0.5);
	if ((la1 - la0 + 1) * (lo1 - lo0 + 1) > NAV_CELLS_MAX) { this.ifrNote = "IFR: zoom in"; return []; }
	var out = [], loading = 0;
	for (var la = Math.max(-90, la0); la <= Math.min(89, la1); la++) {
		for (var lg = lo0; lg <= lo1; lg++) {
			var lon = ((lg + 180) % 360 + 360) % 360 - 180;
			var c = this.navCell(la, lon);
			if (c.state === "ok") out.push(c);
			else if (c.state === "loading") loading++;
		}
	}
	if (loading && !this.ifrNote) this.ifrNote = "IFR: reading the navigation data from the sim (" + loading + ")";
	out.hi = hi;
	out.lo = lo;
	return out;
};

ChartLayer.prototype.navCell = function (lat, lon) {
	this.navCells = this.navCells || {};
	var key = lat + "/" + lon, c = this.navCells[key], self = this;
	if (c && (c.state !== "err" || Date.now() - c.at < 30000)) return c;
	c = this.navCells[key] = { state: "loading", at: Date.now() };
	var ask = function () {
		var x = new XMLHttpRequest();
		x.open("GET", self.navBase + key, true);
		x.timeout = 20000;
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			if (x.status === 202) { setTimeout(ask, 1500); return; }     // the Link is reading it from the sim
			var d = null;
			try { d = JSON.parse(x.responseText); } catch (e) { d = null; }
			if (x.status !== 200 || !d || d.error) { c.state = "err"; c.at = Date.now(); return; }
			c.data = d;
			c.state = "ok";
			self.changed = true;
			self.onChange();
		};
		try { x.send(); } catch (e) { c.state = "err"; c.at = Date.now(); }
	};
	ask();
	return c;
};

ChartLayer.prototype.drawIfr = function (g, P, dpr, cells, o, view) {
	var light = !!o.light, range = Math.min(view.w, view.h) / 2 / view.scale;
	var hi = cells.hi, lo = cells.lo;
	var col = light ? { lo: "#1b5f96", hi: "#2e7d32", vor: "#1b4f86", ndb: "#8a4a8a", text: "#10202c", box: "rgba(255,255,255,0.88)", halo: "#ffffff" }
		: { lo: "#5aaee0", hi: "#86c46a", vor: "#8cc4ec", ndb: "#c890c8", text: "#d8e6f0", box: "rgba(14,17,20,0.85)", halo: "#0e1114" };
	var W = view.w, H = view.h, M = 60;
	var inView = function (p) { return p.x > -M && p.y > -M && p.x < W + M && p.y < H + M; };
	g.setTransform(dpr, 0, 0, dpr, 0, 0);
	g.lineJoin = "round";
	// ---- airways ----
	var lines = { lo: [], hi: [] }, fixes = {}, labels = [], seen = {};
	cells.forEach(function (c) {
		(c.data.awy || []).forEach(function (a) {
			var t = a[1];
			var useLo = lo && (t === 1 || t === 3), useHi = hi && (t === 2 || t === 3);
			if (!useLo && !useHi) return;
			// several airways on the same leg (common): the line once, the first name
			var sk = a[2] < a[5] ? a[2] + ">" + a[5] : a[5] + ">" + a[2];
			if (seen[sk]) return;
			seen[sk] = true;
			var p1 = P(a[3], a[4]), p2 = P(a[6], a[7]);
			if (!inView(p1) && !inView(p2) && !crosses(p1, p2, W, H)) return;
			var kind = useLo ? "lo" : "hi";
			lines[kind].push([p1, p2]);
			fixes[a[2]] = { p: p1, kind: kind };
			if (!fixes[a[5]]) fixes[a[5]] = { p: p2, kind: kind };
			var len = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
			if (len > 90) labels.push({ x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2, name: a[0], mea: a[8], kind: kind });
		});
	});
	var showAwy = o.awy !== false, showAwyNames = o.awyNames !== false, showFix = o.fix !== false;
	["hi", "lo"].forEach(function (k) {
		if (!lines[k].length || !showAwy) return;
		g.strokeStyle = col[k];
		g.lineWidth = 1.3;
		g.beginPath();
		lines[k].forEach(function (s) { g.moveTo(s[0].x, s[0].y); g.lineTo(s[1].x, s[1].y); });
		g.stroke();
	});
	// ---- fixes: small triangles, names when close enough ----
	var showFixNames = o.fixNames !== false && ((lo && range <= 40) || (hi && !lo && range <= 60));
	var taken = [];
	var free = function (x, y, w, h) {
		for (var i = 0; i < taken.length; i++) { var r = taken[i]; if (x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y) return false; }
		taken.push({ x: x, y: y, w: w, h: h });
		return true;
	};
	g.font = 'bold 10px "Roboto Mono", Consolas, monospace';
	g.textBaseline = "middle";
	Object.keys(fixes).forEach(function (id) {
		var f = fixes[id];
		if (!inView(f.p) || (!showFix && !showFixNames)) return;
		if (!showFix) {
			var tw0 = g.measureText(id).width;
			if (free(f.p.x - tw0 / 2, f.p.y - 6, tw0 + 2, 12)) text(g, id, f.p.x - tw0 / 2, f.p.y, col.text, col.halo);
			return;
		}
		g.fillStyle = col[f.kind];
		g.beginPath();
		g.moveTo(f.p.x, f.p.y - 4); g.lineTo(f.p.x + 3.6, f.p.y + 2.6); g.lineTo(f.p.x - 3.6, f.p.y + 2.6); g.closePath();
		g.fill();
		if (showFixNames) {
			var tw = g.measureText(id).width;
			if (free(f.p.x + 5, f.p.y - 6, tw + 2, 12)) text(g, id, f.p.x + 6, f.p.y, col.text, col.halo);
		}
	});
	// ---- VORs: hexagon with a dot; box with ident and frequency ----
	var navaids = [];
	cells.forEach(function (c) {
		if (o.vor !== false) (c.data.vor || []).forEach(function (v) {
			var type = v[5];
			if (hi && !lo && type !== 3 && type !== 0) return;       // high chart: high altitude VORs
			navaids.push({ p: P(v[3], v[4]), text: v[0] + " " + Number(v[2]).toFixed(2), kind: "vor" });
		});
		if (lo && o.ndb !== false) (c.data.ndb || []).forEach(function (n) { navaids.push({ p: P(n[2], n[3]), text: n[0] + " " + n[1], kind: "ndb" }); });
	});
	navaids.forEach(function (n) {
		if (!inView(n.p)) return;
		var x = n.p.x, y = n.p.y;
		if (n.kind === "vor") {
			g.strokeStyle = col.vor; g.lineWidth = 1.6; g.beginPath();
			for (var i = 0; i < 6; i++) { var an = Math.PI / 3 * i; var px2 = x + 7 * Math.cos(an), py2 = y + 7 * Math.sin(an); if (i) g.lineTo(px2, py2); else g.moveTo(px2, py2); }
			g.closePath(); g.stroke();
			g.fillStyle = col.vor; g.beginPath(); g.arc(x, y, 1.8, 0, Math.PI * 2); g.fill();
		} else {
			g.fillStyle = col.ndb;
			for (var k = 0; k < 10; k++) { var a2 = Math.PI / 5 * k; g.beginPath(); g.arc(x + 7 * Math.cos(a2), y + 7 * Math.sin(a2), 1.1, 0, Math.PI * 2); g.fill(); }
			g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2); g.fill();
		}
		var tw = g.measureText(n.text).width;
		if (free(x + 10, y - 7, tw + 6, 14)) box(g, n.text, x + 10, y, tw, n.kind === "vor" ? col.vor : col.ndb, col.box);
	});
	// ---- airway names (and minimum altitude) in boxes, not on top of each other ----
	var lastAt = {};
	if (showAwyNames) labels.forEach(function (l) {
		if (l.x < 10 || l.y < 10 || l.x > W - 10 || l.y > H - 10) return;
		var prev = lastAt[l.name];
		if (prev && Math.abs(prev.x - l.x) + Math.abs(prev.y - l.y) < 160) return;
		var t = l.name + (l.mea > 0 ? " " + (l.kind === "hi" ? "FL" + Math.round(l.mea / 100) : l.mea) : "");
		var tw = g.measureText(t).width;
		if (!free(l.x - tw / 2 - 3, l.y - 7, tw + 6, 14)) return;
		lastAt[l.name] = l;
		box(g, t, l.x - tw / 2 - 3, l.y, tw, col[l.kind], col.box);
	});
};

// does the line p1 - p2 cross the picture (both ends outside)?
function crosses(p1, p2, W, H) {
	if (Math.max(p1.x, p2.x) < 0 || Math.min(p1.x, p2.x) > W || Math.max(p1.y, p2.y) < 0 || Math.min(p1.y, p2.y) > H) return false;
	return true;
}

function text(g, s, x, y, fill, halo) {
	g.lineWidth = 3; g.strokeStyle = halo; g.strokeText(s, x, y);
	g.fillStyle = fill; g.fillText(s, x, y);
}

function box(g, s, x, y, tw, edge, bg) {
	g.fillStyle = bg;
	g.fillRect(x, y - 7, tw + 6, 14);
	g.strokeStyle = edge; g.lineWidth = 1;
	g.strokeRect(x + 0.5, y - 6.5, tw + 5, 13);
	g.fillStyle = edge;
	g.fillText(s, x + 3, y + 0.5);
}

function wrap(d) { return ((d + 540) % 360 + 360) % 360 - 180; }

export { projector, viewBounds, placeTile, tileLat, tileLon, lonTile, latTile, text, box, wrap, crosses };

// the map's projection (as in map.js mapHtml): nm from the centre, turned for track up
function projector(v) {
	var ra = v.rot * Math.PI / 180, rc = Math.cos(ra), rs = Math.sin(ra), cosLat = Math.cos(v.lat * Math.PI / 180);
	return function (lat, lon) {
		var qx = wrap(lon - v.lon) * 60 * cosLat, qy = (lat - v.lat) * 60;
		var x = qx * rc - qy * rs, y = qx * rs + qy * rc;
		return { x: v.cx + x * v.scale, y: v.cy - y * v.scale };
	};
}

// the view in degrees (the picture's corners back through the projection), with a margin
function viewBounds(v) {
	var ra = v.rot * Math.PI / 180, rc = Math.cos(ra), rs = Math.sin(ra), cosLat = Math.max(0.2, Math.cos(v.lat * Math.PI / 180));
	var la = [], lo = [];
	[[-20, -20], [v.w + 20, -20], [-20, v.h + 20], [v.w + 20, v.h + 20]].forEach(function (p) {
		var x = (p[0] - v.cx) / v.scale, y = (v.cy - p[1]) / v.scale;
		var qx = x * rc + y * rs, qy = -x * rs + y * rc;
		la.push(v.lat + qy / 60);
		lo.push(v.lon + qx / 60 / cosLat);
	});
	return { s: Math.min.apply(null, la), n: Math.max.apply(null, la), w: Math.min.apply(null, lo), e: Math.max.apply(null, lo) };
}

// a tile (or a part of a picture: sub) onto the canvas by its corners, in four strips
function placeTile(g, P, pic, t, dpr, sub) {
	var n = 1 << t.z, sx = sub ? sub.x : 0, sy = sub ? sub.y : 0, sw = sub ? sub.w : (pic.width || pic.naturalWidth), sh = sub ? sub.h : (pic.height || pic.naturalHeight);
	if (!sw || !sh) return;
	var STRIPS = 4;
	for (var k = 0; k < STRIPS; k++) {
		var yt = t.y + k / STRIPS, yb = t.y + (k + 1) / STRIPS;
		var latT = tileLat(yt, n), latB = tileLat(yb, n), lonL = tileLon(t.x, n), lonR = tileLon(t.x + 1, n);
		var nw = P(latT, lonL), ne = P(latT, lonR), swp = P(latB, lonL);
		var h = sh / STRIPS;
		g.setTransform(dpr * (ne.x - nw.x) / sw, dpr * (ne.y - nw.y) / sw, dpr * (swp.x - nw.x) / h, dpr * (swp.y - nw.y) / h, dpr * nw.x, dpr * nw.y);
		// a hair bigger than exact: no seams between tiles and strips
		g.drawImage(pic, sx, sy + k * h, sw, h, 0, 0, sw * 1.004, h * 1.03);
	}
}
