// Update check and self-update of VFRaTc over GitHub Releases (repository from the build:
// <UpdateRepo> in VfrLink.csproj, put into the .exe as AssemblyMetadata "UpdateRepo").
//   - off by default; when on: at most every 20 hours, plus "Check now" in Settings
//   - GET https://api.github.com/repos/<repo>/releases/latest (fixed User-Agent, nothing about the user)
//     404 = no release yet; drafts, pre-releases and tags without a version are ignored;
//     only a strictly newer version is offered (never a downgrade)
//   - the update is the WHOLE package (EFB app + Link, one version): the release assets
//       VFRaTc-<version>.zip          build\kobiwaldi-vfratc + README (tools\release.ps1)
//       VFRaTc-<version>.zip.sha256   "<sha256>  VFRaTc-<version>.zip"
//     no checksum = no update
//   - install only on a click, after confirmation, with the sim closed (its files are in use):
//     download to %TEMP%, check SHA-256, unpack, back up the package, replace it (files in use -
//     the running .exe and SimConnect.dll - are renamed to *.old first), on an error put the
//     backup back. Then the new .exe starts with --wait-pid <pid> and this one quits.
//     The next start deletes the *.old files.
//   - only for the finished single-file .exe (a debug build is a folder of files)
//   VFRaTc-Link.exe --test-update FILE   self-test of this file (build.ps1), writes "ok" or the errors
//   VFRaTc-Link.exe --check-update FILE  asks GitHub once and writes what the window would show (test)
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Threading.Tasks;

namespace VfrLink
{
	public sealed class ReleaseInfo
	{
		public Version Version;
		public string Tag = "", PageUrl = "", Notes = "";
		public string ZipName, ZipUrl, ShaUrl;      // null when the release lacks them
		public long ZipSize;
	}

	// pure logic, no I/O (self-test below)
	public static class Releases
	{
		public const string Prefix = "VFRaTc-";

		// "v1.2.3", "1.2", "v0.4.0-beta" -> version (suffix ignored); null if there is none
		public static Version ParseTag(string tag)
		{
			if (string.IsNullOrWhiteSpace(tag)) return null;
			var t = tag.Trim().TrimStart('v', 'V');
			int cut = t.IndexOfAny(new[] { '-', '+', ' ' });
			if (cut >= 0) t = t.Substring(0, cut);
			Version v;
			if (!Version.TryParse(t, out v)) return null;
			return new Version(v.Major, v.Minor, Math.Max(0, v.Build));
		}

		// the answer of /releases/latest; null for drafts, pre-releases and tags without a version
		public static ReleaseInfo Parse(string json)
		{
			using (var doc = JsonDocument.Parse(json))
			{
				var r = doc.RootElement;
				if (r.ValueKind != JsonValueKind.Object || Bool(r, "draft") || Bool(r, "prerelease")) return null;
				var tag = Str(r, "tag_name");
				var version = ParseTag(tag);
				if (version == null) return null;
				var info = new ReleaseInfo { Version = version, Tag = tag, PageUrl = Str(r, "html_url") ?? "", Notes = Str(r, "body") ?? "" };
				string want = Prefix + version.ToString(3) + ".zip";
				JsonElement assets;
				if (r.TryGetProperty("assets", out assets) && assets.ValueKind == JsonValueKind.Array)
				{
					foreach (var a in assets.EnumerateArray())
					{
						string name = Str(a, "name"), url = Str(a, "browser_download_url");
						if (string.Equals(name, want, StringComparison.OrdinalIgnoreCase))
						{
							info.ZipName = name; info.ZipUrl = url;
							JsonElement s; long n;
							info.ZipSize = a.TryGetProperty("size", out s) && s.TryGetInt64(out n) ? n : 0;
						}
						else if (string.Equals(name, want + ".sha256", StringComparison.OrdinalIgnoreCase)) info.ShaUrl = url;
					}
				}
				return info;
			}
		}

		// "abc...  file.zip", "abc... *file.zip" or just the hash -> hex in lower case
		public static string ParseChecksum(string text)
		{
			var first = (text ?? "").Trim().Split(new[] { ' ', '\t', '\r', '\n', '*' }, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
			return first != null && first.Length == 64 && first.All(Uri.IsHexDigit) ? first.ToLowerInvariant() : null;
		}

		public static bool IsNewer(Version candidate, Version current)
		{
			return new Version(candidate.Major, candidate.Minor, Math.Max(0, candidate.Build)) >
				new Version(current.Major, current.Minor, Math.Max(0, current.Build));
		}

		// the release page is opened only on github.com
		public static bool SafePage(string url)
		{
			return !string.IsNullOrEmpty(url) && url.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase);
		}

		static string Str(JsonElement e, string n)
		{
			JsonElement v;
			return e.TryGetProperty(n, out v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
		}
		static bool Bool(JsonElement e, string n)
		{
			JsonElement v;
			return e.TryGetProperty(n, out v) && v.ValueKind == JsonValueKind.True;
		}
	}

	public static class Updater
	{
		static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
		static readonly HttpClient Download = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
		static Updater()
		{
			foreach (var h in new[] { Http, Download })
			{
				h.DefaultRequestHeaders.UserAgent.ParseAdd("VFRaTc-Updater");
				h.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
			}
		}

		public static readonly string Repo = ReadRepo();
		public static readonly Version Current = Normal(typeof(Updater).Assembly.GetName().Version);
		// the finished single-file .exe: no assembly path (the compiler warns about Location there - expected)
#pragma warning disable IL3000
		public static bool IsSingleFile { get { return string.IsNullOrEmpty(typeof(Updater).Assembly.Location); } }
#pragma warning restore IL3000

		static string ReadRepo()
		{
			var r = typeof(Updater).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>().FirstOrDefault(a => a.Key == "UpdateRepo");
			return r != null && !string.IsNullOrWhiteSpace(r.Value) && r.Value.Contains("/") ? r.Value.Trim() : null;
		}
		static Version Normal(Version v) { return v == null ? new Version(0, 0, 0) : new Version(v.Major, v.Minor, Math.Max(0, v.Build)); }

		// the newest release, or null when there is none yet
		public static async Task<ReleaseInfo> LatestAsync()
		{
			if (Repo == null) throw new InvalidOperationException("No GitHub repository in this build.");
			using (var res = await Http.GetAsync("https://api.github.com/repos/" + Repo + "/releases/latest"))
			{
				if (res.StatusCode == System.Net.HttpStatusCode.NotFound) return null;     // no release yet
				res.EnsureSuccessStatusCode();
				return Releases.Parse(await res.Content.ReadAsStringAsync());
			}
		}

		// the package this .exe belongs to: <package>\Link\VFRaTc-Link.exe
		public static string PackageDir()
		{
			var exe = Environment.ProcessPath ?? "";
			var link = Path.GetDirectoryName(exe);
			var pkg = link == null ? null : Path.GetDirectoryName(link);
			if (pkg == null || !string.Equals(Path.GetFileName(link), "Link", StringComparison.OrdinalIgnoreCase)) return null;
			return File.Exists(Path.Combine(pkg, "manifest.json")) && File.Exists(Path.Combine(pkg, "layout.json")) ? pkg : null;
		}

		public static bool SimRunning()
		{
			foreach (var n in new[] { "FlightSimulator2024", "FlightSimulator" })
			{
				var p = Process.GetProcessesByName(n);
				bool any = p.Length > 0;
				foreach (var x in p) x.Dispose();
				if (any) return true;
			}
			return false;
		}

		// why the update cannot be installed now ("" = it can)
		public static string CannotInstall(ReleaseInfo rel)
		{
			if (rel == null) return "No update.";
			if (rel.ZipUrl == null) return "The release " + rel.Tag + " has no " + Releases.Prefix + rel.Version.ToString(3) + ".zip.";
			if (rel.ShaUrl == null) return "The release " + rel.Tag + " has no checksum - no update.";
			if (!IsSingleFile) return "Updates work only with the finished VFRaTc-Link.exe.";
			if (PackageDir() == null) return "VFRaTc Link does not run from the package (kobiwaldi-vfratc\\Link).";
			if (SimRunning()) return "Close the simulator first - its files in the package are in use.";
			return "";
		}

		// download, check, replace the package. Returns the path of the .exe to start.
		public static async Task<string> InstallAsync(ReleaseInfo rel, IProgress<string> progress)
		{
			string why = CannotInstall(rel);
			if (why.Length > 0) throw new InvalidOperationException(why);
			string pkg = PackageDir(), exe = Environment.ProcessPath;
			string expected = Releases.ParseChecksum(await Http.GetStringAsync(rel.ShaUrl));
			if (expected == null) throw new InvalidDataException("The checksum file cannot be read.");
			string work = Path.Combine(Path.GetTempPath(), "VFRaTc-update-" + rel.Version.ToString(3));
			if (Directory.Exists(work)) Directory.Delete(work, true);
			Directory.CreateDirectory(work);
			try
			{
				string zip = Path.Combine(work, rel.ZipName);
				using (var res = await Download.GetAsync(rel.ZipUrl, HttpCompletionOption.ResponseHeadersRead))
				{
					res.EnsureSuccessStatusCode();
					long total = res.Content.Headers.ContentLength ?? rel.ZipSize, done = 0;
					int last = -1;
					using (var input = await res.Content.ReadAsStreamAsync())
					using (var output = File.Create(zip))
					{
						var buf = new byte[81920];
						int n;
						while ((n = await input.ReadAsync(buf, 0, buf.Length)) > 0)
						{
							await output.WriteAsync(buf, 0, n);
							done += n;
							int pct = total > 0 ? (int)(done * 100 / total) : -1;
							if (pct != last && progress != null) { last = pct; progress.Report("Downloading " + (pct >= 0 ? pct + " %" : (done / 1048576) + " MB")); }
						}
					}
				}
				if (progress != null) progress.Report("Checking the download ...");
				string actual;
				using (var f = File.OpenRead(zip)) actual = Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant();
				if (actual != expected) throw new InvalidDataException("The download does not match the checksum - discarded, nothing replaced.");
				if (progress != null) progress.Report("Installing ...");
				string unpacked = Path.Combine(work, "new");
				ZipFile.ExtractToDirectory(zip, unpacked);
				string fresh = Path.Combine(unpacked, Path.GetFileName(pkg));
				if (!Directory.Exists(fresh)) fresh = Directory.GetDirectories(unpacked).FirstOrDefault(d => File.Exists(Path.Combine(d, "manifest.json")));
				await Task.Run(() => Package.Replace(fresh, pkg, Path.Combine(work, "backup")));
				return exe;
			}
			finally
			{
				try { Directory.Delete(work, true); } catch { /* temp: Windows cleans it up */ }
			}
		}

		// started with --wait-pid: wait until the old one has quit
		public static void WaitFor(string[] args)
		{
			int i = Array.IndexOf(args, "--wait-pid"), pid;
			if (i < 0 || i + 1 >= args.Length || !int.TryParse(args[i + 1], out pid)) return;
			try { using (var old = Process.GetProcessById(pid)) old.WaitForExit(30000); }
			catch (ArgumentException) { /* already gone */ }
		}

		// the files renamed by the last update
		public static void CleanUpOld()
		{
			try
			{
				var dir = Path.GetDirectoryName(Environment.ProcessPath ?? "");
				if (dir == null) return;
				foreach (var f in Directory.GetFiles(dir, "*.old")) { try { File.Delete(f); } catch { /* still in use: next start */ } }
			}
			catch { }
		}

		public static void Restart(string exe)
		{
			Process.Start(new ProcessStartInfo(exe, "--wait-pid " + Environment.ProcessId) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) });
		}
	}

	// replacing the package folder with the new one
	public static class Package
	{
		// fresh: the unpacked new package; pkg: the installed one; backup: an empty folder for the old one
		public static void Replace(string fresh, string pkg, string backup)
		{
			if (fresh == null || !File.Exists(Path.Combine(fresh, "manifest.json")) || !File.Exists(Path.Combine(fresh, "layout.json")) ||
				!File.Exists(Path.Combine(fresh, "Link", "VFRaTc-Link.exe")))
				throw new InvalidDataException("The download is not a VFRaTc package.");
			CopyDir(pkg, backup);
			var renamed = new List<string>();
			try
			{
				// everything except Link: the old folders go, the new ones come (no files of old versions stay behind)
				foreach (var d in Directory.GetDirectories(pkg))
					if (!string.Equals(Path.GetFileName(d), "Link", StringComparison.OrdinalIgnoreCase)) Directory.Delete(d, true);
				foreach (var f in Directory.GetFiles(pkg)) File.Delete(f);
				foreach (var d in Directory.GetDirectories(fresh))
					if (!string.Equals(Path.GetFileName(d), "Link", StringComparison.OrdinalIgnoreCase)) CopyDir(d, Path.Combine(pkg, Path.GetFileName(d)));
				foreach (var f in Directory.GetFiles(fresh)) File.Copy(f, Path.Combine(pkg, Path.GetFileName(f)), true);
				// Link: file by file; a file in use (the running .exe, SimConnect.dll) is renamed first - Windows allows that
				string link = Path.Combine(pkg, "Link");
				Directory.CreateDirectory(link);
				foreach (var f in Directory.GetFiles(Path.Combine(fresh, "Link")))
				{
					string target = Path.Combine(link, Path.GetFileName(f));
					try { File.Copy(f, target, true); }
					catch (IOException)
					{
						string old = target + ".old";
						if (File.Exists(old)) File.Delete(old);
						File.Move(target, old);
						renamed.Add(target);
						File.Copy(f, target, true);
					}
					catch (UnauthorizedAccessException)
					{
						string old = target + ".old";
						if (File.Exists(old)) File.Delete(old);
						File.Move(target, old);
						renamed.Add(target);
						File.Copy(f, target, true);
					}
				}
			}
			catch
			{
				Restore(backup, pkg, renamed);
				throw;
			}
		}

		// on an error: the old package back as it was
		static void Restore(string backup, string pkg, List<string> renamed)
		{
			try
			{
				foreach (var t in renamed)
				{
					try { if (File.Exists(t)) File.Delete(t); File.Move(t + ".old", t); } catch { }
				}
				foreach (var d in Directory.GetDirectories(pkg))
					if (!string.Equals(Path.GetFileName(d), "Link", StringComparison.OrdinalIgnoreCase)) { try { Directory.Delete(d, true); } catch { } }
				foreach (var d in Directory.GetDirectories(backup))
					if (!string.Equals(Path.GetFileName(d), "Link", StringComparison.OrdinalIgnoreCase)) CopyDir(d, Path.Combine(pkg, Path.GetFileName(d)));
				foreach (var f in Directory.GetFiles(backup)) File.Copy(f, Path.Combine(pkg, Path.GetFileName(f)), true);
				string bl = Path.Combine(backup, "Link");
				if (Directory.Exists(bl))
					foreach (var f in Directory.GetFiles(bl)) { try { File.Copy(f, Path.Combine(pkg, "Link", Path.GetFileName(f)), true); } catch { } }
			}
			catch { /* as much as possible */ }
		}

		public static void CopyDir(string from, string to)
		{
			Directory.CreateDirectory(to);
			foreach (var f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)), true);
			foreach (var d in Directory.GetDirectories(from)) CopyDir(d, Path.Combine(to, Path.GetFileName(d)));
		}
	}

	// VFRaTc-Link.exe --test-update FILE / --check-update FILE
	public static class UpdateTest
	{
		public static int Check(string outFile)
		{
			string r;
			try
			{
				var rel = Updater.LatestAsync().GetAwaiter().GetResult();
				string nl = Environment.NewLine;
				r = "repo " + Updater.Repo + ", this " + Updater.Current + nl + (rel == null ? "no release" :
					"latest " + rel.Tag + " zip=" + (rel.ZipName ?? "-") + " sha=" + (rel.ShaUrl != null) + " newer=" + Releases.IsNewer(rel.Version, Updater.Current) +
					nl + "cannot install: " + Updater.CannotInstall(rel));
			}
			catch (Exception e) { r = "error: " + e.Message; }
			File.WriteAllText(outFile, r);
			return 0;
		}

		public static int Run(string outFile)
		{
			var err = new List<string>();
			Action<bool, string> ok = (c, what) => { if (!c) err.Add(what); };
			Func<string, string> V = t => { var v = Releases.ParseTag(t); return v == null ? "null" : v.ToString(); };
			ok(V("v0.4.0") == "0.4.0", "ParseTag v0.4.0");
			ok(V("V1.2") == "1.2.0", "ParseTag V1.2");
			ok(V("1.10.3-beta.1") == "1.10.3", "ParseTag 1.10.3-beta.1");
			ok(V("release-1") == "null", "ParseTag release-1");
			ok(V("") == "null", "ParseTag empty");
			ok(Releases.IsNewer(new Version(0, 5, 0), new Version(0, 4, 0, 0)), "IsNewer 0.5.0 > 0.4.0.0");
			ok(!Releases.IsNewer(new Version(0, 4, 0), new Version(0, 4, 0, 7)), "IsNewer 0.4.0 !> 0.4.0.7");
			ok(Releases.IsNewer(new Version(0, 10, 0), new Version(0, 9, 9)), "IsNewer 0.10.0 > 0.9.9");
			string sample = "{\"tag_name\":\"v1.1.0\",\"draft\":false,\"prerelease\":false,\"html_url\":\"https://github.com/o/r/releases/tag/v1.1.0\",\"body\":\"notes\",\"assets\":[" +
				"{\"name\":\"VFRaTc-1.1.0.zip\",\"size\":123,\"browser_download_url\":\"https://x/z\"},{\"name\":\"VFRaTc-1.1.0.zip.sha256\",\"browser_download_url\":\"https://x/s\"}," +
				"{\"name\":\"VFRaTc-00-cover.png\",\"browser_download_url\":\"https://x/p\"}]}";
			var r = Releases.Parse(sample);
			ok(r != null && r.Version.ToString() == "1.1.0" && r.ZipUrl == "https://x/z" && r.ShaUrl == "https://x/s" && r.ZipSize == 123, "Parse sample");
			ok(Releases.Parse(sample.Replace("\"draft\":false", "\"draft\":true")) == null, "Parse draft");
			ok(Releases.Parse(sample.Replace("\"prerelease\":false", "\"prerelease\":true")) == null, "Parse prerelease");
			ok(Releases.Parse(sample.Replace("v1.1.0\",\"draft", "nightly\",\"draft")) == null, "Parse non-version tag");
			ok(Releases.Parse("{\"message\":\"Not Found\"}") == null, "Parse not found");
			var noSha = Releases.Parse(sample.Replace("VFRaTc-1.1.0.zip.sha256", "other.txt"));
			ok(noSha != null && noSha.ShaUrl == null, "Parse without checksum");
			string h = new string('a', 64);
			ok(Releases.ParseChecksum(h + "  VFRaTc-1.1.0.zip") == h, "ParseChecksum two spaces");
			ok(Releases.ParseChecksum(h.ToUpperInvariant() + "\r\n") == h, "ParseChecksum line end");
			ok(Releases.ParseChecksum(h + " *VFRaTc-1.1.0.zip") == h, "ParseChecksum star");
			ok(Releases.ParseChecksum("junk") == null, "ParseChecksum junk");
			ok(Releases.SafePage("https://github.com/o/r") && !Releases.SafePage("https://evil.example/") && !Releases.SafePage("http://github.com/"), "SafePage");
			// the package swap, with the old .exe "running" (open, rename allowed) - as in the real update
			string tmp = Path.Combine(Path.GetTempPath(), "vfratc-update-test-" + Guid.NewGuid().ToString("N"));
			try
			{
				string pkg = Path.Combine(tmp, "kobiwaldi-vfratc"), fresh = Path.Combine(tmp, "new", "kobiwaldi-vfratc");
				Write(Path.Combine(pkg, "manifest.json"), "old"); Write(Path.Combine(pkg, "layout.json"), "old");
				Write(Path.Combine(pkg, "html_ui", "gone.js"), "old"); Write(Path.Combine(pkg, "Link", "VFRaTc-Link.exe"), "old exe");
				Write(Path.Combine(pkg, "Link", "SimConnect.dll"), "old dll");
				Write(Path.Combine(fresh, "manifest.json"), "new"); Write(Path.Combine(fresh, "layout.json"), "new");
				Write(Path.Combine(fresh, "html_ui", "app.js"), "new"); Write(Path.Combine(fresh, "Link", "VFRaTc-Link.exe"), "new exe");
				Write(Path.Combine(fresh, "Link", "SimConnect.dll"), "new dll");
				using (new FileStream(Path.Combine(pkg, "Link", "VFRaTc-Link.exe"), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
					Package.Replace(fresh, pkg, Path.Combine(tmp, "backup"));
				ok(File.ReadAllText(Path.Combine(pkg, "manifest.json")) == "new", "Replace manifest");
				ok(File.Exists(Path.Combine(pkg, "html_ui", "app.js")) && !File.Exists(Path.Combine(pkg, "html_ui", "gone.js")), "Replace html_ui");
				ok(File.ReadAllText(Path.Combine(pkg, "Link", "VFRaTc-Link.exe")) == "new exe", "Replace running exe");
				ok(File.Exists(Path.Combine(pkg, "Link", "VFRaTc-Link.exe.old")), "Old exe renamed");
				ok(File.ReadAllText(Path.Combine(pkg, "Link", "SimConnect.dll")) == "new dll", "Replace dll");
				// a broken download: nothing changes
				string bad = Path.Combine(tmp, "bad", "kobiwaldi-vfratc");
				Write(Path.Combine(bad, "manifest.json"), "bad");
				bool threw = false;
				try { Package.Replace(bad, pkg, Path.Combine(tmp, "backup2")); } catch (InvalidDataException) { threw = true; }
				ok(threw && File.ReadAllText(Path.Combine(pkg, "manifest.json")) == "new", "Replace refuses a broken package");
			}
			catch (Exception e) { err.Add("package test: " + e.Message); }
			finally { try { Directory.Delete(tmp, true); } catch { } }
			File.WriteAllText(outFile, err.Count == 0 ? "ok" : string.Join(Environment.NewLine, err));
			return err.Count == 0 ? 0 : 1;
		}

		static void Write(string path, string text)
		{
			Directory.CreateDirectory(Path.GetDirectoryName(path));
			File.WriteAllText(path, text);
		}
	}
}
