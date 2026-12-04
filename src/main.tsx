import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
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

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
