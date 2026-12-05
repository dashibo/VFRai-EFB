// VFRaTc Link - start. One copy only: starting it again brings the window up.
//   VFRaTc-Link.exe                     normal start
//   VFRaTc-Link.exe --qr TEXT FILE      writes the QR code of TEXT as rows of 0/1 (self-test)
//   VFRaTc-Link.exe --sim               started by the sim (exe.xml, Install-Autostart.cmd): starts in
//                                       the notification area and closes when the sim closes
//   VFRaTc-Link.exe --web DIR           the device page from DIR instead of from the exe (development)
//   VFRaTc-Setup-<version>.exe / --setup / --uninstall   installer and uninstaller (Setup.cs)
//   VFRaTc-Link.exe --wait-pid PID      started by an update: waits until the old Link has quit
//   VFRaTc-Link.exe --test-update FILE  self-test of the update logic (Update.cs), "ok" or the errors into FILE
using System;
using System.Threading;
using System.Windows.Forms;

namespace VfrLink
{
	static class Program
	{
		[STAThread]
		static int Main(string[] args)
		{
			if (args.Length >= 3 && args[0] == "--qr")
			{
				// self-test: the QR code of TEXT as rows of 0/1 into FILE
				System.IO.File.WriteAllLines(args[2], Qr.Rows(Qr.Encode(args[1])));
				return 0;
			}
			if (args.Length >= 2 && args[0] == "--test-update") return UpdateTest.Run(args[1]);
			if (args.Length >= 2 && args[0] == "--check-update") return UpdateTest.Check(args[1]);
			// after an update: the old Link must be gone before the mutex is taken; then its *.old files go
			Updater.WaitFor(args);
			Updater.CleanUpOld();
			// installer / uninstaller (Setup.cs): VFRaTc-Setup-<version>.exe, --setup, --uninstall
			if (Setup.IsSetupMode(args))
			{
				Application.SetHighDpiMode(HighDpiMode.SystemAware);
				Application.EnableVisualStyles();
				Application.SetCompatibleTextRenderingDefault(false);
				return Setup.Run(args);
			}
			Setup.RefreshRegistration();
			bool first;
			using (var mutex = new Mutex(true, "Local\\VFRaTc-Link", out first))
			using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\VFRaTc-Link-Show"))
			{
				bool withSim = Array.IndexOf(args, "--sim") >= 0;
				// already running: show it (a start by the sim leaves the running one as it is)
				if (!first) { if (!withSim) show.Set(); return 0; }
				Application.SetHighDpiMode(HighDpiMode.SystemAware);
				Application.EnableVisualStyles();
				Application.SetCompatibleTextRenderingDefault(false);
				var hub = new Hub();
				// development: the device page from a folder instead of from the exe
				int wf = Array.IndexOf(args, "--web");
				if (wf >= 0 && wf + 1 < args.Length && System.IO.Directory.Exists(args[wf + 1])) WebServer.WebFolder = System.IO.Path.GetFullPath(args[wf + 1]);
				Application.ThreadException += (s, e) => hub.Log("error: " + e.Exception);
				AppDomain.CurrentDomain.UnhandledException += (s, e) => hub.Log("fatal: " + e.ExceptionObject);
				hub.WithSim = withSim;
				hub.Start();
				var form = new MainForm(hub);
				// a second start: bring this window up
				var t = new Thread(() => { while (show.WaitOne()) form.BringUp(); }) { IsBackground = true };
				t.Start();
				Application.Run(form);
				hub.Stop();
				return 0;
			}
		}
	}
}
