/**
 * Event-day helpers:
 *   #/welcome  big screen / projector: the join QR code + live counts
 *   #/check  open on a phone to confirm it can reach the event laptop
 *   #/print  printable group signs, table poster and the hunt hiding checklist
 */
import { useEffect, useState } from "react";
import { GROUP_COLOR_NAMES, GROUP_COLORS, HUNT_BONUS, HUNT_ITEMS } from "./content";
import { qrDataUrl } from "./qr";
import { phoneBaseUrl } from "./ScanStation";
import { statsOf, useStore } from "./store";

/** The big screen at the entrance: everyone joins from this one QR code. */
export function BigScreen() {
  const { lanUrl, state, mode } = useStore();
  const joinUrl = `${phoneBaseUrl(lanUrl)}#/join`;
  const stats = statsOf(state);
  return (
    <main className="sh-bigscreen">
      <div className="sh-bigscreen-text">
        <p className="sh-bigscreen-brand">SAMEHAND</p>
        <h1>Meet people who share your hand size.</h1>
        <ol className="sh-bigscreen-steps">
          <li>
            <strong>Scan this code</strong> with your phone camera
          </li>
          <li>
            <strong>Make a short profile</strong> (name + email)
          </li>
          <li>
            <strong>Scan your hand</strong> at the table
          </li>
          <li>
            <strong>Get your group</strong> of 3–4 by email — then do the photo scavenger hunt together!
          </li>
        </ol>
        <p className="sh-bigscreen-stats" aria-live="polite">
          <span>
            <strong>{stats.joined}</strong> joined
          </span>
          <span>
            <strong>{stats.groups}</strong> {stats.groups === 1 ? "group" : "groups"} formed
          </span>
        </p>
      </div>
      <div className="sh-bigscreen-qr">
        <img src={qrDataUrl(joinUrl)} alt="QR code to join SameHand" />
        <p>{joinUrl}</p>
        {mode === "server" && !lanUrl && (
          <p className="sh-error">This laptop isn’t on a Wi-Fi network — phones can’t reach it yet.</p>
        )}
        <p className="sh-bigscreen-small">Use the event Wi-Fi. Your data is deleted after the event.</p>
      </div>
    </main>
  );
}

export function ConnectionCheck() {
  const { mode, offline, loaded } = useStore();
  const [ping, setPing] = useState<number | null>(null);

  useEffect(() => {
    if (mode !== "server") return;
    const started = performance.now();
    fetch("/api/state", { cache: "no-store" })
      .then(() => setPing(Math.round(performance.now() - started)))
      .catch(() => setPing(null));
  }, [mode, offline]);

  const ok = loaded && mode === "server" && !offline;
  return (
    <main className="page-shell">
      <div className="sh-scan-page">
        <p className="eyebrow">CONNECTION CHECK</p>
        <section className={`sh-card sh-card--center ${ok ? "" : "sh-card--warn"}`}>
          <div className="sh-hand" aria-hidden="true">
            {!loaded ? "…" : ok ? "✅" : "📵"}
          </div>
          <h1 role="status">
            {!loaded ? "Checking…" : ok ? "This phone is connected." : "This phone can’t reach the event laptop."}
          </h1>
          {ok ? (
            <p className="intro-copy">
              Round trip {ping ?? "…"} ms. Visitors on this Wi-Fi will be able to use their QR codes.
            </p>
          ) : (
            <ul className="sh-facts sh-narrow">
              <li>
                <strong>1. Same network?</strong>
                <span>The phone and the laptop must be on the same Wi-Fi.</span>
              </li>
              <li>
                <strong>2. Campus Wi-Fi blocking it?</strong>
                <span>
                  Many campus networks stop devices talking to each other. Turn on a phone hotspot,
                  connect the laptop to it, restart the event server, and share the hotspot name.
                </span>
              </li>
              <li>
                <strong>3. Firewall?</strong>
                <span>On the laptop, allow incoming connections for Node when macOS asks.</span>
              </li>
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}

export function PrintKit() {
  const { lanUrl } = useStore();
  const [signs, setSigns] = useState(6);
  const visitorUrl = phoneBaseUrl(lanUrl);

  return (
    <main className="page-shell sh-print">
      <div className="sh-scan-page sh-no-print">
        <p className="eyebrow">PRINT KIT</p>
        <h1 className="sh-print-title">Signs and posters</h1>
        <p className="intro-copy">
          Print this page (⌘P). Each sheet below prints on its own page. Group colours match the
          phones.
        </p>
        <label className="dev-field sh-narrow">
          <span className="field-label">How many group signs?</span>
          <input
            type="number"
            min={1}
            max={24}
            value={signs}
            onChange={(e) => setSigns(Math.min(Math.max(Number(e.target.value) || 1, 1), 24))}
          />
        </label>
        <div className="sh-narrow sh-print-button">
          <button className="action-button action-button--orange" type="button" onClick={() => window.print()}>
            <span>Print</span>
          </button>
        </div>
      </div>

      {/* Table poster: the data disclosure, readable before anyone touches the device */}
      <section className="sh-sheet">
        <p className="sh-sheet-eyebrow">SAMEHAND</p>
        <h2 className="sh-sheet-title">Meet people who share your hand size.</h2>
        <div className="sh-sheet-qr sh-sheet-qr--join">
          <img src={qrDataUrl(`${visitorUrl}#/join`)} alt="" />
          <p>
            <strong>Scan to join</strong>
            <br />
            {visitorUrl}#/join
          </p>
        </div>
        <ol className="sh-sheet-steps">
          <li>Scan the code above with your phone and make a short profile (name + email).</li>
          <li>Read how your data is used (below), then show your code at the scanner.</li>
          <li>Place your hand flat on the scanner.</li>
          <li>Get your group of 3–4 by email and on your phone — then do the photo scavenger hunt together.</li>
        </ol>
        <div className="sh-sheet-box">
          <p>
            <strong>Measured:</strong> only the length and width of your hand — no photo, no
            fingerprint.
          </p>
          <p>
            <strong>Used for:</strong> putting people with similar hand sizes in the same small group.
          </p>
          <p>
            <strong>Who sees it:</strong> only the organizers. Your group sees only the profile you
            choose to share — never your email or hand size.
          </p>
          <p>
            <strong>Kept:</strong> until the event ends, then deleted. You can leave and delete it any
            time.
          </p>
        </div>
        <p className="sh-sheet-small">Just want to watch a round first? You’re welcome to.</p>
      </section>

      {/* Facilitator checklist for hiding the hunt items */}
      <section className="sh-sheet">
        <p className="sh-sheet-eyebrow">FACILITATOR CHECKLIST</p>
        <h2 className="sh-sheet-title">Hide the hunt items</h2>
        <p className="sh-sheet-small">Keep everything inside the activity area so the hunt never feels daunting.</p>
        <table className="sh-sheet-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>Where we hid it</th>
              <th>Back in place after each round?</th>
            </tr>
          </thead>
          <tbody>
            {[...HUNT_ITEMS, HUNT_BONUS].map((item) => (
              <tr key={item.id}>
                <td>
                  {item.emoji} {item.label}
                </td>
                <td />
                <td>☐</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sh-sheet-qr">
          <img src={qrDataUrl(`${visitorUrl}#/check`)} alt="" />
          <p>
            Facilitators: scan to check your phone can reach the event laptop.
            <br />
            {visitorUrl}#/check
          </p>
        </div>
      </section>

      {/* One sign per group */}
      {Array.from({ length: signs }, (_, i) => {
        const color = GROUP_COLORS[i % GROUP_COLORS.length];
        return (
          <section className="sh-sheet sh-sign-sheet" key={i} style={{ background: color }}>
            <p className="sh-sign-sheet-small">SameHand · {GROUP_COLOR_NAMES[i % GROUP_COLOR_NAMES.length]}</p>
            <p className="sh-sign-sheet-label">Group {String(i + 1).padStart(2, "0")}</p>
            <p className="sh-sign-sheet-small">Meet your group here</p>
          </section>
        );
      })}
    </main>
  );
}
