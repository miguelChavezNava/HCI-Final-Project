# HandPrint slider-scale controller

Source for the local companion to SameHand. It consumes the existing M6e reader's actual inventory batches and applies a coarse slider scale derived from the two saved operator anchors. The Windows reader is the sole USB owner. The prepared presentation kit supplies its local SDK, setup and state; they are excluded from Git.

The enabled scale uses L(mm) = 35 + 25 * covered-count, for stable contiguous patterns with 1 through 6 covered tags. Counts 4 and 5 preserve the 135/160 mm anchors; the remaining counts are unvalidated extrapolations under an approximately uniform-step assumption. All-open and all-quiet states do not provide a bounded length. The displayed model band is not an accuracy or confidence interval. One unchanged tag pattern cannot resolve finer hand-size differences.

Source/core.cjs contains the calculator and classifier. Source/server.cjs tails fresh reader batches and retains the temperature/data-age gates. The schema, fixture/calibration binding, strict geometry mode and original lookup mode are retained. The additional scale is an explicit profile mode, not a change to old calibration data.

Run the software tests from the repository root with npm test. Live hardware and ruler accuracy have not been validated for the extrapolated bands.
