import { useEffect, useState } from "react";
import { getLanUrl, registerMeasuredPerson, type Person } from "./dataStore";
import { qrDataUrl } from "./qr";
import HandprintLive from "./HandprintLive";
import type { HandprintReading } from "./handprint";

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
  const [manualUnit, setManualUnit] = useState<"in" | "mm">("in");
  const [mode, setMode] = useState<"reader" | "manual" | "skip">("reader");
  const [reading, setReading] = useState<HandprintReading | null>(null);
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

  const base = address.trim().replace(/\/+$/, "");
  let usable = false;
  try { const url = new URL(base); usable = ["http:", "https:"].includes(url.protocol) && !isLocalHost(url.hostname) && !url.username && !url.password; } catch { /* Keep an incomplete address editable. */ }
  // The link carries the check-in ID and its secret token, so only this link works for this person.
  const link =
    created && usable
      ? `${base}${window.location.pathname}?id=${created.id}${created.token ? `&t=${created.token}` : ""}`
      : "";

  const create = async () => {
    setError("");
    const hand = Number(handText.trim()) * (manualUnit === "in" ? 25.4 : 1);
    if (mode === "manual" && !(handText.trim() && Number.isFinite(hand) && hand > 0 && hand < 1270)) {
      setError(manualUnit === "in" ? "Enter the ruler measurement in inches, like 7.5." : "Enter the ruler measurement in millimetres, like 190.");
      return;
    }
    if (mode === "reader" && (!reading || reading.status !== "ready")) {
      setError("Wait for a fresh, stable reader measurement.");
      return;
    }
    setBusy(true);
    try {
      setCreated(await registerMeasuredPerson(mode === "reader" ? {
        handprintReadingId: reading!.readingId!, measurementSessionId: reading!.measurementSessionId!,
      } : mode === "manual" ? { handLengthMm: hand } : {}));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t create a check-in code.");
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    setCreated(null);
    setHandText("");
    setReading(null);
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
              Capture their hand length, then show their personal QR code. Each code is for one person.
            </p>
            <label className="dev-field handprint-select">
              <span className="field-label">Measurement method</span>
              <select value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); setReading(null); setError(""); }}>
                <option value="reader">HandPrint reader</option>
                <option value="manual">Enter a ruler measurement</option>
                <option value="skip">Continue without a hand measurement</option>
              </select>
            </label>
            {mode === "reader" && <HandprintLive onReading={setReading} />}
            {mode === "skip" && <p className="qr-help">Everyone can join. No hand measurement is required; a facilitator can help you join a group.</p>}
            {mode === "manual" && <label className="dev-field handprint-select">
              <span className="field-label">Ruler units</span>
              <select value={manualUnit} onChange={(event) => { setManualUnit(event.target.value as "in" | "mm"); setHandText(""); }}>
                <option value="in">Inches</option><option value="mm">Millimetres</option>
              </select>
            </label>}
            {mode === "manual" &&
            <label className="dev-field">
              <span className="field-label">Hand length in {manualUnit === "in" ? "inches" : "millimetres"}</span>
              <input
                type="text"
                inputMode="decimal"
                value={handText}
                placeholder={manualUnit === "in" ? "7.5" : "190"}
                autoFocus
                onChange={(event) => setHandText(event.target.value)}
              />
            </label>}
            {error && (
              <p className="dev-note" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="action-button action-button--blue" disabled={busy || !usable || (mode === "reader" && !reading)}>
              <span>{busy ? "Creating…" : mode === "reader" ? "Capture estimate & create QR" : "Create QR code"}</span>
              <span className="button-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          </form>
        ) : (
          <div className="qr-result">
            <h1>Scan to join SameHand · {created.id}</h1>
            {created.handMeasurement?.validationStatus === "not_validated" && <p className="handprint-prototype"><strong>Saved as a prototype estimate. Accuracy has not been validated.</strong></p>}
            {created.handMeasurement?.simulatedWithinBand && <p className="qr-help">This value was randomly assigned within the detected tag range and is saved for this person. The position within the range was not measured.</p>}
            {link ? (
              <img className="qr-image" src={qrDataUrl(link)} alt={`QR code for check-in ${created.id}`} />
            ) : (
              <p className="qr-help">Fix the address below to show the code.</p>
            )}
            <p className="qr-link">{link.replace(/&t=.*/, "&t=…")}</p>
            <p className="qr-help">
              {created.handLength !== null ? `${created.handMeasurement?.simulatedWithinBand ? "Within-range estimate" : "Hand length"} saved: ${created.handLength.toFixed(1)} in (${created.handLengthMm?.toLocaleString(undefined, { maximumFractionDigits: 1 })} mm). ` : "Joined without a hand measurement. "}
              Open your phone’s camera and point it at the code. Make sure you’re on the same Wi-Fi.
            </p>
            <button type="button" className="action-button action-button--orange" onClick={next}>
              <span>New code for the next person</span>
              <span className="button-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          </div>
        )}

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
      </div>
    </div>
  );
}
