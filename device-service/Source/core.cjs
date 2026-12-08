'use strict';
const crypto=require('node:crypto');
const ORDER=[
 'E2003A8B5B10A889C2DEAE5A','EA003A8B5B19E909C2DED35C','E2003A8B5B075AC9C2DE8923',
 'E2003A8B5B075BC9C2DE8927','E2003A8B5B067349C2DE8585','E2003A8B5B11CA49C2DEB2E1','E2003A8B5B119489C2DEB20A'];
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,20);
const clamp=(v,lo=1e-6,hi=1-1e-6)=>Math.max(lo,Math.min(hi,v));
const mask=count=>ORDER.map((_,i)=>i>=7-count);
const finite=v=>typeof v==='number'&&Number.isFinite(v);
function countValue(value){if(!Number.isInteger(value)||value<0||value>6)throw Error('Covered count must be an integer from 0 to 6.');return value;}
function fingerprint(identity){
 const i=identity.Identity||identity;
 const settings=i.effective_settings||{};
 return hash({model:i.model,serial:settings['/reader/version/serial'],firmware:i.firmware,region:i.region,power:settings['/reader/radio/readPower'],port:i.operator_requested_antenna_port,api:i.assembly_identity,apiSha:i.assembly_sha256,session:settings['/reader/gen2/session'],target:settings['/reader/gen2/target'],encoding:settings['/reader/gen2/tagEncoding'],blf:settings['/reader/gen2/BLF'],tari:settings['/reader/gen2/tari'],hopTime:settings['/reader/region/hopTime'],inventoryPolicy:i.inventory_policy});
}
function validateGeometry(input){
 const unit=input.unit;if(!['in','mm'].includes(unit))throw Error('Choose inches or millimetres.');
 if(!Array.isArray(input.positions)||input.positions.length!==7)throw Error('Provide seven top-to-bottom slots; leave unmeasured centres blank.');
 const factor=unit==='in'?25.4:1;
 const positionsMm=input.positions.map(value=>{
  if(value==null||value==='')return null;
  const result=Number(value)*factor;
  if(!finite(result)||result< -100||result>350)throw Error('Known sticker centres must be between -100 and 350 mm from wrist zero.');
  return Math.round(result*10000)/10000;
 });
 const known=positionsMm.filter(finite);if(known.length<2)throw Error('Enter at least two actual neighbouring centre distances.');
 if(known.some((v,i)=>i&&known[i-1]<=v))throw Error('Known distances must decrease from the top sticker toward the wrist.');
 const offsetMm=Number(input.offset)*factor;
 if(!finite(offsetMm)||Math.abs(offsetMm)>100)throw Error('Check the fingertip-stop to copper-edge offset.');
 if(typeof input.confirmed!=='boolean')throw Error('Confirm whether these are the actual installed distances.');
 const value={positionsMm,offsetMm,confirmed:input.confirmed,source:String(input.source||'operator entry').slice(0,200),unitEntered:unit,order:ORDER,knownTags:positionsMm.flatMap((v,i)=>finite(v)?[i+1]:[])};
 return {...value,id:hash(value)};
}
function normalizeBatch(input,frequency,expectedPort){
 if(input.Kind!=='batch'||!finite(Number(input.Arrival)))throw Error('Invalid inventory batch.');
 const reports=input.Batch||[];
 for(const r of reports)if(r.Metadata?.antenna_raw!=null&&Number(r.Metadata.antenna_raw)!==expectedPort)throw Error('Reader report came from a different antenna port.');
 const present=ORDER.map(epc=>reports.some(r=>r.Epc===epc));
 const sourceTimes=reports.map(r=>Date.parse(r.Metadata?.source_time_iso)).filter(Number.isFinite);
 const direct=Date.parse(input.HostUtc);
 const hostUtc=Number.isFinite(direct)?direct:sourceTimes.length?Math.max(...sourceTimes):null;
 return {id:Number(input.BatchId)||Number(input.Sequence),tick:Number(input.Arrival),start:Number(input.BatchStart),frequency,
  hostUtc,hostTimeExact:Number.isFinite(direct),present,rssi:ORDER.map(epc=>{const report=reports.find(r=>r.Epc===epc);return finite(report?.Metadata?.rssi_raw)?report.Metadata.rssi_raw:null;}),raw:input};
}
function preview(batches,min=0,max=6){
 if(batches.length<2)return {valid:false,count:null,reason:'Collecting fresh batches',method:'preview'};
 const visible=ORDER.map((_,i)=>batches.some(b=>b.present[i]));
 const cut=visible.indexOf(false),count=cut<0?0:7-cut;
 if(!visible[0])return {valid:false,count:null,visible,reason:'Reception-check tag 1 is missing',method:'preview'};
 if(cut>=0&&visible.slice(cut).some(Boolean))return {valid:false,count:null,visible,reason:'A gap appears inside the row',method:'preview'};
 if(count<min||count>max)return {valid:false,count:null,visible,reason:'Pattern is outside the configured slider travel',method:'preview'};
 return {valid:true,count,visible,reason:'Observed pattern; cover calibration is not complete',confidence:null,method:'preview'};
}
function fitModel(minimum,maximum){
 if(!minimum||!maximum)return {ready:false,reason:'Record both normal assembled end stops. The saved P4 endpoint is retained.'};
 const min=countValue(minimum.count),max=countValue(maximum.count);
 if(min>=max)return {ready:false,reason:'The two recordings have the same or reversed position. Different lengths need two distinct reachable stops.'};
 if(minimum.fingerprint!==maximum.fingerprint)return {ready:false,reason:'Reader settings differ between endpoint recordings.'};
 if(minimum.layoutId!==maximum.layoutId)return {ready:false,reason:'Physical layout differs between endpoint recordings.'};
 if(minimum.batches.length<12||maximum.batches.length<12)return {ready:false,reason:'An endpoint has too few actual inventory batches.'};
 const minMask=mask(min),maxMask=mask(max),fits=[];
 for(let i=0;i<7;i++){
  const n=minimum.batches.length,m=maximum.batches.length;
  const openReads=minimum.batches.filter(b=>b.present[i]).length,hiddenReads=maximum.batches.filter(b=>b.present[i]).length;
  const openRate=openReads/n,hiddenRate=hiddenReads/m;
  const fixedOpen=!maxMask[i],fixedCovered=minMask[i];
  if(fixedOpen&&(openRate<.9||hiddenRate<.9))return {ready:false,reason:`Tag ${i+1} must remain exposed at both stops but reception is weak.`};
  if(fixedCovered&&(openRate>.3||hiddenRate>.3))return {ready:false,reason:`Tag ${i+1} should remain under copper but reports too often.`};
  if(!fixedOpen&&!fixedCovered&&(openRate<.9||hiddenRate>.3||openRate-hiddenRate<.6))return {ready:false,reason:`Tag ${i+1} lacks reliable contrast between the two stops.`};
  fits.push({fixedOpen,fixedCovered,openProbability:(openReads+.5)/(n+1),coveredProbability:(hiddenReads+.5)/(m+1),openRate,hiddenRate});
 }
 return {ready:true,min,max,fits,fingerprint:minimum.fingerprint,layoutId:minimum.layoutId,id:hash({minimum:minimum.id,maximum:maximum.id}),reason:'Endpoint contrast passed'};
}
function classify(model,batches){
 if(!model.ready)return preview(batches,0,6);
 if(batches.length<2)return {valid:false,count:null,method:'calibrated',reason:'Collecting fresh batches'};
 const covered=[];
 for(let i=0;i<7;i++){
  const f=model.fits[i],read=batches.some(b=>b.present[i]);
  if(f.fixedOpen&&!read)return {valid:false,count:null,method:'calibrated',reason:`Expected exposed tag ${i+1} is missing`};
  if(f.fixedCovered&&read)return {valid:false,count:null,method:'calibrated',reason:`Tag ${i+1} reported outside the calibrated travel`};
  if(f.fixedOpen){covered.push(0);continue;}if(f.fixedCovered){covered.push(1);continue;}
  let logOdds=0;
  for(const batch of batches){const c=batch.present[i]?f.coveredProbability:1-f.coveredProbability,v=batch.present[i]?f.openProbability:1-f.openProbability;logOdds+=Math.log(clamp(c)/clamp(v));}
  covered.push(1/(1+Math.exp(Math.max(-700,Math.min(700,-logOdds)))));
 }
 const weights=[];
 for(let count=model.min;count<=model.max;count++){
  const expected=mask(count);let probability=1;
  for(let i=0;i<7;i++)if(!model.fits[i].fixedOpen&&!model.fits[i].fixedCovered)probability*=expected[i]?covered[i]:1-covered[i];
  weights.push(probability);
 }
 const validMass=weights.reduce((a,b)=>a+b,0),best=Math.max(...weights),confidence=validMass?best/validMass:0;
 if(validMass<.55||confidence<.85)return {valid:false,count:null,covered,confidence,validMass,method:'calibrated',reason:'Boundary evidence is ambiguous or has a gap'};
 return {valid:true,count:model.min+weights.indexOf(best),covered,confidence,validMass,method:'calibrated',reason:'Calibrated pattern matched'};
}
function bracket(geometry,count){
 if(!geometry?.confirmed||!Number.isInteger(count)||count<=0||count>=7)return null;
 const cut=7-count;if(!finite(geometry.positionsMm[cut])||!finite(geometry.positionsMm[cut-1]))return null;
 const lowMm=geometry.positionsMm[cut]+geometry.offsetMm,highMm=geometry.positionsMm[cut-1]+geometry.offsetMm;
 if(!finite(lowMm)||!finite(highMm)||lowMm<=0||highMm<=lowMm)return null;
 const estimateMm=Math.round((lowMm+highMm)/2);
 return {lowMm,highMm,estimateMm,inches:estimateMm/25.4,lowIn:lowMm/25.4,highIn:highMm/25.4};
}
function validateEstimateProfile(input,model){
 if(!model.ready)throw Error('Record two usable RF endpoints before teaching length estimates.');
 if(!Array.isArray(input.points)||!input.points.length)throw Error('Provide at least one ruler-taught position.');
 const seen=new Set(),points=input.points.map(p=>{const count=countValue(p.count),lengthMm=Number(p.lengthMm);if(seen.has(count))throw Error('Each covered count must occur once.');seen.add(count);if(count<model.min||count>model.max)throw Error('The taught position is outside the RF calibration.');if(!finite(lengthMm)||lengthMm<=0||lengthMm>300)throw Error('Taught lengths must be between 0 and 300 mm.');return {count,lengthMm,source:String(p.source||'Operator ruler reading').slice(0,240)};}).sort((a,b)=>a.count-b.count);
 if(points.some((p,i)=>i&&points[i-1].lengthMm>=p.lengthMm))throw Error('Lengths must increase as more wrist-side tags are covered.');
 const value={schema:'handprint-taught-estimates-v1',points,calibrationId:model.id,fingerprint:model.fingerprint,validationStatus:'not_validated',assumptions:String(input.assumptions||'').slice(0,500)};
 if(input.scaleMode!=null){if(input.scaleMode!=='linear_tag_bands'||points.length<2)throw Error('A slider scale requires at least two saved length anchors.');value.scaleMode=input.scaleMode;}
 return {...value,id:hash(value),enabled:input.enabled===true};
}
function approximateScale(profile){
 if(!profile?.enabled||profile.scaleMode!=='linear_tag_bands'||profile.points?.length<2)return null;
 const points=[...profile.points].sort((a,b)=>a.count-b.count);
 if(points.some((p,i)=>!Number.isInteger(p.count)||!finite(p.lengthMm)||(i&&(p.count<=points[i-1].count||p.lengthMm<=points[i-1].lengthMm))))return null;
 function predict(count){let i=points.findIndex(p=>p.count>=count);if(i<0)i=points.length-1;else if(i<1)i=1;const a=points[i-1],b=points[i];return a.lengthMm+(count-a.count)*(b.lengthMm-a.lengthMm)/(b.count-a.count);}
 // One reporting tag must remain exposed. These are model bands, not accuracy/confidence intervals.
 const bands=Array.from({length:6},(_,i)=>{const count=i+1,mm=predict(count),lo=(predict(count-1)+mm)/2,hi=(mm+predict(count+1))/2;return {count,exposed:7-count,estimateMm:Math.round(mm),approximateBandMm:[Math.round(lo*10)/10,Math.round(hi*10)/10],extrapolated:count<points[0].count||count>points.at(-1).count};}).filter(b=>b.approximateBandMm[0]>0&&b.approximateBandMm[1]<=300);
 return {method:'linear_tag_scale',bands,anchorCounts:points.map(p=>p.count),assumption:'Approximately uniform distance per tag step, derived from the saved ruler positions. Additional bands are extrapolations; accuracy has not been validated.'};
}
function classifyScale(batches){
 if(batches.length<4)return {valid:false,count:null,method:'observed_prefix',reason:'Collecting four fresh tag batches'};
 const rates=ORDER.map((_,i)=>batches.filter(b=>b.present[i]).length/batches.length);
 if(rates[0]<.75)return {valid:false,count:null,method:'observed_prefix',reason:'Top reception-check tag is missing or weak'};
 if(rates.some(r=>r>.25&&r<.75))return {valid:false,count:null,method:'observed_prefix',reason:'A sticker is changing state; hold the slider still'};
 const visible=rates.map(r=>r>=.75),cut=visible.indexOf(false),count=cut<0?0:7-cut;
 if(cut>=0&&visible.slice(cut).some(Boolean))return {valid:false,count:null,method:'observed_prefix',reason:'A gap appears inside the tag row'};
 if(count<1||count>6)return {valid:false,count:null,method:'observed_prefix',reason:'Move the slider into the tag scale; keep the top tag uncovered'};
 return {valid:true,count,visible,method:'observed_prefix',confidence:null,reason:'Stable ordered tag pattern; slider-scale approximation'};
}
function measurementState({streaming,decision,model,geometry,stableMs,checkedCounts,fingerprint:currentFingerprint,estimateProfile}){
 if(!streaming)return {status:'paused',reason:'No fresh reader data',estimateMm:null};
 if(!model.ready)return {status:'setup',reason:model.reason,estimateMm:null};
 if(model.fingerprint!==currentFingerprint)return {status:'setup',reason:'Reader settings changed; repeat endpoint calibration',estimateMm:null};
 if(estimateProfile?.enabled){
  if(estimateProfile.calibrationId!==model.id||estimateProfile.fingerprint!==currentFingerprint)return {status:'setup',reason:'The RF calibration changed; recheck the taught length positions',estimateMm:null};
  if(!decision.valid)return {status:'uncertain',reason:decision.reason,estimateMm:null};
  const scale=approximateScale(estimateProfile);
  if(scale){
   const band=scale.bands.find(b=>b.count===decision.count);
   if(!band)return {status:'out_of_range',reason:'This position is outside the approximate slider scale',estimateMm:null};
   if(stableMs<750)return {status:'settling',reason:'Hold the slider still briefly',estimateMm:null};
   return {status:'estimate',reason:band.extrapolated?'Approximate length extrapolated from the saved slider anchors':'Approximate length from the saved slider scale',estimateMm:band.estimateMm,inches:band.estimateMm/25.4,unit:'mm',calibrationId:model.id,estimateProfileId:estimateProfile.id,geometryId:null,measurementSource:'linear_tag_scale',validationStatus:'not_validated',accuracyMm:null,lowMm:null,highMm:null,approximateBandMm:band.approximateBandMm,extrapolated:band.extrapolated};
  }
  const point=estimateProfile.points.find(p=>p.count===decision.count);
  if(!point)return {status:'out_of_range',reason:'This tag pattern has no taught length estimate',estimateMm:null};
  if(stableMs<750)return {status:'settling',reason:'Hold the slider still briefly',estimateMm:null};
  return {status:'estimate',reason:'Ruler-taught position estimate; accuracy has not been validated',estimateMm:point.lengthMm,inches:point.lengthMm/25.4,unit:'mm',calibrationId:model.id,estimateProfileId:estimateProfile.id,geometryId:null,measurementSource:'operator_taught_position',validationStatus:'not_validated',accuracyMm:null,lowMm:null,highMm:null};
 }
 if(!geometry?.confirmed)return {status:'geometry',reason:'Confirm the installed sticker-centre distances and copper offset',estimateMm:null};
 if(!decision.valid)return {status:'uncertain',reason:decision.reason,estimateMm:null};
 const range=bracket(geometry,decision.count);
 if(!range){const cut=7-decision.count;if(cut>0&&cut<7&&(!finite(geometry.positionsMm[cut])||!finite(geometry.positionsMm[cut-1])))return {status:'geometry',reason:`Enter actual centre distances for Tags ${cut} and ${cut+1} to measure this position`,estimateMm:null};return {status:'out_of_range',reason:'The stop is outside the measured station brackets',estimateMm:null};}
 if(!checkedCounts.includes(decision.count))return {status:'verify',reason:`Check a separate placement at P${decision.count} before capturing a hand length`,estimateMm:null,previewRange:range};
 if(stableMs<750)return {status:'settling',reason:'Hold the slider still briefly',estimateMm:null};
 return {status:'ready',reason:'Approximate station bracket; compare with a ruler',...range,unit:'mm',geometryId:geometry.id,calibrationId:model.id};
}
function stats(trials,calibrationId,geometryId){
 const labelled=trials.filter(t=>t.kind==='pattern'&&t.calibrationId===calibrationId);
 const matches=labelled.filter(t=>t.match),uncertain=labelled.filter(t=>t.predictedCount===null).length;
 const measured=trials.filter(t=>t.kind==='measurement'&&t.geometryId===geometryId&&t.calibrationId===calibrationId&&finite(t.referenceMm)&&finite(t.estimateMm));
 const errors=measured.map(t=>t.estimateMm-t.referenceMm);
 return {patternTrials:labelled.length,patternMatches:matches.length,patternAccuracy:labelled.length?matches.length/labelled.length:null,uncertain,
  testedCounts:[...new Set(labelled.map(t=>t.expectedCount))].sort((a,b)=>a-b),checkedCounts:[...new Set(matches.map(t=>t.expectedCount))].sort((a,b)=>a-b),
  rulerComparisons:errors.length,maeMm:errors.length?errors.reduce((s,e)=>s+Math.abs(e),0)/errors.length:null,
  rmseMm:errors.length?Math.sqrt(errors.reduce((s,e)=>s+e*e,0)/errors.length):null,
  intervalHits:measured.filter(t=>t.referenceMm>=t.lowMm&&t.referenceMm<=t.highMm).length};
}
function correctedTrials(records){
 const corrections=new Map(records.filter(r=>r.kind==='label_correction').map(r=>[r.targetUtc,r]));
 return records.filter(r=>r.kind!=='label_correction').map(r=>{
  const correction=corrections.get(r.utc);if(r.kind!=='pattern'||!correction)return r;
  return {...r,originalExpectedCount:r.expectedCount,expectedCount:correction.expectedCount,match:r.predictedCount!==null&&r.predictedCount===correction.expectedCount,labelCorrectedUtc:correction.utc,labelCorrectionReason:correction.reason};
 });
}
function csv(records){
 const columns=['kind','utc','participant','expectedCount','predictedCount','match','estimateMm','inches','lowMm','highMm','referenceMm','errorMm','method','calibrationId','geometryId','sessionId','originalExpectedCount','labelCorrectedUtc','labelCorrectionReason','estimateProfileId','measurementSource','validationStatus','approximateBandMm','extrapolated'];
 const escape=value=>{let s=value==null?'':String(value);if(typeof value==='string'&&/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
 return [columns,...records.map(row=>columns.map(key=>row[key]))].map(row=>row.map(escape).join(',')).join('\r\n');
}
module.exports={ORDER,hash,mask,clamp,finite,countValue,fingerprint,validateGeometry,validateEstimateProfile,normalizeBatch,preview,fitModel,classify,bracket,measurementState,stats,correctedTrials,csv,approximateScale,classifyScale};
