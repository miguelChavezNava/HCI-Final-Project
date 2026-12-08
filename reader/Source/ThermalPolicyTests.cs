using System;
using System.IO;
namespace HandPrint.Fast
{
    public static class ThermalPolicyTests
    {
        static int checks;
        static void Check(bool value,string message){checks++;if(!value)throw new Exception(message);}
        static bool Allowed(Action action){try{action();return true;}catch(IOException){return false;}}
        public static void Run(string output)
        {
            checks=0;
            Check(Allowed(()=>ReaderThermalPolicy.RequireStart(55)),"Reconnect permitted at 55 C");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireStart(56)),"Reconnect held above 55 C");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireStart(70)),"Hot reconnect cannot start RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireStart(int.MinValue)),"Unavailable sensor cannot start RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireStart(126)),"Invalid high sensor cannot start RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireStart(-41)),"Invalid low sensor cannot start RF");
            Check(Allowed(()=>ReaderThermalPolicy.RequireScan(69,1)),"Below stop threshold with a fresh sample");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(70,0)),"Pause begins at exactly 70 C");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(73,0)),"Previously observed 73 C is blocked");
            Check(Allowed(()=>ReaderThermalPolicy.RequireScan(40,8)),"Maximum permitted sample age");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(40,8.01)),"Stale sensor stops RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(40,double.NaN)),"Unknown sensor age stops RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(40,-1)),"Invalid sensor time stops RF");
            Check(!Allowed(()=>ReaderThermalPolicy.RequireScan(int.MinValue,0)),"Lost sensor stops RF");
            Check(ReaderThermalPolicy.SampleSeconds<ReaderThermalPolicy.MaximumSampleAgeSeconds,"Polling occurs before stale cutoff");
            Check(ReaderThermalPolicy.IdleMilliseconds(40)>=ReaderThermalPolicy.InventoryMilliseconds,"At most 50 percent scheduled RF duty below warm threshold");
            Check(ReaderThermalPolicy.IdleMilliseconds(55)>=3*ReaderThermalPolicy.InventoryMilliseconds,"Warm reader receives at least 75 percent idle time");
            Check(!Allowed(()=>ReaderThermalPolicy.IdleMilliseconds(int.MinValue)),"Invalid sensor cannot choose an RF cadence");
            Files.Save(output,new{Passed=true,Checks=checks,StopC=ReaderThermalPolicy.StopC,RestartC=ReaderThermalPolicy.RestartC,
                Scope="Software boundary and sensor-failure tests. No reader was deliberately heated; this is additional software protection, not a hardware safety certification."});
        }
    }
}
