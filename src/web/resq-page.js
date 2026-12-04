// VFRaTc - RESQ tab of the device page (VFRaTc Link on a tablet, phone or browser).
// RESQaTc - SayIntentions SkyOps rescue missions (mission, map, radio) - is its own page of the
// Link: /resq.html (src/web/resq.html, resq.js, resq.css). This tab only opens it; the RESQ page
// has a VFRaTc tab that leads back here.
import { VfraiUi } from "../ui/Vfrai.js";

/* global window */
export function registerResq() {
	VfraiUi.addPage({ id: "resq", label: "RESQ", create: function () {
		return {
			mount: function (body) {
				body.innerHTML = '<div class="vf-card"><div class="vf-label">RESQ - SkyOps rescue missions</div><div class="vf-hint first">Opening RESQaTc ...</div></div>';
				window.location.assign("/resq.html");
			},
			render: function () {},
			hidden: function () {}
		};
	} });
}
