// VFRaTc MAP (device page only) - copied from BATCtoEFB src/ui/draw.js (CSS prefix bx- -> vm-; otherwise unchanged).
//
// BATCtoEFB - small drawing helpers for the MAP and TAXI pages.
//
// Everything is a filled shape (the sim's HTML engine colours fills reliably, strokes
// not), and as little of it as possible: a line is ONE polygon along its points
// (not one shape per piece plus round joints), points that do not change the picture
// are dropped, numbers are whole pixels. Less path data = less work for the sim.

export function px(v) { return Math.round(v); }

// ---- Clipping ----------------------------------------------------------------------------
// Nothing may be handed to the sim far outside the picture. Zoomed in on an airport, a
// runway or taxiway reaches tens of thousands of pixels past the edge (65 000 px were
// measured at Haneda, zoomed in and dragged), and the sim has to cut up and raster
// such shapes anyway - a crash to desktop was reported while moving and zooming the taxi
// map. So every line is cut to a frame a little larger than the picture first.

// the frame: the picture plus a margin on every side
export function clipBox(w, h, margin) {
	var m = margin === undefined ? 40 : margin;
	return { x0: -m, y0: -m, x1: w + m, y1: h + m };
}

export function inBox(p, box) {
	return p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1;
}

// the part of the straight line a-b inside the frame (Liang-Barsky) -> [p, q, startCut, endCut] or null
export function clipSeg(a, b, box) {
	var dx = b.x - a.x, dy = b.y - a.y, t0 = 0, t1 = 1;
	var p = [-dx, dx, -dy, dy], q = [a.x - box.x0, box.x1 - a.x, a.y - box.y0, box.y1 - a.y];
	for (var i = 0; i < 4; i++) {
		if (p[i] === 0) { if (q[i] < 0) return null; continue; }
		var r = q[i] / p[i];
		if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
		else { if (r < t0) return null; if (r < t1) t1 = r; }
	}
	return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }, t0 > 0, t1 < 1];
}

// a line of points -> the pieces of it inside the frame (each a line of points)
export function clipLine(pts, box) {
	var runs = [], run = null;
	for (var i = 1; i < pts.length; i++) {
		var c = clipSeg(pts[i - 1], pts[i], box);
		if (!c) { run = null; continue; }
		if (!run || c[2]) { run = [c[0]]; runs.push(run); }
		run.push(c[1]);
		if (c[3]) run = null;
	}
	return runs;
}

// a line of constant width, cut to the frame first
export function clippedRibbon(pts, w, box, minPx, tol, fine) {
	var d = "";
	clipLine(pts, box).forEach(function (run) { d += ribbon(simplify(run, minPx, tol), w, fine); });
	return d;
}

// drop points closer than "minPx" to the one before, then points that lie (within
// "tol" px) on the straight line between their neighbours
export function simplify(pts, minPx, tol) {
	var a = [], i;
	for (i = 0; i < pts.length; i++) {
		var p = pts[i], q = a[a.length - 1];
		if (q && i < pts.length - 1 && Math.abs(p.x - q.x) < minPx && Math.abs(p.y - q.y) < minPx) continue;
		a.push(p);
	}
	if (a.length < 3 || !tol) return a;
	var out = [a[0]];
	for (i = 1; i < a.length - 1; i++) {
		var s = out[out.length - 1], m = a[i], e = a[i + 1];
		var dx = e.x - s.x, dy = e.y - s.y, l = Math.sqrt(dx * dx + dy * dy);
		var off = l ? Math.abs((m.x - s.x) * dy - (m.y - s.y) * dx) / l : 0;
		// behind the start or past the end: a real corner
		var along = l ? ((m.x - s.x) * dx + (m.y - s.y) * dy) / (l * l) : 0;
		if (off > tol || along < 0 || along > 1) out.push(m);
	}
	out.push(a[a.length - 1]);
	return out;
}

// one polygon along the points: left side forward, right side back (always wound the
// same way, so lines that cross do not cut holes into each other)
function strip(pts, w, fine) {
	var n = pts.length;
	if (n < 2) return "";
	var r = w / 2, L = [], R = [];
	// thin lines (under 2 px) need tenths of a pixel, or both sides round to the same place
	var fx = fine ? function (v) { return Math.round(v * 10) / 10; } : px;
	for (var i = 0; i < n; i++) {
		var p = pts[i], nx = 0, ny = 0, k = r;
		var ax = 0, ay = 0, bx = 0, by = 0, l;
		if (i > 0) { ax = p.x - pts[i - 1].x; ay = p.y - pts[i - 1].y; l = Math.sqrt(ax * ax + ay * ay) || 1; ax /= l; ay /= l; }
		if (i < n - 1) { bx = pts[i + 1].x - p.x; by = pts[i + 1].y - p.y; l = Math.sqrt(bx * bx + by * by) || 1; bx /= l; by /= l; }
		if (i === 0) { nx = -by; ny = bx; }
		else if (i === n - 1) { nx = -ay; ny = ax; }
		else {
			nx = -(ay + by); ny = ax + bx;
			l = Math.sqrt(nx * nx + ny * ny) || 1;
			nx /= l; ny /= l;
			// longer at a bend so the line keeps its width (not more than twice)
			k = r / Math.max(0.5, nx * -ay + ny * ax);
		}
		L.push(fx(p.x + nx * k) + "," + fx(p.y + ny * k));
		R.push(fx(p.x - nx * k) + "," + fx(p.y - ny * k));
	}
	return "M" + L.join("L") + "L" + R.reverse().join("L") + "Z";
}

// a line of constant width along screen points -> path data ("" when nothing to draw).
// At a turn sharper than about 120 degrees the line is cut in two (no long spikes).
export function ribbon(pts, w, fine) {
	if (pts.length < 2) return "";
	var d = "", start = 0;
	for (var i = 1; i < pts.length - 1; i++) {
		var a = pts[i - 1], b = pts[i], c = pts[i + 1];
		var ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
		var dot = ux * vx + uy * vy, ll = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
		if (ll && dot < -0.5 * ll) { d += strip(pts.slice(start, i + 1), w, fine); start = i; }
	}
	return d + strip(pts.slice(start), w, fine);
}

// a straight bar from a to b (cut to the frame when one is given)
export function bar(a, b, w, fine, box) {
	if (box) {
		var c = clipSeg(a, b, box);
		if (!c) return "";
		a = c[0]; b = c[1];
	}
	return strip([a, b], w, fine);
}

// a small square standing on a corner (a dot without curves)
export function diamond(p, r) {
	return "M" + px(p.x - r) + "," + px(p.y) + "L" + px(p.x) + "," + px(p.y - r) + "L" + px(p.x + r) + "," + px(p.y) + "L" + px(p.x) + "," + px(p.y + r) + "Z";
}

// a ring (use with fill-rule="evenodd")
// Centre and radii are whole pixels first, so that the two half circles of each
// circle really meet (rounding the end points on their own bends the arcs).
export function ringPath(p, r, w) {
	var x = px(p.x), y = px(p.y), ro = Math.max(2, px(r + w / 2)), ri = Math.max(1, Math.min(px(r - w / 2), ro - 1));
	var c = function (rr) {
		return "M" + (x - rr) + "," + y + "A" + rr + "," + rr + " 0 1 0 " + (x + rr) + "," + y + "A" + rr + "," + rr + " 0 1 0 " + (x - rr) + "," + y + "Z";
	};
	return c(ro) + c(ri);
}

// an arrow head pointing along the heading (radians, 0 = up): 4 points, for traffic
var DART = [[0, -9], [6, 7], [0, 3], [-6, 7]];
export function dart(p, hdgRad, k) {
	var s = Math.sin(hdgRad) * k, c = Math.cos(hdgRad) * k;
	return "M" + DART.map(function (q) { return px(p.x + q[0] * c - q[1] * s) + "," + px(p.y + q[0] * s + q[1] * c); }).join("L") + "Z";
}

// an airliner seen from above (the own aircraft): path data, nose along the heading
var PLANE = [[0, -12], [1.6, -9], [1.6, -3], [11, 2], [11, 4], [1.6, 1.5], [1.4, 7], [4.5, 9.5], [4.5, 11], [0, 10], [-4.5, 11], [-4.5, 9.5],
	[-1.4, 7], [-1.6, 1.5], [-11, 4], [-11, 2], [-1.6, -3], [-1.6, -9]];
export function planePath(p, hdgRad, k) {
	var s = Math.sin(hdgRad) * k, c = Math.cos(hdgRad) * k;
	return "M" + PLANE.map(function (q) { return px(p.x + q[0] * c - q[1] * s) + "," + px(p.y + q[0] * s + q[1] * c); }).join("L") + "Z";
}

// the SVG element both pages use (size inline: the icon rule ".vm-main svg" would make it 1 em small)
export function svgOpen(w, h) {
	return '<svg class="vm-mapsvg" width="' + w + '" height="' + h + '" style="width:' + w + "px;height:" + h + 'px" viewBox="0 0 ' + w + " " + h + '">';
}
