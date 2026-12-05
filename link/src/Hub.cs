// The core of VFRaTc Link: settings, server, addresses, the data sources (the sim,
// SayIntentions, SimBrief, METAR), the values shared by the EFB app and the devices.
//
// To the devices (WebSocket /ws, JSON text messages):
//   {"t":"state", ...}          once a second: link, sim (VFRaTc values + map aircraft), traffic, shared
//                               values (v = version, data), connections
//   {"t":"si","d":{...}}        the local SayIntentions flightJSON, when it changed
// From the devices: {"t":"set","d":{...}} - the shared values (your values, ticks, country,
//   language ...): the newest wins, everybody gets them with the next state.
// The EFB app (no WebSocket in the sim): /api/state (shared values), /api/set?d=<json>.
// API: /api/info, /api/qr, /api/si, /api/state, /api/set, /api/airport/<ICAO>[?force=1],
//      /api/simbrief?id=<pilot id>, /api/metar/<ICAO>,
//      /api/tiles/<ofm|dem>/<z>/<x>/<y>.png (Tiles.cs: VFR overlay and elevation, kept on disk),
//      /api/nav/<lat>/<lon> (SimNav.cs: airways, VOR, NDB of a 1 x 1 degree cell, for the IFR charts),
//      /api/apt/<lat>/<lon> (SimAirports.cs: airports with runways, frequencies, helipads),
//      /api/obst/<lat>/<lon> (Obstacles.cs: wind turbines, power lines, cable cars, masts),
//      /api/wx/metar?bbox=s,w,n,e (METARs with flight category, aviationweather.gov),
//      /api/wx/radar (the newest rain radar frames of RainViewer; tiles: /api/tiles/rv/...),
//      /api/flights[/<id>.json|.gpx|.kml] (Flights.cs: the recorded flights)
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading.Tasks;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using System.Threading;

namespace VfrLink
{
	public class Hub
	{
		public static readonly string Version = typeof(Hub).Assembly.GetName().Version.ToString(3);
		public Config Cfg;
		public readonly WebServer Server = new WebServer();
		public readonly SimClient Sim = new SimClient();
		public List<LanAddress> Addrs = new List<LanAddress>();
		X509Certificate2 cert;
		Tiles tiles;
		Obstacles obstacles;
		public readonly Flights Recorder = new Flights();
		Timer tick;
		public event Action Changed = () => { };
		readonly object logLock = new object();
		readonly string logFile = Path.Combine(Config.Folder, "link.log");
		static readonly HttpClient http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
		readonly Dictionary<string, Tuple<string, DateTime>> webCache = new Dictionary<string, Tuple<string, DateTime>>();

		// ---- update check (Update.cs): the newest release, when it is newer than this Link ----
		public ReleaseInfo Update;            // null = none known
		public string UpdateState = "";       // last result of a check, for Settings and the window
		bool updateBusy;

		public bool UpdateDue
		{
			get { return Cfg.CheckUpdates && (Cfg.LastUpdateCheck == null || DateTime.Now - Cfg.LastUpdateCheck.Value > TimeSpan.FromHours(20)); }
		}

		// asks GitHub once; returns a line for the user. Errors are not fatal (no internet ...).
		public async Task<string> CheckUpdatesAsync()
		{
			if (updateBusy) return "Checking ...";
			updateBusy = true;
			try
			{
				var rel = await Updater.LatestAsync();
				Cfg.LastUpdateCheck = DateTime.Now;
				Cfg.Save();
				if (rel == null) { Update = null; UpdateState = "No release on GitHub yet."; }
				else if (Releases.IsNewer(rel.Version, Updater.Current)) { Update = rel; UpdateState = "VFRaTc " + rel.Version.ToString(3) + " is available (you have " + Version + ")."; Log("update: " + rel.Tag + " available"); }
				else { Update = null; UpdateState = "You have the latest version (" + Version + ")."; }
			}
			catch (Exception e) { UpdateState = "Update check failed: " + e.Message; Log("update check: " + e.Message); }
			finally { updateBusy = false; }
			Changed();
			return UpdateState;
		}

		public string SimState
		{
			get
			{
				if (Sim.Problem.Length > 0) return Sim.Problem;
				if (!Sim.Connected) return "not connected";
				return Sim.Aircraft != null ? "connected" : "connected - no aircraft yet";
			}
		}

		// the local SayIntentions app (http://127.0.0.1:43117/flightJSON - IPv4 only)
		string siJson = "";              // newest flightJSON, "" when not running
		bool siOk;
		DateTime siAt = DateTime.MinValue;
		int siVersion;
		public string SiState
		{
			get { return siOk ? "connected" : "not running (start a SayIntentions flight)"; }
		}

		// the shared values: one JSON object, the newest write wins
		readonly object sharedLock = new object();
		string sharedData = "{}";
		int sharedVersion;
		string sharedFrom = "";

		public void SetShared(string json, string from)
		{
			if (json == null || json.Length > 60000) return;
			try { using (var d = JsonDocument.Parse(json)) if (d.RootElement.ValueKind != JsonValueKind.Object) return; }
			catch { return; }
			lock (sharedLock) { sharedData = json; sharedVersion++; sharedFrom = from ?? ""; }
		}

		string SharedJson()
		{
			lock (sharedLock) return "{\"v\":" + sharedVersion + ",\"from\":" + JsonSerializer.Serialize(sharedFrom) + ",\"data\":" + sharedData + "}";
		}

		void PollSi()
		{
			if ((DateTime.Now - siAt).TotalSeconds < 2) return;
			siAt = DateTime.Now;
			try
			{
				var body = siHttp.GetStringAsync("http://127.0.0.1:43117/flightJSON").GetAwaiter().GetResult();
				using (var d = JsonDocument.Parse(body)) { }
				siOk = body.Contains("flight_details");
				if (body != siJson) { siJson = body; siVersion++; if (Server.Devices > 0) Server.Broadcast(SiMessage()); }
			}
			catch { if (siOk || siJson.Length > 0) { siOk = false; siJson = ""; siVersion++; } }
		}
		static readonly HttpClient siHttp = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };

		string SiMessage() { return "{\"t\":\"si\",\"d\":" + (siJson.Length > 0 ? siJson : "null") + "}"; }

		public void Start()
		{
			Cfg = Config.Load();
			Server.Log = Log;
			Server.Info = InfoJson;
			Server.Api = Api;
			Server.Hello = Hello;
			Server.OnText = OnDevice;
			tiles = new Tiles(Version) { Log = Log };
			Server.Tiles = tiles.Get;
			tiles.Trim();
			obstacles = new Obstacles(Version) { Log = Log };
			Recorder.Log = Log;
			Recorder.Route = SiRoute;
			if (http.DefaultRequestHeaders.UserAgent.Count == 0) http.DefaultRequestHeaders.UserAgent.ParseAdd("VFRaTc-Link/" + Version);
			Sim.Log = Log;
			Restart();
			Sim.Start();
			tick = new Timer(_ => Tick(), null, 1000, 1000);
		}

		// started by the sim (exe.xml, "--sim"): close again when the sim is gone - at once when
		// it says so, else (it crashed) after a minute without SimConnect and without its process
		public bool WithSim;
		// can phones and tablets get in? ok / blocked (firewall rule missing or for another
		// folder) / public (network set to Public) / none (no network); "" until the window checked
		public string NetState = "";
		// the build id of the device page (link\web\build.txt): an open page of another build
		// loads itself again
		public static string WebBuild
		{
			get { var b = WebServer.Resource("/build.txt"); return b == null ? "" : System.Text.Encoding.ASCII.GetString(b).Trim(); }
		}
		public event Action SimEnded = () => { };
		readonly DateTime started = DateTime.Now;
		DateTime simSeen = DateTime.Now;
		int ticks;
		bool ended;

		static readonly string[] SIM_PROCESSES = { "FlightSimulator2024", "FlightSimulator" };

		static bool SimProcessRuns()
		{
			foreach (var n in SIM_PROCESSES)
			{
				var p = System.Diagnostics.Process.GetProcessesByName(n);
				bool any = p.Length > 0;
				foreach (var x in p) x.Dispose();
				if (any) return true;
			}
			return false;
		}

		void CheckSimEnded()
		{
			if (!WithSim || ended) return;
			if (Sim.Quit) { ended = true; Log("the simulator closed: VFRaTc Link closes too"); SimEnded(); return; }
			if (++ticks % 10 != 0) return;                       // the process list: every 10 s
			if (Sim.Connected || SimProcessRuns()) { simSeen = DateTime.Now; return; }
			if ((DateTime.Now - started).TotalSeconds > 120 && (DateTime.Now - simSeen).TotalSeconds > 60)
			{
				ended = true;
				Log("the simulator is not running any more: VFRaTc Link closes");
				SimEnded();
			}
		}

		void Tick()
		{
			try
			{
				CheckSimEnded();
				var ac = Sim.Aircraft;
				Recorder.Tick(ac != null && (DateTime.Now - ac.At).TotalSeconds < 5 ? ac : null);
				PollSi();
				Server.Broadcast(StateJson());
				Changed();
			}
			catch (Exception e) { Log("tick: " + e.Message); }
		}

		// a new device: the state and SayIntentions
		string Hello()
		{
			return "[" + StateJson() + "," + SiMessage() + "]";
		}

		// a message from a device: {"t":"set","d":{...shared values...}}
		void OnDevice(WsClient c, string json)
		{
			if (json.Length > 60000) return;
			try
			{
				using (var doc = JsonDocument.Parse(json))
				{
					var r = doc.RootElement;
					JsonElement tt, d;
					if (r.ValueKind != JsonValueKind.Object || !r.TryGetProperty("t", out tt)) return;
					// a FIX button on a device: {"t":"ev","name":"XPNDR_SET","value":18209} (only the allowed events)
					if (tt.GetString() == "ev")
					{
						JsonElement nm, vl;
						if (r.TryGetProperty("name", out nm) && r.TryGetProperty("value", out vl) && vl.ValueKind == JsonValueKind.Number && vl.TryGetUInt32(out uint val))
						{
							bool ok = Sim.SendEvent(nm.GetString(), val);
							Log("device " + c.Remote + ": " + nm.GetString() + " " + val + (ok ? "" : " (refused)"));
						}
						return;
					}
					if (tt.GetString() != "set") return;
					if (!r.TryGetProperty("d", out d) || d.ValueKind != JsonValueKind.Object) return;
					JsonElement who;
					SetShared(d.GetRawText(), r.TryGetProperty("from", out who) && who.ValueKind == JsonValueKind.String ? who.GetString() : c.Remote);
				}
			}
			catch { }
		}

		// the SayIntentions flight: [from, to] or null (for the recorded flights)
		string[] SiRoute()
		{
			try
			{
				if (siJson.Length == 0) return null;
				using (var d = JsonDocument.Parse(siJson))
				{
					JsonElement fd, cf, o, de;
					if (!d.RootElement.TryGetProperty("flight_details", out fd) || !fd.TryGetProperty("current_flight", out cf)) return null;
					string a = cf.TryGetProperty("flight_origin", out o) && o.ValueKind == JsonValueKind.String ? o.GetString() : "";
					string b = cf.TryGetProperty("flight_destination", out de) && de.ValueKind == JsonValueKind.String ? de.GetString() : "";
					return new[] { a, b };
				}
			}
			catch { return null; }
		}

		static string Short(string s) { return s.Length > 120 ? s.Substring(0, 120) + "..." : s; }

		// (re)start the server with the current settings and addresses
		public void Restart()
		{
			Addrs = Net.Addresses();
			if (Cfg.HttpsEnabled && cert == null) cert = Net.Certificate(Addrs, Log);
			Server.Start(Cfg.HttpPort, Cfg.HttpsEnabled ? Cfg.HttpsPort : 0, Cfg.HttpsEnabled ? cert : null);
			lock (webCache) webCache.Clear();
			Changed();
		}

		public void RefreshAddresses()
		{
			var now = Net.Addresses();
			string a = string.Join(",", now.Select(x => x.Ip)), b = string.Join(",", Addrs.Select(x => x.Ip));
			if (a != b)
			{
				Addrs = now;
				// a new address of this PC: the certificate must name it
				if (Cfg.HttpsEnabled) { var c = Net.Certificate(Addrs, Log); if (c != null) { cert = c; Server.Start(Cfg.HttpPort, Cfg.HttpsPort, cert); } }
				Changed();
			}
		}

		public void Stop()
		{
			tick?.Dispose();
			Sim.Stop();
			Server.Stop();
		}

		// the address for the QR code: https when on, on the home network address
		public string MainUrl
		{
			get
			{
				var p = Addrs.FirstOrDefault(a => a.Primary);
				string ip = p != null ? p.Ip : "127.0.0.1";
				return Cfg.HttpsEnabled && cert != null ? "https://" + ip + ":" + Cfg.HttpsPort + "/" : "http://" + ip + ":" + Cfg.HttpPort + "/";
			}
		}

		public string PlainUrl
		{
			get
			{
				var p = Addrs.FirstOrDefault(a => a.Primary);
				return "http://" + (p != null ? p.Ip : "127.0.0.1") + ":" + Cfg.HttpPort + "/";
			}
		}

		// ---- API ------------------------------------------------------------------------------------
		string InfoJson()
		{
			var o = new Dictionary<string, object>
			{
				["app"] = "VFRaTc Link",
				["version"] = Version,
				["url"] = MainUrl,
				["plain"] = PlainUrl,
				["others"] = Addrs.Where(a => !a.Primary).Select(a => a.Ip).ToArray(),
				["https"] = Cfg.HttpsEnabled && cert != null,
				["devices"] = Server.Devices,
				["sim"] = SimState,
				["si"] = SiState,
				["shared"] = sharedVersion,
				["network"] = NetState,
				["build"] = WebBuild,
				["update"] = Update != null ? Update.Version.ToString(3) : "",
			};
			return JsonSerializer.Serialize(o);
		}

		ApiResult Api(string path)
		{
			string query = "";
			int q = path.IndexOf('?');
			if (q >= 0) { query = path.Substring(q + 1); path = path.Substring(0, q); }
			if (path == "/api/si") return siJson.Length > 0 ? ApiResult.Json(siJson) : new ApiResult { Code = 503, Body = "{\"error\":\"SayIntentions not running\"}" };
			if (path == "/api/state") return ApiResult.Json(SharedJson());
			if (path == "/api/set")
			{
				// the EFB app: /api/set?from=efb&d=<url-encoded JSON>
				string d = "", from = "efb";
				foreach (var kv in query.Split('&'))
				{
					int e = kv.IndexOf('=');
					if (e <= 0) continue;
					string k = kv.Substring(0, e), v = Uri.UnescapeDataString(kv.Substring(e + 1).Replace('+', ' '));
					if (k == "d") d = v; else if (k == "from") from = v;
				}
				SetShared(d, from);
				return ApiResult.Json(SharedJson());
			}
			if (path == "/api/qr")
			{
				string url = MainUrl;
				return ApiResult.Json(JsonSerializer.Serialize(new Dictionary<string, object> { ["url"] = url, ["rows"] = Qr.Rows(Qr.Encode(url)) }));
			}
			if (path.StartsWith("/api/airport/"))
			{
				string j = Sim.Airport(path.Substring(13), query.Contains("force=1"));
				// "" = it is being loaded: ask again in a moment
				return j.Length == 0 ? new ApiResult { Code = 202, Body = "{\"loading\":true}" } : ApiResult.Json(j);
			}
			if (path.StartsWith("/api/nav/"))
			{
				// IFR charts: a cell of 1 x 1 degree of the sim's navigation data ("" = it is being read)
				var c = path.Substring(9).Split('/');
				int la, lo;
				if (c.Length != 2 || !int.TryParse(c[0], out la) || !int.TryParse(c[1], out lo)) return null;
				string j = Sim.NavCell(la, lo);
				return j.Length == 0 ? new ApiResult { Code = 202, Body = "{\"loading\":true}" } : ApiResult.Json(j);
			}
			if (path.StartsWith("/api/apt/") || path.StartsWith("/api/obst/"))
			{
				// airports of the sim / obstacles of a cell of 1 x 1 degree ("" = it is being read)
				bool apt = path.StartsWith("/api/apt/");
				var c = path.Substring(apt ? 9 : 10).Split('/');
				int la, lo;
				if (c.Length != 2 || !int.TryParse(c[0], out la) || !int.TryParse(c[1], out lo)) return null;
				string j = apt ? Sim.AptCell(la, lo) : obstacles.Cell(la, lo);
				return j.Length == 0 ? new ApiResult { Code = 202, Body = "{\"loading\":true}" } : ApiResult.Json(j);
			}
			if (path == "/api/wx/metar")
			{
				// METARs of an area (the map), with flight category: s,w,n,e in whole degrees
				var b = (query.StartsWith("bbox=") ? query.Substring(5) : "").Split(',');
				int s, w, n, e;
				if (b.Length != 4 || !int.TryParse(b[0], out s) || !int.TryParse(b[1], out w) || !int.TryParse(b[2], out n) || !int.TryParse(b[3], out e)) return null;
				if (n <= s || e <= w || n - s > 12 || e - w > 16) return null;
				return Web("https://aviationweather.gov/api/data/metar?bbox=" + s + "," + w + "," + n + "," + e + "&format=json", 600, true);
			}
			if (path == "/api/flights" || path.StartsWith("/api/flights/")) return Recorder.Api(path);
			if (path == "/api/wx/radar") return Web("https://api.rainviewer.com/public/weather-maps.json", 300, true);
			if (path == "/api/simbrief")
			{
				string id = query.StartsWith("id=") ? Uri.UnescapeDataString(query.Substring(3)).Trim() : "";
				if (id.Length == 0) return new ApiResult { Code = 404, Body = "{\"fetch\":{\"status\":\"No SimBrief Pilot ID - set it in VFRaTc SETTINGS\"}}" };
				string url = "https://www.simbrief.com/api/xml.fetcher.php?" + (id.All(char.IsDigit) ? "userid=" : "username=") + Uri.EscapeDataString(id) + "&json=1";
				return Web(url, 60, true);
			}
			if (path.StartsWith("/api/metar/"))
			{
				string icao = path.Substring(11).ToUpperInvariant();
				if (icao.Length != 4 || !icao.All(char.IsLetterOrDigit)) return ApiResult.Text("", 404);
				return Web("https://metar.vatsim.net/" + icao, 300, false);
			}
			return null;
		}

		// a web request for the devices (they may not ask other sites themselves), kept for a while
		ApiResult Web(string url, int keepSeconds, bool json)
		{
			lock (webCache)
			{
				Tuple<string, DateTime> c;
				if (webCache.TryGetValue(url, out c) && (DateTime.Now - c.Item2).TotalSeconds < keepSeconds)
					return json ? ApiResult.Json(c.Item1) : ApiResult.Text(c.Item1);
			}
			try
			{
				var body = http.GetStringAsync(url).GetAwaiter().GetResult();
				lock (webCache) webCache[url] = Tuple.Create(body, DateTime.Now);
				return json ? ApiResult.Json(body) : ApiResult.Text(body);
			}
			catch (Exception e)
			{
				Log("web " + url + ": " + e.Message);
				return json ? new ApiResult { Code = 502, Body = "{\"fetch\":{\"status\":\"not reachable\"}}" } : ApiResult.Text("", 502);
			}
		}

		// what every device gets once a second
		string StateJson()
		{
			var a = Sim.Aircraft;
			Sim.TrafficWanted = Server.Devices > 0;
			object sim = null;
			if (a != null && (DateTime.Now - a.At).TotalSeconds < 5)
				sim = new Dictionary<string, object>
				{
					["lat"] = a.Lat, ["lon"] = a.Lon, ["gs"] = a.Gs, ["alt"] = a.Alt, ["vs"] = a.Vs, ["hdg"] = a.Hdg, ["trk"] = a.Trk,
					["windDir"] = a.WindDir, ["windKt"] = a.WindKt, ["fuelLb"] = a.FuelLb, ["flowPph"] = a.FlowPph, ["zulu"] = a.Zulu, ["onGround"] = a.OnGround,
				};
			var o = new Dictionary<string, object>
			{
				["t"] = "state",
				["link"] = Version,
				["build"] = WebBuild,
				["time"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
				["simState"] = SimState,
				["siState"] = SiState,
				["si"] = siOk,
				["siV"] = siVersion,
				["sim"] = sim,
				// AI / multiplayer traffic within 100 km (SimTraffic.cs), asked only while devices are connected
				["traffic"] = Sim.Traffic != null && (DateTime.Now - Sim.TrafficAt).TotalSeconds < 10 ? Sim.Traffic : null,
				["vfr"] = Sim.Vfr != null && (DateTime.Now - Sim.Vfr.At).TotalSeconds < 5 ? Sim.Vfr.Values : null,
				["devices"] = Server.Devices,
			};
			// the shared values go in as they are (already JSON)
			string j = JsonSerializer.Serialize(o);
			return j.Substring(0, j.Length - 1) + ",\"shared\":" + SharedJson() + "}";
		}

		public void Log(string s)
		{
			lock (logLock)
			{
				try
				{
					Directory.CreateDirectory(Config.Folder);
					if (File.Exists(logFile) && new FileInfo(logFile).Length > 512 * 1024) File.Delete(logFile);
					File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + s + Environment.NewLine);
				}
				catch { }
			}
		}
	}
}
