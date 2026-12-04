// AI and multiplayer traffic around the aircraft for the maps of the devices (VFRaTc MAP, RESQ):
// every second SimConnect_RequestDataOnSimObjectType for aircraft and helicopters within 100 km.
// The answer comes object by object (RECV_SIMOBJECT_DATA_BYTYPE, entry n of m); the list is
// published when the last one is in. The user's own aircraft is left out.
// Sent to the devices in the state message: "traffic": [[lat, lon, alt ft, hdg true, gs kt, onGround 0/1,
//   "D-EABC" (ATC ID), "C172" (model), heli 0/1, kind (0 GA, 1 jet, 2 helicopter), vs fpm, "DLH123" (airline + flight, or ""),
//   from ICAO, to ICAO, AI state ("cruise" ...), assigned runway - the last four only for AI with a flight plan], ...]
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace VfrLink
{
	public partial class SimClient
	{
		[DllImport(DLL)] static extern int SimConnect_RequestDataOnSimObjectType(IntPtr h, uint req, uint def, uint radiusMeters, uint type);

		const uint DEF_TRAFFIC = 30, REQ_TRAFFIC_AIR = 30, REQ_TRAFFIC_HELI = 31, RECV_SIMOBJECT_DATA_BYTYPE = 9;
		const uint TYPE_AIRCRAFT = 1, TYPE_HELICOPTER = 2, TRAFFIC_RADIUS_M = 100000;
		const int STRING64T = 7, STR_LEN = 64;      // 64 characters: "ATCCOM.AC_MODEL_C172.0.text" does not fit into 32
		static readonly string[] TRAFFIC_NUM = { "PLANE LATITUDE|degrees", "PLANE LONGITUDE|degrees", "PLANE ALTITUDE|feet", "PLANE HEADING DEGREES TRUE|degrees", "GROUND VELOCITY|knots", "SIM ON GROUND|bool", "ENGINE TYPE|number", "VERTICAL SPEED|feet per minute", "PLANE ALT ABOVE GROUND|feet" };
		static readonly string[] TRAFFIC_STR = { "ATC ID", "ATC MODEL", "ATC AIRLINE", "ATC FLIGHT NUMBER", "CATEGORY", "AI TRAFFIC FROMAIRPORT", "AI TRAFFIC TOAIRPORT", "AI TRAFFIC STATE", "AI TRAFFIC ASSIGNED RUNWAY" };

		public List<object[]> Traffic;                 // newest list, null without the sim
		public DateTime TrafficAt;
		// per request: object id -> entry (both requests can bring the same aircraft: MSFS 2024 answers the
		// helicopter request with airliners too) - merged by object id
		readonly Dictionary<uint, Dictionary<uint, object[]>> trafficBuild = new Dictionary<uint, Dictionary<uint, object[]>>();
		readonly Dictionary<uint, Dictionary<uint, object[]>> trafficDone = new Dictionary<uint, Dictionary<uint, object[]>>();
		DateTime trafficNext = DateTime.MinValue;
		public bool TrafficWanted;                     // set by the hub while devices are connected

		void TrafficOpen()
		{
			foreach (var a in TRAFFIC_NUM) { var p = a.Split('|'); SimConnect_AddToDataDefinition(h, DEF_TRAFFIC, p[0], p[1], FLOAT64, 0, UNUSED); }
			foreach (var s in TRAFFIC_STR) SimConnect_AddToDataDefinition(h, DEF_TRAFFIC, s, null, STRING64T, 0, UNUSED);
			trafficBuild.Clear(); trafficDone.Clear();
			Traffic = null;
		}

		void TrafficPump()
		{
			if (h == IntPtr.Zero || !TrafficWanted || DateTime.Now < trafficNext) return;
			trafficNext = DateTime.Now.AddSeconds(1);
			SimConnect_RequestDataOnSimObjectType(h, REQ_TRAFFIC_AIR, DEF_TRAFFIC, TRAFFIC_RADIUS_M, TYPE_AIRCRAFT);
			SimConnect_RequestDataOnSimObjectType(h, REQ_TRAFFIC_HELI, DEF_TRAFFIC, TRAFFIC_RADIUS_M, TYPE_HELICOPTER);
		}

		// true when the packet was one of ours
		bool TrafficDispatch(IntPtr p, uint size)
		{
			uint req = (uint)Marshal.ReadInt32(p, 12);
			if (req != REQ_TRAFFIC_AIR && req != REQ_TRAFFIC_HELI) return false;
			uint obj = (uint)Marshal.ReadInt32(p, 16);
			int entry = Marshal.ReadInt32(p, 28), outOf = Marshal.ReadInt32(p, 32);
			Dictionary<uint, object[]> list;
			if (!trafficBuild.TryGetValue(req, out list) || entry <= 1) { list = new Dictionary<uint, object[]>(); trafficBuild[req] = list; }
			int need = 40 + TRAFFIC_NUM.Length * 8 + TRAFFIC_STR.Length * STR_LEN;
			if (outOf > 0 && size >= need)
			{
				var v = new double[TRAFFIC_NUM.Length];
				Marshal.Copy(p + 40, v, 0, v.Length);
				var me = Aircraft;
				// the own aircraft and the objects that sit on it (no ATC ID, no model) are no traffic
				bool mine = obj == 1 || (me != null && Math.Abs(me.Lat - v[0]) < 0.0005 && Math.Abs(me.Lon - v[1]) < 0.0007);
				if (!mine && (v[0] != 0 || v[1] != 0))
				{
					var s = new string[TRAFFIC_STR.Length];
					for (int i = 0; i < s.Length; i++)
					{
						var b = new byte[STR_LEN];
						Marshal.Copy(p + 40 + TRAFFIC_NUM.Length * 8 + i * STR_LEN, b, 0, STR_LEN);
						int n = Array.IndexOf(b, (byte)0);
						s[i] = Encoding.UTF8.GetString(b, 0, n < 0 ? STR_LEN : n).Trim();
					}
					if (s[0].Length > 0 || s[1].Length > 0)          // objects without ATC ID and model are no aircraft
					{
					bool heli = s[4].IndexOf("heli", StringComparison.OrdinalIgnoreCase) >= 0;     // CATEGORY: Airplane / Helicopter
					int kind = heli ? 2 : (int)v[6] == 1 ? 1 : 0;          // ENGINE TYPE: 0 piston, 1 jet, 5 turboprop ...
					string flight = s[2].Length > 0 && s[3].Length > 0 ? s[2] + " " + s[3] : "";
					list[obj] = new object[] { Math.Round(v[0], 5), Math.Round(v[1], 5), Math.Round(v[2]), Math.Round(v[3]), Math.Round(v[4]), OnGround(v[5], v[8], v[4]) ? 1 : 0, s[0], Short(s[1]), heli ? 1 : 0, kind, Math.Round(v[7]), flight, s[5], s[6], s[7], s[8] };
					}
				}
			}
			if (outOf == 0 || entry >= outOf)
			{
				trafficDone[req] = list;
				trafficBuild.Remove(req);
				var byId = new Dictionary<uint, object[]>();
				foreach (var l in trafficDone.Values) foreach (var kv in l) byId[kv.Key] = kv.Value;
				Traffic = new List<object[]>(byId.Values);
				TrafficAt = DateTime.Now;
			}
			return true;
		}

		// SIM ON GROUND - and for some also the height above the ground - is wrong for some AI objects
		// (a C320 at 6700 ft, 116 kt and an A320 at 6700 ft, 162 kt came as "on ground"). On the ground
		// only when it is slow (taxi < 50 kt) and neither the height nor the flag say "in the air".
		static bool OnGround(double flag, double agl, double gs)
		{
			if (gs >= 50) return false;           // a take-off / landing roll shows as "in the air" for a few seconds
			if (agl > 60) return false;
			return flag != 0 || (agl > 0.5 && agl <= 60);
		}

		// "ATCCOM.AC_MODEL_C172.0.text" -> "C172"
		static string Short(string m)
		{
			if (string.IsNullOrEmpty(m)) return "";
			if (m.StartsWith("$$:")) m = m.Substring(3);                // "$$:737" -> "737"
			// "ATCCOM.AC_MODEL_C172.0.text", "ATCCOM.AC_MODEL B748.0.text", "TT:ATCCOM.AC_MODEL_A20N.0.text"
			int i = m.IndexOf("AC_MODEL", StringComparison.OrdinalIgnoreCase);
			if (i >= 0)
			{
				m = m.Substring(i + 8).TrimStart('_', ' ', '.', ':');
				int d = m.IndexOf('.'); if (d > 0) m = m.Substring(0, d);
			}
			else if (m.StartsWith("ATCCOM", StringComparison.OrdinalIgnoreCase) || m.StartsWith("TT:", StringComparison.OrdinalIgnoreCase)) m = "";   // a text key without a model
			m = m.Replace('_', ' ').Trim();
			return m.Length > 10 ? m.Substring(0, 10) : m;
		}
	}
}
