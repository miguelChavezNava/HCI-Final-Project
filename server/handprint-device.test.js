import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mapDeviceFrame, createHandprintDevice } from "./handprint-device.js";

// Software fixtures only. These do not constitute a fresh RFID or ruler validation.
function frame(count = 4, sequence = 1) {
  return { controllerVersion: "handprint-controller-v2", sessionId: "test-reader", layoutId: "test-layout",
    frameSequence: sequence, streaming: true, feedAgeMs: 10, readerMessage: "Software fixture",
    thermal: { rfActive: true, temperatureC: 35, ageMs: 50 }, decision: { valid: true, count },
    model: { id: "test-calibration", ready: true },
    estimateProfile: { enabled: true, points: [{ count: 4, lengthMm: 135 }, { count: 5, lengthMm: 160 }] },
    tags: Array.from({ length: 7 }, (_, i) => ({ number: i + 1, visible: i < 7 - count, reports: 2, batches: 2 })),
    measurement: { status: "estimate", estimateMm: 35 + 25 * count, estimateProfileId: "saved-profile",
      ...(count === 6 ? { measurementSource: "linear_tag_scale", approximateBandMm: [172.5, 197.5], extrapolated: true } : {}),
      validationStatus: "not_validated", reason: "Software fixture: saved position estimate" } };
}

test("controller adapter maps both saved estimates and withholds missing, stale or invalid sources", () => {
  for (const [count, mm] of [[4, 135], [5, 160]]) {
    const mapped = mapDeviceFrame(frame(count), { streamId: "test", sequence: 1 });
    assert.equal(mapped.status, "tracking"); assert.equal(mapped.estimatedLengthMm, mm);
    assert.equal(mapped.coveredCount, count); assert.equal(mapped.mode, "prototype-estimate");
    assert.equal(mapped.validationStatus, "not_validated"); assert.equal(mapped.intervalMm, null);
  }
  for (const change of [{ streaming: false }, { feedAgeMs: 1600 }, { frameSequence: undefined },
    { decision: { valid: false } }, { measurement: { status: "uncertain", estimateMm: null } }]) {
    assert.equal(mapDeviceFrame({ ...frame(), ...change }, { streamId: "test", sequence: 2 }).estimatedLengthMm, null);
  }
  assert.equal(mapDeviceFrame(frame(), { streamId: "test", sequence: 3, transportAgeMs: 1500 }).estimatedLengthMm, null);
});

test("device bridge accepts only a loopback reader service", () => {
  for (const sourceUrl of ["https://127.0.0.1", "http://example.com", "http://user@localhost", "http://localhost/path"]) {
    assert.throws(() => createHandprintDevice({ sourceUrl, onReading() {} }));
  }
  const off = createHandprintDevice({ onReading() {} });
  assert.equal(off.snapshot().configured, false); off.close();
});

test("the calculated 185 mm band reaches SameHand as an extrapolation, not a fabricated accuracy interval",()=>{
  const value=mapDeviceFrame(frame(6),{streamId:'test',sequence:1});
  assert.equal(value.estimatedLengthMm,185);assert.equal(value.method,'linear_tag_scale');
  assert.deepEqual(value.approximateBandMm,[172.5,197.5]);assert.equal(value.extrapolated,true);assert.equal(value.intervalMm,null);
});

test("controller HTTP → SameHand capture → personal link → profile keeps both estimates and capture ownership", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "samehand-device-test-"));
  let count = 4, streaming = true, advanceFrames = false, sourceSequence = 1;
  const commands = [];
  const controller = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/frame") {
      const value = frame(count, sourceSequence);
      value.streaming = streaming;
      if (!streaming) value.measurement = { status: "paused", estimateMm: null };
      res.end(JSON.stringify(value));
    } else if (req.url === "/api/reader" && req.method === "POST") {
      let body = ""; for await (const chunk of req) body += chunk;
      commands.push(JSON.parse(body).command); res.statusCode = 202;
      res.end(JSON.stringify({ requestId: "test-request" }));
    } else { res.statusCode = 404; res.end("{}"); }
  });
  await new Promise(resolve => controller.listen(0, "127.0.0.1", resolve));
  const sourceTimer = setInterval(() => { if (advanceFrames) sourceSequence++; }, 200);
  process.env.DATA_FILE = path.join(temp, "participants.json");
  process.env.FACILITATOR_LOCAL_ACCESS = "1";
  process.env.HANDPRINT_ALLOW_ESTIMATES = "1";
  process.env.HANDPRINT_ALLOW_TEST = "0";
  process.env.HANDPRINT_SAMPLE_WITHIN_BAND = "0";
  process.env.HANDPRINT_DEVICE_MODE="local";process.env.HANDPRINT_AUTO_CONNECT="0";process.env.HANDPRINT_AUTOMATIC_STATION="0";
  process.env.HANDPRINT_DEVICE_URL = `http://127.0.0.1:${controller.address().port}`;
  const { apiMiddleware } = await import("./api.js");
  const api = apiMiddleware();
  const server = http.createServer((req, res) => api(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { clearInterval(sourceTimer); api.close(); server.closeAllConnections(); server.close(); controller.closeAllConnections(); controller.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(route, body, headers = {}, method) {
    const response = await fetch(base + route, { method: method || (body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  async function until(fn, label) {
    const end = Date.now() + 5000;
    while (Date.now() < end) { const value = await fn(); if (value) return value; await new Promise(r => setTimeout(r, 80)); }
    assert.fail(`Timed out: ${label}`);
  }
  const remote = { "x-forwarded-for": "203.0.113.10" };
  assert.equal((await call("/api/handprint/device", undefined, remote)).status, 401);
  assert.equal((await call("/api/handprint/control", { command: "pause" }, remote)).status, 401);
  assert.equal((await call("/api/handprint/control", { command: "other" })).status, 400);
  assert.equal((await call("/api/handprint/control", { command: "pause" })).status, 202);
  assert.deepEqual(commands, ["pause"]);
  const first = (await call("/api/handprint/arm", {})).data;
  await new Promise(r => setTimeout(r, 1100));
  assert.notEqual((await call("/api/handprint/latest")).data.status, "ready", "polling one unchanged RF frame cannot unlock capture");
  advanceFrames = true;
  const savedPeople = [];
  for (const [covered, mm] of [[4, 135], [5, 160], [6,185]]) {
    count = covered;
    const session = covered === 4 ? first : (await call("/api/handprint/arm", {})).data;
    const ready = await until(async () => {
      const data = (await call("/api/handprint/latest")).data;
      return data.status === "ready" && data.estimatedLengthMm === mm ? data : null;
    }, `stable ${mm} mm`);
    const capture = { handprintReadingId: ready.readingId, measurementSessionId: session.measurementSessionId };
    const made = await call("/api/people", capture);
    assert.equal(made.status, 201); assert.equal(made.data.handLengthMm, mm);
    assert.equal(made.data.handLength, mm / 25.4); assert.equal(made.data.handMeasurement.intervalMm, null);
    assert.equal(made.data.handMeasurement.validationStatus, "not_validated");
    assert.equal(made.data.handMeasurement.mode, "prototype-estimate");
    if(covered===6){assert.deepEqual(made.data.handMeasurement.approximateBandMm,[172.5,197.5]);assert.equal(made.data.handMeasurement.extrapolated,true);}
    assert.equal((await call("/api/people", capture)).status, 409);
    const link = new URL(`/?id=${made.data.id}&t=${made.data.token}`, base);
    assert.equal(link.searchParams.get("id"), made.data.id);
    const auth = { ...remote, "x-person-token": link.searchParams.get("t") };
    assert.equal((await call(`/api/people/${made.data.id}`, undefined, remote)).status, 403);
    const visitor = await call(`/api/people/${made.data.id}`, undefined, auth);
    assert.equal(visitor.data.status, "registered"); assert.equal("handLength" in visitor.data, false);
    assert.equal((await call(`/api/people/${made.data.id}/profile`, { profile: { name: "Software test", country: "Test" } }, auth, "PUT")).status, 200);
    assert.equal((await call(`/api/people/${made.data.id}`, undefined, auth)).data.status, "waiting");
    savedPeople.push(made.data);
  }
  const db = JSON.parse(fs.readFileSync(process.env.DATA_FILE, "utf8"));
  assert.deepEqual(savedPeople.map(p => db.people[p.id].handLengthMm), [135, 160, 185]);
  assert.equal((await call("/api/groups", { driver: "count", value: 1, groups: [{ memberIds: savedPeople.map(p => p.id) }] })).status, 201);
  const me = savedPeople[0];
  const matched = await call(`/api/people/${me.id}`, undefined, { ...remote, "x-person-token": me.token });
  assert.equal(matched.data.status, "matched"); assert.equal(matched.data.group.members.length, 3);
  await call("/api/handprint/arm", {});
  streaming = false;
  await until(async () => (await call("/api/handprint/latest")).data.status === "disconnected", "disconnect clears measurement");
  assert.equal((await call("/api/handprint/latest")).data.estimatedLengthMm, null);
});
