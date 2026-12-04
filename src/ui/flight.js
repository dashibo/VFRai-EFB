// VFRaTc - FLIGHT page: the standard VFR flight step by step (Europe / Germany first), from the
// ATIS and start-up to parking. Each step shows its radio calls as the normal cards (with your
// values, COPY / SEND, i, tick), filled in as far as possible from the sim and SayIntentions.
//   - controlled or uncontrolled aerodrome (departure / destination): from SayIntentions
//     (tower in the airport's frequencies), changeable by hand (AUTO / TOWER / NO TOWER)
//   - start-up only at larger airports (Delivery or Ground frequency known)
//   - the step NOW follows the flight: ground / airborne, distance to departure and destination,
//     what you ticked off; tap any step to look ahead or back, AUTO returns to following
//   - country additions (RMZ, MATZ, FIZ ...) come with the step of the card they follow
// Data: src/data/flow.json. The ticks are the normal (shared) ticks, step ticks are "STEP_<id>".
// installFlight(VfraiUi) adds the methods; Vfrai.js shows the page "flight".

import FLOW from "../data/flow.json";
import DATA from "../data/procedures.json";
import { distanceNm } from "./vars.js";

function esc(s) { return String(s === undefined || s === null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

var BASE_IDS = {};
DATA.procedures.forEach(function (p) { BASE_IDS[p.id] = true; });

export var FLOW_STEPS = FLOW.steps;

export function installFlight(Ui) {
	var P = Ui.prototype;

	// what VFRaTc knows about this flight
	P.flightCtx = function () {
		var src = this.sources, set = this.flowSet || {};
		var aps = src.airports();
		var fd = src.si.ok ? src.si.fd || {} : {};
		var ground = src.onGround();
		var dep = (aps.orig && aps.orig.icao) || (ground ? String(fd.current_airport || "").toUpperCase() : "");
		var dest = (aps.dest && aps.dest.icao) || "";
		var info = function (icao) { return (icao && src.apInfo[icao]) || {}; };
		var tower = function (icao, manual) {
			if (manual === "yes") return { v: true, how: "set by you" };
			if (manual === "no") return { v: false, how: "set by you" };
			var i = info(icao);
			if (i.towered === true) return { v: true, how: "SayIntentions" };
			if (i.towered === false) return { v: false, how: "SayIntentions" };
			return { v: true, how: "not known yet - assumed" };
		};
		var types = info(dep).types || [];
		var pos = src.position();
		var dist = function (a) { return a && pos && isFinite(a.lat) ? distanceNm(a.lat, a.lon, pos.lat, pos.lon) : NaN; };
		return {
			dep: dep, dest: dest, ground: ground,
			depTower: tower(dep, set.dep), destTower: tower(dest, set.dest),
			depBig: types.indexOf("GND") >= 0 || types.indexOf("DEL") >= 0 || set.big === "yes",
			distDep: dist(aps.orig), distDest: dist(aps.dest),
		};
	};

	// the steps with their cards for this flight
	P.flightSteps = function () {
		var self = this, ctx = this.flightCtx();
		var all = this.procs();
		var byId = {};
		all.forEach(function (p, i) { byId[p.id] = i; });
		return FLOW_STEPS.map(function (st) {
			var towered = st.stage === "arr" ? ctx.destTower.v : ctx.depTower.v;
			var ids = st.procs || (towered ? st.tower : st.unc) || [];
			var cards = [], seen = {};
			ids.forEach(function (id) {
				var i = byId[id];
				if (i === undefined || seen[id]) return;
				seen[id] = true;
				cards.push(all[i]);
				// country additions right after it (they follow each other)
				for (var j = i + 1; j < all.length && !BASE_IDS[all[j].id]; j++) {
					if (seen[all[j].id]) continue;
					seen[all[j].id] = true;
					cards.push(all[j]);
				}
			});
			var skip = st.need === "depBig" && !ctx.depBig;
			var auto = self.flightAutoDone(st.id, ctx);
			// the calls of the step in order (NEXT); after a start-up the taxi call is "request taxi"
			var seqIds = st.seq || (towered ? st.seqTower : st.seqUnc) || (cards.length ? [cards[0].id] : []);
			if (st.id === "TAXI" && towered && ctx.depBig) seqIds = ["TAXI"];
			var seq = seqIds.map(function (id) { return all[byId[id]]; }).filter(function (p) { return p; });
			var seqDone = seq.length > 0 && seq.every(function (p) { return !!self.done[p.id]; });
			return { st: st, cards: cards, seq: seq, skip: skip, auto: auto,
				done: !!self.done["STEP_" + st.id] || seqDone || !!auto };
		});
	};

	// a step is also done when ATC's messages or the flight show it (the reason, or "")
	var ATC_DONE = {
		STARTUP: /\bstart[- ]?up approved\b|\banlassen (?:genehmigt|frei)\b/i,
		TAXI: /\btaxi (?:to|via)\b|\brollen sie\b/i,
		HOLD: /\bcleared for take-?off\b|\bline up\b|\bstart frei\b/i,
		DEPART: /\bfrequency change approved\b|\bfrequenzwechsel genehmigt\b|\bleaving (?:the )?control zone\b/i,
		FIS: /\bidentified\b|\bidentifiziert\b/i,
		ARRIVE: /\benter (?:the )?control zone\b|\bjoin\b|\breport (?:downwind|base|final)\b|\bfliegen sie in die kontrollzone\b/i,
		CIRCUIT: /\bcleared to land\b|\blandung frei\b/i,
		LANDED: /\btaxi to (?:the )?(?:parking|stand|gate|apron|ramp)\b|\brollen sie .*(?:abstell|parkposition|vorfeld)/i,
	};
	P.flightAutoDone = function (id, ctx) {
		var src = this.sources;
		if (id === "ATIS" && this.val("atis")) return "ATIS letter known";
		if (id === "DEPART" && ctx.ground === false && isFinite(ctx.distDep) && ctx.distDep > 12) return "well away from the departure";
		if (id === "LEAVEFIS" && ctx.ground === false && isFinite(ctx.distDest) && ctx.distDest < 8) return "close to the destination";
		if (id === "CIRCUIT" && ctx.ground === true && isFinite(ctx.distDest) && ctx.distDest < 3 && isFinite(ctx.distDep) && ctx.distDep > 3) return "landed";
		var re = ATC_DONE[id];
		if (!re || !src.sapiReady()) return "";
		var nowS = Date.now() / 1000;
		var comms = src.sapi.comms || [];
		for (var i = comms.length - 1; i >= 0; i--) {
			var c = comms[i], at = Date.parse(c.stamp_zulu || "") / 1000;
			if (isFinite(at) && nowS - at > 3 * 3600) break;          // this flight only
			var t = c.outgoing_message_english || c.outgoing_message || "";
			if (re.test(t)) return "ATC: " + t.slice(0, 60) + (t.length > 60 ? "..." : "");
		}
		return "";
	};

	// the step that fits the flight now
	P.flightNow = function (steps) {
		var ctx = this.flightCtx();
		// a later step done (ATC said "taxi to ..."): the steps before it are past
		var last = -1;
		steps.forEach(function (s, i) { if (s.done && !s.st.optional) last = i; });
		var open = function (stage, where) {
			for (var i = last + 1; i < steps.length; i++) {
				var s = steps[i];
				if (s.skip || s.done || s.st.optional) continue;
				if (stage.indexOf(s.st.stage) < 0) continue;
				if (where && s.st.where !== where) continue;
				return s.st.id;
			}
			return "";
		};
		if (ctx.ground === true) {
			// on the ground at the destination (landed) or at the departure
			if (isFinite(ctx.distDest) && ctx.distDest < 3 && (!isFinite(ctx.distDep) || ctx.distDep > 3)) return open(["arr"], "ground") || "LANDED";
			return open(["dep"], "ground") || "HOLD";
		}
		if (ctx.ground === false) {
			if (isFinite(ctx.distDest) && ctx.distDest < 6) return open(["arr"], "air") || "CIRCUIT";
			if (isFinite(ctx.distDest) && ctx.distDest < 25) return open(["arr"], "air") || "ARRIVE";
			if (isFinite(ctx.distDep) && ctx.distDep < 8) { var d = open(["dep"], "air"); if (d) return d; }
			return open(["enroute"], "air") || "CRUISE";
		}
		return open(["dep", "enroute", "arr"]) || "ATIS";
	};

	P.flightSig = function () {
		var steps = this.flightSteps();
		var ctx = this.flightCtx();
		return [this.flowPick || "", this.flightNow(steps), steps.map(function (s) { return (s.done ? 1 : 0) + (s.skip ? 2 : 0); }).join(""),
			ctx.dep, ctx.dest, ctx.depTower.v, ctx.destTower.v, ctx.depBig].join("|");
	};

	P.flightAction = function (a, x) {
		var set = this.flowSet || (this.flowSet = {});
		var parts = String(x).split(":");
		switch (a) {
			case "fl-tower": set[parts[0]] = parts[1]; return true;            // dep|dest : auto|yes|no
			case "fl-big": set.big = set.big === "yes" ? "" : "yes"; return true;
			case "fl-step": this.flowPick = this.flowPick === x ? "" : x; return true;
			case "fl-auto": this.flowPick = ""; return true;
			case "fl-done":
				if (this.done["STEP_" + x]) delete this.done["STEP_" + x]; else this.done["STEP_" + x] = true;
				this.save();
				if (this.flowPick === x) this.flowPick = "";
				return true;
		}
		return false;
	};

	function seg3(name, now) {
		var b = function (v, t) { return '<button type="button" class="' + (now === v ? "on" : "") + '" data-a="fl-tower" data-x="' + name + ":" + v + '">' + t + "</button>"; };
		return '<span class="vf-seg vf-flseg">' + b("auto", "AUTO") + b("yes", "TOWER") + b("no", "NO TOWER") + "</span>";
	}

	P.flightHtml = function () {
		var self = this, ctx = this.flightCtx(), set = this.flowSet || {};
		var steps = this.flightSteps();
		var now = this.flightNow(steps);
		var show = this.flowPick || now;
		if (this.flowLastNow !== now) {
			this.flowLastNow = now;
			var curNow = steps.filter(function (s) { return s.st.id === now; })[0];
			var first = curNow && (curNow.seq.length ? curNow.seq : curNow.cards).filter(function (p) { return !self.done[p.id]; })[0];
			if (first && this.flowPick) this.open[first.id] = true;
		}
		var main = steps.filter(function (s) { return !s.st.optional; });
		var cur = steps.filter(function (s) { return s.st.id === show; })[0] || main[0];
		var idx = main.indexOf(cur);
		// 1. progress line (tap a step to look at it)
		var h = '<div class="vf-prog">' + main.map(function (s) {
			return '<button type="button" class="vf-pstep' + (s.done ? " done" : "") + (s.skip ? " skip" : "") + (s.st.id === now ? " now" : "") + (s.st.id === show ? " sel" : "") +
				'" data-a="fl-step" data-x="' + s.st.id + '"><i></i><span>' + esc(s.st.short || s.st.title) + "</span></button>";
		}).join("") + "</div>";
		// 2. the step
		var head = cur.st.id === now ? "NOW" + (idx >= 0 ? " - STEP " + (idx + 1) + " OF " + main.length : "") : "LOOKING AHEAD / BACK";
		h += '<div class="vf-fnow"><div class="vf-fk">' + head + (this.flowPick ? ' <button type="button" class="vf-tool" data-a="fl-auto">FOLLOW THE FLIGHT</button>' : "") + "</div>" +
			'<div class="vf-fh">' + esc(cur.st.title) + "</div>" +
			'<div class="vf-fw">' + esc(cur.st.what) + "</div>" +
			(cur.auto ? '<div class="vf-fauto">Done automatically - ' + esc(cur.auto) + "</div>" : "") +
			(cur.st.id === "STARTUP" && cur.skip ? '<div class="vf-fauto">' + esc(ctx.dep || "This aerodrome") + ' has no Delivery / Ground frequency - start-up goes with the taxi call. <button type="button" class="vf-tool" data-a="fl-big">LARGER AIRPORT</button></div>' : "") + "</div>";
		// 3. what to say (NEXT for the step NOW) and what ATC will answer
		if (cur.st.id === now) {
			var nxp = this.nextCall();
			var exp = nxp && nxp.card && nxp.card.atc ? '<div class="vf-cline"><span class="vf-clk atc">EXPECT</span><span class="vf-clt atc">' + this.phraseHtml(nxp.card.atc, this.settings.spoken) + "</span></div>" : "";
			var nxr = this.nextRowHtml();
			if (nxr) h += '<div class="vf-comms"><div class="vf-chead"><span class="vf-ctl">SAY</span></div>' + nxr + exp + "</div>";
		}
		if (cur.st.info === "atis" || cur.st.info === "atisDest") h += this.weatherHtml();
		// 4. all calls of the step (alternatives, country additions)
		if (cur.cards.length) {
			h += '<div class="vf-flist"><div class="vf-flk">ALL CALLS OF THIS STEP</div>' + cur.cards.map(function (p) { return self.cardHtml(p); }).join("") + "</div>";
		}
		h += '<div class="vf-factions"><button type="button" class="vf-btn' + (cur.done ? "" : " blue") + '" data-a="fl-done" data-x="' + cur.st.id + '">' + (cur.done ? "NOT DONE" : "STEP DONE") + "</button>" +
			steps.filter(function (s) { return s.st.optional; }).map(function (s) { return '<button type="button" class="vf-tool" data-a="fl-step" data-x="' + s.st.id + '">IF NEEDED: ' + esc(s.st.short) + "</button>"; }).join("") + "</div>";
		// 5. from / to
		var apBox = function (label, icao, t, key) {
			return '<div class="vf-fap"><div class="vf-fk">' + label + '</div><div class="vf-fh small">' + esc(icao || "--") + (icao ? (t.v ? " - tower" : " - no tower (radio / AFIS)") : "") + "</div>" +
				'<div class="vf-fw">' + esc(t.how) + "</div>" + seg3(key, set[key] || "auto") + "</div>";
		};
		h += '<div class="vf-fpair">' + apBox("FROM", ctx.dep, ctx.depTower, "dep") + apBox("TO", ctx.dest, ctx.destTower, "dest") + "</div>";
		if (!ctx.dest) h += '<div class="vf-hint">No destination yet: start a SayIntentions flight with a destination or load SimBrief (SETTINGS).</div>';
		return h;
	};
}

// ---- ATC log (second column of the FLIGHT page, as in BATCtoEFB) ----------------------------
// newest on top with a NEW mark, ATC to you highlighted, your calls green, and the values in
// a message (runway, squawk, QNH, frequency, altitude, heading, holding point, your callsign)

var HL = [
	["fq", /\b1[123]\d[.,]\d{1,3}\b/g],
	["rw", /\b(?:runway|piste|rwy)\s+\d{1,2}\s?[LCR]?\b/gi],
	["sq", /\bsquawk(?:ing)?\s+\d{4}\b/gi],
	["qn", /\bQNH\s+\d{3,4}\b/gi],
	["al", /\b(?:flight level|FL)\s?\d{2,3}\b|\b\d{1,2},?\d{3}\s?(?:feet|ft)\b|\b\d{3,5}\s(?:feet|ft)\b/gi],
	["hd", /\bheading\s+\d{3}\b/gi],
	["hp", /\bholding point\s+(?:[A-Z]\d{0,2}|[A-Z][a-z]+(?:\s\d)?)\b/g],
	["cl", /\b(?:cleared to land|cleared for take-?off|line up and wait|hold short|hold position|go around|cleared)\b/gi],
];

export function highlightAtc(text, callsigns) {
	var t = String(text || ""), marks = [];
	var add = function (cls, re) {
		re.lastIndex = 0;
		var m;
		while ((m = re.exec(t))) { if (m[0].length) marks.push([m.index, m.index + m[0].length, cls]); else re.lastIndex++; }
	};
	HL.forEach(function (h) { add(h[0], h[1]); });
	(callsigns || []).forEach(function (cs) {
		cs = String(cs || "").trim();
		if (cs.length < 3) return;
		add("cs", new RegExp(cs.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"));
	});
	// overlapping marks: the one that starts first (and is longest) wins
	marks.sort(function (a, b) { return a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]); });
	var out = "", at = 0;
	marks.forEach(function (m) {
		if (m[0] < at) return;
		out += esc(t.slice(at, m[0])) + '<span class="vf-hl ' + m[2] + '">' + esc(t.slice(m[0], m[1])) + "</span>";
		at = m[1];
	});
	return out + esc(t.slice(at));
}

function stampZ(s) {
	var d = new Date(s || "");
	if (isNaN(d.getTime())) return "";
	var p = function (n) { return (n < 10 ? "0" : "") + n; };
	return p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + "Z";
}

export function installAtcLog(Ui) {
	var P = Ui.prototype;

	// the messages, newest first: { kind: you | atc | all, tag, text, at, station }
	P.atcLogRows = function () {
		var rows = [];
		(this.sources.sapi.comms || []).forEach(function (c) {
			var you = c.incoming_message_english || c.incoming_message || "";
			var atc = c.outgoing_message_english || c.outgoing_message || "";
			if (you) rows.push({ kind: "you", tag: "YOU", text: you, at: c.stamp_zulu, station: c.station_name || "" });
			if (atc) rows.push({ kind: /^(all aircraft|attention all|all stations)/i.test(atc) ? "all" : "atc", tag: "ATC", text: atc, at: c.stamp_zulu, station: c.station_name || "" });
		});
		// the same message twice in a row (SkyOps repeats its briefing): once
		// (one copy may start with your callsign "D-edlh-four-one-one, ..." - compared without it)
		var bare = function (t) { return String(t || "").replace(/^[A-Za-z0-9-]+,s*/, "").trim().toLowerCase(); };
		rows = rows.filter(function (e, i) { var p = rows[i - 1]; return !(p && p.kind === e.kind && bare(p.text) === bare(e.text)); });
		return rows.reverse().slice(0, 40);
	};

	// one message of the log
	P.atcRowHtml = function (e, i, cs) {
		return '<div class="vf-msg ' + e.kind + (i === 0 ? " latest" : "") + '"><span class="vf-mtime">' + esc(stampZ(e.at)) + "</span>" +
			'<span class="vf-mtag">' + e.tag + "</span>" +
			'<span class="vf-mtext">' + (e.kind === "you" ? esc(e.text) : (e.station ? '<span class="vf-mst">' + esc(e.station) + ": </span>" : "") + highlightAtc(e.text, cs)) + "</span></div>";
	};

	// COMMS (under the value tiles, every page): warnings with FIX, the last ATC message (or the
	// whole log), READBACK and NEXT
	P.commsHtml = function (noNext) {
		var self = this;
		var warns = this.warnList || [], fixes = this.fixes || [], fi = 0;
		var chips = warns.map(function (w) {
			var fx = /^(SQUAWK|ALTIMETER|CONTACT) /.test(w) ? fixes[fi++] : null;
			var t = w.replace(/^SQUAWK (\S+) - your transponder shows (\S+)/, "Squawk $1 - you show $2").replace(/^ALTIMETER (\S+) - QNH is (\S+)/, "Altimeter $1 - QNH $2")
				.replace(/^CONTACT (.*) - COM1 is .*/, "Contact $1").replace(/^OUTSIDE EUROPE \(([^)]*)\).*/, "Outside Europe ($1)");
			return '<span class="vf-wchip">' + esc(t) + (fx ? '<button type="button" class="vf-fix" data-a="fix" data-x="' + fx.ev + '">' + esc(fx.text) + "</button>" : "") + "</span>";
		});
		if (fixes.length > 1) chips.push('<button type="button" class="vf-fix all" data-a="fix-all">FIX ALL</button>');
		var rows = this.atcLogRows();
		var cs = [this.val("callsign")];
		var fd = this.sources.si.ok ? this.sources.si.fd || {} : {};
		if (fd.callsign) cs.push(fd.callsign);
		var la = this.sources.lastAtc;
		var rbText = la && this.needsReadback && !this.needsReadback(la.text) ? "" : this.readbackText();      // nothing to read back: no row
		var rb = (this.copyBox && this.copyBox.ref === "RB" ? this.copyBoxFor("RB") : "") +
			(rbText ? '<div class="vf-cline"><span class="vf-clk">READBACK</span><span class="vf-clt">' + esc(rbText) + "</span>" + this.actButtons("RB") + "</div>" : "");
		var nx = noNext ? "" : this.nextRowHtml();
		if (nx && this.pendingReadback && this.pendingReadback()) rb = "";      // NEXT is the readback: not twice
		var note = this.sources.siNotice ? this.sources.siNotice() : null;
		if (!rows.length && !chips.length && !nx && !note) return "";
		var h = '<div class="vf-comms">' + (note ? '<div class="vf-sinote"><b>' + esc(note.title) + "</b> " + esc(note.message) + "</div>" : "") +
			'<div class="vf-chead"><span class="vf-ctl">COMMS</span><span class="vf-chips">' + chips.join("") + "</span>" +
			(rows.length ? '<button type="button" class="vf-tool" data-a="log-toggle">' + (this.logOpen ? "CLOSE LOG" : "LOG (" + rows.length + ")") + "</button>" : "") + "</div>";
		if (this.logOpen) h += '<div class="vf-logbox">' + rows.map(function (e, i) { return self.atcRowHtml(e, i, cs); }).join("") + "</div>";
		else {
			var last = rows.filter(function (e) { return e.kind !== "you"; })[0];
			if (last) h += '<div class="vf-cline"><span class="vf-clk atc">ATC ' + esc(stampZ(last.at)) + '</span><span class="vf-clt atc">' + highlightAtc(last.text, cs) + "</span></div>";
		}
		return h + rb + nx + "</div>";
	};

	// the ATC log under the value strip (every page): the newest messages, newest on top, and
	// below them "extra" (the READBACK row). "" when there is nothing yet.
	P.atcLogHtml = function (extra) {
		var rows = this.atcLogRows();
		if (!rows.length) return "";
		var cs = [this.val("callsign")];
		var fd = this.sources.si.ok ? this.sources.si.fd || {} : {};
		if (fd.callsign) cs.push(fd.callsign);
		return '<div class="vf-logcard"><div class="vf-loghead"><span class="vf-loglabel">ATC LOG</span><span class="vf-lognote">newest on top - ' + rows.length + " messages</span></div>" +
			'<div class="vf-logbox">' + rows.map(function (e, i) {
				return '<div class="vf-msg ' + e.kind + (i === 0 ? " latest" : "") + '"><span class="vf-mtime">' + esc(stampZ(e.at)) + "</span>" +
					'<span class="vf-mtag">' + e.tag + (i === 0 ? '<span class="vf-mnew">NEW</span>' : "") + "</span>" +
					'<span class="vf-mtext">' + (e.kind === "you" ? esc(e.text) : (e.station ? '<span class="vf-mst">' + esc(e.station) + ": </span>" : "") + highlightAtc(e.text, cs)) + "</span></div>";
			}).join("") + "</div>" + (extra || "") + "</div>";
	};
}
