'use strict';
const $=id=>document.getElementById(id),guest=document.body.dataset.view==='guest';let frame=null,geometryLoaded=false,loadedGeometryId=null,stopsLoaded=false,messageUntil=0,entryUnit='in';
const text=(id,value)=>{if($(id))$(id).textContent=value;};
const fmt=(v,n=1)=>Number.isFinite(v)?v.toFixed(n):'—';
function tell(message){text('message',message);messageUntil=Date.now()+7000;}
async function post(route,body){try{const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok)throw Error(data.error);return data;}catch(error){tell(error.message);throw error;}}
function draw(f){frame=f;const m=f.measurement;
 const hasValue=['ready','estimate'].includes(m.status);
 text('size',hasValue?(m.status==='estimate'?'≈ ':'')+fmt(m.inches,2)+' in':({geometry:'Confirm geometry',verify:'Check this position',paused:'Reader paused',settling:'Hold still…',out_of_range:'Outside learned range',uncertain:'Try holding still',setup:'Setup needed'}[m.status]||'Waiting'));
 text('sizeDetail',m.status==='estimate'?`≈ ${m.estimateMm} mm · ${m.approximateBandMm?'approximate tag band '+m.approximateBandMm.join('–')+' mm; ':''}accuracy not tested`:m.status==='ready'?`${m.estimateMm} mm · station interval ${fmt(m.lowIn,2)}–${fmt(m.highIn,2)} in (${fmt(m.lowMm)}–${fmt(m.highMm)} mm)`:m.reason);
 text('measureStatus',m.status==='estimate'?'Setup estimate · unvalidated':m.status==='ready'?'Approximate · checked position':m.status==='verify'?'Independent check needed':'No length captured');
 if(guest)return;
 text('pattern',f.decision.valid?`P${f.decision.count} · ${f.decision.count} covered`:'—');
 text('patternReason',f.decision.valid?`${f.decision.method==='preview'?'Quick preview':'Calibrated pattern'} · stable ${(f.stableMs/1000).toFixed(1)} s`:f.decision.reason);
 $('dots').replaceChildren(...f.tags.map(t=>{const e=document.createElement('span');e.className='dot'+(t.visible?' on':'');e.textContent=t.number;e.title=`Tag ${t.number}: ${t.meaning}`;return e;}));
 text('rf',f.streaming?'RF scanning':'RF paused / waiting');text('temp',`${f.streaming?'Temperature':'Last reported temperature'} ${fmt(f.thermal.temperatureC,0)}°C · sensor age ${fmt(f.thermal.ageMs==null?null:f.thermal.ageMs/1000)} s`);
 text('feed',`Feed age ${fmt(f.feedAgeMs,0)} ms · batch cadence ${fmt(f.batchCadenceMs,0)} ms`);text('readerMessage',f.readerMessage);
 $('tags').replaceChildren(...f.tags.map(t=>{const tr=document.createElement('tr');for(const value of [`${t.number} · ${t.suffix}`,t.meaning,t.rssi==null?'—':t.rssi+' dBm',`${t.reports}/${t.batches} batches`]){const td=document.createElement('td');td.textContent=value;tr.append(td);}tr.title=t.epc;return tr;}));
 const s=f.score;text('score',`${s.patternTrials?`${s.patternMatches}/${s.patternTrials} pattern checks matched (${fmt(s.patternAccuracy*100,0)}%)`:'No independent checks yet.'}${s.rulerComparisons?` · ${s.rulerComparisons} ruler comparisons · mean absolute error ${fmt(s.maeMm)} mm`:''}`);
 text('coverage',`Current ${f.model.ready?'calibration':'preview'} only. Tested: ${s.testedCounts.map(c=>'P'+c).join(', ')||'none'}. Checked: ${s.checkedCounts.map(c=>'P'+c).join(', ')||'none'}. ${s.rulerComparisons?`Ruler inside interval: ${s.intervalHits}/${s.rulerComparisons}.`:''} A few checks do not establish accuracy for every user.`);
 text('calibrationStatus',f.model.ready?`Endpoint model ready · reachable P${f.model.min}–P${f.model.max}`:f.model.reason);
 text('minSaved',f.endpoints.minimum?`Saved P${f.endpoints.minimum.count} · ${f.endpoints.minimum.batches} actual batches`:'Not recorded yet');text('maxSaved',f.endpoints.maximum?`Saved P${f.endpoints.maximum.count} · ${f.endpoints.maximum.batches} actual batches · ${f.endpoints.maximum.source}`:'Not recorded yet');
 if(!stopsLoaded){if(f.endpoints.minimum)$('minCount').value=f.endpoints.minimum.count;if(f.endpoints.maximum)$('maxCount').value=f.endpoints.maximum.count;stopsLoaded=true;}
 text('recording',f.capture?`Recording ${f.capture.kind} stop · ${f.capture.secondsLeft.toFixed(1)} s left · ${f.capture.batches} batches`:f.problem||'');
 for(const id of ['minimum','maximum'])$(id).disabled=!f.streaming||!!f.capture;
 $('captureHand').disabled=!hasValue;$('captureHand').textContent=m.status==='estimate'?'Save estimate':'Save measurement';$('trial').disabled=!f.streaming;
 $('estimatePanel').hidden=!f.estimateProfile;
 if(f.estimateProfile){$('estimateEnabled').checked=f.estimateProfile.enabled;text('estimateSummary',f.estimateScale?f.estimateScale.bands.map(p=>`${p.exposed} exposed → about ${p.estimateMm} mm`).join(' · '):f.estimateProfile.points.map(p=>`P${p.count} → about ${p.lengthMm} mm (${fmt(p.lengthMm/25.4,2)} in)`).join(' · '));text('estimateAssumptions',f.estimateProfile.assumptions);}
 if(f.geometry&&(!geometryLoaded||loadedGeometryId!==f.geometry.id)){entryUnit=f.geometry.unitEntered;$('geometryUnit').value=entryUnit;const factor=entryUnit==='in'?25.4:1;f.geometry.positionsMm.forEach((v,i)=>$('g'+i).value=v==null?'':(v/factor).toFixed(3));$('offset').value=(f.geometry.offsetMm/factor).toFixed(3);$('geometryConfirmed').checked=f.geometry.confirmed;geometryLoaded=true;loadedGeometryId=f.geometry.id;}
 text('geometrySaved',f.geometry?`${f.geometry.confirmed?'Confirmed':'Draft'} geometry saved · ${f.geometry.id}`:'No installed geometry saved yet.');
 $('trials').replaceChildren(...f.trials.map(t=>{const tr=document.createElement('tr');for(const value of [new Date(t.utc).toLocaleTimeString(),t.participant||'—',t.kind,t.kind==='pattern'?`P${t.expectedCount} / ${t.predictedCount==null?'uncertain':'P'+t.predictedCount}${t.match?' ✓':' ✕'}`:t.predictedCount==null?'—':'P'+t.predictedCount,t.estimateMm==null?'—':`${fmt(t.inches,2)} in / ${t.estimateMm} mm`,t.errorMm==null?'—':fmt(t.errorMm)+' mm']){const td=document.createElement('td');td.textContent=value;tr.append(td);}return tr;}));
 if(Date.now()>messageUntil)text('message',f.command?.Accepted===false?f.command.Message:'');
}
if(!guest){
 $('positions').replaceChildren(...Array.from({length:7},(_,i)=>{const label=document.createElement('label');label.textContent='Tag '+(i+1);const input=document.createElement('input');input.id='g'+i;input.type='number';input.step='0.01';input.min='0';label.append(input);return label;}));
 $('connect').onclick=()=>post('reader',{command:'connect'}).then(()=>tell('Reconnect requested. The reader window must stay open.')).catch(()=>{});
 $('estimateEnabled').onchange=()=>post('estimate-mode',{enabled:$('estimateEnabled').checked}).then(()=>tell('Estimate-mode preference saved.')).catch(()=>{});
 $('pause').onclick=()=>post('reader',{command:'pause'}).then(()=>tell('Pause requested; watch the RF status for confirmation.')).catch(()=>{});
 for(const kind of ['minimum','maximum'])$(kind).onclick=()=>post('endpoint',{kind,count:Number($(kind==='minimum'?'minCount':'maxCount').value),confirmed:$('positionConfirmed').checked}).then(()=>{tell('Hold the selected normal stop for six seconds.');$('positionConfirmed').checked=false;}).catch(()=>{});
 $('trial').onclick=()=>post('trial',{expectedCount:Number($('expected').value),participant:$('participant').value}).then(t=>tell(t.match?'Pattern check matched.':'Check saved: the detected pattern did not match the selected actual position.')).catch(()=>{});
 $('captureHand').onclick=()=>post('capture',{participant:$('participant').value,reference:$('reference').value,unit:$('referenceUnit').value}).then(()=>tell('Measurement saved locally.')).catch(()=>{});
 $('skip').onclick=()=>post('skip',{participant:$('participant').value}).then(()=>tell('Skipped. No length stored.')).catch(()=>{});
 $('geometryUnit').onchange=()=>{const next=$('geometryUnit').value,factor=entryUnit==='in'?25.4:1/25.4;if(next!==entryUnit){for(const id of [...Array.from({length:7},(_,i)=>'g'+i),'offset'])if($(id).value!=='')$(id).value=(Number($(id).value)*factor).toFixed(4);}entryUnit=next;$('geometryConfirmed').checked=false;};
 const draft=values=>{entryUnit='mm';$('geometryUnit').value='mm';values.forEach((v,i)=>$('g'+i).value=v);$('offset').value=0;$('geometryConfirmed').checked=false;geometryLoaded=true;tell('Draft loaded. Confirm only after checking it against this installed board.');};
 $('oldDraft').onclick=()=>draft([187.96,162.56,137.16,111.76,86.36,60.96,38.1]);$('drawingDraft').onclick=()=>draft([260,234.6,209.2,183.8,158.4,133,107.6]);
 $('saveGeometry').onclick=()=>post('geometry',{unit:$('geometryUnit').value,positions:Array.from({length:7},(_,i)=>$('g'+i).value),offset:$('offset').value,confirmed:$('geometryConfirmed').checked,source:'Facilitator installed geometry entry'}).then(()=>tell('Geometry saved.')).catch(()=>{});
}
const events=new EventSource('/api/events');events.onmessage=event=>draw(JSON.parse(event.data));events.onerror=()=>{text('size','Connection lost');text('sizeDetail','No current measurement. Reconnecting to the local dashboard…');text('pattern','—');text('rf','Feed disconnected');if($('captureHand'))$('captureHand').disabled=true;};
