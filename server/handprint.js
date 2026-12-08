// Ephemeral live reader feed. A reading becomes a person record only on explicit capture.
import { randomInt as secureRandomInt } from "node:crypto";
const MAX_AGE_MS = 1500;
const SETTLE_MS = 750;
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = (v) => typeof v === "string" && v.length > 0 && v.length <= 160;

export function createHandprintFeed({ clock = Date.now, uuid, allowTest = false, allowEstimates = false, sampleWithinBand = false, randomInteger = secureRandomInt } = {}) {
  let active = null;
  let latest = null;
  let stream = null;
  let sequence = -1;
  let stable = null;
  const retired = new Set();

  function receive(body) {
    if (!body || body.schema !== "handprint-reading-v1" || body.unit !== "mm") {
      throw fail(400, "HandPrint readings must use schema handprint-reading-v1 and unit mm.");
    }
    if (body.mode !== "live" && !(allowTest && body.mode === "integration-test") && !(allowEstimates && body.mode === "prototype-estimate")) {
      throw fail(400, "Only live reader data is accepted.");
    }
    if (![body.streamId, body.readerSessionId, body.layoutId, body.calibrationId, body.method].every(text) ||
        !Number.isSafeInteger(body.sequence) || body.sequence < 0 ||
        !Number.isSafeInteger(body.frameSequence) || body.frameSequence < 0 ||
        !finite(body.sampleAgeMs) || body.sampleAgeMs < 0 ||
        !["tracking", "uncertain", "disconnected"].includes(body.status)) {
      throw fail(400, "Invalid HandPrint reader metadata.");
    }
    const tracking = body.status === "tracking";
    const prototype = body.mode === "prototype-estimate";
    if (tracking) {
      const interval = body.intervalMm;
      const count = body.coveredCount;
      const validLength = finite(body.estimatedLengthMm) && body.estimatedLengthMm > 0 && body.estimatedLengthMm <= 1000;
      const band = body.approximateBandMm;
      const scale = body.method === "linear_tag_scale";
      const validBand = scale && Array.isArray(band) && band.length === 2 && band.every(finite) && band[0] > 0 && band[0] < band[1] && band[1] <= 1000 &&
        Math.abs(body.estimatedLengthMm - (band[0] + band[1]) / 2) <= 0.51 && typeof body.extrapolated === "boolean" &&
        (!sampleWithinBand || Math.ceil(band[0]) <= Math.floor(band[1]));
      const validInterval = prototype ? interval == null && body.validationStatus === "not_validated" && text(body.estimateProfileId) &&
          (scale ? validBand : body.method === "operator_taught_position" && band == null) :
          Array.isArray(interval) && interval.length === 2 && interval.every(finite) && interval[0] > 0 && interval[1] <= 1000 && interval[0] < interval[1] &&
          Math.abs(body.estimatedLengthMm - (interval[0] + interval[1]) / 2) <= 0.51;
      if (!validLength || !validInterval ||
          !Number.isInteger(count) || count < 1 || count > 6 ||
          !Array.isArray(body.tagStates) || body.tagStates.length !== 7 ||
          !body.tagStates.every((state, i) => state === (i >= 7 - count ? "covered" : "open"))) {
        throw fail(400, "A length requires a valid station interval or an explicit prototype estimate, with a contiguous wrist-side tag pattern.");
      }
    } else if (body.estimatedLengthMm != null || body.intervalMm != null || body.approximateBandMm != null) {
      throw fail(400, "An uncertain or disconnected reading cannot carry a length.");
    }
    const now = clock();
    if (body.streamId !== stream) {
      if (retired.has(body.streamId) || (latest && now < latest.expiresAt)) {
        throw fail(409, "Another HandPrint reader feed is active.");
      }
      if (stream) retired.add(stream);
      if (retired.size > 100) retired.delete(retired.values().next().value);
      stream = body.streamId;
      sequence = -1;
      stable = null;
    }
    if (body.sequence <= sequence) throw fail(409, "Out-of-order HandPrint reading.");
    const previous = latest;
    sequence = body.sequence;
    latest = {
      ...body,
      receivedAt: now,
      expiresAt: now + Math.max(0, MAX_AGE_MS - body.sampleAgeMs),
      detail: typeof body.detail === "string" ? body.detail.slice(0, 240) : "",
    };
    const key = JSON.stringify([body.streamId, body.readerSessionId, body.layoutId, body.calibrationId,
      body.method, body.coveredCount, body.intervalMm, body.mode, body.estimatedLengthMm, body.estimateProfileId, body.approximateBandMm, body.extrapolated]);
    if (!tracking || body.sampleAgeMs > MAX_AGE_MS || !active || active.captured) {
      stable = null;
    } else if (!stable || stable.key !== key || !previous || now >= previous.expiresAt ||
               body.frameSequence < stable.lastFrame) {
      stable = { key, since: now, frames: 1, lastFrame: body.frameSequence, readingId: uuid() };
    } else if (body.frameSequence > stable.lastFrame) {
      stable.frames += 1;
      stable.lastFrame = body.frameSequence;
    }
    return { ok: true };
  }

  function snapshot() {
    const now = clock();
    let status;
    if (!active) status = "idle";
    else if (active.captured) status = "captured";
    else if (!latest || latest.status === "disconnected") status = "disconnected";
    else if (now >= latest.expiresAt) { status = "stale"; stable = null; }
    else if (latest.status !== "tracking") status = "uncertain";
    else status = stable && stable.frames >= 3 && now - stable.since >= SETTLE_MS ? "ready" : "adjusting";
    const valid = status === "ready";
    const sampled = valid && sampleWithinBand && latest.mode === "prototype-estimate" && latest.method === "linear_tag_scale";
    let estimate = valid ? latest.estimatedLengthMm : null;
    if (sampled) {
      const key = JSON.stringify([latest.layoutId, latest.calibrationId, latest.estimateProfileId, latest.coveredCount, latest.approximateBandMm]);
      if (!active.samples.has(key)) {
        const low = Math.ceil(latest.approximateBandMm[0]), high = Math.floor(latest.approximateBandMm[1]);
        const value = randomInteger(low, high + 1);
        if (!Number.isInteger(value) || value < low || value > high) throw fail(500, "Could not assign an estimate inside the tag range.");
        active.samples.set(key, value);
      }
      estimate = active.samples.get(key);
    }
    return {
      measurementSessionId: active?.id ?? null,
      sourceContextId: latest ? JSON.stringify([latest.streamId,latest.readerSessionId,latest.layoutId,latest.calibrationId]) : null,
      status,
      unit: "mm",
      readingId: valid ? stable.readingId : null,
      estimatedLengthMm: estimate,
      tagBandMidpointMm: valid ? latest.estimatedLengthMm : null,
      simulatedWithinBand: sampled,
      valueSource: sampled ? "uniform_within_tag_band" : "tag_estimator",
      intervalMm: valid ? latest.intervalMm : null,
      approximateBandMm: valid ? latest.approximateBandMm ?? null : null,
      extrapolated: valid && latest.extrapolated === true,
      tagStates: latest && now < latest.expiresAt ? latest.tagStates ?? [] : [],
      detail: latest && now < latest.expiresAt ? latest.detail : "No fresh reader measurement.",
      // Remaining lifetime lets the browser expire a reply even if its next poll stalls.
      validForMs: valid ? Math.max(0, latest.expiresAt - now) : 0,
      sourceValidForMs: latest ? Math.max(0, latest.expiresAt - now) : 0,
      mode: latest?.mode ?? null,
      validationStatus: latest?.mode === "prototype-estimate" ? "not_validated" : "position_checked",
      estimateProfileId: latest?.estimateProfileId ?? null,
    };
  }

  function arm() {
    active = { id: uuid(), captured: false, samples: new Map() };
    stable = null;
    return { measurementSessionId: active.id };
  }

  function capture(readingId, measurementSessionId) {
    const current = snapshot();
    if (!text(readingId) || current.status !== "ready" || current.readingId !== readingId ||
        current.measurementSessionId !== measurementSessionId) {
      throw fail(409, "The live measurement changed or expired. Check the slider and capture again.");
    }
    return {
      source: "handprint-rfid", unit: "mm", estimatedLengthMm: current.estimatedLengthMm,
      intervalMm: current.intervalMm ? [...current.intervalMm] : null, capturedAt: clock(), coveredCount: latest.coveredCount,
      layoutId: latest.layoutId, calibrationId: latest.calibrationId,
      method: current.simulatedWithinBand ? "within_band_sample" : latest.method, bandMethod: latest.method,
      readingId, measurementSessionId, mode: latest.mode, validationStatus: current.validationStatus,
      estimateProfileId: current.estimateProfileId,
      approximateBandMm: current.approximateBandMm ? [...current.approximateBandMm] : null,
      extrapolated: current.extrapolated,
      tagBandMidpointMm: current.tagBandMidpointMm, simulatedWithinBand: current.simulatedWithinBand, valueSource: current.valueSource,
    };
  }

  function complete() { if (active) active.captured = true; stable = null; }
  return { receive, snapshot, arm, capture, complete };
}
