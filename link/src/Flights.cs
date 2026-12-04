// Flight recorder of VFRaTc Link: the own aircraft from the sim, a point every 5 seconds while it
// moves (and at every take-off and landing), kept in %LOCALAPPDATA%\VFRaTc-Link\flights.
// A new flight starts after 10 minutes standing on the ground, or when the aircraft jumps (a new
// flight loaded somewhere else). The last 50 flights are kept.
//   /api/flights                 [{ id, start, end, from, to, points, nm, air (minutes) }] newest first
//   /api/flights/<id>.json       { id, from, to, pts: [[unix s, lat, lon, alt ft, gs kt, hdg, on ground 0/1]] }
//   /api/flights/<id>.gpx / .kml the track for other programs (Google Earth, LittleNavMap, ...)
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;

namespace VfrLink
{
	public class Flights
	{
		const int EVERY_S = 5, KEEP = 50, NEW_AFTER_STAND_MIN = 10;
		static readonly CultureInfo C = CultureInfo.InvariantCulture;

		public static string Folder
		{
			get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VFRaTc-Link", "flights"); }
		}

		public Action<string> Log = s => { };
		public Func<string[]> Route = () => null;          // BeyondATC's flight: [from, to] (or null)

		readonly object gate = new object();
		string id;                                         // the flight being recorded
		readonly List<double[]> pts = new List<double[]>();
		DateTime lastPoint = DateTime.MinValue, lastSave = DateTime.MinValue, standSince = DateTime.MinValue;
		bool wasGround = true, airborne;
		string from = "", to = "";

		// once a second from the hub (a = null: no aircraft)
		public void Tick(SimData a)
		{
			if (a == null) return;
			lock (gate)
			{
				var now = DateTime.UtcNow;
				bool moving = a.Gs > 1;
				var last = pts.Count > 0 ? pts[pts.Count - 1] : null;
				// a jump (a new flight elsewhere): the old one ends
				if (last != null && Nm(last[1], last[2], a.Lat, a.Lon) > 20 && (now - lastPoint).TotalSeconds < 120) End();
				// standing on the ground for a while after a flight: it has ended
				if (a.OnGround && !moving)
				{
					if (standSince == DateTime.MinValue) standSince = now;
					if (airborne && (now - standSince).TotalMinutes >= NEW_AFTER_STAND_MIN) End();
				}
				else standSince = DateTime.MinValue;
				bool change = a.OnGround != wasGround;
				wasGround = a.OnGround;
				if (!a.OnGround) airborne = airborne || id != null;
				if (!moving && !change) return;                       // nothing new while standing
				if (!change && (now - lastPoint).TotalSeconds < EVERY_S) return;
				if (id == null)
				{
					id = DateTime.Now.ToString("yyyyMMdd-HHmmss");
					pts.Clear();
					airborne = !a.OnGround;
					var r = Route();
					from = r != null && r.Length > 0 ? r[0] ?? "" : "";
					to = r != null && r.Length > 1 ? r[1] ?? "" : "";
				}
				if (from.Length == 0 || to.Length == 0)
				{
					var r = Route();
					if (r != null) { if (from.Length == 0) from = r[0] ?? ""; if (to.Length == 0 && r.Length > 1) to = r[1] ?? ""; }
				}
				pts.Add(new[] { Math.Round((now - DateTime.UnixEpoch).TotalSeconds), a.Lat, a.Lon, Math.Round(a.Alt), Math.Round(a.Gs), Math.Round(a.Hdg), a.OnGround ? 1 : 0 });
				lastPoint = now;
				if ((now - lastSave).TotalSeconds >= 60 || change) Save();
			}
		}

		void End()
		{
			Save();
			if (id != null) Log("flight recorded: " + id + " (" + pts.Count + " points)");
			id = null;
			pts.Clear();
			airborne = false;
			from = to = "";
		}

		void Save()
		{
			lastSave = DateTime.UtcNow;
			if (id == null || pts.Count < 10) return;
			try
			{
				Directory.CreateDirectory(Folder);
				var sb = new StringBuilder(64 + pts.Count * 60);
				sb.Append("{\"id\":\"").Append(id).Append("\",\"from\":").Append(JsonSerializer.Serialize(from)).Append(",\"to\":").Append(JsonSerializer.Serialize(to)).Append(",\"pts\":[");
				for (int i = 0; i < pts.Count; i++)
				{
					var p = pts[i];
					if (i > 0) sb.Append(',');
					sb.Append('[').Append(p[0].ToString("F0", C)).Append(',').Append(p[1].ToString("F5", C)).Append(',').Append(p[2].ToString("F5", C)).Append(',')
						.Append(p[3].ToString("F0", C)).Append(',').Append(p[4].ToString("F0", C)).Append(',').Append(p[5].ToString("F0", C)).Append(',').Append(p[6].ToString("F0", C)).Append(']');
				}
				sb.Append("]}");
				string file = Path.Combine(Folder, id + ".json");
				File.WriteAllText(file + ".tmp", sb.ToString());
				File.Move(file + ".tmp", file, true);
				// the oldest go
				var all = new DirectoryInfo(Folder).GetFiles("*.json").OrderByDescending(f => f.Name).ToList();
				foreach (var f in all.Skip(KEEP)) { try { f.Delete(); } catch { } }
			}
			catch (Exception e) { Log("flights: " + e.Message); }
		}

		static double Nm(double la1, double lo1, double la2, double lo2)
		{
			double dl = (la2 - la1) * 60, dlo = (lo2 - lo1) * 60 * Math.Cos((la1 + la2) / 2 * Math.PI / 180);
			return Math.Sqrt(dl * dl + dlo * dlo);
		}

		// ---- API --------------------------------------------------------------------------------
		public ApiResult Api(string path)
		{
			lock (gate) Save();          // the flight in progress is in the list too
			if (path == "/api/flights") return ApiResult.Json(List());
			string rest = path.Substring("/api/flights/".Length);
			int dot = rest.LastIndexOf('.');
			if (dot < 0) return null;
			string fid = rest.Substring(0, dot), ext = rest.Substring(dot + 1);
			if (fid.Length != 15 || !fid.All(ch => char.IsDigit(ch) || ch == '-')) return null;
			string file = Path.Combine(Folder, fid + ".json");
			if (!File.Exists(file)) return null;
			string json = File.ReadAllText(file);
			if (ext == "json") return ApiResult.Json(json);
			List<double[]> p; string f, t;
			Parse(json, out p, out f, out t);
			if (ext == "gpx") return new ApiResult { Body = Gpx(fid, f, t, p), Type = "application/gpx+xml; charset=utf-8" };
			if (ext == "kml") return new ApiResult { Body = Kml(fid, f, t, p), Type = "application/vnd.google-earth.kml+xml; charset=utf-8" };
			return null;
		}

		string List()
		{
			var o = new List<string>();
			if (!Directory.Exists(Folder)) return "[]";
			foreach (var fi in new DirectoryInfo(Folder).GetFiles("*.json").OrderByDescending(x => x.Name))
			{
				try
				{
					List<double[]> p; string f, t;
					Parse(File.ReadAllText(fi.FullName), out p, out f, out t);
					if (p.Count < 2) continue;
					double nm = 0, air = 0;
					for (int i = 1; i < p.Count; i++)
					{
						nm += Nm(p[i - 1][1], p[i - 1][2], p[i][1], p[i][2]);
						if (p[i - 1][6] == 0) air += p[i][0] - p[i - 1][0];
					}
					string id2 = Path.GetFileNameWithoutExtension(fi.Name);
					o.Add("{\"id\":\"" + id2 + "\",\"start\":" + p[0][0].ToString("F0", C) + ",\"end\":" + p[p.Count - 1][0].ToString("F0", C) +
						",\"from\":" + JsonSerializer.Serialize(f) + ",\"to\":" + JsonSerializer.Serialize(t) + ",\"points\":" + p.Count +
						",\"nm\":" + nm.ToString("F0", C) + ",\"air\":" + (air / 60).ToString("F0", C) + "}");
				}
				catch { }
			}
			return "[" + string.Join(",", o) + "]";
		}

		static void Parse(string json, out List<double[]> p, out string from, out string to)
		{
			p = new List<double[]>();
			from = to = "";
			using (var d = JsonDocument.Parse(json))
			{
				var r = d.RootElement;
				JsonElement x;
				if (r.TryGetProperty("from", out x) && x.ValueKind == JsonValueKind.String) from = x.GetString();
				if (r.TryGetProperty("to", out x) && x.ValueKind == JsonValueKind.String) to = x.GetString();
				if (!r.TryGetProperty("pts", out x)) return;
				foreach (var e in x.EnumerateArray())
				{
					var a = new double[7];
					int i = 0;
					foreach (var v in e.EnumerateArray()) { if (i < 7) a[i] = v.GetDouble(); i++; }
					p.Add(a);
				}
			}
		}

		static string Iso(double unix) { return DateTime.UnixEpoch.AddSeconds(unix).ToString("yyyy-MM-ddTHH:mm:ssZ", C); }

		static string Name(string id, string from, string to)
		{
			string n = (from.Length > 0 || to.Length > 0 ? from + " - " + to + " " : "") + id;
			return System.Security.SecurityElement.Escape(n);
		}

		static string Gpx(string id, string from, string to, List<double[]> p)
		{
			var sb = new StringBuilder(256 + p.Count * 110);
			sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<gpx version=\"1.1\" creator=\"VFRaTc Link\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n");
			sb.Append("<trk><name>").Append(Name(id, from, to)).Append("</name><trkseg>\n");
			foreach (var q in p)
				sb.Append("<trkpt lat=\"").Append(q[1].ToString("F5", C)).Append("\" lon=\"").Append(q[2].ToString("F5", C)).Append("\"><ele>")
					.Append((q[3] / 3.28084).ToString("F0", C)).Append("</ele><time>").Append(Iso(q[0])).Append("</time></trkpt>\n");
			sb.Append("</trkseg></trk>\n</gpx>\n");
			return sb.ToString();
		}

		static string Kml(string id, string from, string to, List<double[]> p)
		{
			var sb = new StringBuilder(256 + p.Count * 40);
			sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\"><Document><name>").Append(Name(id, from, to)).Append("</name>\n");
			sb.Append("<Style id=\"t\"><LineStyle><color>ffff00ff</color><width>3</width></LineStyle></Style>\n");
			sb.Append("<Placemark><name>").Append(Name(id, from, to)).Append("</name><styleUrl>#t</styleUrl><LineString><extrude>0</extrude><altitudeMode>absolute</altitudeMode><coordinates>\n");
			foreach (var q in p) sb.Append(q[2].ToString("F5", C)).Append(',').Append(q[1].ToString("F5", C)).Append(',').Append((q[3] / 3.28084).ToString("F0", C)).Append('\n');
			sb.Append("</coordinates></LineString></Placemark>\n</Document></kml>\n");
			return sb.ToString();
		}
	}
}
