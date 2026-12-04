// Obstacles for the device page (wind turbines, power lines, cable cars, masts), per cell of
// 1 x 1 degree: /api/obst/<lat>/<lon> -> JSON, "" while it is being fetched (the page asks again).
//   OpenStreetMap (Overpass API, all of Europe): power lines, wind turbines, masts / towers /
//     chimneys with a height, aerial ways (cable cars, chair lifts, goods ropes). One request per
//     cell, one at a time, kept on disk for 90 days (%LOCALAPPDATA%\VFRaTc-Link\obst).
//   Switzerland and Liechtenstein: the official obstacle data of the BAZL (opendata.swiss, free
//     with the source named) - downloaded once (KMZ, about 12 MB) and split into cells, kept 30 days.
// Heights: OSM rarely has them - a wind turbine without one counts as 150 m, a power line by its
// voltage (est = 1: estimated). BAZL has the height above ground and the top above the sea.
// { "cell": [lat, lon], "src": ["osm", "bazl"],
//   "p": [[kind, lat, lon, height m, top m or null, est]],          wind mast tower chimney crane building pole
//   "l": [[kind, height m, top m or null, est, [lat, lon, lat, lon, ...]]] }   power cable catenary bridge
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Xml;

namespace VfrLink
{
	public class Obstacles
	{
		const int OSM_KEEP_DAYS = 90, BAZL_KEEP_DAYS = 30;
		static readonly string[] OVERPASS = { "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter" };
		const string BAZL_URL = "https://data.geo.admin.ch/ch.bazl.luftfahrthindernis/luftfahrthindernis/luftfahrthindernis_4326.kmz";
		// the cells the BAZL data covers (Switzerland and Liechtenstein)
		static bool InSwitzerland(int lat, int lon) { return lat >= 45 && lat <= 47 && lon >= 5 && lon <= 10; }
		static readonly CultureInfo C = CultureInfo.InvariantCulture;

		public static string Folder
		{
			get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VFRaTc-Link", "obst"); }
		}

		public Action<string> Log = s => { };
		readonly HttpClient http;
		readonly SemaphoreSlim overpassGate = new SemaphoreSlim(1, 1);        // one Overpass request at a time
		readonly ConcurrentDictionary<string, bool> busy = new ConcurrentDictionary<string, bool>();
		readonly ConcurrentDictionary<string, DateTime> failedAt = new ConcurrentDictionary<string, DateTime>();
		readonly ConcurrentDictionary<string, string> memory = new ConcurrentDictionary<string, string>();
		int bazlState;          // 0 not started, 1 loading, 2 there, 3 failed
		DateTime bazlFailedAt;

		public Obstacles(string version)
		{
			http = new HttpClient { Timeout = TimeSpan.FromSeconds(180) };
			http.DefaultRequestHeaders.UserAgent.ParseAdd("VFRaTc-Link/" + version);
		}

		// the cell: JSON, "" while it loads, or an error JSON
		public string Cell(int lat, int lon)
		{
			if (lat < -90 || lat > 89 || lon < -180 || lon > 179) return "{\"error\":\"no such cell\"}";
			string osm = Part("osm", lat, lon, OSM_KEEP_DAYS);
			if (osm == null)
			{
				string k = "osm_" + lat + "_" + lon;
				DateTime f;
				if (failedAt.TryGetValue(k, out f) && (DateTime.Now - f).TotalSeconds < 120)
					return "{\"error\":\"obstacles not reachable (OpenStreetMap / Overpass)\"}";
				if (busy.TryAdd(k, true)) Task.Run(() => FetchOsm(lat, lon));
				return "";
			}
			string ch = "";
			if (InSwitzerland(lat, lon))
			{
				string b = Part("ch", lat, lon, BAZL_KEEP_DAYS);
				if (b == null)
				{
					if (bazlState == 3 && (DateTime.Now - bazlFailedAt).TotalMinutes < 10) b = "";     // without the official data
					else { StartBazl(); return ""; }
				}
				ch = b;
			}
			return Merge(lat, lon, osm, ch);
		}

		// a part kept on disk ("osm" / "ch"): the inner JSON { "p": [...], "l": [...] } or null
		string Part(string src, int lat, int lon, int keepDays)
		{
			string key = src + "_" + lat + "_" + lon, j;
			if (memory.TryGetValue(key, out j)) return j;
			string file = Path.Combine(Folder, key + ".json");
			try
			{
				var fi = new FileInfo(file);
				if (fi.Exists && fi.Length > 4 && (DateTime.Now - fi.LastWriteTime).TotalDays < keepDays)
				{
					j = File.ReadAllText(file);
					if (memory.Count > 120) memory.Clear();
					memory[key] = j;
					return j;
				}
			}
			catch { }
			return null;
		}

		static string Merge(int lat, int lon, string osm, string ch)
		{
			// both parts are {"p":[...],"l":[...]}: the arrays joined
			Func<string, string, string> arr = (j, name) =>
			{
				if (string.IsNullOrEmpty(j)) return "";
				int a = j.IndexOf("\"" + name + "\":[", StringComparison.Ordinal);
				if (a < 0) return "";
				a += name.Length + 4;
				int depth = 1, i = a;
				for (; i < j.Length && depth > 0; i++) { if (j[i] == '[') depth++; else if (j[i] == ']') depth--; }
				return j.Substring(a, i - 1 - a);
			};
			string p1 = arr(osm, "p"), p2 = arr(ch, "p"), l1 = arr(osm, "l"), l2 = arr(ch, "l");
			var sb = new StringBuilder(64 + (osm ?? "").Length + (ch ?? "").Length);
			sb.Append("{\"cell\":[").Append(lat).Append(',').Append(lon).Append("],\"src\":[\"osm\"").Append(ch.Length > 0 ? ",\"bazl\"" : "").Append("],\"p\":[")
				.Append(p1).Append(p1.Length > 0 && p2.Length > 0 ? "," : "").Append(p2).Append("],\"l\":[")
				.Append(l1).Append(l1.Length > 0 && l2.Length > 0 ? "," : "").Append(l2).Append("]}");
			return sb.ToString();
		}

		void Save(string key, string json)
		{
			try
			{
				Directory.CreateDirectory(Folder);
				string file = Path.Combine(Folder, key + ".json"), tmp = file + ".tmp";
				File.WriteAllText(tmp, json);
				File.Move(tmp, file, true);
			}
			catch (Exception e) { Log("obstacles: " + e.Message); }
			memory[key] = json;
		}

		// ---- OpenStreetMap ----------------------------------------------------------------------
		async Task FetchOsm(int lat, int lon)
		{
			string key = "osm_" + lat + "_" + lon;
			await overpassGate.WaitAsync();
			try
			{
				string q = "[out:json][timeout:150][bbox:" + lat + "," + lon + "," + (lat + 1) + "," + (lon + 1) + "];(" +
					"way[\"power\"=\"line\"];" +
					"node[\"generator:source\"=\"wind\"];" +
					"node[\"power\"=\"generator\"][\"generator:method\"=\"wind_turbine\"];" +
					"node[\"man_made\"~\"^(mast|tower|chimney)$\"][\"height\"];" +
					"way[\"aerialway\"~\"^(cable_car|gondola|chair_lift|mixed_lift|goods|zip_line)$\"];" +
					");out geom qt;";
				// Overpass is often busy (502 / 504 / 429): three rounds over the servers, 15 s apart
				string body = null;
				for (int round = 0; round < 3 && body == null; round++)
				{
					if (round > 0) await Task.Delay(15000);
					foreach (var url in OVERPASS)
					{
						try
						{
							using (var content = new FormUrlEncodedContent(new[] { new KeyValuePair<string, string>("data", q) }))
							using (var r = await http.PostAsync(url, content))
							{
								string txt = await r.Content.ReadAsStringAsync();
								// a busy server may answer 200 with an HTML page: only JSON counts
								if (r.IsSuccessStatusCode && txt.TrimStart().StartsWith("{")) { body = txt; break; }
								Log("obstacles " + lat + "/" + lon + ": HTTP " + (int)r.StatusCode + (r.IsSuccessStatusCode ? " (no JSON)" : "") + " (" + new Uri(url).Host + ")");
							}
						}
						catch (Exception e) { Log("obstacles " + lat + "/" + lon + ": " + e.Message + " (" + new Uri(url).Host + ")"); }
					}
				}
				if (body == null) { failedAt[key] = DateTime.Now; return; }
				string json = OsmToJson(body);
				Save(key, json);
				Log("obstacles " + lat + "/" + lon + " from OpenStreetMap (" + json.Length / 1024 + " KB)");
			}
			catch (Exception e) { failedAt[key] = DateTime.Now; Log("obstacles " + lat + "/" + lon + ": " + e.Message); }
			finally { overpassGate.Release(); busy.TryRemove(key, out _); }
		}

		public static string OsmToJson(string body)
		{
			var pts = new List<string>();
			var lines = new List<string>();
			using (var doc = JsonDocument.Parse(body))
			{
				JsonElement els;
				if (!doc.RootElement.TryGetProperty("elements", out els)) return "{\"p\":[],\"l\":[]}";
				foreach (var e in els.EnumerateArray())
				{
					var tags = new Dictionary<string, string>();
					JsonElement t;
					if (e.TryGetProperty("tags", out t) && t.ValueKind == JsonValueKind.Object)
						foreach (var kv in t.EnumerateObject()) if (kv.Value.ValueKind == JsonValueKind.String) tags[kv.Name] = kv.Value.GetString();
					string type = e.GetProperty("type").GetString();
					if (type == "node")
					{
						double la = e.GetProperty("lat").GetDouble(), lo = e.GetProperty("lon").GetDouble();
						string kind;
						double h;
						bool est = false;
						if (Tag(tags, "generator:source") == "wind" || Tag(tags, "generator:method") == "wind_turbine")
						{
							kind = "wind";
							h = Metres(Tag(tags, "height"));
							if (h <= 0)
							{
								double hub = Metres(Tag(tags, "height:hub")), rotor = Metres(Tag(tags, "rotor:diameter"));
								h = hub > 0 ? hub + rotor / 2 : 0;
							}
							if (h <= 0) { h = 150; est = true; }
						}
						else
						{
							kind = Tag(tags, "man_made");
							if (kind != "mast" && kind != "tower" && kind != "chimney") continue;
							h = Metres(Tag(tags, "height"));
							if (h < 30) continue;            // lower ones: not a danger for aircraft, only clutter
						}
						pts.Add("[\"" + kind + "\"," + N(la) + "," + N(lo) + "," + Math.Round(h).ToString(C) + ",null," + (est ? 1 : 0) + "]");
					}
					else if (type == "way")
					{
						JsonElement g;
						if (!e.TryGetProperty("geometry", out g) || g.ValueKind != JsonValueKind.Array) continue;
						var ll = new List<double[]>();
						foreach (var p in g.EnumerateArray())
						{
							JsonElement a, b;
							if (p.ValueKind == JsonValueKind.Object && p.TryGetProperty("lat", out a) && p.TryGetProperty("lon", out b)) ll.Add(new[] { a.GetDouble(), b.GetDouble() });
						}
						if (ll.Count < 2) continue;
						string kind;
						double h;
						if (Tag(tags, "power") == "line")
						{
							kind = "power";
							double v = 0;
							foreach (var part in Tag(tags, "voltage").Split(';')) { double x; if (double.TryParse(part.Trim(), NumberStyles.Float, C, out x)) v = Math.Max(v, x); }
							h = v >= 300000 ? 55 : v >= 200000 ? 45 : v >= 100000 ? 35 : v >= 50000 ? 25 : 15;
						}
						else if (Tag(tags, "aerialway").Length > 0) { kind = "cable"; h = 40; }
						else continue;
						lines.Add(LineJson(kind, h, null, true, Simplify(ll, 0.00018)));
					}
				}
			}
			return "{\"p\":[" + string.Join(",", pts) + "],\"l\":[" + string.Join(",", lines) + "]}";
		}

		static string Tag(Dictionary<string, string> t, string k) { string v; return t.TryGetValue(k, out v) ? v ?? "" : ""; }

		// "150", "150 m", "150.5", "492 ft" -> metres (0 when unknown)
		static double Metres(string s)
		{
			s = (s ?? "").Trim().ToLowerInvariant();
			if (s.Length == 0) return 0;
			bool ft = s.EndsWith("ft") || s.EndsWith("'");
			string num = string.Concat(s.TakeWhileNum());
			double v;
			if (!double.TryParse(num, NumberStyles.Float, C, out v)) return 0;
			return ft ? v * 0.3048 : v;
		}

		static string N(double v) { return v.ToString("F5", C); }

		static string LineJson(string kind, double h, double? top, bool est, List<double[]> ll)
		{
			var sb = new StringBuilder(32 + ll.Count * 20);
			sb.Append("[\"").Append(kind).Append("\",").Append(Math.Round(h).ToString(C)).Append(',').Append(top.HasValue ? Math.Round(top.Value).ToString(C) : "null")
				.Append(',').Append(est ? 1 : 0).Append(",[");
			for (int i = 0; i < ll.Count; i++) { if (i > 0) sb.Append(','); sb.Append(N(ll[i][0])).Append(',').Append(N(ll[i][1])); }
			return sb.Append("]]").ToString();
		}

		// Douglas-Peucker in degrees (tol 0.00018 = about 20 m)
		public static List<double[]> Simplify(List<double[]> p, double tol)
		{
			if (p.Count < 3) return p;
			var keep = new bool[p.Count];
			keep[0] = keep[p.Count - 1] = true;
			var stack = new Stack<int[]>();
			stack.Push(new[] { 0, p.Count - 1 });
			double cos = Math.Cos(p[0][0] * Math.PI / 180);
			while (stack.Count > 0)
			{
				var s = stack.Pop();
				int a = s[0], b = s[1], best = -1;
				double max = tol;
				double ax = p[a][1] * cos, ay = p[a][0], bx = p[b][1] * cos, by = p[b][0], dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
				for (int i = a + 1; i < b; i++)
				{
					double px = p[i][1] * cos, py = p[i][0], d;
					if (len2 == 0) d = Math.Sqrt((px - ax) * (px - ax) + (py - ay) * (py - ay));
					else
					{
						double u = Math.Max(0, Math.Min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
						double qx = ax + u * dx - px, qy = ay + u * dy - py;
						d = Math.Sqrt(qx * qx + qy * qy);
					}
					if (d > max) { max = d; best = i; }
				}
				if (best < 0) continue;
				keep[best] = true;
				stack.Push(new[] { a, best });
				stack.Push(new[] { best, b });
			}
			var o = new List<double[]>();
			for (int i = 0; i < p.Count; i++) if (keep[i]) o.Add(p[i]);
			return o;
		}

		// ---- BAZL (Switzerland, Liechtenstein) ----------------------------------------------------
		void StartBazl()
		{
			if (Interlocked.CompareExchange(ref bazlState, 1, 0) != 0 && Interlocked.CompareExchange(ref bazlState, 1, 3) != 3) return;
			Task.Run(async () =>
			{
				try
				{
					Directory.CreateDirectory(Folder);
					string kmz = Path.Combine(Folder, "bazl.kmz");
					var fi = new FileInfo(kmz);
					if (!fi.Exists || fi.Length < 1000 || (DateTime.Now - fi.LastWriteTime).TotalDays >= BAZL_KEEP_DAYS)
					{
						Log("obstacles: downloading the BAZL obstacle data (Switzerland)");
						var b = await http.GetByteArrayAsync(BAZL_URL);
						File.WriteAllBytes(kmz + ".tmp", b);
						File.Move(kmz + ".tmp", kmz, true);
					}
					int n = ReadBazl(kmz);
					bazlState = 2;
					Log("obstacles: BAZL data split into cells (" + n + " obstacles)");
				}
				catch (Exception e)
				{
					bazlState = 3;
					bazlFailedAt = DateTime.Now;
					Log("obstacles: BAZL data: " + e.Message);
				}
			});
		}

		// the KML in the KMZ, read as a stream (it is about 400 MB): every placemark into its cell
		int ReadBazl(string kmz)
		{
			var pts = new Dictionary<string, List<string>>();
			var lines = new Dictionary<string, List<string>>();
			int count = 0;
			using (var zip = ZipFile.OpenRead(kmz))
			{
				ZipArchiveEntry kml = null;
				foreach (var e in zip.Entries) if (e.FullName.EndsWith(".kml", StringComparison.OrdinalIgnoreCase)) { kml = e; break; }
				if (kml == null) throw new Exception("no KML in the KMZ");
				using (var s = kml.Open())
				using (var x = XmlReader.Create(s, new XmlReaderSettings { IgnoreWhitespace = true, DtdProcessing = DtdProcessing.Ignore }))
				{
					string type = "", small = "", sdName = null, coordsLine = null, coordsPoint = null, field = null;
					double agl = 0, top = 0;
					bool inPm = false, again = false;
					// after ReadElementContentAsString the reader is already on the next node
					while (again || x.Read())
					{
						again = false;
						if (x.NodeType == XmlNodeType.Element)
						{
							string ln = x.LocalName;
							if (ln == "Placemark") { inPm = true; type = small = ""; agl = top = 0; coordsLine = coordsPoint = null; field = null; }
							else if (!inPm) continue;
							else if (ln == "SimpleData") sdName = x.GetAttribute("name");
							else if (ln == "LineString") field = "line";
							else if (ln == "Point") field = "point";
							else if (ln == "Polygon") field = "point";
							else if (ln == "coordinates")
							{
								string v = x.ReadElementContentAsString();
								if (field == "line" && coordsLine == null) coordsLine = v;
								else if (field == "point" && coordsPoint == null) coordsPoint = v;
								again = true;
								continue;
							}
						}
						else if (x.NodeType == XmlNodeType.Text && inPm && sdName != null)
						{
							string v = x.Value;
							if (sdName == "obstacleType") type = v;
							else if (sdName == "small") small = v;
							else if (sdName == "maxHeightAGL") double.TryParse(v, NumberStyles.Float, C, out agl);
							else if (sdName == "topElevationAMSL") double.TryParse(v, NumberStyles.Float, C, out top);
						}
						else if (x.NodeType == XmlNodeType.EndElement)
						{
							if (x.LocalName == "SimpleData") sdName = null;
							else if (x.LocalName == "Placemark" && inPm)
							{
								inPm = false;
								if (type == "VEGETATION" || (small == "YES" && agl < 25)) continue;
								string kind = BazlKind(type);
								if (kind == null) continue;
								bool isLine = kind == "power" || kind == "cable" || kind == "catenary" || kind == "bridge";
								var ll = Coords(isLine ? (coordsLine ?? coordsPoint) : (coordsPoint ?? coordsLine));
								if (ll.Count == 0) continue;
								string cell = Math.Floor(ll[0][0]) + "_" + Math.Floor(ll[0][1]);
								if (isLine && ll.Count >= 2)
								{
									List<string> l;
									if (!lines.TryGetValue(cell, out l)) lines[cell] = l = new List<string>();
									l.Add(LineJson(kind, agl, top > 0 ? top : (double?)null, false, ll));
								}
								else
								{
									List<string> l;
									if (!pts.TryGetValue(cell, out l)) pts[cell] = l = new List<string>();
									l.Add("[\"" + kind + "\"," + N(ll[0][0]) + "," + N(ll[0][1]) + "," + Math.Round(agl).ToString(C) + "," + (top > 0 ? Math.Round(top).ToString(C) : "null") + ",0]");
								}
								count++;
							}
						}
					}
				}
			}
			// every Swiss cell gets a file (also an empty one: "no official obstacles here")
			for (int la = 45; la <= 47; la++)
				for (int lo = 5; lo <= 10; lo++)
				{
					string cell = la + "_" + lo;
					List<string> p, l;
					pts.TryGetValue(cell, out p);
					lines.TryGetValue(cell, out l);
					Save("ch_" + cell, "{\"p\":[" + (p != null ? string.Join(",", p) : "") + "],\"l\":[" + (l != null ? string.Join(",", l) : "") + "]}");
				}
			return count;
		}

		static string BazlKind(string t)
		{
			switch (t)
			{
				case "TRANSMISSION_LINE": return "power";
				case "CABLE_CAR": return "cable";
				case "CATENARY": return "catenary";
				case "BRIDGE": return "bridge";
				case "WINDMILL": return "wind";
				case "POLE": return "mast";
				case "STACK": return "chimney";
				case "CRANE": return "crane";
				case "BUILDING": return "building";
				default: return t.Length > 0 ? "mast" : null;
			}
		}

		// "lon,lat,alt lon,lat,alt" -> [[lat, lon], ...]
		static List<double[]> Coords(string s)
		{
			var o = new List<double[]>();
			if (string.IsNullOrEmpty(s)) return o;
			foreach (var t in s.Split(new[] { ' ', '\n', '\r', '\t' }, StringSplitOptions.RemoveEmptyEntries))
			{
				var a = t.Split(',');
				double lo, la;
				if (a.Length >= 2 && double.TryParse(a[0], NumberStyles.Float, C, out lo) && double.TryParse(a[1], NumberStyles.Float, C, out la)) o.Add(new[] { la, lo });
			}
			return o;
		}
	}

	static class NumExt
	{
		// the leading number of a text ("150 m" -> "150")
		public static IEnumerable<char> TakeWhileNum(this string s)
		{
			foreach (char ch in s) { if (char.IsDigit(ch) || ch == '.' || ch == '-') yield return ch; else if (ch == ',') yield return '.'; else break; }
		}
	}
}
