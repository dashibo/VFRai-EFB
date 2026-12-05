// Settings of VFRaTc Link, kept in %APPDATA%\VFRaTc-Link\settings.json.
using System;
using System.IO;
using System.Text.Json;

namespace VfrLink
{
	public class Config
	{
		public int HttpPort { get; set; } = 41730;
		public int HttpsPort { get; set; } = 41731;
		public bool HttpsEnabled { get; set; } = true;
		public bool StartMinimized { get; set; } = false;
		public bool MinimizeToTray { get; set; } = true;
		// update check over GitHub Releases (Update.cs): off until the user turns it on
		public bool CheckUpdates { get; set; } = false;
		public DateTime? LastUpdateCheck { get; set; }

		public static string Folder
		{
			get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "VFRaTc-Link"); }
		}
		static string FilePath { get { return Path.Combine(Folder, "settings.json"); } }

		public static Config Load()
		{
			try
			{
				if (File.Exists(FilePath))
				{
					var c = JsonSerializer.Deserialize<Config>(File.ReadAllText(FilePath));
					if (c != null) { c.Check(); return c; }
				}
			}
			catch { /* broken file: defaults */ }
			return new Config();
		}

		public void Save()
		{
			try
			{
				Directory.CreateDirectory(Folder);
				File.WriteAllText(FilePath, JsonSerializer.Serialize(this, new JsonSerializerOptions { WriteIndented = true }));
			}
			catch { /* not fatal */ }
		}

		void Check()
		{
			if (HttpPort < 1024 || HttpPort > 65535) HttpPort = 41730;
			if (HttpsPort < 1024 || HttpsPort > 65535 || HttpsPort == HttpPort) HttpsPort = HttpPort + 1;
		}
	}
}
