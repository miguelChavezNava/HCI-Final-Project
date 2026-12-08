'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createServer}=require('../Source/server.cjs'),C=require('../Source/core.cjs');
test('warm RF duty cycle accepts four real batches and still rejects a stale stream',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handprint-cadence-')),reader=path.join(dir,'reader'),session=path.join(reader,'CurrentBoard','sessions','20990101-cadence'),data=path.join(dir,'data');
 fs.mkdirSync(session,{recursive:true});fs.mkdirSync(data);
 const identity={Frequency:1000,Identity:{model:'test',operator_requested_antenna_port:2,effective_settings:{'/reader/region/hopTime':25}}};
 fs.writeFileSync(path.join(session,'reader.json'),JSON.stringify(identity));
 const endpoint=count=>({id:'e'+count,count,batches:Array.from({length:20},()=>({present:C.mask(count).map(x=>!x)})),fingerprint:C.fingerprint(identity),layoutId:'test'});
 const model=C.fitModel(endpoint(4),endpoint(5));
 const profile=C.validateEstimateProfile({enabled:true,scaleMode:'linear_tag_bands',points:[{count:4,lengthMm:135},{count:5,lengthMm:160}]},model);
 fs.writeFileSync(path.join(data,'state.json'),JSON.stringify({minimum:endpoint(4),maximum:endpoint(5),estimateProfile:profile,layoutId:'test',importAttempted:true}));
 const now=Date.now();
 const batch=(i,age)=>({Kind:'batch',Arrival:i+1,BatchId:i+1,BatchStart:i,HostUtc:new Date(now-age).toISOString(),Batch:C.ORDER.slice(0,2).map(Epc=>({Epc,Metadata:{antenna_raw:2,rssi_raw:-50}}))});
 fs.writeFileSync(path.join(session,'raw.jsonl'),[3000,2000,1000,0].map((age,i)=>JSON.stringify(batch(i,age))).join('\n')+'\n');
 const status={UpdatedUtc:new Date(now).toISOString(),TemperatureC:56,TemperatureAgeSeconds:0,RfActive:true,Finished:false,Status:'warm fixture'};
 fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify(status));
 const app=createServer({readerRoot:reader,dataRoot:data,importSaved:false});
 try {
  assert.equal(app.frame().decision.count,5);assert.equal(app.frame().decision.valid,true);
  assert.equal(app.frame().thermal.sensorAgeMs,0);
  fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify({...status,UpdatedUtc:new Date(now-9000).toISOString()}));
  assert.equal(app.frame().streaming,false);assert.equal(app.frame().measurement.estimateMm,null);
  assert.equal(app.frame().thermal.sensorAgeMs,0);assert.ok(app.frame().thermal.statusAgeMs>=9000);
  fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify({...status,RfActive:false,Finished:true}));
  assert.equal(app.frame().streaming,false);assert.equal(app.frame().measurement.estimateMm,null);
  fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify({...status,TemperatureC:70}));
  assert.equal(app.frame().streaming,false);
  // Fresh status cannot revive old inventory: replace the latest batch with one >1.5 s old.
  fs.writeFileSync(path.join(session,'raw.jsonl'),[4600,3600,2600,1600].map((age,i)=>JSON.stringify(batch(i+10,age))).join('\n')+'\n');
  fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify(status));
  // A separate instance loads the replaced stream rather than relying on append-only offsets.
  const stale=createServer({readerRoot:reader,dataRoot:path.join(dir,'stale-data'),importSaved:false});
  try {assert.equal(stale.frame().streaming,false);assert.equal(stale.frame().measurement.estimateMm,null);} finally {stale.close();}
 } finally {app.close();}
});
