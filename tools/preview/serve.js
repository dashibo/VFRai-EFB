// Browser preview of the VFRai window with fake data (node tools/preview/serve.js)
// Serves the project folder; /preview-bundle.js is bundled fresh on every
// request from tools/preview/preview-entry.js (so edits show after a reload).
const http = require("http"), fs = require("fs"), path = require("path");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..", "..");
const port = Number(process.argv[2]) || 8767;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };

http.createServer((req, res) => {
	const url = decodeURIComponent(req.url.split("?")[0]);
	if (url === "/preview-bundle.js" || url === "/shot-bundle.js") {
		try {
			const out = esbuild.buildSync({
				entryPoints: [path.join(__dirname, url === "/shot-bundle.js" ? "shot-entry.js" : "preview-entry.js")],
				bundle: true, write: false, format: "iife", target: "es2017", charset: "ascii",
				define: { APP_VERSION: '"preview"' },
			});
			res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" });
			return res.end(out.outputFiles[0].text);
		} catch (e) {
			res.writeHead(500, { "Content-Type": "text/plain" });
			return res.end(String(e.message || e));
		}
	}
	const p = path.normalize(path.join(root, url === "/" ? "/tools/preview/preview.html" : url));
	if (!p.startsWith(root) || p.indexOf(path.sep + "keys" + path.sep) >= 0) { res.writeHead(403); return res.end(); }
	fs.readFile(p, (err, data) => {
		if (err) { res.writeHead(404); return res.end("not found"); }
		res.writeHead(200, { "Content-Type": types[path.extname(p)] || "application/octet-stream", "Cache-Control": "no-store" });
		res.end(data);
	});
}).listen(port, "127.0.0.1", () => console.log("VFRai preview: http://127.0.0.1:" + port + "/"));
