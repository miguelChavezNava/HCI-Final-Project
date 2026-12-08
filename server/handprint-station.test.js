import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {createHandprintFeed} from "./handprint.js";
import {createHandprintStation} from "./handprint-station.js";
const one="a".repeat(32),two="b".repeat(32);
function fixture(){
 let now=10000,seq=0,draw=0;const people=[];
 const feed=createHandprintFeed({clock:()=>now,uuid:()=>crypto.randomUUID(),allowEstimates:true,sampleWithinBand:true,randomInteger:(low,high)=>draw++===0?low:high-1});
 const station=createHandprintStation({feed,clock:()=>now,automatic:true,createPerson:measurement=>{const p={id:"P-"+(people.length+1),token:crypto.randomBytes(16).toString("hex"),handLengthMm:measurement?.estimatedLengthMm??null,handMeasurement:measurement};people.push(p);return p;}});
 function publish(count=5){const mm=35+25*count;feed.receive({schema:"handprint-reading-v1",mode:"prototype-estimate",unit:"mm",streamId:"reader",readerSessionId:"session",layoutId:"board",calibrationId:"calibration",estimateProfileId:"scale",method:"linear_tag_scale",sequence:++seq,frameSequence:seq,sampleAgeMs:0,status:"tracking",estimatedLengthMm:mm,intervalMm:null,approximateBandMm:[mm-12.5,mm+12.5],extrapolated:false,validationStatus:"not_validated",coveredCount:count,tagStates:Array.from({length:7},(_,i)=>i>=7-count?"covered":"open")});now+=250;}
 const settle=(count=5)=>{for(let i=0;i<4;i++)publish(count);return station.snapshot();};
 function uncertain(){feed.receive({schema:"handprint-reading-v1",mode:"prototype-estimate",unit:"mm",streamId:"reader",readerSessionId:"session",layoutId:"board",calibrationId:"calibration",method:"station_bracket",sequence:++seq,frameSequence:seq,sampleAgeMs:0,status:"uncertain",estimatedLengthMm:null,intervalMm:null,tagStates:Array(7).fill("uncertain")});now+=250;}
 return {feed,station,people,publish,uncertain,settle,advance:ms=>now+=ms};
}
test("station scan captures once, retries recover the same check-in, and a second phone cannot reuse it",()=>{
 const f=fixture(),ready=f.settle();assert.equal(ready.status,"ready");assert.equal(ready.estimate,148);assert.equal(f.people.length,0);
 const person=f.station.claim(ready.ticket,one);assert.equal(person.handLengthMm,148);assert.equal(f.people.length,1);
 assert.deepEqual(f.station.claim(ready.ticket,one),person);assert.equal(f.people.length,1);
 assert.throws(()=>f.station.claim(ready.ticket,two),{status:409});assert.equal(f.station.snapshot().status,"claimed");
 f.advance(1600);assert.notEqual(f.station.snapshot().status,"ready");
 const next=f.settle();assert.equal(next.status,"ready");assert.equal(next.estimate,172);assert.notEqual(next.ticket,ready.ticket);
 assert.equal(f.station.claim(next.ticket,two).handLengthMm,172);assert.equal(f.people.length,2);
});
test("changed, stale and expired station codes cannot capture an old reading",()=>{
 const f=fixture(),first=f.settle();f.publish(6);assert.throws(()=>f.station.claim(first.ticket,one),{status:425});assert.equal(f.people.length,0);
 const second=f.settle(6);f.advance(1600);assert.throws(()=>f.station.claim(second.ticket,one),{status:409});assert.equal(f.people.length,0);
 const third=f.settle(5);f.advance(120001);assert.throws(()=>f.station.claim(third.ticket,one),{status:409});
});

test("a scanned QR waits through an RF dip and saves only a new fresh stable reading of the same range",()=>{
 const f=fixture(),ready=f.settle();f.uncertain();
 const pending=f.station.snapshot();assert.equal(pending.ticket,ready.ticket);assert.equal(pending.estimate,null);assert.ok(pending.ticketValidForMs>0);
 assert.throws(()=>f.station.claim(ready.ticket,one),{status:425});assert.equal(f.people.length,0);
 const recovered=f.settle();assert.equal(recovered.ticket,ready.ticket);assert.equal(recovered.estimate,ready.estimate);
 assert.equal(f.station.claim(ready.ticket,one).handLengthMm,ready.estimate);
});

test("a recovered different range rejects the earlier QR instead of saving another size",()=>{
 const f=fixture(),first=f.settle();f.uncertain();const changed=f.settle(6);
 assert.notEqual(first.ticket,changed.ticket);assert.throws(()=>f.station.claim(first.ticket,one),{status:409});assert.equal(f.people.length,0);
});
test("manual measurement suspends the automatic station instead of mixing participants",()=>{
 const f=fixture(),ready=f.settle();f.feed.arm();assert.equal(f.station.snapshot().status,"paused");assert.throws(()=>f.station.claim(ready.ticket,one),{status:409});
 f.station.start();assert.equal(f.settle().status,"ready");
});
test("joining without measurement is idempotent and does not consume another guest's station code",()=>{
 const f=fixture(),ready=f.settle();const p=f.station.skip(one);assert.equal(p.handLengthMm,null);assert.deepEqual(f.station.skip(one),p);assert.equal(f.people.length,1);
 assert.equal(f.station.snapshot().ticket,ready.ticket);assert.equal(f.station.claim(ready.ticket,two).handLengthMm,148);
});

test("a reusable tap link captures the current QR estimate and retries recover the same guest",()=>{
 const f=fixture(),ready=f.settle();
 const person=f.station.tap(one);assert.equal(person.handLengthMm,ready.estimate);assert.equal(f.people.length,1);
 assert.deepEqual(f.station.tap(one),person);assert.equal(f.people.length,1);
 assert.throws(()=>f.station.claim(ready.ticket,two),{status:409});
 assert.throws(()=>f.station.tap(two),{status:425});assert.equal(f.people.length,1);
 f.advance(1600);f.station.snapshot();const next=f.settle(6);
 assert.notEqual(next.estimate,person.handLengthMm);
 assert.deepEqual(f.station.tap(one),person);assert.equal(f.people.length,1);
 assert.equal(f.station.tap(two).handLengthMm,next.estimate);assert.equal(f.people.length,2);
});

test("a tap link cannot save a missing, uncertain, stale or paused reading",()=>{
 const f=fixture();assert.throws(()=>f.station.tap(one),{status:425});
 assert.throws(()=>f.station.tap("invalid"),{status:400});
 f.settle();f.uncertain();assert.throws(()=>f.station.tap(one),{status:425});
 f.settle();f.advance(1600);assert.throws(()=>f.station.tap(one),{status:425});
 f.station.suspend();assert.throws(()=>f.station.tap(one),{status:409});assert.equal(f.people.length,0);
});

test("one reusable link serves fifteen sequential guests with separate saved estimates and identities",()=>{
 const f=fixture(),people=[];
 for(let i=0;i<15;i++){
  if(i){f.advance(1600);f.station.snapshot();}
  const ready=f.settle(i%2?6:5),nonce=crypto.randomUUID(),person=f.station.tap(nonce);
  assert.equal(person.handLengthMm,ready.estimate);assert.deepEqual(f.station.tap(nonce),person);
  assert.throws(()=>f.station.tap(crypto.randomUUID()),{status:425});
  people.push(person);
 }
 assert.equal(f.people.length,15);assert.equal(new Set(people.map(p=>p.id)).size,15);
 assert.equal(new Set(people.map(p=>p.token)).size,15);
 assert.ok(people.some(p=>p.handLengthMm!==people[0].handLengthMm));
});
