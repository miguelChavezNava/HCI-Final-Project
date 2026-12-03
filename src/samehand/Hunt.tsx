/**
 * Task 4: the shared photo scavenger hunt and the prize claim.
 *
 * Progress is shared by the whole group (anyone can check an item off). Photos
 * never leave the phone — they are only there to show at the table.
 */
import { ChangeEvent, useState } from "react";
import { HUNT_AREA, HUNT_BONUS, HUNT_ITEMS, PRIZE } from "./content";
import { dispatch } from "./store";
import type { Group, State } from "./storeCore";
import { ActionButton, navigate } from "./ui";

// Kept in memory so photos survive moving between pages (but not a reload).
const photoMemory = new Map<string, string>();

export function HuntScreen({ group, state }: { group: Group; state: State }) {
  const progress = state.hunts[group.label] ?? { found: [] };
  const [photos, setPhotos] = useState<Record<string, string>>(() => Object.fromEntries(photoMemory));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const foundCore = HUNT_ITEMS.filter((item) => progress.found.includes(item.id)).length;
  const allFound = foundCore === HUNT_ITEMS.length;
  const bonusFound = progress.found.includes(HUNT_BONUS.id);

  const toggle = async (id: string, found: boolean) => {
    setError("");
    try {
      await dispatch({ type: "hunt", group: group.label, item: id, found });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const takePhoto = (id: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const previous = photoMemory.get(`${group.label}:${id}`);
    if (previous) URL.revokeObjectURL(previous);
    photoMemory.set(`${group.label}:${id}`, URL.createObjectURL(file));
    setPhotos(Object.fromEntries(photoMemory));
    void toggle(id, true);
  };

  if (progress.claimedAt) {
    return (
      <main className="page-shell">
        <div className="activity-page">
          <section className="sh-prize" style={{ borderColor: group.color }}>
            <p className="profile-eyebrow">{group.label} · HUNT COMPLETE</p>
            <h1>🎉 You did it!</h1>
            <p>
              {PRIZE.main}
              {bonusFound && ` ${PRIZE.bonus}`}
            </p>
            <p className="sh-prize-code" style={{ background: group.color }}>
              {group.label}
            </p>
            <p className="intro-copy">
              Thanks for taking part. If you made a friend, swap contacts before you go — your hand
              data is deleted when the event ends.
            </p>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="page-shell">
      <div className="activity-page">
        <header className="activity-heading">
          <p>{group.label.toUpperCase()} · SHARED ACTIVITY</p>
          <h1>
            Photo scavenger
            <br />
            hunt
          </h1>
          <span>
            Explore {HUNT_AREA} together and photograph each item. Everyone in your group sees the
            same list — split up or stick together, your call.
          </span>
        </header>

        <section className="how-to-play">
          <h2>HOW TO PLAY</h2>
          {[
            `Find the ${HUNT_ITEMS.length} items hidden around the activity area.`,
            "Tap an item’s picture to take a photo — it’s checked off for your whole group.",
            "When all are found, come back to the table together to claim your prize.",
          ].map((step, index) => (
            <div key={step}>
              <strong>{index + 1}</strong>
              <p>{step}</p>
            </div>
          ))}
        </section>

        <section className="hunt-list">
          <div className="hunt-list-heading">
            <h2>Your group’s photo list</h2>
            <p>
              {foundCore} of {HUNT_ITEMS.length} found
            </p>
          </div>
          <div
            className="sh-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={HUNT_ITEMS.length}
            aria-valuenow={foundCore}
            aria-label="Items found"
          >
            <span style={{ width: `${(foundCore / HUNT_ITEMS.length) * 100}%`, background: group.color }} />
          </div>
          <div className="hunt-items">
            {[...HUNT_ITEMS, HUNT_BONUS].map((item) => {
              const found = progress.found.includes(item.id);
              const photo = photos[`${group.label}:${item.id}`];
              const bonus = item.id === HUNT_BONUS.id;
              return (
                <div className={`sh-hunt-item ${found ? "is-done" : ""} ${bonus ? "is-bonus" : ""}`} key={item.id}>
                  <label className="sh-hunt-photo">
                    {photo ? <img src={photo} alt="" /> : <span aria-hidden="true">{item.emoji}</span>}
                    <span className="sr-only">Take a photo of {item.label}</span>
                    <input
                      className="sr-only"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(event) => takePhoto(item.id, event)}
                    />
                  </label>
                  <span className="sh-hunt-label">
                    {item.label}
                    {bonus && <small>Optional</small>}
                  </span>
                  <button
                    type="button"
                    className={`sh-hunt-check ${found ? "is-done" : ""}`}
                    aria-pressed={found}
                    aria-label={found ? `Uncheck ${item.label}` : `Mark ${item.label} as found`}
                    onClick={() => void toggle(item.id, !found)}
                  >
                    {found ? "✓" : ""}
                  </button>
                </div>
              );
            })}
          </div>
          {error && <p className="sh-error">{error}</p>}
        </section>

        <section className="activity-return">
          <p>WHEN YOU’RE DONE</p>
          <h2>Bring your photos back.</h2>
          <span>Return to the table together, share the stories behind your finds, and claim your prize.</span>
          <strong>Leave objects where they are — just take photos.</strong>
        </section>

        <div className="profile-actions">
          <ActionButton
            tone="orange"
            disabled={!allFound || busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await dispatch({ type: "claim", group: group.label });
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
              setBusy(false);
            }}
          >
            {allFound ? "We’re at the table — claim our prize" : `Find ${HUNT_ITEMS.length - foundCore} more to claim`}
          </ActionButton>
          <ActionButton onClick={() => navigate("/group")}>Back to my group</ActionButton>
        </div>
      </div>
    </main>
  );
}
