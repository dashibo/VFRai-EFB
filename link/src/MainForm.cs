// The window of VFRaTc Link: QR code and address for the devices, what is connected,
// firewall and network checks, settings.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace VfrLink
{
	public class MainForm : Form
	{
		static readonly Color BG = Color.FromArgb(0x14, 0x18, 0x1c), CARD = Color.FromArgb(0x1c, 0x22, 0x28), TEXT = Color.FromArgb(0xd8, 0xd8, 0xe0),
			DIM = Color.FromArgb(0x80, 0x88, 0x90), BLUE = Color.FromArgb(0x5b, 0x9b, 0xd8), GREEN = Color.FromArgb(0x3c, 0xb8, 0x78),
			ORANGE = Color.FromArgb(0xe0, 0xa0, 0x40), RED = Color.FromArgb(0xd0, 0x60, 0x60);

		readonly Hub hub;
		readonly QrBox qr = new QrBox();
		readonly LinkLabel url = new LinkLabel();
		readonly Label plain = new Label(), others = new Label(), error = new Label();
		readonly Label devicesV = new Label(), firewallV = new Label(), networkV = new Label(), siV = new Label(), simV = new Label();
		readonly Button allow = new Button(), settings = new Button(), open = new Button(), kick = new Button(), install = new Button();
		readonly LinkLabel updateL = new LinkLabel();
		string updateTold = "";
		bool installing;
		readonly NotifyIcon tray = new NotifyIcon();
		readonly Timer slow = new Timer { Interval = 30000 };
		bool firewallOk, checking, trayTold, blockTold;
		string profile = "";

		public MainForm(Hub h)
		{
			hub = h;
			Text = "VFRaTc Link";
			BackColor = BG;
			ForeColor = TEXT;
			Font = new Font("Segoe UI", 10f);
			FormBorderStyle = FormBorderStyle.FixedSingle;
			MaximizeBox = false;
			ClientSize = new Size(820, 520);
			StartPosition = FormStartPosition.CenterScreen;
			try { Icon = Icon.ExtractAssociatedIcon(Net.ExePath); } catch { }

			qr.Location = new Point(24, 24);
			qr.Size = new Size(300, 300);
			Controls.Add(qr);
			Controls.Add(Lbl("Scan with the phone or tablet", 24, 334, 300, DIM, 9f, ContentAlignment.MiddleCenter));
			Controls.Add(Lbl("(same Wi-Fi as this PC)", 24, 354, 300, DIM, 9f, ContentAlignment.MiddleCenter));

			int x = 350;
			var title = Lbl("VFRaTc Link", x, 20, 440, BLUE, 18f, ContentAlignment.MiddleLeft);
			title.Font = new Font("Consolas", 18f, FontStyle.Bold);
			Controls.Add(title);
			Controls.Add(Lbl("VFRaTc on your phone, tablet or browser - shared with the EFB", x, 56, 450, DIM, 9.5f, ContentAlignment.MiddleLeft));

			Controls.Add(Lbl("Open on the device:", x, 92, 440, DIM, 9f, ContentAlignment.MiddleLeft));
			url.Location = new Point(x, 112);
			url.Size = new Size(450, 26);
			url.Font = new Font("Consolas", 13f, FontStyle.Bold);
			url.LinkColor = BLUE; url.ActiveLinkColor = TEXT; url.VisitedLinkColor = BLUE;
			url.LinkClicked += (s, e) => OpenBrowser(hub.MainUrl);
			Controls.Add(url);
			Place(plain, x, 140, 450, DIM, 9f);
			Place(others, x, 160, 450, DIM, 8.5f);

			int y = 196;
			Controls.Add(Lbl("Devices", x, y, 110, DIM, 9.5f, ContentAlignment.MiddleLeft)); Place(devicesV, x + 110, y, 185, TEXT, 9f); devicesV.Height = 40;
			StyleButton(kick, "Disconnect all", x + 300, y - 4, 150);
			kick.Click += (s, e) => { hub.Server.KickAll("Disconnected on the sim PC."); Fill(); };
			y += 44;
			Controls.Add(Lbl("Firewall", x, y, 110, DIM, 9.5f, ContentAlignment.MiddleLeft)); Place(firewallV, x + 110, y, 200, TEXT, 9.5f);
			StyleButton(allow, "Allow devices", x + 300, y - 4, 150);
			allow.Click += async (s, e) => await AllowDevices();
			y += 30;
			Controls.Add(Lbl("Network", x, y, 110, DIM, 9.5f, ContentAlignment.MiddleLeft)); Place(networkV, x + 110, y, 340, TEXT, 9.5f); networkV.Height = 40; y += 44;
			Controls.Add(Lbl("SayIntentions", x, y, 110, DIM, 9.5f, ContentAlignment.MiddleLeft)); Place(siV, x + 110, y, 340, TEXT, 9.5f); y += 30;
			Controls.Add(Lbl("Simulator", x, y, 110, DIM, 9.5f, ContentAlignment.MiddleLeft)); Place(simV, x + 110, y, 340, TEXT, 9.5f); y += 34;
			Place(error, x, y, 450, RED, 9f);
			error.Height = 36;

			StyleButton(open, "Open in browser", 24, 424, 150);
			open.Click += (s, e) => OpenBrowser("http://127.0.0.1:" + hub.Cfg.HttpPort + "/");
			StyleButton(settings, "Settings", 184, 424, 110);
			settings.Click += (s, e) => ShowSettings();
			Controls.Add(Lbl("Freeware by kobiwaldi - not made by SayIntentions.AI - " + Hub.Version, 350, 434, 450, DIM, 8.5f, ContentAlignment.MiddleRight));
			// update over GitHub (Update.cs): shown only when a newer version is known
			updateL.Location = new Point(24, 478); updateL.Size = new Size(600, 22);
			updateL.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
			updateL.LinkColor = GREEN; updateL.ActiveLinkColor = TEXT; updateL.VisitedLinkColor = GREEN; updateL.BackColor = Color.Transparent;
			updateL.LinkClicked += (s, e) => { var u = hub.Update; if (u != null && Releases.SafePage(u.PageUrl)) OpenBrowser(u.PageUrl); };
			updateL.Visible = false;
			Controls.Add(updateL);
			StyleButton(install, "Install update", 650, 474, 150);
			install.FlatAppearance.BorderColor = GREEN;
			install.Visible = false;
			install.Click += async (s, e) => await InstallUpdate();

			tray.Text = "VFRaTc Link";
			tray.Icon = Icon ?? SystemIcons.Application;
			tray.Visible = false;
			tray.DoubleClick += (s, e) => ShowFromTray();
			tray.BalloonTipClicked += (s, e) => ShowFromTray();
			tray.ContextMenuStrip = new ContextMenuStrip();
			tray.ContextMenuStrip.Items.Add("Show", null, (s, e) => ShowFromTray());
			tray.ContextMenuStrip.Items.Add("Exit", null, (s, e) => Close());

			hub.Changed += () => { try { if (IsHandleCreated) BeginInvoke((Action)Fill); } catch { } };
			slow.Tick += async (s, e) => { hub.RefreshAddresses(); await CheckSystem(); if (hub.UpdateDue) await hub.CheckUpdatesAsync(); };
			slow.Start();
			Shown += async (s, e) =>
			{
				Fill();
				// started by the sim: out of the way at once (notification area or task bar)
				if (hub.WithSim) { trayTold = true; WindowState = FormWindowState.Minimized; }
				await CheckSystem();
				if (hub.Cfg.StartMinimized) WindowState = FormWindowState.Minimized;
				if (hub.UpdateDue) await hub.CheckUpdatesAsync();
			};
			hub.SimEnded += () => { try { BeginInvoke((Action)Close); } catch { } };
			Resize += (s, e) => { if (WindowState == FormWindowState.Minimized && hub.Cfg.MinimizeToTray) ToTray(); };
		}

		// ---- filling in ---------------------------------------------------------------------------
		void Fill()
		{
			string u = hub.MainUrl;
			if (qr.Text != u) { qr.Text = u; qr.Rows = Qr.Rows(Qr.Encode(u)); qr.Invalidate(); }
			url.Text = u;
			plain.Text = hub.Cfg.HttpsEnabled ? "Without https (screen may switch off): " + hub.PlainUrl : "";
			var o = hub.Addrs.Where(a => !a.Primary).Select(a => a.Ip + " (" + a.Adapter + ")").ToArray();
			others.Text = o.Length > 0 ? "Other addresses of this PC: " + string.Join(", ", o) : "";
			int n = hub.Server.Devices;
			devicesV.Text = n == 0 ? "none connected" : n + " of " + hub.Server.MaxDevices + ": " + string.Join(", ", hub.Server.DeviceList());
			devicesV.ForeColor = n > 0 ? GREEN : DIM;
			kick.Enabled = n > 0;
			string bs = hub.SiState, ss = hub.SimState;
			siV.Text = bs;
			siV.ForeColor = bs == "connected" ? GREEN : bs.StartsWith("connected") ? ORANGE : DIM;
			simV.Text = ss;
			simV.ForeColor = ss == "connected" ? GREEN : ss.StartsWith("connected") ? ORANGE : ss.Contains("missing") ? RED : DIM;
			error.Text = hub.Server.Error.Length > 0 ? hub.Server.Error + " Change the port in Settings." : "";
			var up = hub.Update;
			if (!installing)
			{
				updateL.Visible = install.Visible = up != null;
				if (up != null) updateL.Text = "VFRaTc " + up.Version.ToString(3) + " is available - what's new (GitHub)";
			}
			// in the notification area: tell it once per version
			if (up != null && tray.Visible && updateTold != up.Tag)
			{
				updateTold = up.Tag;
				tray.ShowBalloonTip(8000, "VFRaTc Link - update", "VFRaTc " + up.Version.ToString(3) + " is available. Click here to install it (close the sim first).", ToolTipIcon.Info);
			}
		}

		// firewall rule and network profile: started processes, so only now and then
		async Task CheckSystem()
		{
			if (checking) return;
			checking = true;
			var cfg = hub.Cfg;
			var primary = hub.Addrs.FirstOrDefault(a => a.Primary);
			var r = await Task.Run(() => Tuple.Create(Net.FirewallRuleOk(cfg.HttpPort, cfg.HttpsPort, cfg.HttpsEnabled), Net.Profiles()));
			checking = false;
			firewallOk = r.Item1;
			firewallV.Text = firewallOk ? "devices allowed" : "devices blocked";
			firewallV.ForeColor = firewallOk ? GREEN : ORANGE;
			allow.Visible = !firewallOk;
			profile = "";
			if (primary != null) r.Item2.TryGetValue(primary.Adapter, out profile);
			if (primary == null) { networkV.Text = "No network found - connect this PC to your Wi-Fi / LAN."; networkV.ForeColor = RED; }
			else if (profile == "Public")
			{
				networkV.Text = "\"" + primary.Adapter + "\" is a PUBLIC network: devices are blocked. Windows Settings > Network > set it to Private.";
				networkV.ForeColor = ORANGE;
			}
			else { networkV.Text = (string.IsNullOrEmpty(profile) ? "" : profile + " network ") + "\"" + primary.Adapter + "\" - " + primary.Ip; networkV.ForeColor = TEXT; }
			// the EFB SETUP page and the tray show it too: started by the sim, this window is hidden
			hub.NetState = primary == null ? "none" : profile == "Public" ? "public" : !firewallOk ? "blocked" : "ok";
			if (hub.NetState == "ok") blockTold = false;
			else if (tray.Visible && !blockTold)
			{
				blockTold = true;
				tray.ShowBalloonTip(10000, "VFRaTc Link - devices blocked",
					hub.NetState == "blocked" ? "Phones and tablets cannot connect: the Windows firewall blocks them. Click here and then \"Allow devices\"."
					: hub.NetState == "public" ? "Phones and tablets cannot connect: the network is set to Public. Windows Settings > Network > set it to Private."
					: "No network found - connect this PC to your Wi-Fi / LAN.", ToolTipIcon.Warning);
			}
		}

		async Task AllowDevices()
		{
			allow.Enabled = false;
			string err = await Task.Run(() => Net.AddFirewallRule(hub.Cfg.HttpPort, hub.Cfg.HttpsPort));
			allow.Enabled = true;
			if (err.Length > 0) MessageBox.Show(this, err, "VFRaTc Link", MessageBoxButtons.OK, MessageBoxIcon.Information);
			await CheckSystem();
		}

		// install the whole package (EFB app + Link) - only on a click, after confirmation
		async Task InstallUpdate()
		{
			var up = hub.Update;
			if (up == null || installing) return;
			string why = Updater.CannotInstall(up);
			if (why.Length > 0) { MessageBox.Show(this, why, "VFRaTc Link - update", MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
			var pkg = Updater.PackageDir();
			if (MessageBox.Show(this, "Install VFRaTc " + up.Version.ToString(3) + " (you have " + Hub.Version + ")?\n\n" +
				"VFRaTc Link downloads the package from GitHub, checks it and replaces\n" + pkg + "\n(EFB app and Link). Then it starts again.\n\n" +
				"Devices reconnect by themselves. Your settings stay.", "VFRaTc Link - update", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
			installing = true;
			install.Enabled = false;
			var progress = new Progress<string>(t => updateL.Text = t);
			try
			{
				string exe = await Updater.InstallAsync(up, progress);
				hub.Log("update: installed " + up.Tag);
				Updater.Restart(exe);
				Close();
			}
			catch (Exception ex)
			{
				hub.Log("update: " + ex.Message);
				installing = false;
				install.Enabled = true;
				updateL.Text = "VFRaTc " + up.Version.ToString(3) + " is available - what's new (GitHub)";
				MessageBox.Show(this, "The update did not work - VFRaTc stays as it was.\n\n" + ex.Message, "VFRaTc Link - update", MessageBoxButtons.OK, MessageBoxIcon.Warning);
			}
		}

		void ShowSettings()
		{
			using (var f = new SettingsForm(hub.Cfg, hub.CheckUpdatesAsync, hub.UpdateState))
			{
				if (f.ShowDialog(this) != DialogResult.OK) return;
				hub.Cfg.Save();
				hub.Restart();
				if (hub.UpdateDue) _ = hub.CheckUpdatesAsync();
				Fill();
				_ = CheckSystem();
			}
		}

		static void OpenBrowser(string u)
		{
			try { Process.Start(new ProcessStartInfo(u) { UseShellExecute = true }); } catch { }
		}

		void ToTray()
		{
			Hide();
			tray.Visible = true;
			if (!trayTold) { trayTold = true; tray.ShowBalloonTip(3000, "VFRaTc Link", "Still running - the devices stay connected. Double-click the icon to open.", ToolTipIcon.Info); }
		}

		void ShowFromTray()
		{
			Show();
			WindowState = FormWindowState.Normal;
			Activate();
			tray.Visible = false;
		}

		public void BringUp()
		{
			if (InvokeRequired) { BeginInvoke((Action)BringUp); return; }
			ShowFromTray();
		}

		protected override void OnFormClosed(FormClosedEventArgs e)
		{
			tray.Visible = false;
			tray.Dispose();
			base.OnFormClosed(e);
		}

		// ---- little helpers ------------------------------------------------------------------------
		Label Lbl(string t, int x, int y, int w, Color c, float size, ContentAlignment al)
		{
			return new Label { Text = t, Location = new Point(x, y), Size = new Size(w, 22), ForeColor = c, Font = new Font("Segoe UI", size), TextAlign = al, BackColor = Color.Transparent };
		}

		void Place(Label l, int x, int y, int w, Color c, float size)
		{
			l.Location = new Point(x, y);
			l.Size = new Size(w, 22);
			l.ForeColor = c;
			l.Font = new Font("Segoe UI", size);
			l.BackColor = Color.Transparent;
			Controls.Add(l);
		}

		void StyleButton(Button b, string t, int x, int y, int w)
		{
			b.Text = t;
			b.Location = new Point(x, y);
			b.Size = new Size(w, 30);
			b.FlatStyle = FlatStyle.Flat;
			b.FlatAppearance.BorderColor = BLUE;
			b.BackColor = CARD;
			b.ForeColor = TEXT;
			Controls.Add(b);
		}
	}

	// the QR code: black on white with the quiet zone around it (scanners need it)
	public class QrBox : Control
	{
		public string[] Rows = new string[0];

		public QrBox()
		{
			SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
		}

		protected override void OnPaint(PaintEventArgs e)
		{
			var g = e.Graphics;
			g.Clear(Color.White);
			int n = Rows.Length;
			if (n == 0) return;
			int quiet = 4, total = n + quiet * 2;
			int cell = Math.Max(1, Math.Min(Width, Height) / total);
			int ox = (Width - cell * total) / 2 + quiet * cell, oy = (Height - cell * total) / 2 + quiet * cell;
			using (var b = new SolidBrush(Color.Black))
				for (int y = 0; y < n; y++)
					for (int x = 0; x < n; x++)
						if (Rows[y][x] == '1') g.FillRectangle(b, ox + x * cell, oy + y * cell, cell, cell);
		}
	}
}
