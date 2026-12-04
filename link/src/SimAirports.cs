// Airports of the sim for the device page, per cell of 1 x 1 degree: /api/apt/<lat>/<lon>
// -> JSON, "" while it is being read, or an error JSON. Used for the helipads, the airports on the
// map, NEAREST and the airport info when the map is tapped. Read once, kept 30 days on disk
// (%LOCALAPPDATA%\VFRaTc-Link\nav\apt_<lat>_<lon>.json).
// { "cell": [lat, lon],
//   "apt": [[ident, name, lat, lon, elevation ft,
//            [[name "08/26", length ft, width ft, hard 0/1, heading, lat, lon], ...],     runways
//            [[type, MHz, name], ...],                                                   frequencies
//            [[lat, lon, heading, length m, width m, type], ...]]] }                    helipads
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace VfrLink
{
	public partial class SimClient
	{
		const int LIST_AIRPORT = 0;
		const uint RECV_AIRPORT_LIST = 18;
		const uint FAC_FREQUENCY = 3, FAC_HELIPAD = 4;
		const uint APT_REQ = 2000000;                     // request ids of the airport cells (above the navigation data)
		const uint DEF_APT_CELL = 5;
		const int APT_INFLIGHT = 40, CELL_MAX_APT = 400;
		static readonly string[] APT_CELL_DEF = {
			"OPEN AIRPORT", "LATITUDE", "LONGITUDE", "ALTITUDE", "NAME", "N_RUNWAYS", "N_FREQUENCIES", "N_HELIPADS",
			"OPEN RUNWAY", "LATITUDE", "LONGITUDE", "HEADING", "LENGTH", "WIDTH", "SURFACE",
			"PRIMARY_NUMBER", "PRIMARY_DESIGNATOR", "SECONDARY_NUMBER", "SECONDARY_DESIGNATOR", "CLOSE RUNWAY",
			"OPEN FREQUENCY", "TYPE", "FREQUENCY", "NAME", "CLOSE FREQUENCY",
			"OPEN HELIPAD", "LATITUDE", "LONGITUDE", "ALTITUDE", "HEADING", "LENGTH", "WIDTH", "SURFACE", "TYPE", "CLOSE HELIPAD",
			"CLOSE AIRPORT",
		};
		// record sizes in the order of the fields above
		const int APT_REC = 68, RWY_REC = 48, FREQ_REC = 72, HELI_REC = 44;
		// hard surfaces: concrete, asphalt, urban, oil treated, steel mats, bituminous, brick, macadam, tarmac
		static readonly HashSet<int> HARD = new HashSet<int> { 0, 4, 10, 15, 16, 17, 18, 19, 23 };

		List<NavPt> navApt = new List<NavPt>();
		List<NavPt> tmpApt;
		Dictionary<long, List<int>> idxApt = new Dictionary<long, List<int>>();

		class AptJob
		{
			public int Lat, Lon, Left;
			public readonly List<string> Out = new List<string>();
		}
		class AptReq
		{
			public AptJob Job; public string Id, Region; public uint SendId; public DateTime At;
			public byte[] Apt; public readonly List<string> Rwy = new List<string>(), Freq = new List<string>(), Heli = new List<string>();
		}
		readonly Queue<AptReq> aptQueue = new Queue<AptReq>();
		readonly Dictionary<uint, AptReq> aptInflight = new Dictionary<uint, AptReq>();
		readonly Dictionary<long, AptJob> aptJobs = new Dictionary<long, AptJob>();
		readonly Dictionary<long, string> aptReady = new Dictionary<long, string>();
		readonly HashSet<long> aptWaiting = new HashSet<long>();
		uint aptNextReq = APT_REQ;
		static readonly bool aptDiag = Environment.GetEnvironmentVariable("BATC_APTDIAG") == "1";
		int aptDiagN;

		public string AptCell(int lat, int lon)
		{
			if (lat < -90 || lat > 89 || lon < -180 || lon > 179) return "{\"error\":\"no such cell\"}";
			long key = CellKey(lat, lon);
			lock (navGate)
			{
				string j;
				if (aptReady.TryGetValue(key, out j)) return j;
				string file = Path.Combine(NavFolder, "apt_" + lat + "_" + lon + ".json");
				try
				{
					var fi = new FileInfo(file);
					if (fi.Exists && fi.Length > 10 && (DateTime.Now - fi.LastWriteTime).TotalDays < NAV_KEEP_DAYS)
					{
						j = File.ReadAllText(file);
						if (aptReady.Count > 200) aptReady.Clear();
						aptReady[key] = j;
						return j;
					}
				}
				catch { }
				if (aptJobs.ContainsKey(key) || aptWaiting.Contains(key)) return "";
				if (!Connected) return "{\"error\":\"" + (Problem.Length > 0 ? Problem : "the simulator is not running") + "\"}";
				navWanted = true;
				if (navListState != 2) { aptWaiting.Add(key); return ""; }
				StartAptCell(lat, lon);
				return "";
			}
		}

		readonly Dictionary<uint, string> aptFieldOf = new Dictionary<uint, string>();

		void AptOpen()
		{
			foreach (var f in APT_CELL_DEF)
			{
				SimConnect_AddToFacilityDefinition(h, DEF_APT_CELL, f);
				uint sid; SimConnect_GetLastSentPacketID(h, out sid);
				aptFieldOf[sid] = f;
			}
		}

		void AptDiagException(IntPtr p)
		{
			if (!aptDiag || aptDiagN++ > 30) return;
			uint ex = (uint)Marshal.ReadInt32(p, 12), sid = (uint)Marshal.ReadInt32(p, 16), idx = (uint)Marshal.ReadInt32(p, 20);
			string f; aptFieldOf.TryGetValue(sid, out f);
			Log("exception code=" + ex + " sendId=" + sid + " index=" + idx + (f != null ? " field " + f : ""));
		}

		void AptClosed()
		{
			foreach (var r in aptInflight.Values) aptQueue.Enqueue(r);
			aptInflight.Clear();
		}

		// a page of the airport world list (the entry size from the packet: it grew with MSFS 2024)
		void AptList(IntPtr p, uint size)
		{
			lock (navGate) AptListLocked(p, size);
		}

		void AptListLocked(IntPtr p, uint size)
		{
			if (navListState != 1) return;
			int n = Marshal.ReadInt32(p, 16), entry = Marshal.ReadInt32(p, 20), outOf = Marshal.ReadInt32(p, 24);
			if (tmpApt == null || n <= 0) return;
			int es = (int)((size - LIST_HEAD) / n);
			if (es < 36) return;
			if (tmpApt.Count == 0 && Environment.GetEnvironmentVariable("BATC_APTDIAG") == "1")
			{
				var hex = new StringBuilder();
				for (int i = 0; i < Math.Min(3 * es, (int)size - LIST_HEAD); i++) hex.Append(Marshal.ReadByte(p, LIST_HEAD + i).ToString("x2")).Append(i % es == es - 1 ? " | " : "");
				Log("airport list: n=" + n + " size=" + size + " es=" + es + " " + hex);
			}
			for (int i = 0; i < n; i++)
			{
				int at = LIST_HEAD + i * es;
				if (at + 36 > size) break;
				var pt = new NavPt
				{
					Id = CStr(p, at, 9), Region = CStr(p, at + 9, 3),
					Lat = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 12)), Lon = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 20)),
				};
				if (pt.Id.Length > 0 && Math.Abs(pt.Lat) <= 90 && Math.Abs(pt.Lon) <= 180) tmpApt.Add(pt);
			}
			if (entry < outOf - 1) return;
			if (--navListsLeft <= 0) ListsDone();
		}

		void StartAptCell(int lat, int lon)
		{
			long key = CellKey(lat, lon);
			if (aptJobs.ContainsKey(key)) return;
			var job = new AptJob { Lat = lat, Lon = lon };
			List<int> c;
			if (idxApt.TryGetValue(key, out c))
				foreach (int i in c.Count > CELL_MAX_APT ? c.GetRange(0, CELL_MAX_APT) : c)
				{
					var a = navApt[i];
					aptQueue.Enqueue(new AptReq { Job = job, Id = a.Id, Region = a.Region });
					job.Left++;
				}
			aptJobs[key] = job;
			if (job.Left == 0) AptFinish(job);
		}

		// in the SimConnect thread (from PumpNav, navGate held)
		bool PumpApt()
		{
			if (aptWaiting.Count > 0 && navListState == 2)
			{
				foreach (var k in aptWaiting) StartAptCell((int)(k / 1000) - 90, (int)(k % 1000) - 180);
				aptWaiting.Clear();
			}
			var now = DateTime.Now;
			List<uint> stale = null;
			foreach (var kv in aptInflight) if ((now - kv.Value.At).TotalSeconds > 20) (stale = stale ?? new List<uint>()).Add(kv.Key);
			if (stale != null) foreach (var k in stale) { var r = aptInflight[k]; aptInflight.Remove(k); AptAnswered(r); }
			int sent = 0;
			while (aptQueue.Count > 0 && aptInflight.Count < APT_INFLIGHT)
			{
				var r = aptQueue.Dequeue();
				uint id = aptNextReq++;
				if (aptNextReq > 0x7FFF0000) aptNextReq = APT_REQ;
				// airports: the plain request (the one with region and type is refused for them)
				int hr = SimConnect_RequestFacilityData(h, DEF_APT_CELL, id, r.Id, "");
				if (hr != 0) { if (aptDiag && aptDiagN++ < 12) Log("apt request " + r.Id + " hr=0x" + hr.ToString("X8")); AptAnswered(r); continue; }
				uint sid; SimConnect_GetLastSentPacketID(h, out sid);
				r.SendId = sid;
				r.At = now;
				aptInflight[id] = r;
				sent++;
			}
			return sent > 0;
		}

		void AptData(IntPtr p, uint size)
		{
			lock (navGate)
			{
				AptReq r;
				if (!aptInflight.TryGetValue((uint)Marshal.ReadInt32(p, 12), out r)) return;
				uint type = (uint)Marshal.ReadInt32(p, 24);
				const int D = 40;
				if (aptDiag && aptDiagN++ < 12) Log("apt data " + r.Id + " type=" + type + " size=" + size);
				var c = CultureInfo.InvariantCulture;
				Func<int, double> f64 = o => BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, D + o));
				Func<int, float> f32 = o => BitConverter.Int32BitsToSingle(Marshal.ReadInt32(p, D + o));
				Func<int, int> i32 = o => Marshal.ReadInt32(p, D + o);
				Func<double, string, string> num = (v, fmt) => (double.IsNaN(v) || double.IsInfinity(v) ? 0 : v).ToString(fmt, c);
				if (type == FAC_AIRPORT && size >= D + APT_REC)
				{
					r.Apt = new byte[APT_REC];
					Marshal.Copy(p + D, r.Apt, 0, APT_REC);
				}
				else if (type == FAC_RUNWAY && size >= D + RWY_REC)
				{
					string name = RwyName(i32(32), i32(36)) + "/" + RwyName(i32(40), i32(44));
					r.Rwy.Add("[" + Js(name) + "," + num(f32(20) * 3.28084, "F0") + "," + num(f32(24) * 3.28084, "F0") + "," + (HARD.Contains(i32(28)) ? 1 : 0) + "," +
						num(f32(16), "F1") + "," + num(f64(0), "F5") + "," + num(f64(8), "F5") + "]");
				}
				else if (type == FAC_FREQUENCY && size >= D + FREQ_REC)
				{
					double mhz = i32(4) / 1e6;
					if (mhz > 100 && mhz < 140) r.Freq.Add("[" + i32(0) + "," + mhz.ToString("F3", c) + "," + JsU(Utf8(p, D + 8, 64)) + "]");
				}
				else if (type == FAC_HELIPAD && size >= D + HELI_REC)
				{
					r.Heli.Add("[" + num(f64(0), "F5") + "," + num(f64(8), "F5") + "," + num(f32(24), "F0") + "," + num(f32(28), "F0") + "," + num(f32(32), "F0") + "," + i32(40) + "]");
				}
			}
		}

		// a C string of the sim in UTF-8 (names with umlauts), and a text as JSON
		static string Utf8(IntPtr p, int at, int len)
		{
			var b = new byte[len];
			Marshal.Copy(p + at, b, 0, len);
			int z = Array.IndexOf(b, (byte)0);
			return Encoding.UTF8.GetString(b, 0, z < 0 ? len : z);
		}
		static string JsU(string s) { return System.Text.Json.JsonSerializer.Serialize((s ?? "").Trim()); }

		// runway number + designator -> "08L" ("" for none)
		static string RwyName(int number, int designator)
		{
			if (number <= 0 || number > 36) return number == 0 ? "" : "?";
			string d = designator == 1 ? "L" : designator == 2 ? "R" : designator == 3 ? "C" : designator == 4 ? "W" : designator == 5 ? "A" : designator == 6 ? "B" : "";
			return number.ToString("00") + d;
		}

		void AptEnd(uint req)
		{
			lock (navGate)
			{
				AptReq r;
				if (!aptInflight.TryGetValue(req, out r)) return;
				aptInflight.Remove(req);
				AptAnswered(r);
			}
		}

		bool AptException(uint sendId)
		{
			lock (navGate)
			{
				foreach (var kv in aptInflight)
				{
					if (kv.Value.SendId != sendId) continue;
					if (aptDiag && aptDiagN++ < 12) Log("apt exception " + kv.Value.Id);
					aptInflight.Remove(kv.Key);
					AptAnswered(kv.Value);
					return true;
				}
			}
			return false;
		}

		void AptAnswered(AptReq r)
		{
			if (r.Apt != null)
			{
				var c = CultureInfo.InvariantCulture;
				double lat = BitConverter.ToDouble(r.Apt, 0), lon = BitConverter.ToDouble(r.Apt, 8), alt = BitConverter.ToDouble(r.Apt, 16);
				int z = Array.IndexOf(r.Apt, (byte)0, 24, 32);
				string name = Encoding.UTF8.GetString(r.Apt, 24, (z < 0 ? 56 : z) - 24);
				if (Math.Abs(lat) <= 90 && Math.Abs(lon) <= 180 && !(lat == 0 && lon == 0))
					r.Job.Out.Add("[" + Js(r.Id) + "," + JsU(name) + "," + lat.ToString("F5", c) + "," + lon.ToString("F5", c) + "," +
						(double.IsNaN(alt) ? 0 : alt * 3.28084).ToString("F0", c) + ",[" + string.Join(",", r.Rwy) + "],[" + string.Join(",", r.Freq) + "],[" + string.Join(",", r.Heli) + "]]");
			}
			if (--r.Job.Left <= 0) AptFinish(r.Job);
		}

		void AptFinish(AptJob job)
		{
			long key = CellKey(job.Lat, job.Lon);
			if (!aptJobs.Remove(key)) return;
			string json = "{\"cell\":[" + job.Lat + "," + job.Lon + "],\"apt\":[" + string.Join(",", job.Out) + "]}";
			aptReady[key] = json;
			try
			{
				Directory.CreateDirectory(NavFolder);
				File.WriteAllText(Path.Combine(NavFolder, "apt_" + job.Lat + "_" + job.Lon + ".json"), json);
			}
			catch { }
		}
	}
}
