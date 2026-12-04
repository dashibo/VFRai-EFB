// The sim for VFRaTc Link, over SimConnect (SimConnect.dll of the SDK next to the .exe,
// called directly - the SDK's .NET wrapper is for the old .NET Framework only):
//   - the own aircraft once a second (what the MAP and TAXI pages read)
//   - the layout of an airport on request (runways, taxi points, paths, names, parking),
//     the same fields and the same JSON as the BATCtoEFB airport module, one airport at a time
// Nothing runs in the sim itself: no gauge, no WASM, no CommBus.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace VfrLink
{
	public class SimData
	{
		public double Lat, Lon, Gs, Alt, Vs, Hdg, Trk, WindDir, WindKt, FuelLb, FlowPph, Zulu;
		public bool OnGround;
		public DateTime At;
	}

	public partial class SimClient
	{
		// ---- SimConnect ------------------------------------------------------------------------------
		const string DLL = "SimConnect.dll";
		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_Open(out IntPtr h, string name, IntPtr hwnd, uint userEvent, IntPtr hEvent, uint configIndex);
		[DllImport(DLL)] static extern int SimConnect_Close(IntPtr h);
		[DllImport(DLL)] static extern int SimConnect_GetNextDispatch(IntPtr h, out IntPtr data, out uint size);
		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_AddToDataDefinition(IntPtr h, uint def, string datum, string units, int type, float epsilon, uint datumId);
		[DllImport(DLL)] static extern int SimConnect_RequestDataOnSimObject(IntPtr h, uint req, uint def, uint obj, int period, uint flags, uint origin, uint interval, uint limit);
		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_AddToFacilityDefinition(IntPtr h, uint def, string field);
		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_RequestFacilityData(IntPtr h, uint def, uint req, string icao, string region);
		[DllImport(DLL)] static extern int SimConnect_GetLastSentPacketID(IntPtr h, out uint id);

		const uint UNUSED = 0xFFFFFFFF;
		const int FLOAT64 = 4, PERIOD_SECOND = 4;
		const uint RECV_EXCEPTION = 1, RECV_OPEN = 2, RECV_QUIT = 3, RECV_SIMOBJECT_DATA = 8, RECV_FACILITY_DATA = 28, RECV_FACILITY_DATA_END = 29;
		const uint FAC_AIRPORT = 0, FAC_RUNWAY = 1, FAC_TAXI_POINT = 14, FAC_TAXI_PARKING = 15, FAC_TAXI_PATH = 16, FAC_TAXI_NAME = 17;
		const uint DEF_AIRCRAFT = 1, DEF_AIRPORT = 2, REQ_AIRCRAFT = 1;
		const int MAX_ITEMS = 200000;

		static readonly string[] AIRCRAFT = {
			"PLANE LATITUDE|degrees", "PLANE LONGITUDE|degrees", "GROUND VELOCITY|knots", "INDICATED ALTITUDE|feet",
			"VERTICAL SPEED|feet per minute", "PLANE HEADING DEGREES TRUE|degrees", "GPS GROUND TRUE TRACK|degrees",
			"AMBIENT WIND DIRECTION|degrees", "AMBIENT WIND VELOCITY|knots", "FUEL TOTAL QUANTITY WEIGHT|pounds",
			"ENG FUEL FLOW PPH:1|pounds per hour", "ENG FUEL FLOW PPH:2|pounds per hour", "ENG FUEL FLOW PPH:3|pounds per hour",
			"ENG FUEL FLOW PPH:4|pounds per hour", "NUMBER OF ENGINES|number", "ZULU TIME|seconds", "SIM ON GROUND|bool",
		};

		// the order here is the order of the fields in the records read below (as in BatcAirport.cpp)
		static readonly string[] AIRPORT = {
			"OPEN AIRPORT", "LATITUDE", "LONGITUDE", "ALTITUDE", "NAME",
			"N_RUNWAYS", "N_TAXI_POINTS", "N_TAXI_PARKINGS", "N_TAXI_PATHS", "N_TAXI_NAMES",
			"OPEN RUNWAY", "LATITUDE", "LONGITUDE", "ALTITUDE", "HEADING", "LENGTH", "WIDTH",
			"PRIMARY_NUMBER", "PRIMARY_DESIGNATOR", "SECONDARY_NUMBER", "SECONDARY_DESIGNATOR", "CLOSE RUNWAY",
			"OPEN TAXI_POINT", "TYPE", "ORIENTATION", "BIAS_X", "BIAS_Z", "CLOSE TAXI_POINT",
			"OPEN TAXI_PARKING", "TYPE", "NAME", "NUMBER", "HEADING", "RADIUS", "BIAS_X", "BIAS_Z", "CLOSE TAXI_PARKING",
			"OPEN TAXI_PATH", "TYPE", "WIDTH", "RUNWAY_NUMBER", "RUNWAY_DESIGNATOR", "START", "END", "NAME_INDEX", "CLOSE TAXI_PATH",
			"OPEN TAXI_NAME", "NAME", "CLOSE TAXI_NAME",
			"CLOSE AIRPORT",
		};

		static SimClient()
		{
			// SimConnect.dll next to the .exe (or in a "simconnect" folder there)
			NativeLibrary.SetDllImportResolver(typeof(SimClient).Assembly, (name, asm, path) =>
			{
				if (name != DLL) return IntPtr.Zero;
				string dir = Path.GetDirectoryName(Net.ExePath) ?? "";
				foreach (var p in new[] { Path.Combine(dir, DLL), Path.Combine(dir, "simconnect", DLL) })
				{
					IntPtr h;
					if (File.Exists(p) && NativeLibrary.TryLoad(p, out h)) return h;
				}
				return IntPtr.Zero;
			});
		}

		// ---- state ---------------------------------------------------------------------------------
		IntPtr h = IntPtr.Zero;
		volatile bool running;
		Thread thread;
		public volatile bool Connected;
		public volatile bool Quit;             // the sim said it closes (SimConnect "quit")
		public string Problem = "";            // e.g. SimConnect.dll missing
		public SimData Aircraft;               // newest, null until the sim sends it
		public Action<string> Log = s => { };

		// airports: one request at a time, the answers kept (a few)
		class Load
		{
			public string Icao; public uint Req; public uint SendId; public bool Got;
			public byte[] Airport;
			public List<byte[]> Rwy = new List<byte[]>(), Pt = new List<byte[]>(), Pk = new List<byte[]>(), Pa = new List<byte[]>();
			public List<string> Nm = new List<string>();
			public DateTime Started;
		}
		readonly object gate = new object();
		Load loading;
		readonly Queue<string> queue = new Queue<string>();
		readonly Dictionary<string, string> ready = new Dictionary<string, string>();       // icao -> JSON
		readonly List<string> readyOrder = new List<string>();
		readonly Dictionary<string, Tuple<string, DateTime>> failed = new Dictionary<string, Tuple<string, DateTime>>();
		uint nextReq = 100;

		public void Start()
		{
			running = true;
			thread = new Thread(Run) { IsBackground = true, Name = "SimConnect" };
			thread.Start();
		}

		public void Stop()
		{
			running = false;
			try { thread?.Join(2000); } catch { }
		}

		// diagnosis (VFRaTc-Link.exe --diag ICAO FILE): an own, read-only connection asks for one
		// airport and writes down every packet the sim sends (exceptions with the field they belong to)
		public static void Diag(string icao, string file)
		{
			var o = new StringBuilder();
			Action<string> w = s => { o.AppendLine(DateTime.Now.ToString("HH:mm:ss.fff") + " " + s); File.WriteAllText(file, o.ToString()); };
			try
			{
				IntPtr d;
				int hr = SimConnect_Open(out d, "VFRaTc Link diag", IntPtr.Zero, 0, IntPtr.Zero, 0);
				w("open hr=0x" + hr.ToString("X8") + " handle=" + d);
				if (hr != 0 || d == IntPtr.Zero) return;
				var fieldOf = new Dictionary<uint, string>();
				for (int i = 0; i < AIRPORT.Length; i++)
				{
					int r = SimConnect_AddToFacilityDefinition(d, DEF_AIRPORT, AIRPORT[i]);
					uint sid; SimConnect_GetLastSentPacketID(d, out sid);
					fieldOf[sid] = i + " " + AIRPORT[i];
					if (r != 0) w("add field " + AIRPORT[i] + " hr=0x" + r.ToString("X8"));
				}
				int rq = SimConnect_RequestFacilityData(d, DEF_AIRPORT, 7, icao, "");
				uint rsid; SimConnect_GetLastSentPacketID(d, out rsid);
				fieldOf[rsid] = "RequestFacilityData " + icao;
				w("request " + icao + " hr=0x" + rq.ToString("X8") + " sendId=" + rsid);
				var counts = new Dictionary<string, int>();
				var until = DateTime.Now.AddSeconds(30);
				bool end = false;
				while (DateTime.Now < until && !end)
				{
					IntPtr p; uint size;
					if (SimConnect_GetNextDispatch(d, out p, out size) != 0 || p == IntPtr.Zero) { Thread.Sleep(20); continue; }
					uint id = (uint)Marshal.ReadInt32(p, 8);
					switch (id)
					{
						case RECV_OPEN: w("RECV_OPEN size=" + size); break;
						case RECV_EXCEPTION:
							{
								uint ex = (uint)Marshal.ReadInt32(p, 12), sid = (uint)Marshal.ReadInt32(p, 16), idx = (uint)Marshal.ReadInt32(p, 20);
								string f; fieldOf.TryGetValue(sid, out f);
								w("RECV_EXCEPTION code=" + ex + " sendId=" + sid + " index=" + idx + " -> " + (f ?? "?"));
								break;
							}
						case RECV_FACILITY_DATA:
							{
								uint req = (uint)Marshal.ReadInt32(p, 12), type = (uint)Marshal.ReadInt32(p, 24);
								int index = Marshal.ReadInt32(p, 32), list = Marshal.ReadInt32(p, 36);
								string k = "type " + type + " req " + req + " size " + size;
								counts[k] = (counts.ContainsKey(k) ? counts[k] : 0) + 1;
								if (counts[k] <= 2) w("FACILITY_DATA type=" + type + " req=" + req + " index=" + index + " list=" + list + " size=" + size);
								break;
							}
						case RECV_FACILITY_DATA_END: w("FACILITY_DATA_END req=" + Marshal.ReadInt32(p, 12)); end = true; break;
						default: w("RECV id=" + id + " size=" + size); break;
					}
				}
				foreach (var kv in counts) w("total " + kv.Key + ": " + kv.Value);
				if (!end) w("no FACILITY_DATA_END within 30 s");
				SimConnect_Close(d);
			}
			catch (Exception e) { w("error: " + e); }
		}

		// the airport as JSON, "" while it loads (asked for now), or an error JSON
		public string Airport(string icao, bool force)
		{
			icao = (icao ?? "").ToUpperInvariant();
			if (icao.Length < 3 || icao.Length > 8) return "{\"error\":\"no airport\"}";
			foreach (char ch in icao) if (!char.IsLetterOrDigit(ch)) return "{\"error\":\"no airport\"}";
			lock (gate)
			{
				string j;
				if (!force && ready.TryGetValue(icao, out j)) return j;
				Tuple<string, DateTime> f;
				if (!force && failed.TryGetValue(icao, out f) && (DateTime.Now - f.Item2).TotalSeconds < 30) return f.Item1;
				if (force) { ready.Remove(icao); readyOrder.Remove(icao); failed.Remove(icao); }
				if ((loading == null || loading.Icao != icao) && !queue.Contains(icao)) queue.Enqueue(icao);
			}
			if (!Connected) return "{\"error\":\"" + (Problem.Length > 0 ? Problem : "the simulator is not running") + "\"}";
			return "";
		}

		void Run()
		{
			var nextTry = DateTime.MinValue;
			while (running)
			{
				try
				{
					if (h == IntPtr.Zero)
					{
						if (DateTime.Now < nextTry) { Thread.Sleep(200); continue; }
						nextTry = DateTime.Now.AddSeconds(5);
						Open();
						continue;
					}
					bool any = false;
					IntPtr p; uint size;
					while (running && h != IntPtr.Zero && SimConnect_GetNextDispatch(h, out p, out size) == 0 && p != IntPtr.Zero)
					{
						any = true;
						Dispatch(p, size);
					}
					VfrPump();
					TrafficPump();
					StartNextLoad();
					if (PumpNav()) any = true;           // IFR charts: navigation data asked bit by bit
					if (!any) Thread.Sleep(50);
				}
				catch (DllNotFoundException)
				{
					Problem = "SimConnect.dll is missing next to VFRaTc-Link.exe";
					Thread.Sleep(5000);
				}
				catch (Exception e)
				{
					Log("SimConnect: " + e.Message);
					CloseSim();
					Thread.Sleep(2000);
				}
			}
			CloseSim();
		}

		void Open()
		{
			IntPtr nh;
			if (SimConnect_Open(out nh, "VFRaTc Link", IntPtr.Zero, 0, IntPtr.Zero, 0) != 0 || nh == IntPtr.Zero) return;   // sim not running
			h = nh;
			Problem = "";
			foreach (var a in AIRCRAFT)
			{
				var p = a.Split('|');
				SimConnect_AddToDataDefinition(h, DEF_AIRCRAFT, p[0], p[1], FLOAT64, 0, UNUSED);
			}
			SimConnect_RequestDataOnSimObject(h, REQ_AIRCRAFT, DEF_AIRCRAFT, 0, PERIOD_SECOND, 0, 0, 0, 0);
			foreach (var f in AIRPORT) SimConnect_AddToFacilityDefinition(h, DEF_AIRPORT, f);
			NavOpen();
			VfrOpen();
			TrafficOpen();
			Log("SimConnect open");
		}

		void CloseSim()
		{
			if (h != IntPtr.Zero) { try { SimConnect_Close(h); } catch { } }
			h = IntPtr.Zero;
			if (Connected) Log("SimConnect closed");
			Connected = false;
			Aircraft = null;
			Vfr = null;
			Traffic = null;
			lock (gate)
			{
				// a request that was on its way is asked again with the next connection
				if (loading != null) { queue.Enqueue(loading.Icao); loading = null; }
			}
			NavClosed();
		}

		void Dispatch(IntPtr p, uint size)
		{
			uint id = (uint)Marshal.ReadInt32(p, 8);
			switch (id)
			{
				case RECV_OPEN: Connected = true; break;
				case RECV_QUIT: Quit = true; Log("the simulator is closing"); CloseSim(); break;
				case RECV_SIMOBJECT_DATA:
					{
						if (VfrDispatch(p, size)) break;
						if ((uint)Marshal.ReadInt32(p, 12) != REQ_AIRCRAFT) break;
						var v = new double[AIRCRAFT.Length];
						if (size < 40 + v.Length * 8) break;
						Marshal.Copy(p + 40, v, 0, v.Length);
						if (v[0] == 0 && v[1] == 0) { Aircraft = null; break; }      // no aircraft yet (menu)
						int eng = (int)Math.Max(0, Math.Min(4, v[14]));
						double flow = 0;
						for (int i = 0; i < eng; i++) flow += v[10 + i];
						Connected = true;
						Aircraft = new SimData
						{
							Lat = v[0], Lon = v[1], Gs = v[2], Alt = v[3], Vs = v[4], Hdg = v[5], Trk = v[2] > 40 ? v[6] : v[5],
							WindDir = v[7], WindKt = v[8], FuelLb = v[9], FlowPph = flow, Zulu = v[15], OnGround = v[16] != 0, At = DateTime.Now,
						};
						break;
					}
				case RECV_SIMOBJECT_DATA_BYTYPE: TrafficDispatch(p, size); break;
				case RECV_WAYPOINT_LIST:
				case RECV_VOR_LIST:
				case RECV_NDB_LIST: NavList(p, size, id); break;
				case RECV_AIRPORT_LIST: AptList(p, size); break;
				case RECV_FACILITY_DATA:
					{
						uint fr = (uint)Marshal.ReadInt32(p, 12);
						if (fr >= APT_REQ) AptData(p, size); else if (fr >= NAV_REQ) NavData(p, size); else FacilityData(p, size);
						break;
					}
				case RECV_FACILITY_DATA_END:
					{
						uint req = (uint)Marshal.ReadInt32(p, 12);
						if (req >= APT_REQ) { AptEnd(req); break; }
						if (req >= NAV_REQ) { NavEnd(req); break; }
						lock (gate)
						{
							if (loading == null || loading.Req != req) break;
							var l = loading;
							loading = null;
							if (l.Got) Done(l.Icao, ToJson(l));
							else Fail(l.Icao, "airport not found in the sim");
						}
						break;
					}
				case RECV_EXCEPTION:
					{
						uint sendId = (uint)Marshal.ReadInt32(p, 16);
						AptDiagException(p);
						if (NavException(sendId) || AptException(sendId)) break;
						lock (gate)
						{
							// only the exception of our airport request ends it
							if (loading != null && loading.SendId != 0 && loading.SendId == sendId)
							{
								var l = loading;
								loading = null;
								Fail(l.Icao, "the sim refused the request");
							}
						}
						break;
					}
			}
		}

		void FacilityData(IntPtr p, uint size)
		{
			uint req = (uint)Marshal.ReadInt32(p, 12), type = (uint)Marshal.ReadInt32(p, 24);
			int index = Marshal.ReadInt32(p, 32), listSize = Marshal.ReadInt32(p, 36);
			const int DATA = 40;
			lock (gate)
			{
				var l = loading;
				if (l == null || l.Req != req) return;
				// the airport record itself is no list item: it comes with index -1 and list size -1
				if (type != FAC_AIRPORT && (index < 0 || index >= MAX_ITEMS || listSize < 0 || listSize > MAX_ITEMS)) return;
				Func<int, byte[]> take = n =>
				{
					if (size < DATA + n) return null;
					var b = new byte[n];
					Marshal.Copy(p + DATA, b, 0, n);
					return b;
				};
				Action<List<byte[]>, int> put = (list, n) =>
				{
					var b = take(n);
					if (b == null) return;
					while (list.Count <= index) list.Add(null);
					list[index] = b;
				};
				switch (type)
				{
					case FAC_AIRPORT: l.Airport = take(76); l.Got = l.Airport != null; break;
					case FAC_RUNWAY: put(l.Rwy, 52); break;
					case FAC_TAXI_POINT: put(l.Pt, 16); break;
					case FAC_TAXI_PARKING: put(l.Pk, 28); break;
					case FAC_TAXI_PATH: put(l.Pa, 28); break;
					case FAC_TAXI_NAME:
						{
							var b = take(32);
							if (b == null) break;
							int n = Array.IndexOf(b, (byte)0);
							while (l.Nm.Count <= index) l.Nm.Add("");
							l.Nm[index] = Encoding.ASCII.GetString(b, 0, n < 0 ? 32 : n);
							break;
						}
				}
			}
		}

		void StartNextLoad()
		{
			lock (gate)
			{
				if (loading != null)
				{
					// no answer for a minute: give up on it
					if ((DateTime.Now - loading.Started).TotalSeconds > 60) { var l = loading; loading = null; Fail(l.Icao, "no answer from the sim"); }
					return;
				}
				if (queue.Count == 0 || h == IntPtr.Zero) return;
				string icao = queue.Dequeue();
				var nl = new Load { Icao = icao, Req = nextReq++, Started = DateTime.Now };
				if (SimConnect_RequestFacilityData(h, DEF_AIRPORT, nl.Req, icao, "") != 0) { Fail(icao, "request failed"); return; }
				uint sid; SimConnect_GetLastSentPacketID(h, out sid);
				nl.SendId = sid;
				loading = nl;
				Log("airport " + icao + " requested");
			}
		}

		void Done(string icao, string json)
		{
			ready[icao] = json;
			readyOrder.Remove(icao);
			readyOrder.Add(icao);
			while (readyOrder.Count > 6) { ready.Remove(readyOrder[0]); readyOrder.RemoveAt(0); }
			failed.Remove(icao);
			Log("airport " + icao + " loaded (" + json.Length / 1024 + " KB)");
		}

		void Fail(string icao, string why)
		{
			failed[icao] = Tuple.Create("{\"icao\":\"" + icao + "\",\"error\":\"" + why + "\"}", DateTime.Now);
			Log("airport " + icao + ": " + why);
		}

		// ---- JSON like the airport module (BatcAirport.cpp sendAirport) --------------------------------
		static string ToJson(Load L)
		{
			var c = CultureInfo.InvariantCulture;
			var j = new StringBuilder(64 + L.Pt.Count * 28 + L.Pa.Count * 34 + L.Pk.Count * 44);
			Func<double, int, string> num = (v, d) => (double.IsNaN(v) || double.IsInfinity(v) || Math.Abs(v) > 1e12 ? 0 : v).ToString("F" + d, c);
			Func<byte[], int, string> cstr = (b, at) =>
			{
				var sb = new StringBuilder("\"");
				for (int i = at; i < at + 32 && i < b.Length && b[i] != 0; i++)
				{
					char ch = (char)b[i];
					if (ch == '"' || ch == '\\') sb.Append('\\').Append(ch);
					else if (ch >= 32 && ch < 127) sb.Append(ch);
					else sb.Append(' ');
				}
				return sb.Append('"').ToString();
			};
			var a = L.Airport;
			j.Append("{\"icao\":\"").Append(L.Icao).Append('"');
			j.Append(",\"name\":").Append(cstr(a, 24));
			j.Append(",\"lat\":").Append(num(BitConverter.ToDouble(a, 0), 7));
			j.Append(",\"lon\":").Append(num(BitConverter.ToDouble(a, 8), 7));
			j.Append(",\"alt\":").Append(num(BitConverter.ToDouble(a, 16), 1));
			j.Append(",\"rwy\":[");
			bool first = true;
			foreach (var r in L.Rwy)
			{
				if (r == null) continue;
				if (!first) j.Append(','); first = false;
				j.Append('[').Append(num(BitConverter.ToDouble(r, 0), 7)).Append(',').Append(num(BitConverter.ToDouble(r, 8), 7)).Append(',')
					.Append(num(BitConverter.ToSingle(r, 24), 2)).Append(',').Append(num(BitConverter.ToSingle(r, 28), 1)).Append(',')
					.Append(num(BitConverter.ToSingle(r, 32), 1)).Append(',').Append(BitConverter.ToInt32(r, 36)).Append(',').Append(BitConverter.ToInt32(r, 40)).Append(',')
					.Append(BitConverter.ToInt32(r, 44)).Append(',').Append(BitConverter.ToInt32(r, 48)).Append(']');
			}
			j.Append("],\"pt\":[");
			first = true;
			foreach (var r in L.Pt)
			{
				if (!first) j.Append(','); first = false;
				if (r == null) { j.Append("[0,0,0,0]"); continue; }       // keep the index (paths point at it)
				j.Append('[').Append(BitConverter.ToInt32(r, 0)).Append(',').Append(BitConverter.ToInt32(r, 4)).Append(',')
					.Append(num(BitConverter.ToSingle(r, 8), 1)).Append(',').Append(num(BitConverter.ToSingle(r, 12), 1)).Append(']');
			}
			j.Append("],\"pk\":[");
			first = true;
			foreach (var r in L.Pk)
			{
				if (!first) j.Append(','); first = false;
				if (r == null) { j.Append("[0,0,0,0,0,0,0]"); continue; }
				j.Append('[').Append(BitConverter.ToInt32(r, 0)).Append(',').Append(BitConverter.ToInt32(r, 4)).Append(',').Append(BitConverter.ToUInt32(r, 8)).Append(',')
					.Append(num(BitConverter.ToSingle(r, 12), 1)).Append(',').Append(num(BitConverter.ToSingle(r, 16), 1)).Append(',')
					.Append(num(BitConverter.ToSingle(r, 20), 1)).Append(',').Append(num(BitConverter.ToSingle(r, 24), 1)).Append(']');
			}
			j.Append("],\"pa\":[");
			first = true;
			foreach (var r in L.Pa)
			{
				if (r == null) continue;
				if (!first) j.Append(','); first = false;
				j.Append('[').Append(BitConverter.ToInt32(r, 0)).Append(',').Append(num(BitConverter.ToSingle(r, 4), 1)).Append(',')
					.Append(BitConverter.ToInt32(r, 8)).Append(',').Append(BitConverter.ToInt32(r, 12)).Append(',').Append(BitConverter.ToInt32(r, 16)).Append(',')
					.Append(BitConverter.ToInt32(r, 20)).Append(',').Append(BitConverter.ToUInt32(r, 24)).Append(']');
			}
			j.Append("],\"nm\":[");
			for (int i = 0; i < L.Nm.Count; i++)
			{
				if (i > 0) j.Append(',');
				var b = Encoding.ASCII.GetBytes(L.Nm[i] ?? "");
				var pad = new byte[32];
				Array.Copy(b, pad, Math.Min(32, b.Length));
				j.Append(cstr(pad, 0));
			}
			j.Append("]}");
			return j.ToString();
		}
	}
}
