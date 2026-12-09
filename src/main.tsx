import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import {HandprintStation,HandprintClaim} from "./HandprintStation";

// Online demo only (pnpm build:demo). In the normal build this is null and the demo code is left out.
const DemoBar = import.meta.env.MODE === "demo" ? React.lazy(() => import("./demo/DemoBar")) : null;
import "./index.css";

// Load every font right away. Fonts are otherwise fetched the first time a screen uses them, and
// on phones that late load can blink the text when moving to a new screen.
for (const face of [
  '400 16px "Alata:Regular"',
  '400 16px "Alexandria:Regular"',
  '500 16px "Alexandria:Medium"',
  '600 16px "Alexandria:SemiBold"',
  '700 16px "Alexandria:Bold"',
  '400 16px "Inter:Regular"',
  '600 16px "Inter:Semi Bold"',
]) {
  document.fonts?.load(face).catch(() => {});
}

function Root(){
  const [hash,setHash]=React.useState(window.location.hash);
  React.useEffect(()=>{const change=()=>setHash(window.location.hash);window.addEventListener("hashchange",change);return()=>window.removeEventListener("hashchange",change);},[]);
  // Online demo: always the normal site, plus the demo bar. There is no hand station or reader.
  if(import.meta.env.MODE==="demo")return <><App/><React.Suspense fallback={null}>{DemoBar&&<DemoBar/>}</React.Suspense></>;
  const params=new URLSearchParams(window.location.search);
  if(/^#\/station(\/|$)/.test(hash))return <HandprintStation/>;
  if(params.has("station"))return <HandprintClaim ticket={params.get("station")||""}/>;
  if(params.get("tap")==="1")return <HandprintClaim tap/>;
  if(params.get("join")==="1")return <HandprintClaim skip/>;
  return <App/>;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
