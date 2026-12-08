using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace HandPrint.Fast
{
    public sealed class SameHandConfig
    {
        public bool Enabled = true;
        public string ServerUrl = "http://127.0.0.1:3000";
        public static SameHandConfig Load()
        {
            string path = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "samehand.json");
            return File.Exists(path) ? Json.Read<SameHandConfig>(File.ReadAllText(path)) : new SameHandConfig();
        }
        public static Uri Endpoint(string address)
        {
            Uri uri;
            if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || uri.Scheme != "http" || !uri.IsLoopback ||
                uri.AbsolutePath != "/" || uri.Query != "" || uri.Fragment != "" || uri.UserInfo != "")
                throw new ArgumentException("Use the local SameHand server address, for example http://127.0.0.1:3000.");
            return new Uri(uri, "/api/handprint/readings");
        }
    }

    public sealed class SameHandReading
    {
        public string schema = "handprint-reading-v1", unit = "mm", mode = "live";
        public string streamId, readerSessionId, layoutId, calibrationId, method, status, detail;
        public long sequence, frameSequence;
        public double sampleAgeMs;
        public double? estimatedLengthMm;
        public double[] intervalMm;
        public string[] tagStates;
        public int? coveredCount;
    }

    public static class SameHandMapper
    {
        public static string CalibrationId(string profilePath)
        {
            using (var hash = SHA256.Create())
            using (var input = File.OpenRead(profilePath))
                return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        }

        public static SameHandReading Map(FastFrame frame, int selected, bool connected, string readerSession,
            string layout, string calibration, long now, long frequency)
        {
            var r = new SameHandReading { readerSessionId = string.IsNullOrEmpty(readerSession) ? "not-connected" : readerSession,
                layoutId = layout, calibrationId = calibration, method = "Gamma renewal", status = "disconnected",
                detail = "Connect the M6e in the HandPrint app.", tagStates = Enumerable.Repeat("uncertain", 7).ToArray() };
            if (frame == null || !connected) return r;
            r.frameSequence = frame.BatchNumber;
            r.sampleAgeMs = Math.Max(0, (double)(now - frame.At) * 1000 / frequency);
            var m = frame.Methods[selected]; r.method = m.Name;
            if (r.sampleAgeMs >= 1500 || frame.Quality != null)
            { r.status = "uncertain"; r.detail = frame.Quality ?? "Reader data is stale."; return r; }
            r.tagStates = m.Covered.Select(p => p >= .85 ? "covered" : p <= .15 ? "open" : "uncertain").ToArray();
            double? mm = HandLength.ApproximateMm(m);
            bool pattern = mm.HasValue && m.Count >= 1 && m.Count <= 6 && r.tagStates.Length == 7 &&
                r.tagStates.Select((s, i) => s == (i >= 7 - m.Count ? "covered" : "open")).All(x => x);
            if (!pattern)
            { r.status = "uncertain"; r.detail = m.Status; return r; }
            r.status = "tracking"; r.estimatedLengthMm = mm; r.intervalMm = new[] { m.LowMm.Value, m.HighMm.Value };
            r.coveredCount = m.Count; r.detail = "Tag-based approximation. Align the wrist and fingertip stop.";
            return r;
        }
    }

    // One background sender with a latest-value mailbox: HTTP never blocks reader acquisition,
    // and a failed request cannot build a queue of old participant measurements.
    public sealed class SameHandPublisher : IDisposable
    {
        readonly object gate = new object();
        readonly ManualResetEvent stop = new ManualResetEvent(false);
        readonly Thread worker;
        readonly string streamId = Guid.NewGuid().ToString("N");
        SameHandReading latest;
        long latestAt, sequence;
        Uri endpoint;
        volatile bool enabled;
        public volatile string Status = "SameHand: waiting for the local server.";
        public SameHandPublisher(SameHandConfig config)
        {
            endpoint = SameHandConfig.Endpoint(config.ServerUrl); enabled = config.Enabled;
            worker = new Thread(Run) { IsBackground = true, Name = "SameHand live measurement sender" }; worker.Start();
        }
        public void Configure(string address, bool send)
        {
            var next = SameHandConfig.Endpoint(address);
            lock (gate) endpoint = next;
            enabled = send;
        }
        public void Update(SameHandReading value)
        {
            lock (gate) { latest = value; latestAt = Stopwatch.GetTimestamp(); }
        }
        public static void Post(Uri uri, SameHandReading value)
        {
            var request = (HttpWebRequest)WebRequest.Create(uri);
            request.Method = "POST"; request.ContentType = "application/json"; request.Proxy = null;
            request.Timeout = 900; request.ReadWriteTimeout = 900; request.AllowAutoRedirect = false;
            byte[] body = Encoding.UTF8.GetBytes(Json.Write(value)); request.ContentLength = body.Length;
            using (var output = request.GetRequestStream()) output.Write(body, 0, body.Length);
            using (var response = (HttpWebResponse)request.GetResponse())
                if ((int)response.StatusCode != 200) throw new IOException("The server did not accept the reading.");
        }
        void Run()
        {
            while (!stop.WaitOne(250))
            {
                if (!enabled) { Status = "SameHand: sending is off."; continue; }
                SameHandReading value; Uri uri; long sampled;
                lock (gate) { value = latest; sampled = latestAt; uri = endpoint; }
                if (value == null) continue;
                // Clone so the UI and sender never mutate a shared message.
                value = Json.Read<SameHandReading>(Json.Write(value));
                value.sampleAgeMs += Math.Max(0, (double)(Stopwatch.GetTimestamp() - sampled) * 1000 / Stopwatch.Frequency);
                if (value.sampleAgeMs >= 1500)
                { value.status = "uncertain"; value.estimatedLengthMm = null; value.intervalMm = null; value.coveredCount = null; value.tagStates = Enumerable.Repeat("uncertain", 7).ToArray(); value.detail = "Reader data is stale."; }
                value.streamId = streamId; value.sequence = ++sequence;
                try { Post(uri, value); Status = "SameHand: connected to " + uri.Authority + "."; }
                catch (Exception e) { Status = "SameHand: cannot send. Start the local server. " + e.Message; }
            }
        }
        public void Dispose()
        {
            stop.Set();
            if (worker.Join(2000)) stop.Dispose();
        }
    }
}
