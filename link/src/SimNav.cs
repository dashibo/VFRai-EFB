// The sim's navigation data for the IFR charts of the device page (VFRaTc Link):
// waypoints, VORs and NDBs of the world (SimConnect_RequestAllFacilities) and the airways through
// each waypoint (facility data WAYPOINT with its ROUTE children: name, VICTOR / JET / BOTH, next
// point, minimum altitude). The same data the aircraft's FMS uses in the sim.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace VfrLink
{
	public partial class SimClient
	{
		[DllImport(DLL)] static extern int SimConnect_RequestAllFacilities(IntPtr h, int type, uint req);
		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_RequestFacilityData_EX1(IntPtr h, uint def, uint req, string icao, string region, byte type);

		const int LIST_WAYPOINT = 1, LIST_NDB = 2, LIST_VOR = 3;
		const uint RECV_VOR_LIST = 19, RECV_NDB_LIST = 20, RECV_WAYPOINT_LIST = 21;
		const uint FAC_VOR = 19, FAC_NDB = 20, FAC_WAYPOINT = 21, FAC_ROUTE = 22;
		const int LIST_HEAD = 28, WPT_SIZE = 40, NDB_SIZE = 44, VOR_SIZE = 80;

		static string CStr(IntPtr p, int at, int len)
		{
			var b = new byte[len];
			Marshal.Copy(p + at, b, 0, len);
			int n = Array.IndexOf(b, (byte)0);
			return Encoding.ASCII.GetString(b, 0, n < 0 ? len : n);
		}

		// diagnosis (VFRaTc-Link.exe --navdiag FILE): the world lists (count, time) and the airways
		// of the waypoints around Innsbruck - with an own, read-only connection
		public static void NavDiag(string file, int lat0 = 47, int lon0 = 11)
		{
			var o = new StringBuilder();
			Action<string> w = s => { o.AppendLine(DateTime.Now.ToString("HH:mm:ss.fff") + " " + s); File.WriteAllText(file, o.ToString()); };
			try
			{
				IntPtr d;
				if (SimConnect_Open(out d, "VFRaTc Link navdiag", IntPtr.Zero, 0, IntPtr.Zero, 0) != 0 || d == IntPtr.Zero) { w("sim not running"); return; }
				// waypoint with its routes
				const uint DEF_WPT = 11, DEF_VOR = 12;
				foreach (var f in new[] { "OPEN WAYPOINT", "N_ROUTES", "OPEN ROUTE", "NAME", "TYPE", "NEXT_ICAO", "NEXT_LATITUDE", "NEXT_LONGITUDE", "NEXT_ALTITUDE", "CLOSE ROUTE", "CLOSE WAYPOINT" })
					SimConnect_AddToFacilityDefinition(d, DEF_WPT, f);
				foreach (var f in new[] { "OPEN VOR", "TYPE", "NAME", "CLOSE VOR" })
					SimConnect_AddToFacilityDefinition(d, DEF_VOR, f);
				var sw = Stopwatch.StartNew();
				SimConnect_RequestAllFacilities(d, LIST_WAYPOINT, 1);
				SimConnect_RequestAllFacilities(d, LIST_VOR, 2);
				SimConnect_RequestAllFacilities(d, LIST_NDB, 3);
				var near = new List<string[]>();          // ident, region near Innsbruck
				var vors = new List<string[]>(); var ndbsNear = new List<string[]>();
				var count = new Dictionary<uint, int>(); var pages = new Dictionary<uint, string>();
				int listsDone = 0, routesAsked = 0, routesDone = 0, segs = 0;
				var until = DateTime.Now.AddSeconds(120);
				bool asked = false;
				while (DateTime.Now < until)
				{
					IntPtr p; uint size;
					if (SimConnect_GetNextDispatch(d, out p, out size) != 0 || p == IntPtr.Zero)
					{
						if (listsDone == 3 && !asked)
						{
							asked = true;
							w("lists done in " + sw.ElapsedMilliseconds + " ms: waypoints " + Get(count, RECV_WAYPOINT_LIST) + ", VOR " + Get(count, RECV_VOR_LIST) + ", NDB " + Get(count, RECV_NDB_LIST) + " (pages " + string.Join(", ", pages.Values) + ")");
							w("near Innsbruck (47-48 N, 11-12 E): " + near.Count + " waypoints, " + vors.Count + " VOR - asking up to 400 waypoints for routes");
							sw.Restart();
							uint req = 1000;
							foreach (var n in near) { if (routesAsked >= 400) break; SimConnect_RequestFacilityData_EX1(d, DEF_WPT, req++, n[0], n[1], (byte)'W'); routesAsked++; }
							foreach (var v in vors) SimConnect_RequestFacilityData_EX1(d, DEF_VOR, 900, v[0], v[1], (byte)'V');
							// the airways at the VORs and NDBs of the cell: the waypoint definition, type V / N
							foreach (var v in vors) { SimConnect_RequestFacilityData_EX1(d, DEF_WPT, req++, v[0], v[1], (byte)'V'); routesAsked++; }
							foreach (var v in ndbsNear) { SimConnect_RequestFacilityData_EX1(d, DEF_WPT, req++, v[0], v[1], (byte)'N'); routesAsked++; }
							// and the big VOR of the area as a waypoint (in case VORs are listed as waypoints too)
							foreach (var v in vors) { SimConnect_RequestFacilityData_EX1(d, DEF_WPT, req++, v[0], v[1], (byte)'W'); routesAsked++; }
						}
						if (asked && routesDone >= routesAsked) break;
						Thread.Sleep(5);
						continue;
					}
					uint id = (uint)Marshal.ReadInt32(p, 8);
					if (id == RECV_WAYPOINT_LIST || id == RECV_VOR_LIST || id == RECV_NDB_LIST)
					{
						int n = Marshal.ReadInt32(p, 16), entry = Marshal.ReadInt32(p, 20), outOf = Marshal.ReadInt32(p, 24);
						int es = id == RECV_WAYPOINT_LIST ? WPT_SIZE : id == RECV_NDB_LIST ? NDB_SIZE : VOR_SIZE;
						count[id] = Get(count, id) + n;
						pages[id] = id + ":" + outOf;
						for (int i = 0; i < n; i++)
						{
							int at = LIST_HEAD + i * es;
							if (at + es > size) break;
							string ident = CStr(p, at, 9), region = CStr(p, at + 9, 3);
							double lat = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 12)), lon = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 20));
							if (lat >= lat0 && lat < lat0 + 1 && lon >= lon0 && lon < lon0 + 1)
							{
								if (id == RECV_WAYPOINT_LIST) near.Add(new[] { ident, region });
								if (id == RECV_VOR_LIST)
								{
									uint flags = (uint)Marshal.ReadInt32(p, at + 44), freq = (uint)Marshal.ReadInt32(p, at + 40);
									vors.Add(new[] { ident, region });
									w("VOR list: " + ident + " " + region + " " + lat.ToString("F4") + " " + lon.ToString("F4") + " freq " + freq + " flags " + flags);
								}
								if (id == RECV_NDB_LIST) { ndbsNear.Add(new[] { ident, region }); w("NDB list: " + ident + " " + region + " freq " + (uint)Marshal.ReadInt32(p, at + 40)); }
							}
						}
						if (entry == outOf - 1) listsDone++;
					}
					else if (id == RECV_FACILITY_DATA)
					{
						uint req = (uint)Marshal.ReadInt32(p, 12), type = (uint)Marshal.ReadInt32(p, 24);
						if (type == FAC_ROUTE && segs < 12)
						{
							string name = CStr(p, 40, 32), next = CStr(p, 76, 8);
							int rtype = Marshal.ReadInt32(p, 72);
							double nlat = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, 84)), nlon = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, 92));
							float alt = BitConverter.Int32BitsToSingle(Marshal.ReadInt32(p, 100));
							w("route req " + req + ": " + name + " type " + rtype + " -> " + next + " " + nlat.ToString("F4") + " " + nlon.ToString("F4") + " min alt " + alt + " m (size " + size + ")");
						}
						if (type == FAC_ROUTE) segs++;
						if (type == FAC_VOR) w("VOR data: type " + Marshal.ReadInt32(p, 40) + " name " + CStr(p, 44, 64));
					}
					else if (id == RECV_FACILITY_DATA_END)
					{
						if (Marshal.ReadInt32(p, 12) >= 1000) routesDone++;
					}
					else if (id == RECV_EXCEPTION) { if (routesDone < routesAsked) routesDone++; }
				}
				w("routes: " + routesDone + " of " + routesAsked + " waypoints answered, " + segs + " route records, " + sw.ElapsedMilliseconds + " ms");
				SimConnect_Close(d);
			}
			catch (Exception e) { w("error: " + e); }
		}

		static int Get(Dictionary<uint, int> d, uint k) { int v; return d.TryGetValue(k, out v) ? v : 0; }

		// ---- the IFR data for the device page: cells of 1 x 1 degree --------------------------------
		// /api/nav/<lat>/<lon> -> NavCell: JSON of the cell, "" while it loads, or an error JSON.
		// { "cell": [lat, lon],
		//   "vor": [[ident, name, MHz, lat, lon, type (0 unknown, 1 terminal, 2 low, 3 high)]],
		//   "ndb": [[ident, kHz, lat, lon]],
		//   "awy": [[name, type (1 victor / low, 2 jet / high, 3 both), from, lat, lon, to, lat, lon, min ft]] }
		// The airways of a cell are the ones that start at its waypoints (the leg to the next point).
		const uint NAV_REQ = 1000000;                     // request ids of the navigation data (airports: below)
		const uint DEF_NAV_WPT = 3, DEF_NAV_VOR = 4;
		const int NAV_INFLIGHT = 100, CELL_MAX_WPT = 2500, NAV_KEEP_DAYS = 30, NAV_MEMORY = 300;
		static readonly string[] NAV_WPT_DEF = { "OPEN WAYPOINT", "N_ROUTES", "OPEN ROUTE", "NAME", "TYPE", "NEXT_ICAO", "NEXT_LATITUDE", "NEXT_LONGITUDE", "NEXT_ALTITUDE", "CLOSE ROUTE", "CLOSE WAYPOINT" };
		static readonly string[] NAV_VOR_DEF = { "OPEN VOR", "TYPE", "NAME", "CLOSE VOR" };

		struct NavPt { public string Id, Region; public double Lat, Lon; public uint Freq, Flags; }

		class NavJob
		{
			public int Lat, Lon, Left;
			public readonly List<string> Awy = new List<string>();
			public readonly HashSet<string> AwyKeys = new HashSet<string>();
			public readonly Dictionary<string, Tuple<int, string>> VorInfo = new Dictionary<string, Tuple<int, string>>();
			public List<int> Vors = new List<int>(), Ndbs = new List<int>();
		}

		// Kind: the facility type (W waypoint, V VOR, N NDB); Def: what is asked (airways, or the VOR's type and name)
		class NavReq { public NavJob Job; public char Kind; public uint Def = DEF_NAV_WPT; public string Id, Region; public double Lat, Lon; public uint SendId; public DateTime At; }

		public static string NavFolder
		{
			get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VFRaTc-Link", "nav"); }
		}

		readonly object navGate = new object();
		List<NavPt> navWpt = new List<NavPt>(), navVor = new List<NavPt>(), navNdb = new List<NavPt>();
		List<NavPt> tmpWpt, tmpVor, tmpNdb;
		Dictionary<long, List<int>> idxWpt = new Dictionary<long, List<int>>(), idxVor = new Dictionary<long, List<int>>(), idxNdb = new Dictionary<long, List<int>>();
		int navListState;                 // 0 not asked, 1 asked, 2 there
		int navListsLeft;
		DateTime navListsAt;
		bool navWanted;
		readonly HashSet<long> navWaiting = new HashSet<long>();      // cells asked before the lists were there
		readonly Queue<NavReq> navQueue = new Queue<NavReq>();
		readonly Dictionary<uint, NavReq> navInflight = new Dictionary<uint, NavReq>();
		uint navNextReq = NAV_REQ;
		readonly Dictionary<long, NavJob> navJobs = new Dictionary<long, NavJob>();
		readonly Dictionary<long, string> navReady = new Dictionary<long, string>();
		readonly LinkedList<long> navOrder = new LinkedList<long>();

		static long CellKey(int lat, int lon) { return (long)(lat + 90) * 1000 + (lon + 180); }
		static long CellOf(double lat, double lon) { return CellKey((int)Math.Floor(lat), (int)Math.Floor(lon)); }

		// the cell for the device page
		public string NavCell(int lat, int lon)
		{
			if (lat < -90 || lat > 89 || lon < -180 || lon > 179) return "{\"error\":\"no such cell\"}";
			long key = CellKey(lat, lon);
			lock (navGate)
			{
				string j;
				if (navReady.TryGetValue(key, out j)) return j;
				string file = Path.Combine(NavFolder, lat + "_" + lon + ".json");
				try
				{
					var fi = new FileInfo(file);
					if (fi.Exists && fi.Length > 10 && (DateTime.Now - fi.LastWriteTime).TotalDays < NAV_KEEP_DAYS)
					{
						j = File.ReadAllText(file);
						Keep(key, j);
						return j;
					}
				}
				catch { /* read it from the sim again */ }
				if (navJobs.ContainsKey(key) || navWaiting.Contains(key)) return "";
				if (!Connected) return "{\"error\":\"" + (Problem.Length > 0 ? Problem : "the simulator is not running") + "\"}";
				navWanted = true;
				if (navListState != 2) { navWaiting.Add(key); return ""; }
				StartCell(lat, lon);
				return "";
			}
		}

		void Keep(long key, string json)
		{
			navReady[key] = json;
			navOrder.Remove(key);
			navOrder.AddLast(key);
			while (navOrder.Count > NAV_MEMORY) { navReady.Remove(navOrder.First.Value); navOrder.RemoveFirst(); }
		}

		void NavOpen()
		{
			foreach (var f in NAV_WPT_DEF) SimConnect_AddToFacilityDefinition(h, DEF_NAV_WPT, f);
			foreach (var f in NAV_VOR_DEF) SimConnect_AddToFacilityDefinition(h, DEF_NAV_VOR, f);
			AptOpen();
		}

		void NavClosed()
		{
			lock (navGate)
			{
				// what was on its way is asked again with the next connection
				foreach (var r in navInflight.Values) navQueue.Enqueue(r);
				navInflight.Clear();
				AptClosed();
				if (navListState == 1) navListState = 0;
			}
		}

		// in the SimConnect thread: the lists, then the waiting requests (at most NAV_INFLIGHT at a time)
		bool PumpNav()
		{
			lock (navGate)
			{
				if (h == IntPtr.Zero || !navWanted) return false;
				if (navListState == 1 && (DateTime.Now - navListsAt).TotalSeconds > 90) navListState = 0;     // no answer: again
				if (navListState == 0)
				{
					navListState = 1;
					navListsAt = DateTime.Now;
					navListsLeft = 4;
					tmpWpt = new List<NavPt>(260000); tmpVor = new List<NavPt>(10000); tmpNdb = new List<NavPt>(4000); tmpApt = new List<NavPt>(45000);
					SimConnect_RequestAllFacilities(h, LIST_WAYPOINT, NAV_REQ - 1);
					SimConnect_RequestAllFacilities(h, LIST_VOR, NAV_REQ - 2);
					SimConnect_RequestAllFacilities(h, LIST_NDB, NAV_REQ - 3);
					SimConnect_RequestAllFacilities(h, LIST_AIRPORT, NAV_REQ - 4);
					return true;
				}
				if (navListState != 2) return false;
				bool aptSent = PumpApt();
				if (navWaiting.Count > 0)
				{
					foreach (var k in navWaiting) StartCell((int)(k / 1000) - 90, (int)(k % 1000) - 180);
					navWaiting.Clear();
				}
				// a request without an answer for 20 s counts as answered (nothing hangs)
				var now = DateTime.Now;
				List<uint> stale = null;
				foreach (var kv in navInflight) if ((now - kv.Value.At).TotalSeconds > 20) (stale = stale ?? new List<uint>()).Add(kv.Key);
				if (stale != null) foreach (var k in stale) { var r = navInflight[k]; navInflight.Remove(k); Answered(r.Job); }
				int sent = 0;
				while (navQueue.Count > 0 && navInflight.Count < NAV_INFLIGHT)
				{
					var r = navQueue.Dequeue();
					uint id = navNextReq++;
					if (navNextReq >= APT_REQ) navNextReq = NAV_REQ;
					if (SimConnect_RequestFacilityData_EX1(h, r.Def, id, r.Id, r.Region, (byte)r.Kind) != 0) { Answered(r.Job); continue; }
					uint sid; SimConnect_GetLastSentPacketID(h, out sid);
					r.SendId = sid;
					r.At = now;
					navInflight[id] = r;
					sent++;
				}
				return sent > 0 || aptSent;
			}
		}

		// a page of a world list (waypoints, VORs, NDBs)
		void NavList(IntPtr p, uint size, uint id)
		{
			lock (navGate)
			{
				if (navListState != 1) return;
				int n = Marshal.ReadInt32(p, 16), entry = Marshal.ReadInt32(p, 20), outOf = Marshal.ReadInt32(p, 24);
				int es = id == RECV_WAYPOINT_LIST ? WPT_SIZE : id == RECV_NDB_LIST ? NDB_SIZE : VOR_SIZE;
				var list = id == RECV_WAYPOINT_LIST ? tmpWpt : id == RECV_NDB_LIST ? tmpNdb : tmpVor;
				for (int i = 0; i < n; i++)
				{
					int at = LIST_HEAD + i * es;
					if (at + es > size) break;
					var pt = new NavPt
					{
						Id = CStr(p, at, 9), Region = CStr(p, at + 9, 3),
						Lat = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 12)), Lon = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, at + 20)),
					};
					if (id != RECV_WAYPOINT_LIST) pt.Freq = (uint)Marshal.ReadInt32(p, at + 40);
					if (id == RECV_VOR_LIST) pt.Flags = (uint)Marshal.ReadInt32(p, at + 44);
					if (pt.Id.Length > 0 && Math.Abs(pt.Lat) <= 90 && Math.Abs(pt.Lon) <= 180) list.Add(pt);
				}
				if (entry < outOf - 1) return;
				if (--navListsLeft > 0) return;
				ListsDone();
			}
		}

		// all four world lists are there (navGate held)
		void ListsDone()
		{
			navWpt = tmpWpt ?? navWpt; navVor = tmpVor ?? navVor; navNdb = tmpNdb ?? navNdb; navApt = tmpApt ?? navApt;
			idxWpt = Index(navWpt); idxVor = Index(navVor); idxNdb = Index(navNdb); idxApt = Index(navApt);
			tmpWpt = tmpVor = tmpNdb = tmpApt = null;
			navListState = 2;
			Log("navigation data of the sim: " + navWpt.Count + " waypoints, " + navVor.Count + " VOR, " + navNdb.Count + " NDB, " + navApt.Count + " airports");
		}

		static Dictionary<long, List<int>> Index(List<NavPt> l)
		{
			var d = new Dictionary<long, List<int>>();
			for (int i = 0; i < l.Count; i++)
			{
				long k = CellOf(l[i].Lat, l[i].Lon);
				List<int> c;
				if (!d.TryGetValue(k, out c)) d[k] = c = new List<int>();
				c.Add(i);
			}
			return d;
		}

		void StartCell(int lat, int lon)
		{
			long key = CellKey(lat, lon);
			if (navJobs.ContainsKey(key)) return;
			var job = new NavJob { Lat = lat, Lon = lon };
			List<int> c;
			if (idxWpt.TryGetValue(key, out c))
				foreach (int i in c.Count > CELL_MAX_WPT ? c.GetRange(0, CELL_MAX_WPT) : c)
				{
					var w = navWpt[i];
					navQueue.Enqueue(new NavReq { Job = job, Kind = 'W', Id = w.Id, Region = w.Region, Lat = w.Lat, Lon = w.Lon });
					job.Left++;
				}
			if (idxVor.TryGetValue(key, out c))
				foreach (int i in c)
				{
					var v = navVor[i];
					if ((v.Flags & 0x2) != 0 && (v.Flags & 0x1) == 0) continue;       // a localizer only
					job.Vors.Add(i);
					// its type and name, and the airways that start at it (a VOR carries its own)
					navQueue.Enqueue(new NavReq { Job = job, Kind = 'V', Def = DEF_NAV_VOR, Id = v.Id, Region = v.Region, Lat = v.Lat, Lon = v.Lon });
					navQueue.Enqueue(new NavReq { Job = job, Kind = 'V', Def = DEF_NAV_WPT, Id = v.Id, Region = v.Region, Lat = v.Lat, Lon = v.Lon });
					job.Left += 2;
				}
			if (idxNdb.TryGetValue(key, out c))
				foreach (int i in c)
				{
					var nd = navNdb[i];
					job.Ndbs.Add(i);
					navQueue.Enqueue(new NavReq { Job = job, Kind = 'N', Def = DEF_NAV_WPT, Id = nd.Id, Region = nd.Region, Lat = nd.Lat, Lon = nd.Lon });
					job.Left++;
				}
			navJobs[key] = job;
			if (job.Left == 0) Finish(job);
		}

		void NavData(IntPtr p, uint size)
		{
			lock (navGate)
			{
				NavReq r;
				if (!navInflight.TryGetValue((uint)Marshal.ReadInt32(p, 12), out r)) return;
				uint type = (uint)Marshal.ReadInt32(p, 24);
				if (type == FAC_ROUTE && size >= 104)
				{
					string name = CStr(p, 40, 32), next = CStr(p, 76, 8);
					int rtype = Marshal.ReadInt32(p, 72);
					double nlat = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, 84)), nlon = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(p, 92));
					float alt = BitConverter.Int32BitsToSingle(Marshal.ReadInt32(p, 100));
					if (next.Length == 0 || (nlat == 0 && nlon == 0) || name.Length == 0) return;      // the end of the airway
					if (!r.Job.AwyKeys.Add(name + "|" + r.Id + "|" + next)) return;
					var c = System.Globalization.CultureInfo.InvariantCulture;
					double ft = float.IsNaN(alt) || float.IsInfinity(alt) ? 0 : Math.Max(0, Math.Round(alt * 3.28084 / 100) * 100);
					r.Job.Awy.Add("[" + Js(name) + "," + rtype + "," + Js(r.Id) + "," + r.Lat.ToString("F5", c) + "," + r.Lon.ToString("F5", c) + "," +
						Js(next) + "," + nlat.ToString("F5", c) + "," + nlon.ToString("F5", c) + "," + ft.ToString("F0", c) + "]");
				}
				else if (type == FAC_VOR && size >= 40 + 4 + 64)
				{
					r.Job.VorInfo[r.Id + "|" + r.Region] = Tuple.Create(Marshal.ReadInt32(p, 40), CStr(p, 44, 64));
				}
			}
		}

		void NavEnd(uint req)
		{
			lock (navGate)
			{
				NavReq r;
				if (!navInflight.TryGetValue(req, out r)) return;
				navInflight.Remove(req);
				Answered(r.Job);
			}
		}

		// an exception of one of our requests (an unknown waypoint): counts as answered
		bool NavException(uint sendId)
		{
			lock (navGate)
			{
				foreach (var kv in navInflight)
				{
					if (kv.Value.SendId != sendId) continue;
					navInflight.Remove(kv.Key);
					Answered(kv.Value.Job);
					return true;
				}
			}
			return false;
		}

		void Answered(NavJob job)
		{
			if (--job.Left <= 0) Finish(job);
		}

		void Finish(NavJob job)
		{
			long key = CellKey(job.Lat, job.Lon);
			if (!navJobs.Remove(key)) return;
			var c = System.Globalization.CultureInfo.InvariantCulture;
			var sb = new StringBuilder(4096 + job.Awy.Count * 90);
			sb.Append("{\"cell\":[").Append(job.Lat).Append(',').Append(job.Lon).Append("],\"vor\":[");
			bool first = true;
			foreach (int i in job.Vors)
			{
				var v = navVor[i];
				Tuple<int, string> info;
				int type = job.VorInfo.TryGetValue(v.Id + "|" + v.Region, out info) ? info.Item1 : 0;
				if (type == 4 || type == 5) continue;            // ILS / localizer, test transmitter
				if (!first) sb.Append(',');
				first = false;
				sb.Append('[').Append(Js(v.Id)).Append(',').Append(Js(info != null ? info.Item2 : "")).Append(',').Append((v.Freq / 1e6).ToString("F2", c)).Append(',')
					.Append(v.Lat.ToString("F5", c)).Append(',').Append(v.Lon.ToString("F5", c)).Append(',').Append(type).Append(']');
			}
			sb.Append("],\"ndb\":[");
			first = true;
			foreach (int i in job.Ndbs)
			{
				var n = navNdb[i];
				if (!first) sb.Append(',');
				first = false;
				sb.Append('[').Append(Js(n.Id)).Append(',').Append(Math.Round(n.Freq / 1000.0).ToString("F0", c)).Append(',')
					.Append(n.Lat.ToString("F5", c)).Append(',').Append(n.Lon.ToString("F5", c)).Append(']');
			}
			sb.Append("],\"awy\":[").Append(string.Join(",", job.Awy)).Append("]}");
			string json = sb.ToString();
			Keep(key, json);
			try
			{
				Directory.CreateDirectory(NavFolder);
				File.WriteAllText(Path.Combine(NavFolder, job.Lat + "_" + job.Lon + ".json"), json);
			}
			catch { /* kept in memory anyway */ }
		}

		// a JSON string of ASCII letters (idents and names of the navigation data)
		static string Js(string s)
		{
			var b = new StringBuilder("\"");
			foreach (char ch in s ?? "") if (ch >= 32 && ch < 127 && ch != '"' && ch != '\\') b.Append(ch);
			return b.Append('"').ToString();
		}
	}
}
