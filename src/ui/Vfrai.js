// VFRai - the window (EFB app page; also shown by tools/preview/preview.html).
//
// Two pages:
//   CHEAT SHEET  all VFR procedures by flight phase, one card per row over the
//                full width; the complete FIRST CALL of a phase comes first; a card
//                opens to show the variants and the expected ATC response.
//   SETUP        flight values, SimBrief, SayIntentions, display options.
// Every placeholder in a phrase is a chip: tap it to set the value with a picker
// (keypad, letters, compass ...). Values are global - set the runway once and
// every phrase shows it. Green = automatic, blue = set by you, orange = missing.
//
// Written for the sim's HTML engine (Coherent GT): ASCII text only, no flex gap,
// no grid, no :empty; content scrolls instead of being squeezed.
//
// Usage: var ui = new VfraiUi(sectionElement, { efb: true }); ui.start(); ... ui.stop();

import DATA from "../data/procedures.json";
import PATTERNS from "../data/patterns.json";
import { renderDiagram } from "./diagram.js";
import { HELP } from "./help.js";
import WHY from "../data/why.json";
import { REFERENCE } from "./reference.js";
import DE_TEXT from "../data/procedures-de.json";
import { LinkClient } from "./linkclient.js";
import { installFlight, installAtcLog } from "./flight.js";
import { installFreq } from "./freq.js";
import { VARS, PHONETIC, parse, written, spoken, sayDigits, makeReadback, siCallsign } from "./vars.js";
import { Sources, squawkCode } from "./sources.js";
import { PROFILES, DEFAULT_PROFILE, profileIds, profileForIcao, buildProcs, phaseNote, profileVar } from "./profiles.js";

/* global APP_VERSION, GetStoredData, SetStoredData, Coherent */

var STORE_KEY = "VFRAI_SETTINGS_V1";
var KEEP_KEYS = ["type", "fis", "persons"];     // manual values not replaced by a new automatic value (this flight only)
var FONT_PX = { S: 13, M: 15, L: 17, XL: 20 };
var VERSION = (function () { try { return APP_VERSION; } catch (e) { return "dev"; } })();

var DEFAULTS = {
	simbriefId: "", apiKey: "", useSapi: true, font: "M", niner: true, shortCs: false,
	spoken: false, rnd: false, follow: false, where: "auto", country: "auto", keep: {}, ticks: {}, ticksFlight: "", lang: "en",
	// RESQ (device page; resq.html reads them from this device: VFRAI_SETTINGS_V1)
	resqSend: true, resqCs: "",
};

var PHASES = DATA.phases;

// ---- Helpers ------------------------------------------------------------------

function esc(s) {
	return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pad2(n) { return n < 10 ? "0" + n : String(n); }
// small action buttons on a phrase: copy to the Windows clipboard, send to SayIntentions
var ICON_COPY = '<svg class="vf-acticon" viewBox="0 0 20 20"><path fill="currentColor" d="M3 2h10v2H5v10H3z"/><path fill="currentColor" fill-rule="evenodd" d="M7 6h10v12H7zM9 8v8h6V8z"/></svg>';
var ICON_SKIP = '<svg class="vf-acticon" viewBox="0 0 20 20"><polygon fill="currentColor" points="3,3 12,10 3,17"/><rect x="13" y="3" width="3" height="14" fill="currentColor"/></svg>';
var ICON_SEND = '<svg class="vf-acticon" viewBox="0 0 20 20"><polygon fill="currentColor" points="2,2 19,10 2,18 5,10.9 12,10 5,9.1"/></svg>';
// filled check mark (sim: filled shapes only, no strokes)
var CHECK_SVG = '<svg class="vf-checksvg" viewBox="0 0 16 16"><polygon points="1.5,8.6 3.6,6.5 6.4,9.3 12.4,3.2 14.5,5.3 6.4,13.4" fill="currentColor"/></svg>';

function loadSettings() {
	var s = {};
	try {
		var raw = typeof GetStoredData === "function" ? GetStoredData(STORE_KEY) : "";
		s = raw ? JSON.parse(raw) : {};
	} catch (e) { s = {}; }
	var out = {};
	Object.keys(DEFAULTS).forEach(function (k) {
		out[k] = s[k] !== undefined && typeof s[k] === typeof DEFAULTS[k] ? s[k] : JSON.parse(JSON.stringify(DEFAULTS[k]));
	});
	if (!FONT_PX[out.font]) out.font = "M";
	return out;
}

// ---- Window -----------------------------------------------------------------------

export function VfraiUi(root, options) {
	var self = this;
	this.root = root;
	this.options = options || {};
	this.settings = loadSettings();
	this.manual = {};
	this.sources = new Sources(this.settings, { fake: !!this.options.fake, link: this.options.link || null });
	this.linkId = "u" + Math.floor(Math.random() * 1e9).toString(36);   // who wrote the shared values
	this.sharedV = 0;
	// EFB app: finds VFRaTc Link on this PC (if it runs) and shares the values with the devices
	this.link = this.options.link || (this.options.efb && (!this.options.fake || this.options.linkTest) ? new LinkClient() : null);
	this.sources.onChange = function () { self.onData(); };
	this.page = "sheet";
	this.phase = "GROUND";
	this.lastHint = "";
	this.open = {};
	this.done = this.settings.ticks || {};     // phrases ticked off - kept per SayIntentions flight
	this.why = {};              // WHY boxes open
	this.sendArm = "";          // (no longer used: SEND transmits with one tap)
	this.sendAt = 0;            // last transmission (short lock)
	this.variant = {};
	this.rndPick = {};
	this.quick = "";
	this.wxOpen = false;        // weather / ATIS box open
	this.wxExtra = [];          // more airports for the weather box (ICAO)
	this.wxIcao = "";           // text in the ICAO field
	this.wxBusy = false;
	this.refreshAt = 0;         // last manual refresh (30 s lock)
	this.picker = null;
	this.sbInfo = "";
	this.sbBusy = false;
	this.focused = null;
	this.pendingRender = false;
	// every sim start begins with a clean flight (a device takes the values of the EFB instead)
	if (!this.options.link) this.resetFlightValues();
	if (this.link) this.link.onShared = function (sh) { self.applyShared(sh); };
	this.linkInfo = null;
	this.qrRows = null;
	if (this.link && !this.options.link) this.link.onInfo = function (info) {
		var had = !!self.linkInfo;
		self.linkInfo = info;
		if (!info) self.qrRows = null;
		if (info && (!had || !self.qrRows || self.qrUrl !== info.url)) self.loadQr();
		if (self.page === "setup") self.render();
	};
	this.guid = "VFRai_" + Math.floor(Math.random() * 1e9);
	this.build();
	this.extPages = {};
	VfraiUi.pages.forEach(function (d) { self.extPage(d.id); });
}

// ---- Extra pages (device page only) ---------------------------------------------------
// A module can add a page to the window: src/web/map/map-page.js (MAP), loaded only by the
// device page (src/web/link-app.js) - the EFB app never has it.
//   VfraiUi.addPage({ id, label, create(ui) -> page })   before the window is made
//   page.mount(bodyElement)  the page gets an empty body (when it is opened)
//   page.render()            draw (the page keeps its body; the window draws only the header)
//   page.hidden()            another page is shown
//   page.action(a, x)        a button (data-a / data-x) -> true when it was the page's
//   page.tap(e)              a click on no button -> true when the page used it
VfraiUi.pages = [];
VfraiUi.addPage = function (def) {
	if (def && def.id && !VfraiUi.pages.some(function (d) { return d.id === def.id; })) VfraiUi.pages.push(def);
};

VfraiUi.prototype.extPage = function (id) {
	var def = VfraiUi.pages.filter(function (d) { return d.id === id; })[0];
	if (!def) return null;
	if (!this.extPages[id]) this.extPages[id] = def.create(this);
	return this.extPages[id];
};

// an extra page: the header is drawn again, the body stays (made once when the page opens)
VfraiUi.prototype.renderExt = function (ext) {
	if (!this.extBody || !this.scroll.contains(this.extBody) || this.extBodyFor !== this.page) {
		this.scroll.innerHTML = '<div class="vf-exthead"></div><div class="vf-extbody"></div>';
		this.scroll.scrollTop = 0;
		this.extHead = this.scroll.querySelector(".vf-exthead");
		this.extBody = this.scroll.querySelector(".vf-extbody");
		this.extBodyFor = this.page;
		ext.mount(this.extBody);
	}
	this.extHead.innerHTML = this.headerHtml();
	ext.render();
};

VfraiUi.prototype.start = function () {
	this.sources.start();
	if (this.link && this.link.start) this.link.start(this.sharedData(), this.linkId);
	this.render();
};

VfraiUi.prototype.stop = function () {
	this.sources.stop();
	if (this.link && this.link.stop) this.link.stop();
};

// what the EFB and the devices share: your values, ticks, country, language, SimBrief ID
VfraiUi.prototype.sharedData = function () {
	var s = this.settings;
	return { flow: this.flowSet || {}, manual: this.manual, manualBase: this.manualBase || {}, done: this.done, country: s.country, lang: s.lang, where: s.where, simbriefId: s.simbriefId, ticksFlight: s.ticksFlight };
};

VfraiUi.prototype.pushShared = function () {
	if (!this.link || this.applying) return;
	var self = this;
	clearTimeout(this.pushTimer);
	this.pushTimer = setTimeout(function () { self.link.send(self.sharedData(), self.linkId); }, 250);
};

// shared values from another device (or the EFB): take them, without sending them back
VfraiUi.prototype.applyShared = function (sh) {
	if (!sh || !sh.data || sh.v <= this.sharedV) return;
	this.sharedV = sh.v;
	if (sh.from === this.linkId) return;
	var d = sh.data, s = this.settings;
	if (!d.manual) return;                 // nothing shared yet
	this.applying = true;
	this.manual = d.manual || {};
	this.manualBase = d.manualBase || {};
	this.done = d.done || {};
	this.flowSet = d.flow || {};
	if (d.country) s.country = d.country;
	if (d.lang) s.lang = d.lang;
	if (d.where) s.where = d.where;
	if (d.simbriefId !== undefined) s.simbriefId = d.simbriefId;
	if (d.ticksFlight !== undefined) s.ticksFlight = d.ticksFlight;
	this.save();
	this.applying = false;
	this.sources.combine(true);
	this.render();
};

VfraiUi.prototype.save = function () {
	var self = this;
	this.pushShared();
	this.settings.keep = {};
	this.settings.ticks = this.done;
	KEEP_KEYS.forEach(function (k) { if (self.manual[k]) self.settings.keep[k] = self.manual[k]; });
	try { if (typeof SetStoredData === "function") SetStoredData(STORE_KEY, JSON.stringify(this.settings)); } catch (e) { /* ignore */ }
};

// New values from the sources. The page is rebuilt only when its structure
// changes (ATC line, status); otherwise the values are updated in
// place, so a click is never lost to a rebuild (e.g. heading during a turn).
// a new flight: your values, ticks, fixed country and extra weather airports are cleared
// (display settings, SimBrief ID and api_key stay)
VfraiUi.prototype.resetFlightValues = function () {
	this.manual = {};
	this.manualBase = {};
	this.done = {};
	this.open = {};
	this.why = {};
	this.wxExtra = [];
	this.flowSet = {};
	this.flowPick = "";
	this.copyBox = "";
	this.sendArm = "";
	this.sources.atisPick = null;
	var s = this.settings;
	s.keep = {}; s.ticks = {}; s.ticksFlight = ""; s.country = "auto"; s.where = "auto";
	this.save();
};

VfraiUi.prototype.onData = function () {
	var src = this.sources;
	// flight restarted in the same sim session (Sources counts it)
	if ((src.restarts || 0) !== this.seenRestarts) {
		if (this.seenRestarts !== undefined) { this.resetFlightValues(); this.flash("New flight - your values were reset"); }
		this.seenRestarts = src.restarts || 0;
	}
	this.dropOutdatedManual();
	// a new SayIntentions flight: start with no ticks
	var fid = src.si.ok && src.si.fd && src.si.fd.flight_id ? String(src.si.fd.flight_id) : "";
	if (fid && fid !== String(this.settings.ticksFlight || "")) {
		var hadTicks = Object.keys(this.done).length > 0;
		if (this.settings.ticksFlight) this.done = {};
		this.settings.ticksFlight = fid;
		this.save();
		if (hadTicks && !Object.keys(this.done).length) this.flash("New SayIntentions flight - ticks cleared");
	}
	var hint = src.phaseHint();
	if (this.settings.follow && hint && hint !== this.lastHint && this.page === "sheet") this.phase = hint;
	this.lastHint = hint;
	// take-off / landing: jump to the phase that fits now
	var where = this.whereNow();
	if (this.lastWhere && where !== this.lastWhere) this.phase = this.visiblePhase(hint);
	this.lastWhere = where;
	if (this.structureSig() !== this.structSig) this.render();
	else this.patchValues();
	if (this.picker && !(this.focused && this.ovl.contains(this.focused))) this.renderPicker();
};

// country profile: AUTO = from the ICAO code of the airport (SayIntentions / SimBrief)
VfraiUi.prototype.countryNow = function () {
	var c = this.settings.country;
	if (c && c !== "auto" && PROFILES[c]) return c;
	var icao = this.sources.countryIcao();
	return icao ? profileForIcao(icao) : DEFAULT_PROFILE;
};

VfraiUi.prototype.procs = function () {
	var list = buildProcs(this.countryNow());
	if (this.settings.lang !== "de") return list;
	// German texts where there is a translation (title, call, reply, variants, ATC response)
	return list.map(function (p) {
		var d = DE_TEXT.procedures[p.id];
		if (!d) return p;
		var o = {};
		Object.keys(p).forEach(function (k) { o[k] = p[k]; });
		["title", "call", "reply", "atc"].forEach(function (k) { if (d[k]) o[k] = d[k]; });
		if (d.v && d.v.length === 3) o.v = d.v;
		o.de = true;
		return o;
	});
};

VfraiUi.prototype.quickWords = function () {
	if (this.settings.lang !== "de") return DATA.quick;
	return DATA.quick.map(function (w) {
		var d = DE_TEXT.quick[w.id];
		return d ? { id: w.id, label: d.label || w.label, phrase: d.phrase || w.phrase, means: d.means || w.means } : w;
	});
};

// GROUND / AIRBORNE filter: "auto" follows the sim (SIM ON GROUND)
VfraiUi.prototype.whereNow = function () {
	var w = this.settings.where;
	if (w === "ground" || w === "air" || w === "all") return w;
	var g = this.sources.onGround();      // sim, else SayIntentions
	return g === null ? "all" : g ? "ground" : "air";
};

VfraiUi.prototype.procVisible = function (p) {
	var w = this.whereNow();
	return w === "all" || p.at === "both" || p.at === w;
};

VfraiUi.prototype.visiblePhases = function () {
	var self = this;
	var procs = this.procs();
	// aerodrome with tower: no AFIS / Radio tab; without tower: no tower tabs
	var ap = this.settings.where === "all" ? null : this.airportNow();
	var hide = !ap ? [] : ap.towered ? ["AFIS"] : ["GROUND", "ARRIVAL", "LANDING"];
	return PHASES.filter(function (ph) {
		return hide.indexOf(ph.id) < 0 && procs.some(function (p) { return p.phase === ph.id && self.procVisible(p); });
	});
};

// the aerodrome that matters now (on the ground: where you are; arriving: the destination)
// with towered true / false, or null while unknown
VfraiUi.prototype.airportNow = function () {
	var src = this.sources;
	var ground = src.onGround();
	var icao = "";
	if (ground) icao = src.countryIcao();
	else if (ground === false && ["ARRIVAL", "CIRCUIT"].indexOf(src.phaseHint()) >= 0) icao = src.nearIcao;
	var info = icao && src.apInfo[icao];
	if (!info || info.towered === undefined) return null;
	return { icao: icao, towered: !!info.towered };
};

// the wanted phase if it has cards now, else the first one that has
VfraiUi.prototype.visiblePhase = function (want) {
	var list = this.visiblePhases();
	for (var i = 0; i < list.length; i++) if (list[i].id === want) return want;
	var ap = this.airportNow();
	if (ap && !ap.towered && list.some(function (p) { return p.id === "AFIS"; })) return "AFIS";
	return list.length ? list[0].id : PHASES[0].id;
};

// a value you set stays until SayIntentions / ATC / the sim reports a different one
VfraiUi.prototype.dropOutdatedManual = function () {
	var self = this;
	var changed = [];
	Object.keys(this.manual).forEach(function (k) {
		if (KEEP_KEYS.indexOf(k) >= 0 || !self.manualBase) return;
		var now = self.sources.auto[k];
		if (now !== undefined && now !== "" && k in self.manualBase && String(now) !== String(self.manualBase[k] || "")) {
			delete self.manual[k];
			delete self.manualBase[k];
			changed.push((VARS[k] && VARS[k].short) || k);
		}
	});
	if (changed.length) this.flash("Updated from " + "SayIntentions / ATC: " + changed.join(", "));
};

VfraiUi.prototype.structureSig = function () {
	var src = this.sources;
	return JSON.stringify([src.sapiReady(), src.lastAtc, src.statusLine(), !!src.sb, src.phaseHint(), this.phase, this.whereNow(), this.countryNow(), JSON.stringify(src.airports()), this.isFL("alt"), this.isFL("newAlt"), this.airportNow(), this.warnings(),
		src.clearance, this.wxOpen, this.wxBusy, this.optsOpen, this.logOpen, this.quickOpen, Object.keys(this.done).length, this.settings.lang,
		this.page === "setup" ? Object.keys(src.from).sort().join() : "", this.page === "setup" && this.linkInfo ? [this.linkInfo.devices, this.linkInfo.network, this.linkInfo.url, this.linkInfo.update] : 0,
		this.page === "flight" ? this.flightSig() + "|" + (src.sapi.comms || []).map(function (c) { return c.id + (c.outgoing_message ? "a" : "p"); }).join(",") : "",
		JSON.stringify(this.nextCall() || 0), this.sendArm]);
};

VfraiUi.prototype.shownValue = function (k, spokenForm, empty, fl, form) {
	var v = this.val(k);
	if (!v) return empty !== undefined ? empty : "[" + ((VARS[k] && VARS[k].short) || k.toUpperCase()) + "]";
	if (fl) {
		var lvl = String(Math.round(Number(v) / 100));
		return spokenForm ? (this.settings.lang === "de" ? "Flugflaeche " : "flight level ") + sayDigits(lvl, this.sayOpts(true)) : "FL" + (lvl.length < 2 ? "0" + lvl : lvl);
	}
	return spokenForm ? spoken(k, v, this.sayOpts(true), form) : written(k, v, this.sayOpts(false), form);
};

// altitudes above the transition altitude (from SayIntentions) are flight levels
VfraiUi.prototype.isFL = function (k) {
	if (k !== "alt" && k !== "newAlt") return false;
	var ta = this.sources.ta;
	var v = Number(this.val(k));
	return ta > 0 && isFinite(v) && v > ta;
};

VfraiUi.prototype.patchValues = function () {
	var self = this;
	Array.prototype.forEach.call(this.scroll.querySelectorAll("[data-vk]"), function (el) {
		var k = el.getAttribute("data-vk");
		var f = el.getAttribute("data-vf");          // "w" written, "s" spoken, "e" written or "--", "fw" / "fs" flight level
		var text = self.shownValue(k, f === "s" || f === "fs", f === "e" ? "--" : undefined, f === "fw" || f === "fs", el.getAttribute("data-vm") || "");
		if (el.textContent !== text) el.textContent = text;
		var base = el.getAttribute("data-vc") || "";
		var cls = base + " " + self.state(k);
		if (el.className !== cls) el.className = cls;
	});
	var com = this.scroll.querySelector("[data-com]");
	if (com) com.textContent = this.comText();
};

VfraiUi.prototype.comText = function () {
	var sim = this.sources.sim;
	return sim && sim.com1 > 100 ? sim.com1.toFixed(3) : "--";
};

// a value shown in the page that patchValues() can update in place
VfraiUi.prototype.valSpan = function (k, fmt, baseCls, extra, form) {
	var text = this.shownValue(k, fmt === "s" || fmt === "fs", fmt === "e" ? "--" : undefined, fmt === "fw" || fmt === "fs", form);
	return '<span class="' + baseCls + " " + this.state(k) + '" data-vk="' + k + '" data-vf="' + fmt + '"' + (form ? ' data-vm="' + form + '"' : "") + ' data-vc="' + baseCls + '"' + (extra || "") + ">" + esc(text) + "</span>";
};

// ---- Values ---------------------------------------------------------------------

VfraiUi.prototype.val = function (k) {
	var m = this.manual[k];
	if (m !== undefined && m !== null && m !== "") return String(m);
	var a = this.sources.auto[k];
	if (a !== undefined && a !== null && a !== "") return String(a);
	return profileVar(this.countryNow(), k);
};

VfraiUi.prototype.state = function (k) {
	if (this.manual[k] !== undefined && this.manual[k] !== "") return "man";
	return this.sources.auto[k] || profileVar(this.countryNow(), k) ? "auto" : "miss";
};

VfraiUi.prototype.sayOpts = function (spokenForm) {
	return { niner: this.settings.niner, shortCs: this.settings.shortCs, spoken: spokenForm, lang: this.settings.lang === "de" ? "de" : "en" };
};

// template -> HTML with tappable chips
VfraiUi.prototype.phraseHtml = function (tpl, spokenForm) {
	var self = this;
	var parts = parse(tpl);
	var fl = parts.map(function (p) { return p.t === "var" && self.isFL(p.k); });
	return parts.map(function (p, i) {
		if (p.t === "txt") {
			var t = p.s;
			if (fl[i - 1]) t = t.replace(/^ (feet|Fuss)\b/, "");        // "{alt} feet" -> "FL55"
			if (fl[i + 1]) t = t.replace(/\b(altitude|Hoehe) $/, "");   // "altitude {alt}" -> "FL55"
			return esc(t);
		}
		var fmt = fl[i] ? (spokenForm ? "fs" : "fw") : (spokenForm ? "s" : "w");
		return self.valSpan(p.k, fmt, "vf-chip", ' data-a="var" data-x="' + p.k + '"', p.f);
	}).join("");
};

// template -> plain text; null when a value is missing
VfraiUi.prototype.phraseText = function (tpl, spokenForm) {
	var self = this;
	var o = this.sayOpts(spokenForm);
	var missing = false;
	var parts = parse(tpl);
	var fl = parts.map(function (p) { return p.t === "var" && self.isFL(p.k); });
	var text = parts.map(function (p, i) {
		if (p.t === "txt") {
			var t = p.s;
			if (fl[i - 1]) t = t.replace(/^ (feet|Fuss)\b/, "");
			if (fl[i + 1]) t = t.replace(/\b(altitude|Hoehe) $/, "");
			return t;
		}
		var v = self.val(p.k);
		if (!v) { missing = true; return ""; }
		if (fl[i]) return self.shownValue(p.k, spokenForm, "", true);
		return spokenForm ? spoken(p.k, v, o, p.f) : written(p.k, v, o, p.f);
	}).join("");
	return missing ? null : text.replace(/\s+/g, " ").trim();
};

VfraiUi.prototype.actButtons = function (ref) {
	var armed = this.sendArm === ref;
	return '<span class="vf-acts"><span class="vf-act" data-a="copy" data-x="' + ref + '">COPY</span>' +
		'<span class="vf-act send' + (armed ? " armed" : "") + '" data-a="send" data-x="' + ref + '">' + (armed ? "SEND?" : "SEND") + "</span></span>";
};

// the written text of a phrase ("ID|call" or "ID|0..2"), null when a value is still open
// readback of the last ATC message, with your callsign
VfraiUi.prototype.readbackText = function () {
	var atc = this.sources.lastAtc;
	if (!atc || !atc.text) return "";
	// the callsign SayIntentions uses for you (cleaned), else the one shown in VFRaTc
	var fd = this.sources.si.ok ? this.sources.si.fd || {} : {};
	var cs = siCallsign(fd.callsign);
	if (!cs) { var v = this.val("callsign"); cs = v ? written("callsign", v, this.sayOpts(false)) : ""; }
	return makeReadback(atc.text, cs, atc.station);
};

// ---- button control: FIX, NEXT ----

VfraiUi.prototype.applyFix = function (ev) {
	var self = this, n = 0;
	this.warnings();
	this.fixes.forEach(function (f) {
		if (ev && f.ev !== ev) return;
		if (self.sources.simEvent(f.ev, f.value)) { n++; self.flash(f.done); }
		else self.flash("Could not set it in the aircraft (" + f.ev + ")", true);
		if (f.ev === "COM_RADIO_SET_HZ") self.tunedFor = self.sources.contact ? self.sources.contact.id : "";
	});
	if (n > 1) this.flash(n + " settings changed in the aircraft");
	setTimeout(function () { self.sources.combine(true); }, 1200);
};

// a variant of a card without open values (the chosen one first), or -1
VfraiUi.prototype.completeVariant = function (p) {
	var self = this, order = [this.variantOf(p)];
	p.v.forEach(function (x, i) { if (i !== order[0]) order.push(i); });
	for (var i = 0; i < order.length; i++) if (self.phraseText(p.v[order[i]], false) !== null) return order[i];
	return -1;
};

// the next radio call: { id, part: call | msg, text, title, missing }
//   1. after "contact X on freq" and COM1 tuned to it: the check-in on the new frequency
//   2. else the first open card of the FLIGHT step NOW (first call: station + callsign first)
VfraiUi.prototype.nextCall = function () {
	var self = this, src = this.sources;
	// 0. ATC spoke last and gave an instruction: first read it back ("Taxi to holding point runway 26
	//    at your discretion" -> "Taxi to holding point runway 26, D-4411") - before the next call
	var rb = this.pendingReadback();
	if (rb) return { id: "RB", part: "rb", key: rb.key, title: "Read back - " + (rb.station || "ATC"), text: rb.text };
	var c = src.contact, sim = src.sim || {};
	if (c && sim.ok && Math.abs(sim.com1 - Number(c.freq)) <= 0.003 && !(this.checkedIn || {})[c.id]) {
		var ci = this.procs().filter(function (p) { return p.id === "FIRST_DEP_FREQ"; })[0];
		if (ci) {
			var vi = this.completeVariant(ci);
			return { id: ci.id, part: "checkin", contact: c.id, title: "Check in on " + (c.station || c.freq), text: vi >= 0 ? this.phraseText(ci.v[vi], false) : null, card: ci };
		}
	}
	var steps = this.flightSteps(), now = this.flightNow(steps);
	var st = steps.filter(function (s) { return s.st.id === now; })[0];
	if (!st) return null;
	var sent = this.sentParts || {};
	var p = st.seq.filter(function (q) { return !self.done[q.id]; })[0];     // the calls of the step in order
	if (!p) return null;
	if (p.call && !sent[p.id + "|call"]) return { id: p.id, part: "call", title: p.title + " - step 1", text: this.phraseText(p.call, false), card: p };
	var v = this.completeVariant(p);
	return { id: p.id, part: "msg", title: p.title, text: v >= 0 ? this.phraseText(p.v[v], false) : null, card: p };
};

// an ATC instruction that needs a readback and has none yet: { key, text, station } or null.
// ATC spoke last (your newest call came before its answer), the message is at most 5 minutes old and
// holds something to read back - not "pass your message", "roger", "say again", "stand by".
var RB_NEED = /\b(taxi|runway|holding point|hold short|hold position|line up|cleared|squawk|qnh|altimeter|contact|frequency|monitor|climb|descend|maintain|heading|turn (left|right)|report|enter|leave|cross|join|vacate|backtrack|follow|expect)\b/i;
var RB_NOT = /^\s*([A-Z0-9-]+(\s+[A-Za-z]+)?,\s*)*(pass your message|go ahead|roger|say again|stand ?by|good (morning|day|afternoon|evening)|radio check|reading you)/i;
// does this ATC message hold something to read back? (not "Correct", "Roger", "Pass your message" ...)
VfraiUi.prototype.needsReadback = function (text) { return RB_NEED.test(text || "") && !RB_NOT.test(text || ""); };
VfraiUi.prototype.pendingReadback = function () {
	var a = this.sources.lastAtc;
	if (!a || !a.text || !a.pilotFirst) return null;
	var at = Date.parse(a.at || "");
	if (isFinite(at) && Date.now() - at > 300000) return null;
	if (!RB_NEED.test(a.text) || RB_NOT.test(a.text)) return null;
	var key = (a.at || "") + "|" + a.text;
	if ((this.rbDone || {})[key]) return null;
	var text = this.readbackText();
	return text ? { key: key, text: text, station: a.station } : null;
};

VfraiUi.prototype.nextSent = function (nx) {
	if (nx.part === "rb") { (this.rbDone = this.rbDone || {})[nx.key] = true; return; }
	this.sentParts = this.sentParts || {};
	if (nx.part === "call") { this.sentParts[nx.id + "|call"] = true; return; }
	if (nx.part === "checkin") { (this.checkedIn = this.checkedIn || {})[nx.contact] = true; return; }
	this.done[nx.id] = true;
	this.save();
};

VfraiUi.prototype.nextSkip = function () {
	var nx = this.nextCall();
	if (!nx) return;
	if (nx.part === "rb") (this.rbDone = this.rbDone || {})[nx.key] = true;
	else if (nx.part === "checkin") (this.checkedIn = this.checkedIn || {})[nx.contact] = true;
	else { this.done[nx.id] = true; this.save(); }
	this.flash("Skipped: " + nx.title);
};

VfraiUi.prototype.nextRowHtml = function () {
	var nx = this.nextCall();
	if (!nx) return "";
	var txt = nx.text !== null ? esc(nx.text) : '<span class="vf-nxmiss" data-a="goto" data-x="' + nx.id + '">values still open - tap to fill them in</span>';
	return '<div class="vf-cline"><span class="vf-clk nx">NEXT</span><span class="vf-clt"><small>' + esc(nx.title) + "</small>" + txt + "</span>" +
		'<span class="vf-acts"><span class="vf-act ghost" data-a="nx-skip">SKIP</span></span>' + (nx.text !== null ? this.actButtons("NX") : "") + "</div>";
};

VfraiUi.prototype.textOf = function (ref) {
	if (ref === "RB") return this.readbackText() || null;
	if (ref === "NX") { var nx = this.nextCall(); return nx && nx.text ? nx.text : null; }
	var r = ref.split("|");
	var p = this.procs().filter(function (q) { return q.id === r[0]; })[0];
	if (!p) return null;
	var tpl = r[1] === "call" ? p.call : p.v[Number(r[1])];
	return tpl ? this.phraseText(tpl, false) : null;
};

VfraiUi.prototype.copyPhrase = function (ref) {
	var self = this;
	var text = this.textOf(ref);
	if (text === null) { this.flash(ref === "RB" ? "No ATC message to read back yet." : "Fill in the orange values first.", true); return; }
	var fallback = function () {
		var ok = false;
		try {
			var ta = document.createElement("textarea");
			ta.value = text;
			ta.setAttribute("readonly", "");
			ta.style.position = "absolute"; ta.style.left = "-2000px"; ta.style.top = "0";
			document.body.appendChild(ta);
			ta.select();
			ok = !!(document.execCommand && document.execCommand("copy"));
			document.body.removeChild(ta);
		} catch (e) { ok = false; }
		if (ok) { self.flash("Copied - paste it into the SayIntentions window (Ctrl+V)"); return; }
		// the sim does not allow the clipboard: show the text to copy by hand
		self.copyBox = { ref: ref, text: text };
		self.render();
	};
	try {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(function () { self.flash("Copied - paste it into the SayIntentions window (Ctrl+V)"); }, fallback);
			return;
		}
	} catch (e) { /* use the fallback */ }
	fallback();
};

// SEND: one tap transmits (no second tap - a double tap within 3 s is caught below)
VfraiUi.prototype.sendPhrase = function (ref) {
	var self = this;
	var text = this.textOf(ref);
	if (text === null) { this.flash(ref === "RB" ? "No ATC message to read back yet." : "Fill in the orange values first.", true); return; }
	if (text.length > 255) { this.flash("Too long for SayIntentions (max 255 characters).", true); return; }
	if (!this.sources.apiKey()) { this.flash("Sending needs a SayIntentions flight (api_key).", true); return; }
	this.sendArm = "";
	clearTimeout(this.sendArmTimer);
	if (Date.now() - this.sendAt < 3000) { this.flash("Wait a moment before the next transmission.", true); this.render(); return; }
	this.sendAt = Date.now();
	this.flash("Sending: " + text);
	this.render();
	var nx = ref === "NX" ? this.nextCall() : null;
	var rbKey = ref === "RB" ? (this.pendingReadback() || {}).key : null;      // READBACK sent: NEXT goes on
	this.sources.sendToAtc(text, function (err) {
		self.flash(err ? "Not sent: " + err : "Sent to SayIntentions on COM1", !!err);
		if (!err && rbKey) { (self.rbDone = self.rbDone || {})[rbKey] = true; self.render(); }
		if (!err && nx) { self.nextSent(nx); self.render(); }
	});
};

VfraiUi.prototype.variantOf = function (p) {
	if (this.settings.rnd && !p.fixed) {
		if (this.rndPick[p.id] === undefined) this.rndPick[p.id] = Math.floor(Math.random() * p.v.length);
		return this.rndPick[p.id];
	}
	return this.variant[p.id] || 0;
};

// ---- Building and events -----------------------------------------------------------

VfraiUi.prototype.build = function () {
	var self = this;
	this.root.classList.add("vf-main");
	this.root.innerHTML = '<div class="vf-scroll"></div><div class="vf-ovl vf-hidden"></div><div class="vf-toast vf-hidden"></div>';
	this.toast = this.root.querySelector(".vf-toast");
	this.scroll = this.root.querySelector(".vf-scroll");
	this.ovl = this.root.querySelector(".vf-ovl");
	this.root.addEventListener("click", function (e) { self.onClick(e); });
	this.hookFocusRelease();
	this.applyFont();
};

function actionOf(el, stop) {
	while (el && el !== stop) {
		if (el.getAttribute && el.getAttribute("data-a")) return el;
		el = el.parentNode;
	}
	return null;
}

VfraiUi.prototype.onClick = function (e) {
	var el = actionOf(e.target, this.root);
	if (!el) {
		var ext = this.extPage(this.page);
		if (ext && ext.tap && ext.tap(e)) ext.render();
		return;
	}
	e.stopPropagation();
	var a = el.getAttribute("data-a");
	var x = el.getAttribute("data-x") || "";
	if (a.indexOf("pk-") === 0) { this.pickerAction(a, x); return; }
	this.action(a, x);
	this.render();
};

VfraiUi.prototype.action = function (a, x) {
	var s = this.settings;
	var parts = x.split(":");
	var ext = this.extPage(this.page);
	if (ext && ext.action && ext.action(a, x)) return;
	if (a.indexOf("fl-") === 0 && this.flightAction(a, x)) { if (a !== "fl-step" && a !== "fl-auto") this.save(); return; }
	switch (a) {
		case "page":
			if (ext && x !== this.page && ext.hidden) ext.hidden();
			this.page = x; this.scroll.scrollTop = 0; break;
		case "phase": this.phase = x; this.quick = ""; this.scroll.scrollTop = 0; break;
		case "card": this.open[x] = !this.open[x]; break;
		case "copy": this.copyPhrase(x); return;
		case "fix": this.applyFix(x); return;
		case "tune": this.tuneFreq(x); break;
		case "fix-all": this.applyFix(""); return;
		case "nx-skip": this.nextSkip(); return;
		case "send": this.sendPhrase(x); return;
		case "copy-close": this.copyBox = ""; break;
		case "link-kick": if (this.link && this.link.disconnectAll) this.link.disconnectAll(); this.flash("Devices disconnected"); break;
		case "check": if (this.done[x]) delete this.done[x]; else this.done[x] = true; this.save(); break;
		case "why": this.why[x] = !this.why[x]; break;
		case "check-reset": this.done = {}; this.save(); this.flash("All ticks cleared"); break;
		case "wx-toggle": this.wxOpen = !this.wxOpen; break;
		case "opts": this.optsOpen = !this.optsOpen; break;
		case "log-toggle": this.logOpen = !this.logOpen; break;
		case "quick-toggle": this.quickOpen = !this.quickOpen; if (!this.quickOpen) this.quick = ""; break;
		case "wx-refresh":
		case "refresh-all": this.refreshAll(); break;
		case "wx-load":
			var wi = String(this.wxIcao || "").toUpperCase();
			if (!/^[A-Z0-9]{4}$/.test(wi)) { this.flash("Enter a 4-letter ICAO code.", true); break; }
			if (this.wxExtra.indexOf(wi) < 0) this.wxExtra.push(wi);
			this.sources.atisPick = { icao: wi, at: Date.now() };     // its ATIS letter / QNH fill the values
			if (this.wxExtra.length > 4) this.wxExtra.shift();
			this.wxIcao = "";
			this.refreshWeather(wi);
			break;
		case "wx-remove": this.wxExtra = this.wxExtra.filter(function (i) { return i !== x; }); break;
		case "goto":
			var gp = this.procs().filter(function (p) { return p.id === x; })[0];
			if (gp) {
				// a card for the air while on the ground (or the other way): show all
				if (!this.procVisible(gp)) { this.settings.where = "all"; this.save(); }
				this.page = "sheet"; this.phase = gp.phase; this.open[x] = true; this.scroll.scrollTop = 0;
			}
			break;
		case "variant": this.variant[parts[0]] = Number(parts[1]); this.rndPick[parts[0]] = Number(parts[1]); break;
		case "spoken": s.spoken = x === "1"; this.save(); break;
		case "rnd": s.rnd = !s.rnd; this.rndPick = {}; this.save(); if (this.page === "setup") this.flash("Saved"); break;
		case "reroll": this.rndPick = {}; break;
		case "quick": this.quick = this.quick === x ? "" : x; break;
		case "var": this.openPicker(x); break;
		case "set":
			s[parts[0]] = parts[1] === "true" ? true : parts[1] === "false" ? false : parts[1];
			this.save();
			if (this.page === "setup") this.flash("Saved");
			if (parts[0] === "country") this.flash("Country: " + (parts[1] === "auto" ? "AUTO (" + this.countryNow() + ")" : PROFILES[parts[1]].name));
			if (parts[0] === "font") this.applyFont();
			break;
		case "tog": s[x] = !s[x]; this.save(); this.flash("Saved"); if (x === "useSapi") this.sources.combine(true); break;
		case "sb-load": this.loadSimBrief(); break;
		case "sb-unload": this.sources.unloadSimBrief(); this.sbInfo = ""; break;
		case "clear-manual": this.manual = {}; this.save(); this.flash("Your values cleared - automatic values are used again"); break;
		case "fake": s[x] = !s[x]; this.sources.si.at = 0; this.sources.step(); break;
	}
};

VfraiUi.prototype.copyBoxFor = function (id) {
	if (!this.copyBox || this.copyBox.ref.split("|")[0] !== id) return "";
	return '<div class="vf-copybox"><div class="vf-copyhead"><span>COPY THIS TEXT (select, Ctrl+C) - or type it into the SayIntentions window</span>' +
		'<button type="button" class="vf-mini" data-a="copy-close">CLOSE</button></div><div class="vf-copytext">' + esc(this.copyBox.text) + "</div></div>";
};

VfraiUi.prototype.applyFont = function () {
	this.root.style.fontSize = (FONT_PX[this.settings.font] || 15) + "px";
};

// short message at the bottom of the screen (saved, sent, errors)
VfraiUi.prototype.flash = function (text, isError) {
	var t = this.toast;
	t.textContent = text;
	t.className = "vf-toast" + (isError ? " err" : "");
	clearTimeout(this.noteTimer);
	this.noteTimer = setTimeout(function () { t.className = "vf-toast vf-hidden"; }, isError ? 5000 : 2500);
};

// "SAVED" next to a setup field for a moment
VfraiUi.prototype.savedMark = function (key) {
	var el = this.scroll.querySelector('[data-saved="' + key + '"]');
	if (!el) return;
	el.className = "vf-saved";
	clearTimeout(el._t);
	el._t = setTimeout(function () { el.className = "vf-saved vf-hidden"; }, 2500);
};

// ---- SimBrief ---------------------------------------------------------------------

VfraiUi.prototype.loadSimBrief = function () {
	var self = this;
	if (this.sbBusy) return;
	this.sbBusy = true;
	this.sbInfo = "Loading from SimBrief...";
	this.sources.loadSimBrief(function (err, summary) {
		self.sbBusy = false;
		self.sbInfo = err ? "Error: " + err : summary;
		self.render();
	});
};

// ---- Text fields (Coherent GT focus handling, like the efb_api inputs) -------------------

VfraiUi.prototype.hookInput = function (input, onChange) {
	var self = this;
	input.addEventListener("focus", function () {
		self.focused = input;
		try {
			if (self.options.efb) Coherent.trigger("FOCUS_INPUT_FIELD", { title: "VFRaTc", description: "", default_text: input.value, is_numeric: false, is_efb: true });
			else Coherent.trigger("FOCUS_INPUT_FIELD", self.guid, "", "", "", false);
		} catch (e) { /* not in the sim */ }
	});
	input.addEventListener("blur", function () {
		if (self.focused === input) self.focused = null;
		try { Coherent.trigger("UNFOCUS_INPUT_FIELD", self.guid); } catch (e) { /* not in the sim */ }
		if (self.pendingRender) setTimeout(function () { self.render(); }, 0);
	});
	input.addEventListener("keydown", function (e) {
		e.stopPropagation();
		if (e.keyCode === 13) {
			input.blur();
			if (input.getAttribute("data-in") === "pk") self.pickerAction("pk-ok", "");
			if (input.getAttribute("data-in") === "wxIcao") { self.action("wx-load", ""); self.render(); }
		}
		if (e.keyCode === 27) input.blur();
	});
	input.addEventListener("input", function () { onChange(input.value); });
};

VfraiUi.prototype.releaseFocus = function () {
	if (this.focused) this.focused.blur();
	this.focused = null;
};

VfraiUi.prototype.hookFocusRelease = function () {
	var self = this;
	this.root.addEventListener("mousedown", function (e) {
		if (self.focused && e.target !== self.focused) self.releaseFocus();
	});
	try { Coherent.on("mousePressOutsideView", function () { self.releaseFocus(); }); } catch (e) { /* not in the sim */ }
	window.addEventListener("blur", function () { self.releaseFocus(); });
	try {
		Coherent.on("SetInputTextFromOS", function (text) {
			if (!self.focused) return;
			self.focused.value = String(text || "");
			var ev = document.createEvent("Event");
			ev.initEvent("input", true, true);
			self.focused.dispatchEvent(ev);
		});
	} catch (e) { /* not in the sim */ }
};

// ---- Rendering --------------------------------------------------------------------------

VfraiUi.prototype.cols = function () {
	var w = this.scroll.clientWidth || 1000;
	var px = FONT_PX[this.settings.font] || 15;
	return Math.max(1, Math.min(3, Math.floor(w / (px * 27))));
};

function seg(items, cls) {
	return '<div class="vf-seg' + (cls ? " " + cls : "") + '">' + items.map(function (it) {
		return '<button type="button" class="' + (it.on ? "on" : "") + (it.cls ? " " + it.cls : "") + '" data-a="' + it.a + '" data-x="' + esc(it.x) + '">' + it.html + "</button>";
	}).join("") + "</div>";
}

VfraiUi.prototype.render = function () {
	if (this.focused && this.scroll.contains(this.focused)) { this.pendingRender = true; return; }
	this.pendingRender = false;
	this.structSig = this.structureSig();
	var ext = this.extPage(this.page);
	if (ext) { this.renderExt(ext); return; }
	this.extBody = null;
	var top = this.scroll.scrollTop;
	var html = this.headerHtml();
	if (this.page === "sheet") html += this.sheetHtml();
	else if (this.page === "flight") html += this.flightHtml();
	else if (this.page === "freq") html += this.freqHtml();
	else if (this.page === "country") html += this.countryHtml();
	else if (this.page === "reference") html += this.referenceHtml();
	else html += this.setupHtml();
	this.scroll.innerHTML = html;
	this.scroll.scrollTop = top;
	this.hookPageInputs();
};

VfraiUi.prototype.headerHtml = function () {
	var self = this, src = this.sources;
	var pages = [["sheet", "Cheat sheet"], ["flight", "Flow Guide"], ["freq", "Freq"], ["country", "Country"], ["reference", "Reference"]]
		.concat(VfraiUi.pages.map(function (d) { return [d.id, d.label]; })).concat([["setup", this.settings.lang === "de" ? "Einstellungen" : "Settings"]]);
	var dot = function (on, label) { return '<span class="vf-st"><i class="' + (on ? "on" : "") + '"></i>' + esc(label) + "</span>"; };
	var phone = "";
	if (this.options.link) phone = dot(!!this.options.link.sim(), "Link");
	else if (this.link) phone = dot(!!(this.linkInfo && this.linkInfo.devices > 0), this.linkInfo && this.linkInfo.devices ? "Phone " + this.linkInfo.devices : "Phone");
	var h = '<header class="vf-head"><div class="vf-logo">VFR<span>aTc</span></div><div class="vf-ptabs">' +
		pages.map(function (p) { return '<button type="button" class="' + (self.page === p[0] ? "on" : "") + '" data-a="page" data-x="' + p[0] + '">' + esc(p[1]) + "</button>"; }).join("") + "</div>" +
		'<div class="vf-hright">' + dot(src.si.ok, "SayIntentions") + dot(src.sapiReady() && src.sapi.ok, "API") + phone +
		'<button type="button" class="vf-icon vf-refresh' + (this.refreshLeft() ? " wait" : "") + '" data-a="refresh-all" data-refresh="1">' + this.refreshLabel() + "</button>" +
		'<button type="button" class="vf-icon' + (this.optsOpen ? " on" : "") + '" data-a="opts">Aa</button></div></header>';
	if (this.optsOpen) h += this.optsHtml();
	this.warnList = this.warnings();
	if (this.page === "map" && this.headMin) return h;     // MAP with INFO folded: only the tabs - more map
	h += this.tilesHtml();
	h += this.commsHtml(this.page === "flight");     // the FLIGHT page has NEXT in its SAY block
	return h;
};

// display options behind "Aa" (set once): written / spoken, language, what is shown, random, text size
VfraiUi.prototype.optsHtml = function () {
	var s = this.settings, w = this.whereNow();
	var grp = function (label, items) { return '<div class="vf-ogrp"><span class="vf-olabel">' + label + "</span>" + seg(items, "vf-oseg") + "</div>"; };
	return '<div class="vf-opts">' +
		grp("TEXT", [{ a: "spoken", x: "0", html: "Written", on: !s.spoken }, { a: "spoken", x: "1", html: "Spoken", on: s.spoken }]) +
		grp("LANGUAGE", [{ a: "set", x: "lang:en", html: "EN", on: s.lang !== "de" }, { a: "set", x: "lang:de", html: "DE", on: s.lang === "de" }]) +
		grp("SHOW", [{ a: "set", x: "where:auto", html: "Auto" + (s.where === "auto" ? " (" + (w === "ground" ? "ground" : w === "air" ? "air" : "all") + ")" : ""), on: s.where === "auto" },
			{ a: "set", x: "where:ground", html: "Ground", on: s.where === "ground" }, { a: "set", x: "where:air", html: "Air", on: s.where === "air" }, { a: "set", x: "where:all", html: "All", on: s.where === "all" }]) +
		grp("RANDOM", [{ a: "rnd", x: "", html: s.rnd ? "On" : "Off", on: s.rnd }].concat(s.rnd ? [{ a: "reroll", x: "", html: "New mix", on: false }] : [])) +
		grp("SIZE", ["S", "M", "L", "XL"].map(function (f) { return { a: "set", x: "font:" + f, html: f, on: s.font === f }; })) +
		"</div>";
};

// the values of the flight as tiles - tap one to change it; green = from ATC, red = wrong in the aircraft
VfraiUi.prototype.tilesHtml = function () {
	var self = this, src = this.sources;
	var aps = src.airports();
	var warns = this.warnList || [];
	var tag = function (k) { return src.from[k] === "ATC" ? '<div class="vf-ts atc">ATC</div>' : self.state(k) === "man" ? '<div class="vf-ts man">YOURS</div>' : ""; };
	var tile = function (k, label, inner, sub, cls) {
		return '<div class="vf-tile' + (cls ? " " + cls : "") + '" data-a="var" data-x="' + k + '"><div class="vf-tk">' + label + '</div><div class="vf-tv">' + inner + "</div>" + (sub || "") + "</div>";
	};
	var dep = (aps.orig && aps.orig.icao) || (src.onGround() && src.countryIcao()) || "--", dest = (aps.dest && aps.dest.icao) || "--";
	var sq = warns.filter(function (w) { return /^SQUAWK/.test(w); })[0];
	var newAlt = src.from.newAlt === "ATC" ? this.shownValue("newAlt", false, "", this.isFL("newAlt")) : "";
	return '<div class="vf-tiles">' +
		tile("callsign", "CALLSIGN", this.valSpan("callsign", "e", "vf-tvv")) +
		tile("destName", "ROUTE", esc(dep) + " &gt; " + esc(dest)) +
		tile("station", "STATION", this.valSpan("station", "e", "vf-tvv small"), "", "wide") +
		tile("runway", "RWY", this.valSpan("runway", "e", "vf-tvv"), tag("runway"), src.from.runway === "ATC" ? "atc" : "") +
		tile("atis", "ATIS / QNH", this.valSpan("atis", "e", "vf-tvv") + " / " + this.valSpan("qnh", "e", "vf-tvv")) +
		tile("squawk", "SQUAWK", this.valSpan("squawk", "e", "vf-tvv"), sq ? '<div class="vf-ts bad">YOU ' + esc(sq.split("shows ")[1] || "") + "</div>" : tag("squawk"), sq ? "bad" : src.from.squawk === "ATC" ? "atc" : "") +
		tile("alt", "ALT", this.valSpan("alt", this.isFL("alt") ? "fw" : "e", "vf-tvv"), newAlt ? '<div class="vf-ts atc">CLEARED ' + esc(newAlt) + "</div>" : "") +
		'<div class="vf-tile nolink"><div class="vf-tk">COM1</div><div class="vf-tv"><span data-com="1">' + this.comText() + "</span></div></div>" +
		"</div>";
};
// squawk / altimeter / COM1 do not match what ATC gave
// VFRaTc covers Europe + UK only: ICAO E... / L... (also BI Iceland, BK Kosovo, GC Canary Islands)
VfraiUi.prototype.outsideEurope = function () {
	var icao = this.sources.countryIcao();
	if (/^[A-Z0-9]{4}$/.test(icao)) return /^(E|L|BI|BK|GC)/.test(icao) && !/^(LL|LV)/.test(icao) ? "" : icao;     // LL / LV = Middle East
	var pos = this.sources.position();
	if (pos && !(pos.lat > 27 && pos.lat < 72 && pos.lon > -32 && pos.lon < 42)) return pos.lat.toFixed(0) + " / " + pos.lon.toFixed(0);
	return "";
};

VfraiUi.prototype.warnings = function () {
	var src = this.sources;
	this.fixes = [];                       // the FIX buttons, in the order of the warnings that have one
	var sim = src.sim || {};
	var out = [];
	var fd = src.si.ok ? src.si.fd || {} : {};
	var assigned = (src.sapiReady() && src.sapi.xpdr && src.sapi.xpdr.assigned_code) || (src.atcVals && src.atcVals.squawk) || "";
	// what the transponder shows: SayIntentions sees it best, the sim value is the fallback
	var xp = src.sapiReady() ? src.sapi.xpdr : null;
	var cur = squawkCode((fd.telemetry && fd.telemetry.transponder_code) || (xp && xp.code)) || (sim.ok ? squawkCode(sim.squawk) : "");
	var matches = xp && xp.matches_assigned === true && String(xp.assigned_code) === String(assigned);
	if (assigned && cur && !matches && squawkCode(assigned) !== cur) {
		out.push("SQUAWK " + assigned + " - your transponder shows " + cur);
		this.fixes.push({ text: "SET " + squawkCode(assigned), ev: "XPNDR_SET", value: parseInt(squawkCode(assigned), 16), done: "Transponder set to " + squawkCode(assigned) });
	}
	if (this.outsideEurope()) out.push("OUTSIDE EUROPE (" + this.outsideEurope() + ") - VFRaTc is made for Europe + UK, these phrases do not fit here");
	var qsrc = this.state("qnh") === "man" ? "MAN" : src.from.qnh;
	var qnh = Number(this.val("qnh"));
	var alt = Number(sim.alt);
	if (sim.ok && sim.kohlsman > 900 && qnh > 900 && qsrc && qsrc !== "SIM" && Math.abs(sim.kohlsman - qnh) >= 1 && !(src.ta > 0 && alt > src.ta)) {
		out.push("ALTIMETER " + Math.round(sim.kohlsman) + " - QNH is " + qnh);
		this.fixes.push({ text: "SET " + qnh, ev: "KOHLSMAN_SET", value: Math.round(qnh * 16), done: "Altimeter set to " + qnh });
	}
	var c = src.contact;
	if (c && sim.ok && sim.com1 > 100 && Math.abs(sim.com1 - Number(c.freq)) > 0.003 && Date.now() / 1000 - c.at < 600) {
		out.push("CONTACT " + (c.station ? c.station + " " : "") + c.freq + " - COM1 is " + sim.com1.toFixed(3));
		this.fixes.push({ text: "TUNE " + c.freq, ev: "COM_RADIO_SET_HZ", value: Math.round(Number(c.freq) * 1000) * 1000, done: "COM1 tuned to " + c.freq + " - check in with NEXT" });
	}
	return out;
};

// what ATC gave you last (read from the ATC messages)
VfraiUi.prototype.clearanceHtml = function () {
	var src = this.sources;
	var v = src.atcVals || {};
	var items = [["RWY", "runway"], ["HOLD PT", "holdingPoint"], ["TAXI VIA", "taxiway"], ["VIA / REPORT", "reportingPoint"], ["ALTITUDE", "newAlt"],
		["SQUAWK", "squawk"], ["QNH", "qnh"], ["HEADING", "heading"], ["NEXT", "newStation"], ["FREQ", "freq"]].filter(function (x) { return v[x[1]]; });
	if (!items.length || !src.clearance) return "";
	return '<div class="vf-clear"><div class="vf-clearhead"><span class="vf-label">Clearance - what ATC said</span>' +
		(src.clearance.station ? '<span class="vf-clearst">' + esc(src.clearance.station) + "</span>" : "") + "</div>" +
		'<div class="vf-clearrow">' + items.map(function (x) {
			var val = v[x[1]];
			if (x[1] === "newAlt" && src.ta > 0 && Number(val) > src.ta) val = "FL" + Math.round(Number(val) / 100);
			return '<div class="vf-ci"><div class="vf-sk">' + x[0] + '</div><div class="vf-cv">' + esc(val) + "</div></div>";
		}).join("") + "</div>" +
		'<div class="vf-cleartext">' + esc(src.clearance.text) + "</div></div>";
};

function wxSummary(w) {
	if (!w) return "no data";
	var parts = [];
	var cur = String(w.current || "").toUpperCase();
	var m = String(w.atis || "").match(/\bINFO(?:RMATION)?\s+([A-Z]+)/i);
	if (/^[A-Z]$/.test(cur)) parts.push("INFO " + cur);
	else if (m) parts.push("INFO " + m[1].toUpperCase());
	var metar = String(w.metar || "");
	var wind = metar.match(/\b(\d{3}|VRB)(\d{2,3})(G\d{2,3})?KT\b/);
	if (wind) parts.push(wind[0]);
	var q = metar.match(/\bQ(\d{4})\b/);
	if (q) parts.push("Q" + q[1]);
	var rw = w.preferred_runway_ga_departing || w.active_runways_departing;
	if (rw) parts.push("RWY " + String(rw).split(",")[0]);
	return parts.join("  ") || "no data";
}

// weather / ATIS of departure, destination and more airports - collapsible
VfraiUi.prototype.weatherHtml = function () {
	var self = this;
	var src = this.sources;
	var ap = src.airports();
	var list = [];
	var add = function (icao) { icao = String(icao || "").toUpperCase(); if (/^[A-Z0-9]{4}$/.test(icao) && list.indexOf(icao) < 0) list.push(icao); };
	add(src.si.ok && src.si.fd && src.si.fd.current_airport);
	add(ap.orig && ap.orig.icao);
	add(ap.dest && ap.dest.icao);
	this.wxExtra.forEach(add);
	var head = '<div class="vf-wxhead" data-a="wx-toggle"><span class="vf-label">Weather / ATIS</span><span class="vf-wxsum">' +
		(list.length ? list.slice(0, 3).map(function (i) { return '<span class="vf-wxap">' + esc(i) + "</span> " + esc(wxSummary(src.weatherOf(i))); }).join('<span class="vf-wxsep">|</span>') : "no airport yet") +
		'</span><span class="vf-caret">' + (this.wxOpen ? "-" : "+") + "</span></div>";
	if (!this.wxOpen) return '<div class="vf-wx">' + head + "</div>";
	var body = list.map(function (icao) {
		var w = src.weatherOf(icao);
		var name = src.names[icao] || "";
		var extra = self.wxExtra.indexOf(icao) >= 0;
		return '<div class="vf-wxblock"><div class="vf-wxtitle">' + esc(icao) + (name ? " - " + esc(name) : "") +
			(src.apInfo[icao] && src.apInfo[icao].towered !== undefined ? '<span class="vf-wxtype">' + (src.apInfo[icao].towered ? "TOWER" : "NO TOWER") + "</span>" : "") +
			(extra ? '<button type="button" class="vf-mini red" data-a="wx-remove" data-x="' + esc(icao) + '">X</button>' : "") + "</div>" +
			(w ? (w.atis ? '<div class="vf-sub">ATIS</div><div class="vf-wxtext">' + esc(w.atis) + "</div>" : "") +
				(w.metar ? '<div class="vf-sub">METAR</div><div class="vf-wxtext mono">' + esc(w.metar) + "</div>" : "") +
				(w.taf ? '<div class="vf-sub">TAF</div><div class="vf-wxtext mono">' + esc(w.taf) + "</div>" : "")
				: '<div class="vf-hint first">No weather yet' + (src.sapiReady() ? " - press REFRESH." : " - other airports need the SayIntentions API (SETTINGS).") + "</div>") + "</div>";
	}).join("");
	var tools = '<div class="vf-frow"><div class="vf-field"><div class="vf-fieldlabel">Other airport (ICAO)</div><input data-in="wxIcao" type="text" maxlength="4" value="' + esc(this.wxIcao) + '"/></div>' +
		'<button type="button" class="vf-btn blue" data-a="wx-load">LOAD</button>' +
		'<button type="button" class="vf-btn' + (this.refreshLeft() ? " wait" : "") + '" data-a="refresh-all" data-refresh="1">' + this.refreshLabel() + "</button></div>";
	return '<div class="vf-wx open">' + head + body + tools + "</div>";
};

// manual refresh of all data - at most every 30 seconds
var REFRESH_LOCK_MS = 30000;

VfraiUi.prototype.refreshLeft = function () {
	return Math.max(0, Math.ceil((this.refreshAt + REFRESH_LOCK_MS - Date.now()) / 1000));
};

VfraiUi.prototype.refreshLabel = function () {
	if (this.wxBusy) return "LOADING...";
	var left = this.refreshLeft();
	return left ? "REFRESH " + left + "s" : "REFRESH";
};

VfraiUi.prototype.refreshAll = function () {
	var self = this;
	if (this.wxBusy) return;
	var left = this.refreshLeft();
	if (left) { this.flash("Just refreshed - again in " + left + " s."); return; }
	var src = this.sources;
	var ap = src.airports();
	var list = [src.si.fd && src.si.fd.current_airport, ap.orig && ap.orig.icao, ap.dest && ap.dest.icao].concat(this.wxExtra)
		.map(function (x) { return String(x || "").toUpperCase(); }).filter(function (x, i, arr) { return /^[A-Z0-9]{4}$/.test(x) && arr.indexOf(x) === i; });
	this.refreshAt = Date.now();
	this.wxBusy = true;
	this.flash("Refreshing...");
	// count the lock down on the buttons without rebuilding the page
	clearInterval(this.refreshTimer);
	this.refreshTimer = setInterval(function () {
		var label = self.refreshLabel();
		Array.prototype.forEach.call(self.root.querySelectorAll("[data-refresh]"), function (b) {
			if (b.textContent !== label) b.textContent = label;
			b.className = b.className.replace(/ wait/g, "") + (self.refreshLeft() ? " wait" : "");
		});
		if (!self.refreshLeft() && !self.wxBusy) clearInterval(self.refreshTimer);
	}, 1000);
	src.refreshAll(list, function (err) {
		self.wxBusy = false;
		self.flash(err ? err : "Refreshed", !!err);
		self.render();
	});
};

VfraiUi.prototype.refreshWeather = function (more) {
	var self = this;
	if (this.wxBusy) return;
	var src = this.sources;
	var ap = src.airports();
	var list = [src.si.fd && src.si.fd.current_airport, ap.orig && ap.orig.icao, ap.dest && ap.dest.icao].concat(this.wxExtra).concat(more ? [more] : []);
	list = list.map(function (x) { return String(x || "").toUpperCase(); }).filter(function (x, i, arr) { return /^[A-Z0-9]{4}$/.test(x) && arr.indexOf(x) === i; });
	this.wxBusy = true;
	src.refreshWeather(list, function (err) {
		self.wxBusy = false;
		if (err) self.flash(err, true);
		self.render();
	});
};

// ---- Cheat sheet ----

VfraiUi.prototype.sheetHtml = function () {
	var self = this;
	var s = this.settings;
	var hint = this.sources.phaseHint();
	this.phase = this.visiblePhase(this.phase);
	var ph = PHASES.filter(function (p) { return p.id === self.phase; })[0] || PHASES[0];
	var list = this.procs().filter(function (p) { return p.phase === ph.id && self.procVisible(p); });
	var ticked = list.filter(function (p) { return self.done[p.id]; }).length;
	var anyTicked = Object.keys(this.done).length;
	var cnow = this.countryNow(), ap = this.airportNow();
	var info = [PROFILES[cnow].name + (s.country === "auto" ? "" : " (fixed)"), ap ? ap.icao + (ap.towered ? " tower" : " no tower") : "", ticked + " / " + list.length + " done"]
		.filter(function (x) { return x; }).join("  -  ");
	// phases as pills, the country / tower / ticks small on the right, tools behind small buttons
	var h = '<div class="vf-phbar"><div class="vf-pills">' + this.visiblePhases().map(function (p) {
		return '<button type="button" class="' + (self.phase === p.id ? "on" : "") + (p.id === "EMERGENCY" ? " em" : "") + '" data-a="phase" data-x="' + p.id + '">' +
			esc(p.tab) + (p.id === hint && self.phase !== p.id ? '<i class="vf-hdot"></i>' : "") + "</button>";
	}).join("") + "</div>" +
		'<span class="vf-phinfo" data-a="page" data-x="country">' + esc(info) + "</span>" +
		'<button type="button" class="vf-tool' + (this.wxOpen ? " on" : "") + '" data-a="wx-toggle">WX</button>' +
		'<button type="button" class="vf-tool' + (this.quickOpen ? " on" : "") + '" data-a="quick-toggle">ABC</button>' +
		(anyTicked ? '<button type="button" class="vf-tool" data-a="check-reset">CLEAR</button>' : "") + "</div>";
	var note = phaseNote(cnow, ph);
	if (note) h += '<div class="vf-phnote">' + esc(note) + "</div>";
	if (this.wxOpen) h += this.weatherHtml();
	if (this.quickOpen) {
		h += '<div class="vf-qrow">' + seg(this.quickWords().map(function (q) { return { a: "quick", x: q.id, html: esc(q.label), on: self.quick === q.id }; }), "vf-quick") + "</div>";
		var q = this.quick && this.quickWords().filter(function (w) { return w.id === self.quick; })[0];
		if (q) h += '<div class="vf-quickbox"><div class="vf-phrase big">' + this.phraseHtml(q.phrase, s.spoken) + '</div><div class="vf-means">' + esc(q.label.toUpperCase()) + " = " + esc(q.means) + "</div></div>";
	}
	h += list.map(function (p) { return self.cardHtml(p); }).join("");
	if (ph.id === "EMERGENCY") h += '<div class="vf-reflink" data-a="page" data-x="reference">Squawk codes, light signals, radio failure, interception: <span>REFERENCE</span></div>';
	return h;
};

VfraiUi.prototype.cardHtml = function (p) {
	var self = this;
	var s = this.settings;
	var open = !!this.open[p.id];
	var vi = this.variantOf(p);
	var done = !!this.done[p.id];
	var whyText = WHY[p.id] || p.why || "";
	var whyOpen = !!this.why[p.id];
	var h = '<div class="vf-card' + (open ? " open" : " closed") + (done ? " done" : "") + (p.first ? " first" : "") + (p.phase === "EMERGENCY" ? " emerg" : "") + '">' +
		'<div class="vf-cardhead" data-a="card" data-x="' + p.id + '">' +
		'<span class="vf-check' + (done ? " on" : "") + '" data-a="check" data-x="' + p.id + '">' + (done ? CHECK_SVG : "") + "</span>" +
		'<span class="vf-num">' + pad2(p.n) + '</span><span class="vf-ctitle">' + esc(p.title) + "</span>" +
		(p.prof ? '<span class="vf-tag prof">' + p.prof + "</span>" : "") + (p.first ? '<span class="vf-tag first">FIRST CALL</span>' : "") +
		(whyText ? '<span class="vf-info' + (whyOpen ? " on" : "") + '" data-a="why" data-x="' + p.id + '">i</span>' : "") +
		'<span class="vf-caret">' + (open ? "-" : "+") + "</span></div>";
	if (whyOpen && whyText) h += '<div class="vf-why" data-a="why" data-x="' + p.id + '"><div class="vf-whyk">WHAT IS IT FOR?</div><div class="vf-whyv">' + esc(whyText) + "</div></div>";
	// first call in two steps (DFS): 1 station + callsign, ATC answers, 2 the message
	var step1 = p.call ? '<div class="vf-step"><span class="vf-stepn">1</span><span class="vf-steplabel">INITIAL CALL</span>' + this.actButtons(p.id + "|call") + "</div>" +
		'<div class="vf-phrase" data-a="card" data-x="' + p.id + '">' + this.phraseHtml(p.call, s.spoken) + "</div>" +
		'<div class="vf-reply">ATC: ' + this.phraseHtml(p.reply, s.spoken) + "</div>" +
		'<div class="vf-step"><span class="vf-stepn">2</span><span class="vf-steplabel">THEN YOUR MESSAGE</span></div>' : "";
	if (!open) return h + "</div>";
	h += this.copyBoxFor(p.id) + step1;

	// all variants below each other; tap one to make it the one shown when closed
	h += p.v.map(function (tpl, i) {
		return '<div class="vf-var' + (i === vi ? " on" : "") + '" data-a="variant" data-x="' + p.id + ":" + i + '">' +
			'<div class="vf-varhead"><span class="vf-varlabel">' + (i === 0 ? "STANDARD" : "VARIANT " + (i + 1)) + "</span>" + self.actButtons(p.id + "|" + i) + "</div>" +
			'<div class="vf-phrase">' + self.phraseHtml(tpl, s.spoken) + "</div>" +
			(i === vi ? '<div class="vf-other">' + (s.spoken ? "WRITTEN: " : "SPOKEN: ") + self.phraseHtml(tpl, !s.spoken) + "</div>" : "") + "</div>";
	}).join("");
	if (p.atc) h += '<div class="vf-sub">EXPECTED ATC RESPONSE - EXAMPLE</div><div class="vf-atc">' + this.phraseHtml(p.atc, s.spoken) + "</div>";
	if (p.note) h += '<div class="vf-cnote">' + esc(p.note) + "</div>";
	return h + "</div>";
};

// ---- Reference page ----

VfraiUi.prototype.referenceHtml = function () {
	var self = this;
	var group = "";
	return '<div class="vf-hint first">Quick reference for the cockpit - tap a card to open it.</div>' + REFERENCE.map(function (r) {
		var head = r.kind !== group ? '<div class="vf-reflabel">' + (r.kind === "emerg" ? "EMERGENCY" : "GENERAL") + "</div>" : "";
		group = r.kind;
		return head + self.refCard(r);
	}).join("");
};

VfraiUi.prototype.refCard = function (r) {
	var self = this;
	return [r].map(function (r) {
		var open = !!self.open[r.id];
		return '<div class="vf-card ref' + (open ? " open" : " closed") + '"><div class="vf-cardhead" data-a="card" data-x="' + r.id + '">' +
			'<span class="vf-tag ref ' + (r.kind || "") + '">' + (r.tag || "REF") + '</span><span class="vf-ctitle">' + esc(r.title) + '</span><span class="vf-caret">' + (open ? "-" : "+") + "</span></div>" +
			(open ? '<div class="vf-refbody">' + r.body() + "</div>" : "") + "</div>";
	}).join("");
};

// ---- Country page ----

VfraiUi.prototype.countryHtml = function () {
	var self = this;
	var s = this.settings;
	var cn = this.countryNow();
	var icao = this.sources.countryIcao();
	var detected = icao ? profileForIcao(icao) : DEFAULT_PROFILE;

	// choice: AUTO + every profile
	var pick = '<div class="vf-card"><div class="vf-label">Country profile</div>' +
		'<button type="button" class="vf-popt' + (s.country === "auto" ? " on" : "") + '" data-a="set" data-x="country:auto">AUTO - from the airport' +
		'<span class="vf-poptsub">' + (icao ? "now " + esc(icao) + " = " + esc(PROFILES[detected].name) : "no airport known yet - Europe") + "</span></button>" +
		profileIds().map(function (id) {
			var P = PROFILES[id];
			return '<button type="button" class="vf-popt' + (s.country === id ? " on" : "") + '" data-a="set" data-x="country:' + id + '">' + esc(id + " - " + P.name) +
				'<span class="vf-poptsub">' + (P.icao && P.icao.length ? "ICAO " + esc(P.icao.join(", ")) : "all other countries") + "</span></button>";
		}).join("") +
		'<div class="vf-hint">AUTO takes the ICAO code of the airport you are at (in the air: the nearer airport of your flight).</div></div>';

	// what is different in the active country
	var P = PROFILES[cn] || {};
	var info = '<div class="vf-card"><div class="vf-label">' + esc(cn + " - " + (P.name || "")) + "</div>" +
		'<div class="vf-hint first">Source: ' + esc(P.source || "-") + "</div>";
	var notes = PHASES.map(function (ph) { return { ph: ph, note: P.phaseNotes && P.phaseNotes[ph.id] }; }).filter(function (x) { return x.note; });
	if (notes.length) {
		info += '<div class="vf-sub">RULES</div>' + notes.map(function (x) {
			return '<div class="vf-crule"><span class="vf-cphase">' + esc(x.ph.tab.toUpperCase()) + '</span><span class="vf-ctext">' + esc(x.note) + "</span></div>";
		}).join("");
	}
	var cards = this.procs().filter(function (p) { return p.prof === cn; });
	if (cards.length) {
		info += '<div class="vf-sub">COUNTRY CARDS - TAP TO OPEN</div>' + cards.map(function (p) {
			var ph = PHASES.filter(function (x) { return x.id === p.phase; })[0];
			return '<div class="vf-vrow" data-a="goto" data-x="' + p.id + '"><span class="vf-vk">' + esc(p.title) + '</span><span class="vf-vtag auto">' + esc(ph ? ph.tab.toUpperCase() : p.phase) + "</span></div>";
		}).join("");
	}
	if (!notes.length && !cards.length) info += '<div class="vf-hint">Europe base: ICAO / EASA SERA phrases, first call in two steps (station + callsign, then the message).</div>';
	info += '<div class="vf-hint">VFRaTc covers Europe and the UK only. Outside Europe (USA / FAA, Canada, Australia ...) radio procedures differ.</div>';
	info += "</div>";

	var pats = this.patternsHtml(cn);
	if (this.cols() === 1) return pick + info + pats;
	return '<div class="vf-cols"><div class="vf-col first" style="width:36%">' + pick + '</div><div class="vf-col last" style="width:64%">' + info + "</div></div>" + pats;
};

// usual VFR patterns of the country as a guide: diagram + steps with the calls
VfraiUi.prototype.patternsHtml = function (cn) {
	var self = this;
	var s = this.settings;
	var all = PATTERNS.patterns || {};
	var list = all[cn] && all[cn].length ? all[cn] : (all.EU || []);
	if (!list.length) return "";
	var sideNow = this.val("side");
	return '<div class="vf-phasehead"><div class="vf-phasetitle">VFR PATTERNS - GUIDE (' + esc(all[cn] && all[cn].length ? cn : "EU") + ")</div>" +
		'<div class="vf-phasenote">Typical procedures - the aerodrome chart / AIP and ATC always win.</div></div>' +
		list.map(function (p) {
			var d = Object.assign({}, p.diagram || {});
			if (sideNow === "left" || sideNow === "right") d.side = sideNow;    // follow the circuit side of your flight
			var steps = (p.steps || []).map(function (st, i) {
				return '<div class="vf-pstep"><span class="vf-stepn">' + (i + 1) + '</span><div class="vf-pstepbody"><div class="vf-ptext">' + esc(st.t) + "</div>" +
					(st.call ? '<div class="vf-phrase small">' + self.phraseHtml(st.call, s.spoken) + "</div>" : "") + "</div></div>";
			}).join("");
			return '<div class="vf-card"><div class="vf-label">' + esc(p.title) + '</div><div class="vf-prow"><div class="vf-pdiag">' +
				renderDiagram(d, self.val("runway")) + '</div><div class="vf-psteps">' + steps +
				(p.source ? '<div class="vf-hint">Source: ' + esc(p.source) + "</div>" : "") + "</div></div></div>";
		}).join("");
};

// ---- Setup page ----

var SOURCE_NAMES = { SIM: "SIM", SIMBRIEF: "SIMBRIEF", SAYINT: "SAYINT", ATC: "ATC SAID" };

// ---- VFRaTc Link (phone / tablet) ----

VfraiUi.prototype.loadQr = function () {
	var self = this;
	if (!this.link) return;
	this.link.qr(function (err, d) {
		if (err || !d || !d.rows) return;
		self.qrRows = d.rows;
		self.qrUrl = d.url;
		if (self.page === "setup") self.render();
	});
};

// device page (tablet / phone / browser): the QR code of the Link, to open VFRaTc on one more device
VfraiUi.prototype.deviceQrHtml = function () {
	var self = this;
	if (!this.devQr && !this.devQrBusy) {
		this.devQrBusy = true;
		var x = new XMLHttpRequest();
		x.open("GET", "/api/qr", true);
		x.onreadystatechange = function () {
			if (x.readyState !== 4) return;
			self.devQrBusy = false;
			try { var d = JSON.parse(x.responseText); if (d && d.rows) { self.devQr = d; if (self.page === "setup") self.render(); } } catch (e) { /* no QR */ }
		};
		try { x.send(); } catch (e) { this.devQrBusy = false; }
	}
	var q = this.devQr;
	return '<div class="vf-card"><div class="vf-label">Another device - VFRaTc Link</div>' +
		'<div class="vf-linkrow">' + (q ? '<div class="vf-qrbox">' + qrSvg(q.rows) + "</div>" : "") +
		'<div class="vf-linkinfo"><div class="vf-hint first">Scan with another phone or tablet (same Wi-Fi as the sim PC), or open:</div>' +
		'<div class="vf-linkurl">' + esc(q ? q.url : "...") + "</div>" +
		(q && /^https/.test(q.url) ? '<div class="vf-hint">The browser warns about the certificate once: Advanced - Proceed.</div>' : "") +
		'<div class="vf-hint">Your values, ticks, country and language are shared between all devices and the EFB.</div></div></div></div>';
};

// the QR code as filled rectangles (one per run of dark cells), with the quiet zone
function qrSvg(rows) {
	var n = rows.length, q = 4, size = n + q * 2, out = [];
	for (var y = 0; y < n; y++) {
		var r = rows[y], x = 0;
		while (x < n) {
			if (r.charAt(x) !== "1") { x++; continue; }
			var x0 = x;
			while (x < n && r.charAt(x) === "1") x++;
			out.push('<rect x="' + (x0 + q) + '" y="' + (y + q) + '" width="' + (x - x0) + '" height="1"/>');
		}
	}
	return '<svg class="vf-qr" viewBox="0 0 ' + size + " " + size + '" shape-rendering="crispEdges"><rect width="' + size + '" height="' + size + '" fill="#ffffff"/><g fill="#000000">' + out.join("") + "</g></svg>";
}

VfraiUi.prototype.linkCardHtml = function () {
	var info = this.linkInfo;
	var h = '<div class="vf-card"><div class="vf-label">Phone / tablet - VFRaTc Link</div>';
	if (!info) {
		return h + '<div class="vf-hint first">VFRaTc on your phone, tablet or a browser - with the same values and ticks as here, and with the MAP. ' +
			"Start VFRaTc Link on this PC: Community folder > kobiwaldi-vfratc > Link > VFRaTc-Link.exe (or once Install-Autostart.cmd there - then it starts with the sim). " +
			"This card then shows the QR code to scan.</div></div>";
	}
	var net = info.network === "blocked" ? "Phones and tablets cannot connect: click ALLOW DEVICES in the VFRaTc Link window on this PC."
		: info.network === "public" ? "Phones and tablets cannot connect: the Wi-Fi is set to Public in Windows - set it to Private."
		: info.network === "none" ? "This PC has no network." : "";
	h += '<div class="vf-linkrow">' + (this.qrRows ? '<div class="vf-qrbox">' + qrSvg(this.qrRows) + "</div>" : "") +
		'<div class="vf-linkinfo"><div class="vf-hint first">Scan with the phone or tablet (same Wi-Fi as this PC), or open:</div>' +
		'<div class="vf-linkurl">' + esc(info.url || "") + "</div>" +
		(info.https ? '<div class="vf-hint">The browser warns about the certificate once: Advanced - Proceed. Without https: ' + esc(info.plain || "") + "</div>" : "") +
		'<div class="vf-opt"><span class="vf-optname">Devices connected</span><span class="vf-stat' + (info.devices > 0 ? " ok" : "") + '">' + (info.devices || 0) + "</span></div>" +
		(net ? '<div class="vf-warn"><span class="vf-warnmark">!</span>' + esc(net) + "</div>" : "") +
		// update check of the Link (GitHub): it installs the whole package - with the sim closed
		(info.update ? '<div class="vf-sinote"><b>UPDATE</b>VFRaTc ' + esc(info.update) + " is available. Close the sim, then click INSTALL UPDATE in the VFRaTc Link window on this PC.</div>" : "") +
		'<div class="vf-hint">Your values, ticks, country and language are shared: change them here or on the device.</div>' +
		(info.devices > 0 ? '<div class="vf-actions"><button type="button" class="vf-btn" data-a="link-kick">DISCONNECT ALL</button></div>' : "") +
		"</div></div></div>";
	return h;
};

VfraiUi.prototype.setupHtml = function () {
	var self = this;
	var s = this.settings;
	var src = this.sources;
	var st = src.statusLine();
	var cards = [];

	var rows = Object.keys(VARS).map(function (k) {
		var stt = self.state(k);
		var tag = stt === "man" ? "MANUAL" : stt === "auto" ? (SOURCE_NAMES[src.from[k]] || (src.auto[k] ? "AUTO" : "COUNTRY")) : "OPEN";
		return '<div class="vf-vrow" data-a="var" data-x="' + k + '"><span class="vf-vk">' + esc(VARS[k].label) + "</span>" +
			self.valSpan(k, "e", "vf-vv") + '<span class="vf-vtag ' + stt + '">' + tag + "</span></div>";
	}).join("");
	cards.push('<div class="vf-card"><div class="vf-label">Flight values - tap to change</div>' + rows +
		'<div class="vf-actions"><button type="button" class="vf-btn" data-a="clear-manual">CLEAR MY VALUES</button></div>' +
		'<div class="vf-hint">Green = automatic (SayIntentions, what ATC said, sim, SimBrief), blue = set by you, orange = open. A value set by you wins until you press AUTO in its picker.</div></div>');

	if (this.link && !this.options.link) cards.push(this.linkCardHtml());
	if (this.options.link) cards.push(this.deviceQrHtml());

	// RESQ: its settings live here (device page only - RESQ runs on the tablet / phone / browser)
	if (this.options.link) cards.push('<div class="vf-card"><div class="vf-label">RESQ - SkyOps rescue missions</div>' +
		'<div class="vf-opt"><span class="vf-optname">SEND in RESQ transmits through SayIntentions</span>' +
		'<button type="button" class="vf-toggle' + (s.resqSend ? " on" : "") + '" data-a="tog" data-x="resqSend">' + (s.resqSend ? "ON" : "OFF") + "</button></div>" +
		'<div class="vf-hint">Off: RESQ only copies the calls. SkyOps calls go out on the radio with 122.11 tuned, ATC calls on COM1 - one tap on SEND.</div>' +
		'<div class="vf-field spaced"><div class="vf-fieldlabel">RESQ callsign (empty: the one of SayIntentions, e.g. Rescue D4411)</div><span class="vf-saved vf-hidden" data-saved="resqCs">SAVED</span><input data-in="resqCs" type="text" maxlength="40" value="' + esc(s.resqCs) + '"/></div>' +
		'<div class="vf-actions"><button type="button" class="vf-btn blue" data-a="page" data-x="resq">OPEN RESQ</button></div></div>');

	cards.push('<div class="vf-card"><div class="vf-label">SimBrief</div>' +
		'<div class="vf-frow"><div class="vf-field"><div class="vf-fieldlabel">Pilot ID or username</div><span class="vf-saved vf-hidden" data-saved="simbriefId">SAVED</span><input data-in="simbriefId" type="text" maxlength="32" value="' + esc(s.simbriefId) + '"/></div>' +
		'<button type="button" class="vf-btn blue" data-a="sb-load">LOAD</button></div>' +
		'<div class="vf-hint">' + esc(this.sbInfo || (src.sb ? "Plan loaded" : "Departure and destination names come from your latest SimBrief OFP.")) + "</div>" +
		(src.sb ? '<div class="vf-actions"><button type="button" class="vf-btn" data-a="sb-unload">UNLOAD</button></div>' : "") + "</div>");

	cards.push('<div class="vf-card"><div class="vf-label">SayIntentions.AI</div>' +
		'<div class="vf-opt"><span class="vf-optname">Local connection (no key)</span><span class="vf-stat ' + (src.si.ok ? "ok" : "") + '">' + esc(st.si) + "</span></div>" +
		'<div class="vf-opt"><span class="vf-optname">Use SayIntentions API (last ATC message, ATIS / QNH)</span>' +
		'<button type="button" class="vf-toggle' + (s.useSapi ? " on" : "") + '" data-a="tog" data-x="useSapi">' + (s.useSapi ? "ON" : "OFF") + "</button></div>" +
		'<div class="vf-opt"><span class="vf-optname">API status</span><span class="vf-stat ' + (st.sapi === "ok" ? "ok" : "") + '">' + esc(st.sapi) + "</span></div>" +
		'<div class="vf-hint">The API uses your personal SayIntentions api_key, read automatically from the SayIntentions app - no extra key needed.</div>' +
		'<div class="vf-field spaced"><div class="vf-fieldlabel">api_key (optional - normally read from SayIntentions)</div><span class="vf-saved vf-hidden" data-saved="apiKey">SAVED</span><input data-in="apiKey" type="text" maxlength="128" value="' + esc(s.apiKey) + '"/></div>' +
		'<div class="vf-hint">VFRaTc only transmits when you press SEND on a phrase (one tap). Start a SayIntentions flight first.</div></div>');

	var opt = function (name, key, a, b, va, vb) {
		return '<div class="vf-opt"><span class="vf-optname">' + name + "</span>" + seg([
			{ a: "set", x: key + ":" + va, html: a, on: String(s[key]) === String(va) },
			{ a: "set", x: key + ":" + vb, html: b, on: String(s[key]) === String(vb) },
		], "vf-optseg") + "</div>";
	};
	cards.push('<div class="vf-card"><div class="vf-label">Display</div>' +
		'<div class="vf-opt"><span class="vf-optname">Text size</span>' + seg(["S", "M", "L", "XL"].map(function (f) {
			return { a: "set", x: "font:" + f, html: f, on: s.font === f };
		}), "vf-optseg") + "</div>" +
		opt("Number 9 spoken as", "niner", "Niner", "Nine", true, false) +
		opt("Callsign", "shortCs", "Full", "Short (D-BC)", false, true) +
		'<div class="vf-opt"><span class="vf-optname">Random variants (not for emergencies)</span><button type="button" class="vf-toggle' + (s.rnd ? " on" : "") + '" data-a="rnd">' + (s.rnd ? "ON" : "OFF") + "</button></div>" +
		'<div class="vf-opt"><span class="vf-optname">Follow the flight phase automatically</span><button type="button" class="vf-toggle' + (s.follow ? " on" : "") + '" data-a="tog" data-x="follow">' + (s.follow ? "ON" : "OFF") + "</button></div>" +
		'<div class="vf-hint">Use the short callsign only after ATC has used it first.</div></div>');

	cards.push('<div class="vf-card"><div class="vf-label">About</div><div class="vf-hint first">VFRaTc ' + esc(VERSION) + " by kobiwaldi. " +
		this.procs().length + " procedures, " + (this.procs().length * 3) + " phrases. Country profile: " + esc(PROFILES[this.countryNow()].name) + " (" + esc(PROFILES[this.countryNow()].source || "") + ").</div>" +
		'<div class="vf-hint">Only for VFR flights in Europe and the UK. For flight simulation only. The phrases follow EASA SERA / ICAO style but are not official phraseology. ' +
		"Clearances, altitudes, taxiways and reporting points must always match what ATC actually said.</div>" +
		'<div class="vf-hint">Sources: sim ' + esc(st.sim) + " | SayIntentions " + esc(st.si) + " | API " + esc(st.sapi) + "</div>" +
		(this.options.fake ? '<div class="vf-actions"><button type="button" class="vf-btn" data-a="fake" data-x="_fakeSi">PREVIEW: SAYINT ' + (s._fakeSi ? "ON" : "OFF") +
			'</button><button type="button" class="vf-btn" data-a="fake" data-x="_fakeAir">PREVIEW: ' + (s._fakeAir ? "AIRBORNE" : "ON GROUND") + "</button></div>" : "") + "</div>");

	// fixed places: the long value list alone in the first column
	var n = this.cols();
	if (n === 1) return cards.join("");
	var col = function (list, w, cls) { return '<div class="vf-col ' + cls + '" style="width:' + w + '">' + list.join("") + "</div>"; };
	if (n === 2) return '<div class="vf-cols">' + col([cards[0]], "50%", "first") + col(cards.slice(1), "50%", "last") + "</div>";
	return '<div class="vf-cols">' + col([cards[0]], "36%", "first") + col([cards[1], cards[2]], "32%", "") + col([cards[3], cards[4]], "32%", "last") + "</div>";
};

VfraiUi.prototype.hookPageInputs = function () {
	var self = this;
	Array.prototype.forEach.call(this.scroll.querySelectorAll("input[data-in]"), function (input) {
		var key = input.getAttribute("data-in");
		self.hookInput(input, function (v) {
			if (key === "wxIcao") {
				var ic = v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4);
				if (ic !== v) input.value = ic;
				self.wxIcao = ic;
				return;
			}
			var clean = key === "simbriefId" ? v.replace(/[^A-Za-z0-9_.\-]/g, "").slice(0, 32)
				: key === "resqCs" ? v.replace(/[^\x20-\x7e]/g, "").slice(0, 40)          // a callsign may have a space: "Rescue D4411"
				: v.replace(/[^\x21-\x7e]/g, "").slice(0, 128);
			if (clean !== v) input.value = clean;
			self.settings[key] = clean;
			self.save();
			clearTimeout(self.saveTimer);
			self.saveTimer = setTimeout(function () { self.savedMark(key); self.flash("Saved"); }, 700);
		});
	});
};

// ---- Picker ---------------------------------------------------------------------------

var LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

VfraiUi.prototype.openPicker = function (key) {
	var def = VARS[key];
	if (!def) return;
	var cur = this.val(key);
	var mode = def.type;
	// a named reporting point / own choice text opens with the text field
	if (def.type === "alnum" && cur && !/^[A-Z]{0,2}\d{0,2}$/.test(cur)) mode = "text";
	if (def.type === "choice" && def.own && cur && (def.opts || []).indexOf(cur) < 0) mode = "text";
	this.picker = { key: key, def: def, draft: cur, mode: mode };
	this.renderPicker();
};

VfraiUi.prototype.closePicker = function () {
	this.releaseFocus();
	this.picker = null;
	this.ovl.className = "vf-ovl vf-hidden";
	this.ovl.innerHTML = "";
	this.render();
};

function keyRow(keys, extraCls) {
	return '<div class="vf-krow">' + keys.map(function (k) {
		if (!k) return '<span class="vf-k blank"></span>';
		return '<button type="button" class="vf-k' + (k.cls ? " " + k.cls : "") + (extraCls ? " " + extraCls : "") + '" data-a="' + k.a + '" data-x="' + esc(k.x) + '">' + k.html + "</button>";
	}).join("") + "</div>";
}

function digitKeys(octal) {
	var k = function (d) { return { a: "pk-key", x: d, html: d, cls: octal && (d === "8" || d === "9") ? "off" : "" }; };
	return keyRow([k("1"), k("2"), k("3")]) + keyRow([k("4"), k("5"), k("6")]) + keyRow([k("7"), k("8"), k("9")]) +
		keyRow([{ a: "pk-clr", x: "", html: "CLR", cls: "dim" }, k("0"), { a: "pk-del", x: "", html: "DEL", cls: "dim" }]);
}

VfraiUi.prototype.pickerBody = function () {
	var pk = this.picker;
	var def = pk.def;
	var h = "";
	var i;
	switch (pk.mode) {
		case "runway":
			h += digitKeys(false) + keyRow(["L", "C", "R"].map(function (c) { return { a: "pk-suffix", x: c, html: c }; }));
			break;
		case "digits":
			h += digitKeys(!!def.octal);
			if (pk.key === "squawk") h += keyRow([{ a: "pk-set", x: "7000", html: "7000 VFR" }, { a: "pk-set", x: "2000", html: "2000" }, { a: "pk-set", x: "7700", html: "7700", cls: "red" }, { a: "pk-set", x: "7600", html: "7600", cls: "red" }]);
			break;
		case "alt":
			var q1 = [1000, 1500, 2000, 2500, 3000, 3500], q2 = [4000, 4500, 5000, 5500, 6500, 7500];
			var qk = function (n) { return { a: "pk-set", x: String(n), html: String(n) }; };
			h += keyRow(q1.map(qk), "small") + keyRow(q2.map(qk), "small") +
				keyRow([{ a: "pk-step", x: "-500", html: "-500" }, { a: "pk-step", x: "-100", html: "-100" }, { a: "pk-step", x: "100", html: "+100" }, { a: "pk-step", x: "500", html: "+500" }], "small") +
				digitKeys(false);
			break;
		case "freq":
			h += digitKeys(false) + keyRow([{ a: "pk-key", x: ".", html: "." }]);
			break;
		case "letter":
		case "alnum":
			for (i = 0; i < 26; i += 7) {
				h += keyRow(LETTERS.slice(i, i + 7).map(function (c) {
					return { a: "pk-key", x: c, html: c + '<span class="vf-ksub">' + PHONETIC[c] + "</span>" };
				}).concat(i + 7 > 26 ? [null, null] : []), "letter");
			}
			if (pk.mode === "alnum") {
				h += keyRow("1234567890".split("").map(function (d) { return { a: "pk-key", x: d, html: d }; }), "small") +
					keyRow([{ a: "pk-clr", x: "", html: "CLR", cls: "dim" }, { a: "pk-del", x: "", html: "DEL", cls: "dim" }, { a: "pk-mode", x: "text", html: "TYPE A NAME", cls: "dim" }]);
			}
			break;
		case "compass":
			var dk = function (d, label) { return { a: "pk-set", x: d, html: label, cls: pk.draft === d ? "on" : "" }; };
			h += keyRow([dk("northwest", "NW"), dk("north", "N"), dk("northeast", "NE")]) +
				keyRow([dk("west", "W"), null, dk("east", "E")]) +
				keyRow([dk("southwest", "SW"), dk("south", "S"), dk("southeast", "SE")]);
			break;
		case "clock":
			var ck = function (n) { return { a: "pk-set", x: String(n), html: String(n), cls: pk.draft === String(n) ? "on" : "" }; };
			h += keyRow([11, 12, 1, 2, 3, 4].map(ck)) + keyRow([10, 9, 8, 7, 6, 5].map(ck));
			break;
		case "choice":
			h += '<div class="vf-plist">' + (def.opts || []).map(function (o) {
				return '<button type="button" class="vf-popt' + (pk.draft === o ? " on" : "") + '" data-a="pk-set" data-x="' + esc(o) + '">' + esc(o) + "</button>";
			}).join("") + "</div>";
			if (def.own) h += keyRow([{ a: "pk-mode", x: "text", html: "TYPE OWN TEXT", cls: "dim" }]);
			break;
		default: // text
			h += '<div class="vf-field spaced"><div class="vf-fieldlabel">' + esc(def.label) + '</div><input data-in="pk" type="text" maxlength="60" value="' + esc(pk.draft) + '"/></div>';
			var sug = this.suggestions(pk.key);
			if (sug.length) {
				h += '<div class="vf-plist">' + sug.map(function (o) {
					return '<button type="button" class="vf-popt' + (pk.draft === o ? " on" : "") + '" data-a="pk-set" data-x="' + esc(o) + '">' + esc(o) + "</button>";
				}).join("") + "</div>";
			}
			if (VARS[pk.key] && VARS[pk.key].type !== "text") h += keyRow([{ a: "pk-mode", x: VARS[pk.key].type, html: "BACK TO BUTTONS", cls: "dim" }]);
	}
	return h;
};

VfraiUi.prototype.suggestions = function (key) {
	var out = [];
	var add = function (v) { if (v && out.indexOf(v) < 0) out.push(v); };
	var dep = this.val("depName"), dest = this.val("destName");
	if (key === "station" || key === "newStation") {
		this.sources.sapi.comms.slice().reverse().forEach(function (c) { add(c.station_name); });
		if (dep) { add(dep + " Ground"); add(dep + " Tower"); add(dep + " Information"); }
		if (dest) { add(dest + " Tower"); add(dest + " Information"); }
		add(this.val("fis") || "Langen Information");
	} else if (key === "place" || key === "position" || key === "waypoint") {
		add(dep); add(dest); add(this.sources.auto.place);
	} else if (key === "callsign" || key === "type") {
		add(this.sources.auto[key]);
	} else if (key === "depName" && this.sources.sb && this.sources.sb.orig) {
		add(this.sources.sb.orig.name);
	} else if (key === "destName" && this.sources.sb && this.sources.sb.dest) {
		add(this.sources.sb.dest.name);
	}
	(VARS[key] && VARS[key].opts || []).forEach(add);
	return out.slice(0, 12);
};

VfraiUi.prototype.renderPicker = function () {
	var pk = this.picker;
	if (!pk) return;
	if (this.focused && this.ovl.contains(this.focused)) return;   // do not disturb typing
	var def = pk.def;
	var o = this.sayOpts(true);
	var draftShown = pk.draft ? (pk.mode === "compass" ? pk.draft.toUpperCase() : written(pk.key, pk.draft, this.sayOpts(false))) : "--";
	var say = pk.draft ? spoken(pk.key, pk.draft, o) : "";
	var auto = this.sources.auto[pk.key];
	var h = '<div class="vf-pk"><div class="vf-pkhead"><span class="vf-label">' + esc(def.label) + "</span>" +
		(auto ? '<span class="vf-pkauto">AUTO: ' + esc(written(pk.key, auto, this.sayOpts(false))) + "</span>" : "") + "</div>" +
		'<div class="vf-pkval">' + esc(draftShown) + (def.unit && pk.draft ? ' <span class="vf-pkunit">' + def.unit + "</span>" : "") + "</div>" +
		'<div class="vf-pksay">' + esc(say || " ") + "</div>" +
		(HELP[pk.key] ? '<div class="vf-help"><div class="vf-helprow"><span class="vf-helpk">WHAT</span><span class="vf-helpv">' + esc(HELP[pk.key].what) + "</span></div>" +
			'<div class="vf-helprow"><span class="vf-helpk">WHERE</span><span class="vf-helpv">' + esc(HELP[pk.key].where) + "</span></div>" +
			(this.manual[pk.key] && KEEP_KEYS.indexOf(pk.key) < 0 ? '<div class="vf-helprow"><span class="vf-helpk">NOTE</span><span class="vf-helpv">Your value stays until SayIntentions / ATC reports a new one.</span></div>' : "") + "</div>"
			: (def.hint ? '<div class="vf-hint first">' + esc(def.hint) + "</div>" : "")) +
		'<div class="vf-pkbody">' + this.pickerBody() + "</div>" +
		'<div class="vf-pkfoot">' +
		'<button type="button" class="vf-btn" data-a="pk-auto">' + (auto ? "AUTO" : "CLEAR") + "</button>" +
		'<button type="button" class="vf-btn" data-a="pk-cancel">CANCEL</button>' +
		'<button type="button" class="vf-btn green" data-a="pk-ok">OK</button></div></div>';
	this.ovl.innerHTML = h;
	this.ovl.className = "vf-ovl";
	var self = this;
	var input = this.ovl.querySelector('input[data-in="pk"]');
	if (input) {
		this.hookInput(input, function (v) {
			pk.draft = v.replace(/[{}<>]/g, "").replace(/[^\x20-\x7e]/g, "");
			var sayEl = self.ovl.querySelector(".vf-pksay");
			var valEl = self.ovl.querySelector(".vf-pkval");
			if (valEl) valEl.textContent = pk.draft || "--";
			if (sayEl) sayEl.textContent = pk.draft ? spoken(pk.key, pk.draft, o) : " ";
		});
	}
};

VfraiUi.prototype.pickerAction = function (a, x) {
	var pk = this.picker;
	if (!pk) return;
	var def = pk.def;
	var d = pk.draft || "";
	var maxLen = def.type === "runway" ? 3 : def.type === "freq" ? 7 : def.type === "alt" ? 5 : def.type === "letter" ? 1 : def.type === "alnum" ? 4 : (def.len || 60);
	switch (a) {
		case "pk-key":
			if (def.octal && /[89]/.test(x)) return;
			if (pk.mode === "letter") { d = x; break; }
			if (pk.mode === "runway") d = d.replace(/[LCR]$/, "");
			if (pk.mode === "freq") {
				if (x === "." && d.indexOf(".") >= 0) return;
				if (x !== "." && d.length === 3 && d.indexOf(".") < 0) d += ".";
			}
			if (d.length < maxLen) d += x;
			if (pk.mode === "runway" && d.length > 2) d = d.slice(0, 2);
			break;
		case "pk-del": d = d.slice(0, -1); break;
		case "pk-clr": d = ""; break;
		case "pk-suffix": d = d.replace(/[LCR]$/, "") + x; break;
		case "pk-set": d = x; break;
		case "pk-step": d = String(Math.max(0, Math.min(19500, (Number(d) || 0) + Number(x)))); break;
		case "pk-mode": pk.mode = x; break;
		case "pk-cancel": this.closePicker(); return;
		case "pk-auto": delete this.manual[pk.key]; this.save(); this.closePicker(); this.flash(pk.def.short + ": automatic value"); return;
		case "pk-ok": this.commitPicker(); return;
	}
	pk.draft = d;
	this.renderPicker();
};

VfraiUi.prototype.commitPicker = function () {
	var pk = this.picker;
	var v = String(pk.draft || "").trim();
	if (pk.def.type === "runway" && /^\d[LCR]?$/.test(v)) v = "0" + v;
	if (pk.def.pad && /^\d+$/.test(v)) while (v.length < pk.def.pad) v = "0" + v;
	if (pk.def.type === "freq" && /^\d{3}\.\d{1,3}$/.test(v)) v = (v + "00").slice(0, 7);
	if (pk.key === "callsign" || pk.mode === "alnum" || pk.mode === "letter") v = v.toUpperCase();
	if (v) this.manual[pk.key] = v; else delete this.manual[pk.key];
	this.manualBase = this.manualBase || {};
	this.manualBase[pk.key] = this.sources.auto[pk.key] || "";     // remembered to notice a new automatic value
	this.save();
	this.closePicker();
	this.flash(v ? "Saved: " + pk.def.short + " " + written(pk.key, v, this.sayOpts(false)) : pk.def.short + " cleared");
};

installFlight(VfraiUi);
installAtcLog(VfraiUi);
installFreq(VfraiUi);

if (typeof window !== "undefined") window.VfraiUi = VfraiUi;
