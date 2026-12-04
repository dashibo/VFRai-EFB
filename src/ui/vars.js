// VFRai - placeholders ("variables") and the spoken form of values.
//
// A phrase template is plain text with {key} placeholders, e.g.
//   "{callsign}, request taxi to holding point {holdingPoint}."
// Every key is defined in VARS: label, picker type and how its value is said.
// Only ASCII text: the sim's fonts lack arrows, dashes, degree signs etc.

export var PHONETIC = {
	A: "Alpha", B: "Bravo", C: "Charlie", D: "Delta", E: "Echo", F: "Foxtrot", G: "Golf", H: "Hotel",
	I: "India", J: "Juliett", K: "Kilo", L: "Lima", M: "Mike", N: "November", O: "Oscar", P: "Papa",
	Q: "Quebec", R: "Romeo", S: "Sierra", T: "Tango", U: "Uniform", V: "Victor", W: "Whiskey",
	X: "X-ray", Y: "Yankee", Z: "Zulu",
};

var DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
var TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
var TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export var DIRECTIONS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

// type: picker kind (see Picker in Vfrai.js)
//   text      free text (+ suggestions)      alnum   letters/digits (A1, November) or text
//   letter    one letter A-Z                  runway  01-36 + L/C/R
//   alt       altitude in feet                digits  digits only (len = max length)
//   freq      frequency 118.000-136.975       compass 8 directions
//   clock     1-12 o'clock                    choice  fixed list (opts), optional own text
// say: how the value is spoken - phon (letters/digits), digits, alt, num, freq, text
export var VARS = {
	callsign: { label: "Callsign", short: "CALLSIGN", type: "text", say: "callsign", hint: "Registration (D-EABC) or airline callsign" },
	type: { label: "Aircraft type", short: "TYPE", type: "text", say: "text", hint: "As you want to say it, e.g. Commander 114, Cessna 172" },
	station: { label: "Station (current unit)", short: "STATION", type: "text", say: "text", hint: "Full station name, e.g. Paderborn Tower, Langen Information, Muenster Radar" },
	fis: { label: "FIS station", short: "FIS", type: "text", say: "text", opts: ["Langen Information", "Bremen Information", "Muenchen Information", "Wien Information", "Zurich Information", "Geneva Information", "London Information", "Scottish Information", "Amsterdam Information", "Paris Information", "Brussels Information", "Milano Information", "Roma Information", "Copenhagen Information", "Sweden Information", "Warszawa Information", "Praha Information", "Lisboa Information", "Athens Information", "Shannon Information"], hint: "Flight information service, e.g. Langen Information" },
	depName: { label: "Departure aerodrome (spoken name)", short: "FROM", type: "text", say: "text", hint: "Name as used on the radio, e.g. Dortmund" },
	destName: { label: "Destination aerodrome (spoken name)", short: "TO", type: "text", say: "text", hint: "Name as used on the radio, e.g. Paderborn" },
	newStation: { label: "Next station", short: "NEXT STATION", type: "text", say: "text", hint: "Station you are sent to, e.g. Langen Information" },
	unc: { label: "Uncontrolled airfield station word", short: "RADIO/INFO", type: "choice", say: "text", opts: ["Radio", "Information", "Traffic", "Aerodrome"], hint: "Radio = air/ground, Information = AFIS, Traffic = no ground station (blind calls), Aerodrome = Swiss uncontrolled aerodromes. Default from the country profile." },
	qfe: { label: "QFE (hPa)", short: "QFE", type: "digits", len: 4, say: "digits", hint: "Pressure at aerodrome level (UK circuits)" },
	route: { label: "Route (via ...)", short: "ROUTE", type: "text", say: "text", hint: "Reporting points / towns on the way, e.g. November, Soest and Lippstadt" },
	eta: { label: "Estimate (UTC)", short: "ETA", type: "digits", len: 4, pad: 4, say: "digits", hint: "Time you expect to be there, e.g. 1450" },
	intent: { label: "Intention", short: "INTENTION", type: "choice", say: "text", own: true, opts: ["return to the aerodrome", "hold over the field", "climb above the clouds", "continue to the destination", "land at the nearest aerodrome", "fly local area"] },
	runway: { label: "Runway", short: "RWY", type: "runway", say: "runway" },
	parking: { label: "Parking position", short: "PARKING", type: "choice", say: "phon", own: true, opts: ["general aviation parking", "the apron", "the fuel station", "the flying club", "the hangar", "the main apron"] },
	taxiway: { label: "Taxiway", short: "TAXIWAY", type: "alnum", say: "phon" },
	holdingPoint: { label: "Holding point", short: "HOLDING PT", type: "alnum", say: "phon" },
	reportingPoint: { label: "Reporting point", short: "REP PT", type: "alnum", say: "phon", hint: "VFR reporting point, e.g. N, S1, Echo" },
	position: { label: "Position (place name)", short: "POSITION", type: "text", say: "text", hint: "Town or landmark below you, e.g. Hamm" },
	place: { label: "Reference place / airport", short: "PLACE", type: "text", say: "text", hint: "e.g. Paderborn (auto: nearer of departure and destination)" },
	waypoint: { label: "Waypoint / next point", short: "WAYPOINT", type: "text", say: "text", hint: "e.g. Soest" },
	distance: { label: "Distance (NM)", short: "DIST", type: "digits", len: 3, say: "num", unit: "NM" },
	direction: { label: "Direction", short: "DIR", type: "compass", say: "text" },
	dirTo: { label: "Direction (to)", short: "DIR TO", type: "compass", say: "text" },
	alt: { label: "Altitude now (ft)", short: "ALT", type: "alt", say: "alt", unit: "ft" },
	newAlt: { label: "Altitude cleared / wanted (ft)", short: "NEW ALT", type: "alt", say: "alt", unit: "ft" },
	heading: { label: "Heading", short: "HDG", type: "digits", len: 3, pad: 3, say: "digits" },
	atis: { label: "ATIS information", short: "ATIS", type: "letter", say: "phon" },
	qnh: { label: "QNH (hPa)", short: "QNH", type: "digits", len: 4, say: "digits" },
	squawk: { label: "Squawk", short: "SQUAWK", type: "digits", len: 4, pad: 4, octal: true, say: "digits" },
	time: { label: "Time (UTC)", short: "TIME", type: "digits", len: 4, pad: 4, say: "digits" },
	persons: { label: "Persons on board", short: "POB", type: "digits", len: 2, say: "num" },
	minutes: { label: "Endurance (minutes)", short: "MIN", type: "digits", len: 3, say: "num" },
	clock: { label: "Clock position", short: "CLOCK", type: "clock", say: "num" },
	side: { label: "Circuit side", short: "SIDE", type: "choice", say: "text", opts: ["left", "right"] },
	landing: { label: "Landing type", short: "LANDING", type: "choice", say: "text", opts: ["full stop", "touch-and-go", "low approach"] },
	cls: { label: "Airspace class", short: "CLASS", type: "choice", say: "phon", opts: ["C", "D", "E"] },
	reason: { label: "Nature of emergency", short: "EMERGENCY", type: "choice", say: "text", own: true, opts: ["engine failure", "engine fire", "rough running engine", "smoke in the cockpit", "electrical failure", "medical emergency", "bird strike", "loss of oil pressure"] },
	problem: { label: "Urgency problem", short: "PROBLEM", type: "choice", say: "text", own: true, opts: ["experiencing engine problems", "rough running engine", "low oil pressure", "partial electrical failure", "passenger feeling unwell", "unsure of position", "low on fuel"] },
	intentions: { label: "Intentions", short: "INTENTIONS", type: "choice", say: "text", own: true, opts: ["forced landing", "landing at nearest aerodrome", "returning to departure aerodrome", "request vectors to nearest aerodrome", "request immediate landing", "ditching"] },
	word: { label: "Word (say again all after ...)", short: "WORD", type: "text", say: "text" },
};

// ---- Spoken form ------------------------------------------------------------

var DIGITS_DE = ["null", "eins", "zwo", "drei", "vier", "fuenf", "sechs", "sieben", "acht", "neun"];
var NUM_DE = DIGITS_DE.concat(["zehn", "elf", "zwoelf"]);
function de(opts) { return !!(opts && opts.lang === "de"); }

function digitWord(d, opts) {
	if (de(opts)) return DIGITS_DE[Number(d)];
	if (d === "9" && opts && opts.niner) return "niner";
	return DIGITS[Number(d)];
}

export function sayDigits(s, opts) {
	return String(s).split("").filter(function (c) { return /\d/.test(c); }).map(function (c) { return digitWord(c, opts); }).join(" ");
}

// letters and digits one by one: "A1" -> "Alpha One"
export function sayPhonetic(s, opts) {
	var out = [];
	String(s).toUpperCase().split("").forEach(function (c) {
		if (PHONETIC[c]) out.push(PHONETIC[c]);
		else if (/\d/.test(c)) out.push(cap(digitWord(c, opts)));
	});
	return out.join(" ");
}

function cap(w) { return w ? w.charAt(0).toUpperCase() + w.slice(1) : w; }

// 0..999 as plain words: 25 -> "twenty five"
export function sayNumber(n, opts) {
	n = Math.round(Number(n));
	if (!isFinite(n) || n < 0) return String(n);
	if (de(opts)) return n <= 12 ? NUM_DE[n] : sayDigits(String(n), opts);
	if (n < 10) return digitWord(String(n), opts);
	if (n < 20) return TEENS[n - 10];
	if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? " " + digitWord(String(n % 10), opts) : "");
	if (n < 1000) return digitWord(String(Math.floor(n / 100)), opts) + " hundred" + (n % 100 ? " " + sayNumber(n % 100, opts) : "");
	return sayDigits(String(n), opts);
}

// ICAO altitudes: 2500 -> "two thousand five hundred", 10500 -> "one zero thousand five hundred"
export function sayAltitude(ft, opts) {
	var n = Math.round(Number(ft) / 100) * 100;
	if (!isFinite(n) || n <= 0) return String(ft);
	var th = Math.floor(n / 1000);
	var hu = Math.floor((n % 1000) / 100);
	var parts = [];
	if (th > 0) parts.push((th >= 10 ? sayDigits(String(th), opts) : digitWord(String(th), opts)) + (de(opts) ? " tausend" : " thousand"));
	if (hu > 0) parts.push(digitWord(String(hu), opts) + (de(opts) ? " hundert" : " hundred"));
	return parts.join(" ");
}

// "123.455" -> "one two three decimal four five five"; "118.700" -> "one one eight decimal seven"
export function sayFrequency(f, opts) {
	var m = String(f).match(/^(\d{3})\.?(\d{0,3})$/);
	if (!m) return String(f);
	// ICAO: all six digits, only the first four when the last two are zeros
	var dec = (m[2] + "000").slice(0, 3);
	if (/00$/.test(dec)) dec = dec.charAt(0);
	return sayDigits(m[1], opts) + (de(opts) ? " Komma " : " decimal ") + sayDigits(dec, opts);
}

// "24L" -> "two four left"
export function sayRunway(r, opts) {
	var m = String(r).toUpperCase().match(/^(\d{1,2})([LCR]?)$/);
	if (!m) return String(r);
	var side = (de(opts) ? { L: " links", C: " mitte", R: " rechts" } : { L: " left", C: " center", R: " right" })[m[2]] || "";
	return sayDigits(m[1].length === 1 ? "0" + m[1] : m[1], opts) + side;
}

// registration (D-EABC) letter by letter; an airline callsign (words + number) keeps its words
export function sayCallsign(cs, opts) {
	var s = String(cs).trim();
	if (/^[A-Z0-9-]+$/.test(s)) return sayPhonetic(s.replace(/-/g, ""), opts);
	// SayIntentions writes telephony callsigns with a dash: "Yellowtail-Mike"
	return s.replace(/-/g, " ").split(/\s+/).map(function (w) {
		return /^[A-Z0-9]+$/.test(w) && /\d/.test(w) ? sayPhonetic(w, opts) : w;
	}).join(" ");
}

// ICAO abbreviation of a registration: first character + last two (D-EABC -> D-BC)
export function shortCallsign(cs) {
	var s = String(cs).trim().toUpperCase();
	if (!/^[A-Z0-9]{1,2}-?[A-Z0-9]{3,5}$/.test(s)) return cs;
	var plain = s.replace(/-/g, "");
	var dash = s.indexOf("-");
	var first = dash > 0 ? s.slice(0, dash) : plain.charAt(0);
	return first + "-" + plain.slice(-2);
}

// ---- German mode: values in German (texts are ASCII: ae / oe / ue / ss) ----
var DIR_ADV = { north: "noerdlich", northeast: "nordoestlich", east: "oestlich", southeast: "suedoestlich", south: "suedlich", southwest: "suedwestlich", west: "westlich", northwest: "nordwestlich" };
var DIR_NOUN = { north: "Norden", northeast: "Nordosten", east: "Osten", southeast: "Suedosten", south: "Sueden", southwest: "Suedwesten", west: "Westen", northwest: "Nordwesten" };
var DE_WORDS = {
	side: { left: "links", right: "rechts" },
	landing: { "full stop": "Abschlusslandung", "touch-and-go": "Touch and Go", "low approach": "Tiefanflug" },
	parking: { "general aviation parking": "GA-Vorfeld", "the apron": "Vorfeld", "the fuel station": "Tankstelle", "the flying club": "Vereinshalle", "the hangar": "Halle", "the main apron": "Hauptvorfeld" },
	intent: { "return to the aerodrome": "Rueckkehr zum Platz", "hold over the field": "Warten ueber dem Platz", "climb above the clouds": "Steigflug ueber die Wolken", "continue to the destination": "Weiterflug zum Ziel", "land at the nearest aerodrome": "Landung am naechsten Flugplatz", "fly local area": "Rundflug" },
	reason: { "engine failure": "Triebwerksausfall", "engine fire": "Triebwerksbrand", "rough running engine": "Triebwerk laeuft unrund", "smoke in the cockpit": "Rauch im Cockpit", "electrical failure": "Elektrikausfall", "medical emergency": "medizinischer Notfall", "bird strike": "Vogelschlag", "loss of oil pressure": "Oeldruckverlust" },
	problem: { "experiencing engine problems": "Triebwerksprobleme", "rough running engine": "Triebwerk laeuft unrund", "low oil pressure": "Oeldruck niedrig", "partial electrical failure": "teilweiser Elektrikausfall", "passenger feeling unwell": "Passagier fuehlt sich unwohl", "unsure of position": "Position unsicher", "low on fuel": "Kraftstoff knapp" },
	intentions: { "forced landing": "Notlandung", "landing at nearest aerodrome": "Landung am naechsten Flugplatz", "returning to departure aerodrome": "Rueckkehr zum Startflugplatz", "request vectors to nearest aerodrome": "erbitte Kurs zum naechsten Flugplatz", "request immediate landing": "erbitte sofortige Landung", "ditching": "Notwasserung" },
};
// key, value, opts, form ("n" = noun) -> value in the language of the phrases
export function localValue(key, value, opts, form) {
	var v = String(value);
	if (!de(opts)) return v;
	var low = v.toLowerCase();
	if (key === "direction" || key === "dirTo") {
		var noun = form === "n" || key === "dirTo";
		return (noun ? DIR_NOUN[low] : DIR_ADV[low]) || v;
	}
	if (DE_WORDS[key] && DE_WORDS[key][low]) return DE_WORDS[key][low];
	if (key === "parking") {
		return v.replace(/\bGeneral Aviation\b/gi, "GA").replace(/\bGA (Apron|Parking|Ramp|Area)\b/gi, "GA-Vorfeld").replace(/\bMain Apron\b/gi, "Hauptvorfeld")
			.replace(/\b(Apron|Ramp)\b/gi, "Vorfeld").replace(/\b(Spot|Stand|Gate|Parking|Position)\s+([A-Z0-9]+)\b/gi, "Position $2").replace(/\bFuel( Station)?\b/gi, "Tankstelle")
			.replace(/\bHangar\b/gi, "Halle").replace(/\bthe /gi, "").replace(/\s+/g, " ").trim();
	}
	if (key === "station" || key === "newStation" || key === "fis") return v.replace(/ Tower$/, " Turm").replace(/ Ground$/, " Rollkontrolle").replace(/ Apron$/, " Vorfeld");
	return v;
}

// value as written in a phrase
export function written(key, value, opts, form) {
	if (value === null || value === undefined || value === "") return "";
	var v = localValue(key, value, opts, form);
	if (key === "callsign" && opts && opts.shortCs) return shortCallsign(v);
	return v;
}

// value as spoken
export function spoken(key, value, opts, form) {
	if (value === null || value === undefined || value === "") return "";
	var def = VARS[key] || { say: "text" };
	var v = localValue(key, value, opts, form);
	switch (def.say) {
		case "callsign": return sayCallsign(opts && opts.shortCs ? shortCallsign(v) : v, opts);
		case "phon":
			// "A1" -> "Alpha One"; a list "A, B" -> "Alpha, Bravo"; names stay
			if (/^[A-Z]{1,2}\d{0,2}(, [A-Z]{1,2}\d{0,2})*$/.test(v)) return v.split(", ").map(function (p) { return sayPhonetic(p, opts); }).join(", ");
			return v;
		case "digits": return sayDigits(v, opts);
		case "alt": return sayAltitude(v, opts);
		case "num": return sayNumber(v, opts);
		case "freq": return sayFrequency(v, opts);
		case "runway": return sayRunway(v, opts);
		default: return v;
	}
}

// ---- Templates --------------------------------------------------------------

// "{a}, request {b}." -> [{t:"var",k:"a"}, {t:"txt",s:", request "}, ...]
export function parse(tpl) {
	var out = [];
	var re = /\{([a-zA-Z]+)(?::([a-z]+))?\}/g;     // {key} or {key:n} (form modifier)
	var last = 0;
	var m;
	tpl = String(tpl || "");
	while ((m = re.exec(tpl))) {
		if (m.index > last) out.push({ t: "txt", s: tpl.slice(last, m.index) });
		out.push({ t: "var", k: m[1], f: m[2] || "" });
		last = re.lastIndex;
	}
	if (last < tpl.length) out.push({ t: "txt", s: tpl.slice(last) });
	return out;
}

export function keysOf(tpl) {
	return parse(tpl).filter(function (p) { return p.t === "var"; }).map(function (p) { return p.k; });
}

// plain text of a template; get(key) returns the value or "" (missing -> [LABEL])
export function toText(tpl, get, opts) {
	return parse(tpl).map(function (p) {
		if (p.t === "txt") return p.s;
		var v = get(p.k);
		if (v === "" || v === null || v === undefined) return "[" + ((VARS[p.k] && VARS[p.k].short) || p.k.toUpperCase()) + "]";
		return opts && opts.spoken ? spoken(p.k, v, opts, p.f) : written(p.k, v, opts, p.f);
	}).join("");
}

// ---- Helpers for values ---------------------------------------------------------

export function titleCase(s) {
	return String(s || "").toLowerCase().replace(/(^|[\s\-\/])([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
}

// "PADERBORN LIPPSTADT" -> "Paderborn Lippstadt", without "Airport", "Intl" etc.
export function radioName(name) {
	var s = titleCase(String(name || "").replace(/[^A-Za-z0-9 \-\/]/g, " "));
	s = s.replace(/\b(Airport|Airfield|Aerodrome|Flugplatz|Flughafen|Intl|International|Regional|Airpark)\b/gi, "");
	return s.replace(/\s+/g, " ").trim();
}

// bearing (deg, true) -> one of 8 directions
export function compass8(deg) {
	var i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
	return DIRECTIONS[i];
}

export function distanceNm(lat1, lon1, lat2, lon2) {
	var r = Math.PI / 180;
	var dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
	var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
	return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function bearingDeg(lat1, lon1, lat2, lon2) {
	var r = Math.PI / 180;
	var y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
	var x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
	return (Math.atan2(y, x) / r + 360) % 360;
}

// ---- Reading ATC messages ---------------------------------------------------------
// Values an ATC message gives you (SayIntentions comms history), e.g.
// "D-EABC, taxi to holding point Alpha 1 runway 27 via Bravo, QNH 1015, squawk 4721."

var WORD_LETTER = {};
Object.keys(PHONETIC).forEach(function (l) { WORD_LETTER[PHONETIC[l].toUpperCase()] = l; });
WORD_LETTER.ALFA = "A"; WORD_LETTER.JULIET = "J"; WORD_LETTER.XRAY = "X";
var WORD_DIGIT = { ZERO: "0", ONE: "1", TWO: "2", THREE: "3", TREE: "3", FOUR: "4", FIVE: "5", FIFE: "5", SIX: "6", SEVEN: "7", EIGHT: "8", NINE: "9", NINER: "9" };
var DIGIT_WORDS = "zero|one|two|three|tree|four|five|fife|six|seven|eight|nine|niner";

// "Alpha 1" / "Alpha One" / "A1" -> "A1"; a name ("November", "Soest") stays a name
export function pointCode(s) {
	var words = String(s).trim().split(/[\s-]+/);
	var out = "";
	for (var i = 0; i < words.length; i++) {
		var u = words[i].toUpperCase();
		if (WORD_LETTER[u] && out.length < 2 && !/\d/.test(out)) out += WORD_LETTER[u];
		else if (WORD_DIGIT[u]) out += WORD_DIGIT[u];
		else if (/^[A-Z]{1,2}\d{0,2}$/.test(u) && !out) out += u;
		else if (/^\d{1,2}$/.test(u)) out += u;
		else return words.join(" ");
	}
	return /^[A-Z]{1,2}\d{0,2}$/.test(out) ? out : words.join(" ");
}

function wordsToDigits(s) {
	return String(s).split(/[\s-]+/).map(function (w) { var d = WORD_DIGIT[w.toUpperCase()]; return d !== undefined ? d : w; }).join("");
}

// a point: a capitalized word (+ optional number), e.g. "Alpha 1", "November", "Echo Two"
var PT = "((?:[A-Z][a-z]+|[A-Z](?![A-Za-z]))(?:[ -](?:\\d{1,2}|" + DIGIT_WORDS.replace(/\|/g, "|") + "|One|Two|Three|Four|Five|Six|Seven|Eight|Nine))?)";
var NOT_POINTS = /^(Ready|Downwind|Base|Final|Vacated|Leaving|Established|Airborne|Field|Airport|Aerodrome|Traffic|Entering|Crosswind|When|At|The|Your|Position|Runway|Holding|Short|Left|Right|Passing|Overhead|Information|Approach|Tower|Ground)$/;

export function parseAtc(text) {
	var t = String(text || "");
	var out = {};
	var m;
	if ((m = t.match(/\brunway (\d{1,2}) ?([LCR]|left|right|center)?\b/i))) {
		var side = (m[2] || "").charAt(0).toUpperCase();
		out.runway = (m[1].length === 1 ? "0" + m[1] : m[1]) + (/[LCR]/.test(side) ? side : "");
	} else if ((m = t.match(new RegExp("\\brunway ((?:" + DIGIT_WORDS + ")(?:[ -](?:" + DIGIT_WORDS + "))?)( left| right| center)?\\b", "i")))) {
		out.runway = wordsToDigits(m[1]);
		if (out.runway.length === 1) out.runway = "0" + out.runway;
		if (m[2]) out.runway += m[2].trim().charAt(0).toUpperCase();
	}
	if ((m = t.match(/\bsquawk(?:ing)? (\d{4})\b/i))) out.squawk = m[1];
	else if ((m = t.match(new RegExp("\\bsquawk ((?:" + DIGIT_WORDS + ")(?:[ -](?:" + DIGIT_WORDS + ")){3})\\b", "i")))) out.squawk = wordsToDigits(m[1]);
	if ((m = t.match(/\bQNH (\d{3,4})\b/i))) out.qnh = m[1];
	if ((m = t.match(/(\d{1,2},\d{3}|\d{3,5}) ?(?:feet|ft) or below/i)) ||
		(m = t.match(/\b(?:climb|descend|maintain|not above|altitude)(?: and maintain)?(?: to)? (\d{1,2},\d{3}|\d{3,5}) ?(?:feet|ft)?\b/i))) out.newAlt = m[1].replace(",", "");
	if (!out.newAlt && (m = t.match(/\b(?:climb|descend|maintain|cleared)?[^.]{0,20}\b(?:flight level|FL) ?(\d{2,3})\b/i))) out.newAlt = String(Number(m[1]) * 100);
	if ((m = t.match(/\bheading (\d{3})\b/i))) out.heading = m[1];
	if ((m = t.match(new RegExp("\\bholding point " + PT)))) out.holdingPoint = pointCode(m[1]);
	if ((m = t.match(new RegExp("\\btaxi[^.]*? via " + PT + "((?:(?:,| and| then) " + PT + ")*)")))) {
		var list = [m[1]].concat((m[2] || "").split(/,| and| then/).map(function (x) { return x.trim(); }).filter(function (x) { return x; }));
		out.taxiway = list.map(pointCode).join(", ");
	}
	if ((m = t.match(new RegExp("(?:control zone|CTR|airspace|circuit)[^.]*? via (?:reporting point )?" + PT))) ||
		(m = t.match(new RegExp("[Rr]eport (?:passing |overhead |reaching |approaching )?(?:reporting point )?" + PT)))) {
		if (!NOT_POINTS.test(m[1].split(/[ -]/)[0])) out.reportingPoint = pointCode(m[1]);
	}
	if ((m = t.match(/\bcontact ([A-Z][A-Za-z]+(?: [A-Z][A-Za-z]+){0,3})(?: on)? (\d{3}\.\d{1,3})/))) { out.newStation = m[1]; out.freq = m[2]; }
	if ((m = t.match(/\binformation ([A-Z][a-z\-]+)\b/))) { var l = WORD_LETTER[m[1].toUpperCase().replace("-", "")]; if (l) out.atis = l; }
	if ((m = t.match(/\b(left|right)[- ]hand\b/i)) || (m = t.match(/\b(left|right) (?:downwind|base|crosswind|traffic)\b/i))) out.side = m[1].toLowerCase();
	return out;
}

// "Nikos Kazantzakis Ground" -> "Nikos Kazantzakis"
// SayIntentions callsign as text: "D-4-4-1-1-delta-four-four-one-one" -> "D-4411", "Yellowtail-Mike" -> "Yellowtail Mike"
var SI_SPELL = { alpha: "A", alfa: "A", bravo: "B", charlie: "C", delta: "D", echo: "E", foxtrot: "F", golf: "G", hotel: "H", india: "I", juliet: "J", juliett: "J", kilo: "K", lima: "L", mike: "M", november: "N", oscar: "O", papa: "P", quebec: "Q", romeo: "R", sierra: "S", tango: "T", uniform: "U", victor: "V", whiskey: "W", xray: "X", yankee: "Y", zulu: "Z",
	zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", niner: "9" };
export function siCallsign(raw) {
	if (/^[A-Z0-9]{1,2}-[A-Z0-9]{3,5}$/i.test(String(raw || "").trim())) return String(raw).trim().toUpperCase();     // a registration stays: D-EABC
	var parts = String(raw || "").trim().split("-").filter(function (p) { return p; });
	var lead = [];
	for (var i = 0; i < parts.length && /^[A-Za-z0-9]$/.test(parts[i]); i++) lead.push(parts[i].toUpperCase());
	if (lead.length >= 2) return /^[A-Z]$/.test(lead[0]) ? lead[0] + "-" + lead.slice(1).join("") : lead.join("");     // D-4411 as in the SayIntentions app
	// a name and at least two spelled letters / digits: "Rescue-delta-four-four-one-one" -> "Rescue D4411"
	var k = parts.length;
	while (k > 0 && SI_SPELL[parts[k - 1].toLowerCase()]) k--;
	if (k >= 1 && parts.length - k >= 2) {
		var code = parts.slice(k).map(function (p) { return SI_SPELL[p.toLowerCase()]; }).join("");
		// a country letter first and the spelled code starts with it: "D-edlh-delta-four-four-one-one" -> "D-4411"
		// (as the SayIntentions app shows it)
		if (/^[A-Za-z]$/.test(parts[0]) && code.charAt(0) === parts[0].toUpperCase()) return code.charAt(0) + "-" + code.slice(1);
		return parts.slice(0, k).join(" ") + " " + code;
	}
	return parts.join(" ");
}

// readback of an ATC message: drop the leading callsign / station / "identified",
// add your callsign at the end. "D-EABC, Dortmund Ground, taxi to ..." -> "Taxi to ..., D-EABC."
export function makeReadback(text, callsign, station) {
	var t = String(text || "").replace(/\s+/g, " ").trim();
	var cs = String(callsign || "").trim();
	if (!t || !cs) return "";
	// not read back: "at your discretion", "when ready", greetings
	t = t.replace(/,?\s*\b(at your (own )?discretion|when ready|good ?(day|bye))\b/gi, "").replace(/\s+([.,])/g, "$1").trim();
	var norm = function (s) { return String(s).toUpperCase().replace(/[^A-Z0-9]/g, ""); };
	var csN = norm(cs), stN = norm(station), stBase = norm(stationName(station));
	var isHead = function (seg) {
		var n = norm(seg);
		if (!n) return true;
		if (n === stN || (stBase && n.indexOf(stBase) === 0 && n.length <= stN.length + 2)) return true;      // "Dortmund Ground"
		if (csN && (n.indexOf(csN) === 0 || csN.indexOf(n) === 0)) return true;                                // "D-EABC" / "D-BC"
		if (/^[A-Za-z0-9]+(-[A-Za-z0-9]+)+$/.test(seg.trim())) return true;                                      // SayIntentions telephony "D-4-4-1-1-delta-four"
		return /^(identified|radar contact|hello|good (morning|afternoon|evening|day))$/i.test(seg.trim());
	};
	for (var i = 0; i < 4; i++) {
		var m = t.match(/^([^,.]*)[,.]\s*(.*)$/);
		if (!m || !isHead(m[1])) break;
		t = m[2];
	}
	t = t.replace(/[.\s]+$/, "");
	if (!t) return "";
	return t.charAt(0).toUpperCase() + t.slice(1) + ", " + cs + ".";
}

export function stationName(st) {
	return String(st || "").replace(/\s+(Ground|Tower|Delivery|Clearance|Information|Info|Radio|Approach|Radar|Departure|Director|Center|Centre|Control|Apron|Traffic|AFIS|Unicom|Arrival|Turm|Rollkontrolle)$/i, "").trim();
}

// ICAO type designator -> how you say it on the radio
var TYPE_NAMES = {
	C150: "Cessna 150", C152: "Cessna 152", C162: "Skycatcher", C170: "Cessna 170", C172: "Cessna 172", C177: "Cardinal", C182: "Cessna 182",
	C206: "Cessna 206", C208: "Caravan", C210: "Centurion", C310: "Cessna 310", C337: "Skymaster", P28A: "Piper Cherokee", P28B: "Piper Cherokee",
	P28R: "Piper Arrow", P28T: "Piper Arrow", PA18: "Super Cub", PA22: "Tri-Pacer", PA24: "Comanche", PA32: "Piper Saratoga", PA34: "Seneca",
	PA44: "Seminole", PA46: "Malibu", DA20: "Katana", DV20: "Katana", DA40: "Diamond Star", DA42: "Twin Star", DA50: "Diamond 50", DA62: "Diamond 62",
	SR20: "Cirrus 20", SR22: "Cirrus 22", S22T: "Cirrus 22", SF50: "Cirrus Jet", AC11: "Commander 114", BE33: "Bonanza", BE35: "Bonanza",
	BE36: "Bonanza", BE58: "Baron", BE9L: "King Air", BE20: "King Air", PC6T: "Porter", PC12: "Pilatus 12", TBM7: "TBM", TBM8: "TBM", TBM9: "TBM",
	M20P: "Mooney", M20T: "Mooney", DR40: "Robin", DR10: "Robin", R200: "Robin", C42: "Ikarus", EV97: "Eurostar", SIRA: "Sirius", WT9: "Dynamic",
	VL3: "VL3", BR23: "Bristell", A210: "Aquila", AT3: "Aerotrek", J3: "Cub", CUB: "Cub", XCUB: "Cub", Z42: "Zlin", EXTR: "Extra", E300: "Extra",
	PTS2: "Pitts", CAP2: "CAP", RV7: "RV7", RV8: "RV8", RV10: "RV10", DHC2: "Beaver", DHC6: "Twin Otter", KODI: "Kodiak", GA8: "Airvan",
};
export function typeName(icao) {
	var k = String(icao || "").toUpperCase().trim();
	return TYPE_NAMES[k] || k;
}
