// Self-test of the phrase data and the spoken forms (run by build.ps1).
//   node tools/test-core.js
// Bundles src/ui/vars.js with esbuild and checks:
//  - every placeholder in procedures.json is defined in VARS
//  - every procedure has 3 variants, a known phase, ASCII text only
//  - spoken forms of typical values
"use strict";
const path = require("path");
const fs = require("fs");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const code = esbuild.buildSync({
	entryPoints: [path.join(root, "src", "ui", "vars.js")], bundle: true, write: false, format: "cjs", platform: "node",
}).outputFiles[0].text;
const m = { exports: {} };
new Function("module", "exports", code)(m, m.exports);
const V = m.exports;
const data = JSON.parse(fs.readFileSync(path.join(root, "src", "data", "procedures.json"), "utf8"));

let fails = 0;
function check(cond, msg) { if (!cond) { fails++; console.log("FAIL: " + msg); } }
function eq(a, b, msg) { check(a === b, msg + ": got '" + a + "', expected '" + b + "'"); }

const phases = data.phases.map((p) => p.id);
const ids = {};
const texts = [];
data.procedures.forEach((p) => {
	check(!ids[p.id], "duplicate id " + p.id);
	ids[p.id] = true;
	check(phases.indexOf(p.phase) >= 0, p.id + ": unknown phase " + p.phase);
	check(Array.isArray(p.v) && p.v.length === 3, p.id + ": needs 3 variants");
	(p.v || []).concat([p.atc || "", p.call || "", p.reply || ""]).forEach((t) => texts.push([p.id, t]));
	if (p.first && p.id !== "FIRST_DEP_FREQ") check(!!p.call, p.id + ": a first call needs the initial call (station + callsign) as step 1");
});
data.quick.forEach((q) => texts.push([q.id, q.phrase]));
texts.forEach(([id, t]) => {
	check(/^[\x20-\x7e]*$/.test(t), id + ": non-ASCII text: " + t);
	V.keysOf(t).forEach((k) => check(!!V.VARS[k], id + ": unknown placeholder {" + k + "}"));
	check((t.match(/\{/g) || []).length === (t.match(/\}/g) || []).length, id + ": unbalanced braces");
});
JSON.stringify(data).replace(/[^\x00-\x7f]/g, (c) => { check(false, "non-ASCII character in procedures.json: " + c); return c; });

const o = { niner: true };
eq(V.spoken("callsign", "D-EABC", o), "Delta Echo Alpha Bravo Charlie", "callsign");
eq(V.spoken("callsign", "D-EABC", { shortCs: true }), "Delta Bravo Charlie", "short callsign");
eq(V.shortCallsign("D-EABC"), "D-BC", "short written");
eq(V.spoken("runway", "24", o), "two four", "runway");
eq(V.spoken("runway", "06L", o), "zero six left", "runway left");
eq(V.spoken("alt", "2500", o), "two thousand five hundred", "altitude");
eq(V.spoken("alt", "10500", o), "one zero thousand five hundred", "altitude 10500");
eq(V.spoken("alt", "900", o), "niner hundred", "altitude 900");
eq(V.spoken("qnh", "1013", o), "one zero one three", "qnh");
eq(V.spoken("heading", "270", o), "two seven zero", "heading");
eq(V.spoken("squawk", "4721", o), "four seven two one", "squawk");
eq(V.spoken("squawk", "7900", { niner: false }), "seven nine zero zero", "nine");
eq(V.sayFrequency("123.455", o), "one two three decimal four five five", "freq");
eq(V.sayFrequency("118.700", o), "one one eight decimal seven", "freq 118.700");
eq(V.sayFrequency("121.025", o), "one two one decimal zero two five", "freq 121.025");
eq(V.spoken("atis", "B", o), "Bravo", "atis");
eq(V.spoken("taxiway", "A1", o), "Alpha One", "taxiway");
eq(V.spoken("reportingPoint", "Echo", o), "Echo", "named reporting point");
eq(V.spoken("distance", "25", o), "twenty five", "distance");
eq(V.spoken("time", "1425", o), "one four two five", "time");
eq(V.spoken("parking", "general aviation parking", o), "general aviation parking", "parking text");
eq(V.toText("{callsign}, runway {runway}.", (k) => ({ callsign: "D-EABC" })[k] || "", { spoken: true }),
	"Delta Echo Alpha Bravo Charlie, runway [RWY].", "toText missing");
eq(V.radioName("PADERBORN LIPPSTADT AIRPORT"), "Paderborn Lippstadt", "radio name");
eq(V.compass8(5), "north", "compass 5");
eq(V.compass8(200), "south", "compass 200");
eq(V.spoken("callsign", "Yellowtail-Mike", o), "Yellowtail Mike", "telephony callsign");
eq(V.spoken("taxiway", "B, C", o), "Bravo, Charlie", "taxiway list");
eq(V.stationName("Nikos Kazantzakis Ground"), "Nikos Kazantzakis", "station name");
eq(V.typeName("AC11"), "Commander 114", "type name");

// values read from ATC messages (SayIntentions comms history)
const atc = (t) => JSON.stringify(V.parseAtc(t));
eq(atc("Yellowtail-Mike, taxi to holding point Alpha 1 runway 27 via Bravo and Charlie, QNH 1015."),
	'{"runway":"27","qnh":"1015","holdingPoint":"A1","taxiway":"B, C"}', "atc taxi");
eq(atc("D-EABC, cleared to leave control zone via November, 2,500 feet or below, squawk 4721."),
	'{"squawk":"4721","newAlt":"2500","reportingPoint":"N"}', "atc departure");
eq(atc("D-EABC, cleared to enter control zone via Sierra 1, 1500 feet or below, runway two seven, report Sierra 1."),
	'{"runway":"27","newAlt":"1500","reportingPoint":"S1"}', "atc arrival");
eq(atc("Runway two four left, cleared to land. Squawk four seven two one."), '{"runway":"24L","squawk":"4721"}', "atc words");
eq(atc("D-EABC, contact Langen Information 123.455, goodbye."), '{"newStation":"Langen Information","freq":"123.455"}', "atc contact");
eq(atc("Report ready for departure."), "{}", "atc nothing");
eq(atc("Join left downwind runway 24, report downwind."), '{"runway":"24","side":"left"}', "atc join");
eq(atc("Advise on initial contact you have information Oscar."), '{"atis":"O"}', "atc atis");

// country profiles: every profile builds, references existing cards, uses known placeholders
const pcode = esbuild.buildSync({ entryPoints: [path.join(root, "src", "ui", "profiles.js")], bundle: true, write: false, format: "cjs", platform: "node" }).outputFiles[0].text;
const pm = { exports: {} };
new Function("module", "exports", pcode)(pm, pm.exports);
const PR = pm.exports;
const baseIds = data.procedures.map((p) => p.id);
PR.profileIds().forEach((pid) => {
	const P = PR.PROFILES[pid];
	Object.keys(P.override || {}).forEach((id) => check(baseIds.indexOf(id) >= 0, pid + ": override of unknown card " + id));
	(P.hide || []).forEach((id) => check(baseIds.indexOf(id) >= 0, pid + ": hide of unknown card " + id));
	Object.keys(P.vars || {}).forEach((k) => check(!!V.VARS[k], pid + ": unknown var " + k));
	const list = PR.buildProcs(pid);
	const ids = list.map((p) => p.id);
	(P.add || []).forEach((a) => {
		check(!a.after || ids.indexOf(a.after) >= 0, pid + ": " + a.id + " after unknown card " + a.after);
		check(phases.indexOf(a.phase) >= 0, pid + ": " + a.id + " unknown phase");
	});
	check(new Set(ids).size === ids.length, pid + ": duplicate card ids");
	list.forEach((p) => {
		check(Array.isArray(p.v) && p.v.length === 3, pid + "/" + p.id + ": needs 3 variants");
		p.v.concat([p.atc, p.call, p.reply]).forEach((t) => {
			check(/^[\x20-\x7e]*$/.test(t), pid + "/" + p.id + ": non-ASCII text");
			V.keysOf(t).forEach((k) => check(!!V.VARS[k], pid + "/" + p.id + ": unknown placeholder {" + k + "}"));
		});
	});
	console.log("profile " + pid + ": " + list.length + " cards");
});
eq(PR.profileForIcao("EDLP"), "DE", "profile ED");
eq(PR.profileForIcao("ETNG"), "DE", "profile ET");
eq(PR.profileForIcao("EGLL"), "UK", "profile EG");
eq(PR.profileForIcao("LZIB"), "EU", "profile default");
const seenPre = {};
PR.profileIds().forEach((pid) => {
	check(!!PR.PROFILES[pid].source, pid + ": needs a source");
	(PR.PROFILES[pid].icao || []).forEach((pre) => { check(!seenPre[pre], pid + ": ICAO prefix " + pre + " also in " + seenPre[pre]); seenPre[pre] = pid; });
});

// VFR patterns (COUNTRY page): known profiles, joins and placeholders
const pats = JSON.parse(fs.readFileSync(path.join(root, "src", "data", "patterns.json"), "utf8")).patterns || {};
const JOINS = ["dw45", "overhead", "rp", "straight", "base"];
Object.keys(pats).forEach((pid) => {
	check(!!PR.PROFILES[pid], "patterns: unknown profile " + pid);
	pats[pid].forEach((p) => {
		check(!!p.title && Array.isArray(p.steps) && p.steps.length > 0, pid + "/" + p.id + ": title and steps needed");
		const dg = p.diagram || {};
		check(!dg.side || dg.side === "left" || dg.side === "right", pid + "/" + p.id + ": side left|right");
		(dg.joins || []).forEach((j) => check(JOINS.indexOf(j) >= 0, pid + "/" + p.id + ": unknown join " + j));
		p.steps.forEach((st) => {
			check(/^[ -~]*$/.test(st.t + (st.call || "")), pid + "/" + p.id + ": non-ASCII text");
			V.keysOf(st.call || "").forEach((k) => check(!!V.VARS[k], pid + "/" + p.id + ": unknown placeholder {" + k + "}"));
		});
	});
	console.log("patterns " + pid + ": " + pats[pid].length);
});

// every value picker has an explanation (what / where)
const hcode = esbuild.buildSync({ entryPoints: [path.join(root, "src", "ui", "help.js")], bundle: true, write: false, format: "cjs", platform: "node" }).outputFiles[0].text;
const hm = { exports: {} };
new Function("module", "exports", hcode)(hm, hm.exports);
Object.keys(V.VARS).forEach((k) => {
	const h = hm.exports.HELP[k];
	check(!!(h && h.what && h.where), "help: no what/where for {" + k + "}");
	if (h) check(/^[ -~]*$/.test(h.what + h.where), "help: non-ASCII text for {" + k + "}");
});

eq(V.parseAtc('D-4411, Iraklion Departure, Identified. climb FL200').newAlt, '20000', 'parse FL200');
eq(V.makeReadback('D-EABC, Dortmund Ground, taxi to holding point Alpha 1 runway 24 via Bravo, QNH 1013.', 'D-EABC', 'Dortmund Ground'), 'Taxi to holding point Alpha 1 runway 24 via Bravo, QNH 1013, D-EABC.', 'readback taxi');
eq(V.makeReadback('D-4-4-1-1-delta-four-four-one-one, Iraklion Departure, Identified. climb FL200', 'DH4411', 'Iraklion Departure'), 'Climb FL200, DH4411.', 'readback SI telephony');
eq(V.makeReadback('Squawk 4721.', 'D-EABC', ''), 'Squawk 4721, D-EABC.', 'readback plain');
eq(V.siCallsign('D-4-4-1-1-delta-four-four-one-one'), 'D-4411', 'SI callsign registration');
eq(V.siCallsign('Yellowtail-Mike'), 'Yellowtail Mike', 'SI callsign telephony');
eq(V.siCallsign('D-EABC'), 'D-EABC', 'SI callsign registration stays');
eq(V.siCallsign('Rescue-delta-four-four-one-one'), 'Rescue D4411', 'SI callsign name + spelled');
eq(V.siCallsign('D-edlh-delta-four-four-one-one'), 'D-4411', 'SI callsign prefix + spelled');
eq(V.makeReadback('D-4411, Taxi to holding point runway 26 at your discretion.', 'D-4411', 'Innsbruck Tower'), 'Taxi to holding point runway 26, D-4411.', 'readback without at your discretion');
// German mode: speech forms and the German texts
const DE = { lang: 'de' };
eq(V.sayAltitude(2500, DE), 'zwo tausend fuenf hundert', 'DE altitude');
eq(V.sayFrequency('121.7', DE), 'eins zwo eins Komma sieben', 'DE frequency');
eq(V.sayRunway('24L', DE), 'zwo vier links', 'DE runway');
eq(V.spoken('squawk', '7000', DE), 'sieben null null null', 'DE squawk');
eq(V.spoken('direction', 'north', DE), 'noerdlich', 'DE direction adverb');
eq(V.toText('nach {direction:n}', () => 'southwest', { lang: 'de' }), 'nach Suedwesten', 'DE direction noun');
eq(V.spoken('station', 'Paderborn Tower', DE), 'Paderborn Turm', 'DE station');
eq(V.spoken('direction', 'north', {}), 'north', 'EN direction unchanged');
eq(V.written('parking', 'General Aviation Apron Spot 3', { lang: 'de' }), 'GA-Vorfeld Position 3', 'DE parking from SayIntentions');
eq(V.written('parking', 'Main Apron Gate 1', { lang: 'de' }), 'Hauptvorfeld Position 1', 'DE parking main apron');
eq(V.written('landing', 'full stop', { lang: 'de' }), 'Abschlusslandung', 'DE full stop');
const deText = JSON.parse(fs.readFileSync(path.join(root, 'src', 'data', 'procedures-de.json'), 'utf8'));
const srcById = {};
data.procedures.forEach((p) => (srcById[p.id] = p));
Object.keys(profAllDe()).forEach((pid) => (profAllDe()[pid].add || []).forEach((p) => (srcById[p.id] = srcById[p.id] || p)));
function profAllDe() { return JSON.parse(fs.readFileSync(path.join(root, 'src', 'data', 'profiles.json'), 'utf8')).profiles; }
Object.keys(deText.procedures).forEach((id) => {
	const d = deText.procedures[id];
	check(!!srcById[id], 'DE: unknown id ' + id);
	check(Array.isArray(d.v) && d.v.length === 3, 'DE ' + id + ': needs 3 variants');
	(d.v || []).concat([d.title || '', d.call || '', d.reply || '', d.atc || '']).forEach((x) => {
		check(/^[ -~]*$/.test(x), 'DE ' + id + ': non-ASCII: ' + x);
		V.keysOf(x).forEach((k) => check(!!V.VARS[k], 'DE ' + id + ': unknown placeholder {' + k + '}'));
	});
});
Object.keys(deText.quick || {}).forEach((id) => check(/^[ -~]*$/.test(JSON.stringify(deText.quick[id])), 'DE quick ' + id + ': non-ASCII'));
console.log('German texts: ' + Object.keys(deText.procedures).length + ' procedures, ' + Object.keys(deText.quick || {}).length + ' quick words');

// every phrase (base and country additions) has a WHY text for the info button
const why = JSON.parse(fs.readFileSync(path.join(root, "src", "data", "why.json"), "utf8"));
const profAll = JSON.parse(fs.readFileSync(path.join(root, "src", "data", "profiles.json"), "utf8")).profiles;
const whyIds = data.procedures.map((p) => p.id);
Object.keys(profAll).forEach((pid) => (profAll[pid].add || []).forEach((p) => whyIds.push(p.id)));
whyIds.forEach((id) => check(!!why[id] && why[id].length > 40, "why: no purpose text for " + id));
Object.keys(why).forEach((id) => check(/^[ -~]*$/.test(why[id]), "why: non-ASCII text for " + id));
console.log("why texts: " + whyIds.filter((id) => why[id]).length + " / " + whyIds.length);

console.log(data.procedures.length + " procedures, " + data.procedures.length * 3 + " phrases, " + texts.length + " texts checked");
if (fails) { console.log(fails + " check(s) failed"); process.exit(1); }
console.log("self-test ok");
