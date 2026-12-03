// VFRai - country profiles.
//
// data/procedures.json is the Europe base (ICAO / EASA SERA). data/profiles.json
// holds one profile per country with only the differences:
//   icao       ICAO prefixes of the country (ED, ET -> DE) for the automatic choice
//   vars       default values of placeholders ({unc} Radio / Information, {fis} ...)
//   phaseNotes replaced notes of a phase
//   override   changed fields of a base card (title, call, reply, v, atc, note, at ...)
//   add        extra cards; "after" = id of the card they follow (else end of phase)
//   hide       base cards not used in this country
// A base card with "only": ["UK"] is shown only in those profiles.

import DATA from "../data/procedures.json";
import PROF from "../data/profiles.json";

export var PROFILES = PROF.profiles;
export var DEFAULT_PROFILE = PROF["default"] || "EU";

export function profileIds() {
	return Object.keys(PROFILES);
}

// ICAO code of an airport -> profile id (longest matching prefix), else the default
export function profileForIcao(icao) {
	var code = String(icao || "").toUpperCase();
	var best = "", bestLen = 0;
	Object.keys(PROFILES).forEach(function (id) {
		(PROFILES[id].icao || []).forEach(function (pre) {
			if (pre && code.indexOf(pre) === 0 && pre.length > bestLen) { best = id; bestLen = pre.length; }
		});
	});
	return best || DEFAULT_PROFILE;
}

function norm(p, prof) {
	return {
		id: p.id, phase: p.phase, title: p.title, at: p.at || "both", first: !!p.first, fixed: !!p.fixed,
		call: p.call || "", reply: p.reply || "", v: p.v, atc: p.atc || "", note: p.note || "", prof: prof || "",
	};
}

var cache = {};

// all cards for a profile, in order, numbered 1..n
export function buildProcs(profileId) {
	if (cache[profileId]) return cache[profileId];
	var P = PROFILES[profileId] || PROFILES[DEFAULT_PROFILE] || {};
	var hide = P.hide || [];
	var over = P.override || {};
	var list = [];
	DATA.procedures.forEach(function (p) {
		if (p.only && p.only.indexOf(profileId) < 0) return;
		if (hide.indexOf(p.id) >= 0) return;
		var o = over[p.id];
		var merged = o ? Object.assign({}, p, o) : p;
		list.push(norm(merged, o ? profileId : ""));
	});
	(P.add || []).forEach(function (a) {
		var card = norm(a, profileId);
		var at = -1;
		if (a.after) {
			for (var i = 0; i < list.length; i++) if (list[i].id === a.after) { at = i + 1; break; }
		}
		if (at < 0) {
			// end of its phase
			for (var j = list.length - 1; j >= 0; j--) if (list[j].phase === a.phase) { at = j + 1; break; }
		}
		if (at < 0) at = list.length;
		list.splice(at, 0, card);
	});
	list.forEach(function (p, i) { p.n = i + 1; });
	cache[profileId] = list;
	return list;
}

export function phaseNote(profileId, phase) {
	var P = PROFILES[profileId] || {};
	return (P.phaseNotes && P.phaseNotes[phase.id]) || phase.note || "";
}

export function profileVar(profileId, key) {
	var P = PROFILES[profileId] || {};
	return (P.vars && P.vars[key]) || "";
}
