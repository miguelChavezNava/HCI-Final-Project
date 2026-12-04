import { useEffect, useRef, useState } from "react";
import { dispatch, useStore, type Person } from "./store";

/**
 * Task 1 — the laptop next to the hand scanner (#/scan).
 *
 *   pick the visitor (they show their code, e.g. P-007, on their phone)
 *   → consent → ready → scanning → success ("check your phone") | failed (retry / exit)
 *
 * How a measurement gets in (the hardware side is handled separately):
 *   1. a reader that behaves like a keyboard types the length (e.g. "7.4") + Enter,
 *   2. the demonstrator types it into the field and presses "Record scan",
 *   3. hardware code in the page calls window.samehandScan(length, width?).
 */
type Phase = "pick" | "consent" | "ready" | "scanning" | "success" | "failed";

declare global {
  interface Window {
    samehandScan?: (length: number, width?: number) => void;
  }
}

const SCAN_MS = 2200;
const RESET_MS = 20_000;

function isLocalHost(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** The address a phone should open: the laptop's Wi-Fi address when we're on localhost. */
export function phoneBaseUrl(lanUrl: string | null) {
  const origin = isLocalHost(window.location.hostname) && lanUrl ? lanUrl : window.location.origin;
  return `${origin.replace(/\/$/, "")}${window.location.pathname}`;
}

export default function ScanStation() {
  const { state } = useStore();
  const [phase, setPhase] = useState<Phase>("pick");
  const [manual, setManual] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [personId, setPersonId] = useState<string | null>(null);
  const wedge = useRef("");
  const person = state.people.find((p) => p.id === personId) ?? null;

  // Everyone who has joined but not been scanned yet, oldest first.
  const queue = state.people
    .filter((p) => typeof p.handLength !== "number")
    .sort((a, b) => (a.profileAt ?? Infinity) - (b.profileAt ?? Infinity) || a.registeredAt - b.registeredAt);

  const reset = () => {
    setPhase("pick");
    setPersonId(null);
    setManual("");
    setCode("");
    setError("");
  };

  const choose = (id: string) => {
    const normalized = id.trim().toUpperCase().replace(/^P-?/, "");
    const found = state.people.find((p) => p.id === `P-${normalized.padStart(3, "0")}` || p.id === id.trim().toUpperCase());
    if (!found) {
      setError(`No one with the code “${id.trim()}” has joined. Ask them to scan the join QR first.`);
      return;
    }
    setError("");
    setPersonId(found.id);
    setPhase("consent");
  };

  const record = async (length: number, width?: number) => {
    if (!Number.isFinite(length) || length < 3 || length > 12) {
      setError("We couldn’t read your hand. Keep it flat and centered, then try again.");
      setPhase("failed");
      return;
    }
    if (!personId) return;
    setPhase("scanning");
    setError("");
    const started = Date.now();
    try {
      await dispatch({ type: "scan", id: personId, handLength: length, handWidth: width });
      await new Promise((r) => setTimeout(r, Math.max(0, SCAN_MS - (Date.now() - started))));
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
  }, [phase, personId]);

  // Return to the start on its own, ready for the next visitor.
  useEffect(() => {
    if (phase !== "success" && phase !== "failed") return;
    const timer = window.setTimeout(reset, RESET_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // The visitor left (or was removed) while being scanned.
  useEffect(() => {
    if (personId && !person && phase !== "pick") reset();
  }, [personId, person, phase]);

  return (
    <main className="page-shell">
      <div className="sh-scan-page">
        <p className="eyebrow">SAMEHAND · SCAN STATION</p>

        {phase === "pick" && (
          <section className="sh-card">
            <h1>Who’s next?</h1>
            <p className="intro-copy">
              Ask the visitor for the code on their phone (e.g. <strong>P-007</strong>) and pick them below.
              Not joined yet? Point them to the join QR code first.
            </p>
            <form
              className="sh-code-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (code.trim()) choose(code);
              }}
            >
              <label className="field">
                <span className="field-label">Visitor code</span>
                <input
                  value={code}
                  placeholder="P-007 or just 7"
                  autoCapitalize="characters"
                  onChange={(event) => setCode(event.target.value)}
                />
              </label>
              <button className="action-button action-button--blue" type="submit" disabled={!code.trim()}>
                <span>Go</span>
              </button>
            </form>
            {error && <p className="sh-error">{error}</p>}

            <h2 className="sh-queue-title">Waiting to be scanned ({queue.length})</h2>
            {queue.length === 0 ? (
              <p className="sh-note">No one is waiting. New visitors appear here as soon as they join.</p>
            ) : (
              <ul className="sh-queue">
                {queue.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => choose(p.id)}>
                      <strong>{p.id}</strong>
                      <span>{p.name ?? "—"}</span>
                      <em className={p.hasProfile ? "sh-ok" : ""}>
                        {p.hasProfile ? "profile ready" : "still writing profile"}
                      </em>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {phase === "consent" && person && (
          <section className="sh-card">
            <p className="sh-who">
              Scanning <strong>{person.id}</strong>
              {person.name ? ` · ${person.name}` : ""}
              <button className="dev-ghost-button" type="button" onClick={reset}>
                Not you?
              </button>
            </p>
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
              <p className="sh-note">Scanning {person?.id}{person?.name ? ` · ${person.name}` : ""}</p>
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
            <h1>All done, {person.name ?? person.id}!</h1>
            <p className="intro-copy">
              Your hand: <strong>{person.handLength?.toFixed(1)} in</strong>. Check your phone — it now
              shows you’re waiting for a group.{" "}
              {person.hasProfile
                ? "Keep your page open — it shows your group as soon as it forms."
                : "Finish your profile on your phone so we can group you."}
            </p>
            <div className="sh-narrow">
              <button className="action-button action-button--blue" type="button" onClick={reset}>
                <span>Next person</span>
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
