// VFRaTc - EFB tablet app. Icon: src/icons/vfrai-efb.svg.
//
// Shows src/ui/Vfrai.js (bundled in) inside the MSFS 2024 EFB. Built by
// tools/build-efb.js into kobiwaldi-vfratc/html_ui/efb_ui/efb_apps/VFRaTc/.
//
// The app class name is the EFB's internal app name, so it must stay
// "VFRaTc" (no spaces) - esbuild keeps names.

import { App, AppBootMode, AppSuspendMode, AppView, Efb } from "@efb/efb-api";
import { FSComponent } from "@microsoft/msfs-sdk";
import { VfraiUi } from "../ui/Vfrai.js";

/* global BASE_URL - defined by tools/build-efb.js */

class VfraiView extends AppView {
	constructor(props) {
		super(props);
		this.hostRef = FSComponent.createRef();
		this.ui = null;
	}

	render() {
		return FSComponent.buildComponent("div", { class: "vf-efb", ref: this.hostRef },
			FSComponent.buildComponent("section", { class: "vf-host" }));
	}

	onAfterRender(node) {
		super.onAfterRender(node);
		var section = this.hostRef.instance.querySelector(".vf-host");
		this.ui = new VfraiUi(section, { efb: true });
		this.ui.start();
	}

	// values are polled only while the app is on screen
	onOpen() { if (this.ui) this.ui.start(); }
	onResume() { if (this.ui) this.ui.start(); }
	onPause() { if (this.ui) this.ui.stop(); }
	onClose() { if (this.ui) this.ui.stop(); }

	destroy() {
		if (this.ui) this.ui.stop();
		super.destroy();
	}
}

class VFRaTc extends App {
	constructor() {
		super();
		this.BootMode = AppBootMode.COLD;
		this.SuspendMode = AppSuspendMode.SLEEP;
	}

	get name() {
		return "VFRaTc";
	}

	get icon() {
		return BASE_URL + "/Assets/app-icon.svg";
	}

	async install() {
		Efb.loadCss(BASE_URL + "/VFRaTc.css");
	}

	// visible for every aircraft
	get compatibleAircraftModels() {
		return undefined;
	}

	render() {
		return FSComponent.buildComponent(VfraiView, { bus: this.bus });
	}
}

Efb.use(VFRaTc);
