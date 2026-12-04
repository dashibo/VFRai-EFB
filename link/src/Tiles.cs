// Map tiles for the device page, fetched by the Link and kept on disk:
//   /api/tiles/ofm/<z>/<x>/<y>.png   VFR overlay of open flightmaps (airspaces, airfields, frequencies),
//                                    a transparent layer, zoom 7 - 12, Europe
//   /api/tiles/dem/<z>/<x>/<y>.png   elevation (Terrain Tiles on AWS, "terrarium" PNG: metres in R/G/B),
//                                    zoom 0 - 13, worldwide - the device page shades the terrain from it
// Each tile is fetched once (also when two devices ask at the same time), kept in
// %LOCALAPPDATA%\VFRaTc-Link\tiles and handed out from there: less data on the phone, less load
// on the providers, and the page gets everything from its own origin. An old tile is still used
// when the web cannot be reached. The folder is trimmed to MAX_MB on start.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace VfrLink
{
	public class Tiles
	{
		class Source
		{
			public string Url; public int MinZ, MaxZ, KeepDays;
		}

		static readonly Dictionary<string, Source> SOURCES = new Dictionary<string, Source>
		{
			["ofm"] = new Source { Url = "https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}.png?path=latest/aero/latest", MinZ = 7, MaxZ = 12, KeepDays = 7 },
			["dem"] = new Source { Url = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", MinZ = 0, MaxZ = 13, KeepDays = 365 },
		};
		const long MAX_MB = 800, TRIM_TO_MB = 600;

		public static string Folder
		{
			get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VFRaTc-Link", "tiles"); }
		}

		public Action<string> Log = s => { };
		readonly HttpClient http;
		readonly SemaphoreSlim parallel = new SemaphoreSlim(6, 6);       // at most 6 downloads at a time
		readonly ConcurrentDictionary<string, Task<byte[]>> running = new ConcurrentDictionary<string, Task<byte[]>>();
		int failures;

		public Tiles(string version)
		{
			http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
			http.DefaultRequestHeaders.UserAgent.ParseAdd("VFRaTc-Link/" + version);
		}

		// rain radar of RainViewer: /api/tiles/rv/<frame>/<z>/<x>/<y>.png (frame: the path id of
		// /api/wx/radar, 12 hex letters), zoom 0 - 7 (the free service), kept while the frame is new
		const string RADAR_URL = "https://tilecache.rainviewer.com/v2/radar/{f}/256/{z}/{x}/{y}/2/1_1.png";

		// "/api/tiles/ofm/9/269/173.png" -> the tile, or null (unknown / out of range: 404)
		public async Task<ApiResult> Get(string path)
		{
			var p = path.Substring("/api/tiles/".Length).Split('/');
			if (p.Length == 5 && p[0] == "rv") return await Radar(p);
			if (p.Length != 4 || !p[3].EndsWith(".png")) return null;
			Source src;
			int z, x, y;
			if (!SOURCES.TryGetValue(p[0], out src) || !int.TryParse(p[1], out z) || !int.TryParse(p[2], out x) || !int.TryParse(p[3].Substring(0, p[3].Length - 4), out y)) return null;
			if (z < src.MinZ || z > src.MaxZ || x < 0 || y < 0 || x >= (1 << z) || y >= (1 << z)) return null;
			string file = Path.Combine(Folder, p[0], z.ToString(), x.ToString(), y + ".png");
			var fi = new FileInfo(file);
			if (fi.Exists && fi.Length > 0 && (DateTime.Now - fi.LastWriteTime).TotalDays < src.KeepDays)
				return ApiResult.Png(File.ReadAllBytes(file), 86400);
			string url = src.Url.Replace("{z}", z.ToString()).Replace("{x}", x.ToString()).Replace("{y}", y.ToString());
			byte[] b = null;
			try { b = await running.GetOrAdd(file, k => Fetch(url, file)); }
			finally { running.TryRemove(file, out _); }
			if (b != null) return ApiResult.Png(b, 86400);
			// the web did not answer: an old copy is better than nothing
			if (fi.Exists && fi.Length > 0) return ApiResult.Png(File.ReadAllBytes(file), 600);
			return new ApiResult { Code = 502, Body = "{\"error\":\"tile not reachable\"}" };
		}

		async Task<ApiResult> Radar(string[] p)
		{
			int z, x, y;
			string f = p[1];
			if (f.Length < 6 || f.Length > 40 || !f.All(char.IsLetterOrDigit)) return null;
			if (!p[4].EndsWith(".png") || !int.TryParse(p[2], out z) || !int.TryParse(p[3], out x) || !int.TryParse(p[4].Substring(0, p[4].Length - 4), out y)) return null;
			if (z < 0 || z > 7 || x < 0 || y < 0 || x >= (1 << z) || y >= (1 << z)) return null;
			string file = Path.Combine(Folder, "rv", f, z.ToString(), x.ToString(), y + ".png");
			var fi = new FileInfo(file);
			if (fi.Exists && fi.Length > 0) return ApiResult.Png(File.ReadAllBytes(file), 3600);
			string url = RADAR_URL.Replace("{f}", f).Replace("{z}", z.ToString()).Replace("{x}", x.ToString()).Replace("{y}", y.ToString());
			byte[] b = null;
			try { b = await running.GetOrAdd(file, k => Fetch(url, file)); }
			finally { running.TryRemove(file, out _); }
			return b != null ? ApiResult.Png(b, 3600) : new ApiResult { Code = 502, Body = "{\"error\":\"radar not reachable\"}" };
		}

		async Task<byte[]> Fetch(string url, string file)
		{
			await parallel.WaitAsync();
			try
			{
				using (var r = await http.GetAsync(url))
				{
					if (!r.IsSuccessStatusCode) { Fail(url, "HTTP " + (int)r.StatusCode); return null; }
					var b = await r.Content.ReadAsByteArrayAsync();
					if (b.Length < 8 || b[0] != 0x89 || b[1] != 0x50) { Fail(url, "not a PNG"); return null; }
					Directory.CreateDirectory(Path.GetDirectoryName(file));
					string tmp = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
					File.WriteAllBytes(tmp, b);
					File.Move(tmp, file, true);
					Interlocked.Exchange(ref failures, 0);
					return b;
				}
			}
			catch (Exception e) { Fail(url, e.Message); return null; }
			finally { parallel.Release(); }
		}

		void Fail(string url, string why)
		{
			// one line, not one per tile, while the web is away
			if (Interlocked.Increment(ref failures) == 1) Log("tiles: " + why + " (" + new Uri(url).Host + ")");
		}

		// on start: the cache folder back under MAX_MB (the oldest tiles go first)
		public void Trim()
		{
			Task.Run(() =>
			{
				try
				{
					if (!Directory.Exists(Folder)) return;
					var files = new DirectoryInfo(Folder).GetFiles("*", SearchOption.AllDirectories);
					long total = files.Sum(f => f.Length);
					foreach (var f in files.Where(f => f.Name.EndsWith(".tmp"))) { try { f.Delete(); } catch { } }
					// radar pictures: only of the last hours
					string rv = Path.Combine(Folder, "rv");
					if (Directory.Exists(rv))
						foreach (var d in new DirectoryInfo(rv).GetDirectories())
							if ((DateTime.Now - d.LastWriteTime).TotalHours > 3) { try { d.Delete(true); } catch { } }
					if (total < MAX_MB * 1024 * 1024) return;
					foreach (var f in files.Where(f => f.Name.EndsWith(".png")).OrderBy(f => f.LastWriteTime))
					{
						if (total < TRIM_TO_MB * 1024 * 1024) break;
						try { total -= f.Length; f.Delete(); } catch { }
					}
					Log("tiles: cache trimmed to " + total / 1024 / 1024 + " MB");
				}
				catch (Exception e) { Log("tiles: trim " + e.Message); }
			});
		}
	}
}
