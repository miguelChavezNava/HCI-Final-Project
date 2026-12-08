using System;
using System.IO;
namespace HandPrint
{
    public static class ReaderThermalPolicy
    {
        // Conservative application limits, additional to USBPro firmware protection.
        public const int WarningC=60,StopC=70,RestartC=55;
        public const double SampleSeconds=2,MaximumSampleAgeSeconds=8;
        public const int InventoryMilliseconds=250,NormalIdleMilliseconds=250,WarmIdleMilliseconds=750,WarmC=55;
        public static int IdleMilliseconds(int temperature)
        {
            if(!Valid(temperature))throw new IOException("Reader temperature is unavailable.");
            return temperature>=WarmC?WarmIdleMilliseconds:NormalIdleMilliseconds;
        }
        public static bool Valid(int temperature){return temperature>=-40&&temperature<=125;}
        public static void RequireStart(int temperature)
        {
            if(!Valid(temperature))throw new IOException("RF remains off: reader temperature is unavailable.");
            if(temperature>RestartC)throw new IOException("RF remains off: internal temperature is "+temperature+" C. Let it cool to "+RestartC+" C or below, then reconnect.");
        }
        public static void RequireScan(int temperature,double ageSeconds)
        {
            if(!Valid(temperature)||double.IsNaN(ageSeconds)||ageSeconds<0||ageSeconds>MaximumSampleAgeSeconds)
                throw new IOException("RF stopped: no fresh, valid reader temperature. Check the connection before reconnecting.");
            if(temperature>=StopC)throw new IOException("RF stopped for cooling: internal temperature reached "+temperature+" C (software stop "+StopC+" C). Reconnect after it cools to "+RestartC+" C or below.");
        }
    }
}
