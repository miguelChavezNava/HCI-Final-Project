import test from "node:test";
import assert from "node:assert/strict";
import {createRemoteHandprintDevice} from "./handprint-remote.js";
import {relayFrame,createHandprintRelay} from "../relay/bridge.js";
const token="test-device-token-"+"x".repeat(32);
function frame(){return {sessionId:"reader",layoutId:"board",frameSequence:1,streaming:true,feedAgeMs:10,readerMessage:"Test",thermal:{rfActive:true,temperatureC:35,ageMs:10},decision:{valid:true,count:5},model:{id:"calibration",ready:true},measurement:{status:"estimate",estimateMm:160,estimateProfileId:"scale",measurementSource:"linear_tag_scale",approximateBandMm:[147.5,172.5],extrapolated:false},estimateProfile:{enabled:true,points:[{count:5,lengthMm:160}]},tags:[{number:1,visible:true,epc:"DO-NOT-FORWARD"}],Identity:{serial:"DO-NOT-FORWARD"}};}
test("relay strips raw tag identities and remote transport expires stale or unsafe readings",()=>{
 let now=10000;const readings=[];const device=createRemoteHandprintDevice({token,clock:()=>now,onReading:r=>readings.push(r)});
 assert.throws(()=>device.authenticate("wrong"),{status:401});device.authenticate(token);
 const body={schema:"handprint-device-heartbeat-v1",deviceId:"handprint-main",streamId:"bridge",sequence:1,sentUtc:new Date(now).toISOString(),frame:relayFrame(frame())};
 assert.ok(!JSON.stringify(body).includes("DO-NOT-FORWARD"));device.receive(body);assert.equal(readings.at(-1).estimatedLengthMm,160);
 assert.throws(()=>device.receive(body),{status:409});
 device.receive({...body,sequence:2,frame:{...body.frame,thermal:{rfActive:true,temperatureC:70,ageMs:0}}});assert.equal(readings.at(-1).estimatedLengthMm,null);
 now+=1600;assert.equal(device.snapshot().streaming,false);assert.equal(device.snapshot().measurement,null);
 assert.throws(()=>device.receive({...body,sequence:3,sentUtc:new Date(now-6000).toISOString()}),{status:400});
});
test("remote controls are queued with expiry and acknowledged without claiming RF has stopped",async()=>{
 let now=10000;const device=createRemoteHandprintDevice({token,clock:()=>now,onReading(){}});
 const body={schema:"handprint-device-heartbeat-v1",deviceId:"handprint-main",streamId:"bridge",sequence:1,sentUtc:new Date(now).toISOString(),frame:relayFrame(frame())};device.receive(body);
 const request=await device.command("pause"),reply=device.receive({...body,sequence:2});assert.equal(reply.command.id,request.requestId);
 device.receive({...body,sequence:3,commandAck:{id:request.requestId,accepted:true,message:"Requested locally"}});assert.equal(device.snapshot().commandPending,null);assert.equal(device.snapshot().rfActive,true);
 now+=1600;await assert.rejects(device.command("connect"),{status:503});
});
test("the device bridge rejects non-HTTPS public targets",()=>{
 assert.throws(()=>createHandprintRelay({serverUrl:"http://example.com",token,getFrame(){},command(){}}));
});
