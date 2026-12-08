import { request } from "./api";

export type HandprintReading = {
  measurementSessionId: string | null;
  status: "idle" | "captured" | "disconnected" | "stale" | "uncertain" | "adjusting" | "ready";
  readingId: string | null;
  unit: "mm";
  estimatedLengthMm: number | null;
  intervalMm: [number, number] | null;
  approximateBandMm: [number, number] | null;
  extrapolated: boolean;
  simulatedWithinBand: boolean;
  tagBandMidpointMm: number | null;
  valueSource: "uniform_within_tag_band" | "tag_estimator";
  tagStates: Array<"open" | "covered" | "uncertain">;
  detail: string;
  validForMs: number;
  mode: "live" | "prototype-estimate" | "integration-test" | null;
  validationStatus: "not_validated" | "position_checked";
  estimateProfileId: string | null;
};

export type HandprintDevice = {
  deviceId: string; name: string; configured: boolean; connected: boolean; rfActive: boolean; streaming: boolean;
  temperatureC: number | null; temperatureAgeMs: number | null; sampleAgeMs: number | null; message: string;
  commandPending: string | null; modelReady: boolean; prototype: boolean; withinBandSampling: boolean;
  taughtPositions: Array<{ count: number; lengthMm: number; source: string }>;
  scaleBands: Array<{ count: number; exposed: number; estimateMm: number; approximateBandMm: [number, number]; extrapolated: boolean }>;
  tagReports: Array<{ number: number; visible: boolean | null; reports: number; batches: number }>;
  measurement: { status: string; estimateMm: number | null; inches?: number; reason?: string; approximateBandMm?: [number, number]; extrapolated?: boolean } | null;
};
export const handprintDevice = (signal?: AbortSignal) => request<HandprintDevice>("/api/handprint/device", { signal });
export const controlHandprint = (command: "connect" | "pause") => request<{ queued: boolean }>("/api/handprint/control", { method: "POST", body: { command } });

export const armHandprint = () => request<{ measurementSessionId: string }>("/api/handprint/arm", { method: "POST", body: {} });
export const latestHandprint = (signal: AbortSignal) => request<HandprintReading>("/api/handprint/latest", { signal });
