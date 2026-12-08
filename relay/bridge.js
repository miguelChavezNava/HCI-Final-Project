import crypto from "node:crypto";
// Send only fields used by SameHand. Raw EPCs, SDK identity and participant records stay off this channel.
export function relayFrame(frame,age=0,autoState={}){
 return {sessionId:frame.sessionId,layoutId:frame.layoutId,frameSequence:frame.frameSequence,streaming:frame.streaming,
  feedAgeMs:typeof frame.feedAgeMs==="number"?frame.feedAgeMs+age:null,readerMessage:String(frame.command?.Accepted===false?frame.command.Message:frame.readerMessage||"").slice(0,240),decision:frame.decision,model:frame.model,
  thermal:{...frame.thermal,ageMs:typeof frame.thermal?.ageMs==="number"?frame.thermal.ageMs+age:null},measurement:frame.measurement,
  estimateProfile:frame.estimateProfile?{enabled:frame.estimateProfile.enabled,points:frame.estimateProfile.points?.map(p=>({count:p.count,lengthMm:p.lengthMm}))}:null,
  estimateScale:frame.estimateScale?{bands:frame.estimateScale.bands}:null,
  tags:frame.tags?.map(t=>({number:t.number,visible:t.visible,reports:t.reports,batches:t.batches})),...autoState};
}
export function createHandprintRelay({serverUrl,token,deviceId="handprint-main",getFrame,command,fetcher=fetch,clock=Date.now,intervalMs=250}={}){
 const base=new URL(serverUrl);
 if((base.protocol!=="https:"&&!(base.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(base.hostname)))||base.username||base.password||base.pathname!=="/"||base.search||base.hash)throw Error("Use an HTTPS SameHand server address.");
 if(typeof token!=="string"||token.length<32)throw Error("A private device token is required.");
 let stopped=false,timer,sequence=0,ack=null,lastExecuted=null,failures=0,status="Connecting to SameHand…",lastSuccess=0;
 const streamId=crypto.randomUUID();
 async function poll(){if(stopped)return;
  try{const frame=getFrame();if(!frame)throw Error("Waiting for the local reader service.");
   const response=await fetcher(new URL("/api/device/heartbeat",base),{method:"POST",headers:{"Content-Type":"application/json","x-handprint-device-token":token},body:JSON.stringify({schema:"handprint-device-heartbeat-v1",deviceId,streamId,sequence:++sequence,sentUtc:new Date(clock()).toISOString(),frame,commandAck:ack}),signal:AbortSignal.timeout(1200),redirect:"error"});
   if(!response.ok)throw Error(`SameHand connection returned ${response.status}.`);
   const value=await response.json();failures=0;lastSuccess=clock();status="Connected to SameHand";
   const next=value.command;
   if(next&&next.id!==lastExecuted){if(!["connect","pause"].includes(next.command)||clock()>next.expiresAt)ack={id:next.id,accepted:false,message:"Device request expired."};
    else{lastExecuted=next.id;try{await command(next.command);ack={id:next.id,accepted:true,message:"Requested locally; check actual RF status for confirmation."};}catch(error){ack={id:next.id,accepted:false,message:String(error.message).slice(0,200)};}}
   }
  }catch(error){failures++;status=String(error.message);}finally{if(!stopped){timer=setTimeout(poll,failures?Math.min(5000,500*2**Math.min(failures,3)):intervalMs);timer.unref?.();}}
 }
 timer=setTimeout(poll,0);timer.unref?.();
 return {snapshot:()=>({connected:lastSuccess>0&&failures===0&&clock()-lastSuccess<3000,message:status}),close(){stopped=true;clearTimeout(timer);}};
}
