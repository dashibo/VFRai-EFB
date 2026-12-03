// VFRai - traffic circuit diagrams for the COUNTRY page.
//
// Drawn as inline SVG from filled shapes only (no strokes - the sim's HTML
// engine draws fills reliably) plus HTML labels on top. Coordinates are in a
// 400 x 240 box; a left-hand circuit lies above the runway (landing to the
// right), a right-hand circuit is the same picture mirrored.
//
// diagram = {
//   side:  "left" | "right"
//   joins: list of "dw45" (join downwind at 45 deg), "overhead" (overhead join,
//          descend dead side, join crosswind), "rp" (from a reporting point to
//          downwind), "straight" (straight-in), "base" (base join)
//   rp:    label of the reporting point ("N")      hold: true = orbit at the point
//   legs:  false = no leg names
// }

var W = 400, H = 240, S = 0.075;     // em per unit
var C = { track: "#5b9bd8", dir: "#b0d4f4", join: "#3cb878", dead: "#d8a050", rwy: "#9aa0a8", mark: "#14181c", rp: "#d8a050" };

function f(n) { return Math.round(n * 10) / 10; }

// thick polyline (filled quads + round joints) with an arrow head at the end
function polyArrow(pts, color, w, head) {
	var out = "";
	var hw = w / 2;
	for (var i = 0; i < pts.length - 1; i++) {
		var a = pts[i], b = pts[i + 1];
		var dx = b[0] - a[0], dy = b[1] - a[1];
		var len = Math.sqrt(dx * dx + dy * dy) || 1;
		var nx = -dy / len * hw, ny = dx / len * hw;
		// shorten the last segment so the head sits at the end
		var bx = b[0], by = b[1];
		if (head && i === pts.length - 2) { bx -= dx / len * 7; by -= dy / len * 7; }
		out += '<polygon fill="' + color + '" points="' + [f(a[0] + nx) + "," + f(a[1] + ny), f(bx + nx) + "," + f(by + ny), f(bx - nx) + "," + f(by - ny), f(a[0] - nx) + "," + f(a[1] - ny)].join(" ") + '"/>';
		if (i > 0) out += '<circle fill="' + color + '" cx="' + f(a[0]) + '" cy="' + f(a[1]) + '" r="' + f(hw) + '"/>';
	}
	if (head) {
		var p = pts[pts.length - 2], q = pts[pts.length - 1];
		out += arrowHead(p, q, color, 9);
	}
	return out;
}

function arrowHead(p, q, color, size) {
	var dx = q[0] - p[0], dy = q[1] - p[1];
	var len = Math.sqrt(dx * dx + dy * dy) || 1;
	var ux = dx / len, uy = dy / len;
	var bx = q[0] - ux * size * 1.3, by = q[1] - uy * size * 1.3;
	return '<polygon fill="' + color + '" points="' + [f(q[0]) + "," + f(q[1]), f(bx - uy * size * 0.7) + "," + f(by + ux * size * 0.7), f(bx + uy * size * 0.7) + "," + f(by - ux * size * 0.7)].join(" ") + '"/>';
}

function roundRect(x1, y1, x2, y2, r) {
	return "M" + (x1 + r) + "," + y1 + " H" + (x2 - r) + " A" + r + "," + r + " 0 0 1 " + x2 + "," + (y1 + r) +
		" V" + (y2 - r) + " A" + r + "," + r + " 0 0 1 " + (x2 - r) + "," + y2 + " H" + (x1 + r) +
		" A" + r + "," + r + " 0 0 1 " + x1 + "," + (y2 - r) + " V" + (y1 + r) + " A" + r + "," + r + " 0 0 1 " + (x1 + r) + "," + y1 + " Z";
}

// ring = track of the circuit
function ring(x1, y1, x2, y2, r, w, color) {
	return '<path fill="' + color + '" fill-rule="evenodd" d="' + roundRect(x1 - w / 2, y1 - w / 2, x2 + w / 2, y2 + w / 2, r + w / 2) + " " +
		roundRect(x1 + w / 2, y1 + w / 2, x2 - w / 2, y2 - w / 2, r - w / 2) + '"/>';
}

export function renderDiagram(d, runway) {
	d = d || {};
	var right = d.side === "right";
	// mirror for a right-hand circuit
	var Y = function (y) { return right ? 256 - y : y; };
	var P = function (pts) { return pts.map(function (p) { return [p[0], Y(p[1])]; }); };
	var svg = "";
	var labels = [];
	var label = function (x, y, text, cls) { labels.push({ x: x, y: Y(y), t: text, c: cls || "" }); };

	var x1 = 90, x2 = 310, yDw = 60, yRw = 150;
	var top = Math.min(Y(yDw), Y(yRw)), bottom = Math.max(Y(yDw), Y(yRw));
	svg += ring(x1, top, x2, bottom, 22, 4, C.track);
	// direction arrows on the legs (anticlockwise drawing = left-hand; mirrored = right-hand)
	svg += arrowHead(P([[220, yDw]])[0], P([[200, yDw]])[0], C.dir, 7);
	svg += arrowHead(P([[x2, 115]])[0], P([[x2, 95]])[0], C.dir, 7);
	svg += arrowHead(P([[x1, 95]])[0], P([[x1, 115]])[0], C.dir, 7);
	svg += arrowHead(P([[105, yRw]])[0], P([[125, yRw]])[0], C.dir, 7);
	svg += arrowHead(P([[272, yRw]])[0], P([[292, yRw]])[0], C.dir, 7);
	// runway with centre line, landing to the right
	var ry = Y(yRw);
	svg += '<rect fill="' + C.rwy + '" x="140" y="' + (ry - 6) + '" width="120" height="12" rx="1"/>';
	for (var m = 150; m < 250; m += 16) svg += '<rect fill="' + C.mark + '" x="' + m + '" y="' + (ry - 1) + '" width="8" height="2"/>';

	if (d.legs !== false) {
		label(200, 44, "DOWNWIND");
		label(x2 + 46, 105, "CROSSWIND", "small");
		label(x1 - 40, 105, "BASE", "small");
		label(112, 166, "FINAL", "small");
		label(288, 166, "UPWIND", "small");
		label(200, 132, "RWY " + (runway || ""), "small");
	}

	var joins = d.joins || [];
	if (joins.indexOf("dw45") >= 0) {
		svg += polyArrow(P([[330, 6], [262, 56]]), C.join, 4, true);
		label(352, 12, "JOIN 45", "join");
	}
	if (joins.indexOf("rp") >= 0) {
		var rx = 34, ryp = 18;
		var tp = P([[rx, ryp - 9], [rx - 9, ryp + 7], [rx + 9, ryp + 7]]);
		svg += '<polygon fill="' + C.rp + '" points="' + tp.map(function (p) { return f(p[0]) + "," + f(p[1]); }).join(" ") + '"/>';
		if (d.hold) svg += ring(rx - 20, Math.min(Y(ryp - 14), Y(ryp + 18)), rx + 20, Math.max(Y(ryp - 14), Y(ryp + 18)), 14, 3, C.dead);
		svg += polyArrow(P([[rx + 14, ryp + 10], [150, 56]]), C.join, 4, true);
		label(rx, ryp + 30, d.rp ? "RP " + d.rp : "RP", "rp");
		if (d.hold) label(rx + 52, ryp - 6, "HOLD", "dead");
	}
	if (joins.indexOf("straight") >= 0) {
		svg += polyArrow(P([[4, yRw], [80, yRw]]), C.join, 4, true);
		label(30, yRw - 14, "STRAIGHT-IN", "join");
	}
	if (joins.indexOf("base") >= 0) {
		svg += polyArrow(P([[16, 92], [84, 104]]), C.join, 4, true);
		label(24, 80, "BASE JOIN", "join");
	}
	if (joins.indexOf("overhead") >= 0) {
		// arrive overhead (higher), descend on the dead side, cross the upwind end, crosswind
		svg += polyArrow(P([[200, 4], [200, 140]]), C.join, 4, false);
		svg += polyArrow(P([[200, 150], [176, 186], [204, 220], [262, 210], [300, 180], [312, 156], [312, 132]]), C.dead, 4, true);
		svg += '<circle fill="' + C.join + '" cx="200" cy="' + Y(150) + '" r="6"/>';
		label(232, 14, "OVERHEAD", "join");
		label(200, 232, "DEAD SIDE - DESCEND", "dead");
	} else if (d.legs !== false) {
		label(200, 214, "DEAD SIDE", "muted");
	}

	var html = '<div class="vf-diag" style="width:' + f(W * S) + "em;height:" + f((H + 20) * S) + 'em">' +
		'<svg viewBox="0 0 ' + W + " " + (H + 20) + '" width="' + f(W * S) + 'em" height="' + f((H + 20) * S) + 'em">' + svg + "</svg>";
	labels.forEach(function (l) {
		// outer box positioned in the diagram font size, inner text smaller
		html += '<span class="vf-dlw" style="left:' + f(l.x * S - 4) + "em;top:" + f(l.y * S - 0.45) + 'em"><span class="vf-dl ' + l.c + '">' + l.t + "</span></span>";
	});
	return html + "</div>";
}
