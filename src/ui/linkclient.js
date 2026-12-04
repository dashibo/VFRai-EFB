// VFRaTc - the EFB app's side of VFRaTc Link (the companion program on the sim PC that puts
// VFRaTc on phones and tablets). Plain HTTP on 127.0.0.1 (no WebSocket in the sim):
//   /api/info    is the Link running? address for the devices, devices, network state
//   /api/qr      the QR code (rows of 0/1) of the address for the devices
//   /api/state   the shared values (your values, ticks, country, language): { v, from, data }
//   /api/set     writes them: ?from=<id>&d=<url-encoded JSON>
// The Link listens on one of the ports 41730 - 41739 (VFRaTc Link > Settings).
// Without the Link nothing happens - the app works as before.

/* global XMLHttpRequest */

var PORTS = [41730, 41731, 41732, 41733, 41734, 41735, 41736, 41737, 41738, 41739];
var SEARCH_MS = 15000, POLL_MS = 1500;

function get(url, timeoutMs, done) {
	var xhr = new XMLHttpRequest();
	var finished = false;
	var finish = function (err, data) { if (!finished) { finished = true; done(err, data); } };
	try {
		xhr.open("GET", url, true);
		xhr.timeout = timeoutMs;
		xhr.ontimeout = function () { finish("timeout"); };
		xhr.onerror = function () { finish("not reachable"); };
		xhr.onreadystatechange = function () {
			if (xhr.readyState !== 4) return;
			if (xhr.status < 200 || xhr.status >= 300) { finish("HTTP " + xhr.status); return; }
			var d = null;
			try { d = JSON.parse(xhr.responseText); } catch (e) { finish("bad answer"); return; }
			finish(null, d);
		};
		xhr.send();
	} catch (e) { finish("request failed"); }
}

export function LinkClient() {
	this.base = "";            // "http://127.0.0.1:41730" when found
	this.info = null;          // newest /api/info
	this.onShared = function () {};
	this.onInfo = function () {};
	this.pending = null;       // shared values waiting to be sent { data, from }
	this.sending = false;
	this.timer = null;
	this.searching = false;
	this.lastSearch = 0;
	this.polling = false;
}

LinkClient.prototype.start = function (data, from) {
	var self = this;
	if (data) this.pending = { data: data, from: from };      // the EFB starts a flight: its values count
	if (this.timer) return;
	this.timer = setInterval(function () { self.step(); }, POLL_MS);
	this.step();
};

LinkClient.prototype.stop = function () {
	clearInterval(this.timer);
	this.timer = null;
};

LinkClient.prototype.send = function (data, from) {
	this.pending = { data: data, from: from };
	this.flush();
};

LinkClient.prototype.step = function () {
	if (!this.base) { this.search(); return; }
	this.flush();
	this.poll();
};

// try the ports one after the other, at most every 15 s
LinkClient.prototype.search = function () {
	var self = this;
	if (this.searching || Date.now() - this.lastSearch < SEARCH_MS) return;
	this.searching = true;
	this.lastSearch = Date.now();
	var i = 0;
	var next = function () {
		if (i >= PORTS.length) { self.searching = false; return; }
		var base = "http://127.0.0.1:" + PORTS[i++];
		get(base + "/api/info", 1500, function (err, d) {
			if (!err && d && d.app === "VFRaTc Link") {
				self.base = base;
				self.info = d;
				self.searching = false;
				self.onInfo(d);
				self.flush();          // our values first (the EFB starts the flight), then read
				self.poll();
				return;
			}
			next();
		});
	};
	next();
};

LinkClient.prototype.poll = function () {
	var self = this;
	if (this.polling || !this.base) return;
	this.polling = true;
	get(this.base + "/api/state", 3000, function (err, d) {
		self.polling = false;
		if (err) { self.lost(); return; }
		if (self.sending || self.pending) return;     // our newer values are on their way
		self.onShared(d);
	});
	// the info now and then (devices, network)
	if (!this.infoAt || Date.now() - this.infoAt > 5000) {
		this.infoAt = Date.now();
		get(this.base + "/api/info", 3000, function (err, d) {
			if (!err && d) { self.info = d; self.onInfo(d); }
		});
	}
};

LinkClient.prototype.flush = function () {
	var self = this;
	if (!this.base || this.sending || !this.pending) return;
	var p = this.pending;
	this.pending = null;
	this.sending = true;
	var url = this.base + "/api/set?from=" + encodeURIComponent(p.from || "efb") + "&d=" + encodeURIComponent(JSON.stringify(p.data));
	get(url, 3000, function (err, d) {
		self.sending = false;
		if (err) { if (!self.pending) self.pending = p; self.lost(); return; }
		self.onShared(d);
		self.flush();
	});
};

LinkClient.prototype.lost = function () {
	if (!this.base) return;
	this.base = "";
	this.info = null;
	this.lastSearch = 0;
	this.onInfo(null);
};

// the QR code for the devices: cb(err, { url, rows })
LinkClient.prototype.qr = function (cb) {
	if (!this.base) { cb("VFRaTc Link is not running"); return; }
	get(this.base + "/api/qr", 3000, cb);
};

LinkClient.prototype.disconnectAll = function (cb) {
	if (!this.base) { cb && cb("not running"); return; }
	get(this.base + "/api/disconnect-all", 3000, function (err, d) { if (cb) cb(err, d); });
};
