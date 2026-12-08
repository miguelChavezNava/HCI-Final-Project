using System;
using System.IO;
using System.Linq;
using System.Text;
using PulleyController;

namespace HandPrint.Fast
{
    public static class BoardProfileTests
    {
        static void Check(bool ok,string text){if(!ok)throw new Exception(text);}
        public static void Run(string referencePath,string output)
        {
            var original=Json.Read<FastProfile>(File.ReadAllText(referencePath));original.Fit();
            string data=Path.Combine(Path.GetDirectoryName(Path.GetFullPath(output)),"export-test-"+Guid.NewGuid().ToString("N"));
            string session=Path.Combine(data,"sessions",original.SourceSession);Directory.CreateDirectory(session);
            Files.Save(Path.Combine(session,"reader.json"),new{Frequency=original.ClockFrequency});
            using(var log=new StreamWriter(Path.Combine(session,"raw.jsonl"),false,new UTF8Encoding(false)))
            {
                foreach(var record in new[]{original.Open,original.Hidden})
                {
                    var batches=record==original.Open?original.OpenBatches:original.HiddenBatches;
                    log.WriteLine(Json.Write(new{Kind="capture_requested",Start=batches.Min(b=>b.BatchStart),Ticket=new CaptureTicket{Id=record.Id}}));
                    foreach(var batch in batches)log.WriteLine(Json.Write(batch));
                }
            }
            var next=BoardProfileExport.Build(original.Setup,original.Open,original.Hidden,data,Enumerable.Range(0,7));
            Check(next.OpenBatches.Length==original.OpenBatches.Length,"Uncovered batches preserved");
            Check(next.HiddenBatches.Length==original.HiddenBatches.Length,"Covered batches preserved");
            Check(next.Setup.PositionMm.SequenceEqual(original.Setup.PositionMm),"No invented tag positions");
            bool rejected=false;try{BoardProfileExport.Build(original.Setup,original.Open,original.Hidden,data,new[]{0,1});}catch(InvalidDataException){rejected=true;}
            Check(rejected,"Incomplete physical pattern checks block export");
            string exported=Path.Combine(data,"fresh.json");Files.Save(exported,next);
            string active=BoardProfileExport.Activate(exported,data);
            Check(BoardProfileExport.Resolve(referencePath,data)==active,"Active calibration survives relaunch");
            Check(File.Exists(exported)&&File.Exists(referencePath),"Source calibrations retained");
            var selection=Json.Read<BoardProfileExport.Selection>(File.ReadAllText(Path.Combine(data,"active-profile.json")));
            Check(Path.GetFileName(selection.FileName)==selection.FileName,"Portable local profile selection");
            Check(BoardProfileExport.Antenna(next)==2,"Reader uses the port recorded by calibration");
            Files.Save(output,new{Passed=true,Checks=8,Scope="Software export/import using saved reader data and test capture markers; no new physical calibration performed."});
        }
    }
}
