// VFRaTc MAP (device page only) - the text helpers of BATCtoEFB src/ui/proto.js (ascii, esc,
// attr, thousands), copied; the rest of proto.js (BeyondATC protocol) is not needed here.

// Only ASCII on screen: convert what comes from outside (SimBrief, METAR, sim airports).
var MAP = {
	"•": "-", "·": "-", "–": "-", "—": "-", "−": "-", "¬": "-",
	"‘": "'", "’": "'", "‚": "'", "“": "\"", "”": "\"", "„": "\"",
	"…": "...", "°": " deg", " ": " ", "→": "->", "←": "<-",
	"ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue", "ß": "ss",
	"æ": "ae", "Æ": "AE", "ø": "o", "Ø": "O", "å": "a", "Å": "A",
	"ł": "l", "Ł": "L", "ð": "d", "þ": "th",
};

export function ascii(s) {
	s = s == null ? "" : String(s);
	if (/^[\x20-\x7e\n]*$/.test(s)) return s;
	var out = "";
	for (var i = 0; i < s.length; i++) {
		var c = s.charAt(i), code = s.charCodeAt(i);
		if (code === 10) { out += "\n"; continue; }
		if (code === 13) continue;
		if (code === 9) { out += " "; continue; }
		if (code >= 0x20 && code <= 0x7e) { out += c; continue; }
		if (MAP[c] !== undefined) { out += MAP[c]; continue; }
		var base = "";
		try { base = c.normalize ? c.normalize("NFD").replace(/[^\x20-\x7e]/g, "") : ""; } catch (e) { base = ""; }
		out += base;
	}
	return out;
}

export function esc(s) {
	return ascii(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function attr(s) {
	return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function thousands(n) {
	return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
