// QR code encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1 to 10
// (up to 213 bytes - plenty for an address like https://192.168.178.23:41731/).
// Own small implementation, no library.
using System;
using System.Collections.Generic;
using System.Text;

namespace VfrLink
{
	public static class Qr
	{
		// level M per version: error correction codewords per block, blocks and data codewords
		// of group 1 and group 2
		static readonly int[][] BLOCKS = {
			null,
			new[] { 10, 1, 16, 0, 0 }, new[] { 16, 1, 28, 0, 0 }, new[] { 26, 1, 44, 0, 0 }, new[] { 18, 2, 32, 0, 0 },
			new[] { 24, 2, 43, 0, 0 }, new[] { 16, 4, 27, 0, 0 }, new[] { 18, 4, 31, 0, 0 }, new[] { 22, 2, 38, 2, 39 },
			new[] { 22, 3, 36, 2, 37 }, new[] { 26, 4, 43, 1, 44 },
		};
		static readonly int[][] ALIGN = {
			null, new int[0], new[] { 6, 18 }, new[] { 6, 22 }, new[] { 6, 26 }, new[] { 6, 30 }, new[] { 6, 34 },
			new[] { 6, 22, 38 }, new[] { 6, 24, 42 }, new[] { 6, 26, 46 }, new[] { 6, 28, 50 },
		};

		public static int DataCodewords(int ver)
		{
			var b = BLOCKS[ver];
			return b[1] * b[2] + b[3] * b[4];
		}

		// text -> modules [row, col] (true = dark), without the quiet zone
		public static bool[,] Encode(string text)
		{
			byte[] data = Encoding.UTF8.GetBytes(text ?? "");
			int ver = 1;
			for (; ver <= 10; ver++)
			{
				int bits = 4 + (ver < 10 ? 8 : 16) + data.Length * 8;
				if (bits <= DataCodewords(ver) * 8) break;
			}
			if (ver > 10) throw new ArgumentException("text too long for the QR code");
			byte[] cw = AddEcc(DataBits(data, ver), ver);
			int size = ver * 4 + 17;
			var m = new bool[size, size];
			var fn = new bool[size, size];
			DrawFunctions(m, fn, ver);
			PlaceData(m, fn, cw);
			// the mask with the lowest penalty
			int best = 0, bestPenalty = int.MaxValue;
			for (int mask = 0; mask < 8; mask++)
			{
				ApplyMask(m, fn, mask);
				DrawFormat(m, fn, mask);
				int p = Penalty(m);
				if (p < bestPenalty) { bestPenalty = p; best = mask; }
				ApplyMask(m, fn, mask);     // undo (XOR)
			}
			ApplyMask(m, fn, best);
			DrawFormat(m, fn, best);
			return m;
		}

		// ---- data -----------------------------------------------------------------------------
		static byte[] DataBits(byte[] data, int ver)
		{
			var bits = new List<bool>();
			Action<int, int> put = (v, n) => { for (int i = n - 1; i >= 0; i--) bits.Add(((v >> i) & 1) != 0); };
			put(4, 4);                                  // byte mode
			put(data.Length, ver < 10 ? 8 : 16);
			foreach (byte b in data) put(b, 8);
			int cap = DataCodewords(ver) * 8;
			put(0, Math.Min(4, cap - bits.Count));      // terminator
			while (bits.Count % 8 != 0) bits.Add(false);
			var outb = new List<byte>();
			for (int i = 0; i < bits.Count; i += 8)
			{
				int v = 0;
				for (int k = 0; k < 8; k++) v = (v << 1) | (bits[i + k] ? 1 : 0);
				outb.Add((byte)v);
			}
			for (int pad = 0; outb.Count < DataCodewords(ver); pad++) outb.Add((byte)(pad % 2 == 0 ? 0xEC : 0x11));
			return outb.ToArray();
		}

		// split into blocks, add Reed-Solomon codewords, interleave
		static byte[] AddEcc(byte[] data, int ver)
		{
			var b = BLOCKS[ver];
			int ec = b[0];
			var blocks = new List<byte[]>();
			int at = 0;
			for (int g = 0; g < 2; g++)
			{
				int count = b[1 + g * 2], len = b[2 + g * 2];
				for (int i = 0; i < count; i++) { var blk = new byte[len]; Array.Copy(data, at, blk, 0, len); at += len; blocks.Add(blk); }
			}
			byte[] div = RsDivisor(ec);
			var eccs = new List<byte[]>();
			foreach (var blk in blocks) eccs.Add(RsRemainder(blk, div));
			var outb = new List<byte>();
			int maxLen = 0;
			foreach (var blk in blocks) maxLen = Math.Max(maxLen, blk.Length);
			for (int i = 0; i < maxLen; i++)
				foreach (var blk in blocks) if (i < blk.Length) outb.Add(blk[i]);
			for (int i = 0; i < ec; i++)
				foreach (var e in eccs) outb.Add(e[i]);
			return outb.ToArray();
		}

		static int GfMul(int x, int y)
		{
			int z = 0;
			for (int i = 7; i >= 0; i--)
			{
				z = (z << 1) ^ ((z >> 7) * 0x11D);
				z ^= ((y >> i) & 1) * x;
			}
			return z & 0xFF;
		}

		static byte[] RsDivisor(int degree)
		{
			var r = new byte[degree];
			r[degree - 1] = 1;
			int root = 1;
			for (int i = 0; i < degree; i++)
			{
				for (int j = 0; j < degree; j++)
				{
					r[j] = (byte)GfMul(r[j], root);
					if (j + 1 < degree) r[j] ^= r[j + 1];
				}
				root = GfMul(root, 0x02);
			}
			return r;
		}

		static byte[] RsRemainder(byte[] data, byte[] div)
		{
			var r = new byte[div.Length];
			foreach (byte b in data)
			{
				int factor = b ^ r[0];
				Array.Copy(r, 1, r, 0, r.Length - 1);
				r[r.Length - 1] = 0;
				for (int i = 0; i < r.Length; i++) r[i] ^= (byte)GfMul(div[i], factor);
			}
			return r;
		}

		// ---- the fixed patterns -----------------------------------------------------------------
		static void Set(bool[,] m, bool[,] fn, int x, int y, bool dark)
		{
			m[y, x] = dark;
			fn[y, x] = true;
		}

		static void DrawFunctions(bool[,] m, bool[,] fn, int ver)
		{
			int size = m.GetLength(0);
			for (int i = 0; i < size; i++) { Set(m, fn, 6, i, i % 2 == 0); Set(m, fn, i, 6, i % 2 == 0); }
			Finder(m, fn, 3, 3);
			Finder(m, fn, size - 4, 3);
			Finder(m, fn, 3, size - 4);
			int[] al = ALIGN[ver];
			int n = al.Length;
			for (int i = 0; i < n; i++)
				for (int j = 0; j < n; j++)
				{
					if ((i == 0 && j == 0) || (i == 0 && j == n - 1) || (i == n - 1 && j == 0)) continue;
					for (int dy = -2; dy <= 2; dy++)
						for (int dx = -2; dx <= 2; dx++)
							Set(m, fn, al[i] + dx, al[j] + dy, Math.Max(Math.Abs(dx), Math.Abs(dy)) != 1);
				}
			DrawFormat(m, fn, 0);       // reserves the format areas
			if (ver >= 7)
			{
				int rem = ver;
				for (int i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
				int bits = (ver << 12) | rem;
				for (int i = 0; i < 18; i++)
				{
					bool bit = ((bits >> i) & 1) != 0;
					int a = size - 11 + i % 3, b = i / 3;
					Set(m, fn, a, b, bit);
					Set(m, fn, b, a, bit);
				}
			}
		}

		static void Finder(bool[,] m, bool[,] fn, int cx, int cy)
		{
			int size = m.GetLength(0);
			for (int dy = -4; dy <= 4; dy++)
				for (int dx = -4; dx <= 4; dx++)
				{
					int x = cx + dx, y = cy + dy;
					if (x < 0 || y < 0 || x >= size || y >= size) continue;
					int d = Math.Max(Math.Abs(dx), Math.Abs(dy));
					Set(m, fn, x, y, d != 2 && d != 4);
				}
		}

		static void DrawFormat(bool[,] m, bool[,] fn, int mask)
		{
			int size = m.GetLength(0);
			int data = (0 << 3) | mask;      // level M = 00
			int rem = data;
			for (int i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
			int bits = ((data << 10) | rem) ^ 0x5412;
			Func<int, bool> bit = i => ((bits >> i) & 1) != 0;
			for (int i = 0; i <= 5; i++) Set(m, fn, 8, i, bit(i));
			Set(m, fn, 8, 7, bit(6));
			Set(m, fn, 8, 8, bit(7));
			Set(m, fn, 7, 8, bit(8));
			for (int i = 9; i < 15; i++) Set(m, fn, 14 - i, 8, bit(i));
			for (int i = 0; i < 8; i++) Set(m, fn, size - 1 - i, 8, bit(i));
			for (int i = 8; i < 15; i++) Set(m, fn, 8, size - 15 + i, bit(i));
			Set(m, fn, 8, size - 8, true);     // the dark module
		}

		// ---- data placement and masks -----------------------------------------------------------
		static void PlaceData(bool[,] m, bool[,] fn, byte[] cw)
		{
			int size = m.GetLength(0), i = 0, total = cw.Length * 8;
			for (int right = size - 1; right >= 1; right -= 2)
			{
				if (right == 6) right = 5;
				for (int vert = 0; vert < size; vert++)
					for (int j = 0; j < 2; j++)
					{
						int x = right - j;
						bool upward = ((right + 1) & 2) == 0;
						int y = upward ? size - 1 - vert : vert;
						if (fn[y, x]) continue;
						if (i < total) { m[y, x] = ((cw[i >> 3] >> (7 - (i & 7))) & 1) != 0; i++; }
					}
			}
		}

		static bool MaskBit(int mask, int x, int y)
		{
			switch (mask)
			{
				case 0: return (x + y) % 2 == 0;
				case 1: return y % 2 == 0;
				case 2: return x % 3 == 0;
				case 3: return (x + y) % 3 == 0;
				case 4: return (x / 3 + y / 2) % 2 == 0;
				case 5: return x * y % 2 + x * y % 3 == 0;
				case 6: return (x * y % 2 + x * y % 3) % 2 == 0;
				default: return ((x + y) % 2 + x * y % 3) % 2 == 0;
			}
		}

		public static void ApplyMask(bool[,] m, bool[,] fn, int mask)
		{
			int size = m.GetLength(0);
			for (int y = 0; y < size; y++)
				for (int x = 0; x < size; x++)
					if (!fn[y, x] && MaskBit(mask, x, y)) m[y, x] = !m[y, x];
		}

		static int Penalty(bool[,] m)
		{
			int size = m.GetLength(0), p = 0, dark = 0;
			for (int pass = 0; pass < 2; pass++)
				for (int a = 0; a < size; a++)
				{
					int run = 1;
					for (int b = 1; b < size; b++)
					{
						bool c = pass == 0 ? m[a, b] : m[b, a], prev = pass == 0 ? m[a, b - 1] : m[b - 1, a];
						if (c == prev) { run++; if (run == 5) p += 3; else if (run > 5) p++; }
						else run = 1;
					}
					// 1:1:3:1:1 finder-like pattern with 4 light modules on one side
					for (int b = 0; b + 10 < size; b++)
					{
						bool f1 = true, f2 = true;
						int[] pat = { 1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0 };
						for (int k = 0; k < 11; k++)
						{
							bool c = pass == 0 ? m[a, b + k] : m[b + k, a];
							if (c != (pat[k] == 1)) f1 = false;
							if (c != (pat[10 - k] == 1)) f2 = false;
						}
						if (f1) p += 40;
						if (f2) p += 40;
					}
				}
			for (int y = 0; y < size - 1; y++)
				for (int x = 0; x < size - 1; x++)
				{
					bool c = m[y, x];
					if (c == m[y, x + 1] && c == m[y + 1, x] && c == m[y + 1, x + 1]) p += 3;
				}
			for (int y = 0; y < size; y++) for (int x = 0; x < size; x++) if (m[y, x]) dark++;
			int total = size * size;
			int k2 = (Math.Abs(dark * 20 - total * 10) + total - 1) / total - 1;
			p += Math.Max(0, k2) * 10;
			return p;
		}

		// rows of "1" and "0" (for the page and the tests)
		public static string[] Rows(bool[,] m)
		{
			int size = m.GetLength(0);
			var rows = new string[size];
			for (int y = 0; y < size; y++)
			{
				var sb = new StringBuilder(size);
				for (int x = 0; x < size; x++) sb.Append(m[y, x] ? '1' : '0');
				rows[y] = sb.ToString();
			}
			return rows;
		}
	}
}
