import { useEffect, useState } from "react";
import { armHandprint, latestHandprint, type HandprintReading } from "./handprint";

const messages: Record<HandprintReading["status"], string> = {
  idle: "Waiting to start", captured: "Measurement captured", disconnected: "Connect the HandPrint reader",
  stale: "Reader data expired", uncertain: "Check the slider and reception", adjusting: "Hold the slider still",
  ready: "Ready to capture",
};

export default function HandprintLive({ onReading }: { onReading: (value: HandprintReading | null) => void }) {
  const [reading, setReading] = useState<HandprintReading | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false;
    let poll: ReturnType<typeof setTimeout>;
    let expiry: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;
    let session: string | null = null;
    const clear = () => { setReading(null); onReading(null); };
    const refresh = async () => {
      if (stopped) return;
      if (document.visibilityState === "hidden") { clear(); poll = setTimeout(refresh, 250); return; }
      controller = new AbortController();
      const started = performance.now();
      const timeout = setTimeout(() => controller?.abort(), 1000);
      try {
        const value = await latestHandprint(controller.signal);
        if (stopped) return;
        clearTimeout(expiry);
        if (value.measurementSessionId !== session) throw new Error("Another check-in started. Close and reopen this screen.");
        // Subtract the full request time, conservatively accounting for a slow reply.
        const remaining = value.validForMs - (performance.now() - started);
        if (value.status === "ready" && remaining <= 0) { clear(); return; }
        setError(""); setReading(value); onReading(value.status === "ready" ? value : null);
        if (value.status === "ready") expiry = setTimeout(clear, remaining);
      } catch (problem) {
        if (!stopped) { clear(); setError(problem instanceof Error && problem.name !== "AbortError" ? problem.message : "Waiting for the measurement server."); }
      } finally {
        clearTimeout(timeout);
        if (!stopped) poll = setTimeout(refresh, 250);
      }
    };
    const visibility = () => { if (document.visibilityState === "hidden") { clearTimeout(expiry); clear(); controller?.abort(); } };
    document.addEventListener("visibilitychange", visibility);
    armHandprint().then((value) => { if (!stopped) { session = value.measurementSessionId; void refresh(); } })
      .catch((problem) => { if (!stopped) setError(problem instanceof Error ? problem.message : "Cannot start the reader."); });
    return () => { stopped = true; controller?.abort(); clearTimeout(poll); clearTimeout(expiry); document.removeEventListener("visibilitychange", visibility); onReading(null); };
  }, [onReading]);

  return (
    <section className="handprint-live" aria-label="Live hand measurement">
      <p className="field-label">HandPrint · hand-size estimate</p>
      <p className="handprint-value" role="status" aria-live="polite" aria-atomic="true">
        {reading?.status === "ready" ? `Approx. ${(reading.estimatedLengthMm! / 25.4).toFixed(1)} in` : "— in"}
      </p>
      <p className="qr-help">{error || (reading ? messages[reading.status] : "Starting the measurement…")}</p>
      {reading?.status === "ready" && reading.intervalMm && <p className="qr-help">{reading.estimatedLengthMm} mm · Tag interval: {(reading.intervalMm[0] / 25.4).toFixed(2)}–{(reading.intervalMm[1] / 25.4).toFixed(2)} in</p>}
      {reading?.status === "ready" && reading.approximateBandMm && <p className="qr-help">Approx. {reading.estimatedLengthMm} mm · Tag range {reading.approximateBandMm[0]}–{reading.approximateBandMm[1]} mm. {reading.simulatedWithinBand ? "One whole-mm value is randomly assigned inside this range and held for this check-in. Position within the range is not measured." : "This model band is not a verified accuracy interval."}</p>}
      {reading?.status === "ready" && !reading.intervalMm && !reading.approximateBandMm && <p className="qr-help">{reading.estimatedLengthMm} mm · ruler-taught slider position</p>}
      {reading?.mode === "prototype-estimate" && <strong className="handprint-prototype">{reading.simulatedWithinBand ? "Simulated within-range estimate · accuracy unvalidated" : "Prototype estimate · accuracy unvalidated"}</strong>}
      {reading?.mode === "integration-test" && <strong>Test data · not a participant measurement</strong>}
      <div className="handprint-tags" aria-label="Tags 1 to 7, from fingertip end toward wrist">
        {Array.from({ length: 7 }, (_, i) => {
          const state = reading?.tagStates[i] || "uncertain";
          return <span className={`handprint-tag handprint-tag--${state}`} key={i}>T{i + 1}<small>{state === "open" ? "Open" : state === "covered" ? "Covered" : "?"}</small></span>;
        })}
      </div>
      <p className="qr-help">Wrist at zero. Move the stop to the middle fingertip and hold it still. Keep the top tag uncovered.</p>
    </section>
  );
}
