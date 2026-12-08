using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Text.RegularExpressions;
using ThingMagic;

namespace PulleyController
{
    public sealed class MercurySource : IDisposable
    {
        Reader reader;
        Mutex owner;
        bool owns, subscribed, started, disposed, stopping;
        Thread batchWorker;
        volatile bool stopBatches;
        readonly ManualResetEvent stopBatchWait = new ManualResetEvent(false);
        object originalHopTime;
        readonly object callbackGate = new object ();
        readonly BlockingCollection<Input> queue;
        public volatile string Failure;
        public volatile int TemperatureC = int.MinValue;
        public long TemperatureAt;
        public long LateCallbacks, IgnoredDuringStop;
        public int HighWater;
        public readonly Dictionary<string, object> Identity = new Dictionary<string, object>();
        public MercurySource(BlockingCollection<Input> observations)
        {
            queue = observations;
        }

        public static string Hash(string path)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(path))
                return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
        }

        public void Connect(string uri, string explicitRegion = null, bool temperatureOnly = false, int? antennaPort = null)
        {
            if (antennaPort.HasValue && antennaPort.Value <= 0)
                throw new ArgumentException("Antenna port must be positive.");
            if (reader != null || disposed)
                throw new InvalidOperationException("Reader source is single-use; duplicate ownership/subscription prevented.");
            owner = new Mutex(false, "Local\\RFIDReader_" + uri.Replace(':', '_').Replace('/', '_').Replace('\\', '_').ToUpperInvariant());
            try
            {
                owns = owner.WaitOne(0);
            }
            catch (AbandonedMutexException)
            {
                owns = true;
            }

            if (!owns)
                throw new InvalidOperationException("Another controller process owns this reader.");
            reader = Reader.Create(uri);
            reader.Connect();
            try
            {
                TemperatureC = Convert.ToInt32(reader.ParamGet("/reader/radio/temperature"));
                TemperatureAt = Stopwatch.GetTimestamp();
            }
            catch
            {
            }

            var assembly = typeof(Reader).Assembly;
            Identity["uri"] = uri;
            Identity["assembly_path"] = assembly.Location;
            Identity["assembly_identity"] = assembly.FullName;
            Identity["assembly_sha256"] = Hash(assembly.Location);
            Identity["file_version"] = FileVersionInfo.GetVersionInfo(assembly.Location).FileVersion;
            Identity["process_64bit"] = Environment.Is64BitProcess;
            Identity["source_time_contract"] = "TagReadData.Time DateTime ticks + Kind + ISO value preserved; first/last RF read and epoch semantics unverified.";
            Identity["delivery_contract"] = "SDK TagRead callback, one observation per delivered record, ReadCount never expanded; live aggregation behavior requires validation.";
            string connectedModel = Convert.ToString(reader.ParamGet("/reader/version/model"));
            if (connectedModel.IndexOf("M6e", StringComparison.OrdinalIgnoreCase) < 0)
                throw new InvalidOperationException("Expected M6e; connected " + connectedModel + ". No settings changed.");
            if(!temperatureOnly)HandPrint.ReaderThermalPolicy.RequireStart(TemperatureC);
            if (temperatureOnly)
            {
                Identity["model"] = connectedModel;
                Identity["firmware"] = Describe(reader.ParamGet("/reader/version/software"));
                Identity["temperature_raw"] = Describe(reader.ParamGet("/reader/radio/temperature"));
                Identity["region"] = Describe(reader.ParamGet("/reader/region/id"));
                Identity["read_power_raw"] = Describe(reader.ParamGet("/reader/radio/readPower"));
                Identity["inventory_started"] = false;
                Identity["settings_changed"] = false;
                return;
            }

            Identity["initial_region"] = Describe(reader.ParamGet("/reader/region/id"));
            if (!string.IsNullOrWhiteSpace(explicitRegion))
            {
                Reader.Region selected;
                if (!Enum.TryParse<Reader.Region>(explicitRegion, false, out selected) || !((Reader.Region[])reader.ParamGet("/reader/region/supportedRegions")).Contains(selected))
                    throw new ArgumentException("Explicit region must be an exact supported Reader.Region name.");
                var current = (Reader.Region)reader.ParamGet("/reader/region/id");
                if (current != Reader.Region.UNSPEC && current != selected)
                    throw new InvalidOperationException("Existing region differs from the requested one; refusing to replace it.");
                if (current == Reader.Region.UNSPEC)
                {
                    reader.ParamSet("/reader/region/id", selected);
                    Identity["operator_authorized_region_selection"] = explicitRegion;
                }
            }

            // Inventory must cover several channels in each short batch. Keep the complete
            // region channel table and power; shorten the dwell rather than pinning a channel.
            if(connectedModel.IndexOf("M6e Micro USBPro",StringComparison.OrdinalIgnoreCase)>=0 &&
                Reader.Region.NA.Equals(reader.ParamGet("/reader/region/id")))
            {
                var channels=(int[])reader.ParamGet("/reader/region/hopTable");
                if(channels.Length<50)throw new InvalidOperationException("Expected the complete North American frequency table.");
                originalHopTime=reader.ParamGet("/reader/region/hopTime");
                reader.ParamSet("/reader/region/hopTime",25);
                if(Convert.ToInt32(reader.ParamGet("/reader/region/hopTime"))!=25)
                    throw new IOException("Reader did not accept the short inventory hop timing.");
                Identity["inventory_policy"]=new {Version="frequency-diversity-v1",HopTimeMs=25,
                    ReadMilliseconds=HandPrint.ReaderThermalPolicy.InventoryMilliseconds,
                    IdleMilliseconds=HandPrint.ReaderThermalPolicy.NormalIdleMilliseconds,
                    WarmIdleMilliseconds=HandPrint.ReaderThermalPolicy.WarmIdleMilliseconds,
                    WarmC=HandPrint.ReaderThermalPolicy.WarmC,ChannelCount=channels.Length};
            }

            var settings = new SortedDictionary<string, object>();
            foreach (string key in reader.ParamList())
            {
                if (key.IndexOf("license", StringComparison.OrdinalIgnoreCase) >= 0 || key.IndexOf("password", StringComparison.OrdinalIgnoreCase) >= 0)
                    continue;
                try
                {
                    settings[key] = Describe(reader.ParamGet(key));
                }
                catch (Exception e)
                {
                    settings[key] = new
                    {
                        Unsupported = true,
                        Error = e.Message
                    };
                }
            }

            Identity["effective_settings"] = settings;
            string model = Convert.ToString(reader.ParamGet("/reader/version/model"));
            Identity["model"] = model;
            Identity["firmware"] = Describe(reader.ParamGet("/reader/version/software"));
            Identity["region"] = Describe(reader.ParamGet("/reader/region/id"));
            var plan = reader.ParamGet("/reader/read/plan") as SimpleReadPlan;
            if (plan == null || plan.Op != null)
                throw new InvalidOperationException("Expected a simple inventory-only read plan with no embedded tag operation. Inventory not started.");
            if (antennaPort.HasValue)
            {
                int[] supported = (int[])reader.ParamGet("/reader/antenna/portList");
                if (!supported.Contains(antennaPort.Value))
                    throw new ArgumentException("Requested antenna port is not supported by this reader.");
                if (plan.Protocol != TagProtocol.GEN2)
                    throw new InvalidOperationException("Single-port pulley testing requires the existing GEN2 inventory plan.");
                Identity["read_plan_initial"] = settings["/reader/read/plan"];
                // Preserve the existing plan's other fields; select only the requested physical RF port.
                plan.Antennas = new[]
                {
                    antennaPort.Value
                };
                reader.ParamSet("/reader/read/plan", plan);
                settings["/reader/read/plan"] = Describe(reader.ParamGet("/reader/read/plan"));
                Identity["operator_requested_antenna_port"] = antennaPort.Value;
                Identity["read_plan_reason"] = "Selected antenna: inventory only on requested port " + antennaPort.Value + "; all other existing plan fields preserved.";
            }
            else if (plan.Antennas == null || plan.Antennas.Length == 0)
            {
                // The supplied/current M6eReader.Connect uses {1,2} for this exact model family.
                int[] supported = (int[])reader.ParamGet("/reader/antenna/portList");
                if (!supported.Contains(1) || !supported.Contains(2))
                    throw new InvalidOperationException("Reference ports 1 and 2 are not supported; select a verified read plan.");
                reader.ParamSet("/reader/read/plan", new SimpleReadPlan(new[] { 1, 2 }, TagProtocol.GEN2));
                Identity["read_plan_initial"] = settings["/reader/read/plan"];
                settings["/reader/read/plan"] = Describe(reader.ParamGet("/reader/read/plan"));
                Identity["read_plan_reason"] = "Explicit GEN2 ports 1,2 as in verified current M6eReader.Connect; replaces null default antenna list.";
            }

            if (model.IndexOf("M6e", StringComparison.OrdinalIgnoreCase) < 0)
                throw new InvalidOperationException("Expected the black M6e reader; connected model is " + model + ". Inventory not started.");
            if (Reader.Region.UNSPEC.Equals(reader.ParamGet("/reader/region/id")))
                throw new InvalidOperationException("Reader region is UNSPEC. No settings changed. Configure the correct region in the vendor tool before running.");
        }

        static object Describe(object value)
        {
            if (value == null)
                return null;
            var type = value.GetType();
            if (value is string || type.IsPrimitive || value is decimal)
                return value;
            if (type.IsEnum)
                return value.ToString();
            var array = value as Array;
            if (array != null)
                return array.Cast<object>().Select(Describe).ToArray();
            // Capture actual read-plan fields instead of serializing only the type name.
            var fields = new Dictionary<string, object>
            {
                {
                    "type",
                    type.FullName
                },
                {
                    "display",
                    value.ToString()
                }
            };
            foreach (var field in type.GetFields(BindingFlags.Instance | BindingFlags.Public))
            {
                object v = field.GetValue(value);
                if (v == null || v is string || v.GetType().IsPrimitive || v.GetType().IsEnum || v is Array)
                    fields[field.Name] = Describe(v);
                else
                    fields[field.Name] = v.ToString();
            }

            return fields;
        }

        public void Start()
        {
            if (reader == null || subscribed || started || disposed)
                throw new InvalidOperationException("Invalid or duplicate start.");
            reader.TagRead += OnRead;
            reader.ReadException += OnException;
            reader.StatsListener += OnStats;
            subscribed = true;
            lock (callbackGate)
                started = true;
            try
            {
                reader.StartReading();
            }
            catch
            {
                lock (callbackGate)
                    started = false;
                throw;
            }
        }

        public int RefreshTemperature()
        {
            if(reader==null||disposed)throw new InvalidOperationException("Reader is disconnected.");
            int temperature=Convert.ToInt32(reader.ParamGet("/reader/radio/temperature"));
            if(!HandPrint.ReaderThermalPolicy.Valid(temperature))throw new IOException("Invalid reader temperature; RF must remain off.");
            TemperatureC=temperature;Interlocked.Exchange(ref TemperatureAt,Stopwatch.GetTimestamp());return temperature;
        }
        public void StartBatches()
        {
            if (reader == null || subscribed || started || disposed || batchWorker != null)
                throw new InvalidOperationException("Invalid or duplicate batch start.");
            started = true;
            batchWorker = new Thread(() =>
            {
                long batchId = 0, lastTemperature = 0;
                try
                {
                    while (!stopBatches)
                    {
                        long begin = Stopwatch.GetTimestamp();
                        if(Clock.Ms(begin,lastTemperature,Stopwatch.Frequency)>=HandPrint.ReaderThermalPolicy.SampleSeconds*1000)
                        {
                            int temperature=RefreshTemperature();
                            if(!queue.TryAdd(new Input{Kind="sdk_status",Arrival=Stopwatch.GetTimestamp(),Reason="radio_temperature",Metadata=new Dictionary<string,object>{{"temperature_c",temperature}}}))throw new IOException("observation_queue_overflow");
                            lastTemperature=Stopwatch.GetTimestamp();
                        }
                        HandPrint.ReaderThermalPolicy.RequireScan(TemperatureC,Clock.Ms(Stopwatch.GetTimestamp(),Interlocked.Read(ref TemperatureAt),Stopwatch.Frequency)/1000);
                        if(stopBatches)break;
                        var records = reader.Read(HandPrint.ReaderThermalPolicy.InventoryMilliseconds);
                        long available = Stopwatch.GetTimestamp();
                        var batch = new Input
                        {
                            Kind = "batch",
                            HostUtc=DateTime.UtcNow.ToString("O"),
                            BatchId = ++batchId,
                            BatchStart = begin,
                            Arrival = available,
                            Batch = records.Select(t => new BatchReport { Epc = t.EpcString, ReadCount = t.ReadCount, Metadata = new Dictionary<string, object> { { "source_time_ticks", t.Time.Ticks }, { "source_time_kind", t.Time.Kind.ToString() }, { "source_time_iso", t.Time.ToString("O") }, { "sdk_metadata_flags", t.metaDataFlags.ToString() }, { "rssi_raw", t.Rssi }, { "antenna_raw", t.Antenna }, { "frequency_raw", t.Frequency }, { "phase_raw", t.Phase }, { "timing_quality", "actual_Read250_batch_shared_host_availability_not_individual_RF_time" } } }).ToArray()
                        };
                        if (!queue.TryAdd(batch))
                            throw new IOException("observation_queue_overflow");
                        HighWater = Math.Max(HighWater, queue.Count);
                        // Read() has completed before this RF idle interval. Pause wakes it
                        // immediately; thermal limits are checked again before the next read.
                        if(stopBatchWait.WaitOne(HandPrint.ReaderThermalPolicy.IdleMilliseconds(TemperatureC)))break;
                    }
                }
                catch (Exception e)
                {
                    Failure = e.Message.StartsWith("RF ",StringComparison.Ordinal)?e.Message:"batch_reader_error: " + e;
                }
            })
            {
                IsBackground = true,
                Name = "RFID batch reader"
            };
            batchWorker.Start();
        }

        void OnRead(object sender, TagReadDataEventArgs args)
        {
            lock (callbackGate)
            {
                long arrival = Stopwatch.GetTimestamp();
                if (stopping)
                {
                    Interlocked.Increment(ref IgnoredDuringStop);
                    return;
                }

                if (!started || disposed)
                {
                    Interlocked.Increment(ref LateCallbacks);
                    Failure = "stale_callback_after_stop";
                    return;
                }

                try
                {
                    var t = args.TagReadData;
                    var input = new Input
                    {
                        Kind = "read",
                        Arrival = arrival,
                        Epc = t.EpcString,
                        ReadCount = t.ReadCount,
                        Metadata = new Dictionary<string, object>
                        {
                            {
                                "source_time_ticks",
                                t.Time.Ticks
                            },
                            {
                                "source_time_kind",
                                t.Time.Kind.ToString()
                            },
                            {
                                "source_time_iso",
                                t.Time.ToString("O")
                            },
                            {
                                "source_time_units",
                                "DateTime ticks; RF event semantics unverified"
                            },
                            {
                                "rssi_raw",
                                t.Rssi
                            },
                            {
                                "antenna_raw",
                                t.Antenna
                            },
                            {
                                "frequency_raw",
                                t.Frequency
                            },
                            {
                                "phase_raw",
                                t.Phase
                            },
                            {
                                "sdk_metadata_flags",
                                t.metaDataFlags.ToString()
                            },
                            {
                                "field_quality",
                                "SDK-returned values; inspect metadata flags before treating optional fields as measured"
                            },
                            {
                                "timing_quality",
                                t.ReadCount > 1 ? "host_delivery_aggregated" : "host_delivery_RF_correspondence_unverified"
                            }
                        }
                    };
                    if (!queue.TryAdd(input))
                        Failure = "observation_queue_overflow";
                    HighWater = Math.Max(HighWater, queue.Count);
                }
                catch (Exception e)
                {
                    Failure = "callback_error: " + e.Message;
                }
            }
        }

        void OnException(object sender, ReaderExceptionEventArgs args)
        {
            Failure = "reader_error: " + args.ReaderException;
        }

        void OnStats(object sender, StatsReportEventArgs args)
        {
            string value = Convert.ToString(args.StatsReport);
            var match = Regex.Match(value ?? "", "Temperature:\\s*(-?[0-9]+)\\s*C", RegexOptions.IgnoreCase);
            int temperature;
            if (match.Success && int.TryParse(match.Groups[1].Value, out temperature))
            {
                TemperatureC = temperature;
                Interlocked.Exchange(ref TemperatureAt, Stopwatch.GetTimestamp());
            }

            SdkStatus("stats", value);
        }

        void SdkStatus(string kind, string value)
        {
            lock (callbackGate)
            {
                if (!started || disposed)
                    return;
                if (!queue.TryAdd(new Input { Kind = "sdk_status", Arrival = Stopwatch.GetTimestamp(), Reason = kind, Metadata = new Dictionary<string, object> { { "sdk_report", value } } }))
                    Failure = "observation_queue_overflow";
            }
        }

        public void Dispose()
        {
            if (disposed)
                return;
            lock (callbackGate)
            {
                stopping = true;
                started = false;
            }

            stopBatches = true;
            stopBatchWait.Set();
            if (batchWorker != null && batchWorker.IsAlive)
                batchWorker.Join();
            try
            {
                if (reader != null)
                {
                    try
                    {
                        if (subscribed)
                            reader.StopReading();
                    }
                    catch (Exception e)
                    {
                        Failure = "stop_error: " + e.Message;
                    }
                    finally
                    {
                        if (subscribed)
                        {
                            reader.TagRead -= OnRead;
                            reader.ReadException -= OnException;
                            reader.StatsListener -= OnStats;
                            subscribed = false;
                        }

                        try
                        {
                            try { if(originalHopTime!=null)reader.ParamSet("/reader/region/hopTime",originalHopTime); }
                            finally { reader.Destroy(); }
                        }
                        catch (Exception e)
                        {
                            Failure = "destroy_error: " + e.Message;
                        }

                        reader = null;
                    }
                }
            }
            finally
            {
                lock (callbackGate)
                {
                    disposed = true;
                    stopping = false;
                }

                if (owns)
                {
                    owner.ReleaseMutex();
                    owns = false;
                }

                if (owner != null)
                    owner.Dispose();
            }
        }
    }
}
