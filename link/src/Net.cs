// Network helpers of VFRaTc Link: which address the devices should use, the network
// profile (Private / Public), the firewall rule, the certificate for https.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;

namespace VfrLink
{
	public class LanAddress
	{
		public string Ip;
		public string Adapter;
		public bool Primary;        // the one to use (shown first, in the QR code)
		public string Category = ""; // Private / Public / Domain, when known
	}

	public static class Net
	{
		static readonly string[] VIRTUAL = { "vethernet", "hyper-v", "virtualbox", "vmware", "vpn", "tap", "tun", "wireguard",
			"tailscale", "zerotier", "hamachi", "loopback", "bluetooth", "wsl", "docker", "npcap" };

		// the IPv4 addresses of this PC on its networks, the most likely home network first
		public static List<LanAddress> Addresses()
		{
			var list = new List<Tuple<int, LanAddress>>();
			foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
			{
				try
				{
					if (ni.OperationalStatus != OperationalStatus.Up) continue;
					if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
					var props = ni.GetIPProperties();
					bool gateway = props.GatewayAddresses.Any(g => g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any));
					string name = (ni.Name + " " + ni.Description).ToLowerInvariant();
					bool virt = VIRTUAL.Any(v => name.Contains(v));
					foreach (var ua in props.UnicastAddresses)
					{
						if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
						var b = ua.Address.GetAddressBytes();
						if (b[0] == 169 && b[1] == 254) continue;      // no DHCP answer
						if (b[0] == 127) continue;
						bool priv = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
						int score = (gateway ? 4 : 0) + (virt ? 0 : 2) + (priv ? 1 : 0) +
							(ni.NetworkInterfaceType == NetworkInterfaceType.Ethernet || ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? 1 : 0);
						list.Add(Tuple.Create(score, new LanAddress { Ip = ua.Address.ToString(), Adapter = ni.Name }));
					}
				}
				catch { /* an adapter that cannot be read */ }
			}
			var sorted = list.OrderByDescending(t => t.Item1).Select(t => t.Item2).ToList();
			if (sorted.Count > 0) sorted[0].Primary = true;
			return sorted;
		}

		// network profiles by adapter name (Get-NetConnectionProfile); takes about a second
		public static Dictionary<string, string> Profiles()
		{
			var d = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
			try
			{
				string json = Run("powershell.exe", "-NoProfile -NonInteractive -Command \"Get-NetConnectionProfile | Select-Object InterfaceAlias,@{n='C';e={[int]$_.NetworkCategory}} | ConvertTo-Json -Compress\"", 8000);
				if (string.IsNullOrWhiteSpace(json)) return d;
				json = json.Trim();
				if (json.StartsWith("{")) json = "[" + json + "]";
				using (var doc = JsonDocument.Parse(json))
					foreach (var e in doc.RootElement.EnumerateArray())
					{
						string alias = e.GetProperty("InterfaceAlias").GetString();
						int c = e.GetProperty("C").GetInt32();
						d[alias] = c == 1 ? "Private" : c == 2 ? "Domain" : "Public";
					}
			}
			catch { /* unknown */ }
			return d;
		}

		static string Run(string exe, string args, int ms)
		{
			var psi = new ProcessStartInfo(exe, args) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true };
			using (var p = Process.Start(psi))
			{
				string o = p.StandardOutput.ReadToEnd();
				if (!p.WaitForExit(ms)) { try { p.Kill(); } catch { } }
				return o;
			}
		}

		// ---- Firewall -------------------------------------------------------------------------------
		public const string RULE = "VFRaTc Link";

		public static string ExePath { get { return Environment.ProcessPath ?? ""; } }

		// is our rule there, for this program and both ports? (reading needs no admin rights)
		public static bool FirewallRuleOk(int httpPort, int httpsPort, bool https)
		{
			try
			{
				var psi = new ProcessStartInfo("netsh.exe", "advfirewall firewall show rule name=\"" + RULE + "\" verbose")
				{ UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true };
				using (var p = Process.Start(psi))
				{
					string o = p.StandardOutput.ReadToEnd();
					p.WaitForExit(5000);
					if (p.ExitCode != 0) return false;
					// the output is in the language of Windows: only look for the values
					string lo = o.ToLowerInvariant();
					return lo.Contains(ExePath.ToLowerInvariant()) && lo.Contains(httpPort.ToString()) && (!https || lo.Contains(httpsPort.ToString()));
				}
			}
			catch { return false; }
		}

		// adds (or renews) the rule: this program, these ports, TCP in, only networks marked
		// Private, only devices of the own subnet. Windows asks once for admin rights.
		// -> "" when done, else why not
		public static string AddFirewallRule(int httpPort, int httpsPort, string program = null)
		{
			program = program ?? ExePath;
			string rule = "name=\"" + RULE + "\"";
			string cmd = "/c netsh advfirewall firewall delete rule " + rule + " >nul 2>&1 & netsh advfirewall firewall add rule " + rule +
				" dir=in action=allow protocol=TCP localport=" + httpPort + "," + httpsPort + " program=\"" + program + "\"" +
				" profile=private remoteip=localsubnet enable=yes description=\"Lets phones and tablets on the home network open VFRaTc\"";
			try
			{
				var psi = new ProcessStartInfo("cmd.exe", cmd) { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
				using (var p = Process.Start(psi)) { p.WaitForExit(20000); }
				return "";
			}
			catch (System.ComponentModel.Win32Exception e) when (e.NativeErrorCode == 1223)
			{
				return "Cancelled - Windows needs your OK (admin) to add the rule.";
			}
			catch (Exception e)
			{
				return e.Message;
			}
		}

		// is our rule there for this program? (uninstaller: a rule of another copy stays)
		public static bool FirewallRuleFor(string program)
		{
			try
			{
				var psi = new ProcessStartInfo("netsh.exe", "advfirewall firewall show rule name=\"" + RULE + "\" verbose") { UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true };
				using (var p = Process.Start(psi))
				{
					string o = p.StandardOutput.ReadToEnd();
					p.WaitForExit(5000);
					return p.ExitCode == 0 && o.ToLowerInvariant().Contains(program.ToLowerInvariant());
				}
			}
			catch { return false; }
		}

		// removes it (uninstall); Windows asks for admin rights
		public static string RemoveFirewallRule()
		{
			try
			{
				var psi = new ProcessStartInfo("netsh.exe", "advfirewall firewall delete rule name=\"" + RULE + "\"") { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
				using (var p = Process.Start(psi)) { p.WaitForExit(20000); }
				return "";
			}
			catch (Exception e) { return e.Message; }
		}

		// ---- Certificate for https -----------------------------------------------------------------
		// made once and kept in the settings folder; made anew when the address of this PC is
		// not in it any more (the device then asks once more)
		public static X509Certificate2 Certificate(IList<LanAddress> addrs, Action<string> log)
		{
			string pfx = Path.Combine(Config.Folder, "link-cert.pfx");
			const string PW = "vfratc-link";
			try
			{
				if (File.Exists(pfx))
				{
					var c = X509CertificateLoader.LoadPkcs12(File.ReadAllBytes(pfx), PW, X509KeyStorageFlags.UserKeySet);
					bool fits = c.NotAfter > DateTime.Now.AddDays(30) && addrs.Where(a => a.Primary).All(a => HasIp(c, a.Ip));
					if (fits) return c;
					c.Dispose();
				}
			}
			catch (Exception e) { log("certificate: " + e.Message); }
			try
			{
				using (var rsa = RSA.Create(2048))
				{
					var req = new CertificateRequest("CN=VFRaTc Link", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
					var san = new SubjectAlternativeNameBuilder();
					san.AddDnsName("localhost");
					san.AddIpAddress(IPAddress.Loopback);
					foreach (var a in addrs) { IPAddress ip; if (IPAddress.TryParse(a.Ip, out ip)) san.AddIpAddress(ip); }
					req.CertificateExtensions.Add(san.Build());
					req.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, false));
					req.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment, false));
					req.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, false));
					using (var made = req.CreateSelfSigned(DateTimeOffset.Now.AddDays(-1), DateTimeOffset.Now.AddYears(5)))
					{
						var bytes = made.Export(X509ContentType.Pkcs12, PW);
						Directory.CreateDirectory(Config.Folder);
						File.WriteAllBytes(pfx, bytes);
						return X509CertificateLoader.LoadPkcs12(bytes, PW, X509KeyStorageFlags.UserKeySet);
					}
				}
			}
			catch (Exception e)
			{
				log("certificate could not be made: " + e.Message);
				return null;
			}
		}

		static bool HasIp(X509Certificate2 c, string ip)
		{
			foreach (var ext in c.Extensions)
				if (ext.Oid != null && ext.Oid.Value == "2.5.29.17")
				{
					var s = new X509SubjectAlternativeNameExtension(ext.RawData);
					foreach (var a in s.EnumerateIPAddresses()) if (a.ToString() == ip) return true;
				}
			return false;
		}
	}
}
