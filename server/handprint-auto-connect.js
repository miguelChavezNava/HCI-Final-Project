import {execFile} from "node:child_process";
import {promisify} from "node:util";
import fs from "node:fs";
import path from "node:path";
const exec=promisify(execFile);
export async function windowsUsbPorts(){
 if(process.platform!=="win32")return [];
 const script="$p='HKLM:\\HARDWARE\\DEVICEMAP\\SERIALCOMM';if(Test-Path $p){(Get-ItemProperty $p).PSObject.Properties | Where-Object {$_.Name -match 'USB' -and $_.Value -match '^COM[0-9]+$'} | ForEach-Object {$_.Value}}";
 const result=await exec("powershell.exe",["-NoProfile","-NonInteractive","-Command",script],{windowsHide:true,timeout:3000,maxBuffer:4096});
 return [...new Set(result.stdout.split(/\s+/).filter(p=>/^COM\d+$/.test(p)))].sort();
}
export function createAutoConnector({enabled=false,probe=windowsUsbPorts,command,clock=Date.now,stateFile}={}){
 let blocked=null,lastUsb=null,nextProbe=0,busy=false,waiting="usb",lastSession=null,ignoredSession=undefined;
 try{blocked=JSON.parse(fs.readFileSync(stateFile,"utf8")).blocked||null;}catch{}
 function persist(){if(!stateFile)return;try{fs.mkdirSync(path.dirname(stateFile),{recursive:true});const tmp=stateFile+".tmp";fs.writeFileSync(tmp,JSON.stringify({blocked}));fs.renameSync(tmp,stateFile);}catch{if(!blocked)blocked="state_storage_error";}}
 function manual(value){blocked=value==="pause"?"manual_pause":null;if(value==="connect")ignoredSession=lastSession;persist();}
 async function tick(frame){
  if(!enabled)return;lastSession=frame?.sessionId;
  const hot=frame?.thermal?.temperatureC>=70&&frame.thermal.ageMs!=null&&frame.thermal.ageMs<8000;
  const t=frame?.thermal||{},splitAges=Object.hasOwn(t,"sensorAgeMs")&&Object.hasOwn(t,"statusAgeMs");
  // A delayed status file is a transport failure, not proof that the owner's
  // temperature sensor failed. Capture remains blocked by the controller's
  // freshness guard; the native owner still enforces its 8 s sensor/70 C stop.
  const freshStatus=!splitAges||Number.isFinite(t.statusAgeMs)&&t.statusAgeMs>=-1000&&t.statusAgeMs<2500;
  const staleSensor=splitAges?(!Number.isFinite(t.sensorAgeMs)||t.sensorAgeMs<0||t.sensorAgeMs>=8000):t.ageMs>=8000;
  const thermal=(lastSession!==ignoredSession&&/RF temperature|temperature.*(?:stale|unavailable|limit|stop|too hot)|thermal stop/i.test(frame?.readerMessage||""))||hot&&lastSession!==ignoredSession||(t.rfActive&&freshStatus&&(hot||staleSensor));
  if(thermal&&!blocked){blocked="temperature_stop";persist();try{await command("pause");}catch{}return;}
  if(blocked||busy||frame?.streaming||frame?.thermal?.rfActive||clock()<nextProbe)return;
  busy=true;nextProbe=clock()+3000;
  try{const ports=await probe();const signature=ports.join(",");waiting=ports.length===0?"usb":ports.length>1?"multiple_usb":null;
   if(signature!==lastUsb){lastUsb=signature;if(ports.length===1&&!blocked)await command("connect");}
  }catch{waiting="usb_probe";}finally{busy=false;}
 }
 return {tick,manual,snapshot:()=>({autoConnectEnabled:enabled,autoConnectBlocked:blocked,autoConnectWaiting:waiting})};
}
