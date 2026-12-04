// The small web server of VFRaTc Link: the device page, a JSON API and a WebSocket for
// the live data. Plain TcpListener (http) and SslStream (https) - no http.sys, so no
// "netsh http add urlacl" and no admin rights. Only GET, only the files of the page.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;

namespace VfrLink
{
	public class WsClient
	{
		public Stream Stream;
		public string Remote;
		public bool Secure;
		public volatile bool Closed;
		public volatile bool Kicked;      // sent off: the last frames go out, then it is closed
		public DateTime Since = DateTime.Now;
		// frames wait here and are written one after the other by one sender per device
		public readonly Channel<byte[]> Queue = Channel.CreateBounded<byte[]>(new BoundedChannelOptions(32) { FullMode = BoundedChannelFullMode.DropWrite });
		public int Dropped;
	}

	public class ApiResult
	{
		public int Code = 200;
		public string Type = "application/json; charset=utf-8";
		public string Body = "{}";
		public byte[] Bytes;                       // binary answer (a map tile) instead of Body
		public string Cache = "no-store";          // Cache-Control
		public static ApiResult Json(string body) { return new ApiResult { Body = body }; }
		public static ApiResult Text(string body, int code = 200) { return new ApiResult { Body = body, Code = code, Type = "text/plain; charset=utf-8" }; }
		public static ApiResult Png(byte[] b, int maxAgeSeconds) { return new ApiResult { Bytes = b, Type = "image/png", Cache = "public, max-age=" + maxAgeSeconds }; }
	}

	public class WebServer
	{
		readonly List<TcpListener> listeners = new List<TcpListener>();
		readonly List<WsClient> clients = new List<WsClient>();
		volatile bool running;
		X509Certificate2 cert;

		// answers of the API (set by the program)
		public Func<string> Info = () => "{}";
		public Func<string, ApiResult> Api = path => null;   // other /api/... paths -> answer or null (404)
		public Func<string, Task<ApiResult>> Tiles = path => Task.FromResult<ApiResult>(null);   // /api/tiles/... (waits for the web)
		public Func<string> Hello = () => null;               // first message for a new WebSocket client
		public Action<WsClient, string> OnText = (c, t) => { };
		public Action<string> Log = s => { };

		public string Error = "";     // why a port could not be opened

		public int MaxDevices = 3;    // a further device sends the one connected longest off

		public int Devices
		{
			get { lock (clients) return clients.Count(c => !c.Kicked && !c.Closed); }
		}

		public List<string> DeviceList()
		{
			var l = new List<string>();
			lock (clients) foreach (var c in clients) if (!c.Kicked && !c.Closed) l.Add(c.Remote + (c.Secure ? " (https)" : ""));
			return l;
		}

		// sends a device off: it gets the reason (and does not come back by itself), then the
		// connection is closed
		public void Kick(WsClient c, string why)
		{
			if (c.Kicked || c.Closed) return;
			SendTo(c, "{\"t\":\"bye\",\"why\":" + System.Text.Json.JsonSerializer.Serialize(why) + "}");
			SendFrame(c, 8, new byte[] { 0x03, 0xE8 });       // close, 1000 = normal
			c.Kicked = true;
			c.Queue.Writer.TryComplete();
			Log("device sent off: " + c.Remote + " - " + why);
			// a device that does not take the last frames: closed anyway after 3 s
			_ = Task.Delay(3000).ContinueWith(t => { c.Closed = true; try { c.Stream.Dispose(); } catch { } });
		}

		public int KickAll(string why)
		{
			WsClient[] list;
			lock (clients) list = clients.Where(c => !c.Kicked && !c.Closed).ToArray();
			foreach (var c in list) Kick(c, why);
			return list.Length;
		}

		public void Start(int httpPort, int httpsPort, X509Certificate2 certificate)
		{
			Stop();
			running = true;
			cert = certificate;
			Error = "";
			Listen(httpPort, false);
			if (certificate != null && httpsPort > 0) Listen(httpsPort, true);
		}

		void Listen(int port, bool secure)
		{
			try
			{
				var l = new TcpListener(IPAddress.Any, port);
				l.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ExclusiveAddressUse, true);
				l.Start(32);
				listeners.Add(l);
				Task.Run(() => AcceptLoop(l, secure));
				Log((secure ? "https" : "http") + " on port " + port);
			}
			catch (Exception e)
			{
				Error += (Error.Length > 0 ? " " : "") + "Port " + port + " is in use by another program.";
				Log("port " + port + ": " + e.Message);
			}
		}

		public void Stop()
		{
			running = false;
			foreach (var l in listeners) { try { l.Stop(); } catch { } }
			listeners.Clear();
			lock (clients)
			{
				foreach (var c in clients) { c.Closed = true; try { c.Stream.Dispose(); } catch { } }
				clients.Clear();
			}
		}

		async Task AcceptLoop(TcpListener l, bool secure)
		{
			while (running)
			{
				TcpClient tc;
				try { tc = await l.AcceptTcpClientAsync(); }
				catch { return; }
				_ = Task.Run(() => Handle(tc, secure));
			}
		}

		async Task Handle(TcpClient tc, bool secure)
		{
			string remote = "?";
			try { remote = ((IPEndPoint)tc.Client.RemoteEndPoint).Address.ToString(); } catch { }
			Stream s = null;
			try
			{
				tc.NoDelay = true;
				s = tc.GetStream();
				if (secure)
				{
					var ssl = new SslStream(s, false);
					using (var cts = new CancellationTokenSource(10000))
						await ssl.AuthenticateAsServerAsync(new SslServerAuthenticationOptions
						{
							ServerCertificate = cert,
							EnabledSslProtocols = SslProtocols.Tls12 | SslProtocols.Tls13,
						}, cts.Token);
					s = ssl;
				}
				var req = await ReadRequest(s);
				if (req == null) return;
				string path = req.Path;
				int q = path.IndexOf('?');
				string query = q >= 0 ? path.Substring(q + 1) : "";
				if (q >= 0) path = path.Substring(0, q);
				if (req.Method != "GET" && req.Method != "HEAD") { await Send(s, 405, "text/plain", Encoding.ASCII.GetBytes("only GET")); return; }
				if (path == "/ws" && req.Header("upgrade").ToLowerInvariant() == "websocket")
				{
					await WebSocket(s, req, remote, secure);
					return;
				}
				if (path == "/api/info") { await SendJson(s, Info()); return; }
				// "disconnect all devices": only from this PC (the EFB app, a browser here)
				if (path == "/api/disconnect-all")
				{
					if (remote != "127.0.0.1" && remote != "::1") { await Send(s, 403, "application/json", Encoding.UTF8.GetBytes("{\"error\":\"only from the sim PC\"}")); return; }
					int n = KickAll("Disconnected on the sim PC.");
					await SendJson(s, "{\"disconnected\":" + n + "}");
					return;
				}
				if (path.StartsWith("/api/"))
				{
					ApiResult a = null;
					try
					{
						if (path.StartsWith("/api/tiles/")) a = await Tiles(path);
						else a = Api(path + (query.Length > 0 ? "?" + query : ""));
					}
					catch (Exception e) { Log("api " + path + ": " + e.Message); }
					if (a == null) await Send(s, 404, "application/json", Encoding.UTF8.GetBytes("{\"error\":\"not found\"}"));
					else await Send(s, a.Code, a.Type, a.Bytes ?? Encoding.UTF8.GetBytes(a.Body ?? ""), a.Cache);
					return;
				}
				var file = Resource(path == "/" ? "/index.html" : path);
				if (file == null) { await Send(s, 404, "text/plain", Encoding.ASCII.GetBytes("not found")); return; }
				await Send(s, 200, ContentType(path == "/" ? ".html" : Path.GetExtension(path)), req.Method == "HEAD" ? new byte[0] : file);
			}
			catch (Exception e)
			{
				// broken connections, certificate refused by the device ...: nothing to do
				if (!(e is IOException) && !(e is AuthenticationException) && !(e is OperationCanceledException)) Log("connection " + remote + ": " + e.Message);
			}
			finally
			{
				try { s?.Dispose(); } catch { }
				try { tc.Dispose(); } catch { }
			}
		}

		// ---- HTTP ----------------------------------------------------------------------------------
		class Request
		{
			public string Method = "", Path = "/";
			public Dictionary<string, string> Headers = new Dictionary<string, string>();
			public string Header(string n) { string v; return Headers.TryGetValue(n, out v) ? v : ""; }
		}

		static async Task<Request> ReadRequest(Stream s)
		{
			var buf = new byte[8192];
			int len = 0;
			using (var cts = new CancellationTokenSource(10000))
				while (true)
				{
					if (len >= buf.Length) return null;               // headers too long
					int n = await s.ReadAsync(buf, len, buf.Length - len, cts.Token);
					if (n <= 0) return null;
					len += n;
					string sofar = Encoding.ASCII.GetString(buf, 0, len);
					int end = sofar.IndexOf("\r\n\r\n", StringComparison.Ordinal);
					if (end < 0) continue;
					var lines = sofar.Substring(0, end).Split(new[] { "\r\n" }, StringSplitOptions.None);
					var first = lines[0].Split(' ');
					if (first.Length < 2) return null;
					var r = new Request { Method = first[0], Path = first[1] };
					for (int i = 1; i < lines.Length; i++)
					{
						int c = lines[i].IndexOf(':');
						if (c > 0) r.Headers[lines[i].Substring(0, c).Trim().ToLowerInvariant()] = lines[i].Substring(c + 1).Trim();
					}
					return r;
				}
		}

		static async Task SendJson(Stream s, string json)
		{
			await Send(s, 200, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json ?? "{}"));
		}

		static async Task Send(Stream s, int code, string type, byte[] body, string cache = "no-store")
		{
			string status = code == 200 ? "OK" : code == 202 ? "Accepted" : code == 404 ? "Not Found" : code == 403 ? "Forbidden" : code == 405 ? "Method Not Allowed" : code == 502 ? "Bad Gateway" : "Error";
			// the EFB app (another origin) reads /api/info: allowed for everybody, read only
			string head = "HTTP/1.1 " + code + " " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length +
				"\r\nCache-Control: " + cache + "\r\nAccess-Control-Allow-Origin: *\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
			var h = Encoding.ASCII.GetBytes(head);
			await s.WriteAsync(h, 0, h.Length);
			if (body.Length > 0) await s.WriteAsync(body, 0, body.Length);
			await s.FlushAsync();
		}

		static readonly Dictionary<string, byte[]> resourceCache = new Dictionary<string, byte[]>();
		public static string WebFolder;                       // development only (--web DIR)

		public static byte[] Resource(string path)
		{
			// only plain file names of the page ("/app.js", "/img/x.png"), nothing else
			if (path.Contains("..") || path.Contains("\\") || path.Length > 100) return null;
			string name = "web" + path;
			// development: the page from a folder (--web DIR), read fresh every time
			if (WebFolder != null)
			{
				string f = Path.Combine(WebFolder, path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar));
				return File.Exists(f) ? File.ReadAllBytes(f) : null;
			}
			lock (resourceCache)
			{
				byte[] b;
				if (resourceCache.TryGetValue(name, out b)) return b;
				using (var st = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
				{
					if (st == null) return null;
					var ms = new MemoryStream();
					st.CopyTo(ms);
					b = ms.ToArray();
				}
				resourceCache[name] = b;
				return b;
			}
		}

		static string ContentType(string ext)
		{
			switch ((ext ?? "").ToLowerInvariant())
			{
				case ".html": return "text/html; charset=utf-8";
				case ".js": return "text/javascript; charset=utf-8";
				case ".css": return "text/css; charset=utf-8";
				case ".json": return "application/json";
				case ".svg": return "image/svg+xml";
				case ".png": return "image/png";
				case ".ico": return "image/x-icon";
				case ".webmanifest": return "application/manifest+json";
				default: return "application/octet-stream";
			}
		}

		// ---- WebSocket (RFC 6455, text frames) ---------------------------------------------------
		async Task WebSocket(Stream s, Request req, string remote, bool secure)
		{
			string key = req.Header("sec-websocket-key");
			if (key.Length == 0) return;
			string accept;
			using (var sha = SHA1.Create())
				accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
			var h = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
			await s.WriteAsync(h, 0, h.Length);
			var c = new WsClient { Stream = s, Remote = remote, Secure = secure };
			WsClient oldest = null;
			lock (clients)
			{
				clients.Add(c);
				// at most MaxDevices: the one connected longest goes
				var live = clients.Where(x => !x.Kicked && !x.Closed).ToList();
				if (live.Count > MaxDevices) oldest = live.Where(x => x != c).OrderBy(x => x.Since).FirstOrDefault();
			}
			Log("device connected: " + remote);
			if (oldest != null) Kick(oldest, "Another device connected (at most " + MaxDevices + " at a time).");
			var sender = Task.Run(() => SendLoop(c));
			try
			{
				string hello = Hello();
				if (hello != null) SendTo(c, hello);
				var buf = new byte[2];
				while (running && !c.Closed)
				{
					// frames from the device: small text messages, ping, close
					if (!await ReadExact(s, buf, 2)) break;
					int op = buf[0] & 0x0F;
					bool masked = (buf[1] & 0x80) != 0;
					long len = buf[1] & 0x7F;
					if (len == 126) { var b2 = new byte[2]; if (!await ReadExact(s, b2, 2)) break; len = (b2[0] << 8) | b2[1]; }
					else if (len == 127) break;                     // nothing that big comes from a device
					if (len > 65536) break;
					var mask = new byte[4];
					if (masked && !await ReadExact(s, mask, 4)) break;
					var payload = new byte[len];
					if (len > 0 && !await ReadExact(s, payload, (int)len)) break;
					if (masked) for (int i = 0; i < payload.Length; i++) payload[i] ^= mask[i % 4];
					if (op == 8) break;                              // close
					if (op == 9) { SendFrame(c, 0xA, payload); continue; }   // ping -> pong
					if (op == 1) { try { OnText(c, Encoding.UTF8.GetString(payload)); } catch (Exception e) { Log("ws text: " + e.Message); } }
				}
			}
			catch { /* gone */ }
			finally
			{
				c.Closed = true;
				c.Queue.Writer.TryComplete();
				lock (clients) clients.Remove(c);
				try { await sender; } catch { }
				Log("device gone: " + remote);
			}
		}

		// writes the frames of one device in order; a device that does not take a frame
		// within 5 s is dropped (it reconnects by itself)
		async Task SendLoop(WsClient c)
		{
			try
			{
				while (await c.Queue.Reader.WaitToReadAsync())
				{
					byte[] frame;
					while (c.Queue.Reader.TryRead(out frame))
					{
						using (var cts = new CancellationTokenSource(5000))
						{
							await c.Stream.WriteAsync(frame, 0, frame.Length, cts.Token);
							await c.Stream.FlushAsync(cts.Token);
						}
					}
				}
				// sent off (Kick): the goodbye and the close frame are out - now end the connection
				if (c.Kicked) { c.Closed = true; try { c.Stream.Dispose(); } catch { } }
			}
			catch
			{
				c.Closed = true;
				try { c.Stream.Dispose(); } catch { }
			}
		}

		static async Task<bool> ReadExact(Stream s, byte[] b, int n)
		{
			int at = 0;
			while (at < n)
			{
				int r = await s.ReadAsync(b, at, n - at);
				if (r <= 0) return false;
				at += r;
			}
			return true;
		}

		public void Broadcast(string text)
		{
			WsClient[] list;
			lock (clients) list = clients.ToArray();
			foreach (var c in list) SendTo(c, text);
		}

		public void SendTo(WsClient c, string text)
		{
			SendFrame(c, 1, Encoding.UTF8.GetBytes(text));
		}

		void SendFrame(WsClient c, int op, byte[] payload)
		{
			if (c.Closed) return;
			var f = new List<byte>(payload.Length + 10) { (byte)(0x80 | op) };
			if (payload.Length < 126) f.Add((byte)payload.Length);
			else if (payload.Length <= 0xFFFF) { f.Add(126); f.Add((byte)(payload.Length >> 8)); f.Add((byte)payload.Length); }
			else { f.Add(127); for (int i = 7; i >= 0; i--) f.Add((byte)((long)payload.Length >> (8 * i))); }
			f.AddRange(payload);
			// queue full (the device does not keep up): this frame is left out; the state
			// comes again next second anyway
			if (!c.Queue.Writer.TryWrite(f.ToArray())) c.Dropped++;
		}
	}
}
