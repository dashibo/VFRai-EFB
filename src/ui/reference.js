// VFRaTc - emergency reference cards (EMERGENCY tab): squawk codes, light signals
// from the tower, interception, radio failure. EASA SERA / ICAO Annex 2.
// ASCII only (sim fonts). Lamps are filled circles (no strokes).

function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

// steady light = one big lamp, series of flashes = three small lamps
function lamp(color, flashing) {
	if (!flashing) return '<span class="vf-lamps"><span class="vf-lamp ' + color + '"></span></span>';
	return '<span class="vf-lamps"><span class="vf-lamp sm ' + color + '"></span><span class="vf-lamp sm ' + color + '"></span><span class="vf-lamp sm ' + color + '"></span></span>';
}

function rows(list) {
	return list.map(function (r) {
		return '<div class="vf-rrow"><span class="vf-rk">' + r[0] + '</span><span class="vf-rv">' + esc(r[1]) + "</span></div>";
	}).join("");
}

function steps(list) {
	return list.map(function (t, i) {
		return '<div class="vf-rrow"><span class="vf-rn">' + (i + 1) + '</span><span class="vf-rv">' + esc(t) + "</span></div>";
	}).join("");
}

function sub(t) { return '<div class="vf-sub">' + esc(t) + "</div>"; }
function note(t) { return '<div class="vf-rnote">' + esc(t) + "</div>"; }
function code(c) { return '<span class="vf-rcode">' + esc(c) + "</span>"; }

export var REFERENCE = [
	{
		id: "REF_SQUAWK", kind: "emerg", tag: "EMERG", title: "Squawk Codes",
		body: function () {
			return rows([
				[code("7000"), "VFR conspicuity code - fly with it when ATC gave you no code (most of Europe and the UK)."],
				[code("7700"), "Emergency (MAYDAY). Set it at once unless ATC already gave you a code and is working with you."],
				[code("7600"), "Radio failure - you cannot talk to ATC."],
				[code("7500"), "Unlawful interference (hijack). Never set it by mistake - and never as a test."],
			]) + note("Changing the code: avoid passing 7500 / 7600 / 7700 on the way (e.g. 7000 -> 7700 is fine, 1234 -> 7500 is not). Keep ALT / Mode C on. IDENT only when ATC asks. Country listening squawks: see the COUNTRY page.") +
				note("Distress / emergency frequency: 121.500 MHz.");
		},
	},
	{
		id: "REF_LIGHTS", kind: "emerg", tag: "EMERG", title: "Light Signals from the Tower",
		body: function () {
			var r = function (l, t) { return '<div class="vf-rrow">' + l + '<span class="vf-rv">' + esc(t) + "</span></div>"; };
			return sub("TO AIRCRAFT IN FLIGHT") +
				r(lamp("green"), "Steady green: cleared to land.") +
				r(lamp("red"), "Steady red: give way to other aircraft and continue circling.") +
				r(lamp("green", true), "Green flashes: return for landing (the landing clearance follows as a steady green).") +
				r(lamp("red", true), "Red flashes: aerodrome unsafe - do not land.") +
				r(lamp("white", true), "White flashes: land at this aerodrome and proceed to the apron (clearances follow).") +
				r('<span class="vf-lamps"><span class="vf-lamp red pyro"></span></span>', "Red pyrotechnic (flare): whatever you were told before - do not land for the time being.") +
				sub("TO AIRCRAFT ON THE GROUND") +
				r(lamp("green"), "Steady green: cleared for take-off.") +
				r(lamp("red"), "Steady red: stop.") +
				r(lamp("green", true), "Green flashes: cleared to taxi.") +
				r(lamp("red", true), "Red flashes: taxi clear of the landing area in use.") +
				r(lamp("white", true), "White flashes: return to the starting point on the aerodrome.") +
				sub("HOW YOU ACKNOWLEDGE") +
				rows([
					["AIR", "By day: rock the wings (not on base or final). At night: flash the landing lights twice, or nav lights off and on twice."],
					["GROUND", "By day: move the ailerons or the rudder. At night: flash the landing lights twice, or nav lights off and on twice."],
				]) + note("Used mostly after a radio failure - watch the tower when you join the circuit.");
		},
	},
	{
		id: "REF_RCF", kind: "emerg", tag: "EMERG", title: "Radio Failure (VFR)",
		body: function () {
			return steps([
				"Check first: volume, frequency, COM selector, headset plug, push-to-talk. Try the previous frequency or the other radio.",
				"Squawk 7600.",
				"Stay in VMC (visual conditions): keep flying VFR and land at the nearest suitable aerodrome.",
				"Keep transmitting blind - you may be heard: TRANSMITTING BLIND, callsign, position, altitude, intentions (say it twice).",
				"Do not enter airspace C / D or a control zone without a clearance, unless the published radio failure procedure (VFR chart / AIP) says how. If already cleared, follow the last clearance.",
				"At the aerodrome: join the circuit, watch the tower for light signals and acknowledge them.",
				"After landing tell ATC by phone - otherwise they may start a search.",
			]) + note("SayIntentions: check the SI app is connected and COM1 / the SI volume is up before you assume a radio failure.");
		},
	},
	{
		id: "REF_INTERCEPT", kind: "emerg", tag: "EMERG", title: "Interception by Military Aircraft",
		body: function () {
			return sub("WHAT TO DO") +
				steps([
					"Follow the interceptor's visual signals and instructions.",
					"Squawk 7700 unless ATC tells you something else.",
					"Call the intercepting unit on 121.500 MHz (callsign, position, intentions) and tell the ATC unit you are working with.",
					"Instructions by radio that differ from the visual signals: follow the visual signals and ask for clarification.",
				]) +
				sub("SIGNALS (INTERCEPTOR -> YOU)") +
				rows([
					["FOLLOW", "Rocks wings, flashes lights, then a slow level turn onto the new heading. You: rock wings, flash lights, follow."],
					["PROCEED", "Abrupt break-away: climbing turn of 90 degrees or more. You: rock wings - you may continue."],
					["LAND", "Gear down, landing lights on, flies over the runway. You: gear down (if possible), landing lights on, follow and land."],
				]) +
				sub("RADIO WORDS") +
				rows([
					["THEY SAY", "CALL SIGN (what is your callsign) - FOLLOW - DESCEND - YOU LAND - PROCEED"],
					["YOU SAY", "CALL SIGN (my callsign is) - WILCO - CAN NOT - REPEAT - AM LOST - MAYDAY - HIJACK - LAND (place) - DESCEND"],
				]);
		},
	},
	{
		id: "REF_PHONETIC", kind: "info", tag: "INFO", title: "Phonetic Alphabet and Numbers",
		body: function () {
			var A = [["A", "Alfa"], ["B", "Bravo"], ["C", "Charlie"], ["D", "Delta"], ["E", "Echo"], ["F", "Foxtrot"], ["G", "Golf"], ["H", "Hotel"], ["I", "India"], ["J", "Juliett"], ["K", "Kilo"], ["L", "Lima"], ["M", "Mike"],
				["N", "November"], ["O", "Oscar"], ["P", "Papa"], ["Q", "Quebec"], ["R", "Romeo"], ["S", "Sierra"], ["T", "Tango"], ["U", "Uniform"], ["V", "Victor"], ["W", "Whiskey"], ["X", "X-ray"], ["Y", "Yankee"], ["Z", "Zulu"]];
			var grid = "";
			for (var i = 0; i < A.length; i += 4) {
				grid += '<div class="vf-prow2">' + A.slice(i, i + 4).map(function (a) { return '<span class="vf-pcell"><span class="vf-pl">' + a[0] + "</span>" + a[1] + "</span>"; }).join("") + "</div>";
			}
			return grid + sub("NUMBERS (ENGLISH / GERMAN)") +
				rows([
					["0 - 4", "zero, wun, too, tree, fower  /  null, eins, zwo, drei, vier"],
					["5 - 9", "fife, six, seven, ait, niner  /  fuenf, sechs, sieben, acht, neun"],
					[".", "decimal (dayseemal)  /  Komma"],
					["100 / 1000", "hundred, tousand  /  hundert, tausend"],
				]) + note("Altitudes: 2500 = two thousand five hundred. Headings, squawk, QNH, frequencies: digit by digit (QNH 1013 = one zero one three).");
		},
	},
	{
		id: "REF_AIRSPACE", kind: "info", tag: "INFO", title: "Airspace Classes for VFR (SERA)",
		body: function () {
			return rows([
				[code("A"), "No VFR flights."],
				[code("B"), "Clearance and two-way radio. ATC separates all aircraft."],
				[code("C"), "Clearance and two-way radio. VFR separated from IFR, traffic information about other VFR."],
				[code("D"), "Clearance and two-way radio. Traffic information about all other traffic - you avoid it yourself."],
				[code("E"), "No clearance, radio not required for VFR (unless RMZ / TMZ). Controlled for IFR only."],
				[code("F / G"), "Uncontrolled. No clearance; FIS on request."],
				[code("RMZ"), "Radio mandatory zone: be on the frequency and report before entering - no clearance."],
				[code("TMZ"), "Transponder mandatory zone: transponder on (ALT); some countries use a listening squawk."],
				[code("CTR"), "Control zone around a controlled aerodrome (mostly D): clearance needed to enter."],
			]) + note("Country details (e.g. transponder above 5000 ft in Germany, UK ATZ / MATZ): see the COUNTRY page and the VFR chart.");
		},
	},
	{
		id: "REF_VMC", kind: "info", tag: "INFO", title: "VFR Minima - Visibility and Clouds (SERA)",
		body: function () {
			return rows([
				["FL100 +", "Visibility 8 km. Clouds: 1500 m horizontal, 1000 ft vertical."],
				["Below FL100", "Visibility 5 km. Clouds: 1500 m horizontal, 1000 ft vertical (classes B to G)."],
				["Low, F / G", "At or below 3000 ft AMSL or 1000 ft above terrain (the higher): 5 km, clear of cloud, surface in sight. Some countries allow less at low speed."],
				["CTR", "VFR take-off / landing / entering the traffic circuit: ceiling at least 1500 ft and ground visibility at least 5 km - otherwise Special VFR."],
				["Special VFR", "Only in a control zone with clearance: visibility at least 1500 m, clear of cloud, surface in sight, max 140 kt."],
				["Night", "Stricter rules (ceiling, visibility, flight plan in some countries) - check the country AIP."],
			]);
		},
	},
	{
		id: "REF_READ", kind: "info", tag: "INFO", title: "Readability Scale (Radio Check)",
		body: function () {
			return rows([
				[code("1"), "Unreadable."],
				[code("2"), "Readable now and then."],
				[code("3"), "Readable, but with difficulty."],
				[code("4"), "Readable."],
				[code("5"), "Perfectly readable."],
			]) + note("Answer to a radio check: '... readability five' (or 'reading you five'). German: 'Verstaendlichkeit fuenf'.");
		},
	},
];
