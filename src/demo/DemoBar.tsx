import { useState } from "react";
import { resetDemo } from "./mockApi";
import "./demo.css";

/** Demo mode only: a small bar pinned to the bottom of every page. */
export default function DemoBar() {
  const [open, setOpen] = useState(false);
  const base = window.location.pathname;

  const go = (hash: string) => {
    window.location.hash = hash;
    setOpen(false);
  };

  const reset = () => {
    resetDemo();
    // Back to the welcome page of a clean sandbox (this also drops any ?id=… from the address).
    window.location.href = base;
  };

  return (
    <aside className="demo-bar" aria-label="Demo controls">
      {open && (
        <div className="demo-bar-help" role="note">
          <strong>This is an online demo of SameHand.</strong>
          <p>
            Nothing is sent anywhere. Everything you do is saved only in this browser, so you can
            try it freely.
          </p>
          <ol>
            <li>
              <b>Visitor</b>: tap <i>Create my profile</i> and fill it in. Your profile is sent when
              you submit it.
            </li>
            <li>
              <b>Facilitator</b>: open the facilitator view and create groups. Sample guests are
              already checked in.
            </li>
            <li>
              Come back to the visitor view to see your group and the photo scavenger hunt. Use the
              facilitator view to move or remove people.
            </li>
          </ol>
          <p>
            Phones can’t join this demo by QR code. To play a second visitor, use{" "}
            <i>Open another visitor</i>.
          </p>
        </div>
      )}
      <div className="demo-bar-row">
        <span className="demo-bar-label">DEMO</span>
        <button type="button" onClick={() => go("/")}>
          Visitor
        </button>
        <button type="button" onClick={() => go("/dev")}>
          Facilitator
        </button>
        <button type="button" onClick={() => window.open(base, "_blank", "noopener")}>
          Open another visitor
        </button>
        <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
          {open ? "Close help" : "How it works"}
        </button>
        <button type="button" className="demo-bar-reset" onClick={reset}>
          Reset
        </button>
      </div>
    </aside>
  );
}
