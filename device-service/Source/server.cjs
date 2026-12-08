'use strict';
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const C=require('./core.cjs');
function read(file,fallback=null){try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{return fallback;}}
function atomic(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const temp=file+'.tmp';fs.writeFileSync(temp,JSON.stringify(value,null,2));fs.renameSync(temp,file);}
function lines(file){try{return fs.readFileSync(file,'utf8').split(/\r?\n/).filter(Boolean).map(x=>{try{return JSON.parse(x);}catch{return null;}}).filter(Boolean);}catch{return [];}}
function createServer(options={}){
 const root=path.resolve(__dirname,'..'),readerRoot=options.readerRoot||path.join(root,'Reader','bin','FastData'),dataRoot=options.dataRoot||path.join(root,'Data');
 const board=path.join(readerRoot,'CurrentBoard'),stateFile=path.join(dataRoot,'state.json'),trialFile=path.join(dataRoot,'trials.jsonl');
 fs.mkdirSync(dataRoot,{recursive:true});
 const state=read(stateFile,{geometry:null,minimum:null,maximum:null,layoutId:'acrylic-board-20261207-four-covered-travel',importAttempted:false});
 let records=lines(trialFile),trials=C.correctedTrials(records),current=null,batches=[],offset=0,carry='',scanAt=0,problem='',capture=null,stableKey='',stableAt=Date.now(),lastPush=0,lastFrameKey='',lastReaderStatus=null;
 const clients=new Set();
 const save=()=>atomic(stateFile,state);
 function append(trial){fs.appendFileSync(trialFile,JSON.stringify(trial)+'\n');records.push(trial);trials=C.correctedTrials(records);return trial;}
 function importEndpoint(){
  if(state.importAttempted)return;state.importAttempted=true;
  const id='a366b8a56f90435197d9ff4786c8c4b6',record=read(path.join(board,'captures',id+'.json'));
  if(record){const sessionDir=path.join(board,'sessions',record.SessionId),identity=read(path.join(sessionDir,'reader.json')),raw=lines(path.join(sessionDir,'raw.jsonl'));
   const mark=raw.find(r=>r.Kind==='capture_requested'&&r.Ticket?.Id===id);
   if(identity&&mark){const actual=raw.filter(r=>r.Kind==='batch'&&r.BatchStart>=mark.Start&&r.Arrival<=mark.Start+mark.Ticket.Seconds*identity.Frequency).map(r=>C.normalizeBatch(r,identity.Frequency,2));
    if(actual.length>=12){state.maximum={id,count:4,batches:actual,fingerprint:C.fingerprint(identity),layoutId:record.Setup.LayoutId,sessionId:record.SessionId,source:'Saved actual 15-second endpoint recording',utc:record.SavedUtc};state.layoutId=record.Setup.LayoutId;atomic(path.join(dataRoot,'endpoints',id+'.json'),state.maximum);}
   }
  }save();
 }
 if(options.importSaved!==false)importEndpoint();
 function discover(){
  const parent=path.join(board,'sessions');let candidates=[];
  try{candidates=fs.readdirSync(parent,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>({id:d.name,dir:path.join(parent,d.name)})).filter(s=>fs.existsSync(path.join(s.dir,'raw.jsonl'))).sort((a,b)=>a.id.localeCompare(b.id));}catch{}
  const next=candidates.at(-1);if(!next||next.id===current?.id)return;
  if(capture){problem='Endpoint recording cancelled because the reader session changed.';capture=null;}
  const identity=read(path.join(next.dir,'reader.json'));if(!identity)return;
  current={...next,identity,fingerprint:C.fingerprint(identity)};batches=[];offset=0;carry='';stableKey='';problem='';lastReaderStatus=null;
 }
 function ingest(){
  if(!current)return;const file=path.join(current.dir,'raw.jsonl');let size;
  try{size=fs.statSync(file).size;}catch{return;}if(size<offset){offset=0;carry='';batches=[];}if(size===offset)return;
  const fd=fs.openSync(file,'r');try{const buf=Buffer.alloc(size-offset);fs.readSync(fd,buf,0,buf.length,offset);offset=size;carry+=buf.toString('utf8');}finally{fs.closeSync(fd);}
  const parts=carry.split('\n');carry=parts.pop();
  for(const line of parts){let raw;try{raw=JSON.parse(line);}catch{continue;}if(raw.Kind!=='batch')continue;
   try{const batch=C.normalizeBatch(raw,current.identity.Frequency,2);batches.push(batch);if(batches.length>200)batches.shift();
    if(capture&&batch.hostTimeExact&&batch.hostUtc>=capture.startsAt&&batch.hostUtc<=capture.endsAt)capture.batches.push(batch);
   }catch(error){problem=error.message;batches=[];capture=null;}
  }
 }
 function frame(){
  const now=Date.now(),updated=current?read(path.join(current.dir,'reader-status.json')):null,last=batches.at(-1);
  if(updated&&Number.isFinite(Date.parse(updated.UpdatedUtc)))lastReaderStatus=updated;
  const status=lastReaderStatus;
  const feedAge=last?.hostUtc==null?null:Math.max(0,now-last.hostUtc),statusAge=status?now-Date.parse(status.UpdatedUtc):Infinity;
  const temperatureAge=status?Number(status.TemperatureAgeSeconds)*1000+Math.max(0,statusAge):Infinity;
  const safeTemperature=C.finite(status?.TemperatureC)&&status.TemperatureC<70&&temperatureAge<8000;
  const streaming=!!(status?.RfActive&&!status.Finished&&statusAge>=-1000&&statusAge<2500&&safeTemperature&&last?.hostTimeExact&&last.hostUtc<=now+1000&&feedAge<1500);
  const model=C.fitModel(state.minimum,state.maximum),recent=batches.filter(b=>b.hostTimeExact&&now-b.hostUtc<1500).slice(-2);
  const settingsMatch=!model.ready||model.fingerprint===current?.fingerprint;
  const estimateScale=C.approximateScale(state.estimateProfile);
  // Four actual batches remain necessary. Allow the reader's 50% / warm 25%
  // duty cycle; the newest batch must still pass the 1.5 s streaming guard.
  const scaleBatches=batches.filter(b=>b.hostTimeExact&&now-b.hostUtc<4500).slice(-4);
  const decision=streaming&&settingsMatch?(estimateScale?C.classifyScale(scaleBatches):C.classify(model,recent)):{valid:false,count:null,method:model.ready?'calibrated':'preview',reason:settingsMatch?'Reader paused or data is stale':'Reader settings changed; repeat endpoints'};
  const key=JSON.stringify([current?.id,model.id,decision.valid,decision.count]);if(key!==stableKey){stableKey=key;stableAt=now;}
  const score=C.stats(trials,model.id||'preview',state.geometry?.id),stableMs=now-stableAt;
  const measurement=C.measurementState({streaming,decision,model,geometry:state.geometry,stableMs,checkedCounts:score.checkedCounts,fingerprint:current?.fingerprint,estimateProfile:state.estimateProfile});
  const window=batches.filter(b=>b.hostTimeExact&&now-b.hostUtc<5000);
  const visible=recent.length?C.ORDER.map((_,i)=>recent.some(b=>b.present[i])):C.ORDER.map(()=>false);
  const tags=C.ORDER.map((epc,i)=>({number:i+1,epc,suffix:epc.slice(-4),visible:streaming?visible[i]:null,
   rssi:window.toReversed().find(b=>b.rssi[i]!=null)?.rssi[i]??null,reports:window.filter(b=>b.present[i]).length,batches:window.length,
   meaning:!streaming?'No fresh data':visible[i]?'Reporting':model.ready?'Quiet / inferred covered':'Quiet; coverage unconfirmed'}));
  const gaps=recent.length===2?(recent[1].hostUtc-recent[0].hostUtc):null;
  return {controllerVersion:'handprint-controller-v3',utc:new Date(now).toISOString(),sessionId:current?.id||null,layoutId:state.layoutId,frameSequence:last?.id??0,streaming,feedAgeMs:feedAge,batchCadenceMs:gaps,hostTimeExact:!!last?.hostTimeExact,
   thermal:{temperatureC:status?.TemperatureC??null,ageMs:Number.isFinite(temperatureAge)?temperatureAge:null,
    sensorAgeMs:status&&C.finite(status.TemperatureAgeSeconds)?status.TemperatureAgeSeconds*1000:null,
    statusAgeMs:Number.isFinite(statusAge)?statusAge:null,
    rfActive:!!status?.RfActive,safe:safeTemperature,stopC:70,restartC:55,warningC:60},
   readerMessage:status?.Status||'Open the reader and click Reconnect',command:read(path.join(board,'reader-control-status.json')),tags,decision,stableMs,
   model:{ready:model.ready,id:model.id,min:model.min,max:model.max,reason:model.reason,fits:model.fits},geometry:state.geometry,estimateProfile:state.estimateProfile||null,estimateScale,
   endpoints:{minimum:state.minimum?{count:state.minimum.count,batches:state.minimum.batches.length,source:state.minimum.source}:null,maximum:state.maximum?{count:state.maximum.count,batches:state.maximum.batches.length,source:state.maximum.source}:null},
   capture:capture?{kind:capture.kind,count:capture.count,secondsLeft:Math.max(0,(capture.endsAt-now)/1000),batches:capture.batches.length}:null,
   measurement,score,trials:trials.slice(-15).reverse(),problem,integrationEnabled:false};
 }
 function finishCapture(){
  if(!capture)return;const f=frame(),now=Date.now();
  if(!f.streaming){problem=`Endpoint recording cancelled: ${f.readerMessage}; feed age ${f.feedAgeMs} ms; temperature age ${f.thermal.ageMs} ms.`;capture=null;return;}
  if(now<capture.endsAt)return;const done=capture;capture=null;
  if(done.batches.length<12){problem='Endpoint recording had too few actual inventory batches. Try again.';return;}
  const endpoint={...done,id:crypto.randomUUID(),utc:new Date().toISOString(),source:'Facilitator normal-stop recording',sessionId:current.id,fingerprint:current.fingerprint,layoutId:state.layoutId};
  delete endpoint.startsAt;delete endpoint.endsAt;delete endpoint.kind;
  state[done.kind]=endpoint;atomic(path.join(dataRoot,'endpoints',endpoint.id+'.json'),endpoint);save();problem='';
 }
 function tick(){try{const now=Date.now();if(now-scanAt>600){discover();scanAt=now;}ingest();finishCapture();
  if(now-lastPush>=100){const f=frame(),key=JSON.stringify(f);if(key!==lastFrameKey){const message='data: '+JSON.stringify(f)+'\n\n';for(const response of clients)if(!response.write(message)){response.end();clients.delete(response);}lastFrameKey=key;}lastPush=now;}
 }catch(error){problem=error.message;}}
 const timer=setInterval(tick,50);timer.unref();tick();
 function json(response,code,value){response.writeHead(code,{'content-type':'application/json','cache-control':'no-store'});response.end(JSON.stringify(value));}
 function trialBase(f,body){return {utc:new Date().toISOString(),participant:String(body.participant||'').slice(0,40),sessionId:f.sessionId,method:f.decision.method,calibrationId:f.model.id||'preview',geometryId:f.geometry?.id||null,batchIds:batches.slice(-2).map(b=>b.id)};}
 async function bodyOf(req){let body='';for await(const part of req){body+=part;if(body.length>131072)throw Error('Request too large.');}return JSON.parse(body||'{}');}
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  try{
   if(req.headers.host&&!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host)){json(res,403,{error:'Loopback access only'});return;}
   if(req.method==='GET'&&url.pathname==='/api/events'){res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache','connection':'keep-alive'});res.write('data: '+JSON.stringify(frame())+'\n\n');clients.add(res);req.on('close',()=>clients.delete(res));return;}
   if(req.method==='GET'&&['/api/frame','/api/measurement','/api/health'].includes(url.pathname)){const f=frame();json(res,200,url.pathname==='/api/measurement'?{...f.measurement,sessionId:f.sessionId,utc:f.utc,integrationEnabled:false}:f);return;}
   if(req.method==='GET'&&url.pathname==='/api/export.csv'){res.writeHead(200,{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="handprint-trials.csv"'});res.end('\uFEFF'+C.csv(trials));return;}
   if(req.method==='POST'){
    const origin=req.headers.origin;if(origin&&origin!==`http://${req.headers.host}`)throw Error('This control must be used from the local dashboard.');
    if(!req.headers['content-type']?.startsWith('application/json'))throw Error('Send JSON.');
    const body=await bodyOf(req),f=frame();
    if(url.pathname==='/api/reader'){
     if(!['pause','connect'].includes(body.command))throw Error('Unknown reader command.');
     const request={RequestId:crypto.randomUUID(),Command:body.command,RequestedUtc:new Date().toISOString(),ExpectedSessionId:body.command==='pause'?f.sessionId:null};
     atomic(path.join(board,'reader-control.json'),request);json(res,202,{queued:true,requestId:request.RequestId});return;
    }
    if(url.pathname==='/api/geometry'){state.geometry=C.validateGeometry(body);save();json(res,200,state.geometry);return;}
    if(url.pathname==='/api/estimate-profile'){state.estimateProfile=C.validateEstimateProfile(body,C.fitModel(state.minimum,state.maximum));save();json(res,200,state.estimateProfile);return;}
    if(url.pathname==='/api/estimate-mode'){if(!state.estimateProfile)throw Error('No ruler-taught estimate profile is saved.');if(typeof body.enabled!=='boolean')throw Error('Choose whether to enable estimate mode.');state.estimateProfile.enabled=body.enabled;save();json(res,200,{enabled:body.enabled});return;}
    if(url.pathname==='/api/endpoint'){
     if(!['minimum','maximum'].includes(body.kind))throw Error('Choose an endpoint.');if(capture)throw Error('An endpoint recording is already running.');
     const count=C.countValue(body.count);
     if(body.confirmed!==true)throw Error('Confirm the actual copper position before recording.');if(!f.streaming)throw Error('Reconnect and wait for fresh reader data first.');
     const now=Date.now();capture={kind:body.kind,count,batches:[],startsAt:now+1000,endsAt:now+16000};problem='';json(res,202,{recording:true});return;
    }
    if(url.pathname==='/api/trial'){
     if(!f.streaming)throw Error('No fresh reader data.');const expected=C.countValue(body.expectedCount);
     const trial=append({...trialBase(f,body),kind:'pattern',expectedCount:expected,predictedCount:f.decision.valid?f.decision.count:null,match:f.decision.valid&&f.decision.count===expected});json(res,200,trial);return;
    }
    if(url.pathname==='/api/correct-label'){
     if(!trials.some(t=>t.kind==='pattern'&&t.utc===body.targetUtc))throw Error('Select an existing pattern trial.');
     const expectedCount=C.countValue(body.expectedCount),reason=String(body.reason||'').trim().slice(0,240);if(!reason)throw Error('Give the reason for the label correction.');
     json(res,200,append({kind:'label_correction',utc:new Date().toISOString(),targetUtc:body.targetUtc,expectedCount,reason}));return;
    }
    if(url.pathname==='/api/capture'){
     if(!['ready','estimate'].includes(f.measurement.status))throw Error(f.measurement.reason);let referenceMm=null;
     if(body.reference!==''&&body.reference!=null){if(!['in','mm'].includes(body.unit))throw Error('Choose ruler units.');referenceMm=Number(body.reference)*(body.unit==='in'?25.4:1);if(!C.finite(referenceMm)||referenceMm<=0||referenceMm>300)throw Error('Check the ruler measurement.');}
     const m=f.measurement,trial=append({...trialBase(f,body),kind:m.status==='estimate'?'estimate':'measurement',predictedCount:f.decision.count,estimateMm:m.estimateMm,inches:m.inches,lowMm:m.lowMm,highMm:m.highMm,referenceMm,errorMm:referenceMm==null?null:m.estimateMm-referenceMm,geometryId:m.geometryId,estimateProfileId:m.estimateProfileId||null,measurementSource:m.measurementSource||'station_bracket',validationStatus:m.validationStatus||'position_checked',approximateBandMm:m.approximateBandMm||null,extrapolated:m.extrapolated===true});json(res,200,trial);return;
    }
    if(url.pathname==='/api/skip'){json(res,200,append({...trialBase(f,body),kind:'skipped',estimateMm:null,reason:String(body.reason||'Participant chose no measurement').slice(0,200)}));return;}
    json(res,404,{error:'Unknown endpoint'});return;
   }
   const pages={'/':'index.html','/facilitator':'index.html','/measure':'measure.html','/app.js':'app.js','/style.css':'style.css'};
   if(req.method==='GET'&&pages[url.pathname]){const file=path.join(root,'Public',pages[url.pathname]);res.writeHead(200,{'content-type':file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.css')?'text/css':'application/javascript','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"});fs.createReadStream(file).pipe(res);return;}
   json(res,404,{error:'Not found'});
  }catch(error){json(res,400,{error:error.message});}
 });
 return {server,frame,tick,close(){clearInterval(timer);for(const response of clients)response.end();server.close();}};
}
if(require.main===module){const app=createServer();app.server.listen(8767,'127.0.0.1',()=>console.log('HandPrint facilitator: http://127.0.0.1:8767/'));}
module.exports={createServer};
