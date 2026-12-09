import { useEffect, useState } from "react";
import { getLanUrl, registerPerson, type Person } from "./dataStore";
import { qrDataUrl } from "./qr";

// Online demo build: there is no server on a phone's network, so the code opens in a new tab.
const DEMO = import.meta.env.MODE === "demo";

const isLocalHost = (host: string) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(host);

/**
 * Full-screen check-in QR codes. Each code carries a brand-new check-in ID (like P-007), so the
 * person who scans it is attached to that check-in and their hand length. Make as many as needed.
 */
export default function QrPanel({ onClose }: { onClose: () => void }) {
  const [lanUrl, setLanUrl] = useState<string | null>(null);
  const [address, setAddress] = useState(() =>
    isLocalHost(window.location.hostname) ? "" : window.location.origin,
  );
  const [addressEdited, setAddressEdited] = useState(false);
  const [handText, setHandText] = useState("");
  const [created, setCreated] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Find this laptop's Wi-Fi address, since phones can't use "localhost".
  useEffect(() => {
    let cancelled = false;
    getLanUrl()
      .then((url) => {
        if (cancelled) return;
        setLanUrl(url);
        if (isLocalHost(window.location.hostname)) setAddress((current) => current || url || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const base = DEMO ? window.location.origin : address.trim().replace(/\/+$/, "");
  const usable = DEMO || (/^https?:\/\/[^/\s]+/i.test(base) && !isLocalHost(new URL(base).hostname));
  // The link carries the check-in ID and its secret token, so only this link works for this person.
  const link =
    created && usable
      ? `${base}${window.location.pathname}?id=${created.id}${created.token ? `&t=${created.token}` : ""}`
      : "";

  const create = async () => {
    setError("");
    const trimmed = handText.trim();
    let hand: number;
    if (trimmed === "") {
      // Nothing typed: use a random hand length from 6.5" to 9.0". Like a typed one, it is stored
      // for the facilitator dashboard only and is never shown on this screen or on the phone.
      hand = Math.round((6.5 + Math.random() * 2.5) * 10) / 10;
    } else {
      hand = Number(trimmed);
      if (!(Number.isFinite(hand) && hand > 0 && hand < 50)) {
        setError("Enter the hand length as a number of inches, like 7.5, or leave it empty for a random one.");
        return;
      }
    }
    setBusy(true);
    try {
      setCreated(await registerPerson(hand));
    } catch {
      setError("Couldn’t create a check-in code. Is the server running?");
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    setCreated(null);
    setHandText("");
    setError("");
  };

  return (
    <div className="modal-backdrop modal-backdrop--full" role="dialog" aria-modal="true" aria-label="Check-in QR code">
      <div className="qr-panel">
        <button type="button" className="qr-close" onClick={onClose}>
          Close ✕
        </button>
        <p className="eyebrow">SAMEHAND · CHECK-IN QR CODE</p>

        {!usable && (
          <div className="qr-warning" role="alert">
            {lanUrl === null && isLocalHost(window.location.hostname)
              ? "This computer doesn’t seem to be on a Wi-Fi network, so phones can’t reach it. Connect to Wi-Fi, or type the address phones should use below."
              : "Type the address phones should use (for example http://192.168.1.20:5173)."}
          </div>
        )}

        {created === null ? (
          <form
            className="qr-form"
            onSubmit={(event) => {
              event.preventDefault();
              void create();
            }}
          >
            <h1>Create a code for the next person.</h1>
            <p className="qr-help">
              Measure their hand, type the length, and show them their personal QR code. Leave it
              empty to give them a random hand length. Either way, only facilitators can see it. Each
              code is for one person.
            </p>
            <label className="dev-field">
              <span className="field-label">Hand length in inches (empty = random)</span>
              <input
                type="text"
                inputMode="decimal"
                value={handText}
                placeholder="7.5"
                autoFocus
                onChange={(event) => setHandText(event.target.value)}
              />
            </label>
            {error && (
              <p className="dev-note" role="alert">
                {error}
              </p>
            )}
            <button
              type="submit"
              className="action-button action-button--blue"
              disabled={busy || !usable}
            >
              <span>{busy ? "Creating…" : "Create QR code"}</span>
              <span className="button-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          </form>
        ) : (
          <div className="qr-result">
            <h1>Scan to join SameHand · {created.id}</h1>
            {link ? (
              <img className="qr-image" src={qrDataUrl(link)} alt={`QR code for check-in ${created.id}`} />
            ) : (
              <p className="qr-help">Fix the address below to show the code.</p>
            )}
            <p className="qr-link">{link.replace(/&t=.*/, "&t=…")}</p>
            {DEMO ? (
              <>
                <p className="qr-help">
                  A phone can’t join this online demo, because everything is saved in this browser.
                  Open the visitor’s page in a new tab to play this guest.
                </p>
                <button
                  type="button"
                  className="action-button action-button--blue"
                  onClick={() => window.open(link, "_blank", "noopener")}
                >
                  <span>Open as this visitor</span>
                  <span className="button-arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>
              </>
            ) : (
              <p className="qr-help">
                Open your phone’s camera and point it at the code. Make sure you’re on the same Wi-Fi.
              </p>
            )}
            <button type="button" className="action-button action-button--orange" onClick={next}>
              <span>New code for the next person</span>
              <span className="button-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          </div>
        )}

        {!DEMO && (
        <label className="dev-field qr-address">
          <span className="field-label">Address phones should use</span>
          <input
            type="text"
            value={address}
            placeholder="http://192.168.1.20:5173"
            onChange={(event) => {
              setAddress(event.target.value);
              setAddressEdited(true);
            }}
          />
          {!addressEdited && lanUrl && <span className="qr-help">Found automatically from this computer.</span>}
        </label>
        )}
      </div>
    </div>
  );
}
