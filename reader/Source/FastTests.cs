using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using PulleyController;
namespace HandPrint.Fast
{
    public static class FastTests
    {
        static int checks;
        static void Check(bool ok,string why){checks++;if(!ok)throw new Exception("Check failed: "+why);}
        public static Input Batch(FastProfile p,long at,int mask,int count=1,double rssi=-50)
        {
            return new Input{Kind="batch",At=at,Arrival=at,BatchStart=at-Stopwatch.Frequency/4,
                Batch=Enumerable.Range(0,7).Where(i=>(mask&(1<<i))!=0).Select(i=>new BatchReport{Epc=p.Setup.Epcs[i],ReadCount=count,
                    Metadata=new Dictionary<string,object>{{"sdk_metadata_flags","READCOUNT,RSSI,ANTENNAID"},{"rssi_raw",rssi},{"antenna_raw",2}}}).ToArray()};
        }
        public static void Run(string profilePath,string output)
        {
            checks=0;var p=Json.Read<FastProfile>(File.ReadAllText(profilePath));p.Fit();long freq=Stopwatch.Frequency;
            Check(p.OpenBatches.Length==56&&p.HiddenBatches.Length==57,"actual saved calibration batches");
            Check(p.Setup.PositionMm.Select(v=>v.Value).Zip(new[]{187.96,162.56,137.16,111.76,86.36,60.96,38.1},(a,b)=>Math.Abs(a-b)<1e-8).All(v=>v),"original wrist distances unchanged");
            Check(Math.Abs(RenewalMath.GammaQ(1,2)-Math.Exp(-2))<1e-8,"Gamma Q exponential identity");
            foreach(bool gaussian in new[]{true,false})foreach(var f in p.Fits)
            {
                double last=1.0001;
                for(int n=0;n<=50;n++){double s=FastMath.VisibleSurvival(f,n*.05,gaussian);Check(!double.IsNaN(s)&&s<=last&&s>0,"finite monotone survival");last=s;}
                Check(Math.Abs(FastMath.VisibleSurvival(f,0,gaussian)-1)<1e-5,"survival starts at one");
            }
            var delays=new List<object>();
            for(int target=1;target<=6;target++)
            {
                var engine=new FastEngine(p,freq);long at=freq*10;
                for(int n=0;n<24;n++){engine.Accept(Batch(p,at,127),p.Open.HardwareSignature);at+=freq/4;}
                Check(engine.Latest.Methods.Take(3).All(m=>m.Count==0),"all open stabilizes");
                var found=new double?[3];int mask=(1<<(7-target))-1;
                for(int n=0;n<32;n++)
                {
                    var frame=engine.Accept(Batch(p,at,mask),p.Open.HardwareSignature);at+=freq/4;
                    for(int k=0;k<3;k++)if(frame.Methods[k].Count==target&&!found[k].HasValue)found[k]=n*.25;
                }
                for(int k=0;k<3;k++)Check(found[k].HasValue&&found[k]<=1.5,"suffix "+target+" method "+k+" settles in <=1.5 synthetic seconds");
                Check(engine.Latest.Methods.Take(3).All(m=>m.LowMm.HasValue&&m.HighMm>m.LowMm),"adjacent centre bracket");
                double expected=new[]{50.0,74,99,124,150,175}[target-1];
                foreach(var m in engine.Latest.Methods.Take(3))
                {
                    Check(HandLength.ApproximateMm(m)==expected,"whole-mm hand length for covered count "+target);
                    Check(HandLength.Display(m).Contains(expected.ToString("0")+" mm"),"main display includes measurement in mm");
                }
                var recovered=new double?[3];
                for(int n=0;n<28;n++)
                {
                    var frame=engine.Accept(Batch(p,at,127),p.Open.HardwareSignature);at+=freq/4;
                    for(int k=0;k<3;k++)if(frame.Methods[k].Count==0&&!recovered[k].HasValue)recovered[k]=n*.25;
                }
                for(int k=0;k<3;k++)Check(recovered[k].HasValue&&recovered[k]<=1.5,"recovery "+target+" method "+k);
                delays.Add(new{CoveredCount=target,SyntheticSecondsFromFirstAffectedBatch=found,RecoverySecondsFromFirstOpenBatch=recovered});
            }
            var guard=new FastEngine(p,freq);long tick=freq*100;
            for(int n=0;n<12;n++){guard.Accept(Batch(p,tick,127),p.Open.HardwareSignature);tick+=freq/4;}
            var missing=guard.Accept(Batch(p,tick,0),p.Open.HardwareSignature);tick+=freq/4;
            Check(missing.Quality!=null&&missing.Methods.All(m=>m.Count<0&&!m.LowMm.HasValue),"all missing withholds output");
            Check(missing.Methods.All(m=>!HandLength.ApproximateMm(m).HasValue),"no mm estimate when reception is lost");
            missing=guard.Accept(Batch(p,tick,126),p.Open.HardwareSignature);tick+=freq/4;
            Check(missing.Quality!=null,"missing anchor with other reads withholds");
            for(int n=0;n<8;n++){missing=guard.Accept(Batch(p,tick,127,rssi:-80),p.Open.HardwareSignature);tick+=freq/4;}
            Check(missing.Quality!=null,"weak reception guard");
            bool rejected=false;try{guard.Accept(Batch(p,tick,127),"other reader");}catch(InvalidDataException){rejected=true;}
            Check(rejected,"hardware mismatch rejected");
            var irregular=new FastEngine(p,freq);tick=freq*200;
            for(int n=0;n<50;n++){irregular.Accept(Batch(p,tick,125),p.Open.HardwareSignature);tick+=freq/4;}
            Check(irregular.Latest.Methods.Take(3).All(m=>m.Count<0),"noncontiguous pattern rejected");
            Check(irregular.Latest.Methods.All(m=>!HandLength.ApproximateMm(m).HasValue),"no mm estimate from a noncontiguous pattern");
            Check(!HandLength.ApproximateMm(new FastMethod{Count=0,LowMm=0,HighMm=38.1}).HasValue,"all-open does not invent an endpoint estimate");
            Check(!HandLength.ApproximateMm(new FastMethod{Count=7,LowMm=187.96,HighMm=203.2}).HasValue,"all covered has no usable reception check");
            Check(!HandLength.ApproximateMm(new FastMethod{Count=3,LowMm=double.NaN,HighMm=100}).HasValue,"non-finite geometry rejected");
            var one=new FastEngine(p,freq);var many=new FastEngine(p,freq);tick=freq*300;
            for(int n=0;n<30;n++){int mask=n<15?127:15;one.Accept(Batch(p,tick,mask,1),p.Open.HardwareSignature);many.Accept(Batch(p,tick,mask,99),p.Open.HardwareSignature);tick+=freq/4;}
            for(int k=0;k<3;k++)Check(one.Latest.Methods[k].Covered.SequenceEqual(many.Latest.Methods[k].Covered),"aggregate counts do not create artificial events");
            int number=one.Latest.BatchNumber;one.Accept(Batch(p,tick-freq/4,127),p.Open.HardwareSignature);
            Check(one.Latest.BatchNumber==number,"duplicate batch not re-counted");
            var reset=one.Accept(Batch(p,tick+3*freq,127),p.Open.HardwareSignature);
            Check(reset.Quality!=null&&reset.Methods.All(m=>m.Count<0),"batch interruption resets beliefs");
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output)));
            File.WriteAllText(output,Json.Write(new{Passed=checks,Scope="Synthetic completed-batch timing tests; not physical latency, participant validation, or accuracy.",CalibrationOpenBatches=p.OpenBatches.Length,CalibrationHiddenBatches=p.HiddenBatches.Length,Delays=delays,Fits=p.Fits}));
        }
    }
}
