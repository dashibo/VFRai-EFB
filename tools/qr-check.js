// Reads a QR code back (rows of 0/1, as BATCtoEFB-Link.exe --qr writes them) and checks it:
// format information (BCH), the data under the mask, Reed-Solomon (all syndromes zero),
// byte mode -> the text. Written on its own, independent of link\src\Qr.cs.
//   const { decodeQr } = require("./qr-check.js"); decodeQr(rows) -> { text, version, mask } or throws
"use strict";

const EXP = new Array(512), LOG = new Array(256);
(function () {
	let x = 1;
	for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
	for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

// level M: [ec per block, blocks g1, data g1, blocks g2, data g2]
const BLOCKS = [null, [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
	[16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

function decodeQr(rows) {
	const n = rows.length;
	if (rows.some((r) => r.length !== n)) throw new Error("not square");
	const ver = (n - 17) / 4;
	if (!Number.isInteger(ver) || ver < 1 || ver > 10) throw new Error("size " + n + " is no version 1-10");
	const dark = (x, y) => rows[y][x] === "1";
	// finder patterns
	[[0, 0], [n - 7, 0], [0, n - 7]].forEach(([fx, fy]) => {
		for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
			const d = Math.max(Math.abs(x - 3), Math.abs(y - 3));
			if (dark(fx + x, fy + y) !== (d !== 2)) throw new Error("finder pattern broken at " + fx + "," + fy);
		}
	});
	// format information, first copy: (8,0..5), (8,7), (8,8), (7,8), (5..0,8)
	const fmtBits = [];
	for (let i = 0; i <= 5; i++) fmtBits.push(dark(8, i));
	fmtBits.push(dark(8, 7), dark(8, 8), dark(7, 8));
	for (let i = 9; i < 15; i++) fmtBits.push(dark(14 - i, 8));
	let fmt = 0;
	for (let i = 14; i >= 0; i--) fmt = (fmt << 1) | (fmtBits[i] ? 1 : 0);
	fmt ^= 0x5412;
	let rem = fmt >> 10;
	for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
	if (((fmt >> 10) << 10 | (rem & 0x3ff)) !== fmt) throw new Error("format information BCH wrong");
	const level = fmt >> 13, mask = (fmt >> 10) & 7;
	if (level !== 0) throw new Error("not level M");
	// second copy must agree
	const fmt2 = [];
	for (let i = 0; i < 8; i++) fmt2.push(dark(n - 1 - i, 8));
	for (let i = 8; i < 15; i++) fmt2.push(dark(8, n - 15 + i));
	if (fmt2.some((b, i) => b !== fmtBits[i])) throw new Error("the two format copies differ");
	if (!dark(8, n - 8)) throw new Error("dark module missing");
	// which modules are not data
	const fn = Array.from({ length: n }, () => new Array(n).fill(false));
	const mark = (x, y) => { if (x >= 0 && y >= 0 && x < n && y < n) fn[y][x] = true; };
	for (let i = 0; i < n; i++) { mark(6, i); mark(i, 6); }
	[[3, 3], [n - 4, 3], [3, n - 4]].forEach(([cx, cy]) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy); });
	const al = ALIGN[ver];
	for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
		if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
		for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(al[i] + dx, al[j] + dy);
	}
	for (let i = 0; i < 9; i++) { mark(8, i); mark(i, 8); }
	for (let i = 0; i < 8; i++) { mark(n - 1 - i, 8); mark(8, n - 1 - i); }
	if (ver >= 7) for (let i = 0; i < 18; i++) { const a = n - 11 + (i % 3), b = Math.floor(i / 3); mark(a, b); mark(b, a); }
	const maskAt = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
		(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
		(x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0][mask];
	// read the bits in the zigzag order
	const bits = [];
	let up = true;
	for (let right = n - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let k = 0; k < n; k++) {
			const y = up ? n - 1 - k : k;
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				if (fn[y][x]) continue;
				bits.push(dark(x, y) !== maskAt(x, y));
			}
		}
		up = !up;
	}
	const b = BLOCKS[ver], ec = b[0];
	const totalCw = b[1] * (b[2] + ec) + b[3] * (b[4] + ec);
	const cw = [];
	for (let i = 0; i < totalCw; i++) { let v = 0; for (let k = 0; k < 8; k++) v = (v << 1) | (bits[i * 8 + k] ? 1 : 0); cw.push(v); }
	// de-interleave
	const lens = [];
	for (let i = 0; i < b[1]; i++) lens.push(b[2]);
	for (let i = 0; i < b[3]; i++) lens.push(b[4]);
	const blocks = lens.map((l) => ({ data: [], ecc: [] }));
	let at = 0;
	const maxLen = Math.max(...lens);
	for (let i = 0; i < maxLen; i++) blocks.forEach((bl, k) => { if (i < lens[k]) bl.data.push(cw[at++]); });
	for (let i = 0; i < ec; i++) blocks.forEach((bl) => bl.ecc.push(cw[at++]));
	// all syndromes zero: the block is a valid Reed-Solomon code word
	blocks.forEach((bl, k) => {
		const all = bl.data.concat(bl.ecc);
		for (let i = 0; i < ec; i++) {
			let s = 0;
			for (const c of all) s = mul(s, EXP[i]) ^ c;
			if (s !== 0) throw new Error("Reed-Solomon check failed in block " + k);
		}
	});
	const data = [].concat(...blocks.map((bl) => bl.data));
	// byte mode
	const bitAt = (i) => (data[i >> 3] >> (7 - (i & 7))) & 1;
	const read = (pos, len) => { let v = 0; for (let i = 0; i < len; i++) v = (v << 1) | bitAt(pos + i); return v; };
	if (read(0, 4) !== 4) throw new Error("not byte mode");
	const cbits = ver < 10 ? 8 : 16, count = read(4, cbits);
	const bytes = [];
	for (let i = 0; i < count; i++) bytes.push(read(4 + cbits + i * 8, 8));
	return { text: Buffer.from(bytes).toString("utf8"), version: ver, mask };
}

module.exports = { decodeQr };
