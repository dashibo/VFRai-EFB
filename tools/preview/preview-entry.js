// Preview entry: the real window with fake sim / SimBrief / SayIntentions data.
import { VfraiUi } from "../../src/ui/Vfrai.js";

window.addEventListener("load", function () {
	var host = document.getElementById("efb");
	var ui = new VfraiUi(host, { efb: true, fake: true, linkTest: /[?&]link/.test(location.search) });
	ui.start();
	window.vfrai = ui;
});
