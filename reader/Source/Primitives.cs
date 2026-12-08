using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;

namespace PulleyController
{
    // Data contract and monotonic clock used by the supplied MercurySource.
    public static class Clock
    {
        public static double Ms(long end, long start, long frequency)
        {
            if (frequency <= 0) throw new ArgumentException("Clock frequency must be positive.");
            return checked(end - start) * (1000.0 / frequency);
        }
    }
    public sealed class BatchReport
    {
        public string Epc;
        public int ReadCount;
        public Dictionary<string, object> Metadata;
    }
    public sealed class Input
    {
        public long Sequence, At, Arrival, BatchStart, BatchId;
        public string Kind, Epc, Reason, HostUtc;
        public int ReadCount = 1;
        public Dictionary<string, object> Metadata;
        public BatchReport[] Batch;
    }
}

namespace HandPrint
{
    public static class Json
    {
        public static string Write(object value)
        {
            return new JavaScriptSerializer { MaxJsonLength = 32000000 }.Serialize(value);
        }
        public static T Read<T>(string value)
        {
            return new JavaScriptSerializer { MaxJsonLength = 32000000 }.Deserialize<T>(value);
        }
    }
}
