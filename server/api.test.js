import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

test("HTTP check-in keeps units, capture ownership and visitor privacy intact", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "samehand-api-test-"));
  process.env.DATA_FILE = path.join(temp, "test-db.json");
  process.env.FACILITATOR_LOCAL_ACCESS = "1";
  process.env.HANDPRINT_ALLOW_TEST = "1";
  process.env.HANDPRINT_SAMPLE_WITHIN_BAND = "0";
  process.env.HANDPRINT_DEVICE_MODE="local";process.env.HANDPRINT_AUTO_CONNECT="0";process.env.HANDPRINT_AUTOMATIC_STATION="0";
  const { apiMiddleware } = await import("./api.js");
  const api = apiMiddleware();
  const server = http.createServer((req, res) => api(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(url, body, headers = {}) {
    const response = await fetch(base + url, { method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }
  await t.test("legacy inches and explicit millimetres represent the same length", async () => {
    const legacy = await call("/api/people", { handLength: 7.5 });
    const metric = await call("/api/people", { handLengthMm: 190.5 });
    assert.equal(legacy.status, 201); assert.equal(metric.status, 201);
    assert.equal(legacy.data.handLengthMm, 190.5); assert.equal(metric.data.handLength, 7.5);
    assert.equal((await call("/api/people", { handLength: 7.5, handLengthMm: 190.5 })).status, 400);
    assert.equal((await call("/api/people", { handLengthMm: "190" })).status, 400);
    assert.equal((await call("/api/people", {})).data.handLength, null);
  });
  await t.test("a visitor cannot read the live feed or set a measurement", async () => {
    const remote = { "x-forwarded-for": "203.0.113.1" };
    assert.equal((await call("/api/handprint/latest", undefined, remote)).status, 401);
    assert.equal((await call("/api/handprint/arm", {}, remote)).status, 401);
    assert.equal((await call("/api/people", { handLengthMm: 190 }, remote)).status, 401);
    assert.equal((await call("/api/handprint/arm", {}, { origin: "https://another.example" })).status, 403);
  });
  if (process.env.HANDPRINT_TEST_EXE) await t.test("C# bridge → real HTTP API → persisted check-in", async () => {
    const armed = (await call("/api/handprint/arm", {})).data;
    await promisify(execFile)(process.env.HANDPRINT_TEST_EXE, ["--bridge-network-test", base, path.join(temp, "bridge-test.json")], { timeout: 15000 });
    const current = (await call("/api/handprint/latest")).data;
    assert.equal(current.status, "ready"); assert.equal(current.mode, "integration-test");
    assert.equal(current.estimatedLengthMm, 197);
    const body = { handprintReadingId: current.readingId, measurementSessionId: armed.measurementSessionId };
    const saved = await call("/api/people", body);
    assert.equal(saved.status, 201); assert.equal(saved.data.handLengthMm, 197);
    assert.ok(Math.abs(saved.data.handLength - 197 / 25.4) < 1e-12);
    assert.deepEqual(saved.data.handMeasurement.intervalMm, [183.8, 209.2]);
    assert.equal(saved.data.handMeasurement.handSide, "unspecified");
    assert.equal((await call("/api/people", body)).status, 409);
    const visitor = await call(`/api/people/${saved.data.id}`, undefined,
      { "x-forwarded-for": "203.0.113.1", "x-person-token": saved.data.token });
    assert.equal(visitor.status, 200);
    assert.equal("handLength" in visitor.data, false); assert.equal("handMeasurement" in visitor.data, false);
    const db = JSON.parse(fs.readFileSync(process.env.DATA_FILE, "utf8"));
    assert.equal(db.people[saved.data.id].handLengthMm, 197);
    const next = (await call("/api/handprint/arm", {})).data;
    assert.notEqual(next.measurementSessionId, armed.measurementSessionId);
    assert.equal((await call("/api/handprint/latest")).data.estimatedLengthMm, null);
  });
});
