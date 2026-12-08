import crypto from "node:crypto";
import {mapDeviceFrame} from "./handprint-device.js";
const fail=(status,message)=>Object.assign(Error(message),{status});
export function createRemoteHandprintDevice({token,deviceId="handprint-main",onReading,clock=Date.now}={}){
 if(typeof token!=="string"||token.length<32)throw Error("Set HANDPRINT_DEVICE_TOKEN to a private random token of at least 32 characters.");
 let last=null,received=0,stream=null,sequence=-1,pending=null,lastCommand=null;const retired=new Set();
 const digest=value=>crypto.createHash("sha256").update(String(value)).digest();
 function authenticate(value){if(typeof value!=="string"||!crypto.timingSafeEqual(digest(value),digest(token)))throw fail(401,"Device authentication required.");}
 function receive(body){
  const now=clock(),sent=Date.parse(body?.sentUtc);
  if(body?.schema!=="handprint-device-heartbeat-v1"||body.deviceId!==deviceId||typeof body.streamId!=="string"||body.streamId.length>100||!Number.isSafeInteger(body.sequence)||body.sequence<0||!Number.isFinite(sent)||sent>now+1000||now-sent>5000||!body.frame||typeof body.frame!=="object")throw fail(400,"Invalid or expired device heartbeat. Check the laptop clock.");
  if(body.streamId!==stream){if(retired.has(body.streamId)||(stream&&now-received<1500))throw fail(409,"Another device session is still active.");}
  else if(body.sequence<=sequence)throw fail(409,"Out-of-order device heartbeat.");
  const frame=structuredClone(body.frame),transit=Math.max(0,now-sent);
  frame.feedAgeMs=typeof frame.feedAgeMs==="number"?Math.max(0,frame.feedAgeMs)+transit:null;
  const thermal=frame.thermal||{};thermal.ageMs=typeof thermal.ageMs==="number"?Math.max(0,thermal.ageMs)+transit:null;frame.thermal=thermal;
  const safe=typeof thermal.temperatureC==="number"&&thermal.temperatureC>=0&&thermal.temperatureC<70&&typeof thermal.ageMs==="number"&&thermal.ageMs<8000;
  frame.streaming=frame.streaming===true&&safe&&typeof frame.feedAgeMs==="number"&&frame.feedAgeMs<1500;
  onReading(mapDeviceFrame(frame,{streamId:body.streamId,sequence:body.sequence}));
  if(stream!==body.streamId){if(stream)retired.add(stream);if(retired.size>100)retired.delete(retired.values().next().value);stream=body.streamId;}
  sequence=body.sequence;last=frame;received=now;
  if(pending&&body.commandAck?.id===pending.id){lastCommand={...body.commandAck};pending=null;}
  if(pending&&now>=pending.expiresAt){lastCommand={id:pending.id,accepted:false,message:"Device request expired."};pending=null;}
  return {ok:true,serverUtc:new Date(now).toISOString(),command:pending};
 }
 function snapshot(){const now=clock(),connected=!!last&&now-received<1500,age=connected&&typeof last.feedAgeMs==="number"?last.feedAgeMs+now-received:null;
  const streaming=connected&&last.streaming&&age<1500;
  return {integrationVersion:"samehand-handprint-v5",deviceId,name:"HandPrint · M6e",configured:true,connected,streaming,rfActive:connected&&!!last.thermal?.rfActive,
   temperatureC:connected?last.thermal?.temperatureC??null:null,temperatureAgeMs:connected&&last.thermal?.ageMs!=null?last.thermal.ageMs+now-received:null,
   sampleAgeMs:age,message:connected?last.readerMessage||"Reader connected":"Waiting for the hand-platform laptop…",commandPending:pending?.command||null,lastCommand,
   prototype:connected&&!!last.estimateProfile?.enabled,modelReady:connected&&!!last.model?.ready,taughtPositions:connected?last.estimateProfile?.points||[]:[],scaleBands:connected?last.estimateScale?.bands||[]:[],
   autoConnectBlocked:connected?last.autoConnectBlocked??null:null,tagReports:connected?last.tags||[]:[],measurement:streaming?last.measurement:null};
 }
 async function command(value){if(!["connect","pause"].includes(value))throw fail(400,"Choose Connect or Pause.");if(!snapshot().connected)throw fail(503,"The hand-platform laptop is offline.");
  if(pending&&clock()<pending.expiresAt)throw fail(409,"Wait for the current device request.");
  pending={id:crypto.randomUUID(),command:value,expiresAt:clock()+10000};return {queued:true,command:value,requestId:pending.id};}
 return {authenticate,receive,snapshot,command,close(){}};
}
