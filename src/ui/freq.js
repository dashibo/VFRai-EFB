// VFRaTc - FREQ page: the frequencies SayIntentions knows around you, tap one to tune it.
//   AIRPORT   the SayIntentions airport (getAirport: ATIS, TWR, GND, RDR ...)
//   AREA      the stations of the airspace around you (getAirSpaceFrequencies: FIS, radar, center)
//   SAYINTENTIONS  the service frequencies of the SayIntentions app (SkyOps, air-to-air, radio check ...)
// A tap sets COM1 active (K:COM_RADIO_SET_HZ), STBY sets COM1 standby (K:COM_STBY_RADIO_SET_HZ):
// in the EFB through SimVar, on a device through VFRaTc Link. The one on COM1 is marked.
// Sim rules (Coherent GT): no flex gap, grid or flex-wrap.

// the service frequencies as the SayIntentions app lists them (they are not in its API)
var SI_SERVICES = [
	["SKYOPS", "122.110", "SkyOps dispatch (rescue, cargo, tours)"],
	["P2P", "123.450", "Air-to-air (pilot to pilot)"],
	["RCHK", "118.010", "Radio check"],
	["AIR", "118.940", "Air-to-air (SayIntentions)"],
	["CTAF", "123.500", "Common traffic (uncontrolled fields)"],
	["RMP", "119.990", "Ramp"],
	["FBO", "124.440", "FBO / handling"],
];

function esc(s) { return String(s === null || s === undefined ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function mhz(v) { var n = Number(v); if (!isFinite(n) || n <= 0) return null; if (n > 1000) n = n / 1000; return n; }
function f3(n) { return n.toFixed(3); }

export function installFreq(Ui) {
	var P = Ui.prototype;

	P.freqHtml = function () {
		var self = this, src = this.sources, fd = src.si.ok ? src.si.fd || {} : {};
		var com1 = Number(src.sim && src.sim.com1) || 0;
		var icao = String(fd.current_airport || (src.airports().orig || {}).icao || "").toUpperCase();
		// the airport's list (getAirport), asked once when this page is open
		var info = icao ? src.apInfo[icao] : null;
		if (icao && (!info || (!info.comms && !info.err)) && src.sapiReady() && !this.freqAsked) {
			this.freqAsked = icao;
			src.loadAirport(icao, function () { self.freqAsked = ""; if (self.page === "freq") self.render(); });
		}
		var rec = this.recommendFreq(info), recN = rec ? mhz(rec.f) : null;
		// two marks, by colour and icon:
		//   ACTIVE    green, radio dot + "COM1": the frequency tuned on COM1 now
		//   SUGGESTED red arrows (as the SayIntentions app): the frequency that fits now
		var row = function (tag, f, name, sub) {
			var n = mhz(f);
			if (!n) return "";
			var on = com1 && Math.abs(n - com1) < 0.003, best = recN && Math.abs(n - recN) < 0.003;
			return '<div class="vf-frq' + (best ? " best" : "") + (on ? " on" : "") + '">' +
				'<button type="button" class="vf-frqbtn" data-a="tune" data-x="' + f3(n) + ':1">' +
				'<span class="vf-frqtag">' + (best ? '<span class="vf-arr">&#9654;</span> ' : on ? "&#9679; " : "") + esc(tag) + '</span><span class="vf-frqmhz">' + f3(n) + (best ? ' <span class="vf-arr">&#9664;</span>' : "") + "</span>" +
				'<span class="vf-frqname">' + esc(name || "") + (sub ? ' <span class="vf-frqsub">' + esc(sub) + "</span>" : "") + "</span>" +
				(on ? '<span class="vf-frqcom">&#9679; COM1</span>' : "") + "" + "</button>" +
				'<button type="button" class="vf-mini" data-a="tune" data-x="' + f3(n) + ':0">STBY</button></div>';
		};
		var card = function (label, rows, empty) {
			return '<div class="vf-card"><div class="vf-label">' + label + "</div>" + (rows.join("") || '<div class="vf-hint first">' + esc(empty) + "</div>") + "</div>";
		};
		// what is the active frequency called? the lists below, else what SayIntentions says for COM1
		var nameOf = function (n) {
			var hit = null;
			((info && info.comms) || []).forEach(function (c) { if (!hit && mhz(c.freq) && Math.abs(mhz(c.freq) - n) < 0.003) hit = [String(c.type || "").toUpperCase(), c.callsign ? titleCase(c.callsign) : icao]; });
			(src.sapi.freqs || []).forEach(function (x) { if (!hit && mhz(x.frequency || x.frequency_khz) && Math.abs(mhz(x.frequency || x.frequency_khz) - n) < 0.003) hit = [String(x.type || "").slice(0, 4), x.callsign]; });
			SI_SERVICES.forEach(function (s) { if (!hit && Math.abs(Number(s[1]) - n) < 0.003) hit = [s[0], s[2]]; });
			var a1 = fd.atc && fd.atc.com1;
			if (!hit && a1 && Math.abs(Number(a1.frequency) - n) < 0.003) hit = [String(a1.position || "").slice(0, 4), a1.station || ""];
			return hit || ["", "not in the SayIntentions lists"];
		};
		var h = '<div class="vf-card vf-frqnow"><div class="vf-label">NOW</div>';
		var same = com1 && recN && Math.abs(recN - com1) < 0.003;
		// ACTIVE
		if (com1) {
			var an = nameOf(com1);
			h += '<div class="vf-frq on' + (same ? " best" : "") + '"><div class="vf-frqbtn" style="cursor:default"><span class="vf-frqkind act">&#9679; ACTIVE COM1</span>' +
				'<span class="vf-frqtag">' + esc(an[0]) + '</span><span class="vf-frqmhz">' + f3(com1) + '</span><span class="vf-frqname">' + esc(an[1] || "") +
				(same ? ' <span class="vf-frqok">&#10004; as suggested</span>' : "") + "</span></div></div>";
		} else h += '<div class="vf-hint first">COM1: not known (no sim data yet).</div>';
		// SUGGESTED
		if (rec && recN && !same) {
			h += '<div class="vf-frq best"><button type="button" class="vf-frqbtn" data-a="tune" data-x="' + f3(recN) + ':1"><span class="vf-frqkind sug"><span class="vf-arr">&#9654;</span> SUGGESTED</span>' +
				'<span class="vf-frqtag">' + esc(rec.tag) + '</span><span class="vf-frqmhz">' + f3(recN) + ' <span class="vf-arr">&#9664;</span></span>' +
				'<span class="vf-frqname">' + esc(rec.name || "") + ' <span class="vf-frqsub">' + esc(rec.why) + "</span></span></button>" +
				'<button type="button" class="vf-btn green" data-a="tune" data-x="' + f3(recN) + ':1">TUNE</button></div>';
		} else if (!rec) h += '<div class="vf-hint">No suggestion yet (it needs the SayIntentions airport or the stations around you).</div>';
		h += "</div>";
		h += '<div class="vf-hint first" style="margin:0 0 0.6em"><span class="vf-frqcom">&#9679; COM1</span> active &nbsp; <span class="vf-arr">&#9654; &#9664;</span> suggested now (as SayIntentions) &nbsp; - tap a frequency: COM1, STBY: COM1 standby</div>';
		// airport
		var ap = [];
		if (info && info.comms) info.comms.forEach(function (c) {
			var t = String(c.type || "").toUpperCase();
			ap.push(row(t, c.freq, c.callsign ? titleCase(c.callsign) + (t === "TWR" ? " Tower" : t === "GND" ? " Ground" : t === "RDR" ? " Radar" : t === "DEL" ? " Delivery" : t === "APP" ? " Approach" : "") : t === "ATIS" ? icao + " ATIS" : ""));
		});
		h += card("AIRPORT " + (icao || "-") + " - SayIntentions", ap,
			!icao ? "No SayIntentions airport yet." : !src.sapiReady() ? "Needs the SayIntentions API (SETTINGS)." : info && info.err ? "SayIntentions: " + info.err : "Loading ...");
		// area (getAirSpaceFrequencies)
		var area = (src.sapi.freqs || []).slice().sort(function (a, b) { return (Number(a.distance_nm) || 999) - (Number(b.distance_nm) || 999); })
			.map(function (f) { return row(String(f.type || "").replace("INFORMATION", "INFO").replace("CENTER", "CTR").replace("TOWER", "TWR").slice(0, 6), f.frequency || f.frequency_khz, f.callsign, f.airspace || (f.distance_nm ? Math.round(f.distance_nm) + " NM" : "")); });
		h += card("AREA - stations around you (SayIntentions)", area, src.sapiReady() ? "None yet - they come with your position (once a minute)." : "Needs the SayIntentions API (SETTINGS).");
		// SayIntentions services
		h += card("SAYINTENTIONS SERVICES", SI_SERVICES.map(function (s) { return row(s[0], s[1], s[2]); }), "");
		h += '<div class="vf-hint">The service frequencies are those the SayIntentions app shows - they are not in its API.</div>';
		return h;
	};

	// The frequency that fits now - SayIntentions marks one in its app, its data has no field for it,
	// so the same order as the app: what ATC told you, else on the ground GND - TWR - AFIS / radio -
	// CTAF, in the air the tower of the control zone you are in, else FIS, radar, center.
	// -> { f, tag, name, why } or null
	P.recommendFreq = function (info) {
		var src = this.sources, fd = src.si.ok ? src.si.fd || {} : {}, atc = fd.atc || {};
		var c = src.contact;
		if (c && c.freq && Date.now() / 1000 - c.at < 600) return { f: c.freq, tag: "ATC", name: c.station || "", why: "ATC: contact" };
		var comms = (info && info.comms) || [], icao = String(fd.current_airport || "").toUpperCase();
		var byType = function (list) {
			for (var i = 0; i < list.length; i++) {
				var hit = comms.filter(function (x) { return String(x.type || "").toUpperCase() === list[i] && mhz(x.freq); })[0];
				if (hit) return hit;
			}
			return null;
		};
		var ground = src.onGround ? src.onGround() : null;
		if (ground) {
			var g = byType(["GND", "TWR", "AFIS", "INFO", "RDO", "UNICOM", "CTAF"]);
			if (g) {
				var t = String(g.type).toUpperCase();
				return { f: g.freq, tag: t, name: g.callsign ? titleCase(g.callsign) + (t === "TWR" ? " Tower" : t === "GND" ? " Ground" : "") : icao, why: "on the ground at " + icao };
			}
			if (icao) return { f: "123.500", tag: "CTAF", name: "SayIntentions CTAF", why: "uncontrolled field " + icao };
			return null;
		}
		var area = (src.sapi.freqs || []).slice().sort(function (a, b) { return (Number(a.distance_nm) || 999) - (Number(b.distance_nm) || 999); });
		var aspc = String((atc.airspace && atc.airspace.name) || "").toUpperCase();
		var pick = function (types, test) {
			for (var i = 0; i < types.length; i++) {
				var hit = area.filter(function (f) { return String(f.type || "").toUpperCase() === types[i] && (!test || test(f)); })[0];
				if (hit) return hit;
			}
			return null;
		};
		// inside a control zone (CTR / ATZ): its tower
		if (/\b(CTR|ATZ|CTA)\b/.test(aspc)) {
			var tw = pick(["TOWER"], function (f) { return String(f.airspace || "").toUpperCase().indexOf(aspc) >= 0 || Number(f.distance_nm) < 8; });
			if (tw) return { f: tw.frequency || tw.frequency_khz, tag: "TWR", name: tw.callsign, why: "in " + titleCase(aspc) };
		}
		var en = pick(["INFORMATION", "FIS", "APPROACH", "DEPARTURE", "RADAR", "CENTER"]);
		if (en) {
			var ty = String(en.type || "").toUpperCase();
			return { f: en.frequency || en.frequency_khz, tag: ty === "INFORMATION" ? "INFO" : ty === "CENTER" ? "CTR" : ty.slice(0, 4), name: en.callsign, why: ty === "INFORMATION" || ty === "FIS" ? "en route VFR" : "en route" };
		}
		return null;
	};

	// "122.110:1" -> COM1 active, ":0" -> COM1 standby
	P.tuneFreq = function (x) {
		var p = String(x).split(":"), n = Number(p[0]), active = p[1] !== "0";
		if (!isFinite(n) || n < 118 || n > 137) return;
		var hz = Math.round(n * 1000) * 1000;
		var ok = this.sources.simEvent(active ? "COM_RADIO_SET_HZ" : "COM_STBY_RADIO_SET_HZ", hz);
		this.flash(ok ? (active ? "COM1 " : "COM1 standby ") + f3(n) : "Not set - no connection to the sim", !ok);
		if (ok && active && this.sources.sim) this.sources.sim.com1 = n;
	};
}

function titleCase(s) { return String(s || "").toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }
