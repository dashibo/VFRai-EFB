// RESQaTc tablet app: the pages around the mission map (index.html, object R).
//   MISSION    tiles, briefing, status 2/3/4/7/8/1, mission flow, comms with READBACK and NEXT call
//   MAP        the mission map (index.html)
//   RADIO      the calls for a rescue flight, filled with the mission's values: COPY / SEND
//   REFERENCE  status codes, SkyOps phases, search patterns, landing site, distress
//   SETUP      connection, callsign, sending, tablet QR
// Sending goes to SayIntentions (sayAs) with one tap on SEND (a second tap within 3 s is ignored).
var APP = (function () {
	"use strict";
	var DEF = { page: "mission", grp: "skyops", done: {}, crewSent: {}, status: null, cs: "", send: true, open: {} };
	var A = {};
	try { A = JSON.parse(localStorage.getItem("resq.app") || "{}"); } catch (e) {}
	Object.keys(DEF).forEach(function (k) { if (A[k] === undefined) A[k] = DEF[k]; });
	if (!A.crewSent) A.crewSent = {};
	function save() { try { localStorage.setItem("resq.app", JSON.stringify(A)); } catch (e) {} }
	function $(id) { return document.getElementById(id); }
	function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

	// ---------- header ----------
	var PAGES = [["mission", "MISSION"], ["map", "MAP"], ["radio", "RADIO"], ["ref", "REFERENCE"]];      // the settings: VFRaTc SETTINGS > RESQ
	if (A.page === "setup") A.page = "mission";
	// the RESQ settings of VFRaTc on this device: SEND on / off, own callsign
	function vfs() { try { return JSON.parse(localStorage.getItem("VFRAI_SETTINGS_V1") || "{}") || {}; } catch (e) { return {}; } }
	function sendOn() { return vfs().resqSend !== false; }
	function ownCs() { return String(vfs().resqCs || "").trim(); }
	function header() {
		var c = R.ctx();
		var st = function (ok, cls, t) { return '<span class="st ' + (ok ? cls : "") + '"><i></i>' + t + "</span>"; };
		$("hdr").innerHTML = (c.LINK ? '<a class="tab" href="/" style="text-decoration:none;color:#6aa7e0;padding-left:0">&lt; VFRaTc</a>' : "") + '<span class="lg0">RESQ<span>aTc</span></span>' +
			PAGES.map(function (p) { return '<span class="tab' + (A.page === p[0] ? " on" : "") + '" data-page="' + p[0] + '">' + p[1] + "</span>"; }).join("") +
			'<span class="sp"></span>' + st(!!c.mission, "red", "SkyOps mission") + st(!!c.si, "ok", "SayIntentions") + st(!!c.sim, "ok", c.sim ? "Sim live" : "Sim") +
			'<span class="btn" data-act="refresh" style="margin-left:12px">REFRESH</span>';
	}
	function show(p) {
		A.page = p; save();
		PAGES.forEach(function (x) { $("pg-" + x[0]).className = "page" + (x[0] === p ? " on" : ""); });
		header();
		if (p === "map") setTimeout(R.resize, 30);
		render();
	}

	// ---------- the values for the calls ----------
	var PH = { alpha: "A", alfa: "A", bravo: "B", charlie: "C", delta: "D", echo: "E", foxtrot: "F", golf: "G", hotel: "H", india: "I", juliet: "J", juliett: "J", kilo: "K", lima: "L", mike: "M", november: "N", oscar: "O", papa: "P", quebec: "Q", romeo: "R", sierra: "S", tango: "T", uniform: "U", victor: "V", whiskey: "W", xray: "X", yankee: "Y", zulu: "Z", zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", niner: "9" };
	// "Rescue-delta-four-four-one-one" -> "Rescue D4411", "D-4-4-1-1-delta-four-..." -> "D4411"
	// as VFRaTc (src/ui/vars.js siCallsign): "D-edlh-delta-four-four-one-one" -> "D-4411",
	// "Rescue-delta-four-four-one-one" -> "Rescue D4411", "D-4-4-1-1-delta-..." -> "D-4411", "D-EABC" stays
	function callsign(raw) {
		var s = String(raw || "").trim();
		if (!s) return "";
		if (/^[A-Z0-9]{1,2}-[A-Z0-9]{3,5}$/i.test(s)) return s.toUpperCase();
		var parts = s.split("-").filter(function (p) { return p; }), lead = [];
		for (var i = 0; i < parts.length && /^[A-Za-z0-9]$/.test(parts[i]); i++) lead.push(parts[i].toUpperCase());
		if (lead.length >= 2) return /^[A-Z]$/.test(lead[0]) ? lead[0] + "-" + lead.slice(1).join("") : lead.join("");
		var k = parts.length;
		while (k > 0 && PH[parts[k - 1].toLowerCase()]) k--;
		if (k >= 1 && parts.length - k >= 2) {
			var code = parts.slice(k).map(function (p) { return PH[p.toLowerCase()]; }).join("");
			if (/^[A-Za-z]$/.test(parts[0]) && code.charAt(0) === parts[0].toUpperCase()) return code.charAt(0) + "-" + code.slice(1);
			return parts.slice(0, k).map(function (p) { return p.charAt(0).toUpperCase() + p.slice(1); }).join(" ") + " " + code;
		}
		return parts.join(" ");
	}
	function card(b) { return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][Math.round(b / 45) % 8]; }
	function stationName(si) {
		var c = si && si.atc && si.atc.controller || {};
		var pos = String(c.position || "").toUpperCase();
		if (pos === "SKYOPS") return "";
		var names = { TOWER: "Tower", TWR: "Tower", GROUND: "Ground", GND: "Ground", APPROACH: "Radar", APP: "Radar", DEPARTURE: "Radar", CENTER: "Radar", CTR: "Radar", FIS: "Information", INFO: "Information", DELIVERY: "Delivery", RADIO: "Radio" };
		return ((c.station || "") + " " + (names[pos] || (pos ? pos.charAt(0) + pos.slice(1).toLowerCase() : ""))).trim();
	}
	// ---- ATC stations from SayIntentions: the tower of the base (getAirport), the station of the
	// airspace you are in (getAirSpaceFrequencies, once a minute). SkyOps is only the dispatcher: the
	// ATC calls go to ATC - on the radio that has the frequency, else COM1 after TUNE.
	var apInfo = {}, area = { list: [], at: 0 };
	function sapi(ep, params, cb) {
		var c = R.ctx();
		if (!c.apiKey) return;
		var q = Object.keys(params).map(function (k) { return k + "=" + encodeURIComponent(params[k]); }).join("&");
		fetch("https://apipri.sayintentions.ai/sapi/" + ep + "?api_key=" + encodeURIComponent(c.apiKey) + "&" + q, { cache: "no-store" })
			.then(function (r) { return r.json(); }).then(cb).catch(function () {});
	}
	function loadAp(icao) {
		if (!icao || apInfo[icao]) return;
		apInfo[icao] = { comms: [], busy: true };
		sapi("getAirport", { icao: icao }, function (d) { var a = d && d.airports && d.airports[0]; apInfo[icao] = { comms: (a && a.comms) || [] }; render(); });
	}
	function loadArea(me) {
		if (!me || Date.now() - area.at < 60000) return;
		area.at = Date.now();
		sapi("getAirSpaceFrequencies", { lat: me.lat.toFixed(3), lon: me.lon.toFixed(3), flight_rules: "VFR" }, function (d) { area.list = (d && d.frequencies) || []; render(); });
	}
	function tc(s) { return String(s || "").toLowerCase().replace(/\b[a-z]/g, function (x) { return x.toUpperCase(); }); }
	function mhz(f) { var n = Number(f); if (!isFinite(n) || n <= 0) return 0; return n > 1000 ? n / 1000 : n; }
	// departure: the base's tower, ground, AFIS / information / radio - else a blind call
	function depStation(icao, baseName) {
		var comms = (apInfo[icao] && apInfo[icao].comms) || [];
		var suffix = { TWR: " Tower", GND: " Ground", AFIS: " Information", INFO: " Information", RDO: " Radio", UNICOM: " Traffic", CTAF: " Traffic" };
		var types = ["TWR", "GND", "AFIS", "INFO", "RDO", "UNICOM", "CTAF"];
		for (var i = 0; i < types.length; i++) {
			var hit = comms.filter(function (x) { return String(x.type || "").toUpperCase() === types[i] && mhz(x.freq || x.frequency); })[0];
			if (hit) return { name: tc(hit.callsign || baseName) + suffix[types[i]], freq: mhz(hit.freq || hit.frequency) };
		}
		return { name: (baseName || icao || "") + " Traffic", freq: 0 };
	}
	// en route: the ATC controller SayIntentions has you with, else the station of the airspace
	function enStation(si, me) {
		var c = si && si.atc && si.atc.controller || {}, pos = String(c.position || "").toUpperCase();
		if (pos && !/^(SKYOPS|GUIDE|RCHK|ATIS|UNICOM|CTAF|P2P|AIR)$/.test(pos) && mhz(c.frequency)) return { name: stationName(si), freq: mhz(c.frequency) };
		var list = area.list.slice().sort(function (a, b) { return (Number(a.distance_nm) || 999) - (Number(b.distance_nm) || 999); });
		var aspc = String(si && si.atc && si.atc.airspace && si.atc.airspace.name || "").toUpperCase();
		var pick = function (types, near) {
			for (var i = 0; i < types.length; i++) {
				var hit = list.filter(function (f) { return String(f.type || "").toUpperCase() === types[i] && (!near || Number(f.distance_nm) < near); })[0];
				if (hit) return { name: hit.callsign, freq: mhz(hit.frequency || hit.frequency_khz) };
			}
			return null;
		};
		return (/\b(CTR|ATZ)\b/.test(aspc) && pick(["TOWER"], 8)) || pick(["INFORMATION", "FIS"]) || pick(["APPROACH", "DEPARTURE", "RADAR"]) || pick(["CENTER"]) || { name: "", freq: 0 };
	}
	// the frequency a call needs: SkyOps 122.110, the departure tower, the en-route station
	function needFreq(call, V) {
		if (call.ch === "crew") return 0;
		if (call.ch === "skyops") return 122.11;
		if (call.need === "dep") return V.depFreq || 0;
		if (call.ch === "atc") return V.enFreq || 0;
		return 0;
	}
	// which COM has this frequency: "COM1", "COM2" or ""
	function onCom(f, V) {
		if (!f) return "";
		if (Math.abs(Number(V.com1) - f) < 0.003) return "COM1";
		if (Math.abs(Number(V.com2) - f) < 0.003) return "COM2";
		return "";
	}
	var isSky = function (f) { return Math.abs(Number(f) - 122.11) < 0.003; };
	// the radio to send on: the one that has the frequency, else COM1 (TUNE first)
	function radioFor(call, V) {
		var f = needFreq(call, V);
		if (call.ch === "crew") return { ch: "INTERCOM2", tune: 0 };
		// ATC call, its frequency not known: a radio that is not on SkyOps
		if (!f) return { ch: !isSky(V.com1) ? "COM1" : V.com2 && !isSky(V.com2) ? "COM2" : "COM1", tune: 0 };
		if (Math.abs(Number(V.com1) - f) < 0.003) return { ch: "COM1", tune: 0 };
		if (Math.abs(Number(V.com2) - f) < 0.003) return { ch: "COM2", tune: 0 };
		return { ch: "COM1", tune: f };
	}
	// why SEND must wait: "" = can send. SkyOps calls only with 122.110 on a radio, ATC calls only on an ATC frequency
	function blockedWhy(call, V) {
		if (call.ch === "crew") return "";
		var f = needFreq(call, V);
		if (f) return onCom(f, V) ? "" : (call.ch === "skyops" ? "SkyOps calls need 122.110 - tune it first" : "Tune " + f.toFixed(3) + " first - this call goes to ATC");
		var ch = radioFor(call, V).ch;
		return isSky(ch === "COM2" ? V.com2 : V.com1) ? "Your radio is on SkyOps - tune an ATC frequency first" : "";
	}
	function tuneBtn(f) { return f ? '<span class="btn" data-tune="' + f.toFixed(3) + '" style="background:#6b4a1c;color:#ffd9a8">TUNE COM1 ' + f.toFixed(3) + "</span>" : ""; }
	function vals() {
		var c = R.ctx(), m = c.mission || {}, si = c.si || {}, me = c.me, tl = c.targets;
		var hosp = tl.filter(function (x) { return x.k === "hosp"; })[0], base = tl.filter(function (x) { return x.k === "base"; })[0];
		var tel = si.telemetry || {};
		var V = {
			cs: ownCs() || callsign(si.callsign) || "",
			type: si.aircraft_icao || "",
			station: stationName(si),
			base: base ? (base.apt && base.apt[1] ? shortName(base.apt[1]) : base.icao) : (m.airport || ""),
			baseIcao: m.airport || "",
			hosp: hosp ? (hosp.apt && hosp.apt[1] ? shortName(hosp.apt[1]) : hosp.icao) : (m.dropoff_location_icao || ""),
			hospIcao: m.dropoff_location_icao || "",
			alt: me && isFinite(me.msl) ? String(Math.max(500, Math.round(me.msl / 100) * 100)) : "",
			persons: "",
			com1: tel.com1_active_mhz, com2: tel.com2_active_mhz,
			sitePos: c.mission ? c.pos(m.lat, m.lon) : "",
			scene: "the incident site"
		};
		if (c.mission && base) {
			var d = c.distNm(base.lat, base.lon, m.lat, m.lon), b = c.brg(base.lat, base.lon, m.lat, m.lon);
			V.sceneRel = Math.round(d) + " miles " + card(b) + " of " + V.base;
		}
		if (me && c.mission) {
			var bb = c.brg(m.lat, m.lon, me.lat, me.lon), dd = c.distNm(m.lat, m.lon, me.lat, me.lon);
			V.posRel = dd < 1 ? "at the incident site" : Math.round(dd) + " miles " + card(bb) + " of the incident site";
		}
		var sm = c.sim;
		if (sm && sm.fuelLb > 0 && sm.flowPph > 1 && c.mission) {
			var endu = sm.fuelLb / sm.flowPph * 60, toH = hosp ? c.distNm(c.mission.lat, c.mission.lon, hosp.lat, hosp.lon) / 100 * 60 : 15;
			V.sceneMin = String(Math.max(0, Math.floor((endu - toH - 20) / 5) * 5));
		}
		loadAp(V.baseIcao); loadArea(me);
		var ds = depStation(V.baseIcao, V.base), es = enStation(si, me);
		V.depStation = ds.name; V.depFreq = ds.freq;
		if (es.name) { V.station = es.name; V.enFreq = es.freq; }
		V.skyCh = Number(V.com2) === 122.11 ? "COM2" : Number(V.com1) === 122.11 ? "COM1" : "";
		return V;
	}
	function shortName(n) { return String(n).replace(/\s+(Hospital\s+)?Heliport$/i, "").replace(/\s+Airport$/i, "").replace(/^(.{0,30}).*$/, "$1"); }

	// ---------- status (BOS) and the SkyOps phases ----------
	var STATUS = [["2", "at base"], ["3", "en route"], ["4", "on scene"], ["7", "patient on board"], ["8", "at hospital"], ["1", "free / RTB"]];
	var FLOW = [
		{ ph: /mission start/i, st: "3", t: "Mission start", d: "Read the briefing, target SITE (MAP). Crew on the intercom: \"Are we ready for takeoff?\" Call ATC / FIS for a rescue flight with priority." },
		{ ph: /nearing/i, st: "3", t: "Nearing the incident site", d: "Status 3. Leave the ATC frequency before you descend. Crew: \"keep your eyes open\" - look for the patient and for wires." },
		{ ph: /arrived/i, st: "4", t: "Arrived at the incident site", d: "Status 4. High recce over the site: wires, cable cars, slope, wind (LANDING SITE on the map page)." },
		{ ph: /landing|hovering/i, st: "4", t: "Land or hover at the scene", d: "Land or hold a stable hover close to the site. The crew asks for the door: \"door open\", then \"deploy now\"." },
		{ ph: /search and rescue|search/i, st: "4", t: "Crew outside - search and treatment", d: "Keep the engines running and watch the fuel. Intercom: \"status check?\" for news from the crew." },
		{ ph: /returning/i, st: "4", t: "Crew returning with the patient", d: "Get ready for the departure from the scene: wind, escape route, obstacles." },
		{ ph: /boarding|patient/i, st: "7", t: "Patient on board", d: "Status 7. Target HOSPITAL (GO button on the map). SkyOps: \"patient on board, en route to the hospital\"." },
		{ ph: /hospital|transport|deliver|handoff|hand over/i, st: "8", t: "Hospital - handover", d: "Land at the hospital helipad into wind. Status 8. SkyOps: \"patient handed over\"." },
		{ ph: /complete|ended|finished|done|success/i, st: "1", t: "Mission complete", d: "Status 1. Target BASE, return and refuel." }
	];
	function flowIndex(phase) {
		for (var i = 0; i < FLOW.length; i++) if (FLOW[i].ph.test(phase || "")) return i;
		return 0;
	}
	function curStatus() {
		var c = R.ctx(), m = c.mission;
		if (!m) return "2";
		var phase = String(m.mission_phase || "");
		if (A.status && A.status.id === m.id && A.status.phase === phase) return A.status.s;      // set by hand: until the next phase
		var s = FLOW[flowIndex(phase)].st;
		if (s === "3" && /mission start/i.test(phase) && c.me && c.me.ground) s = "2";
		if (s === "7" && c.T && c.T.k === "hosp" && c.me && c.me.ground && c.distNm(c.me.lat, c.me.lon, c.T.lat, c.T.lon) < 0.3) s = "8";
		return s;
	}

	// ---------- the calls ----------
	// ch: atc (COM1, the ATC station), skyops (SkyOps 122.11), crew (intercom: say it), blind (COM1, no station)
	// st: the statuses the call belongs to (NEXT shows the first open one of the current status)
	var CALLS = [
		// SkyOps dispatch
		{ id: "so-req", g: "skyops", ch: "skyops", st: "2", t: "Ask for a mission", say: "SkyOps, {cs}, requesting a search and rescue mission.", why: "On 122.11. SkyOps answers with the mission: site, coordinates, hospital. Instead of 'search and rescue' you can ask for a 'search' mission.", ans: "Good morning ... we have reports of ... coordinates ..." },
		{ id: "so-air", g: "skyops", ch: "skyops", st: "3", t: "Airborne - en route (status 3)", say: "SkyOps, {cs}, airborne from {base}, en route to the incident site.", why: "Tells the dispatcher that you are on the way." },
		{ id: "so-scene", g: "skyops", ch: "skyops", st: "4", t: "On scene (status 4)", say: "SkyOps, {cs}, on scene at the incident site.", why: "The crew gets ready to deploy once you have landed or hover." },
		{ id: "so-board", g: "skyops", ch: "skyops", st: "7", t: "Patient on board (status 7)", say: "SkyOps, {cs}, patient on board, en route to {hosp}.", why: "In the test flight SkyOps answered with the drop-off heliport and its coordinates.", ans: "Copy, patient on board ... designated drop-off is ... coordinates ..." },
		{ id: "so-hospq", g: "skyops", ch: "skyops", st: "7", t: "Ask for the hospital coordinates", say: "SkyOps, {cs}, request the coordinates of the drop-off hospital.", why: "If the hospital is not clear. The map already shows it (target HOSPITAL)." },
		{ id: "so-hand", g: "skyops", ch: "skyops", st: "8", t: "Patient handed over (status 8)", say: "SkyOps, {cs}, patient handed over at {hosp}.", why: "Ends the transport part of the mission." },
		{ id: "so-rtb", g: "skyops", ch: "skyops", st: "1", t: "Mission complete - back to base (status 1)", say: "SkyOps, {cs}, mission complete, returning to {base}.", why: "Free for the next mission once you are back." },
		// HEMS / ATC
		{ id: "atc-dep", g: "atc", ch: "atc", st: "2", t: "Departure - rescue flight", need: "dep", say: "{depStation}, {cs}, {type}, rescue flight from {base} to {sceneRel}, request departure.", why: "A rescue flight gets priority. SayIntentions lets you land away from airfields only with Rescue, Medevac, Lifeflight or Helicopter in the callsign." },
		{ id: "atc-prio", g: "atc", ch: "atc", st: "3", t: "Request priority - life-critical flight", say: "{station}, {cs}, {type}, rescue flight to {sceneRel}, {alt} feet, request priority.", why: "First call to FIS / radar en route. Priority means direct routing and no delays." },
		{ id: "atc-leave", g: "atc", ch: "atc", st: "3", t: "Leaving the frequency to land at the scene", say: "{station}, {cs}, approaching the scene, leaving your frequency for landing, will call airborne.", why: "Below radio coverage in the valleys you lose contact - say so before you descend." },
		{ id: "atc-air", g: "atc", ch: "atc", st: "7", t: "Airborne from the scene - patient on board", say: "{station}, {cs}, airborne from the scene with patient on board, en route to {hosp}, {alt} feet, request priority.", why: "Back on the frequency with the patient: priority again, direct to the hospital." },
		{ id: "atc-ctr", g: "atc", ch: "atc", st: "7", t: "Crossing a control zone at low level", say: "{station}, {cs}, rescue helicopter, {posRel}, request to cross your control zone at or below {alt} feet en route to {hosp}.", why: "Many hospital helipads are inside or next to a control zone (Innsbruck, Munich ...)." },
		{ id: "atc-land", g: "atc", ch: "blind", st: "7", t: "Landing at the hospital helipad", say: "{hosp} traffic, {cs}, landing at the hospital helipad in two minutes.", why: "Hospital helipads are uncontrolled: a blind call, or tell your FIS / tower that you land." },
		// crew (intercom, INTERCOM2 - the SayIntentions crew / guide answers there)
		{ id: "cr-ready", g: "crew", ch: "crew", st: "2", t: "Ready for takeoff?", say: "Are we ready for takeoff?", why: "The crew (SayIntentions guide) answers on the intercom when everybody is on board.", ans: "We're onboard and ready ..." },
		{ id: "cr-brief", g: "crew", ch: "crew", st: "2", t: "Mission briefing", say: "Crew, brief me on the mission - what do we know about the patient?", why: "The crew sums up the mission and the patient.", ans: "The hiker has ... we take him to ..." },
		{ id: "cr-doors", g: "crew", ch: "crew", st: "2", t: "Doors closed - lift-off", say: "Doors closed and secured? Lifting off.", why: "Last check before you lift off from the base." },
		{ id: "cr-5min", g: "crew", ch: "crew", st: "3", t: "Five minutes to the scene", say: "Five minutes to the scene, get ready.", why: "The crew gets ready to deploy." },
		{ id: "cr-look", g: "crew", ch: "crew", st: "3", t: "Lookout - wires and patient", say: "Keep a lookout for wires and for the patient.", why: "Four eyes see more: wires and cable cars are the biggest danger near the scene." },
		{ id: "cr-sight", g: "crew", ch: "crew", st: "3", t: "Patient in sight?", say: "Do you have the patient in sight?", why: "When you are close to the site." },
		{ id: "cr-land", g: "crew", ch: "crew", st: "4", t: "Landing at the scene", say: "Landing site in sight, landing now.", why: "Tells the crew to get ready for the door." },
		{ id: "cr-hover", g: "crew", ch: "crew", st: "4", t: "Hovering at the scene", say: "Hovering, ready for you.", why: "When you cannot land: the crew leaves the aircraft in the hover." },
		{ id: "cr-door", g: "crew", ch: "crew", st: "4", t: "Door open", say: "Door is open.", why: "After 'SAR techs at the door' - you have landed or hover steady.", ans: "Copy, it's open." },
		{ id: "cr-deploy", g: "crew", ch: "crew", st: "4", t: "Deploy now", say: "Deploy now.", why: "The crew leaves the aircraft and searches for the patient.", ans: "Copy, deploying now." },
		{ id: "cr-status", g: "crew", ch: "crew", st: "4", t: "Status check", say: "Status check?", why: "News from the crew while they are outside.", ans: "We're outside and searching ..." },
		{ id: "cr-long", g: "crew", ch: "crew", st: "4", t: "How long do you need?", say: "How long do you need?", why: "To plan your fuel on scene." },
		{ id: "cr-fuel", g: "crew", ch: "crew", st: "4", t: "Fuel check", say: "Fuel check: we have about {sceneMin} minutes on scene.", why: "Fuel to the hospital and a 20 minute reserve are taken off - the rest is time on scene." },
		{ id: "cr-equip", g: "crew", ch: "crew", st: "4", t: "More equipment?", say: "Do you need more equipment from the aircraft?", why: "For example the stretcher or the vacuum mattress." },
		{ id: "cr-secure", g: "crew", ch: "crew", st: "7", t: "Patient secured?", say: "Is the patient secured? Ready for takeoff to the hospital?", why: "Before you lift off from the scene.", ans: "Lukas is onboard and secured ..." },
		{ id: "cr-how", g: "crew", ch: "crew", st: "7", t: "How is the patient?", say: "How is the patient doing?", why: "News from the back on the way to the hospital." },
		{ id: "cr-change", g: "crew", ch: "crew", st: "7", t: "Tell me about changes", say: "Tell me if the patient's condition changes.", why: "So that you can ask ATC for priority or a nearer hospital." },
		{ id: "cr-2min", g: "crew", ch: "crew", st: "7", t: "Two minutes to the hospital", say: "Two minutes to the hospital, prepare for landing.", why: "The crew prepares the patient for the handover." },
		{ id: "cr-landed", g: "crew", ch: "crew", st: "8", t: "Landed at the hospital", say: "Landed at the hospital, you can take the patient out.", why: "On the helipad, engines at idle." },
		{ id: "cr-back", g: "crew", ch: "crew", st: "8", t: "Back to base?", say: "Patient handed over? Ready to go back to base.", why: "When the crew is back on board." },
		{ id: "cr-done", g: "crew", ch: "crew", st: "1", t: "Mission complete", say: "Good job everyone, mission complete.", why: "The end of the mission." },
		{ id: "cr-turb", g: "crew", ch: "crew", st: "", t: "Turbulence ahead", say: "Hold on, turbulence ahead.", why: "Any time - the crew and the patient in the back." },
		{ id: "cr-ga", g: "crew", ch: "crew", st: "", t: "Go-around", say: "Go-around, we try again.", why: "When the approach to the site or the helipad does not work out." },
		// SAR on scene
		{ id: "sar-start", g: "sar", ch: "skyops", st: "4", t: "Commencing search", say: "SkyOps, {cs}, on scene, commencing search, expanding square.", why: "Choose the pattern on the MAP page (SEARCH PATTERN)." },
		{ id: "sar-sight", g: "sar", ch: "skyops", st: "4", t: "Survivor sighted", say: "SkyOps, {cs}, survivor sighted at the incident site, preparing to land.", why: "Then the landing site check (MAP page)." },
		{ id: "sar-none", g: "sar", ch: "skyops", st: "4", t: "Search complete - nothing found", say: "SkyOps, {cs}, search area complete, nothing found, request instructions.", why: "SkyOps may give a new area." },
		{ id: "sar-bingo", g: "sar", ch: "skyops", st: "4", t: "Bingo fuel", say: "SkyOps, {cs}, bingo fuel, leaving the search area, returning to {base}.", why: "Fuel for the way back plus reserve only - leave now." },
		// distress
		{ id: "dis-mayday", g: "distress", ch: "atc", st: "", t: "MAYDAY", say: "MAYDAY MAYDAY MAYDAY, {station}, {cs}, {type}, engine failure, forced landing, {posRel}, {alt} feet, persons on board unknown.", why: "Grave and imminent danger. Change 'engine failure' to your emergency. Squawk 7700. Without contact: 121.5." },
		{ id: "dis-pan", g: "distress", ch: "atc", st: "", t: "PAN PAN", say: "PAN PAN, PAN PAN, PAN PAN, {station}, {cs}, {type}, low fuel, request direct to {hosp}, {posRel}, {alt} feet.", why: "Urgent but no immediate danger, e.g. a patient getting worse or low fuel." },
		{ id: "dis-relay", g: "distress", ch: "atc", st: "", t: "MAYDAY RELAY", say: "MAYDAY RELAY, MAYDAY RELAY, MAYDAY RELAY, {station}, {cs}, I have received a MAYDAY from a hiker, {posRel}.", why: "For somebody who cannot call himself." }
	];
	var GROUPS = [["skyops", "SkyOps dispatch"], ["atc", "HEMS / ATC"], ["crew", "Crew (intercom)"], ["sar", "SAR on scene"], ["distress", "Distress"]];
	function fill(text, V) {
		return text.replace(/\{(\w+)\}/g, function (m0, k) { return V[k] ? V[k] : "[" + k + "]"; });
	}
	function fillHtml(text, V) {
		return esc(text).replace(/\{(\w+)\}/g, function (m0, k) { return V[k] ? '<span class="val">' + esc(V[k]) + "</span>" : '<span class="val miss">' + k + "</span>"; });
	}
	function doneKey(id) { var m = R.ctx().mission; return (m ? m.id : "x") + ":" + id; }
	function isDone(id) { return !!A.done[doneKey(id)]; }
	function nextCall(st) {
		var hasMission = !!R.ctx().mission;
		for (var i = 0; i < CALLS.length; i++) {
			var c = CALLS[i];
			if (c.id === "so-req" && hasMission) continue;          // a mission is there already: no need to ask for one
			if (c.st === st && c.ch !== "crew" && !isDone(c.id)) return c;
		}
		return null;
	}
	// the next crew call of this status (intercom), shown as its own row next to NEXT
	function nextCrew(st) {
		for (var i = 0; i < CALLS.length; i++) { var c = CALLS[i]; if (c.st === st && c.ch === "crew" && !isDone(c.id) && !A.crewSent[doneKey(c.id)]) return c; }
		return null;
	}

	// ---------- sending (SayIntentions sayAs) ----------
	var armed = null, armT = 0;
	// crew: INTERCOM2 (tested: the crew - GUIDE - hears it there and answers); radio calls: the COM
	// with the frequency of the call, else COM1 (after TUNE)
	function channelFor(call, V) { return radioFor(call, V).ch; }
	function send(text, ch, id) {
		var c = R.ctx();
		if (!sendOn()) { c.toast("Sending is off (VFRaTc SETTINGS > RESQ)"); return; }
		if (!c.apiKey) { c.toast("No SayIntentions flight - nothing sent"); return; }
		if (text.indexOf("[") >= 0) { c.toast("Fill the red values first"); return; }
		var url = "https://apipri.sayintentions.ai/sapi/sayAs?api_key=" + encodeURIComponent(c.apiKey) + "&channel=" + ch + "&message=" + encodeURIComponent(text.slice(0, 255));
		fetch(url, { cache: "no-store" }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
			if (d && d.error) { c.toast("SayIntentions: " + d.error); return; }
			c.toast("Sent on " + ch);
			var isCrew = id && CALLS.some(function (x) { return x.id === id && x.ch === "crew"; });
			if (id && isCrew) { A.crewSent[doneKey(id)] = 1; save(); }      // crew: stays active, the CREW row goes on to the next one
			else if (id) { A.done[doneKey(id)] = 1; save(); }
			setTimeout(R.pollMission, 4000); setTimeout(R.pollMission, 9000);
			render();
		}).catch(function () { c.toast("Not sent - SayIntentions not reachable"); });
	}
	// SEND: one tap transmits; the same call again within 3 s is ignored (double tap)
	var lastSend = "", lastSendAt = 0;
	function sendTap(key, text, ch, id) {
		if (key === lastSend && Date.now() - lastSendAt < 3000) return;
		lastSend = key; lastSendAt = Date.now();
		send(text, ch, id);
	}
	function sendBtn(key, ch, why) {
		if (why) return '<span class="btn off" title="' + esc(why) + '" data-why="' + esc(why) + '">SEND</span>';
		if (!ch) return '<span class="btn" style="opacity:0.5" title="intercom">SAY IT</span>';
		return '<span class="btn go' + (armed === key ? " arm" : "") + '" data-send="' + esc(key) + '">' + (armed === key ? "SEND " + ch + "?" : "SEND") + "</span>";
	}

	// ---------- MISSION page ----------
	function tilesHtml() {
		var c = R.ctx(), m = c.mission, me = c.me, V = vals(), T = c.T, sim = c.sim, h3 = c.h3;
		var t = function (k, v, sub, cls) { return '<div class="tile"><small>' + k + "</small><b>" + esc(v) + "</b>" + (sub != null ? '<em class="' + (cls || "") + '">' + esc(sub) + "</em>" : "") + "</div>"; };
		var out = t("CALLSIGN", V.cs || "-", V.type || "");
		out += t("MISSION", m ? String(m.type || "").toUpperCase() : "NONE", m ? "#" + m.id + " " + String(m.status || "").toUpperCase() : "ask SkyOps on 122.11", m ? "r" : "w");
		if (T && me) {
			var d = c.distNm(me.lat, me.lon, T.lat, T.lon), b = c.brg(me.lat, me.lon, T.lat, T.lon), spd = me.gs > 20 ? me.gs : me.tas;
			out += t("TO " + T.short, (d < 1 ? d.toFixed(2) : c.nmTxt(d)) + " NM " + h3(c.mag(b, T.lat, T.lon)) + "°", spd > 20 ? "ETE " + Math.round(d / spd * 60) + " min" : "");
		} else out += t("TARGET", "-", "");
		var st = curStatus(), sn = STATUS.filter(function (x) { return x[0] === st; })[0];
		out += t("STATUS", st, sn ? sn[1] : "");
		if (sim && sim.fuelLb > 0 && sim.flowPph > 1) {
			var min = sim.fuelLb / sim.flowPph * 60, back = "";
			if (T && me && me.gs > 20) back = "";
			out += t("FUEL", Math.round(min) + " MIN", Math.round(sim.fuelLb) + " lb", min < 30 ? "r" : min < 45 ? "w" : "");
		} else out += t("FUEL", sim && sim.fuelLb > 0 ? Math.round(sim.fuelLb) + " lb" : "-", "");
		out += t("ALT", me && isFinite(me.msl) ? Math.round(me.msl).toLocaleString("en") : "-", me && isFinite(me.agl) ? Math.round(me.agl) + " ft AGL" : "");
		// COM1 / COM2 - and when SkyOps (122.110) is on neither: a button to tune COM1 to it
		out += '<div class="tile"><small>COM1 / COM2</small><b>' + (V.com1 ? Number(V.com1).toFixed(3) : "-") + " / " + (V.com2 ? Number(V.com2).toFixed(3) : "-") + "</b>" +
			(V.skyCh ? '<em>SkyOps on ' + V.skyCh + "</em>" : '<em class="w">SkyOps 122.110 not tuned</em><span class="btn tune" data-tune="122.110">TUNE SKYOPS</span>') + "</div>";
		return out;
	}
	function missionHtml() {
		var c = R.ctx(), m = c.mission, V = vals();
		var h = '<div class="pg"><div class="tiles" id="tiles">' + tilesHtml() + "</div>";
		if (!m) {
			if (c.note) h += '<div class="panel"><div class="chip o" style="display:block;padding:6px 9px">' + esc(c.note.title || "") + ' <span style="font-weight:normal">' + esc(c.note.message || "") + "</span></div></div>";
			return h + '<div class="panel"><div class="cap red">NO MISSION</div><div class="mtitle">Ask SkyOps for a mission</div>' +
				'<div class="mut">Tune 122.11 and call: <b style="color:#fff">"SkyOps, ' + esc(V.cs || "[callsign]") + ', requesting a search and rescue mission."</b> - or use RADIO &gt; SkyOps dispatch. The mission appears here and on the MAP as soon as SkyOps has given it.</div></div></div>';
		}
		var phase = String(m.mission_phase || ""), fi = flowIndex(phase), st = curStatus();
		var tl = c.targets, hosp = tl.filter(function (x) { return x.k === "hosp"; })[0], base = tl.filter(function (x) { return x.k === "base"; })[0];
		var site = tl[0], elev = c.targetElevFt(site);
		var near = c.obstNear(m.lat, m.lon, Math.max(1.5, (Number(m.search_radius_miles) || 0) * 0.869)).filter(function (x) { return x.o.kind === "cable" || x.o.kind === "power"; });
		var me = c.me;
		h += '<div class="cols"><div class="c1">';
		h += '<div class="panel"><div class="cap red">' + esc(String(m.type || "").toUpperCase()) + ' MISSION <span class="r">from SkyOps - 122.11</span></div>' +
			'<div class="mtitle">' + esc(m.short_description || "SkyOps mission") + "</div>" +
			'<div class="kv"><span class="k">SCENE</span><span class="v"><span class="chip g" data-copy="' + esc(V.sitePos) + '">' + esc(V.sitePos) + "</span>" + (elev != null ? '<span class="chip g">' + elev.toLocaleString("en") + " ft</span>" : "") + (V.sceneRel ? ' <span class="mut">' + esc(V.sceneRel) + "</span>" : "") + "</span></div>" +
			'<div class="kv"><span class="k">HAZARDS</span><span class="v">' + (near.length ? '<span class="chip o">' + near.length + " wires / cables within " + c.nmTxt(Math.max(1.5, (Number(m.search_radius_miles) || 0) * 0.869)) + " NM</span>" + '<span class="chip o">nearest ' + c.nmTxt(near[0].d) + " NM " + c.h3(near[0].b) + "°</span>" : '<span class="mut">no mapped wires near the site (or not loaded yet)</span>') +
			(me && isFinite(me.wdir) ? ' <span class="mut">wind ' + c.h3(me.wdir) + "/" + Math.round(me.wspd) + "</span>" : "") + "</span></div>" +
			(hosp ? '<div class="kv"><span class="k">HOSPITAL</span><span class="v"><span class="chip b">' + esc(V.hosp) + "</span>" + esc(hosp.icao) + ' <span class="mut">' + c.nmTxt(c.distNm(m.lat, m.lon, hosp.lat, hosp.lon)) + " NM from the site" + (hosp.apt && (hosp.apt[7] || []).length ? " - helipad" : "") + "</span></span></div>" : "") +
			'<div class="kv"><span class="k">BASE</span><span class="v">' + esc(V.base || m.airport || "-") + (base ? ' <span class="mut">' + c.nmTxt(c.distNm(m.lat, m.lon, base.lat, base.lon)) + " NM from the site</span>" : "") + "</span></div>" +
			'<details style="margin-top:8px"><summary class="mut" style="color:#6aa7e0">Full briefing (tap)</summary><div class="mut" style="margin-top:6px">' + esc(m.message_to_pilot || m.description || "") + "</div></details></div>";
		h += '<div class="panel"><div class="cap">STATUS <span class="r">automatic from the SkyOps phase - tap to set it yourself</span></div><div class="status">' +
			STATUS.map(function (s, i) {
				var idx = STATUS.map(function (x) { return x[0]; }).indexOf(st);
				return '<b class="' + (s[0] === st ? "on" : i < idx ? "done" : "") + '" data-status="' + s[0] + '">' + s[0] + "<small>" + s[1] + "</small></b>";
			}).join("") + "</div></div>";
		h += '<div class="panel"><div class="cap">MISSION FLOW <span class="r">SkyOps phase: ' + esc(phase || "-") + "</span></div><div class=\"flow\">" +
			FLOW.map(function (f, i) { return '<div class="fl' + (i < fi ? " done" : i === fi ? " now" : "") + '"><span class="n">' + (i + 1) + '</span><span class="t"><b>' + esc(f.t) + "</b>" + (i === fi ? "<span>" + esc(f.d) + "</span>" : "") + "</span></div>"; }).join("") + "</div></div>";
		h += '</div><div class="c2">';
		// target quick switch
		h += '<div class="panel"><div class="cap">TARGET <span class="r">course on the MAP</span></div><div class="tabs">' +
			tl.map(function (x) { return '<b class="' + (c.T && x.k === c.T.k ? "on" : "") + '" data-tgt="' + x.k + '" style="' + (c.T && x.k === c.T.k ? "background:" + x.color + ";color:#fff" : "") + '">' + esc(x.btn) + "</b>"; }).join("") +
			'<b data-page="map">MAP &gt;</b></div></div>';
		// comms
		var seenMsg = {};
		var list = (c.comms || []).slice().sort(function (a, b) { return b.id - a.id; }).filter(function (e) {
			if (!e.incoming_message && !e.outgoing_message) return false;
			// SkyOps sends its briefing twice: a message already shown (same station, same words) only once
			var k = (e.position || "") + "|" + (e.incoming_message || "") + "|" + String(e.outgoing_message || "").replace(/^[A-Za-z0-9-]+,s*/, "").toLowerCase();
			if (seenMsg[k]) return false;
			seenMsg[k] = 1;
			return true;
		}).slice(0, 6);
		h += '<div class="panel"><div class="cap">COMMS <span class="r">newest first</span></div>';
		if (c.note) h += '<div class="chip o" style="display:block;margin:0 0 8px;padding:6px 9px">' + esc(c.note.title || "") + ' <span style="font-weight:normal">' + esc(c.note.message || "") + "</span></div>";
		if (!list.length) h += '<div class="mut">No radio messages yet.</div>';
		list.forEach(function (e) {
			var p = String(e.position || ""), who = p === "SKYOPS" ? "SKYOPS" : p === "GUIDE" ? "CREW" : (e.station_name || p || "ATC");
			var cls = p === "SKYOPS" ? "so" : p === "GUIDE" ? "cr" : "";
			h += '<div class="msg"><span class="w ' + cls + '">' + esc(String(who).toUpperCase().slice(0, 12)) + "<br>" + esc(String(e.stamp_zulu || "").slice(11, 16)) + 'Z</span><span class="x">' +
				(e.incoming_message ? '<span class="you">you: ' + esc(e.incoming_message) + "</span>" : "") + esc(e.outgoing_message || "") + "</span></div>";
		});
		// readback of the newest ATC / SkyOps message
		var last = list.filter(function (e) { return e.outgoing_message && e.position !== "GUIDE" && !/say again|no speech/i.test(e.outgoing_message); })[0];
		if (last) {
			var rb = last.position === "SKYOPS" ? "Copy, " + (V.cs || "") : String(last.outgoing_message).replace(/[.!]+\s*$/, "").slice(0, 200) + ", " + (V.cs || "");
			// read back on the frequency the message came on (SkyOps 122.110, the ATC station)
			var rbF = last.position === "SKYOPS" ? 122.11 : Number(last.frequency) || 0, ch = rbF ? onCom(rbF, V) : "COM1";
			var rbWhy = ch ? "" : "Tune " + rbF.toFixed(3) + " first - the message came on it";
			h += '<div class="callrow"><span class="k">READBACK</span><span class="x">' + esc(rb) + '</span><span class="bs"><span class="btn" data-copy="' + esc(rb) + '">COPY</span>' + sendBtn("rb|" + ch + "|" + rb, ch, rbWhy) + (rbWhy ? tuneBtn(rbF) : "") + "</span></div>";
		}
		var nx = nextCall(st);
		if (nx) {
			var txt = fill(nx.say, V), ch2 = channelFor(nx, V);
			h += '<div class="callrow"><span class="k">NEXT<br><span style="color:#7d8690;font-weight:normal">' + esc(nx.t.split(" (")[0]) + '</span></span><span class="x">' + fillHtml(nx.say, V) + '</span><span class="bs"><span class="btn" data-copy="' + esc(txt) + '">COPY</span>' + sendBtn("call|" + nx.id, ch2, blockedWhy(nx, V)) + tuneBtn(radioFor(nx, V).tune) + '<span class="btn" data-skip="' + nx.id + '">SKIP</span></span></div>';
		}
		var nc = nextCrew(st);
		if (nc) {
			var ct = fill(nc.say, V);
			h += '<div class="callrow"><span class="k" style="color:#6aa7e0">CREW<br><span style="color:#7d8690;font-weight:normal">' + esc(nc.t) + '</span></span><span class="x">' + fillHtml(nc.say, V) + '</span><span class="bs"><span class="btn" data-copy="' + esc(ct) + '">COPY</span>' + sendBtn("call|" + nc.id, "INTERCOM2") + '<span class="btn" data-skip="' + nc.id + '">SKIP</span></span></div>';
		}
		h += "</div>";
		var crew = CALLS.filter(function (x) { return x.ch === "crew" && (x.st === st || x.st === ""); });
		if (crew.length) h += '<div class="panel"><div class="cap">CREW (INTERCOM) <span class="r">SEND: on the intercom, the crew answers</span></div>' + crew.map(function (x) {
			var t2 = fill(x.say, V), done2 = false;      // crew calls never grey: ask as often as you like
			return '<div class="callrow"' + (done2 ? ' style="opacity:0.5"' : "") + '><span class="k" style="color:#6aa7e0">' + esc(x.t) + '</span><span class="x">' + fillHtml(x.say, V) + '</span><span class="bs"><span class="btn" data-copy="' + esc(t2) + '">COPY</span>' + sendBtn("call|" + x.id, "INTERCOM2") + "</span></div>";
		}).join("") + "</div>";
		h += "</div></div></div>";
		return h;
	}

	// ---------- RADIO page ----------
	function radioHtml() {
		var V = vals(), st = curStatus();
		var h = '<div class="pg"><div class="grp">' + GROUPS.map(function (g) { return '<b class="' + (A.grp === g[0] ? "on" : "") + (g[0] === "distress" ? " dis" : "") + '" data-grp="' + g[0] + '">' + g[1] + "</b>"; }).join("") + "</div>";
		var list = CALLS.filter(function (c) { return c.g === A.grp; });
		var nd = list.filter(function (c) { return isDone(c.id); }).length;
		h += '<div class="cols"><div class="c1">';
		list.forEach(function (c) {
			var open = A.open[c.id], done = isDone(c.id), txt = fill(c.say, V), ch = channelFor(c, V);
			h += '<div class="call' + (open ? " open" : "") + (done ? " done" : "") + '"><div class="hd" data-open="' + c.id + '"><span class="ck" data-tick="' + c.id + '"></span><span class="tt">' + esc(c.t) +
				(c.st === st && !done && c.ch !== "crew" ? '<span class="tag">now</span>' : "") + (c.ch === "skyops" && !V.skyCh ? '<span class="tag o">tune 122.11</span>' : "") + "</span></div>" +
				'<div class="bd"><div class="say">' + fillHtml(c.say, V) + "</div>" + (c.why ? '<div class="why">' + esc(c.why) + "</div>" : "") + (c.ans ? '<div class="ans">expect: <b>' + esc(c.ans) + "</b></div>" : "") +
				'<div class="acts"><span class="btn" data-copy="' + esc(txt) + '">COPY</span>' + sendBtn("call|" + c.id, ch, blockedWhy(c, V)) + tuneBtn(radioFor(c, V).tune) + (ch ? ' <span class="mut" style="font-size:11px">' + ch + (c.ch === "skyops" ? " (SkyOps)" : c.ch === "crew" ? " (crew)" : "") + "</span>" : "") + "</div></div></div>";
		});
		h += '</div><div class="c2"><div class="panel"><div class="cap">THIS GROUP <span class="r">' + nd + " / " + list.length + ' done</span></div><div class="mut">Values in green come from the mission, SayIntentions and the sim; red ones are missing. Ticks are kept per mission.</div>' +
			'<div class="kv"><span class="k">CALLSIGN</span><span class="v">' + esc(V.cs || "-") + "</span></div>" +
			'<div class="kv"><span class="k">STATION</span><span class="v">' + esc(V.station || "- (SkyOps / none)") + "</span></div>" +
			'<div class="kv"><span class="k">SKYOPS</span><span class="v">' + (V.skyCh ? "122.11 on " + V.skyCh : '<span style="color:#f0c890">122.11 not tuned</span>') + "</span></div>" +
			'<div class="kv"><span class="k">STATUS</span><span class="v">' + st + "</span></div>" +
			'<div style="margin-top:8px"><span class="btn" data-reset="1" style="margin-left:0">RESET TICKS</span></div></div>' +
			'<div class="panel"><div class="cap">HOW IT WORKS</div><div class="mut">COPY puts the text on the clipboard - speak it with push to talk. SEND makes SayIntentions transmit it for you (one tap). SkyOps calls go out on the radio with 122.11, ATC calls on COM1. Crew calls go out on the intercom (INTERCOM2) - the SkyOps crew answers there.</div></div>' +
			"</div></div></div>";
		return h;
	}

	// ---------- REFERENCE page ----------
	function refHtml() {
		var tb = function (rows) { return '<table class="tbl">' + rows.map(function (r) { return "<tr><td>" + r[0] + "</td><td>" + r[1] + "</td></tr>"; }).join("") + "</table>"; };
		return '<div class="pg"><div class="cols"><div class="c1">' +
			'<div class="panel"><div class="cap">STATUS CODES (BOS FMS, GERMANY)</div>' + tb([["1", "free on the radio - on the way back, ready for a new mission"], ["2", "at base / station, ready"], ["3", "mission accepted - en route"], ["4", "on scene"], ["7", "patient on board - transport"], ["8", "at the hospital / destination"], ["5", "request to speak"], ["6", "not available"]]) + "</div>" +
			'<div class="panel"><div class="cap">SKYOPS PHASES (SEEN IN A TEST FLIGHT)</div>' + tb([["Mission Start", "mission given - fly to the site"], ["Nearing Incident Site", "close to the site - look out"], ["Arrived At Incident Site", "you are there"], ["Landing Or Hovering Above Scene", "land or hover - crew asks for the door"], ["Search And Rescue", "crew outside, searching and treating"], ["Returning To Aircraft", "crew coming back with the patient"], ["Boarding With Patient", "patient on board - fly to the hospital"]]) +
			'<div class="mut" style="margin-top:6px">The phases after the hospital are not recorded yet.</div></div>' +
			'<div class="panel"><div class="cap">SEARCH PATTERNS (IAMSAR)</div>' + tb([["Expanding square (SS)", "start over the datum, legs 1-1-2-2-3-3 x spacing, 90° turns. Position fairly exact."], ["Sector (VS)", "three triangles through the datum, 120° turns, 30° shift. Small area, e.g. a person on a slope."], ["Parallel track (PS)", "parallel legs across a large area, spacing = visibility range."], ["Contour (mountains)", "fly the slope at a constant height, then step down 500 ft. Search from the top downwards."], ["Spacing", "helicopter at 60-90 kt, person in the open: 0.1-0.3 NM."]]) + "</div>" +
			'</div><div class="c2">' +
			'<div class="panel"><div class="cap">LANDING SITE</div>' + tb([["High recce", "orbit at about 500 ft above: wires, pylons, cable cars, people"], ["5 S", "Size, Shape, Slope, Surface, Surroundings"], ["Wind", "approach into wind, escape route downhill / into the valley"], ["Low recce", "fly the approach once, then commit"], ["Power", "hover power at the elevation and temperature?"]]) + "</div>" +
			'<div class="panel"><div class="cap red">DISTRESS</div>' + tb([["MAYDAY", "station, callsign, type, emergency, intention, position, altitude, persons on board"], ["PAN PAN", "urgent, no immediate danger"], ["7700", "emergency squawk"], ["7600", "radio failure"], ["121.5", "emergency frequency"]]) + "</div>" +
			'<div class="panel"><div class="cap">WIRES - ALPS</div><div class="mut">Cable cars, goods ropes and power lines cross valleys high above the ground and are hard to see. On the MAP: magenta dashed = cable car / rope, orange = power line. Unmapped goods ropes are common in the Alps - look for pylons and stations.</div></div>' +
			"</div></div></div>";
	}

	// ---------- SETUP page ----------
	var qrSvg = "";
	function setupHtml() {
		var c = R.ctx(), V = vals();
		var row = function (k, v) { return '<div class="row"><span class="k">' + k + '</span><span class="x">' + v + "</span></div>"; };
		var ok = function (b, t) { return '<span style="color:' + (b ? "#46c28a" : "#f0c890") + '">' + t + "</span>"; };
		if (!qrSvg && c.LINK) loadQr();
		return '<div class="pg"><div class="cols"><div class="c1"><div class="panel"><div class="cap">CONNECTION</div>' +
			row("VFRaTc Link", ok(c.LINK, c.LINK ? "this page comes from the Link" : "not via the Link")) +
			row("Sim position", ok(!!c.sim, c.sim ? "live (SimConnect)" : "no - SayIntentions position (slow)")) +
			row("SayIntentions", ok(!!c.si, c.si ? "running" : "not reachable")) +
			row("SkyOps mission", ok(!!c.mission, c.mission ? "#" + c.mission.id + " - " + esc(c.mission.mission_phase || "") : "none")) +
			"</div>" +
			'<div class="panel"><div class="cap">CALLSIGN</div><div class="mut" style="margin-bottom:6px">From SayIntentions: <b style="color:#fff">' + esc(callsign((c.si || {}).callsign) || "-") + "</b>. Enter one only to use another.</div>" +
			'<input class="inp" id="csIn" placeholder="' + esc(callsign((c.si || {}).callsign) || "Rescue D4411") + '" value="' + esc(A.cs) + '"/></div>' +
			'<div class="panel"><div class="cap">SENDING</div><div class="tg' + (A.send ? " on" : "") + '" data-sendtg="1" style="border:none"><i></i>SEND transmits through SayIntentions (sayAs)</div>' +
			'<div class="mut">Off: only COPY. SkyOps calls go out on the radio with 122.11 tuned.</div></div></div>' +
			'<div class="c2"><div class="panel"><div class="cap">TABLET</div>' + (c.LINK ? '<div class="mut" style="margin-bottom:8px">Scan with the tablet (same network):</div><div class="qr" id="qrBox">' + (qrSvg || "...") + "</div>" : '<div class="mut">Start VFRaTc Link on the sim PC and scan its QR code.</div>') + "</div>" +
			'<div class="panel"><div class="cap">ABOUT</div><div class="mut">RESQaTc prototype - SayIntentions SkyOps rescue missions. Map data: open flightmaps, OpenStreetMap, Esri, sim airports via VFRaTc Link.</div></div></div></div></div>';
	}
	function loadQr() {
		qrSvg = "...";
		fetch("/api/qr").then(function (r) { return r.json(); }).then(function (q) {
			var rows = q.rows || [], n = rows.length, s = 5, out = '<svg width="' + (n * s) + '" height="' + (n * s) + '" viewBox="0 0 ' + n + " " + n + '" shape-rendering="crispEdges">';
			rows.forEach(function (r, y) { for (var x = 0; x < r.length; x++) if (r.charAt(x) === "1") out += '<rect x="' + x + '" y="' + y + '" width="1" height="1" fill="#000"/>'; });
			qrSvg = out + '</svg><div style="color:#000;font-size:11px;margin-top:4px">' + esc(q.url) + "</div>";
			if (A.page === "setup") render();
		}).catch(function () { qrSvg = ""; });
	}

	// ---------- rendering and events ----------
	function render() {
		header();
		var p = A.page;
		if (p === "map") return;
		var el = $("pg-" + p), sc = el.scrollTop;
		var openD = [].map.call(el.querySelectorAll("details"), function (x) { return x.open; });
		if (p === "mission") el.innerHTML = missionHtml();
		else if (p === "radio") el.innerHTML = radioHtml();
		else if (p === "ref") { if (!el.innerHTML) el.innerHTML = refHtml(); }
		else if (p === "setup") { if (document.activeElement && document.activeElement.id === "csIn") return; el.innerHTML = setupHtml(); }
		[].forEach.call(el.querySelectorAll("details"), function (x, i) { if (openD[i]) x.open = true; });
		el.scrollTop = sc;
	}
	function tick() {
		header();
		if (A.page === "mission" && $("tiles")) $("tiles").innerHTML = tilesHtml();
	}
	document.addEventListener("click", function (e) {
		var el = e.target.closest("[data-page],[data-act],[data-tune],[data-why],[data-copy],[data-send],[data-skip],[data-status],[data-grp],[data-open],[data-tick],[data-reset],[data-sendtg],[data-tgt]");
		if (!el || !el.closest("#hdr,#pg-mission,#pg-radio,#pg-ref,#pg-setup")) return;
		var c = R.ctx(), d = el.dataset;
		if (d.page) { show(d.page); return; }
		if (d.tune) {
			var hz = Math.round(Number(d.tune) * 1000) * 1000;
			c.toast(R.simEvent && R.simEvent("COM_RADIO_SET_HZ", hz) ? "COM1 " + d.tune + " - SayIntentions shows it in a few seconds" : "Not tuned - VFRaTc Link is not connected");
			return;
		}
		if (d.act === "refresh") { R.pollMission(); c.toast("refreshing ..."); return; }
		if (d.tgt) { R.setTarget(d.tgt); render(); return; }
		if (d.copy !== undefined && !d.send) { c.copyText(d.copy); return; }
		if (d.why) { c.toast(d.why); return; }
		if (d.send) {
			var k = d.send, parts = k.split("|"), V = vals();
			if (parts[0] === "rb") { if (!parts[1]) { c.toast("Tune the frequency of the message first"); return; } sendTap(k, parts.slice(2).join("|"), parts[1], null); }
			else {
				var call = CALLS.filter(function (x) { return x.id === parts[1]; })[0];
				if (!call) return;
				var why = blockedWhy(call, V);
				if (why) { c.toast(why); return; }
				sendTap(k, fill(call.say, V), channelFor(call, V), call.id);
			}
			return;
		}
		if (d.skip) {
			var crewSkip = CALLS.some(function (q) { return q.id === d.skip && q.ch === "crew"; });
			if (crewSkip) A.crewSent[doneKey(d.skip)] = 1; else A.done[doneKey(d.skip)] = 1;
			save(); render(); return;
		}
		if (d.status) { var m = c.mission; if (m) { A.status = { id: m.id, phase: String(m.mission_phase || ""), s: d.status }; save(); render(); } return; }
		if (d.grp) { A.grp = d.grp; save(); render(); return; }
		if (d.tick) { e.stopPropagation(); var key = doneKey(d.tick); if (A.done[key]) delete A.done[key]; else A.done[key] = 1; save(); render(); return; }
		if (d.open) { A.open[d.open] = !A.open[d.open]; save(); render(); return; }
		if (d.reset) { var pre = (c.mission ? c.mission.id : "x") + ":"; Object.keys(A.done).forEach(function (k2) { if (k2.indexOf(pre) === 0) delete A.done[k2]; }); save(); render(); return; }
		if (d.sendtg) { A.send = !A.send; save(); render(); return; }
	});
	document.addEventListener("change", function (e) {
		if (e.target.id === "csIn") { A.cs = e.target.value.trim(); save(); render(); }
	});

	show(A.page);
	setInterval(tick, 1000);
	setInterval(function () { if (A.page !== "map" && !(document.activeElement && document.activeElement.id === "csIn")) render(); }, 8000);
	return { data: function () { if (A.page !== "map") render(); } };
})();
