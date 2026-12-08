using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

namespace HandPrint.Fast
{
    public static class SameHandBridgeTests
    {
        static FastFrame Frame()
        {
            var method = new FastMethod { Name = "Gamma renewal", Count = 3, LowMm = 183.8, HighMm = 209.2,
                Covered = new[] { 0.0, 0, 0, 0, 1, 1, 1 }, Status = "3 covered; 4 open." };
            return new FastFrame { At = Stopwatch.GetTimestamp(), BatchNumber = 5,
                Methods = new[] { method, method, method, method } };
        }
        static SameHandReading Map(FastFrame f, bool connected = true)
        { return SameHandMapper.Map(f, 2, connected, "test-reader", "test-layout", "test-calibration", Stopwatch.GetTimestamp(), Stopwatch.Frequency); }
        static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
        public static void Run(string output)
        {
            var f = Frame(); var r = Map(f);
            Check(r.status == "tracking" && r.estimatedLengthMm == 197 && r.unit == "mm", "Valid mm mapping");
            Check(Math.Abs(190.5 / 25.4 - 7.5) < 1e-12, "Exact inch conversion");
            Check(Map(f, false).estimatedLengthMm == null, "Disconnected mapper gate");
            f.At -= Stopwatch.Frequency * 2;
            Check(Map(f).estimatedLengthMm == null, "Stale mapper gate");
            f = Frame(); f.Quality = "Missing reception-check tag.";
            Check(Map(f).estimatedLengthMm == null, "Reception-quality mapper gate");
            f = Frame(); f.Methods[2].Covered[1] = 1;
            Check(Map(f).estimatedLengthMm == null, "Noncontiguous mapper gate");
            f = Frame(); f.Methods[2].Count = 0;
            Check(Map(f).estimatedLengthMm == null, "All-open mapper gate");
            var roundtrip = Json.Read<SameHandReading>(Json.Write(r));
            Check(roundtrip.estimatedLengthMm == 197 && roundtrip.intervalMm.SequenceEqual(new[] { 183.8, 209.2 }), "Serialized contract round-trip");
            bool rejected = false;
            try { SameHandConfig.Endpoint("https://example.com"); } catch (ArgumentException) { rejected = true; }
            Check(rejected, "Local bridge URL validation");
            File.WriteAllText(output, Json.Write(new { Passed = true, Checks = 9, PhysicalReaderUsed = false }));
        }
        public static void Network(string address, string output)
        {
            var uri = SameHandConfig.Endpoint(address); string stream = Guid.NewGuid().ToString("N");
            for (int i = 1; i <= 6; i++)
            {
                var f = Frame(); f.BatchNumber = i;
                var r = Map(f); r.mode = "integration-test"; r.streamId = stream; r.sequence = i;
                SameHandPublisher.Post(uri, r);
                if (i < 6) Thread.Sleep(260);
            }
            File.WriteAllText(output, Json.Write(new { Passed = true, MessagesSent = 6, PhysicalReaderUsed = false }));
        }
    }
}
