import {useEffect,useState} from "react";
import {AuthError,ReadingPendingError,request} from "./api";
import {qrDataUrl} from "./qr";
import "./HandprintStation.css";

type Station={enabled:boolean;status:string;estimate:number|null;ticket:string|null;validForMs:number;ticketValidForMs?:number;simulatedWithinBand?:boolean;approximateBandMm?:[number,number];device?:{autoConnectBlocked?:string|null;autoConnectWaiting?:string|null}};
const local=()=>["localhost","127.0.0.1","[::1]"].includes(window.location.hostname);

export function HandprintStation(){
 const [state,setState]=useState<Station|null>(null),[base,setBase]=useState(local()?"":window.location.origin),[error,setError]=useState(""),[locked,setLocked]=useState(false);
 const [restart,setRestart]=useState(0);
 useEffect(()=>{
  if(!local())return;
  let done=false,timer:ReturnType<typeof setTimeout>,controller:AbortController|null=null;
  async function refreshAddress(){
   controller=new AbortController();const timeout=setTimeout(()=>controller?.abort(),1500);
   try{const info=await request<{lanUrl:string|null}>("/api/info",{signal:controller.signal});if(!done)setBase(info.lanUrl||"");}
   catch{if(!done)setBase("");}
   finally{clearTimeout(timeout);if(!done)timer=setTimeout(refreshAddress,5000);}
  }
  void refreshAddress();
  return()=>{done=true;controller?.abort();clearTimeout(timer);};
 },[]);
 useEffect(()=>{
  let done=false,timer:ReturnType<typeof setTimeout>,expiry:ReturnType<typeof setTimeout>,controller:AbortController|null=null;
  async function poll(){
   if(done)return;controller=new AbortController();const timeout=setTimeout(()=>controller?.abort(),1200),began=performance.now();
   try{const value=await request<Station>("/api/station/state",{signal:controller.signal});if(done)return;
    clearTimeout(expiry);const age=performance.now()-began,remaining=(value.ticketValidForMs??value.validForMs)-age;
    setError("");setLocked(false);setState(value.ticket&&remaining<=0?null:value);
    if(value.ticket&&remaining>0)expiry=setTimeout(()=>setState(null),remaining);
   }catch(problem){if(!done){setState(null);setLocked(problem instanceof AuthError);setError(problem instanceof AuthError?"Sign in once on this display to open the hand station.":"Connecting to the hand station…");}}
   finally{clearTimeout(timeout);if(!done)timer=setTimeout(poll,250);}
  }
  void request("/api/station/start",{method:"POST",body:{}}).then(()=>{if(!done)void poll();}).catch(problem=>{if(!done){setLocked(problem instanceof AuthError);setError(problem instanceof AuthError?"Sign in once on this display to open the hand station.":"The station could not start. Try again.");}});
  const visibility=()=>{if(document.visibilityState==="hidden"){clearTimeout(expiry);setState(null);}};
  document.addEventListener("visibilitychange",visibility);
  return()=>{done=true;controller?.abort();clearTimeout(timer);clearTimeout(expiry);document.removeEventListener("visibilitychange",visibility);};
 },[restart]);
 const ready=state?.status==="ready"&&state.estimate!=null&&!!base;
 const link=state?.ticket&&base?`${base}/?station=${state.ticket}`:"";
 return <main className="hand-station"><header><a href="#/">SameHand</a><a className="station-admin" href="#/dev">Facilitator</a></header>
  <section className="station-intro"><p className="eyebrow">A LITTLE MEASURE OF YOU</p><h1>Find your SameHand.</h1><p>Rest either hand with your wrist at zero. Slide the bar gently to your middle fingertip, then lift your hand and scan.</p></section>
  <section className="station-live" aria-live="polite"><div><p className="field-label">YOUR HAND-SIZE ESTIMATE</p>
   <p className="station-number">{ready?`${(state.estimate!/25.4).toFixed(1)} in`:"One moment…"}</p>
   <p>{ready?`${state.estimate} mm · Ready to check in`:state?.status==="claimed"?"You’re checked in. Continue on your phone.":error||state?.status==="paused"&&"Station paused. Ask a facilitator."||state?.device?.autoConnectBlocked&&"The reader needs a facilitator’s attention."||state?.device?.autoConnectWaiting==="usb"&&"Connect the hand platform’s USB cable to begin."||"Preparing a fresh slider reading…"}</p>
   {ready&&<p className="station-disclosure">Prototype: a value is randomly assigned within the detected size range. It is an estimate, not an exact hand measurement.</p>}
   {locked&&<a className="dev-ghost-button" href="#/dev">Facilitator sign-in</a>}
   {!locked&&(error||state?.status==="paused")&&<button className="dev-ghost-button" onClick={()=>setRestart(n=>n+1)}>Resume station</button>}
  </div><div className="station-code">{link?<><img src={qrDataUrl(link)} alt="Scan to save this hand estimate and join SameHand"/><strong>Scan to join</strong><span>Then create your profile on your phone.</span></>:<div className="station-code-wait">{!base?"Connect this display and your phones to the same network.":"Your code appears when the slider reading is ready."}</div>}</div></section>
  <section className="station-inclusive"><div><h2>Everyone belongs here.</h2><p>No hand measurement needed. Scan this code to join, or ask a facilitator for support.</p></div>{base&&<img src={qrDataUrl(`${base}/?join=1`)} alt="Join SameHand without a hand measurement"/>}</section>
 </main>;
}

function randomClaimId(){const bytes=new Uint8Array(16);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");}
export function HandprintClaim({ticket,skip=false,tap=false}:{ticket?:string;skip?:boolean;tap?:boolean}){
 const [error,setError]=useState(""),[retry,setRetry]=useState(0),[waiting,setWaiting]=useState(false);
 const claimKey=skip?"samehand:skip-claim":tap?"samehand:tap-claim":"samehand:station-claim:"+ticket;
 const [claimId]=useState(()=>{let id:string|null=null;try{id=sessionStorage.getItem(claimKey);}catch{}if(!id){id=randomClaimId();try{sessionStorage.setItem(claimKey,id);}catch{}}return id;});
 useEffect(()=>{let done=false;const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
  async function claim(){
   while(!done&&!controller.signal.aborted){
    try{return await request<{id:string;token:string;handLengthMm:number|null;handMeasurement?:{simulatedWithinBand?:boolean}}>(skip?"/api/station/skip":tap?"/api/station/tap":"/api/station/claim",{method:"POST",body:skip||tap?{claimId}:{ticket,claimId},signal:controller.signal});}
    catch(problem){if(!(problem instanceof ReadingPendingError))throw problem;setWaiting(true);await new Promise(resolve=>setTimeout(resolve,350));}
   }
   throw new DOMException("Waiting for reader timed out.","AbortError");
  }
  setWaiting(false);
  void claim().then(person=>{
   if(done)return;try{sessionStorage.removeItem("interactive-profile:draft");sessionStorage.removeItem("interactive-profile:participant");
   sessionStorage.setItem("samehand:last-station-estimate",JSON.stringify({id:person.id,mm:person.handLengthMm,simulated:!!person.handMeasurement?.simulatedWithinBand}));
   if(skip||tap)sessionStorage.removeItem(claimKey);}catch{}
   window.location.replace(`${window.location.pathname}?id=${encodeURIComponent(person.id)}&t=${encodeURIComponent(person.token)}#/`);
  }).catch(problem=>{if(!done)setError(problem instanceof Error&&problem.name!=="AbortError"?problem.message:tap?"No steady hand reading yet. Keep the slider still, then try again.":"Connection interrupted. Try again to recover the same check-in.");}).finally(()=>clearTimeout(timeout));
  return()=>{done=true;controller.abort();clearTimeout(timeout);};
 },[ticket,skip,tap,claimKey,claimId,retry]);
 return <main className="station-claim"><p className="eyebrow">SAMEHAND</p><h1>{error?"Let’s get you checked in.":"Saving your check-in…"}</h1><p role="status">{error||(waiting?"Waiting for a steady reading. Keep the slider still; your profile will open automatically.":"Your profile opens automatically.")}</p>{error&&<><button className="action-button action-button--blue" onClick={()=>{setError("");setRetry(n=>n+1);}}>Try again</button><p>{tap?"Set the bar for your hand and lift your hand before trying again.":"For an expired code, scan the current code at the hand station."}</p><a href="?join=1">Join without a hand measurement</a></>}</main>;
}
