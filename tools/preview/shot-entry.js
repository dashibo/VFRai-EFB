// Store images: the real window with fake data, set up per scene (?scene=...).
// When everything is in place the page title becomes "READY" (make-shots.ps1 waits for it).
import { VfraiUi } from "../../src/ui/Vfrai.js";

var SCENES = {
	top: { head: 'Cheat sheet<br><span>as it is now</span>', points: ["(review)"], settings: { _fakeAir: false }, state: { page: "sheet", phase: "GROUND", open: { FIRST_DEP: true } } },
	flighttop: { head: 'Flight page<br><span>as it is now</span>', points: ["(review)"], settings: { _fakeAir: false }, state: { page: "flight" } },
	sheet: {
		head: 'The right call<br>at the <span>right moment</span>',
		points: ["86 VFR calls sorted by flight phase", "First calls in two steps - as in real life", "Your live SayIntentions data in every phrase", "Last ATC clearance always in view"],
		settings: { _fakeAir: false },
		state: { page: "sheet", phase: "GROUND", open: { FIRST_DEP: true }, done: { FIRST_STARTUP: true }, scrollTo: ".vf-clear", off: 66 },
	},
	why: {
		head: 'Every call<br><span>explained</span>',
		points: ["Only the titles - tap to open", "Tick off what you have done", "The i button: why you make the call", "Written or spoken form, English or German"],
		settings: { _fakeAir: true, spoken: true },
		state: { page: "sheet", phase: "ENROUTE", open: { FIRST_FIS: true }, why: { FIRST_FIS: true }, done: { FIRST_DEP_FREQ: true, AIRBORNE: true }, scrollTo: ".vf-phasehead", off: 66 },
	},
	country: {
		head: '19 country profiles<br>+ <span>VFR patterns</span>',
		points: ["Picked automatically from the ICAO code", "Country rules and extra calls (RMZ, MATZ, FIZ ...)", "Circuit and joining procedures as diagrams", "Every step with its radio call"],
		settings: { _fakeAir: true },
		state: { page: "country", scrollTo: ".vf-diag" },
	},
	reference: {
		head: 'Quick reference<br>in the <span>cockpit</span>',
		points: ["Squawk codes and light signals", "Radio failure and interception", "Phonetic alphabet, airspace, VFR minima", "Copy or send a call - no headset needed"],
		settings: { _fakeAir: false },
		state: { page: "reference", open: { REF_LIGHTS: true, REF_SQUAWK: true }, scrollTo: ".vf-reflabel", off: 66 },
	},
};

window.addEventListener("load", function () {
	var name = (location.search.match(/scene=([a-z]+)/) || [])[1] || "sheet";
	var sc = SCENES[name] || SCENES.sheet;
	document.getElementById("head").innerHTML = sc.head;
	document.getElementById("points").innerHTML = sc.points.map(function (p) { return "<li>" + p + "</li>"; }).join("");

	var ui = new VfraiUi(document.getElementById("efb"), { efb: true, fake: true });
	window.vfrai = ui;
	var s = ui.settings;
	s._fakeSi = true; s.useSapi = true; s.country = "auto"; s.lang = "en"; s.where = "auto"; s.font = "M";
	Object.keys(sc.settings).forEach(function (k) { s[k] = sc.settings[k]; });
	var src = ui.sources;
	// no warning boxes on the images: transponder and altimeter set right
	var fakeSim = src.fakeSim;
	src.fakeSim = function () { fakeSim.apply(this, arguments); this.sim.squawk = 4721; this.sim.kohlsman = 1013; };
	ui.start();

	setTimeout(function () {
		src.pollComms(); src.pollTransponder(); src.pollParking(); src.pollAirspace(); src.pollAirports();
		src.sapi.parking = "General Aviation Apron Spot 3";
		ui.manual.persons = "2"; ui.manual.landing = "full stop"; ui.manual.position = "Soest"; ui.manual.route = "Soest and Lippstadt"; ui.manual.waypoint = "Lippstadt";
		src.combine(true);
		var st = sc.state;
		ui.page = st.page;
		if (st.phase) ui.phase = st.phase;
		ui.open = st.open || {};
		ui.why = st.why || {};
		ui.done = st.done || {};
		ui.render();
		setTimeout(function () {
			ui.render();
			if (st.scrollTo) {
				var el = ui.root.querySelector(st.scrollTo);
				if (el) ui.scroll.scrollTop = Math.max(0, el.getBoundingClientRect().top - ui.scroll.getBoundingClientRect().top + ui.scroll.scrollTop - (st.off !== undefined ? st.off : 150));
			} else ui.scroll.scrollTop = 0;
			document.title = "READY";
		}, 600);
	}, 5000);
});
