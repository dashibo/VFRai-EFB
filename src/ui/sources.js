// VFRaTc - where the values come from (transmits only via sendToAtc when the user presses SEND).
//
//   SayIntentions local  http://127.0.0.1:43117/flightJSON (no key, IPv4 only):
//              callsign, aircraft type, current station, airspace class, circuit
//              side, runway, departure / arrival weather (ATIS letter, QNH,
//              preferred runways), origin / destination with positions,
//              transponder, altitude restriction, on ground
//   SayIntentions SAPI   (only the personal api_key from flightJSON - reading needs no developer key):
//              getCommsHistory  last ATC messages - runway, holding point,
//                               taxiways, squawk, QNH, altitude, reporting point,
//                               next station are read from what ATC said
//              getTransponder   assigned squawk
//              getParking       assigned parking position
//              getAirport       spoken airport names (tower / ground callsign)
//              getAirSpaceFrequencies  FIS station / airspace around you
//   Sim        SimVars: callsign, type, altitude, heading, UTC, squawk, QNH,
//              position, fuel endurance (fallback when SayIntentions is not running)
//   SimBrief   latest OFP: departure / destination names (fallback)
//
// Everything is optional; missing values simply stay open in the phrases.

import { radioName, compass8, distanceNm, bearingDeg, parseAtc, stationName, typeName, titleCase, siCallsign } from "./vars.js";

/* global SimVar */

// SayIntentions listens on IPv4 only - "localhost" can resolve to IPv6 (::1) in the sim and fail
var SI_LOCAL = ["http://127.0.0.1:43117/flightJSON", "http://localhost:43117/flightJSON"];
var SAPI = "https://apipri.sayintentions.ai/sapi/";
var SIMBRIEF = "https://www.simbrief.com/api/xml.fetcher.php";
var ATC_MAX_AGE_S = 45 * 60;          // values from ATC messages older than this are ignored


function getJson(url, headers, timeoutMs, done) {
	var xhr = new XMLHttpRequest();
	var finished = false;
	var finish = function (err, data, status) { if (!finished) { finished = true; done(err, data, status); } };
	try {
		xhr.open("GET", url, true);
		Object.keys(headers || {}).forEach(function (h) { xhr.setRequestHeader(h, headers[h]); });
		xhr.timeout = timeoutMs || 10000;
		xhr.ontimeout = function () { finish("timeout", null, 0); };
		xhr.onerror = function () { finish("not reachable", null, 0); };
		xhr.onreadystatechange = function () {
			if (xhr.readyState !== 4) return;
			var data = null;
			try { data = JSON.parse(xhr.responseText); } catch (e) { data = null; }
			if (xhr.status < 200 || xhr.status >= 300) {
				finish(String((data && (data.error || data.message)) || ("HTTP " + xhr.status)), data, xhr.status);
				return;
			}
			finish(null, data, xhr.status);
		};
		xhr.send();
	} catch (e) {
		finish("request failed", null, 0);
	}
}

function simvar(name, unit) {
	try { return SimVar.GetSimVarValue(name, unit); } catch (e) { return null; }
}

function pad(n, len) { var s = String(n); while (s.length < len) s = "0" + s; return s; }
function num(v) { var n = parseFloat(v); return isFinite(n) ? n : NaN; }
// transponder code from the sim: MSFS 2024 gives the digits as a plain number (6377);
// a BCO16 value (0x6377 = 25463) is still understood
export function squawkCode(v) {
	v = Number(v);
	if (!isFinite(v) || v <= 0) return "";
	var s = v > 7777 ? Math.round(v).toString(16) : String(Math.round(v));
	s = ("0000" + s).slice(-4);
	return /^[0-7]{4}$/.test(s) ? s : "";
}
function str(v) { return v === null || v === undefined ? "" : String(v).trim(); }
// frequency as a lookup key: 121.7 / "121.700" / 121.69999 -> "121.700"
function fkey(v) { var n = parseFloat(v); return isFinite(n) && n > 100 && n < 140 ? (Math.round(n * 200) / 200).toFixed(3) : ""; }
// "NIKOS KAZANTZAKIS TOWER" -> "Nikos Kazantzakis Tower", "Athinai Info" -> "Athinai Information"
function callName(s) { s = str(s); if (s === s.toUpperCase()) s = titleCase(s); return s.replace(/\bInfo$/i, "Information"); }
var POS_WORD = { GROUND: "Ground", TOWER: "Tower", DELIVERY: "Delivery", CLEARANCE: "Delivery", APRON: "Apron", RAMP: "Apron",
	APPROACH: "Approach", DEPARTURE: "Departure", DIRECTOR: "Director", ATIS: "ATIS", AFIS: "Information", INFO: "Information", INFORMATION: "Information", RADIO: "Radio" };

var PHON_LETTER = {
	ALPHA: "A", ALFA: "A", BRAVO: "B", CHARLIE: "C", DELTA: "D", ECHO: "E", FOXTROT: "F", GOLF: "G", HOTEL: "H",
	INDIA: "I", JULIETT: "J", JULIET: "J", KILO: "K", LIMA: "L", MIKE: "M", NOVEMBER: "N", OSCAR: "O", PAPA: "P",
	QUEBEC: "Q", ROMEO: "R", SIERRA: "S", TANGO: "T", UNIFORM: "U", VICTOR: "V", WHISKEY: "W", XRAY: "X",
	"X-RAY": "X", YANKEE: "Y", ZULU: "Z",
};

// SayIntentions weather object (departure_wx / arrival_wx / getAirport weather)
export function parseWx(w) {
	var out = {};
	if (!w) return out;
	var metar = str(w.metar);
	var q = metar.match(/\bQ(\d{4})\b/);
	if (q) out.qnh = String(Number(q[1]));
	else if (num(w.altimeter) > 25) out.qnh = String(Math.round(num(w.altimeter) * 33.8639));
	var cur = str(w.current).toUpperCase();
	if (/^[A-Z]$/.test(cur)) out.atis = cur;
	else {
		var m = str(w.atis).match(/\bINFO(?:RMATION)?\s+([A-Z\-]+)/i);
		if (m) { var l = PHON_LETTER[m[1].toUpperCase()]; out.atis = l || (m[1].length === 1 ? m[1].toUpperCase() : ""); }
	}
	out.rwyDep = str(w.preferred_runway_ga_departing || w.runway || "").split(",")[0];
	out.rwyArr = str(w.preferred_runway_ga_arriving || w.runway || "").split(",")[0];
	return out;
}

export function Sources(settings, options) {
	this.settings = settings;            // shared with the window: simbriefId, apiKey, useSapi
	this.fake = !!(options && options.fake);
	this.link = (options && options.link) || null;   // device page: sim + SayIntentions come from VFRaTc Link
	this.auto = {};                      // key -> value
	this.from = {};                      // key -> "SIM" | "SIMBRIEF" | "SAYINT" | "ATC"
	this.sim = {};
	this.sb = null;                      // SimBrief { orig:{icao,name,lat,lon}, dest:{...} }
	this.si = { ok: false, err: "", at: 0, fd: null };
	this.sapi = { ok: false, err: "", at: 0, lastId: 0, comms: [], xpdr: null, parking: "", fis: "", airspace: "", freqs: [] };
	this.names = {};                     // ICAO -> spoken airport name ("Nikos Kazantzakis")
	this.nameTried = {};                 // ICAO -> true (getAirport asked)
	this.apInfo = {};                    // ICAO -> { towered: true|false, types, wx, at } (getAirport / current station)
	this.clearance = null;               // last clearance-like ATC message { text, station, at }
	this.lastSimTime = -1;               // E:SIMULATION TIME of the last tick
	this.restarts = 0;                   // counts flight restarts (time jumped back)
	this.contact = null;                 // last "contact X on freq" { station, freq, at }
	this.ta = 0;                         // transition altitude (ft) from SayIntentions
	this.lastAtc = null;
	this.atcVals = {};                   // values read from ATC messages
	this.timer = null;
	this.tick = 0;
	this.onChange = null;
	this.sigLast = "";
}

Sources.prototype.apiKey = function () { return (this.settings.apiKey || "").trim() || (this.si.fd && this.si.fd.api_key) || ""; };
Sources.prototype.sapiReady = function () { return !!(this.settings.useSapi && this.apiKey()); };

Sources.prototype.start = function () {
	if (this.timer) return;
	var self = this;
	this.timer = setInterval(function () { self.step(); }, 1000);
	this.step();
};

Sources.prototype.stop = function () {
	if (this.timer) clearInterval(this.timer);
	this.timer = null;
};

Sources.prototype.step = function () {
	this.tick++;
	if (this.link) this.linkSim();
	else if (this.fake) this.fakeSim(); else this.readSim();
	if (this.tick % 3 === 1) this.pollSiLocal();
	if (this.tick % 5 === 2) this.pollComms();
	if (this.tick % 15 === 4) this.pollTransponder();
	if (this.tick % 60 === 6) this.pollParking();
	if (this.tick % 60 === 8) this.pollAirspace();
	if (this.tick % 10 === 9) this.pollAirports();
	this.combine();
};

// ---- Sim ----------------------------------------------------------------------

function cleanAtcText(s) {
	s = str(s);
	if (!s || /^TT:|\.\d+\.text$|ATCCOM/i.test(s)) {
		var m = s.match(/AC_MODEL[_ ]([A-Z0-9]+)/i);
		return m ? m[1].toUpperCase() : "";
	}
	return s;
}

Sources.prototype.readSim = function () {
	if (typeof SimVar === "undefined") return;
	var s = {};
	s.atcId = str(simvar("ATC ID", "string")).toUpperCase();
	var t = cleanAtcText(simvar("ATC TYPE", "string"));
	var md = cleanAtcText(simvar("ATC MODEL", "string"));
	s.type = t && md && t.toUpperCase().indexOf(md) < 0 ? t + " " + md : (t || md);
	s.alt = num(simvar("INDICATED ALTITUDE", "feet"));
	s.hdg = num(simvar("PLANE HEADING DEGREES MAGNETIC", "degrees"));
	s.zulu = num(simvar("E:ZULU TIME", "seconds"));
	s.squawk = num(simvar("TRANSPONDER CODE:1", "number"));
	s.slp = num(simvar("SEA LEVEL PRESSURE", "millibars"));
	s.ground = !!simvar("SIM ON GROUND", "bool");
	s.gs = num(simvar("GROUND VELOCITY", "knots"));
	s.lat = num(simvar("PLANE LATITUDE", "degree latitude"));
	s.lon = num(simvar("PLANE LONGITUDE", "degree longitude"));
	s.com1 = num(simvar("COM ACTIVE FREQUENCY:1", "MHz"));
	s.simTime = num(simvar("E:SIMULATION TIME", "seconds"));     // drops when a new flight starts
	s.kohlsman = num(simvar("KOHLSMAN SETTING MB:1", "millibars"));
	s.fuelGal = num(simvar("FUEL TOTAL QUANTITY", "gallons"));
	s.flowGph = num(simvar("ENG FUEL FLOW GPH:1", "gallons per hour")) + (num(simvar("ENG FUEL FLOW GPH:2", "gallons per hour")) || 0);
	s.ok = true;
	this.sim = s;
};

// set something in the aircraft (only these events): EFB with SimVar, device page through the Link
var SIM_EVENTS = { XPNDR_SET: 1, KOHLSMAN_SET: 1, COM_RADIO_SET_HZ: 1, COM_STBY_RADIO_SET_HZ: 1 };
Sources.prototype.simEvent = function (name, value) {
	if (!SIM_EVENTS[name]) return false;
	if (this.link) return this.link.event ? this.link.event(name, value) : false;
	if (this.fake) {             // preview: the fake aircraft takes it
		var f = this.fakeSet || (this.fakeSet = {});
		f[name] = value;
		return true;
	}
	try { SimVar.SetSimVarValue("K:" + name, "number", value); return true; } catch (e) { return false; }
};

// device page: the same values, read by VFRaTc Link over SimConnect
Sources.prototype.linkSim = function () {
	var v = this.link.sim();
	if (!v) { this.sim = {}; return; }
	var s = {};
	Object.keys(v).forEach(function (k) { s[k] = v[k]; });
	var t = cleanAtcText(v.atcType), md = cleanAtcText(v.atcModel);
	s.atcId = str(v.atcId).toUpperCase();
	s.type = t && md && t.toUpperCase().indexOf(md) < 0 ? t + " " + md : (t || md);
	s.ok = true;
	this.sim = s;
};

// preview: Dortmund -> Paderborn
Sources.prototype.fakeSim = function () {
	var f = this.fakeState || (this.fakeState = { t: 0 });
	f.t++;
	var air = !!this.settings._fakeAir;
	this.sim = {
		ok: true, atcId: "D-EABC", type: "Commander 114", alt: air ? 2480 + (f.t % 7) * 4 : 700, hdg: air ? 178 : 242,
		zulu: (14 * 3600 + 25 * 60 + f.t) % 86400, squawk: 7000, slp: 1013.2, ground: !air, gs: air ? 118 : 0,
		lat: air ? 51.78 : 51.518, lon: air ? 8.62 : 7.612, com1: air ? 133.375 : 121.7, fuelGal: 38, flowGph: 11, kohlsman: 1009, simTime: f.t,
	};
	var set = this.fakeSet || {};
	if (set.XPNDR_SET !== undefined) this.sim.squawk = Number(set.XPNDR_SET.toString(16));
	if (set.KOHLSMAN_SET !== undefined) this.sim.kohlsman = set.KOHLSMAN_SET / 16;
	if (set.COM_RADIO_SET_HZ !== undefined) this.sim.com1 = set.COM_RADIO_SET_HZ / 1e6;
};

// ---- SimBrief -----------------------------------------------------------------

function sbAirport(a) {
	if (!a || !a.icao_code) return null;
	return { icao: String(a.icao_code).toUpperCase(), name: radioName(a.name || ""), lat: num(a.pos_lat), lon: num(a.pos_long) };
}

Sources.prototype.loadSimBrief = function (done) {
	var id = str(this.settings.simbriefId);
	var self = this;
	if (!id) { done("Enter your SimBrief Pilot ID first."); return; }
	if (this.fake) {
		this.sb = { orig: { icao: "EDLW", name: "Dortmund", lat: 51.518, lon: 7.612 }, dest: { icao: "EDLP", name: "Paderborn", lat: 51.614, lon: 8.616 } };
		this.combine(true);
		done(null, "EDLW Dortmund -> EDLP Paderborn (preview)");
		return;
	}
	var param = /^\d+$/.test(id) ? "userid=" : "username=";
	var sbUrl = this.link ? "/api/simbrief?id=" + encodeURIComponent(id) : SIMBRIEF + "?" + param + encodeURIComponent(id) + "&json=1&_=" + Date.now();
	getJson(sbUrl, null, 20000, function (err, d) {
		if (err || !d) { done(d && d.fetch && d.fetch.status ? d.fetch.status : "SimBrief not reachable (" + err + ")"); return; }
		if (d.fetch && d.fetch.status && d.fetch.status !== "Success") { done(d.fetch.status); return; }
		var o = sbAirport(d.origin), t = sbAirport(d.destination);
		if (!o && !t) { done("The SimBrief plan has no airports."); return; }
		self.sb = { orig: o, dest: t };
		self.combine(true);
		done(null, (o ? o.icao + " " + o.name : "?") + " -> " + (t ? t.icao + " " + t.name : "?"));
	});
};

Sources.prototype.unloadSimBrief = function () { this.sb = null; this.combine(true); };

// ---- SayIntentions local (no key) ----------------------------------------------------

function fakeFlightJson(air) {
	return { flight_details: {
		api_key: "preview-key", callsign: "D-EABC", aircraft_icao: "AC11", runway: air ? "24" : "24", pattern_direction: "left", on_ground: air ? "0" : "1",
		current_airport: air ? "" : "EDLW", coordinates: air ? "51.78,8.62" : "51.518,7.612",
		current_flight: { flight_origin: "EDLW", flight_destination: "EDLP", flight_plan_origin_lat: "51.518", flight_plan_origin_lon: "7.612",
			flight_destination_lat: "51.614", flight_destination_lon: "8.616", flight_plan_route: "", assigned_gate: "", flight_plan_arriving_runway: "" },
		atc: { flight_rules: "VFR", phase: air ? "enroute" : "pre_clearance", controller: { position: air ? "APPROACH" : "GROUND", station: air ? "Muenster Radar" : "Dortmund Ground", frequency: air ? "133.375" : "121.7" },
			com1: { frequency: air ? "133.375" : "121.7", station: air ? "EDDG" : "EDLW", position: air ? "APPROACH" : "GROUND" },
			airspace: { class: air ? "E" : "D", name: air ? "" : "DORTMUND CTR" }, restrictions: { altitude: air ? "2500" : "0" }, altitude: { transition_altitude_ft: 5000 } },
		departure_wx: { airport: "EDLW", current: "K", metar: "EDLW 281420Z 24008KT 9999 FEW030 15/08 Q1013", preferred_runway_ga_departing: "24", preferred_runway_ga_arriving: "24" },
		arrival_wx: { airport: "EDLP", current: "B", metar: "EDLP 281420Z 24010KT 9999 SCT035 14/07 Q1012", preferred_runway_ga_departing: "24", preferred_runway_ga_arriving: "24" },
		telemetry: { transponder_code: "7000", on_ground: air ? 0 : 1 },
	} };
}

Sources.prototype.pollSiLocal = function () {
	var self = this;
	var take = function (d) {
		var fd = d && d.flight_details;
		if (!fd || !Object.keys(fd).length) { self.si = { ok: false, err: "no active flight", at: Date.now(), fd: null }; return; }
		self.si = { ok: true, err: "", at: Date.now(), fd: fd, broadcast: d.broadcast || null };      // broadcast: the banner of the SayIntentions app ("CHATTER PAUSED" ...)
		self.learnNames();
	};
	if (this.fake) {
		if (!this.settings._fakeSi) { this.si = { ok: false, err: "not running", at: 0, fd: null }; return; }
		take(fakeFlightJson(!!this.settings._fakeAir));
		return;
	}
	if (this.link) {                                  // device page: the Link reads SayIntentions
		var ld = this.link.si();
		if (ld) take(ld); else this.si = { ok: false, err: "not running", at: Date.now(), fd: null };
		return;
	}
	if (!this.si.ok && this.si.at && Date.now() - this.si.at < 15000) return;   // back off while not running
	var url = SI_LOCAL[this.siUrl || 0];
	getJson(url, null, 4000, function (err, d) {   // no query string: SayIntentions answers 404 to "flightJSON?..."
		if (err || !d) {
			self.siUrl = ((self.siUrl || 0) + 1) % SI_LOCAL.length;      // next time try the other address
			self.si = { ok: false, err: err || "no data", at: self.siUrl ? 0 : Date.now(), fd: null };
			return;
		}
		take(d);
	});
};

// airport names as SayIntentions says them: "Nikos Kazantzakis Ground" -> LGIR = "Nikos Kazantzakis"
Sources.prototype.learnName = function (icao, station, weak) {
	icao = str(icao).toUpperCase();
	var name = stationName(station);
	if (!/^[A-Z0-9]{3,4}$/.test(icao) || !name) return;
	if (weak && this.names[icao]) return;
	this.names[icao] = name;
};

Sources.prototype.learnNames = function () {
	var self = this;
	var atc = (this.si.fd && this.si.fd.atc) || {};
	var c1 = atc.com1 || {}, ctl = atc.controller || {};
	if (/^(GROUND|TOWER|DELIVERY|CLEARANCE|AFIS|UNICOM|RAMP|APRON)$/i.test(str(ctl.position || c1.position))) this.learnName(c1.station, ctl.station);
	this.learnTowered(c1.station, ctl.position || c1.position);
	this.sapi.comms.forEach(function (c) {
		if (/^(GROUND|TOWER|DELIVERY|CLEARANCE|AFIS|UNICOM|RAMP|APRON)$/i.test(str(c.position))) self.learnName(c.ident, c.station_name);
	});
};

// a TOWER / GROUND / DELIVERY station means a controlled aerodrome, AFIS / UNICOM / RADIO not
Sources.prototype.learnTowered = function (icao, position) {
	icao = str(icao).toUpperCase();
	var pos = str(position).toUpperCase();
	if (!/^[A-Z0-9]{4}$/.test(icao) || !pos) return;
	var info = this.apInfo[icao] || (this.apInfo[icao] = {});
	if (/^(TOWER|GROUND|DELIVERY|CLEARANCE|APRON|RAMP)$/.test(pos)) info.towered = true;
	else if (/^(AFIS|UNICOM|RADIO|CTAF|INFO)$/.test(pos) && info.towered === undefined) info.towered = false;
};

// ---- SayIntentions SAPI (personal api_key) --------------------------------------------------------

Sources.prototype.sapiGet = function (endpoint, params, done) {
	var q = "api_key=" + encodeURIComponent(this.apiKey());
	Object.keys(params || {}).forEach(function (k) { q += "&" + k + "=" + encodeURIComponent(params[k]); });
	getJson(SAPI + endpoint + "?" + q, null, 10000, done);
};

Sources.prototype.pollComms = function () {
	var self = this;
	if (!this.sapiReady()) return;
	if (this.fake) {
		if (!this.sapi.comms.length) {
			var z = Math.floor(Date.now() / 1000) - 120;
			this.sapi.comms.push({ id: 1, ident: "EDLW", position: "GROUND", station_name: "Dortmund Ground", stamp_zulu: new Date(z * 1000).toISOString(),
				incoming_message: "Dortmund Ground, D-EABC, Commander 114, at general aviation parking, information Kilo, VFR to Paderborn, request taxi.",
				outgoing_message_english: "D-EABC, Dortmund Ground, taxi to holding point Alpha 1 runway 24 via Bravo, QNH 1013, leave control zone via November, 2500 feet or below, squawk 4721." });
		}
		this.sapi.ok = true;
		this.sapi.at = Date.now();
		this.learnNames();
		return;
	}
	// SayIntentions logs your call first and writes ATC's answer into the SAME entry later:
	// ask again from the oldest recent entry that has no answer yet (max 3 minutes old)
	var nowS = Date.now() / 1000;
	var waiting = this.sapi.comms.filter(function (c) {
		var at = Date.parse(c.stamp_zulu || "") / 1000;
		return !(c.outgoing_message || c.outgoing_message_english) && isFinite(at) && nowS - at < 180;
	}).map(function (c) { return Number(c.id) || 0; });
	var since = waiting.length ? Math.min.apply(null, waiting) - 1 : this.sapi.lastId;
	this.sapiGet("getCommsHistory", since > 0 ? { since_id: since } : {}, function (err, d) {
		self.sapi.at = Date.now();
		if (err || !d) { self.sapi.ok = false; self.sapi.err = err || "no data"; return; }
		self.sapi.ok = true;
		self.sapi.err = "";
		(d.comm_history || []).forEach(function (c) {
			var id = Number(c.id) || 0;
			if (id > self.sapi.lastId) self.sapi.lastId = id;
			var i = -1;
			self.sapi.comms.forEach(function (x, k) { if (x.id === c.id) i = k; });
			if (i >= 0) self.sapi.comms[i] = c;          // updated entry (ATC answer added)
			else self.sapi.comms.push(c);
		});
		self.sapi.comms.sort(function (a, b) { return (Number(a.id) || 0) - (Number(b.id) || 0); });
		if (self.sapi.comms.length > 60) self.sapi.comms = self.sapi.comms.slice(-60);
		self.learnNames();
	});
};

Sources.prototype.pollTransponder = function () {
	var self = this;
	if (!this.sapiReady()) return;
	if (this.fake) { this.sapi.xpdr = { assigned_code: "4721", code: "7000" }; return; }
	this.sapiGet("getTransponder", {}, function (err, d) { if (!err && d) self.sapi.xpdr = d; });
};

Sources.prototype.pollParking = function () {
	var self = this;
	if (!this.sapiReady() || (this.sim.ok && !this.sim.ground)) return;
	if (this.fake) { this.sapi.parking = "General Aviation Apron Spot 3"; return; }
	this.sapiGet("getParking", {}, function (err, d) {
		if (!err && d && d.parking) self.sapi.parking = str(d.parking.pronouncedName || d.parking.friendlyId || d.parking.name);
	});
};

// send a pilot transmission to SayIntentions ATC (sayAs on COM1), only when the user presses SEND
Sources.prototype.sendToAtc = function (text, done) {
	var self = this;
	if (!this.apiKey()) { done("No SayIntentions api_key - start a SayIntentions flight first."); return; }
	if (this.fake) { setTimeout(function () { done(null); }, 300); return; }
	this.sapiGet("sayAs", { channel: "COM1", message: text }, function (err, d) {
		if (err) { done(err); return; }
		if (d && d.error) { done(String(d.error)); return; }
		setTimeout(function () { self.pollComms(); }, 4000);     // show ATC's answer soon
		done(null);
	});
};

// FIS station and airspace around the aircraft (airborne)
Sources.prototype.pollAirspace = function () {
	var self = this;
	var pos = this.position();
	if (!this.sapiReady() || !pos) return;
	if (this.fake) {
		this.sapi.fis = "Langen Information"; this.sapi.airspace = "E";
		this.sapi.freqs = [{ frequency: "121.7", callsign: "Dortmund Ground", type: "GROUND", airport: "EDLW", distance_nm: 0.3 }, { frequency: "134.175", callsign: "Dortmund Tower", type: "TOWER", airport: "EDLW", distance_nm: 0.3 },
			{ frequency: "133.375", callsign: "Muenster Radar", type: "APPROACH", distance_nm: 12 }, { frequency: "128.95", callsign: "Langen Info", type: "INFORMATION" }];
		return;
	}
	this.sapiGet("getAirSpaceFrequencies", { lat: pos.lat.toFixed(4), lon: pos.lon.toFixed(4), flight_rules: "VFR" }, function (err, d) {
		if (err || !d) return;
		var fis = (d.frequencies || []).filter(function (f) { return /information|info$/i.test(str(f.callsign)) || /FIS|INFO/i.test(str(f.type)); })[0];
		self.sapi.fis = fis ? callName(fis.callsign) : self.sapi.fis;
		self.sapi.freqs = d.frequencies || [];
		var a = (d.airspace || [])[0];
		self.sapi.airspace = a ? str(a.class) : "";
		(d.frequencies || []).forEach(function (f) { if (/TOWER|GROUND|AFIS/i.test(str(f.type))) self.learnName(f.airport, f.callsign, true); });
	});
};

// origin / destination / current airport via getAirport (every 5 minutes, one per call):
// spoken name (tower / ground callsign), towered or not (TWR in the comms), weather
Sources.prototype.pollAirports = function () {
	var self = this;
	if (!this.sapiReady()) return;
	if (this.fake) {
		this.learnName("EDLP", "Paderborn Tower", true);
		this.apInfo.EDLW = { towered: true, types: ["ATIS", "GND", "TWR"], at: Date.now() };
		this.apInfo.EDLP = { towered: true, types: ["ATIS", "TWR"], at: Date.now() };
		return;
	}
	var fd = this.si.fd || {};
	var cf = fd.current_flight || {};
	var list = [fd.current_airport, cf.flight_origin, cf.flight_destination].map(function (x) { return str(x).toUpperCase(); })
		.filter(function (x, i, arr) { return /^[A-Z0-9]{4}$/.test(x) && arr.indexOf(x) === i; });
	var icao = list.filter(function (x) { var i = self.apInfo[x]; return !i || !i.at || Date.now() - i.at > 300000; })[0];
	if (icao) this.loadAirport(icao, function () {});
};

Sources.prototype.loadAirport = function (icao, done) {
	var self = this;
	icao = str(icao).toUpperCase();
	var info = this.apInfo[icao] || (this.apInfo[icao] = {});
	info.at = Date.now();
	this.sapiGet("getAirport", { icao: icao }, function (err, d) {
		var ap = d && d.airports && d.airports[0];
		if (err || !ap) { info.err = err || "no data"; done(info.err); return; }
		info.err = "";
		info.types = (ap.comms || []).map(function (c) { return str(c.type).toUpperCase(); });
		info.comms = (ap.comms || []).map(function (c) { return { freq: c.freq || c.frequency, callsign: c.callsign, type: c.type }; });
		if (info.types.length) info.towered = info.types.indexOf("TWR") >= 0;
		info.wx = ap.weather || null;
		var best = null;
		["TWR", "GND", "AFIS", "INFO", "RDO", "DEL", "UNICOM", "CTAF"].some(function (type) {
			best = (ap.comms || []).filter(function (c) { return str(c.type).toUpperCase() === type && str(c.callsign); })[0];
			return !!best;
		});
		if (best) self.learnName(icao, titleCase(str(best.callsign)), true);
		self.combine(true);
		done(null);
	});
};

// manual refresh of everything: local data at once, API calls one per second
Sources.prototype.refreshAll = function (icaos, done) {
	var self = this;
	this.si.at = 0;
	this.pollSiLocal();
	var steps = [];
	if (this.sapiReady()) {
		steps.push(function () { self.pollComms(); });
		steps.push(function () { self.pollTransponder(); });
		if (this.onGround()) steps.push(function () { self.pollParking(); });
		steps.push(function () { self.pollAirspace(); });
	}
	steps.forEach(function (fn, i) { setTimeout(fn, 400 + i * 1100); });
	setTimeout(function () {
		// airport info + weather (also staggered); force a reload of these airports
		if (!self.sapiReady() && !self.fake) { self.combine(true); done(null); return; }   // without the API: local data only
		(icaos || []).forEach(function (i) { var info = self.apInfo[String(i).toUpperCase()]; if (info) info.at = 0; });
		self.refreshWeather(icaos, function (err) { self.combine(true); done(err); });
	}, 400 + steps.length * 1100);
};

// weather of an airport: SayIntentions local (departure / arrival) or the API
Sources.prototype.weatherOf = function (icao) {
	icao = str(icao).toUpperCase();
	var fd = this.si.ok ? this.si.fd || {} : {};
	var info = this.apInfo[icao] || {};
	if (info.wx && (info.wx.metar || info.wx.atis)) return info.wx;
	if (fd.departure_wx && str(fd.departure_wx.airport).toUpperCase() === icao) return fd.departure_wx;
	if (fd.arrival_wx && str(fd.arrival_wx.airport).toUpperCase() === icao) return fd.arrival_wx;
	return null;
};

// refresh (button): local data at once, API data for these airports
Sources.prototype.refreshWeather = function (icaos, done) {
	var self = this;
	this.si.at = 0;
	this.pollSiLocal();
	if (this.fake) {
		(icaos || []).forEach(function (i) {
			i = str(i).toUpperCase();
			if (!i || i === "EDLW" || i === "EDLP") return;
			self.apInfo[i] = { towered: true, at: Date.now(), wx: { airport: i, metar: i + " 281420Z 27012KT 9999 FEW040 16/07 Q1015", atis: i + " INFORMATION ALPHA. RUNWAY 27. QNH 1015.", taf: "TAF " + i + " 281100Z 2812/2912 27010KT 9999 SCT040" } };
		});
		setTimeout(function () { self.combine(true); done(null); }, 300);
		return;
	}
	if (!this.sapiReady()) { setTimeout(function () { done((icaos || []).length ? "Other airports need the SayIntentions API (SETTINGS)." : null); }, 300); return; }
	var list = (icaos || []).map(function (x) { return str(x).toUpperCase(); }).filter(function (x) { return /^[A-Z0-9]{4}$/.test(x); });
	var left = list.length, firstErr = null;
	if (!left) { done(null); return; }
	list.forEach(function (icao, i) {
		setTimeout(function () {                // the API allows about one call per second
			self.loadAirport(icao, function (err) {
				if (err && !firstErr) firstErr = icao + ": " + err;
				if (--left === 0) done(firstErr);
			});
		}, i * 1100);
	});
};

// ---- Combine into one set of values -----------------------------------------------

Sources.prototype.position = function () {
	var s = this.sim || {};
	if (s.ok && isFinite(s.lat) && isFinite(s.lon)) return { lat: s.lat, lon: s.lon };
	var c = str(this.si.fd && this.si.fd.coordinates).split(",");
	if (c.length === 2 && isFinite(num(c[0]))) return { lat: num(c[0]), lon: num(c[1]) };
	return null;
};

Sources.prototype.onGround = function () {
	var s = this.sim || {};
	if (s.ok) return !!s.ground;
	if (this.si.fd) return str(this.si.fd.on_ground) === "1";
	return null;
};

// origin / destination with name and position (SayIntentions first, SimBrief second)
Sources.prototype.airports = function () {
	var cf = (this.si.fd && this.si.fd.current_flight) || {};
	var sb = this.sb || {};
	var self = this;
	var mk = function (icao, lat, lon, sbA) {
		icao = str(icao).toUpperCase();
		if (!icao && !sbA) return null;
		if (sbA && (!icao || sbA.icao === icao)) {
			return { icao: sbA.icao, name: self.names[sbA.icao] || sbA.name || sbA.icao, lat: isFinite(sbA.lat) ? sbA.lat : num(lat), lon: isFinite(sbA.lon) ? sbA.lon : num(lon), src: self.names[sbA.icao] ? "SAYINT" : "SIMBRIEF" };
		}
		return { icao: icao, name: self.names[icao] || "", lat: num(lat), lon: num(lon), src: "SAYINT" };
	};
	return {
		orig: mk(cf.flight_origin || cf.flight_plan_origin, cf.flight_plan_origin_lat, cf.flight_plan_origin_lon, sb.orig),
		dest: mk(cf.flight_destination, cf.flight_destination_lat, cf.flight_destination_lon, sb.dest),
	};
};

Sources.prototype.combine = function (force) {
	var a = {}, from = {};
	var put = function (k, v, src) { if (v !== undefined && v !== null && String(v).trim() !== "" && String(v) !== "0") { a[k] = String(v).trim(); from[k] = src; } };
	var s = this.sim || {};
	var fd = this.si.ok ? this.si.fd || {} : {};
	var atc = fd.atc || {};
	var tel = fd.telemetry || {};
	var ready = this.sapiReady();
	var ap = this.airports();
	var pos = this.position();
	var ground = this.onGround();

	// 1. sim (fallback)
	if (s.ok) {
		put("callsign", s.atcId, "SIM");
		put("type", s.type, "SIM");
		if (s.alt > 50) put("alt", String(Math.round(s.alt / 100) * 100), "SIM");
		if (isFinite(s.hdg)) { var h = Math.round(s.hdg / 10) * 10 % 360; put("heading", pad(h === 0 ? 360 : h, 3), "SIM"); }
		if (isFinite(s.zulu) && s.zulu >= 0) put("time", pad(Math.floor(s.zulu / 3600) % 24, 2) + pad(Math.floor(s.zulu % 3600 / 60), 2), "SIM");
		put("squawk", squawkCode(s.squawk), "SIM");
		if (s.slp > 900 && s.slp < 1100) put("qnh", String(Math.round(s.slp)), "SIM");
		if (s.fuelGal > 0 && s.flowGph > 0.5) put("minutes", String(Math.floor(s.fuelGal / s.flowGph * 60 / 5) * 5), "SIM");
	}

	// 2. where we are relative to the nearer airport, estimate for the destination
	var near = null, nearD = 1e9;
	if (pos) {
		[ap.orig, ap.dest].forEach(function (p) {
			if (!p || !isFinite(p.lat)) return;
			var d = distanceNm(p.lat, p.lon, pos.lat, pos.lon);
			if (d < nearD) { nearD = d; near = p; }
		});
	}
	if (ap.orig) put("depName", ap.orig.name || ap.orig.icao, ap.orig.name ? ap.orig.src : "SAYINT");
	else if (fd.current_airport && ground) {
		// SayIntentions flight without a flight plan: departure = the airport you are at
		var cur = str(fd.current_airport).toUpperCase();
		put("depName", this.names[cur] || cur, "SAYINT");
	}
	if (ap.dest) put("destName", ap.dest.name || ap.dest.icao, ap.dest.name ? ap.dest.src : "SAYINT");
	if (near) {
		put("place", near.name || near.icao, near.src);
		if (nearD >= 1) {
			put("distance", String(Math.round(nearD)), "SIM");
			put("direction", compass8(bearingDeg(near.lat, near.lon, pos.lat, pos.lon)), "SIM");
		}
	}
	if (ap.dest && pos && isFinite(ap.dest.lat) && s.ok && !s.ground && s.gs > 40 && isFinite(s.zulu)) {
		var etaS = s.zulu + distanceNm(ap.dest.lat, ap.dest.lon, pos.lat, pos.lon) / s.gs * 3600;
		put("eta", pad(Math.floor(etaS / 3600) % 24, 2) + pad(Math.floor(etaS % 3600 / 60), 2), "SIM");
	}
	var nearDest = near && ap.dest && near.icao === ap.dest.icao;
	this.nearIcao = near ? near.icao : "";

	// 3. SayIntentions local
	put("callsign", siCallsign(fd.callsign), "SAYINT");      // "D-4-4-1-1-delta-four-..." -> D4411
	if (fd.aircraft_icao) put("type", typeName(fd.aircraft_icao), "SAYINT");
	put("station", this.stationOnCom1(), "SAYINT");
	put("cls", atc.airspace && atc.airspace["class"], "SAYINT");
	put("side", fd.pattern_direction, "SAYINT");
	put("squawk", tel.transponder_code, "SAYINT");
	if (Number(atc.restrictions && atc.restrictions.altitude) > 0) put("newAlt", atc.restrictions.altitude, "SAYINT");
	put("route", fd.current_flight && fd.current_flight.flight_plan_route, "SAYINT");
	put("parking", fd.current_flight && fd.current_flight.assigned_gate, "SAYINT");
	var wx = parseWx(nearDest ? fd.arrival_wx : fd.departure_wx);
	put("qnh", wx.qnh, "SAYINT");
	put("atis", wx.atis, "SAYINT");
	put("runway", nearDest ? wx.rwyArr : wx.rwyDep, "SAYINT");
	if (nearDest) put("runway", fd.current_flight && fd.current_flight.flight_plan_arriving_runway, "SAYINT");
	else put("runway", fd.runway, "SAYINT");

	// ATIS letter / QNH from the weather of the airport that matters (or the one you loaded last)
	var pick = this.atisPick && Date.now() - this.atisPick.at < 30 * 60000 ? this.atisPick.icao : "";
	var relIcao = pick || (nearDest ? ap.dest && ap.dest.icao : (ground ? (str(fd.current_airport) || (ap.orig && ap.orig.icao)) : (ap.dest && ap.dest.icao)));
	var wxRel = relIcao ? parseWx(this.weatherOf(relIcao)) : {};
	put("atis", wxRel.atis, "SAYINT");
	put("qnh", wxRel.qnh, "SAYINT");
	this.atisIcao = wxRel.atis ? String(relIcao).toUpperCase() : "";

	// 4. SayIntentions API
	if (ready) {
		put("parking", this.sapi.parking, "SAYINT");
		put("fis", this.sapi.fis, "SAYINT");
		if (!ground) put("cls", this.sapi.airspace, "SAYINT");
		if (this.sapi.xpdr && this.sapi.xpdr.assigned_code) put("squawk", this.sapi.xpdr.assigned_code, "SAYINT");
	}

	// 5. what ATC said (newest message wins) - only recent messages count
	this.ta = Number(atc.altitude && atc.altitude.transition_altitude_ft) || 0;
	var comms = ready ? this.sapi.comms : [];
	var nowS = Date.now() / 1000;
	var vals = {};
	this.lastAtc = null;
	this.clearance = null;
	this.contact = null;
	for (var i = 0; i < comms.length; i++) {
		var c = comms[i];
		var text = c.outgoing_message_english || c.outgoing_message || "";
		var at = Date.parse(c.stamp_zulu || "") / 1000;
		if (text && (!isFinite(at) || nowS - at < ATC_MAX_AGE_S)) {
			var p = parseAtc(text);
			Object.keys(p).forEach(function (k) { vals[k] = p[k]; });
			if (/\b(cleared|taxi|leave|enter|join|line up|hold|squawk|climb|descend|maintain)\b/i.test(text)) this.clearance = { text: text, station: c.station_name || "", at: c.stamp_zulu || "" };
			if (p.freq) this.contact = { station: p.newStation || "", freq: p.freq, at: isFinite(at) ? at : nowS, id: c.id };
			else if (this.contact && c.id !== this.contact.id) this.contact = null;   // a later message: the change is done
		}
	}
	// newest ATC message and newest pilot message - they are not always in the same entry
	// (your call is logged first, ATC's answer may come in a later entry)
	var lastText = null, lastPilot = null;
	for (var j = comms.length - 1; j >= 0 && (!lastText || !lastPilot); j--) {
		var cj = comms[j];
		var tj = cj.outgoing_message_english || cj.outgoing_message || "";
		var pj = cj.incoming_message_english || cj.incoming_message || "";
		if (!lastText && tj) lastText = { idx: j, station: cj.station_name || "", text: tj, at: cj.stamp_zulu || "" };
		if (!lastPilot && pj) lastPilot = { idx: j, text: pj };
	}
	if (lastText || lastPilot) {
		this.lastAtc = {
			station: lastText ? lastText.station : "", text: lastText ? lastText.text : "", at: lastText ? lastText.at : "",
			pilot: lastPilot ? lastPilot.text : "",
			pilotFirst: !lastText || !lastPilot || lastPilot.idx <= lastText.idx,     // your call came before ATC's answer
		};
	}
	// runway / taxi values only on the ground they were given for
	if (ground === false) { delete vals.holdingPoint; delete vals.taxiway; }
	["runway", "squawk", "qnh", "newAlt", "heading", "holdingPoint", "taxiway", "reportingPoint", "newStation", "atis", "side"].forEach(function (k) {
		put(k, vals[k], "ATC");
	});
	this.atcVals = vals;
	if (ready && this.sapi.xpdr && this.sapi.xpdr.assigned_code) put("squawk", this.sapi.xpdr.assigned_code, "SAYINT");

	this.auto = a;
	this.from = from;
	// flight restarted in the same sim session: the simulation time jumps back
	if (s.ok && isFinite(s.simTime) && s.simTime >= 0) {
		if (this.lastSimTime >= 0 && s.simTime < this.lastSimTime - 10) this.restarts = (this.restarts || 0) + 1;
		this.lastSimTime = s.simTime;
	}
	var sig = JSON.stringify([a, this.lastAtc, this.statusLine(), this.restarts || 0]);
	if ((force || sig !== this.sigLast) && this.onChange) {
		this.sigLast = sig;
		this.onChange();
	}
	this.sigLast = sig;
};

// the station you talk to = the one on your COM1 frequency
// (SayIntentions' controller is only the LAST station that talked - not the one you tuned)
Sources.prototype.freqDirectory = function () {
	var self = this, dir = {};
	var add = function (f, name) { var k = fkey(f); name = callName(name); if (k && name) dir[k] = name; };
	// nearby frequencies (SayIntentions API): secondary ones first, nearest last = wins
	this.sapi.freqs.slice().sort(function (a, b) {
		return (b.secondary ? 1 : 0) - (a.secondary ? 1 : 0) || (num(b.distance_nm) || 999) - (num(a.distance_nm) || 999);
	}).forEach(function (f) { add(f.frequency || f.frequency_khz / 1000, f.callsign); });
	Object.keys(this.apInfo).forEach(function (i) { (self.apInfo[i].comms || []).forEach(function (c) { add(c.freq, c.callsign); }); });
	// how SayIntentions really called the station on that frequency (recent messages)
	var nowS = Date.now() / 1000;
	this.sapi.comms.forEach(function (c) {
		var at = Date.parse(c.stamp_zulu || "") / 1000;
		if (!isFinite(at) || nowS - at < ATC_MAX_AGE_S) add(c.frequency, c.station_name);
	});
	var ctl = (this.si.ok && this.si.fd && this.si.fd.atc && this.si.fd.atc.controller) || {};
	add(ctl.frequency, ctl.station);
	return dir;
};

Sources.prototype.stationOnCom1 = function () {
	var atc = (this.si.ok && this.si.fd && this.si.fd.atc) || {};
	var c1 = atc.com1 || {}, ctl = atc.controller || {};
	var f = fkey(this.sim.ok && this.sim.com1) || fkey(c1.frequency);
	if (!f) return str(ctl.station);                        // no COM1 known: the last station
	var name = this.freqDirectory()[f];
	if (name) return name;
	// SayIntentions knows the tuned frequency (airport + position): build the name
	var icao = str(c1.station).toUpperCase(), word = POS_WORD[str(c1.position).toUpperCase()];
	if (fkey(c1.frequency) === f && word && this.names[icao]) return this.names[icao] + " " + word;
	return "";                                              // unknown frequency: no guess
};

// ICAO code that decides the country profile: the airport you are at, in the air the nearer one
Sources.prototype.countryIcao = function () {
	var fd = this.si.ok ? this.si.fd || {} : {};
	var ap = this.airports();
	if (this.onGround() && fd.current_airport) return str(fd.current_airport).toUpperCase();
	return this.nearIcao || (ap.orig && ap.orig.icao) || (ap.dest && ap.dest.icao) || str(fd.current_airport).toUpperCase();
};

// which flight phase fits now (a hint on the phase tabs)
Sources.prototype.phaseHint = function () {
	var ground = this.onGround();
	if (ground === null) return "";
	var pos = this.position();
	var ap = this.airports();
	var dDep = ap.orig && pos && isFinite(ap.orig.lat) ? distanceNm(ap.orig.lat, ap.orig.lon, pos.lat, pos.lon) : NaN;
	var dDest = ap.dest && pos && isFinite(ap.dest.lat) ? distanceNm(ap.dest.lat, ap.dest.lon, pos.lat, pos.lon) : NaN;
	if (ground) return dDest < 3 && !(dDep < 3) ? "LANDING" : "GROUND";
	if (dDest < 3) return "CIRCUIT";
	if (dDest < 15) return "ARRIVAL";
	if (dDep < 10) return "DEPARTURE";
	return "ENROUTE";
};

Sources.prototype.statusLine = function () {
	return {
		sim: this.fake ? "preview" : (this.sim && this.sim.ok ? "ok" : "no sim data"),
		si: this.si.ok ? "connected" : (this.si.err || "not checked yet"),
		sapi: !this.settings.useSapi ? "off" : !this.apiKey() ? "no api_key (start a SayIntentions flight)" :
			this.sapi.ok ? "ok" : (this.sapi.err || "waiting"),
	};
};

// the banner of the SayIntentions app (flightJSON "broadcast"), e.g. CHATTER PAUSED - AI chatter paused due to
// aircraft not moving: { title, message } or null
Sources.prototype.siNotice = function () {
	var b = this.si && this.si.ok ? this.si.broadcast : null;
	if (!b || typeof b !== "object") return null;
	var t = String(b.title || "").trim(), m = String(b.message || "").trim();
	return t || m ? { title: t, message: m } : null;
};
