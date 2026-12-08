using System;
using System.Globalization;
namespace HandPrint.Fast
{
    public static class HandLength
    {
        public static double? ApproximateMm(FastMethod method)
        {
            if(method==null||method.Count<1||method.Count>6||!method.LowMm.HasValue||!method.HighMm.HasValue)return null;
            double low=method.LowMm.Value,high=method.HighMm.Value;
            if(!RowSetup.Finite(low)||!RowSetup.Finite(high)||low<0||high<=low)return null;
            return Math.Round((low+high)/2,0,MidpointRounding.AwayFromZero);
        }
        public static string Display(FastMethod method)
        {
            double? mm=ApproximateMm(method);
            return mm.HasValue?string.Format(CultureInfo.InvariantCulture,"Approximate hand length: {0:0} mm",mm.Value):"No hand-length estimate — "+method.Status;
        }
        public static string Detail(FastMethod method)
        {
            return ApproximateMm(method).HasValue?string.Format(CultureInfo.InvariantCulture,
                "Tag interval: {0:0.00}–{1:0.00} mm  ·  Midpoint rounded to whole mm  ·  {2} wrist-side tags covered.",method.LowMm,method.HighMm,method.Count):
                "Align your wrist crease with the original wrist mark, then move the stop to touch your middle fingertip.";
        }
    }
}
