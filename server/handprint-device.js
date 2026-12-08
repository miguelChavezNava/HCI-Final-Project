import crypto from "node:crypto";
import {createAutoConnector} from "./handprint-auto-connect.js";

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const states = (count) => Array.from({ length: 7 }, (_, i) => i >= 7 - count ? "covered" : "open");

export function mapDeviceFrame(frame, { streamId, sequence, transportAgeMs = 0 }) {
  const m = frame?.measurement || {};
  const estimate = m.status === "estimate";
  const result = {
    schema: "handprint-reading-v1", unit: "mm", mode: estimate || frame?.estimateProfile?.enabled ? "prototype-estimate" : "live",
    streamId, sequence, readerSessionId: frame?.sessionId || "not-connected", layoutId: frame?.layoutId || "current-acrylic-board",
    calibrationId: frame?.model?.id || "not-calibrated", method: estimate ? m.measurementSource || "operator_taught_position" : "station_bracket",
    frameSequence: Number.isSafeInteger(frame?.frameSequence) ? frame.frameSequence : 0,
    sampleAgeMs: finite(frame?.feedAgeMs) ? Math.max(0, frame.feedAgeMs + transportAgeMs) : 1500,
    status: "disconnected", estimatedLengthMm: null, intervalMm: null, approximateBandMm: null, extrapolated: false, coveredCount: null,
    tagStates: Array(7).fill("uncertain"), detail: frame?.readerMessage || "Reader service unavailable.",
  };
  if (!frame?.streaming) return result;
  result.status = "uncertain";
  result.detail = m.reason || frame?.decision?.reason || "Waiting for stable reader data.";
  if (!Number.isSafeInteger(frame.frameSequence) || result.sampleAgeMs >= 1500 || !frame.decision?.valid ||
      !["ready", "estimate"].includes(m.status) || !finite(m.estimateMm)) return result;
  const count = frame.decision.count;
  if (!Number.isInteger(count) || count < 1 || count > 6) return result;
  result.status = "tracking"; result.estimatedLengthMm = m.estimateMm; result.coveredCount = count; result.tagStates = states(count);
  if (estimate) {
    result.validationStatus = "not_validated"; result.estimateProfileId = m.estimateProfileId;
    if (m.measurementSource === "linear_tag_scale") {
      result.approximateBandMm = m.approximateBandMm; result.extrapolated = m.extrapolated === true;
      result.detail = "Approximate slider scale from saved ruler anchors; uniform tag steps assumed. Accuracy unvalidated.";
    } else result.detail = "Prototype estimate from a ruler-taught slider state; accuracy unvalidated.";
  } else { result.intervalMm = [m.lowMm, m.highMm]; }
  return result;
}

export function createHandprintDevice({ sourceUrl, onReading, onFrame, fetcher = fetch, clock = Date.now, intervalMs = 200, autoConnect=false, autoStateFile, usbProbe } = {}) {
  let timer, stopped = false, sequence = 0, last = null, lastReceived = 0, message = "Reader service is not configured.", pending = null;
  const streamId = crypto.randomUUID();
  const auto=createAutoConnector({enabled:autoConnect,clock,stateFile:autoStateFile,probe:usbProbe,command:value=>command(value,true)});
  let base = null;
  if (sourceUrl) {
    base = new URL(sourceUrl);
    if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) {
      throw Error("HANDPRINT_DEVICE_URL must be a loopback reader-service address.");
    }
  }
  async function poll() {
    if (stopped || !base) return;
    const started = clock();
    try {
      const response = await fetcher(new URL("/api/frame", base), { signal: AbortSignal.timeout(900), redirect: "error" });
      if (!response.ok) throw Error("Reader service did not return a fresh frame.");
      const frame = await response.json();
      if (stopped) return;
      const mapped = mapDeviceFrame(frame, { streamId, sequence: ++sequence, transportAgeMs: Math.max(0, clock() - started) });
      onReading(mapped); last = frame; lastReceived = clock();
      onFrame?.(frame,Math.max(0,clock()-started));
      void auto.tick(frame).catch(()=>{});
      message = frame.command?.Accepted === false ? frame.command.Message : frame.readerMessage || mapped.detail;
    } catch (error) {
      if (stopped) return;
      message = error.message; last = null;
      try { onReading(mapDeviceFrame(null, { streamId, sequence: ++sequence })); } catch { /* Another live sender remains authoritative. */ }
    } finally { if (!stopped) { timer = setTimeout(poll, intervalMs); timer.unref?.(); } }
  }
  function snapshot() {
    const connected = !!last && clock() - lastReceived < 1500;
    return { integrationVersion: "samehand-handprint-v5", deviceId: "handprint-main", name: "HandPrint · M6e", configured: !!base, connected,...auto.snapshot(),
      rfActive: connected && !!last.thermal?.rfActive, streaming: connected && !!last.streaming,
      temperatureC: connected ? last.thermal?.temperatureC ?? null : null, temperatureAgeMs: connected ? last.thermal?.ageMs ?? null : null,
      sampleAgeMs: connected && finite(last.feedAgeMs) ? last.feedAgeMs + clock() - lastReceived : null,
      message, commandPending: pending, modelReady: connected && !!last.model?.ready,
      prototype: connected && !!last.estimateProfile?.enabled, taughtPositions: connected ? last.estimateProfile?.points || [] : [],
      scaleBands: connected ? last.estimateScale?.bands || [] : [],
      tagReports: connected ? (last.tags || []).map(t => ({ number: t.number, visible: t.visible, reports: t.reports, batches: t.batches })) : [],
      measurement: connected && last.streaming ? last.measurement : null };
  }
  async function command(command,automatic=false) {
    if (!base) throw Object.assign(Error("Start the SameHand launcher to connect the reader service."), { status: 503 });
    if (!["connect", "pause"].includes(command)) throw Object.assign(Error("Choose Connect or Pause."), { status: 400 });
    if (pending) throw Object.assign(Error("Wait for the previous device request."), { status: 409 });
    if(!automatic)auto.manual(command);
    pending = command;
    try {
      const response = await fetcher(new URL("/api/reader", base), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command }), signal: AbortSignal.timeout(1500), redirect: "error" });
      const data = await response.json();
      if (!response.ok) throw Object.assign(Error(data.error || "Reader command failed."), { status: 502 });
      return { queued: true, command, requestId: data.requestId };
    } finally { pending = null; }
  }
  if (base) { timer = setTimeout(poll, 0); timer.unref?.(); }
  return { snapshot, command, close() { stopped = true; clearTimeout(timer); } };
}
