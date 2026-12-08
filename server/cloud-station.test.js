import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {createHandprintRelay,relayFrame} from "../relay/bridge.js";
test("authenticated laptop relay → automatic station QR → phone check-in → group, including remote Pause",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"samehand-cloud-test-")),deviceToken=crypto.randomBytes(32).toString("hex");
 Object.assign(process.env,{DATA_FILE:path.join(dir,"people.json"),FACILITATOR_LOCAL_ACCESS:"0",FACILITATOR_PASSCODE:"fixture-passcode",HANDPRINT_DEVICE_MODE:"remote",HANDPRINT_DEVICE_TOKEN:deviceToken,HANDPRINT_ALLOW_ESTIMATES:"1",HANDPRINT_SAMPLE_WITHIN_BAND:"1",HANDPRINT_AUTOMATIC_STATION:"1",HANDPRINT_ALLOW_TEST:"0"});
 let draw=0,streaming=true;const commands=[];
 const {apiMiddleware}=await import("./api.js");const api=apiMiddleware({randomInteger:(lo,hi)=>draw++===0?lo:hi-1});
 const server=http.createServer((req,res)=>api(req,res,()=>{res.statusCode=404;res.end();}));await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 async function call(route,body,headers={},method){const r=await fetch(base+route,{method:method||(body===undefined?"GET":"POST"),headers:{"Content-Type":"application/json",...headers},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};}
 const relay=createHandprintRelay({serverUrl:base,token:deviceToken,getFrame:()=>relayFrame({sessionId:"reader",layoutId:"board",frameSequence:Math.floor(Date.now()/200),streaming,feedAgeMs:10,thermal:{rfActive:streaming,temperatureC:35,ageMs:10},decision:{valid:true,count:5},model:{id:"test",ready:true},estimateProfile:{enabled:true},estimateScale:{bands:[{count:5,exposed:2,estimateMm:160,approximateBandMm:[147.5,172.5]}]},measurement:{status:streaming?"estimate":"paused",estimateMm:streaming?160:null,estimateProfileId:"test",measurementSource:"linear_tag_scale",approximateBandMm:[147.5,172.5],extrapolated:false}}),command:async value=>{commands.push(value);streaming=value==="connect";}});
 t.after(()=>{relay.close();api.close();server.closeAllConnections();server.close();});
 async function until(fn,label){const end=Date.now()+7000;while(Date.now()<end){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,90));}assert.fail("Timed out: "+label);}
 assert.equal((await call("/api/station/state")).status,401);assert.equal((await call("/api/device/heartbeat",{})).status,401);
 const auth={"x-facilitator-token":(await call("/api/admin/login",{passcode:"fixture-passcode"})).data.token};
 const people=[];
 for(const mm of [148,172]){
  const ready=await until(async()=>{const s=(await call("/api/station/state",undefined,auth)).data;return s.status==="ready"?s:null;},"automatic station ready");assert.equal(ready.estimate,mm);
  const claimId=crypto.randomUUID(),body={ticket:ready.ticket,claimId},route=mm===148?"/api/station/claim":"/api/station/tap";
  if(route.endsWith("/tap"))assert.equal((await call(route,body,{Origin:"https://foreign.example"})).status,403);
  const saved=await call(route,body);
  assert.equal(saved.status,200);assert.equal(saved.data.handLengthMm,mm);assert.equal((await call(route,body)).data.id,saved.data.id);
  assert.equal((await call("/api/station/claim",{...body,claimId:crypto.randomUUID()})).status,409);
  const visitor={"x-person-token":saved.data.token};assert.equal((await call(`/api/people/${saved.data.id}/profile`,{profile:{name:"Test guest"}},visitor,"PUT")).status,200);people.push(saved.data);
 }
 const skip=(await call("/api/station/skip",{claimId:crypto.randomUUID()})).data;assert.equal(skip.handLengthMm,null);
 await call(`/api/people/${skip.id}/profile`,{profile:{name:"Inclusive guest"}},{"x-person-token":skip.token},"PUT");people.push(skip);
 assert.equal((await call("/api/groups",{driver:"count",value:1,groups:[{memberIds:people.map(p=>p.id)}]},auth)).status,201);
 assert.equal((await call(`/api/people/${people[0].id}`,undefined,{"x-person-token":people[0].token})).data.status,"matched");
 assert.equal((await call("/api/handprint/control",{command:"pause"},auth)).status,202);
 await until(async()=>commands.includes("pause")&&!(await call("/api/handprint/device",undefined,auth)).data.rfActive,"remote RF pause");
 assert.notEqual((await call("/api/station/state",undefined,auth)).data.status,"ready");
 assert.equal((await call("/api/people",undefined,auth)).data.length,3);
});
