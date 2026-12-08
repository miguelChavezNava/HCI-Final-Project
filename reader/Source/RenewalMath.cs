using System;
namespace HandPrint.Fast { public static class RenewalMath {
        public static double GammaQ(double a, double x)
        {
            if (!(a > 0) || !(x >= 0))
                throw new ArgumentException("Invalid gamma arguments.");
            if (x == 0)
                return 1;
            double log = -x + a * Math.Log(x) - LogGamma(a);
            if (x < a + 1)
            {
                double term = 1 / a, sum = term, ap = a;
                for (int k = 1; k < 1000; k++)
                {
                    ap++;
                    term *= x / ap;
                    sum += term;
                    if (Math.Abs(term) < Math.Abs(sum) * 1e-14)
                        break;
                }

                return Math.Max(0, Math.Min(1, 1 - sum * Math.Exp(log)));
            }

            double b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
            for (int k = 1; k < 1000; k++)
            {
                double an = -k * (k - a);
                b += 2;
                d = an * d + b;
                if (Math.Abs(d) < 1e-300)
                    d = 1e-300;
                c = b + an / c;
                if (Math.Abs(c) < 1e-300)
                    c = 1e-300;
                d = 1 / d;
                double delta = d * c;
                h *= delta;
                if (Math.Abs(delta - 1) < 1e-14)
                    break;
            }

            return Math.Max(0, Math.Min(1, Math.Exp(log) * h));
        }

        static readonly double[] gammaCoefficients =
        {
            676.5203681218851,
            -1259.1392167224028,
            771.3234287776531,
            -176.6150291621406,
            12.507343278686905,
            -.13857109526572012,
            9.9843695780195716e-6,
            1.5056327351493116e-7
        };
        public static double LogGamma(double z)
        {
            var p = gammaCoefficients;
            if (z < .5)
                return Math.Log(Math.PI) - Math.Log(Math.Sin(Math.PI * z)) - LogGamma(1 - z);
            z--;
            double x = .99999999999980993;
            for (int i = 0; i < p.Length; i++)
                x += p[i] / (z + i + 1);
            double t = z + p.Length - .5;
            return .5 * Math.Log(2 * Math.PI) + (z + .5) * Math.Log(t) - t + Math.Log(x);
        }


} }
