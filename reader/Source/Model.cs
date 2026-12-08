using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace HandPrint
{
    public sealed class Sample
    {
        public double Seconds;
        public string Epc;
        public double? Rssi;
        public int? SdkReadCount;
    }
    public sealed class TagSignal
    {
        public int Records;
        public double Coverage;
        public double? MedianRssi;
        public double? SdkReadRate;
    }
    public sealed class SignalWindow
    {
        public double DurationSeconds, AcquisitionCoverage, MaximumBatchGapMs;
        public Dictionary<string, TagSignal> Tags = new Dictionary<string, TagSignal>();
        public string Failure;
        public TagSignal Tag(string epc)
        {
            TagSignal value;
            return epc != null && Tags.TryGetValue(epc, out value) ? value : new TagSignal();
        }
    }
    public static class Signals
    {
        public static double Quantile(IEnumerable<double> values, double fraction)
        {
            var sorted = values.OrderBy(x => x).ToArray();
            if (sorted.Length == 0) throw new InvalidDataException("No values.");
            double at = fraction * (sorted.Length - 1);
            int a = (int)Math.Floor(at), b = (int)Math.Ceiling(at);
            return sorted[a] + (sorted[b] - sorted[a]) * (at - a);
        }
        public static bool HasFlag(Dictionary<string, object> metadata, string name, int bit)
        {
            object mask;
            if (metadata == null || !metadata.TryGetValue("sdk_metadata_flags", out mask)) return false;
            string flags = Convert.ToString(mask, CultureInfo.InvariantCulture); int numeric;
            return int.TryParse(flags, out numeric) ? (numeric & bit) != 0 : flags.Split(',').Any(x => x.Trim() == name || x.Trim() == "ALL");
        }
        public static double? ValidRssi(Dictionary<string, object> metadata)
        {
            object raw;
            if (!HasFlag(metadata, "RSSI", 2) || !metadata.TryGetValue("rssi_raw", out raw)) return null;
            double n = Convert.ToDouble(raw, CultureInfo.InvariantCulture);
            return double.IsNaN(n) || double.IsInfinity(n) ? (double?)null : n;
        }
        public static bool AcquisitionGood(SignalWindow w)
        {
            return w != null && string.IsNullOrEmpty(w.Failure) && RowSetup.Finite(w.DurationSeconds) && w.DurationSeconds >= 4.99 && w.AcquisitionCoverage >= .99 && w.MaximumBatchGapMs < 1500
                && w.Tags != null && w.Tags.Values.All(t=>t!=null&&RowSetup.Finite(t.Coverage)&&t.Coverage>=0&&t.Coverage<=1&&t.Records>=0);
        }
    }
    public sealed class RowSetup
    {
        public string Schema = "handprint-seven-tag-v1";
        public string LayoutId = "seven-tag-row-20261120-01";
        public string Direction = "TowardWrist";
        public string[] Epcs = new string[7];
        public double?[] PositionMm = new double?[7];
        public string ReferenceEpc;
        public bool UseRowAnchor;
        public int? MaximumCoveredTags;
        public int? MinimumCoveredTags;
        public int AnchorIndex() { return Direction == "TowardWrist" ? 0 : 6; }
        public string ReceptionEpc() { return UseRowAnchor ? Epcs[AnchorIndex()] : ReferenceEpc; }
        public int MaximumCoverCount() { return MaximumCoveredTags ?? (UseRowAnchor ? 6 : 7); }
        public int MinimumCoverCount() { return MinimumCoveredTags ?? 0; }
        public bool IsFixedOpen(int index) { return !RowInference.Mask(Direction,MaximumCoverCount())[index]; }
        public bool IsFixedCovered(int index) { return RowInference.Mask(Direction,MinimumCoverCount())[index]; }
        public int RequiredPatternCount() { return MaximumCoverCount()-MinimumCoverCount()+1; }
        public bool PositionsMeasured;
        public double? CopperEdgeOffsetMm;
        public bool CopperOffsetConfirmed;
        public double PadLengthMm = 203.2;
        public double ReportedEdgeGapMm = 12.7;
        public string PositionSource = "Unmeasured: edge gap is not centre spacing.";
        public static string Epc(string text)
        {
            string id = Regex.Replace(text ?? "", @"\s+", "").ToUpperInvariant();
            if (id.Length == 0) return null;
            if (id.Length < 4 || id.Length % 2 != 0 || !Regex.IsMatch(id, "^[0-9A-F]+$")) throw new InvalidDataException("Use the complete hexadecimal EPC/tag ID from the reader.");
            return id;
        }
        public void Validate(bool requireReference)
        {
            if (Epcs == null || Epcs.Length != 7 || PositionMm == null || PositionMm.Length != 7) throw new InvalidDataException("This setup needs exactly seven ordered positions.");
            if (string.IsNullOrWhiteSpace(LayoutId)) throw new InvalidDataException("Enter a layout name.");
            if (Direction != "TowardWrist" && Direction != "TowardFingertips") throw new InvalidDataException("Choose the cover direction.");
            if (MaximumCoverCount()<1 || MaximumCoverCount()>(UseRowAnchor?6:7)) throw new InvalidDataException("Maximum covered tags must fit the actual travel and leave the reception check exposed.");
            if(MinimumCoverCount()<0||MinimumCoverCount()>MaximumCoverCount())throw new InvalidDataException("The least-covered count must be within the assembled slider travel.");
            var ids = Epcs.Select(Epc).ToArray();
            if (ids.Any(x => x == null)) throw new InvalidDataException("Register every position from 1 (top) to 7 (bottom).");
            if (ids.Distinct(StringComparer.Ordinal).Count() != 7) throw new InvalidDataException("A tag ID can appear at only one position.");
            Epcs = ids; ReferenceEpc = Epc(ReferenceEpc);
            if (ReferenceEpc != null && ids.Contains(ReferenceEpc)) throw new InvalidDataException("REF must be a separate tag outside the covered row.");
            if (UseRowAnchor && ReferenceEpc != null) throw new InvalidDataException("Choose either a separate REF or the row check, not both.");
            if (requireReference && ReferenceEpc == null && !UseRowAnchor) throw new InvalidDataException("Select a separate uncovered REF or explicitly enable the row check before calibration or measurement.");
            if (PositionMm.Any(x => x.HasValue && (!Finite(x.Value) || x <= 0 || x > 1000))) throw new InvalidDataException("Tag-centre distances must be positive millimetres.");
            if (PositionsMeasured) ValidatePositions();
        }
        public void ValidatePositions()
        {
            if (!PositionsMeasured || PositionMm.Any(x => !x.HasValue)) throw new InvalidDataException("Enter all seven ruler-measured tag-centre distances from the wrist reference and confirm them.");
            for (int i = 0; i < 7; i++)
                if (!Finite(PositionMm[i].Value) || PositionMm[i] <= 0 || PositionMm[i] > 1000 || (i > 0 && PositionMm[i - 1] <= PositionMm[i]))
                    throw new InvalidDataException("Distances must decrease from top tag 1 toward bottom tag 7. Measure centres from the same wrist reference.");
        }
        public static bool Finite(double x) { return !double.IsNaN(x) && !double.IsInfinity(x); }
        public void ValidateLengthGeometry()
        {
            ValidatePositions();
            if(!CopperOffsetConfirmed||!CopperEdgeOffsetMm.HasValue||!Finite(CopperEdgeOffsetMm.Value)||Math.Abs(CopperEdgeOffsetMm.Value)>100)
                throw new InvalidDataException("Confirm the fingertip-to-copper edge offset. Use 0 only when the copper edge aligns with the fingertip contact face.");
            if(PositionMm[6].Value+CopperEdgeOffsetMm.Value<=0)throw new InvalidDataException("The offset would produce a nonpositive hand length.");
        }
        public string Signature(string hardware)
        {
            // Ruler coordinates do not change the RF model. Actual layout changes
            // must receive a new LayoutId; complete coordinates are saved per result.
            string value = Json.Write(new { LayoutId, Direction, Epcs, ReferenceEpc, UseRowAnchor, Hardware = hardware });
            // Preserve the signature of original profiles, which have no travel limit field.
            if(MaximumCoveredTags.HasValue)value += "|MaximumCoveredTags="+MaximumCoveredTags.Value;
            using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "");
        }
        public RowSetup Copy() { return Json.Read<RowSetup>(Json.Write(this)); }
    }
    public sealed class RecordedWindow
    {
        public string Id, SessionId, Signature, Kind, HardwareSignature;
        public int KnownCoveredCount = -1, IdentifySlot = -1;
        public bool OperatorConfirmedReposition;
        public DateTime SavedUtc;
        public RowSetup Setup;
        public SignalWindow Window;
    }
    public sealed class TagDecision
    {
        public string Epc, State;
        public double? LogReadVsCoveredEvidence;
        public bool IsReceptionCheck;
        public int RecentRecords;
        public double ReadWindowsFraction;
    }
    public sealed class PatternResult
    {
        public string Status, Detail;
        public int CoveredCount = -1;
        public TagDecision[] Tags;
        public double? LowMm, HighMm, MidpointMm;
    }
    public sealed class Identification
    {
        public string Candidate, Detail;
        public double Score, Margin;
    }
    public static class RowInference
    {
        public const double MinimumLogEvidence = 2.995732273553991; // ln(20), pilot policy.
        public static bool[] Mask(string direction, int count)
        {
            if (count < 0 || count > 7) throw new ArgumentOutOfRangeException("count");
            if (direction != "TowardWrist" && direction != "TowardFingertips") throw new InvalidDataException("Cover direction is missing.");
            return Enumerable.Range(0, 7).Select(i => direction == "TowardWrist" ? i >= 7 - count : i < count).ToArray();
        }
        public static string Quality(RowSetup setup, SignalWindow w, SignalWindow open, SignalWindow covered = null)
        {
            if (!Signals.AcquisitionGood(w)) return "Uncertain: reader timing or acquisition is incomplete.";
            string receptionEpc = setup.ReceptionEpc();
            if (receptionEpc == null) return "Uncertain: select a separate REF or enable the row check.";
            TagSignal r = w.Tag(receptionEpc);
            if (r.Coverage < .8) return setup.UseRowAnchor ? "Uncertain: row check tag " + (setup.AnchorIndex()+1) + " is weak or lost. Keep it uncovered; no length reading." : "Uncertain: REF reception is weak or lost.";
            for(int i=0;i<7;i++)if(setup.IsFixedOpen(i)&&w.Tag(setup.Epcs[i]).Coverage<.8)
                return "Uncertain: Tag "+(i+1)+" must stay exposed within the configured slider travel, but its reception is weak or lost.";
            for(int i=0;i<7;i++)if(setup.IsFixedCovered(i)&&w.Tag(setup.Epcs[i]).Coverage>.3)
                return "Uncertain: Tag "+(i+1)+" should remain under copper throughout the configured travel but is reporting too often.";
            if (open != null)
            {
                double? baseline = open.Tag(receptionEpc).MedianRssi;
                if (setup.UseRowAnchor)
                {
                    // The row check sits beside the moving copper. Learn its
                    // lower signal level from both labelled calibration states;
                    // an independent external REF retains the open-only guard.
                    double? coveredBaseline = covered == null ? null : covered.Tag(receptionEpc).MedianRssi;
                    baseline = baseline.HasValue && coveredBaseline.HasValue ? (double?)Math.Min(baseline.Value, coveredBaseline.Value) : null;
                }
                if (baseline.HasValue && r.MedianRssi.HasValue && r.MedianRssi.Value < baseline.Value - 6)
                    return "Uncertain: reception-check signal is below its calibrated range. Check the physical setup.";
            }
            return null;
        }
        public static void CheckCalibration(RowSetup setup, RecordedWindow open, RecordedWindow hidden)
        {
            setup.Validate(true);
            if (open == null || hidden == null) throw new InvalidDataException("Capture the all-uncovered and all-covered recordings first.");
            if(open.Signature != hidden.Signature) throw new InvalidDataException("Calibration recordings must share the same physical setup.");
            if(setup.MinimumCoverCount()>=setup.MaximumCoverCount())throw new InvalidDataException("One fixed slider position cannot distinguish lengths. At least two reachable endpoint positions are needed.");
            if(open.KnownCoveredCount!=setup.MinimumCoverCount()||hidden.KnownCoveredCount!=setup.MaximumCoverCount())throw new InvalidDataException("Record the least-covered and most-covered assembled endpoints.");
            if(open.HardwareSignature!=hidden.HardwareSignature || open.Signature!=setup.Signature(open.HardwareSignature))
                throw new InvalidDataException("The saved RF calibration does not match this ordered setup and hardware.");
            string q = Quality(setup, open.Window, null) ?? Quality(setup, hidden.Window, open.Window, hidden.Window);
            if (q != null) throw new InvalidDataException(q);
            foreach (string id in setup.Epcs)
            {
                double visible = open.Window.Tag(id).Coverage, covered = hidden.Window.Tag(id).Coverage;
                if(setup.IsFixedCovered(Array.IndexOf(setup.Epcs,id)))continue;
                if (visible < .9) throw new InvalidDataException("Reception at the least-covered endpoint is weak for ID ending " + End(id) + ". Fix reception before learning coverage.");
                if (setup.IsFixedOpen(Array.IndexOf(setup.Epcs,id))) continue;
                if (covered > .3 || visible - covered < .6)
                    throw new InvalidDataException("The actual cover does not reliably suppress ID ending " + End(id) + ". Adjust the cover/reception; a missing read cannot be assumed.");
            }
        }
        static double Probability(TagSignal t, SignalWindow w)
        {
            int n = (int)Math.Ceiling(w.DurationSeconds);
            return (Math.Round(t.Coverage * n) + 1) / (n + 2.0);
        }
        public static PatternResult Analyze(RowSetup setup, RecordedWindow open, RecordedWindow hidden, SignalWindow current)
        {
            var result = new PatternResult { Status = "Uncertain" };
            try { CheckCalibration(setup, open, hidden); }
            catch (InvalidDataException error) { result.Detail = error.Message; return result; }
            string quality = Quality(setup, current, open.Window, hidden.Window);
            if (quality != null) { result.Detail = quality; return result; }
            int n = (int)Math.Ceiling(current.DurationSeconds);
            result.Tags = setup.Epcs.Select(id =>
            {
                TagSignal now = current.Tag(id);
                if (setup.IsFixedOpen(Array.IndexOf(setup.Epcs,id)))
                    return new TagDecision { Epc=id,RecentRecords=now.Records,ReadWindowsFraction=now.Coverage,State="Open-like",IsReceptionCheck=id==setup.ReceptionEpc() };
                if(setup.IsFixedCovered(Array.IndexOf(setup.Epcs,id)))return new TagDecision{Epc=id,RecentRecords=now.Records,ReadWindowsFraction=now.Coverage,State="Covered-like"};
                double v = Probability(open.Window.Tag(id), open.Window), h = Probability(hidden.Window.Tag(id), hidden.Window);
                int reads = (int)Math.Round(now.Coverage * n);
                double evidence = reads * Math.Log(v / h) + (n - reads) * Math.Log((1 - v) / (1 - h));
                return new TagDecision { Epc = id, RecentRecords = now.Records, ReadWindowsFraction = now.Coverage,
                    LogReadVsCoveredEvidence = evidence,
                    State = evidence >= MinimumLogEvidence ? "Open-like" : evidence <= -MinimumLogEvidence ? "Covered-like" : "Uncertain" };
            }).ToArray();
            if (result.Tags.Any(t => t.State == "Uncertain")) { result.Detail = "At least one tag response is ambiguous. Hold the cover still or check reception."; return result; }
            bool[] actual = result.Tags.Select(t => t.State == "Covered-like").ToArray();
            int count = actual.Count(x => x); bool[] expected = Mask(setup.Direction, count);
            if (!actual.SequenceEqual(expected)) { result.Detail = "The pattern has a gap inside the row. It is not a single cover boundary."; return result; }
            result.Status = "Pattern matched"; result.CoveredCount = count;
            result.Detail = count + " covered-like; " + (7 - count) + " open-like.";
            if (setup.UseRowAnchor) result.Detail += " Tag " + (setup.AnchorIndex()+1) + " stays uncovered as the reception check.";
            if (!setup.PositionsMeasured || setup.PositionMm.Any(x => !x.HasValue)) return result;
            try { setup.ValidateLengthGeometry(); } catch (InvalidDataException error) { result.Detail += " " + error.Message; return result; }
            if (count == 0 || count == 7) { result.Detail += " Boundary is outside the seven measured centres; no bounded length estimate."; return result; }
            int cut = setup.Direction == "TowardWrist" ? 7 - count : count;
            result.LowMm = setup.PositionMm[cut]+setup.CopperEdgeOffsetMm; result.HighMm = setup.PositionMm[cut - 1]+setup.CopperEdgeOffsetMm;
            result.MidpointMm = (result.LowMm.Value + result.HighMm.Value) / 2;
            return result;
        }
        public static Identification Identify(SignalWindow before, SignalWindow touch, SignalWindow release, IEnumerable<string> excluded)
        {
            if (!Signals.AcquisitionGood(before) || !Signals.AcquisitionGood(touch) || !Signals.AcquisitionGood(release)) return new Identification { Detail = "Identification recording interrupted; repeat it." };
            var skip = new HashSet<string>(excluded.Where(x => x != null));
            var scores = new List<Identification>();
            foreach (string id in before.Tags.Keys.Union(release.Tags.Keys))
            {
                var a = before.Tag(id); var b = touch.Tag(id); var c = release.Tag(id);
                if (a.Coverage < .8 || c.Coverage < .8) continue;
                double drop = a.Coverage - b.Coverage;
                double signal = a.MedianRssi.HasValue && b.MedianRssi.HasValue ? a.MedianRssi.Value - b.MedianRssi.Value : 0;
                bool recovered = !a.MedianRssi.HasValue || !c.MedianRssi.HasValue || Math.Abs(a.MedianRssi.Value - c.MedianRssi.Value) <= 6;
                if (!recovered) continue;
                scores.Add(new Identification { Candidate = id, Score = Math.Max(drop, signal / 15.0) });
            }
            var sorted = scores.OrderByDescending(x => x.Score).ToArray();
            if (sorted.Length == 0) return new Identification { Detail = "No tag had a clear, recovered response. No ID was assigned." };
            var top = sorted[0]; top.Margin = top.Score - (sorted.Length > 1 ? sorted[1].Score : 0);
            if (skip.Contains(top.Candidate) || top.Score < .6 || top.Margin < .35)
                return new Identification { Detail = "Touch did not isolate a unique unused tag. No ID was assigned." };
            top.Detail = "Candidate ending " + End(top.Candidate) + ". Confirm only if this was the sticker you touched.";
            return top;
        }
        public static string End(string id) { return id == null ? "" : id.Substring(Math.Max(0, id.Length - 6)); }
    }
    public static class Distances
    {
        public static double? Parse(string input)
        {
            string text=(input??"").Trim().ToLowerInvariant();if(text.Length==0)return null;
            Match m=Regex.Match(text,@"^([0-9]+(?:\.[0-9]+)?)\s*(mm|cm|in|inch|inches)?$");
            if(!m.Success)throw new InvalidDataException("Enter a distance such as 190.5mm, 19.05cm or 7.5in. Bare numbers mean millimetres.");
            double number=double.Parse(m.Groups[1].Value,CultureInfo.InvariantCulture);string unit=m.Groups[2].Value;
            if(unit=="cm")number*=10;else if(unit.StartsWith("in"))number*=25.4;
            if(!RowSetup.Finite(number)||number<=0||number>1000)throw new InvalidDataException("Distance must be positive and at most 1000 mm.");
            return number;
        }
    }
    public static class Files
    {
        public static void Save(string path, object value)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path)));
            string temp = path + ".tmp";
            File.WriteAllText(temp, Json.Write(value), new UTF8Encoding(false));
            if (File.Exists(path)) File.Replace(temp, path, null); else File.Move(temp, path);
        }
    }
}
