import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createHandprintFeed } from "./handprint.js";

export function reading(overrides = {}) {
  return { schema: "handprint-reading-v1", unit: "mm", mode: "live", streamId: "bridge-one",
    readerSessionId: "reader-one", layoutId: "fixture-one", calibrationId: "calibration-one", method: "Gamma renewal",
    sequence: 1, frameSequence: 1, sampleAgeMs: 20, status: "tracking", estimatedLengthMm: 197,
    intervalMm: [183.8, 209.2], coveredCount: 3, tagStates: ["open", "open", "open", "open", "covered", "covered", "covered"], ...overrides };
}

function fixture(options = {}) {
  let now = 10000;
  const feed = createHandprintFeed({ clock: () => now, uuid: () => crypto.randomUUID(), ...options });
  const session = feed.arm();
  const settle = () => { for (let i = 1; i <= 4; i++) { feed.receive(reading({ sequence: i, frameSequence: i })); now += 250; } return feed.snapshot(); };
  return { feed, session, settle, advance: (ms) => { now += ms; } };
}

test("a stable pattern exposes a midpoint and range, and its capture ID survives fresh frames", () => {
  const f = fixture(); const current = f.settle();
  assert.equal(current.status, "ready"); assert.equal(current.estimatedLengthMm, 197);
  assert.deepEqual(current.intervalMm, [183.8, 209.2]);
  f.feed.receive(reading({ sequence: 5, frameSequence: 5 }));
  assert.equal(f.feed.snapshot().readingId, current.readingId);
  const saved = f.feed.capture(current.readingId, f.session.measurementSessionId);
  assert.equal(saved.unit, "mm"); assert.equal(saved.calibrationId, "calibration-one");
  f.feed.complete(); assert.equal(f.feed.snapshot().estimatedLengthMm, null);
  assert.throws(() => f.feed.capture(current.readingId, f.session.measurementSessionId), { status: 409 });
});

test("a new person, a different calibration or an uncertain pattern invalidates the old capture", () => {
  const f = fixture(); const old = f.settle(); const next = f.feed.arm();
  assert.notEqual(next.measurementSessionId, old.measurementSessionId);
  assert.equal(f.feed.snapshot().estimatedLengthMm, null);
  assert.throws(() => f.feed.capture(old.readingId, old.measurementSessionId), { status: 409 });
  f.feed.receive(reading({ sequence: 5, frameSequence: 5, calibrationId: "changed" }));
  assert.equal(f.feed.snapshot().status, "adjusting");
  f.feed.receive(reading({ sequence: 6, frameSequence: 6, status: "uncertain", intervalMm: null, estimatedLengthMm: null }));
  assert.equal(f.feed.snapshot().status, "uncertain");
});

test("reception failure, staleness and a repeated source frame cannot create a fresh estimate", () => {
  const f = fixture(); const old = f.settle(); f.advance(1500);
  assert.equal(f.feed.snapshot().status, "stale");
  assert.throws(() => f.feed.capture(old.readingId, old.measurementSessionId), { status: 409 });
  const same = fixture();
  for (let i = 1; i <= 7; i++) { same.feed.receive(reading({ sequence: i, frameSequence: 1 })); same.advance(250); }
  assert.notEqual(same.feed.snapshot().status, "ready");
  same.feed.receive(reading({ sequence: 8, frameSequence: 2, sampleAgeMs: 1600 }));
  assert.equal(same.feed.snapshot().estimatedLengthMm, null);
  same.feed.receive(reading({ sequence: 9, frameSequence: 3, status: "disconnected", intervalMm: null, estimatedLengthMm: null }));
  assert.equal(same.feed.snapshot().status, "disconnected");
});

test("unit mistakes, out-of-order frames, noncontiguous tags and test data are rejected", () => {
  const f = fixture();
  for (const bad of [reading({ unit: "in" }), reading({ mode: "integration-test" }),
    reading({ estimatedLengthMm: 7.5 }), reading({ intervalMm: [209, 184] }),
    reading({ tagStates: ["open", "covered", "open", "open", "covered", "covered", "covered"] }),
    reading({ coveredCount: 7 }), reading({ status: "uncertain" })]) {
    assert.throws(() => f.feed.receive(bad), { status: 400 });
  }
  f.feed.receive(reading());
  assert.throws(() => f.feed.receive(reading()), { status: 409 });
  assert.throws(() => f.feed.receive(reading({ streamId: "second-bridge" })), { status: 409 });
  f.advance(1600); f.feed.receive(reading({ streamId: "second-bridge" }));
  assert.throws(() => f.feed.receive(reading({ sequence: 2 })), { status: 409 });
});

test("saved prototype estimates preserve provenance, require opt-in and never invent a range", () => {
  const make = (count, mm, sequence) => reading({ mode: "prototype-estimate", method: "operator_taught_position",
    validationStatus: "not_validated", estimateProfileId: "saved-profile", intervalMm: null,
    coveredCount: count, estimatedLengthMm: mm, sequence, frameSequence: sequence,
    tagStates: Array.from({ length: 7 }, (_, i) => i >= 7 - count ? "covered" : "open") });
  assert.throws(() => fixture().feed.receive(make(4, 135, 1)), { status: 400 });
  for (const [count, mm] of [[4, 135], [5, 160]]) {
    const f = fixture({ allowEstimates: true });
    for (let i = 1; i <= 5; i++) { f.feed.receive(make(count, mm, i)); f.advance(200); }
    const current = f.feed.snapshot();
    assert.equal(current.status, "ready"); assert.equal(current.estimatedLengthMm, mm);
    assert.equal(current.intervalMm, null); assert.equal(current.validationStatus, "not_validated");
    const saved = f.feed.capture(current.readingId, current.measurementSessionId);
    assert.equal(saved.estimateProfileId, "saved-profile"); assert.equal(saved.intervalMm, null);
    for (const bad of [{ validationStatus: "validated" }, { estimateProfileId: null }, { intervalMm: [130, 140] }]) {
      assert.throws(() => f.feed.receive({ ...make(count, mm, 6), ...bad }), { status: 400 });
    }
    f.feed.receive({ ...make(count, mm, 6), status: "uncertain", estimatedLengthMm: null });
    assert.equal(f.feed.snapshot().estimatedLengthMm, null);
    assert.throws(() => f.feed.capture(current.readingId, current.measurementSessionId), { status: 409 });
  }
});

test("a per-person within-range estimate stays fixed through polling, RF loss and returning to the range", () => {
  const f=fixture({allowEstimates:true,sampleWithinBand:true,randomInteger:low=>low});
  let sequence=0;
  const put=(count=5,status="tracking")=>{
    const midpoint=35+25*count;
    f.feed.receive(reading({sequence:++sequence,frameSequence:sequence,mode:"prototype-estimate",method:"linear_tag_scale",
      validationStatus:"not_validated",estimateProfileId:"scale-profile",intervalMm:null,
      estimatedLengthMm:status==="tracking"?midpoint:null,approximateBandMm:status==="tracking"?[midpoint-12.5,midpoint+12.5]:null,
      extrapolated:count!==4&&count!==5,coveredCount:count,status,
      tagStates:Array.from({length:7},(_,i)=>i>=7-count?"covered":"open")})); f.advance(250);
  };
  const settle=count=>{for(let i=0;i<4;i++)put(count);return f.feed.snapshot();};
  const first=settle(5);assert.equal(first.estimatedLengthMm,148);assert.equal(first.tagBandMidpointMm,160);
  assert.equal(first.simulatedWithinBand,true);assert.equal(first.valueSource,"uniform_within_tag_band");
  for(let i=0;i<5;i++)assert.equal(f.feed.snapshot().estimatedLengthMm,148);
  put();assert.equal(f.feed.snapshot().readingId,first.readingId);assert.equal(f.feed.snapshot().estimatedLengthMm,148);
  put(5,"uncertain");assert.equal(f.feed.snapshot().estimatedLengthMm,null);
  assert.equal(settle(5).estimatedLengthMm,148);
  assert.equal(settle(6).estimatedLengthMm,173);
  const back=settle(5);assert.equal(back.estimatedLengthMm,148);
  const saved=f.feed.capture(back.readingId,back.measurementSessionId);
  assert.equal(saved.estimatedLengthMm,148);assert.equal(saved.method,"within_band_sample");
  assert.equal(saved.bandMethod,"linear_tag_scale");assert.equal(saved.tagBandMidpointMm,160);assert.equal(saved.simulatedWithinBand,true);
  f.feed.complete();assert.throws(()=>f.feed.capture(back.readingId,back.measurementSessionId),{status:409});
});

test("a new check-in can get a different whole-mm value within the same bounds",()=>{
  let person=0;
  const f=fixture({allowEstimates:true,sampleWithinBand:true,randomInteger:(low,exclusiveHigh)=>person===0?low:exclusiveHigh-1});
  let seq=0;
  function settle(){for(let i=0;i<4;i++){f.feed.receive(reading({sequence:++seq,frameSequence:seq,mode:"prototype-estimate",method:"linear_tag_scale",validationStatus:"not_validated",estimateProfileId:"scale",estimatedLengthMm:160,intervalMm:null,approximateBandMm:[147.5,172.5],extrapolated:false,coveredCount:5,tagStates:["open","open","covered","covered","covered","covered","covered"]}));f.advance(250);}return f.feed.snapshot();}
  const a=settle();assert.equal(a.estimatedLengthMm,148);person++;f.feed.arm();
  const b=settle();assert.equal(b.estimatedLengthMm,172);assert.notEqual(a.measurementSessionId,b.measurementSessionId);
  for(const value of [a,b]){assert.ok(Number.isInteger(value.estimatedLengthMm));assert.ok(value.estimatedLengthMm>=147.5&&value.estimatedLengthMm<=172.5);}
  f.advance(1500);assert.equal(f.feed.snapshot().estimatedLengthMm,null);assert.equal(f.feed.snapshot().approximateBandMm,null);
});
