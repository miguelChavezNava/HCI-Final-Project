'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createServer}=require('../Source/server.cjs'),C=require('../Source/core.cjs');
test('isolated HTTP workflow checks geometry, trials, measurements, RF guards and export',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'handprint-test-')),reader=path.join(dir,'reader'),session=path.join(reader,'CurrentBoard','sessions','20990101-test');fs.mkdirSync(session,{recursive:true});
 const identity={Frequency:1000,Identity:{model:'test',operator_requested_antenna_port:2,effective_settings:{}}};fs.writeFileSync(path.join(session,'reader.json'),JSON.stringify(identity));fs.writeFileSync(path.join(session,'raw.jsonl'),'');
 const endpoint=count=>({id:'e'+count,count,batches:Array.from({length:20},()=>({present:C.mask(count).map(x=>!x)})),fingerprint:C.fingerprint(identity),layoutId:'test'});
 const data=path.join(dir,'data');fs.mkdirSync(data);fs.writeFileSync(path.join(data,'state.json'),JSON.stringify({minimum:endpoint(0),maximum:endpoint(4),geometry:null,layoutId:'test',importAttempted:true}));
 const app=createServer({readerRoot:reader,dataRoot:data,importSaved:false});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+app.server.address().port;let sequence=0;
 const post=async(route,body,origin)=>{const response=await fetch(base+'/api/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});return {status:response.status,value:await response.json()};};
 function feed(count,rf=true){const now=Date.now();fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify({UpdatedUtc:new Date(now).toISOString(),TemperatureC:40,TemperatureAgeSeconds:0,RfActive:rf,Finished:!rf,Status:'fixture'}));for(let k=0;k<2;k++){const raw={Kind:'batch',Arrival:++sequence,BatchStart:sequence-1,BatchId:sequence,HostUtc:new Date(now-250+k*250).toISOString(),Batch:C.ORDER.filter((_,i)=>!C.mask(count)[i]).map(Epc=>({Epc,Metadata:{antenna_raw:2,rssi_raw:-50}}))};fs.appendFileSync(path.join(session,'raw.jsonl'),JSON.stringify(raw)+'\n');}app.tick();}
 try{
  feed(4);assert.equal(app.frame().decision.count,4);assert.equal(app.frame().measurement.status,'geometry');
  assert.equal((await post('capture',{})).status,400);assert.equal((await post('reader',{command:'connect'},'https://foreign.example')).status,400);
  const g=await post('geometry',{unit:'mm',positions:[260,234.6,209.2,183.8,158.4,133,107.6],offset:0,confirmed:true});assert.equal(g.status,200);
  feed(4);assert.equal(app.frame().measurement.status,'verify');assert.equal((await post('trial',{expectedCount:4})).value.match,true);
  await new Promise(r=>setTimeout(r,800));feed(4);assert.equal(app.frame().measurement.status,'ready');
  const result=await post('capture',{participant:'P_TEST',reference:7.7,unit:'in'});assert.equal(result.status,200);assert.equal(result.value.estimateMm,197);assert.ok(Math.abs(result.value.referenceMm-195.58)<1e-9);
  assert.equal((await post('skip',{participant:'P_SKIP'})).value.estimateMm,null);
  const exportText=await (await fetch(base+'/api/export.csv')).text();assert.match(exportText,/P_TEST/);assert.match(exportText,/P_SKIP/);
  const taught=await post('estimate-profile',{enabled:true,points:[{count:4,lengthMm:135,source:'isolated fixture'}]});assert.equal(taught.status,200);feed(4);assert.equal(app.frame().measurement.status,'estimate');assert.equal(app.frame().measurement.estimateMm,135);
  const estimated=await post('capture',{participant:'P_ESTIMATE',reference:135,unit:'mm'});assert.equal(estimated.status,200);assert.equal(estimated.value.kind,'estimate');assert.equal(estimated.value.validationStatus,'not_validated');assert.equal(app.frame().score.rulerComparisons,1);
  const endpointValue=await (await fetch(base+'/api/measurement')).json();assert.equal(endpointValue.status,'estimate');assert.equal(endpointValue.integrationEnabled,false);
  assert.equal((await post('estimate-mode',{enabled:false})).status,200);assert.equal(app.frame().measurement.status,'ready');
  assert.equal((await post('reader',{command:'pause'})).status,202);assert.equal(JSON.parse(fs.readFileSync(path.join(reader,'CurrentBoard','reader-control.json'))).Command,'pause');
  feed(4);const statusFile=path.join(session,'reader-status.json');const savedStatus=fs.readFileSync(statusFile);fs.unlinkSync(statusFile);assert.equal(app.frame().streaming,true);fs.writeFileSync(statusFile,savedStatus);
  feed(4,false);assert.equal(app.frame().measurement.estimateMm,null);assert.equal(app.frame().streaming,false);
  feed(4);const status=JSON.parse(fs.readFileSync(path.join(session,'reader-status.json')));status.TemperatureC=70;fs.writeFileSync(path.join(session,'reader-status.json'),JSON.stringify(status));assert.equal(app.frame().measurement.estimateMm,null);
 }finally{app.close();}
});
