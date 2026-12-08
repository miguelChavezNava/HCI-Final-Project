using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using PulleyController;

namespace HandPrint.Fast
{
    public static class LimitedTravelTests
    {
        static int checks;
        static void Check(bool ok,string message){checks++;if(!ok)throw new Exception(message);}
        public static void Run(string referencePath,string output)
        {
            checks=0;long frequency=Stopwatch.Frequency;
            var original=Json.Read<FastProfile>(File.ReadAllText(referencePath));original.Fit();
            var p=Json.Read<FastProfile>(Json.Write(original));
            p.Setup.LayoutId="synthetic-four-covered-travel";p.Setup.MaximumCoveredTags=4;
            string signature=p.Setup.Signature(p.Open.HardwareSignature);
            Func<string,int,long,int,RecordedWindow> capture=(kind,count,start,mask)=>{
                var builder=new WindowBuilder(start);
                var samples=Enumerable.Range(1,60).Select(n=>FastTests.Batch(p,start+n*frequency/4,mask)).ToArray();
                foreach(var sample in samples)builder.Accept(sample);
                if(kind=="open")p.OpenBatches=samples;else p.HiddenBatches=samples;
                return new RecordedWindow {Id=kind,SessionId="synthetic-limited-travel",Kind=kind,
                    KnownCoveredCount=count,Signature=signature,HardwareSignature=p.Open.HardwareSignature,
                    Setup=p.Setup.Copy(),Window=builder.Summarize(15)};
            };
            p.Open=capture("open",0,frequency*10,127);
            p.Hidden=capture("hidden",4,frequency*40,7);p.ClockFrequency=frequency;p.Fit();
            Check(p.Setup.RequiredPatternCount()==5,"Five supported patterns");
            Check(Enumerable.Range(0,3).All(i=>p.Setup.IsFixedOpen(i)),"Top three stay exposed");
            Check(Enumerable.Range(3,4).All(i=>!p.Setup.IsFixedOpen(i)),"Bottom four can be covered");
            for(int count=0;count<=4;count++)
            {
                var engine=new FastEngine(p,frequency);long tick=frequency*100;
                for(int n=0;n<24;n++){engine.Accept(FastTests.Batch(p,tick,127),p.Open.HardwareSignature);tick+=frequency/4;}
                for(int n=0;n<32;n++){engine.Accept(FastTests.Batch(p,tick,(1<<(7-count))-1),p.Open.HardwareSignature);tick+=frequency/4;}
                Check(engine.Latest.Methods.Take(3).All(m=>m.Count==count),"All three methods match covered count "+count);
                Check(engine.Latest.Methods.Take(3).All(m=>m.CountBelief.Length==5),"No unsupported states for "+count);
                if(count>0)Check(engine.Latest.Methods.Take(3).All(m=>m.LowMm==p.Setup.PositionMm[7-count]&&m.HighMm==p.Setup.PositionMm[6-count]),"Correct adjacent-centre bracket for "+count);
                else Check(engine.Latest.Methods.All(m=>!m.MidpointMm.HasValue),"All clear has no invented endpoint");
            }
            foreach(int badMask in new[]{0,1,3,5,125,119})
            {
                var engine=new FastEngine(p,frequency);long tick=frequency*200;
                for(int n=0;n<48;n++){engine.Accept(FastTests.Batch(p,tick,badMask),p.Open.HardwareSignature);tick+=frequency/4;}
                Check(engine.Latest.Methods.All(m=>!m.MidpointMm.HasValue),"Missing fixed-open tag or gapped pattern withholds length: "+badMask);
            }
            var invalid=p.Setup.Copy();invalid.MaximumCoveredTags=7;bool rejected=false;
            try{invalid.Validate(true);}catch(InvalidDataException){rejected=true;}
            Check(rejected,"Travel cannot cover the reception check");
            string data=Path.Combine(Path.GetDirectoryName(Path.GetFullPath(output)),"limited-export-test");
            string session=Path.Combine(data,"sessions",p.Open.SessionId);Directory.CreateDirectory(session);
            Files.Save(Path.Combine(session,"reader.json"),new{Frequency=frequency});
            using(var writer=new StreamWriter(Path.Combine(session,"raw.jsonl")))
            {
                foreach(var record in new[]{p.Open,p.Hidden})
                {
                    var samples=record==p.Open?p.OpenBatches:p.HiddenBatches;
                    writer.WriteLine(Json.Write(new{Kind="capture_requested",Start=samples[0].BatchStart,Ticket=new CaptureTicket{Id=record.Id}}));
                    foreach(var sample in samples)writer.WriteLine(Json.Write(sample));
                }
            }
            var exported=BoardProfileExport.Build(p.Setup,p.Open,p.Hidden,data,Enumerable.Range(0,5));
            Check(exported.Setup.MaximumCoverCount()==4,"Five checks export the limited-travel profile");
            rejected=false;try{BoardProfileExport.Build(p.Setup,p.Open,p.Hidden,data,Enumerable.Range(0,4));}catch(InvalidDataException){rejected=true;}
            Check(rejected,"Missing supported pattern blocks export");
            var partial=Json.Read<FastProfile>(Json.Write(p));partial.Setup.MinimumCoveredTags=2;
            partial.Open.SessionId="synthetic-minimum-after-reconnect";partial.Hidden.SessionId="synthetic-maximum-before-cooldown";
            partial.Open.KnownCoveredCount=2;partial.Open.Setup=partial.Setup.Copy();
            long minimumStart=frequency*300;var minimumWindow=new WindowBuilder(minimumStart);
            partial.OpenBatches=Enumerable.Range(1,60).Select(n=>FastTests.Batch(partial,minimumStart+n*frequency/4,31)).ToArray();
            foreach(var sample in partial.OpenBatches)minimumWindow.Accept(sample);
            partial.Open.Window=minimumWindow.Summarize(15);partial.Fit();
            Check(partial.Setup.RequiredPatternCount()==3,"Only assembled counts 2 through 4 are required");
            Check(partial.Fits[5].FixedCovered&&partial.Fits[6].FixedCovered,"Always-covered tags need no fabricated open-gap fit");
            for(int count=2;count<=4;count++)
            {
                var engine=new FastEngine(partial,frequency);long tick=frequency*400;
                for(int n=0;n<48;n++){engine.Accept(FastTests.Batch(partial,tick,(1<<(7-count))-1),partial.Open.HardwareSignature);tick+=frequency/4;}
                Check(engine.Latest.Methods.Take(3).All(m=>m.Count==count&&m.CountBelief.Length==3&&m.MidpointMm.HasValue),"Assembled endpoint count "+count+" produces the right bracket");
            }
            var onePosition=Json.Read<FastProfile>(Json.Write(partial));onePosition.Setup.MinimumCoveredTags=4;onePosition.Open.KnownCoveredCount=4;
            rejected=false;try{onePosition.Fit();}catch(InvalidDataException){rejected=true;}
            Check(rejected,"One fixed position cannot calibrate varying hand lengths");
            string resumedData=Path.Combine(data,"reconnected");
            foreach(var record in new[]{partial.Open,partial.Hidden})
            {
                string source=Path.Combine(resumedData,"sessions",record.SessionId);Directory.CreateDirectory(source);
                Files.Save(Path.Combine(source,"reader.json"),new{Frequency=frequency});
                var samples=record==partial.Open?partial.OpenBatches:partial.HiddenBatches;
                using(var writer=new StreamWriter(Path.Combine(source,"raw.jsonl")))
                {writer.WriteLine(Json.Write(new{Kind="capture_requested",Start=samples[0].BatchStart,Ticket=new CaptureTicket{Id=record.Id}}));foreach(var sample in samples)writer.WriteLine(Json.Write(sample));}
            }
            var resumed=BoardProfileExport.Build(partial.Setup,partial.Open,partial.Hidden,resumedData,Enumerable.Range(2,3));
            Check(resumed.SourceSessions.Length==2,"Matching endpoint recordings survive reconnect with both source sessions preserved");
            var differentHardware=Json.Read<FastProfile>(Json.Write(partial));differentHardware.Hidden.HardwareSignature="different reader settings";
            rejected=false;try{differentHardware.Fit();}catch(InvalidDataException){rejected=true;}
            Check(rejected,"Endpoint reuse refuses different reader settings");
            Files.Save(output,new{Passed=true,Checks=checks,MaximumCoveredTags=4,ExpectedExposedTags=new[]{1,2,3},Scope="Synthetic RF states and export tests; no new physical hand-length accuracy established."});
        }
    }
}
