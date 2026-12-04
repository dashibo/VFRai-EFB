// The values the VFRaTc window reads from the sim (in the EFB with SimVar.GetSimVarValue),
// for the device page over SimConnect: once a second, the same names as Sources.readSim.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace VfrLink
{
	public class VfrData
	{
		public Dictionary<string, object> Values = new Dictionary<string, object>();
		public DateTime At;
	}

	public partial class SimClient
	{
		const uint DEF_VFR = 20, REQ_VFR = 20, DEF_VFRSTR = 21, REQ_VFRSTR = 21;
		const int STRING64 = 7;

		static readonly string[] VFR = {
			"INDICATED ALTITUDE|feet", "PLANE HEADING DEGREES MAGNETIC|degrees", "ZULU TIME|seconds", "TRANSPONDER CODE:1|Bco16",
			"SEA LEVEL PRESSURE|millibars", "SIM ON GROUND|bool", "GROUND VELOCITY|knots", "PLANE LATITUDE|degrees", "PLANE LONGITUDE|degrees",
			"COM ACTIVE FREQUENCY:1|MHz", "SIMULATION TIME|seconds", "KOHLSMAN SETTING MB:1|millibars", "FUEL TOTAL QUANTITY|gallons",
			"ENG FUEL FLOW GPH:1|gallons per hour", "ENG FUEL FLOW GPH:2|gallons per hour",
		};
		static readonly string[] VFR_STR = { "ATC ID", "ATC TYPE", "ATC MODEL" };

		[DllImport(DLL, CharSet = CharSet.Ansi)] static extern int SimConnect_MapClientEventToSimEvent(IntPtr h, uint eventId, string name);
		[DllImport(DLL)] static extern int SimConnect_TransmitClientEvent(IntPtr h, uint obj, uint eventId, uint data, uint group, uint flags);
		const uint GROUP_PRIORITY_HIGHEST = 1, EVENT_FLAG_GROUPID_IS_PRIORITY = 0x10;
		// what a device may set in the aircraft (FIX buttons of VFRaTc)
		static readonly string[] EVENTS = { "XPNDR_SET", "KOHLSMAN_SET", "COM_RADIO_SET_HZ", "COM_STBY_RADIO_SET_HZ" };
		const uint EVENT_BASE = 100;
		readonly System.Collections.Concurrent.ConcurrentQueue<Tuple<uint, uint>> pendingEvents = new System.Collections.Concurrent.ConcurrentQueue<Tuple<uint, uint>>();

		// queued for the SimConnect thread; false when the event is not allowed
		public bool SendEvent(string name, uint value)
		{
			int i = Array.IndexOf(EVENTS, name);
			if (i < 0 || !Connected) return false;
			pendingEvents.Enqueue(Tuple.Create(EVENT_BASE + (uint)i, value));
			return true;
		}

		// on the SimConnect thread: send what the devices asked for
		void VfrPump()
		{
			Tuple<uint, uint> e;
			while (h != IntPtr.Zero && pendingEvents.TryDequeue(out e))
				SimConnect_TransmitClientEvent(h, 0, e.Item1, e.Item2, GROUP_PRIORITY_HIGHEST, EVENT_FLAG_GROUPID_IS_PRIORITY);
		}

		public VfrData Vfr;                       // newest, null until the sim sends it
		string[] vfrStrings = { "", "", "" };

		void VfrOpen()
		{
			foreach (var a in VFR)
			{
				var p = a.Split('|');
				SimConnect_AddToDataDefinition(h, DEF_VFR, p[0], p[1], FLOAT64, 0, UNUSED);
			}
			foreach (var s in VFR_STR) SimConnect_AddToDataDefinition(h, DEF_VFRSTR, s, null, STRING64, 0, UNUSED);
			SimConnect_RequestDataOnSimObject(h, REQ_VFR, DEF_VFR, 0, PERIOD_SECOND, 0, 0, 0, 0);
			SimConnect_RequestDataOnSimObject(h, REQ_VFRSTR, DEF_VFRSTR, 0, PERIOD_SECOND, 0, 0, 0, 0);
			for (int i = 0; i < EVENTS.Length; i++) SimConnect_MapClientEventToSimEvent(h, EVENT_BASE + (uint)i, EVENTS[i]);
		}

		// true when the packet was one of ours
		bool VfrDispatch(IntPtr p, uint size)
		{
			uint req = (uint)Marshal.ReadInt32(p, 12);
			if (req == REQ_VFRSTR)
			{
				if (size < 40 + VFR_STR.Length * 64) return true;
				for (int i = 0; i < VFR_STR.Length; i++)
				{
					var b = new byte[64];
					Marshal.Copy(p + 40 + i * 64, b, 0, 64);
					int n = Array.IndexOf(b, (byte)0);
					vfrStrings[i] = Encoding.UTF8.GetString(b, 0, n < 0 ? 64 : n).Trim();
				}
				return true;
			}
			if (req != REQ_VFR) return false;
			var v = new double[VFR.Length];
			if (size < 40 + v.Length * 8) return true;
			Marshal.Copy(p + 40, v, 0, v.Length);
			// squawk: BCO16 (0x6377) -> the digits as a number (6377), as the EFB gets them
			int bco = (int)v[3];
			int squawk = 0;
			int.TryParse(bco.ToString("X4"), out squawk);
			Vfr = new VfrData
			{
				At = DateTime.Now,
				Values = new Dictionary<string, object>
				{
					["ok"] = true,
					["atcId"] = vfrStrings[0], ["atcType"] = vfrStrings[1], ["atcModel"] = vfrStrings[2],
					["alt"] = v[0], ["hdg"] = v[1], ["zulu"] = v[2], ["squawk"] = squawk, ["slp"] = v[4], ["ground"] = v[5] != 0,
					["gs"] = v[6], ["lat"] = v[7], ["lon"] = v[8], ["com1"] = Math.Round(v[9], 3), ["simTime"] = v[10], ["kohlsman"] = v[11],
					["fuelGal"] = v[12], ["flowGph"] = v[13] + v[14],
				},
			};
			return true;
		}
	}
}
