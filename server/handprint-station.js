import crypto from "node:crypto";
const fail=(status,message)=>Object.assign(Error(message),{status});
const claimIdOk=value=>typeof value==="string"&&/^[a-f0-9-]{32,64}$/i.test(value);

// A QR claim identifies a new guest. RFID alone cannot detect a new person arriving.
export function createHandprintStation({feed,createPerson,clock=Date.now,automatic=false}={}){
  let enabled=false,sessionId=null,ticket=null,nextAt=0,lastClaimAt=0;
  const receipts=new Map();
  function clean(){for(const [key,value] of receipts)if(clock()>=value.expiresAt)receipts.delete(key);}
  function start(){if(enabled&&feed.snapshot().measurementSessionId===sessionId)return {enabled:true};enabled=true;sessionId=feed.arm().measurementSessionId;ticket=null;nextAt=0;return {enabled:true};}
  function suspend(){enabled=false;ticket=null;sessionId=null;}
  function snapshot(){
    clean();
    if(!enabled)return {enabled:false,status:"paused",estimate:null,ticket:null,validForMs:0};
    const now=clock();
    if(nextAt&&now<nextAt)return {enabled:true,status:"claimed",estimate:null,ticket:null,validForMs:0};
    if(nextAt){sessionId=feed.arm().measurementSessionId;nextAt=0;}
    const reading=feed.snapshot();
    if(reading.measurementSessionId!==sessionId){suspend();return {enabled:false,status:"paused",estimate:null,ticket:null,validForMs:0};}
    if(reading.status!=="ready"){
      // Keep a scannable check-in ticket during a brief fresh RF dip, without showing a number.
      // A claim still requires a NEW fresh, stable reading before anything is saved.
      if(!["uncertain","adjusting"].includes(reading.status)||ticket&&(ticket.context!==reading.sourceContextId||now>=ticket.expiresAt))ticket=null;
      return {enabled:true,status:reading.status,estimate:null,ticket:ticket?.token??null,validForMs:0,
        ticketValidForMs:ticket?Math.min(ticket.expiresAt-now,reading.sourceValidForMs):0};
    }
    const key=JSON.stringify([reading.sourceContextId,reading.estimateProfileId,reading.mode,reading.tagStates,reading.intervalMm,reading.approximateBandMm,reading.estimatedLengthMm,reading.tagBandMidpointMm,reading.extrapolated]);
    if(!ticket||ticket.key!==key||now>=ticket.expiresAt){ticket={token:crypto.randomBytes(24).toString("hex"),key,context:reading.sourceContextId,sessionId,expiresAt:now+120000};}
    ticket.readingId=reading.readingId;
    return {enabled:true,status:"ready",estimate:reading.estimatedLengthMm,simulatedWithinBand:reading.simulatedWithinBand,
      approximateBandMm:reading.approximateBandMm,extrapolated:reading.extrapolated,ticket:ticket.token,
      validForMs:Math.min(reading.validForMs,ticket.expiresAt-now),lastClaimAt};
  }
  function replay(key,claimId){clean();const old=receipts.get(key);if(!old)return null;if(old.claimId!==claimId)throw fail(409,"This code was already used. Scan the current code on the hand station.");return old.person;}
  function remember(key,claimId,person){receipts.set(key,{claimId,person,expiresAt:clock()+60000});if(receipts.size>300)receipts.delete(receipts.keys().next().value);return person;}
  function claim(token,claimId){
    if(!claimIdOk(claimId)||typeof token!=="string"||!/^[a-f0-9]{48}$/.test(token))throw fail(400,"Scan the current hand-station code.");
    const old=replay(token,claimId);if(old)return old;
    const state=snapshot();
    if(ticket?.token!==token)throw fail(409,"That reading changed or expired. Set the slider, then scan the current code.");
    if(state.status!=="ready")throw fail(425,"Waiting for a fresh, steady slider reading. Keep the slider still.");
    const measurement=feed.capture(ticket.readingId,ticket.sessionId);
    const person=createPerson(measurement); // Must persist successfully before the feed is consumed.
    feed.complete();remember(token,claimId,person);ticket=null;lastClaimAt=clock();nextAt=clock()+1500;
    return person;
  }
  function skip(claimId){if(!claimIdOk(claimId))throw fail(400,"Start a new check-in.");const key="skip:"+claimId;return replay(key,claimId)||remember(key,claimId,createPerson(null));}
  function tap(claimId){
    if(!claimIdOk(claimId))throw fail(400,"Open the hand check-in link again.");
    const key="tap:"+claimId,old=replay(key,claimId);if(old)return old;
    const state=snapshot();
    if(!state.enabled)throw fail(409,"The hand station is paused. Ask the facilitator to resume it.");
    if(state.status!=="ready"||!ticket)throw fail(425,"Waiting for a fresh, steady slider reading. Set the bar for your hand, lift your hand, and keep the slider still.");
    // Reuse the QR capture path, including its fresh-data and single-use checks.
    return remember(key,claimId,claim(ticket.token,claimId));
  }
  if(automatic)start();
  return {start,suspend,snapshot,claim,skip,tap};
}
