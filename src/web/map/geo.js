// VFRaTc MAP (device page only) - copied from BATCtoEFB src/ui/geo.js (CSS prefix bx- -> vm-; otherwise unchanged).
//
// Geometry and SimBrief data for the MAP page - pure functions (no DOM, no sim),
// tested by tools/test-core.js.

var R_NM = 3440.065;            // earth radius in nautical miles
var D2R = Math.PI / 180;

export function distNm(lat1, lon1, lat2, lon2) {
	var dLat = (lat2 - lat1) * D2R, dLon = (lon2 - lon1) * D2R;
	var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
		Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
	return 2 * R_NM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// initial true course from 1 to 2, 0..360
export function bearing(lat1, lon1, lat2, lon2) {
	var y = Math.sin((lon2 - lon1) * D2R) * Math.cos(lat2 * D2R);
	var x = Math.cos(lat1 * D2R) * Math.sin(lat2 * D2R) - Math.sin(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.cos((lon2 - lon1) * D2R);
	return (Math.atan2(y, x) / D2R + 360) % 360;
}

// wind from "dir" with "kt" on a track: head > 0 headwind, < 0 tailwind;
// cross > 0 from the right, < 0 from the left
export function windComponents(dir, kt, track) {
	var a = (dir - track) * D2R;
	return { head: Math.round(kt * Math.cos(a)), cross: Math.round(kt * Math.sin(a)) };
}

// flat projection around (lat0, lon0) in nautical miles: x east, y north
// (the longitude difference goes the short way round, so it also works across 180 degrees)
export function projectNm(lat, lon, lat0, lon0) {
	var dLon = ((lon - lon0 + 540) % 360 + 360) % 360 - 180;
	return { x: dLon * 60 * Math.cos(lat0 * D2R), y: (lat - lat0) * 60 };
}

// Where the aircraft is on the route: the leg it is closest to.
// fixes: [{lat, lon}] from departure to destination.
// -> { leg: index of the leg's start fix, next: index of the next fix,
//      nextDist, dtg (to the destination along the route), off (nm off the route) }
export function routeProgress(fixes, lat, lon) {
	if (!fixes || fixes.length < 2) return null;
	var best = -1, bestD = Infinity, bestT = 0;
	for (var i = 0; i < fixes.length - 1; i++) {
		var a = projectNm(fixes[i].lat, fixes[i].lon, lat, lon), b = projectNm(fixes[i + 1].lat, fixes[i + 1].lon, lat, lon);
		var dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
		var t = len2 > 0 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / len2)) : 0;
		var px = a.x + dx * t, py = a.y + dy * t;
		var d = Math.sqrt(px * px + py * py);
		// on a tie at a fix the leg that follows wins - only the one right behind it, not a
		// later leg that comes back to the same place (a round trip: at the departure the
		// first leg is the active one, not the last)
		if (d < bestD - 0.01 || (Math.abs(d - bestD) <= 0.01 && i === best + 1)) { best = i; bestD = d; bestT = t; }
	}
	var next = best + 1;
	// at the very end of a leg the next leg is the active one
	if (bestT >= 0.999 && next < fixes.length - 1) next++;
	var nextDist = distNm(lat, lon, fixes[next].lat, fixes[next].lon);
	var dtg = nextDist;
	for (var k = next; k < fixes.length - 1; k++) dtg += distNm(fixes[k].lat, fixes[k].lon, fixes[k + 1].lat, fixes[k + 1].lon);
	return { leg: next - 1, next: next, nextDist: nextDist, dtg: dtg, off: bestD };
}

// seconds -> "1:05" (h:mm); minutes below one hour as "0:42"
export function hhmm(sec) {
	if (sec == null || !isFinite(sec) || sec < 0) return "--";
	var m = Math.round(sec / 60);
	var h = Math.floor(m / 60);
	m = m % 60;
	return h + ":" + (m < 10 ? "0" : "") + m;
}

// seconds since midnight UTC -> "14:52Z"
export function zulu(sec) {
	if (sec == null || !isFinite(sec)) return "--";
	var s = ((Math.round(sec) % 86400) + 86400) % 86400;
	var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
	return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m + "Z";
}

// ---- SimBrief --------------------------------------------------------------------------

export var SIMBRIEF = "https://www.simbrief.com/api/xml.fetcher.php";

// numeric ID -> userid=, anything else -> username=
export function simbriefUrl(id) {
	var s = String(id || "").trim();
	return SIMBRIEF + "?" + (/^\d+$/.test(s) ? "userid=" : "username=") + encodeURIComponent(s) + "&json=1&_=" + Date.now();
}

function num(v) {
	var n = parseFloat(v);
	return isFinite(n) ? n : null;
}

function sbAirport(a) {
	if (!a || !a.icao_code) return null;
	var lat = num(a.pos_lat), lon = num(a.pos_long);
	if (lat === null || lon === null) return null;
	return { ident: String(a.icao_code).toUpperCase(), name: String(a.name || ""), lat: lat, lon: lon, type: "apt", alt: num(a.elevation) || 0 };
}

// SimBrief OFP (json=1) -> { origin, dest, alternate, fixes: [origin, ..., dest], route, callsign,
//   units: "kg" | "lb", fuelLanding, cruise, schedOff (UTC seconds of the day) } or { error }
// Every fix has alt (planned feet) and t (planned seconds after take-off).
export function parseOfp(d) {
	if (!d || typeof d !== "object") return { error: "No answer from SimBrief." };
	if (d.fetch && d.fetch.status && d.fetch.status !== "Success") return { error: String(d.fetch.status) };
	var o = sbAirport(d.origin), t = sbAirport(d.destination);
	if (!o || !t) return { error: "The SimBrief plan has no departure or destination." };
	var list = d.navlog && d.navlog.fix ? d.navlog.fix : [];
	if (!Array.isArray(list)) list = [list];
	o.t = 0;
	var fixes = [o];
	list.forEach(function (f) {
		if (f && f.type === "apt") { var tt = num(f.time_total); if (tt !== null) t.t = tt; return; }
		if (!f) return;
		var lat = num(f.pos_lat), lon = num(f.pos_long);
		if (lat === null || lon === null) return;
		var prev = fixes[fixes.length - 1];
		if (Math.abs(prev.lat - lat) < 1e-6 && Math.abs(prev.lon - lon) < 1e-6) return;
		fixes.push({ ident: String(f.ident || ""), name: String(f.name || ""), lat: lat, lon: lon, type: String(f.type || "wpt"),
			alt: num(f.altitude_feet), t: num(f.time_total) });
	});
	if (t.t === undefined) t.t = fixes.length > 1 && fixes[fixes.length - 1].t !== null ? fixes[fixes.length - 1].t : null;
	fixes.push(t);
	var units = d.params && /lb/i.test(String(d.params.units || "")) ? "lb" : "kg";
	var g = d.general || {}, at = d.atc || {}, tm = d.times || {};
	var off = num(tm.sched_off);
	return {
		origin: o, dest: t, fixes: fixes, alternate: sbAirport(d.alternate),
		schedOff: off !== null ? off % 86400 : null,
		route: String(g.route || ""),
		callsign: String(at.callsign || ((g.icao_airline || "") + (g.flight_number || ""))),
		units: units,
		fuelLanding: d.fuel ? num(d.fuel.plan_landing) : null,
		cruise: num(g.initial_altitude),
	};
}
