import { useEffect, useRef, useState } from "react";

export type MoveOption = { value: number | "new"; label: string };

/** "Move this person to…" popup. Pick a group (or a new one) and confirm. */
export default function MoveDialog({
  name,
  currentLabel,
  options,
  busy = false,
  onMove,
  onCancel,
}: {
  name: string;
  /** Their current group, or null if they aren't in one yet. */
  currentLabel: string | null;
  options: MoveOption[];
  busy?: boolean;
  onMove: (value: number | "new") => void;
  onCancel: () => void;
}) {
  const [choice, setChoice] = useState(String(options[0]?.value ?? "new"));
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    select.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <form
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onMove(choice === "new" ? "new" : Number(choice));
        }}
      >
        <h2 id="move-title">{currentLabel ? `Move ${name}` : `Add ${name} to a group`}</h2>
        <p>
          {currentLabel ? `Now in ${currentLabel}. ` : ""}
          Their phone updates within a few seconds and tells them their group changed.
        </p>
        <label className="dev-field move-field">
          <span className="field-label">{currentLabel ? "Move to" : "Add to"}</span>
          <select ref={select} value={choice} onChange={(event) => setChoice(event.target.value)}>
            {options.map((option) => (
              <option key={String(option.value)} value={String(option.value)}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="confirm-actions">
          <button type="button" className="confirm-button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="confirm-button confirm-button--primary" disabled={busy}>
            {busy ? "Working…" : currentLabel ? "Move" : "Add"}
          </button>
        </div>
      </form>
    </div>
  );
}
