using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;
using PulleyController;

namespace HandPrint
{
    public sealed class WindowBuilder
    {
        public readonly List<Sample> Samples = new List<Sample>();
        public readonly List<double> BatchTimes = new List<double>();
        public readonly long Start;
        public WindowBuilder(long start) { Start = start; }
        public void Accept(Input input)
        {
            if (input.Kind != "batch" || input.BatchStart < Start) return;
            double seconds = Clock.Ms(input.Arrival, Start, Stopwatch.Frequency) / 1000;
            BatchTimes.Add(seconds);
            foreach (BatchReport r in input.Batch ?? new BatchReport[0])
                if (!string.IsNullOrWhiteSpace(r.Epc)) Samples.Add(new Sample { Seconds = seconds,
                    Epc = RowSetup.Epc(r.Epc), Rssi = Signals.ValidRssi(r.Metadata),
                    SdkReadCount = Signals.HasFlag(r.Metadata, "READCOUNT", 1) && r.ReadCount >= 0 ? (int?)r.ReadCount : null });
        }
        public SignalWindow Summarize(double duration)
        {
            int bins = (int)Math.Ceiling(duration);
            double[] arrivals = BatchTimes.Where(t => t >= 0 && t < duration).OrderBy(t => t).ToArray();
            var w = new SignalWindow { DurationSeconds = duration,
                AcquisitionCoverage = (double)arrivals.Select(t => (int)t).Distinct().Count() / bins };
            double previous = 0;
            foreach (double at in arrivals) { w.MaximumBatchGapMs = Math.Max(w.MaximumBatchGapMs, (at - previous) * 1000); previous = at; }
            w.MaximumBatchGapMs = Math.Max(w.MaximumBatchGapMs, (duration - previous) * 1000);
            foreach (var group in Samples.Where(s => s.Seconds >= 0 && s.Seconds < duration).GroupBy(s => s.Epc))
            {
                double[] rssi = group.Where(s => s.Rssi.HasValue).Select(s => s.Rssi.Value).ToArray();
                var counts = group.Where(s => s.SdkReadCount.HasValue).Select(s => s.SdkReadCount.Value).ToArray();
                w.Tags[group.Key] = new TagSignal { Records = group.Count(),
                    Coverage = (double)group.Select(s => (int)s.Seconds).Distinct().Count() / bins,
                    MedianRssi = rssi.Length == 0 ? (double?)null : Signals.Quantile(rssi, .5),
                    SdkReadRate = counts.Length == 0 ? (double?)null : counts.Sum(n => (double)n) / duration };
            }
            return w;
        }
    }
    public sealed class CaptureTicket
    {
        public string Id = Guid.NewGuid().ToString("N");
        public string Kind, Signature;
        public int KnownCoveredCount = -1, IdentifySlot = -1;
        public int Seconds = 5;
        public bool OperatorConfirmedReposition;
        public RowSetup Setup;
    }
    public sealed class CaptureDone
    {
        public CaptureTicket Ticket;
        public RecordedWindow Record;
    }
    public sealed class SevenSession : IDisposable
    {
        readonly BlockingCollection<Input> queue = new BlockingCollection<Input>(10000);
        readonly ConcurrentQueue<CaptureTicket> requests = new ConcurrentQueue<CaptureTicket>();
        readonly Thread worker;
        readonly string folder, port;
        readonly int antenna;
        readonly string region;
        volatile bool stopping;
        public volatile bool Connected, Capturing, Starting = true, Finished;
        public volatile string Status = "Connecting...", HardwareSignature = "";
        public volatile int TemperatureC=int.MinValue;
        public long TemperatureAt;
        public string ThermalText
        {
            get{return TemperatureC==int.MinValue?"Internal temperature: not checked; valid sensor required.":"Internal "+TemperatureC+" C"+(Finished?" (last reading; RF off)":Connected?" · RF active":" · RF off")+" · stop 70 C / reconnect <=55 C";}
        }
        public readonly string Id = DateTime.UtcNow.ToString("yyyyMMddTHHmmssfff") + "-" + Guid.NewGuid().ToString("N").Substring(0, 6);
        public Action<SignalWindow> Live;
        public Action<Input> Batch;
        public Action<CaptureDone> Complete;
        public SevenSession(string data, string port, int antenna, string region)
        {
            this.port = port; this.antenna = antenna; this.region = region;
            folder = Path.Combine(data, "sessions", Id); Directory.CreateDirectory(folder);
            worker = new Thread(Run) { IsBackground = true, Name = "Seven-tag M6e owner" }; worker.Start();
        }
        public void Capture(CaptureTicket ticket)
        {
            if (!Connected || Capturing || stopping) throw new InvalidOperationException("Wait for the reader's current operation.");
            if (ticket.Seconds < 5 || ticket.Seconds > 30) throw new ArgumentOutOfRangeException("ticket.Seconds");
            Capturing = true; requests.Enqueue(ticket);
        }
        RecordedWindow Record(CaptureTicket ticket, SignalWindow w)
        {
            return new RecordedWindow { Id = ticket.Id, SessionId = Id, Signature = ticket.Signature,
                Kind = ticket.Kind, HardwareSignature = HardwareSignature, SavedUtc = DateTime.UtcNow,
                KnownCoveredCount = ticket.KnownCoveredCount, IdentifySlot = ticket.IdentifySlot,
                OperatorConfirmedReposition = ticket.OperatorConfirmedReposition, Setup = ticket.Setup, Window = w };
        }
        void Run()
        {
            MercurySource source = null; StreamWriter raw = null;
            CaptureTicket active = null; WindowBuilder capture = null;
            try
            {
                source = new MercurySource(queue);
                source.Connect("tmr:///" + port, explicitRegion: region, antennaPort: antenna);
                object settings; source.Identity.TryGetValue("effective_settings", out settings);
                var effective = settings as SortedDictionary<string, object>;
                object power = effective != null && effective.ContainsKey("/reader/radio/readPower") ? effective["/reader/radio/readPower"] : null;
                HardwareSignature = Json.Write(new { Model = source.Identity["model"], Firmware = source.Identity["firmware"],
                    Region = source.Identity["region"], Power = power, Antenna = antenna, Api = source.Identity["assembly_identity"] });
                Files.Save(Path.Combine(folder, "reader.json"), new { SessionId = Id, Frequency = Stopwatch.Frequency, Identity = source.Identity });
                raw = new StreamWriter(Path.Combine(folder, "raw.jsonl"), false, new System.Text.UTF8Encoding(false), 65536);
                ReaderThermalPolicy.RequireStart(source.RefreshTemperature());
                source.StartBatches(); Connected = true; Starting = false;
                Status = "Connected. Fast live comparison is running.";
                var recent = new Queue<Input>(); long sequence = 0, lastLive = Stopwatch.GetTimestamp(), lastFlush = lastLive,lastState=0;
                while (!stopping)
                {
                    TemperatureC=source.TemperatureC;Interlocked.Exchange(ref TemperatureAt,Interlocked.Read(ref source.TemperatureAt));
                    if (source.Failure != null) throw new IOException(source.Failure);
                    ReaderThermalPolicy.RequireScan(TemperatureC,Clock.Ms(Stopwatch.GetTimestamp(),Interlocked.Read(ref TemperatureAt),Stopwatch.Frequency)/1000);
                    long now = Stopwatch.GetTimestamp(); CaptureTicket next;
                    if(Clock.Ms(now,lastState,Stopwatch.Frequency)>=1000){WriteState();lastState=now;}
                    if (active == null && requests.TryDequeue(out next))
                    {
                        active = next; capture = new WindowBuilder(now + 3 * Stopwatch.Frequency);
                        raw.WriteLine(Json.Write(new { Kind = "capture_requested", At = now, Start = capture.Start, Ticket = active }));
                    }
                    Input input;
                    if (queue.TryTake(out input, 15))
                    {
                        input.Sequence = ++sequence; input.At = input.Arrival; raw.WriteLine(Json.Write(input));
                        if(input.Kind=="batch")raw.Flush();
                        object temperature;
                        if(input.Kind=="sdk_status"&&input.Reason=="radio_temperature"&&input.Metadata!=null&&input.Metadata.TryGetValue("temperature_c",out temperature))ReaderThermalPolicy.RequireScan(Convert.ToInt32(temperature),0);
                        recent.Enqueue(input);
                        if(input.Kind=="batch"){var onBatch=Batch;if(onBatch!=null)onBatch(input);}
                        if (capture != null && input.Arrival < capture.Start + active.Seconds * Stopwatch.Frequency) capture.Accept(input);
                    }
                    while (recent.Count > 0 && recent.Peek().Arrival < now - 6 * Stopwatch.Frequency) recent.Dequeue();
                    if (Clock.Ms(now, lastFlush, Stopwatch.Frequency) >= 1000) { raw.Flush(); lastFlush = now; }
                    if (Clock.Ms(now, lastLive, Stopwatch.Frequency) >= 1000)
                    {
                        var live = new WindowBuilder(now - 5 * Stopwatch.Frequency);
                        foreach (Input item in recent) if (item.Arrival < now) live.Accept(item);
                        var notify = Live; if (notify != null) notify(live.Summarize(5)); lastLive = now;
                    }
                    if (active == null) continue;
                    double elapsed = Clock.Ms(now, capture.Start, Stopwatch.Frequency) / 1000;
                    Status = elapsed < 0 ? "Settle; recording starts in " + Math.Ceiling(-elapsed) + " s." : "Hold still; " + Math.Max(0, Math.Ceiling(active.Seconds - elapsed)) + " s left.";
                    if (elapsed < active.Seconds) continue;
                    var done = new CaptureDone { Ticket = active, Record = Record(active, capture.Summarize(active.Seconds)) };
                    raw.WriteLine(Json.Write(new { Kind = "capture_complete", At = now, Result = done })); raw.Flush();
                    active = null; capture = null; Capturing = false; Status = "Recording finished and saved.";
                    var complete = Complete; if (complete != null) complete(done);
                }
            }
            catch (Exception error)
            {
                Status = error.Message;
                if (error is ArgumentException && ((ArgumentException)error).ParamName == "baudRate") Status = "Windows rejected this port's serial speed. Select the M6e USB serial COM port.";
                try { Files.Save(Path.Combine(folder, "failure.json"), new { Error = error.ToString(), ReaderStarted = Connected }); } catch (IOException) { } catch (UnauthorizedAccessException) { }
                if (active != null)
                {
                    SignalWindow w = capture == null ? new SignalWindow() : capture.Summarize(active.Seconds); w.Failure = error.Message;
                    var complete = Complete; if (complete != null) complete(new CaptureDone { Ticket = active, Record = Record(active, w) });
                    active = null; capture = null;
                }
            }
            finally
            {
                Connected = false; Capturing = false;
                if(active!=null)
                {
                    var failed=capture==null?new SignalWindow():capture.Summarize(active.Seconds);failed.Failure="Reader stopped before this recording completed.";
                    var notify=Complete;if(notify!=null)notify(new CaptureDone{Ticket=active,Record=Record(active,failed)});
                }
                if(source!=null){TemperatureC=source.TemperatureC;Interlocked.Exchange(ref TemperatureAt,Interlocked.Read(ref source.TemperatureAt));}
                try { if (source != null) source.Dispose(); } catch (Exception error) { Status = "Reader shutdown: " + error.Message; }
                try { if (raw != null) raw.Dispose(); } catch (Exception error) { Status = "Log flush: " + error.Message; }
                Starting = false; Finished = true;
                if(stopping&&Status=="Disconnecting...")Status="Disconnected. Reader RF stopped.";
                WriteState();
            }
        }
        void WriteState()
        {
            try{Files.Save(Path.Combine(folder,"reader-status.json"),new {SessionId=Id,UpdatedUtc=DateTime.UtcNow.ToString("O"),TemperatureC=ReaderThermalPolicy.Valid(TemperatureC)?(int?)TemperatureC:null,
                TemperatureAgeSeconds=TemperatureC==int.MinValue?(double?)null:Clock.Ms(Stopwatch.GetTimestamp(),Interlocked.Read(ref TemperatureAt),Stopwatch.Frequency)/1000,
                RfActive=Connected&&!stopping,Finished,Status,StopC=ReaderThermalPolicy.StopC,RestartC=ReaderThermalPolicy.RestartC,WarningC=ReaderThermalPolicy.WarningC});}catch(IOException){}catch(UnauthorizedAccessException){}
        }
        public void Dispose()
        {
            if(!Finished)Status="Disconnecting...";
            stopping = true;
            if (!worker.Join(5000)) Status = "Reader is still closing. Wait before reconnecting.";
        }
    }
}
