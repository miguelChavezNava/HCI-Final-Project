import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("same tag range yields per-person estimates, persisted with QR identity and simulated provenance",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samehand-within-range-"));
  process.env.DATA_FILE=path.join(dir,"participants.json");process.env.FACILITATOR_LOCAL_ACCESS="1";
  process.env.HANDPRINT_ALLOW_ESTIMATES="1";process.env.HANDPRINT_SAMPLE_WITHIN_BAND="1";
  process.env.HANDPRINT_ALLOW_TEST="0";delete process.env.HANDPRINT_DEVICE_URL;
  process.env.HANDPRINT_DEVICE_MODE="local";process.env.HANDPRINT_AUTO_CONNECT="0";process.env.HANDPRINT_AUTOMATIC_STATION="0";
  let now=10000,draw=0,seq=0;
  const {apiMiddleware}=await import("./api.js");
  const api=apiMiddleware({clock:()=>now,randomInteger:(low,high)=>draw++===0?low:high-1});
  const server=http.createServer((req,res)=>api(req,res,()=>{res.statusCode=404;res.end();}));
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{api.close();server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  async function call(route,body){const r=await fetch(base+route,{method:body===undefined?"GET":"POST",headers:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
  assert.equal((await call("/api/handprint/device")).data.withinBandSampling,true);
  const people=[];
  for(const expected of [148,172]){
    const armed=(await call("/api/handprint/arm",{})).data;
    for(let i=0;i<4;i++){
      await call("/api/handprint/readings",{schema:"handprint-reading-v1",unit:"mm",mode:"prototype-estimate",streamId:"fixture",readerSessionId:"reader",layoutId:"board",calibrationId:"calibration",method:"linear_tag_scale",sequence:++seq,frameSequence:seq,sampleAgeMs:0,status:"tracking",estimatedLengthMm:160,intervalMm:null,approximateBandMm:[147.5,172.5],extrapolated:false,validationStatus:"not_validated",estimateProfileId:"scale",coveredCount:5,tagStates:["open","open","covered","covered","covered","covered","covered"]});now+=250;
    }
    const ready=(await call("/api/handprint/latest")).data;
    assert.equal(ready.status,"ready");assert.equal(ready.estimatedLengthMm,expected);assert.equal(ready.simulatedWithinBand,true);
    assert.equal((await call("/api/handprint/latest")).data.estimatedLengthMm,expected);
    const body={handprintReadingId:ready.readingId,measurementSessionId:armed.measurementSessionId};
    assert.equal((await call("/api/people",{...body,handLengthMm:999})).status,400);
    const saved=await call("/api/people",body);assert.equal(saved.status,201);assert.equal(saved.data.handLengthMm,expected);
    assert.equal(saved.data.handMeasurement.valueSource,"uniform_within_tag_band");assert.equal(saved.data.handMeasurement.tagBandMidpointMm,160);
    assert.equal(saved.data.handMeasurement.method,"within_band_sample");assert.equal(saved.data.handMeasurement.simulatedWithinBand,true);
    assert.equal((await call("/api/people",body)).status,409);
    const link=new URL(`/?id=${saved.data.id}&t=${saved.data.token}`,base);
    assert.equal(link.searchParams.get("id"),saved.data.id);assert.ok(link.searchParams.get("t"));people.push(saved.data);
  }
  const persisted=JSON.parse(fs.readFileSync(process.env.DATA_FILE,"utf8"));
  assert.deepEqual(people.map(p=>persisted.people[p.id].handLengthMm),[148,172]);
  assert.notEqual(people[0].id,people[1].id);
});
