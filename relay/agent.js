import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHandprintDevice} from "../server/handprint-device.js";
import {createHandprintRelay,relayFrame} from "./bridge.js";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const configFile=process.env.HANDPRINT_RELAY_CONFIG||process.argv[2];
let config={};if(configFile)config=JSON.parse(fs.readFileSync(configFile,"utf8"));
const serverUrl=process.env.HANDPRINT_CLOUD_URL||config.serverUrl,token=process.env.HANDPRINT_DEVICE_TOKEN||config.deviceToken;
const data=config.dataDirectory||path.join(root,"presentation-data");fs.mkdirSync(data,{recursive:true});
let latest=null,received=0,transportAge=0;
const device=createHandprintDevice({sourceUrl:config.readerServiceUrl||"http://127.0.0.1:8767",onReading(){},onFrame(frame,age){latest=frame;received=Date.now();transportAge=age;},autoConnect:true,autoStateFile:path.join(data,"reader-auto-state.json")});
const relay=createHandprintRelay({serverUrl,token,deviceId:config.deviceId||"handprint-main",getFrame:()=>latest?relayFrame(latest,Date.now()-received+transportAge,{autoConnectBlocked:device.snapshot().autoConnectBlocked,autoConnectWaiting:device.snapshot().autoConnectWaiting}):null,command:value=>device.command(value)});
// Keep the background agent alive even when both polling timers are unref'd.
const health=setInterval(()=>{try{const file=path.join(data,"relay-health.json"),temp=file+".tmp";fs.writeFileSync(temp,JSON.stringify({updatedUtc:new Date().toISOString(),...relay.snapshot()}));fs.renameSync(temp,file);}catch{}},1000);
function stop(){clearInterval(health);relay.close();device.close();process.exit(0);}
process.on("SIGINT",stop);process.on("SIGTERM",stop);
console.log("HandPrint background bridge started. Device credentials are not logged.");
