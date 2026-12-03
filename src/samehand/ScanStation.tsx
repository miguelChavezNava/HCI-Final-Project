import { useEffect, useRef, useState } from "react";
import { qrDataUrl } from "./qr";
import { dispatch, useStore, type Person } from "./store";

/**
 * Task 1 — the laptop next to the hand scanner (#/scan).
 *
 *   consent → ready → scanning → success (personal QR code) | failed (retry / exit)
 *
 * How a measurement gets in (the hardware side is handled separately):
 *   1. a reader that behaves like a keyboard types the length (e.g. "7.4") + Enter,
 *   2. the demonstrator types it into the field and presses "Record scan",
 *   3. hardware code in the page calls window.samehandScan(length, width?).
 */
type Phase = "consent" | "ready" | "scanning" | "success" | "failed";

declare global {
  interface Window {
    samehandScan?: (length: number, width?: number) => void;
  }
}

const SCAN_MS = 2200;
const RESET_MS = 90_000;

function isLocalHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** The address a phone should open: the laptop's Wi-Fi address when we're on localhost. */
export function phoneBaseUrl(lanUrl: string | null) {
  const origin = isLocalHost(window.location.hostname) && lanUrl ? lanUrl : window.location.origin;
  return `${origin.replace(/\/$/, "")}${window.location.pathname}`;
}

export default function ScanStation() {
  const { lanUrl } = useStore();
  const [phase, setPhase] = useState<Phase>("consent");
  const [manual, setManual] = useState("");
  const [error, setError] = useState("");
  const [person, setPerson] = useState<Person | null>(null);
  const wedge = useRef("");

  const reset = () => {
    setPhase("consent");
    setPerson(null);
    setManual("");
    setError("");
  };

  const record = async (length: number, width?: number) => {
    if (!Number.isFinite(length) || length < 3 || length > 12) {
      setError("We couldn’t read your hand. Keep it flat and centered, then try again.");
      setPhase("failed");
      return;
    }
    setPhase("scanning");
    setError("");
    const started = Date.now();
    try {
      const created = await dispatch<Person>({ type: "register", handLength: length, handWidth: width });
      await new Promise((r) => setTimeout(r, Math.max(0, SCAN_MS - (Date.now() - started))));
      setPerson(created);
      setPhase("success");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The scan didn’t go through.");
      setPhase("failed");
    }
  };

  // Hardware bridge + keyboard-style readers, active only while waiting for a hand.
  useEffect(() => {
    if (phase !== "ready") return;
    window.samehandScan = (length, width) => void record(Number(length), width);
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.tagName === "INPUT") return;
      if (/^[0-9]$/.test(event.key)) wedge.current += event.key;
      else if (event.key === "." || event.code === "Period" || event.code === "NumpadDecimal") wedge.current += ".";
      else if (event.key === "Enter" && wedge.current) {
        void record(Number.parseFloat(wedge.current));
        wedge.current = "";
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      delete window.samehandScan;
      wedge.current = "";
    };
  }, [phase]);

  // Return to the start on its own so the next visitor never sees someone else's code.
  useEffect(() => {
    if (phase !== "success" && phase !== "failed") return;
    const timer = window.setTimeout(reset, RESET_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const link = person ? `${phoneBaseUrl(lanUrl)}#/p/${person.id}` : "";

  return (
    <main className="page-shell">
      <div className="sh-scan-page">
        <p className="eyebrow">SAMEHAND · SCAN STATION</p>

        {phase === "consent" && (
          <section className="sh-card">
            <h1>Before you scan</h1>
            <p className="intro-copy">
              Here’s exactly what this device does, so you can decide if you want to take part.
            </p>
            <ul className="sh-facts">
              <li>
                <strong>What is measured</strong>
                <span>Only the length and width of your hand. No photo, no fingerprint.</span>
              </li>
              <li>
                <strong>Why</strong>
                <span>
                  People with similar hand sizes are put in the same small group. It’s a playful way
                  to meet — it says nothing about you.
                </span>
              </li>
              <li>
                <strong>Who can see it</strong>
                <span>Only the event organizers. Your group sees only the profile you choose to share.</span>
              </li>
              <li>
                <strong>How long it’s kept</strong>
                <span>Deleted when the event ends. You can also leave and delete it any time.</span>
              </li>
            </ul>
            <div className="form-actions">
              <button className="action-button action-button--orange" type="button" onClick={() => setPhase("ready")}>
                <span>I’m in — scan my hand</span>
              </button>
              <p className="sh-note">Not sure yet? You’re welcome to watch a round first.</p>
            </div>
          </section>
        )}

        {phase === "ready" && (
          <section className="sh-card sh-card--center">
            <div className="sh-hand" aria-hidden="true">
              ✋
            </div>
            <h1>Place your hand flat on the scanner</h1>
            <p className="intro-copy">Fingers together, wrist on the line. Hold still for two seconds.</p>
            <form
              className="sh-narrow"
              onSubmit={(event) => {
                event.preventDefault();
                void record(Number.parseFloat(manual));
              }}
            >
              <label className="field">
                <span className="field-label">Demonstrator: hand length (inches)</span>
                <input
                  inputMode="decimal"
                  placeholder="e.g. 7.4"
                  value={manual}
                  onChange={(event) => setManual(event.target.value)}
                />
              </label>
              <div className="form-actions">
                <button className="action-button action-button--blue" type="submit" disabled={!manual}>
                  <span>Record scan</span>
                </button>
                <div className="sh-button-row">
                  <button
                    className="dev-ghost-button"
                    type="button"
                    onClick={() => void record(Math.round((6.3 + Math.random() * 2) * 10) / 10)}
                  >
                    Simulate a scan
                  </button>
                  <button className="dev-ghost-button" type="button" onClick={reset}>
                    Cancel
                  </button>
                </div>
              </div>
            </form>
          </section>
        )}

        {phase === "scanning" && (
          <section className="sh-card sh-card--center">
            <div className="sh-hand" aria-hidden="true">
              ✋<span className="sh-beam" />
            </div>
            <h1 role="status">Scanning… hold still</h1>
          </section>
        )}

        {phase === "failed" && (
          <section className="sh-card sh-card--center">
            <div className="sh-hand" aria-hidden="true">
              ⚠️
            </div>
            <h1>That didn’t work</h1>
            <p className="intro-copy">{error}</p>
            <div className="form-actions sh-narrow">
              <button className="action-button action-button--orange" type="button" onClick={() => setPhase("ready")}>
                <span>Try again</span>
              </button>
              <button className="dev-ghost-button" type="button" onClick={reset}>
                Exit
              </button>
            </div>
          </section>
        )}

        {phase === "success" && person && (
          <section className="sh-card sh-card--center">
            <p className="sh-success">✓ Scan complete</p>
            <h1>Scan this code with your phone</h1>
            <p className="intro-copy">
              It opens your personal page — you’re <strong>{person.id}</strong>. Next you’ll make a
              short profile for your group.
            </p>
            <img className="sh-qr" src={qrDataUrl(link)} alt={`QR code for ${person.id}`} />
            <p className="sh-link">
              No camera? Open <a href={link}>{link}</a>
            </p>
            <div className="sh-narrow">
              <button className="action-button action-button--blue" type="button" onClick={reset}>
                <span>Done — next person</span>
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
