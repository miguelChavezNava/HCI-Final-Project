using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using PulleyController;

namespace HandPrint.Fast
{
    public static class BoardProfileExport
    {
        public sealed class Marker { public string Kind; public long Start; public CaptureTicket Ticket; }
        public sealed class Identity { public long Frequency; }
        public sealed class ReaderPort { public int Antenna; }
        public sealed class Selection { public string FileName; }
        public static int Antenna(FastProfile profile)
        {
            var saved=Json.Read<ReaderPort>(profile.Open.HardwareSignature);
            if(saved==null||saved.Antenna<1||saved.Antenna>8)throw new InvalidDataException("The calibration's reader antenna port is missing.");
            return saved.Antenna;
        }

        public static FastProfile Build(RowSetup setup, RecordedWindow open, RecordedWindow hidden,
            string dataFolder, IEnumerable<int> checkedCounts)
        {
            setup.Validate(true); setup.ValidateLengthGeometry();
            if (!setup.UseRowAnchor || setup.Direction != "TowardWrist")
                throw new InvalidDataException("Fast live mode uses wrist-side coverage with Tag 1 kept uncovered.");
            if (!Enumerable.Range(setup.MinimumCoverCount(), setup.RequiredPatternCount()).All(n => checkedCounts.Contains(n)))
                throw new InvalidDataException("Check supported cover counts "+setup.MinimumCoverCount()+" through "+setup.MaximumCoverCount()+" before using this calibration.");
            RowInference.CheckCalibration(setup, open, hidden);
            long frequency,hiddenFrequency;
            Input[] openBatches=ReadBatches(dataFolder,open,out frequency),hiddenBatches=ReadBatches(dataFolder,hidden,out hiddenFrequency);
            if(frequency!=hiddenFrequency)throw new InvalidDataException("Endpoint capture clock frequencies differ.");
            var profile = new FastProfile { Schema = "handprint-fast-profile-v1", Setup = setup.Copy(), Open = open,
                Hidden = hidden, ClockFrequency = frequency, OpenBatches = openBatches, HiddenBatches = hiddenBatches,
                SourceDataFolder = Path.GetFullPath(dataFolder), SourceSession = hidden.SessionId,SourceSessions=new[]{open.SessionId,hidden.SessionId}.Distinct().ToArray(),
                Scope = "Assembled board: confirmed geometry, actual reachable endpoint recordings, and "+setup.RequiredPatternCount()+" independent pattern checks. Hand-length accuracy still requires ruler comparisons." };
            profile.Fit(); return profile;
        }
        static Input[] ReadBatches(string dataFolder,RecordedWindow record,out long frequency)
        {
            string root = Path.GetFullPath(Path.Combine(dataFolder, "sessions")) + Path.DirectorySeparatorChar;
            string session = Path.GetFullPath(Path.Combine(root, record.SessionId));
            if (!session.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Invalid reader session path.");
            frequency = Json.Read<Identity>(File.ReadAllText(Path.Combine(session, "reader.json"))).Frequency;
            if (frequency <= 0) throw new InvalidDataException("The reader's recorded clock frequency is missing.");
            var markers = new Dictionary<string, long>(); var batches = new List<Input>();
            using (var file = new FileStream(Path.Combine(session, "raw.jsonl"), FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var input = new StreamReader(file))
            {
                string line;
                while ((line = input.ReadLine()) != null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    var marker = Json.Read<Marker>(line);
                    if (marker.Kind == "capture_requested" && marker.Ticket != null) markers[marker.Ticket.Id] = marker.Start;
                    else if (marker.Kind == "batch") batches.Add(Json.Read<Input>(line));
                }
            }
            long start;
            if(!markers.TryGetValue(record.Id,out start))throw new InvalidDataException("A calibration capture marker is missing from the raw reader log.");
            long end=start+(long)Math.Round(record.Window.DurationSeconds*frequency);
            return batches.Where(b=>b.BatchStart>=start&&b.Arrival<end).ToArray();
        }

        public static string Resolve(string fallback, string dataFolder)
        {
            string pointer = Path.Combine(dataFolder, "active-profile.json");
            if (!File.Exists(pointer)) return fallback;
            var selected = Json.Read<Selection>(File.ReadAllText(pointer));
            if (selected == null || string.IsNullOrEmpty(selected.FileName) || Path.GetFileName(selected.FileName) != selected.FileName)
                throw new InvalidDataException("The active calibration filename is invalid.");
            string target = Path.Combine(dataFolder, "Profiles", selected.FileName);
            if (!File.Exists(target)) throw new InvalidDataException("The selected board calibration is missing. Restore its file in FastData/Profiles.");
            return target;
        }
        public static string Activate(string profilePath, string dataFolder)
        {
            var p = Json.Read<FastProfile>(File.ReadAllText(profilePath)); p.Fit();
            string name = SameHandMapper.CalibrationId(profilePath) + ".json";
            string target = Path.Combine(dataFolder, "Profiles", name);
            if (!File.Exists(target)) Files.Save(target, p);
            Files.Save(Path.Combine(dataFolder, "active-profile.json"), new Selection { FileName = name });
            return target;
        }
    }
}
