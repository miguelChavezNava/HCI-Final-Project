using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using PulleyController;

namespace HandPrint.Fast
{
    public sealed class FastProfile
    {
        public string Schema,SourceDataFolder,SourceSession,Scope;
        public RowSetup Setup;
        public RecordedWindow Open,Hidden;
        public long ClockFrequency;
        public Input[] OpenBatches,HiddenBatches;
        public string[] PatternCheckCaptureIds;
        public string[] SourceSessions;
        public TagFit[] Fits;
        public void Fit()
        {
            if(Schema!="handprint-fast-profile-v1"||Setup==null||!Setup.UseRowAnchor||Setup.Direction!="TowardWrist")
                throw new InvalidDataException("This preview requires the registered wrist-covering seven-tag fixture with Tag 1 as reception check.");
            Setup.Validate(true);Setup.ValidateLengthGeometry();
            RowInference.CheckCalibration(Setup,Open,Hidden);
            if(ClockFrequency<=0||OpenBatches==null||HiddenBatches==null||OpenBatches.Length<12||HiddenBatches.Length<12)
                throw new InvalidDataException("Actual calibration batches are missing.");
            if(Setup.Signature(Open.HardwareSignature)!=Open.Signature)throw new InvalidDataException("Profile does not match the saved fixture.");
            Fits=new TagFit[7];
            for(int i=0;i<7;i++)
            {
                if(Setup.IsFixedCovered(i)){Fits[i]=new TagFit{FixedCovered=true};continue;}
                string id=Setup.Epcs[i];
                var times=OpenBatches.Where(b=>(b.Batch??new BatchReport[0]).Any(r=>r.Epc==id)).Select(b=>(double)b.Arrival/ClockFrequency).OrderBy(t=>t).ToArray();
                var gaps=times.Skip(1).Zip(times,(a,b)=>a-b).Where(t=>t>0).ToArray();
                if(gaps.Length<8)throw new InvalidDataException("Not enough actual visible batch gaps for Tag "+(i+1));
                double mean=gaps.Average(),variance=gaps.Average(t=>(t-mean)*(t-mean));
                double open=(times.Length+.5)/(OpenBatches.Length+1.0);
                int hidden=HiddenBatches.Count(b=>(b.Batch??new BatchReport[0]).Any(r=>r.Epc==id));
                double covered=(hidden+.5)/(HiddenBatches.Length+1.0);
                Fits[i]=new TagFit {Mean=mean,Shape=Math.Max(1,Math.Min(10,mean*mean/Math.Max(variance,1e-10))),
                    Sd=Math.Max(.025,Math.Max(Math.Sqrt(variance),mean*.2)),OpenBatchProbability=open,
                    CoveredBatchProbability=covered,Leak=Math.Max(.0001,Math.Min(.2,covered/open)),CompletedGaps=gaps.Length};
            }
        }
    }
    public sealed class TagFit
    {
        public bool FixedCovered;
        public double Mean,Shape,Sd,OpenBatchProbability,CoveredBatchProbability,Leak;
        public int CompletedGaps;
    }
    public static class FastMath
    {
        public const double TailWeight=.02,TailScale=5;
        public static double Clamp(double x,double low=1e-9,double high=1-1e-9){return Math.Max(low,Math.Min(high,x));}
        public static double NormalUpper(double z)
        {
            if(z<0)return 1-NormalUpper(-z);
            double t=1/(1+.2316419*z);
            return Math.Exp(-z*z/2)/Math.Sqrt(2*Math.PI)*t*(.319381530+t*(-.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
        }
        public static double VisibleSurvival(TagFit f,double age,bool gaussian)
        {
            age=Math.Max(0,age);
            double core=gaussian?NormalUpper((age-f.Mean)/f.Sd)/NormalUpper(-f.Mean/f.Sd):RenewalMath.GammaQ(f.Shape,age/(f.Mean/f.Shape));
            return Clamp((1-TailWeight)*core+TailWeight*Math.Exp(-age/(f.Mean*TailScale)),1e-280,1);
        }
        public static double VisibleDensity(TagFit f,double age,bool gaussian)
        {
            age=Math.Max(1e-9,age);double scale=f.Mean/f.Shape;
            double core=gaussian?Math.Exp(-.5*Math.Pow((age-f.Mean)/f.Sd,2))/(f.Sd*Math.Sqrt(2*Math.PI)*NormalUpper(-f.Mean/f.Sd)):
                Math.Exp((f.Shape-1)*Math.Log(age)-age/scale-RenewalMath.LogGamma(f.Shape)-f.Shape*Math.Log(scale));
            return (1-TailWeight)*core+TailWeight*Math.Exp(-age/(f.Mean*TailScale))/(f.Mean*TailScale);
        }
        public static double CoveredSurvival(TagFit f,double age){return Math.Exp(-Math.Max(0,age)*f.Leak/f.Mean);}
        public static double CoveredDensity(TagFit f,double age){return f.Leak/f.Mean*CoveredSurvival(f,age);}
        public static double Predict(double visible,double elapsed){return .5+Math.Pow(.5,Math.Max(0,elapsed))*(visible-.5);}
        public static double Bayes(double prior,double visibleLikelihood,double coveredLikelihood)
        {
            double a=prior*visibleLikelihood,b=(1-prior)*coveredLikelihood;
            return a+b>1e-280?Clamp(a/(a+b)):.5;
        }
    }
    public sealed class FastMethod
    {
        public string Name,Status;
        public double[] Covered,CountBelief;
        public double ValidMass,Confidence;
        public int Count=-1;
        public double? LowMm,HighMm,MidpointMm;
    }
    public sealed class FastFrame
    {
        public long At,FirstAt;
        public int BatchNumber,ReadMask;
        public double BatchDurationMs,ProcessingMs;
        public double?[] Rssi;
        public double[] ReadAgeMs;
        public string Quality;
        public FastMethod[] Methods;
    }
    public sealed class FastEngine
    {
        readonly FastProfile profile;
        readonly long frequency;
        readonly int expectedAntenna;
        readonly long[] lastRead=new long[7];
        readonly bool[] seen=new bool[7];
        readonly double[] batchCovered=Enumerable.Repeat(.5,7).ToArray(),gaussianVisible=Enumerable.Repeat(.5,7).ToArray(),gammaVisible=Enumerable.Repeat(.5,7).ToArray();
        readonly Queue<Input> recent=new Queue<Input>();
        readonly Queue<double> anchorRssi=new Queue<double>();
        long firstAt,lastAt;int batches;
        public FastFrame Latest {get;private set;}
        public FastProfile Profile {get{return profile;}}
        public FastEngine(FastProfile p,long clockFrequency)
        {
            p.Fit();profile=p;frequency=clockFrequency;expectedAntenna=BoardProfileExport.Antenna(p);
            if(frequency<=0)throw new ArgumentException("A host clock frequency is required.");
        }
        public FastFrame Accept(Input input,string hardware)
        {
            if(input.Kind!="batch"||input.Arrival<=lastAt)return Latest;
            if(hardware!=profile.Open.HardwareSignature)throw new InvalidDataException("Reader identity/settings differ from the recorded calibration.");
            long work=Stopwatch.GetTimestamp(),at=input.Arrival;
            double dt=lastAt==0?profile.Fits.Where(f=>!f.FixedCovered).Average(f=>f.Mean):(double)(at-lastAt)/frequency;
            double duration=(double)(at-input.BatchStart)/frequency;
            if(firstAt==0)firstAt=at;
            var rssi=new double?[7];int mask=0;
            foreach(var report in input.Batch??new BatchReport[0])
            {
                int i=Array.IndexOf(profile.Setup.Epcs,report.Epc);if(i<0)continue;
                object antenna;
                if(report.Metadata!=null&&Signals.HasFlag(report.Metadata,"ANTENNAID",4)&&report.Metadata.TryGetValue("antenna_raw",out antenna)&&Convert.ToInt32(antenna)!=expectedAntenna)
                    throw new InvalidDataException("A report came from the wrong RF port.");
                mask|=1<<i;rssi[i]=Signals.ValidRssi(report.Metadata);
            }
            bool interruption=dt>1.5||duration>1.5||dt<=0||duration<0;
            if(interruption)
            {
                for(int i=0;i<7;i++){batchCovered[i]=.5;gaussianVisible[i]=gammaVisible[i]=.5;seen[i]=false;}
                recent.Clear();anchorRssi.Clear();firstAt=at;batches=0;
            }
            for(int i=0;i<7;i++)
            {
                var fit=profile.Fits[i];bool read=(mask&(1<<i))!=0;
                if(fit.FixedCovered){if(read){lastRead[i]=at;seen[i]=true;}continue;}
                double prior=.5+Math.Pow(.5,Math.Max(0,dt)/2)*(batchCovered[i]-.5);
                double c=read?fit.CoveredBatchProbability:1-fit.CoveredBatchProbability;
                double v=read?fit.OpenBatchProbability:1-fit.OpenBatchProbability;
                batchCovered[i]=FastMath.Bayes(prior,c,v);
                if(!read)continue;
                double gap=seen[i]?(double)(at-lastRead[i])/frequency:fit.Mean;
                gaussianVisible[i]=FastMath.Bayes(FastMath.Predict(gaussianVisible[i],gap),FastMath.VisibleDensity(fit,gap,true),FastMath.CoveredDensity(fit,gap));
                gammaVisible[i]=FastMath.Bayes(FastMath.Predict(gammaVisible[i],gap),FastMath.VisibleDensity(fit,gap,false),FastMath.CoveredDensity(fit,gap));
                lastRead[i]=at;seen[i]=true;
            }
            int anchor=profile.Setup.AnchorIndex();
            if(rssi[anchor].HasValue){anchorRssi.Enqueue(rssi[anchor].Value);while(anchorRssi.Count>4)anchorRssi.Dequeue();}
            recent.Enqueue(input);while(recent.Count>0&&recent.Peek().Arrival<at-6*frequency)recent.Dequeue();
            var g=new double[7];var gamma=new double[7];var age=new double[7];
            for(int i=0;i<7;i++)
            {
                double elapsed=(double)(at-(seen[i]?lastRead[i]:firstAt))/frequency;age[i]=elapsed*1000;
                var fit=profile.Fits[i];
                if(fit.FixedCovered){g[i]=gamma[i]=1;continue;}
                g[i]=1-FastMath.Bayes(FastMath.Predict(gaussianVisible[i],elapsed),FastMath.VisibleSurvival(fit,elapsed,true),FastMath.CoveredSurvival(fit,elapsed));
                gamma[i]=1-FastMath.Bayes(FastMath.Predict(gammaVisible[i],elapsed),FastMath.VisibleSurvival(fit,elapsed,false),FastMath.CoveredSurvival(fit,elapsed));
            }
            string quality=null;
            if(interruption)quality="Reader timing interrupted; waiting for fresh batches.";
            else if((mask&(1<<anchor))==0)quality="Keep Tag "+(anchor+1)+" uncovered. No reception-check report in the latest batch.";
            else if(batches<3)quality="Starting: collecting fresh reader batches.";
            for(int i=0;i<7;i++)if(profile.Setup.IsFixedOpen(i)&&(mask&(1<<i))==0)
                quality="Tag "+(i+1)+" must stay exposed within the configured travel. Its report is missing; no length reading.";
            for(int i=0;i<7;i++)if(profile.Setup.IsFixedCovered(i)&&(mask&(1<<i))!=0)
                quality="Tag "+(i+1)+" should remain under copper within this travel but reported; check the assembled range.";
            double? baseline=profile.Open.Window.Tag(profile.Setup.ReceptionEpc()).MedianRssi;
            double? covered=profile.Hidden.Window.Tag(profile.Setup.ReceptionEpc()).MedianRssi;
            if(baseline.HasValue&&covered.HasValue&&anchorRssi.Count>0&&Signals.Quantile(anchorRssi,.5)<Math.Min(baseline.Value,covered.Value)-6)
                quality="Reception-check strength is below the recorded range.";
            for(int i=0;i<7;i++)if(profile.Setup.IsFixedOpen(i))batchCovered[i]=g[i]=gamma[i]=0;
            for(int i=0;i<7;i++)if(profile.Setup.IsFixedCovered(i))batchCovered[i]=g[i]=gamma[i]=1;
            var methods=new[]{Describe("Codex / batch Bayes",batchCovered),Describe("RapID Gaussian (adapted)",g),Describe("Gamma renewal",gamma)};
            if(quality!=null)foreach(var method in methods){method.Status=quality;method.Count=-1;method.LowMm=method.HighMm=method.MidpointMm=null;}
            var slowBuilder=new WindowBuilder(at-5*frequency);
            foreach(var item in recent)if(item.Arrival<at)slowBuilder.Accept(item);
            var slow=RowInference.Analyze(profile.Setup,profile.Open,profile.Hidden,slowBuilder.Summarize(5));
            var slowMethod=new FastMethod{Name="Previous five-second view",Status=slow.Detail,Count=slow.Status=="Pattern matched"?slow.CoveredCount:-1,
                Covered=slow.Tags==null?Enumerable.Repeat(.5,7).ToArray():slow.Tags.Select(t=>t.State=="Covered-like"?1.0:t.State=="Open-like"?0:.5).ToArray(),
                LowMm=slow.LowMm,HighMm=slow.HighMm,MidpointMm=slow.MidpointMm};
            if(quality!=null){slowMethod.Status=quality;slowMethod.Count=-1;slowMethod.LowMm=slowMethod.HighMm=slowMethod.MidpointMm=null;}
            lastAt=at;batches++;
            Latest=new FastFrame{At=at,FirstAt=firstAt,BatchNumber=batches,ReadMask=mask,Rssi=rssi,ReadAgeMs=age,Quality=quality,
                BatchDurationMs=duration*1000,Methods=methods.Concat(new[]{slowMethod}).ToArray(),ProcessingMs=(double)(Stopwatch.GetTimestamp()-work)*1000/Stopwatch.Frequency};
            return Latest;
        }
        FastMethod Describe(string name,double[] covered)
        {
            int n=profile.Setup.RequiredPatternCount();var weights=new double[n];
            for(int count=0;count<n;count++)
            {
                bool[] mask=RowInference.Mask(profile.Setup.Direction,count+profile.Setup.MinimumCoverCount());double w=1;
                for(int i=0;i<7;i++)if(!profile.Setup.IsFixedOpen(i)&&!profile.Setup.IsFixedCovered(i))w*=FastMath.Clamp(mask[i]?covered[i]:1-covered[i]);
                weights[count]=w;
            }
            double total=weights.Sum();var probabilities=weights.Select(w=>total>0?w/total:1.0/n).ToArray();
            int best=Array.IndexOf(probabilities,probabilities.Max());
            var m=new FastMethod{Name=name,Covered=covered.ToArray(),ValidMass=total,CountBelief=probabilities,Confidence=probabilities[best],Status="Uncertain: boundary evidence is still changing."};
            if(total<.55||probabilities[best]<.85)return m;
            int chosen=best+profile.Setup.MinimumCoverCount();m.Count=chosen;m.Status=chosen+" covered; "+(7-chosen)+" open.";
            if(chosen==0){m.Status="All seven read open; boundary is outside the measured row.";return m;}
            int cut=profile.Setup.Direction=="TowardWrist"?7-chosen:chosen;
            m.LowMm=profile.Setup.PositionMm[cut]+profile.Setup.CopperEdgeOffsetMm;
            m.HighMm=profile.Setup.PositionMm[cut-1]+profile.Setup.CopperEdgeOffsetMm;m.MidpointMm=(m.LowMm+m.HighMm)/2;
            return m;
        }
    }
}
