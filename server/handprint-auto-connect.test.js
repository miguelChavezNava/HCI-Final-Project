import test from "node:test";
import assert from "node:assert/strict";
import {createAutoConnector} from "./handprint-auto-connect.js";
test("a delayed status mirror cannot manufacture a thermal stop or reconnect",async()=>{
 const calls=[],auto=createAutoConnector({enabled:true,command:async c=>calls.push(c),probe:async()=>["COM6"]});
 const frame={sessionId:"reader",streaming:false,readerMessage:"Connected. Fast live comparison is running.",
  thermal:{rfActive:true,temperatureC:49,ageMs:12000,sensorAgeMs:2000,statusAgeMs:10000}};
 await auto.tick(frame);assert.deepEqual(calls,[]);assert.equal(auto.snapshot().autoConnectBlocked,null);
 await auto.tick({...frame,streaming:true,thermal:{...frame.thermal,ageMs:600,sensorAgeMs:500,statusAgeMs:100}});
 assert.deepEqual(calls,[]);assert.equal(auto.snapshot().autoConnectBlocked,null);
});
test("a fresh report of stale native sensor data still stops and latches RF",async()=>{
 const calls=[],auto=createAutoConnector({enabled:true,command:async c=>calls.push(c)});
 await auto.tick({sessionId:"reader",readerMessage:"Connected",thermal:{rfActive:true,temperatureC:49,ageMs:9100,sensorAgeMs:9000,statusAgeMs:100}});
 assert.deepEqual(calls,["pause"]);assert.equal(auto.snapshot().autoConnectBlocked,"temperature_stop");
});
test("background connection starts only on a single USB-port arrival and respects manual pause",async()=>{
 let now=10000,ports=[];const calls=[];
 const auto=createAutoConnector({enabled:true,clock:()=>now,probe:async()=>ports,command:async c=>calls.push(c)});
 const frame={sessionId:"old",thermal:{rfActive:false,temperatureC:null,ageMs:null},readerMessage:"Idle"};
 await auto.tick(frame);assert.deepEqual(calls,[]);ports=["COM6"];now+=3100;await auto.tick(frame);assert.deepEqual(calls,["connect"]);
 now+=3100;await auto.tick(frame);assert.deepEqual(calls,["connect"]);
 auto.manual("pause");ports=[];now+=3100;await auto.tick(frame);ports=["COM6"];now+=3100;await auto.tick(frame);assert.deepEqual(calls,["connect"]);
 auto.manual("connect");assert.equal(auto.snapshot().autoConnectBlocked,null);
});
test("thermal stops latch and cooling alone never restarts RF",async()=>{
 let now=10000;const calls=[],auto=createAutoConnector({enabled:true,clock:()=>now,probe:async()=>["COM6"],command:async c=>calls.push(c)});
 const hot={sessionId:"hot",thermal:{rfActive:false,temperatureC:70,ageMs:0},readerMessage:"RF temperature limit"};
 await auto.tick(hot);assert.equal(auto.snapshot().autoConnectBlocked,"temperature_stop");assert.deepEqual(calls,["pause"]);
 now+=10000;await auto.tick({...hot,thermal:{rfActive:false,temperatureC:35,ageMs:0},readerMessage:"Idle"});assert.deepEqual(calls,["pause"]);
 auto.manual("connect");await auto.tick(hot);assert.equal(auto.snapshot().autoConnectBlocked,null);
 await auto.tick({...hot,sessionId:"new",thermal:{rfActive:true,temperatureC:70,ageMs:0}});assert.equal(auto.snapshot().autoConnectBlocked,"temperature_stop");
});
