using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using PulleyController;
namespace HandPrint.Fast
{
    public sealed class ReplayCase
    {
        public string CaptureId;public int KnownCovered;public long Start,End;public Input[] Batches;
    }
    public static class Replay
    {
        public static void Run(string profilePath,string replayPath,string output)
        {
            var p=Json.Read<FastProfile>(File.ReadAllText(profilePath));
            if(p.ClockFrequency!=Stopwatch.Frequency)throw new InvalidDataException("Replay requires the recorded host clock frequency.");
            var cases=Json.Read<ReplayCase[]>(File.ReadAllText(replayPath));var results=new List<object>();
            foreach(var c in cases)
            {
                if(c.CaptureId==p.Open.Id||c.CaptureId==p.Hidden.Id)throw new InvalidDataException("Training capture is not held out.");
                var engine=new FastEngine(p,p.ClockFrequency);int[] matched=new int[4],withheld=new int[4],wrong=new int[4];int total=0;
                foreach(var b in c.Batches)
                {
                    var frame=engine.Accept(b,p.Open.HardwareSignature);
                    if(b.BatchStart<c.Start||b.Arrival>=c.End)continue;
                    total++;
                    for(int k=0;k<4;k++)
                    {
                        int n=frame.Methods[k].Count;if(n==c.KnownCovered)matched[k]++;else if(n<0)withheld[k]++;else wrong[k]++;
                    }
                }
                if(total==0)throw new InvalidDataException("No held-out batches.");
                results.Add(new{c.CaptureId,c.KnownCovered,ScoredBatches=total,Matched=matched,Withheld=withheld,Wrong=wrong});
            }
            File.WriteAllText(output,Json.Write(new{Scope="Two existing independently repositioned checks (counts 0 and 1), completed-batch replay only. Not all seven states or physical movement latency. No fitting to these checks.",MethodOrder=new[]{"Codex batch Bayes","RapID Gaussian adapted","Gamma renewal","Previous five-second view"},Cases=results}));
        }
    }
}
