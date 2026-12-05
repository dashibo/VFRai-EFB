// Installer and uninstaller of VFRaTc - built into VFRaTc-Link.exe. The release ships the same .exe as
// VFRaTc-Setup-<version>.exe: it has the EFB package inside (resource setup/package.zip, made by
// link\build.ps1 from the package without Link\) plus SimConnect.dll and the autostart scripts (setup/Link/...).
//   VFRaTc-Setup-<version>.exe  (or VFRaTc-Link.exe --setup)   the installer window
//   ... --setup --silent [--community DIR] [--no-autostart] [--no-firewall] [--no-shortcuts] [--desktop]
//       [--updates] [--no-start] [--log FILE]                        without a window (tests, scripts)
//   VFRaTc-Link.exe --uninstall [--silent]                          remove VFRaTc (Windows: Apps > Installed apps)
// What it does, everything it can do by itself:
//   - finds the Community folder of MSFS 2024 (Store / Game Pass and Steam: InstalledPackagesPath in UserCfg.opt)
//   - closes VFRaTc Link if it runs from there, refuses while the sim runs (its files are in use)
//   - puts kobiwaldi-vfratc into Community (an old version is replaced), the Link .exe = this .exe
//   - Start menu entry (and on the desktop if wanted), entry in Windows "Installed apps" (HKCU, no admin)
//   - starts VFRaTc Link with the sim (exe.xml via Install-Autostart.ps1), if wanted
//   - firewall rule for phones and tablets (Windows asks for permission once), if wanted
//   - update check on GitHub turned on, if wanted (off otherwise, as always)
//   - starts VFRaTc Link
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace VfrLink
{
	public class SetupOptions
	{
		public string Community = "";
		public bool Autostart = true, Firewall = true, StartMenu = true, Desktop = false, Updates = false, StartLink = true;
	}

	public static class Setup
	{
		public const string PackageName = "kobiwaldi-vfratc";
		public const string AppName = "VFRaTc & RESQaTc";
		const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\VFRaTc";
		const string LinkExe = "VFRaTc-Link.exe";

		public static bool IsSetupMode(string[] args)
		{
			if (args.Contains("--setup") || args.Contains("--uninstall")) return true;
			var name = Path.GetFileNameWithoutExtension(Environment.ProcessPath ?? "");
			return name.StartsWith("VFRaTc-Setup", StringComparison.OrdinalIgnoreCase);
		}

		public static bool HasPayload { get { return Res("setup/package.zip") != null; } }

		static Stream Res(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }

		// the Community folders MSFS 2024 uses (Store / Game Pass and Steam): (label, path)
		public static List<Tuple<string, string>> FindCommunity()
		{
			var list = new List<Tuple<string, string>>();
			var cfgs = new[]
			{
				Tuple.Create("Microsoft Store / Game Pass", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache\UserCfg.opt")),
				Tuple.Create("Steam", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft Flight Simulator 2024\UserCfg.opt")),
			};
			foreach (var c in cfgs)
			{
				try
				{
					if (!File.Exists(c.Item2)) continue;
					foreach (var line in File.ReadAllLines(c.Item2))
					{
						var t = line.Trim();
						if (!t.StartsWith("InstalledPackagesPath", StringComparison.OrdinalIgnoreCase)) continue;
						var p = t.Substring("InstalledPackagesPath".Length).Trim().Trim('"');
						var com = Path.Combine(p, "Community");
						if (Directory.Exists(com) && !list.Any(x => string.Equals(x.Item2, com, StringComparison.OrdinalIgnoreCase))) list.Add(Tuple.Create(c.Item1, com));
					}
				}
				catch { /* unreadable: next */ }
			}
			return list;
		}

		// ---- install ---------------------------------------------------------------------------------
		public static void Install(SetupOptions o, Action<string> log)
		{
			if (!HasPayload) throw new InvalidOperationException("This .exe has no VFRaTc package inside - use VFRaTc-Setup-<version>.exe from the release.");
			if (string.IsNullOrWhiteSpace(o.Community) || !Directory.Exists(o.Community)) throw new InvalidOperationException("The Community folder was not found: " + o.Community);
			if (Updater.SimRunning()) throw new InvalidOperationException("Close Microsoft Flight Simulator first - its files are in use.");
			string pkg = Path.Combine(o.Community, PackageName), link = Path.Combine(pkg, "Link"), exe = Path.Combine(link, LinkExe);
			string self = Environment.ProcessPath;
			if (self.StartsWith(pkg + "\\", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Start the installer from outside the package (VFRaTc-Setup-<version>.exe), not from " + pkg + ".");

			CloseLinks(pkg, log);
			// the new package next to the old one first, then swap: an error leaves the old one as it was
			string fresh = pkg + ".new", old = pkg + ".old";
			if (Directory.Exists(fresh)) Directory.Delete(fresh, true);
			if (Directory.Exists(old)) Directory.Delete(old, true);
			log("Unpacking VFRaTc " + Hub.Version + " ...");
			using (var z = new ZipArchive(Res("setup/package.zip"), ZipArchiveMode.Read)) z.ExtractToDirectory(fresh);
			string fl = Path.Combine(fresh, "Link");
			Directory.CreateDirectory(fl);
			foreach (var r in Assembly.GetExecutingAssembly().GetManifestResourceNames().Where(n => n.StartsWith("setup/Link/")))
				using (var s = Res(r)) using (var f = File.Create(Path.Combine(fl, r.Substring("setup/Link/".Length)))) s.CopyTo(f);
			File.Copy(self, Path.Combine(fl, LinkExe), true);
			if (!File.Exists(Path.Combine(fresh, "manifest.json")) || !File.Exists(Path.Combine(fresh, "layout.json"))) throw new InvalidDataException("The package inside this installer is broken.");
			if (Directory.Exists(pkg)) { log("Replacing the old version ..."); Directory.Move(pkg, old); }
			try { Directory.Move(fresh, pkg); }
			catch { if (Directory.Exists(old) && !Directory.Exists(pkg)) Directory.Move(old, pkg); throw; }
			if (Directory.Exists(old)) { try { Directory.Delete(old, true); } catch { log("Note: the old folder " + old + " could not be deleted - delete it by hand."); } }
			log("Installed: " + pkg);

			Register(pkg, exe);
			log("Added to Windows \"Installed apps\" (uninstall there).");
			if (o.StartMenu) { Shortcut(StartMenuLink(), exe); log("Start menu: VFRaTc Link"); }
			if (o.Desktop) { Shortcut(DesktopLink(), exe); log("Desktop: VFRaTc Link"); }
			if (o.Updates)
			{
				var c = Config.Load(); c.CheckUpdates = true; c.Save();
				log("Update check on GitHub: on");
			}
			if (o.Autostart)
			{
				string r = RunScript(Path.Combine(link, "Install-Autostart.ps1"), "");
				log(r.Contains("Added") || r.Contains("Updated") ? "VFRaTc Link starts with the sim (exe.xml)." : "Autostart: " + r.Trim());
			}
			if (o.Firewall)
			{
				var c = Config.Load();
				string err = Net.AddFirewallRule(c.HttpPort, c.HttpsPort, exe);
				log(err.Length == 0 ? "Firewall: phones and tablets allowed (home network)." : "Firewall: " + err + " - click \"Allow devices\" in VFRaTc Link later.");
			}
			if (o.StartLink)
			{
				Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = link });
				log("VFRaTc Link started.");
			}
		}

		// VFRaTc Link processes that run from the package folder (not others, e.g. a development copy)
		static void CloseLinks(string pkg, Action<string> log)
		{
			int me = Environment.ProcessId;
			foreach (var p in Process.GetProcessesByName("VFRaTc-Link"))
			{
				try
				{
					if (p.Id == me) continue;
					string path = "";
					try { path = p.MainModule.FileName; } catch { }
					if (!path.StartsWith(pkg + "\\", StringComparison.OrdinalIgnoreCase)) continue;
					log("Closing VFRaTc Link ...");
					p.CloseMainWindow();
					if (!p.WaitForExit(5000)) { p.Kill(); p.WaitForExit(5000); }
				}
				catch { }
				finally { p.Dispose(); }
			}
		}

		static void Register(string pkg, string exe)
		{
			using (var k = Registry.CurrentUser.CreateSubKey(UninstallKey))
			{
				k.SetValue("DisplayName", AppName);
				k.SetValue("DisplayVersion", Hub.Version);
				k.SetValue("Publisher", "kobiwaldi");
				k.SetValue("InstallLocation", pkg);
				k.SetValue("DisplayIcon", exe);
				k.SetValue("UninstallString", "\"" + exe + "\" --uninstall");
				k.SetValue("QuietUninstallString", "\"" + exe + "\" --uninstall --silent");
				k.SetValue("URLInfoAbout", "https://github.com/" + (Updater.Repo ?? "dashibo/VFRai-EFB"));
				k.SetValue("NoModify", 1, RegistryValueKind.DWord);
				k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
				long kb = 0;
				try { kb = new DirectoryInfo(pkg).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024; } catch { }
				k.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, kb), RegistryValueKind.DWord);
			}
		}

		// after an update (Update.cs): "Installed apps" shows the new version
		public static void RefreshRegistration()
		{
			try
			{
				var pkg = Updater.PackageDir();
				if (pkg == null) return;
				using (var k = Registry.CurrentUser.OpenSubKey(UninstallKey, true))
				{
					if (k == null || !string.Equals((k.GetValue("InstallLocation") as string ?? "").TrimEnd('\\'), pkg.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return;
					if ((k.GetValue("DisplayVersion") as string) != Hub.Version) k.SetValue("DisplayVersion", Hub.Version);
				}
			}
			catch { }
		}

		static string StartMenuLink() { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "VFRaTc Link.lnk"); }
		static string DesktopLink() { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "VFRaTc Link.lnk"); }

		// a .lnk over the Windows Script Host (COM, late bound)
		static void Shortcut(string lnk, string target)
		{
			var t = Type.GetTypeFromProgID("WScript.Shell");
			object sh = Activator.CreateInstance(t);
			try
			{
				object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
				var st = sc.GetType();
				st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { target });
				st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { Path.GetDirectoryName(target) });
				st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { target + ",0" });
				st.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { "VFRaTc on your phone, tablet or browser" });
				st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
				System.Runtime.InteropServices.Marshal.FinalReleaseComObject(sc);
			}
			finally { System.Runtime.InteropServices.Marshal.FinalReleaseComObject(sh); }
		}

		static string ShortcutTarget(string lnk)
		{
			var t = Type.GetTypeFromProgID("WScript.Shell");
			object sh = Activator.CreateInstance(t);
			try
			{
				object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
				string target = sc.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, sc, null) as string ?? "";
				System.Runtime.InteropServices.Marshal.FinalReleaseComObject(sc);
				return target;
			}
			finally { System.Runtime.InteropServices.Marshal.FinalReleaseComObject(sh); }
		}

		// does an exe.xml of the sim (Store / Steam) start this .exe?
		static bool AutostartPointsTo(string exe)
		{
			foreach (var dir in new[]
			{
				Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalCache"),
				Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Microsoft Flight Simulator 2024"),
			})
			{
				try
				{
					var f = Path.Combine(dir, "exe.xml");
					if (File.Exists(f) && File.ReadAllText(f).IndexOf(exe, StringComparison.OrdinalIgnoreCase) >= 0) return true;
				}
				catch { }
			}
			return false;
		}

		static string RunScript(string ps1, string extra)
		{
			if (!File.Exists(ps1)) return "script not found";
			var psi = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1 + "\" " + extra)
			{ UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
			using (var p = Process.Start(psi))
			{
				var o = p.StandardOutput.ReadToEndAsync();
				var e = p.StandardError.ReadToEndAsync();
				p.WaitForExit(60000);
				return o.Result + e.Result;
			}
		}

		// ---- uninstall -------------------------------------------------------------------------------
		// step 1 (from the package): a copy in %TEMP% does the work, so the package .exe is not in use
		public static int StartUninstall(bool silent)
		{
			var pkg = Updater.PackageDir();
			if (pkg == null)
			{
				if (!silent) MessageBox.Show("VFRaTc Link does not run from an installed package (kobiwaldi-vfratc\\Link).", AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
				return 1;
			}
			bool purge = false;
			if (!silent)
			{
				if (MessageBox.Show("Remove " + AppName + " from\n" + pkg + " ?\n\nThe EFB app, VFRaTc Link, its autostart, firewall rule and shortcuts are removed.",
					AppName + " - uninstall", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 0;
				purge = MessageBox.Show("Also delete the settings and the saved map data of VFRaTc Link?\n(%APPDATA% and %LOCALAPPDATA%\\VFRaTc-Link)",
					AppName + " - uninstall", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
			}
			string tmp = Path.Combine(Path.GetTempPath(), "VFRaTc-uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
			File.Copy(Environment.ProcessPath, tmp, true);
			string a = "--uninstall --run \"" + pkg + "\" --wait-pid " + Environment.ProcessId + (silent ? " --silent" : "") + (purge ? " --purge" : "");
			Process.Start(new ProcessStartInfo(tmp, a) { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
			return 0;
		}

		// step 2 (the copy in %TEMP%)
		public static int RunUninstall(string pkg, bool silent, bool purge)
		{
			var log = new List<string>();
			try
			{
				if (Updater.SimRunning()) throw new InvalidOperationException("Close Microsoft Flight Simulator first - its files are in use.");
				if (!File.Exists(Path.Combine(pkg, "manifest.json")) || !string.Equals(Path.GetFileName(pkg), PackageName, StringComparison.OrdinalIgnoreCase))
					throw new InvalidOperationException("Not a VFRaTc package: " + pkg);
				CloseLinks(pkg, log.Add);
				// only what belongs to THIS package: autostart, firewall rule and shortcuts of another copy stay
				string exe = Path.Combine(pkg, "Link", LinkExe);
				string ps1 = Path.Combine(pkg, "Link", "Install-Autostart.ps1");
				if (File.Exists(ps1) && AutostartPointsTo(exe)) RunScript(ps1, "-Remove");
				if (Net.FirewallRuleFor(exe)) Net.RemoveFirewallRule();
				foreach (var l in new[] { StartMenuLink(), DesktopLink() }) { try { if (File.Exists(l) && string.Equals(ShortcutTarget(l), exe, StringComparison.OrdinalIgnoreCase)) File.Delete(l); } catch { } }
				Directory.Delete(pkg, true);
				try { Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false); } catch { }
				if (purge)
				{
					foreach (var d in new[] { Config.Folder, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "VFRaTc-Link") })
						try { if (Directory.Exists(d)) Directory.Delete(d, true); } catch { }
				}
				if (!silent) MessageBox.Show(AppName + " was removed.", AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
				return 0;
			}
			catch (Exception e)
			{
				if (!silent) MessageBox.Show("Uninstall did not finish:\n" + e.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
				return 1;
			}
			finally
			{
				// this copy in %TEMP% removes itself
				try
				{
					Process.Start(new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + Environment.ProcessPath + "\"")
					{ UseShellExecute = false, CreateNoWindow = true });
				}
				catch { }
			}
		}

		// ---- start: Program.cs ------------------------------------------------------------------------
		public static int Run(string[] args)
		{
			bool silent = args.Contains("--silent");
			int ri = Array.IndexOf(args, "--run");
			if (args.Contains("--uninstall"))
				return ri >= 0 && ri + 1 < args.Length ? RunUninstall(args[ri + 1], silent, args.Contains("--purge")) : StartUninstall(silent);
			if (silent)
			{
				var o = new SetupOptions
				{
					Autostart = !args.Contains("--no-autostart"), Firewall = !args.Contains("--no-firewall"), StartMenu = !args.Contains("--no-shortcuts"),
					Desktop = args.Contains("--desktop"), Updates = args.Contains("--updates"), StartLink = !args.Contains("--no-start"),
				};
				int ci = Array.IndexOf(args, "--community");
				o.Community = ci >= 0 && ci + 1 < args.Length ? args[ci + 1] : (FindCommunity().Select(x => x.Item2).FirstOrDefault() ?? "");
				// no console (Windows program): --log FILE for tests and scripts
				int li = Array.IndexOf(args, "--log");
				string logFile = li >= 0 && li + 1 < args.Length ? args[li + 1] : null;
				Action<string> log = t => { if (logFile != null) File.AppendAllText(logFile, t + Environment.NewLine); };
				try { Install(o, log); log("OK"); return 0; }
				catch (Exception e) { log("ERROR " + e.Message); return 1; }
			}
			Application.Run(new SetupForm());
			return 0;
		}
	}

	// the installer window (same look as VFRaTc Link)
	public class SetupForm : Form
	{
		static readonly Color BG = Color.FromArgb(0x12, 0x15, 0x19), CARD = Color.FromArgb(0x1a, 0x1e, 0x23), TEXT = Color.FromArgb(0xe6, 0xe8, 0xec),
			DIM = Color.FromArgb(0x7d, 0x86, 0x90), BLUE = Color.FromArgb(0x6a, 0xa7, 0xe0), GREEN = Color.FromArgb(0x46, 0xc2, 0x8a), RED = Color.FromArgb(0xe0, 0x6a, 0x5a);
		readonly ComboBox community = new ComboBox();
		readonly CheckBox autostart = new CheckBox(), firewall = new CheckBox(), startMenu = new CheckBox(), desktop = new CheckBox(), updates = new CheckBox(), startLink = new CheckBox();
		readonly Button browse = new Button(), install = new Button(), close = new Button();
		readonly TextBox log = new TextBox();
		bool done;

		public SetupForm()
		{
			Text = "Install " + Setup.AppName + " " + Hub.Version;
			BackColor = BG; ForeColor = TEXT;
			Font = new Font("Segoe UI", 10f);
			FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false;
			StartPosition = FormStartPosition.CenterScreen;
			ClientSize = new Size(720, 600);
			try { Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath); } catch { }

			var title = new Label { Text = "VFRaTc & RESQaTc", UseMnemonic = false, Location = new Point(28, 20), Size = new Size(660, 40), ForeColor = TEXT, Font = new Font("Consolas", 20f, FontStyle.Bold) };
			Controls.Add(title);
			Add(new Label { Text = "VFR Radio Companion and SkyOps Rescue for SayIntentions.AI - MSFS 2024 - version " + Hub.Version, Location = new Point(30, 62), Size = new Size(660, 22), ForeColor = DIM, Font = new Font("Segoe UI", 9f) });

			Add(new Label { Text = "COMMUNITY FOLDER", Location = new Point(30, 102), Size = new Size(300, 20), ForeColor = DIM, Font = new Font("Segoe UI", 8.5f, FontStyle.Bold) });
			community.Location = new Point(30, 124); community.Size = new Size(540, 28);
			community.DropDownStyle = ComboBoxStyle.DropDown;
			// the field holds only the path; where it was found (Store / Steam) is shown below it
			var found = Setup.FindCommunity();
			foreach (var c in found) community.Items.Add(c.Item2);
			Controls.Add(community);
			var hint = new Label { Location = new Point(30, 156), Size = new Size(660, 20), Font = new Font("Segoe UI", 8.5f) };
			Add(hint);
			Action showHint = () =>
			{
				var f = found.FirstOrDefault(x => string.Equals(x.Item2, Folder(), StringComparison.OrdinalIgnoreCase));
				if (f != null) { hint.Text = "Found in the MSFS 2024 settings (" + f.Item1 + "). An older VFRaTc there is replaced."; hint.ForeColor = DIM; }
				else if (found.Count == 0 && Folder().Length == 0) { hint.Text = "MSFS 2024 was not found - choose its Community folder (Packages\\Community)."; hint.ForeColor = RED; }
				else { hint.Text = "Your own choice. An older VFRaTc there is replaced."; hint.ForeColor = DIM; }
			};
			community.TextChanged += (s, e) => showHint();
			if (community.Items.Count > 0) community.SelectedIndex = 0;
			showHint();
			Btn(browse, "Browse ...", 580, 122, 110);
			browse.Click += (s, e) =>
			{
				using (var d = new FolderBrowserDialog { Description = "The Community folder of MSFS 2024", UseDescriptionForTitle = true })
					if (d.ShowDialog(this) == DialogResult.OK) community.Text = d.SelectedPath;
			};

			Add(new Label { Text = "VFRATC LINK (PHONE / TABLET / BROWSER)", Location = new Point(30, 192), Size = new Size(400, 20), ForeColor = DIM, Font = new Font("Segoe UI", 8.5f, FontStyle.Bold) });
			int y = 214;
			Chk(autostart, "Start VFRaTc Link with the sim (and close it with the sim)", true, ref y);
			Chk(firewall, "Allow phones and tablets on the home network (Windows asks once)", true, ref y);
			Chk(startMenu, "Start menu entry", true, ref y);
			Chk(desktop, "Shortcut on the desktop", false, ref y);
			Chk(updates, "Check for updates on GitHub (once a day, nothing about you is sent)", false, ref y);
			Chk(startLink, "Start VFRaTc Link when done", true, ref y);

			log.Location = new Point(30, y + 10); log.Size = new Size(660, 600 - y - 80);
			log.Multiline = true; log.ReadOnly = true; log.ScrollBars = ScrollBars.Vertical;
			log.BackColor = CARD; log.ForeColor = TEXT; log.BorderStyle = BorderStyle.None; log.Font = new Font("Consolas", 9f);
			log.Text = Setup.HasPayload ? "Close Microsoft Flight Simulator, then click Install." : "This .exe has no VFRaTc package inside - use VFRaTc-Setup-<version>.exe.";
			Controls.Add(log);

			Btn(install, "Install", 450, 552, 120);
			install.BackColor = Color.FromArgb(0x2f, 0x9d, 0x68); install.FlatAppearance.BorderColor = GREEN; install.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
			install.Enabled = Setup.HasPayload;
			install.Click += async (s, e) => await DoInstall();
			Btn(close, "Close", 580, 552, 110);
			close.Click += (s, e) => Close();
			AcceptButton = install;
		}

		string Folder() { return community.Text.Trim().Trim('"').TrimEnd('\\'); }

		async Task DoInstall()
		{
			if (done) return;
			var o = new SetupOptions
			{
				Community = Folder(), Autostart = autostart.Checked, Firewall = firewall.Checked, StartMenu = startMenu.Checked,
				Desktop = desktop.Checked, Updates = updates.Checked, StartLink = startLink.Checked,
			};
			if (!Directory.Exists(o.Community)) { MessageBox.Show(this, "This folder does not exist:\n" + o.Community, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
			if (!string.Equals(Path.GetFileName(o.Community.TrimEnd('\\')), "Community", StringComparison.OrdinalIgnoreCase) &&
				MessageBox.Show(this, "The folder is not called \"Community\":\n" + o.Community + "\n\nInstall there anyway?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
			install.Enabled = false;
			log.Text = "";
			Action<string> add = t => { if (InvokeRequired) BeginInvoke((Action)(() => Append(t))); else Append(t); };
			try
			{
				await Task.Run(() => Setup.Install(o, add));
				done = true;
				Append("");
				Append("Done. Start the sim - VFRaTc is an app on the aircraft's EFB tablet." + (o.StartLink ? " Scan the QR code in the VFRaTc Link window with your phone or tablet." : ""));
				install.Text = "Installed";
				close.Text = "Finish";
				close.Focus();
			}
			catch (Exception ex)
			{
				Append("");
				Append("Not installed: " + ex.Message);
				install.Enabled = true;
			}
		}

		void Append(string t) { log.AppendText(t + Environment.NewLine); }

		void Add(Control c) { c.BackColor = Color.Transparent; Controls.Add(c); }

		void Chk(CheckBox b, string t, bool on, ref int y)
		{
			b.Text = t; b.Checked = on; b.Location = new Point(30, y); b.Size = new Size(660, 26); b.ForeColor = TEXT; b.BackColor = Color.Transparent;
			Controls.Add(b);
			y += 28;
		}

		void Btn(Button b, string t, int x, int y, int w)
		{
			b.Text = t; b.Location = new Point(x, y); b.Size = new Size(w, 32);
			b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderColor = BLUE; b.BackColor = CARD; b.ForeColor = TEXT;
			Controls.Add(b);
		}
	}
}
