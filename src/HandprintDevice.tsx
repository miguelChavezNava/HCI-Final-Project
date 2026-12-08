import { useEffect, useState } from "react";
import { AuthError } from "./api";
import { controlHandprint, handprintDevice, type HandprintDevice as Device } from "./handprint";

export default function HandprintDevice({ onCapture, onLocked }: { onCapture: () => void; onLocked: () => void }) {
  const [device, setDevice] = useState<Device | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | null = null;
    const refresh = async () => {
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 1000);
      try {
        const value = await handprintDevice(controller.signal);
        if (!stopped) { setDevice(value); setError(""); }
      } catch (problem) {
        if (!stopped) { setDevice(null); setError(problem instanceof Error && problem.name !== "AbortError" ? problem.message : "Waiting for the device service."); if (problem instanceof AuthError) onLocked(); }
      } finally { clearTimeout(timeout); if (!stopped) timer = setTimeout(refresh, 500); }
    };
    void refresh();
    return () => { stopped = true; controller?.abort(); clearTimeout(timer); };
  }, []);
  const command = async (value: "connect" | "pause") => {
    setBusy(true); setError(""); setNotice("");
    try { await controlHandprint(value); setNotice(value === "connect" ? "Connection requested. The reader checks its temperature before scanning." : "Pause requested. Check the RF status for confirmation."); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The device request failed."); }
    finally { setBusy(false); }
  };
  const status = !device?.configured ? "Not configured" : !device.connected ? "Service offline" : device.streaming ? "Scanning" : device.rfActive ? "Waiting for fresh data" : "RF paused";
  const current = device?.measurement;
  const hasValue = current && ["ready", "estimate"].includes(current.status) && current.estimateMm !== null;
  const message = device?.message === "Open the reader and click Reconnect" ? "Plug in the M6e, then choose Connect reader." : device?.message;
  return <section className="dev-card handprint-device" aria-labelledby="handprint-device-title">
    <div className="handprint-device-head"><div><p className="eyebrow">CONNECTED DEVICE</p><h2 className="dev-card-title" id="handprint-device-title">HandPrint · M6e</h2></div><span className={`dev-badge ${device?.streaming ? "dev-badge--done" : "dev-badge--wait"}`}>{status}</span></div>
    <p className="handprint-value" role="status" aria-live="polite">{hasValue ? device?.withinBandSampling && current.approximateBandMm ? `Tag range: ${current.approximateBandMm[0]}–${current.approximateBandMm[1]} mm` : `Approx. ${(current.estimateMm! / 25.4).toFixed(2)} in · ${current.estimateMm} mm` : "Waiting for a live tag range"}</p>
    <p className="dev-note">{error || message || "Start SameHand with its device launcher."}</p>
    {device?.withinBandSampling && device.prototype && <p className="dev-note">Open capture to assign one estimate inside the detected range for this person. The within-range value is random; differences within one tag range are simulated, including for grouping.</p>}
    {hasValue && current.approximateBandMm && <p className="dev-note">{current.extrapolated ? "Range extrapolated from saved anchors. " : ""}The model range is not a verified accuracy interval.</p>}
    {device?.prototype && <div className="handprint-prototype"><strong>{device.withinBandSampling ? "Within-range estimates · random choice, accuracy unvalidated" : "Approximate slider scale · accuracy unvalidated"}</strong><p>{device.scaleBands?.length ? device.scaleBands.map(p => device.withinBandSampling ? `${p.exposed} exposed → ${p.approximateBandMm[0]}–${p.approximateBandMm[1]} mm` : `${p.exposed} exposed → approx. ${p.estimateMm} mm`).join(" · ") : device.taughtPositions.map(p => `${7 - p.count} exposed → about ${p.lengthMm} mm`).join(" · ")}</p><p>{device.scaleBands?.length ? "Ranges use the saved 135/160 mm anchors and assume uniform tag steps. Additional bands are extrapolated. Gaps, missing top tag and uncertain readings stay blank." : "Other or uncertain positions stay blank."}</p></div>}
    <div className="handprint-tags" aria-label="Live responses from the seven stickers">{Array.from({ length: 7 }, (_, i) => {
      const tag = device?.tagReports.find(t => t.number === i + 1), visible = tag?.visible;
      return <span key={i} className={`handprint-tag ${visible === true ? "handprint-tag--open" : ""}`}>T{i + 1}<small>{visible === true ? "Reporting" : visible === false ? "Quiet" : "No data"}</small></span>;
    })}</div>
    <p className="dev-note">{device?.temperatureC == null ? "Temperature unavailable" : `${device.rfActive ? "Temperature" : "Last reported temperature"}: ${device.temperatureC}°C`}. RF stops at 70°C or if temperature data become stale. Reconnect requires 55°C or lower.</p>
    <div className="handprint-device-actions"><button type="button" className="dev-ghost-button" disabled={busy || !device?.configured} onClick={() => void command("connect")}>Connect reader</button><button type="button" className="dev-ghost-button" disabled={busy || !device?.configured} onClick={() => void command("pause")}>Pause RF</button><button type="button" className="action-button action-button--orange" onClick={onCapture}><span>Capture & create QR</span><span aria-hidden="true">↗</span></button></div>
    {notice && <p className="dev-note" role="status">{notice}</p>}
    <p className="dev-note">Align the wrist at zero, move the bar gently to the middle fingertip, then lift the hand without moving the slider. Capture the result in the QR screen. Anyone can join without a measurement.</p>
  </section>;
}
