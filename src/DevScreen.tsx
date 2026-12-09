import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AuthError, adminLogin, adminToken, fetchAdminStatus } from "./api";
import {
  buildGroups,
  clearAll,
  getGroups,
  getPeople,
  movePerson,
  removePerson,
  saveGroups,
  seedDemo,
  subscribe,
  type GroupingDriver,
  type GroupingResult,
  type Person,
} from "./dataStore";
import ConfirmDialog from "./ConfirmDialog";
import MoveDialog, { type MoveOption } from "./MoveDialog";
import QrPanel from "./QrPanel";
import HandprintDevice from "./HandprintDevice";

function Arrow() {
  return (
    <span className="button-arrow" aria-hidden="true">
      ↗
    </span>
  );
}

function initialsOf(person: Person): string {
  if (person.name) {
    return person.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");
  }
  return person.id.replace(/\D/g, "").slice(-2) || "··";
}

function hand(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)} in`;
}

/** Live data from the shared server, kept in sync as people check in / submit. */
function useStore(onLocked: () => void) {
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<GroupingResult | null>(null);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const [nextPeople, nextGroups] = await Promise.all([getPeople(), getGroups()]);
        if (cancelled) return;
        setPeople(nextPeople);
        setGroups(nextGroups);
        setConnected(true);
      } catch (problem) {
        if (cancelled) return;
        // Signed out (for example the server restarted): back to the sign-in screen.
        if (problem instanceof AuthError) onLocked();
        else setConnected(false);
      }
    };
    refresh();
    const unsubscribe = subscribe(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  return { people, groups, connected };
}

function Dashboard({ onLocked }: { onLocked: () => void }) {
  const { people, groups, connected } = useStore(onLocked);

  const [driver, setDriver] = useState<GroupingDriver>("count");
  // Plain text boxes: you can clear them and type freely. The number is read from the text.
  const [numGroupsText, setNumGroupsText] = useState("3");
  const [groupSizeText, setGroupSizeText] = useState("4");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [toRemove, setToRemove] = useState<Person | null>(null);
  const [removing, setRemoving] = useState(false);
  const [toMove, setToMove] = useState<Person | null>(null);
  const [moving, setMoving] = useState(false);

  const total = people.length;
  const withProfiles = people.filter((person) => person.hasProfile).length;
  const awaiting = total - withProfiles;

  // Groups are permanent once created, so only people with a finished profile who are not in a
  // group yet are available to group. Everyone else is left exactly where they are.
  const groupedIds = useMemo(
    () => new Set((groups?.groups ?? []).flatMap((group) => group.members.map((m) => m.id))),
    [groups],
  );
  const ready = useMemo(
    () => people.filter((person) => person.hasProfile && !groupedIds.has(person.id)),
    [people, groupedIds],
  );
  const existingGroups = groups?.groups.length ?? 0;
  const groupNumberOf = (id: string) => {
    const index = (groups?.groups ?? []).findIndex((group) => group.members.some((m) => m.id === id));
    return index === -1 ? null : index + 1;
  };

  // The typed number, or null if the box is empty or zero.
  const toCount = (text: string) => {
    const value = parseInt(text, 10);
    return Number.isFinite(value) && value >= 1 ? value : null;
  };
  const numGroups = toCount(numGroupsText);
  const groupSize = toCount(groupSizeText);
  const chosen = driver === "count" ? numGroups : groupSize;

  // Live read-out of what the OTHER knob works out to, so the facilitator can
  // see the trade-off before committing.
  const preview = useMemo(() => {
    if (ready.length === 0 || chosen === null) return null;
    if (driver === "count") {
      const g = Math.min(chosen, ready.length);
      return `≈ ${Math.ceil(ready.length / g)} people per group`;
    }
    return `≈ ${Math.max(Math.ceil(ready.length / chosen), 1)} groups`;
  }, [driver, chosen, ready.length]);

  const runGrouping = async () => {
    if (ready.length === 0 || busy || chosen === null) return;
    setBusy(true);
    setError("");
    try {
      await saveGroups(buildGroups(ready, driver, chosen, existingGroups));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t create the groups.");
    } finally {
      setBusy(false);
    }
  };

  const addDemoPeople = async () => {
    setBusy(true);
    setError("");
    try {
      await seedDemo(8);
    } catch {
      setError("Couldn’t add the demo people.");
    } finally {
      setBusy(false);
    }
  };

  // Where can this person go? Every other group, or a brand new one.
  const moveOptions = (person: Person): MoveOption[] => {
    const here = groupNumberOf(person.id);
    const options: MoveOption[] = (groups?.groups ?? [])
      .map((group, index) => ({
        value: index + 1,
        label: `${group.label} · ${group.members.length} ${group.members.length === 1 ? "person" : "people"}`,
      }))
      .filter((option) => option.value !== here);
    options.push({ value: "new", label: "A new group" });
    return options;
  };

  const confirmMove = async (target: number | "new") => {
    if (!toMove) return;
    setMoving(true);
    setError("");
    try {
      await movePerson(toMove.id, target);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t move that person.");
    } finally {
      setMoving(false);
      setToMove(null);
    }
  };

  const confirmRemove = async () => {
    if (!toRemove) return;
    setRemoving(true);
    setError("");
    try {
      await removePerson(toRemove.id);
    } catch {
      setError("Couldn’t remove that person. They may already be gone.");
    } finally {
      setRemoving(false);
      setToRemove(null);
    }
  };

  const clearEverything = async () => {
    if (
      !window.confirm(
        "Clear all check-ins and groups? Anyone who is waiting or already in a group will have to start over.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await clearAll();
    } catch {
      setError("Couldn’t clear the data.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="page-shell">
      <div className="dev-page">
        <header className="intro dev-intro">
          <p className="eyebrow">SAMEHAND · FACILITATOR DASHBOARD</p>
          <h1>Group everyone.</h1>
          <p className="intro-copy">
            Watch people check in, then split them into groups by hand length.
          </p>
        </header>

        {/* ---- Live counts ---- */}
        <section className="dev-stats" aria-label="Live counts">
          <div className="dev-stat">
            <span className="dev-stat-num">{total}</span>
            <span className="dev-stat-label">Checked in</span>
          </div>
          <div className="dev-stat dev-stat--accent">
            <span className="dev-stat-num">{withProfiles}</span>
            <span className="dev-stat-label">Profiles complete</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">{awaiting}</span>
            <span className="dev-stat-label">Awaiting profile</span>
          </div>
        </section>

        {import.meta.env.MODE === "demo" ? (
          <section className="dev-card">
            <h2 className="dev-card-title">Hand station</h2>
            <p className="dev-note">
              At a real event, a hardware reader estimates each guest’s hand size. This online demo has no reader. Use the QR screen below to check in a guest: type a hand length, or leave it empty for a random one.
            </p>
          </section>
        ) : (
        <>
        <section className="dev-card"><h2 className="dev-card-title">Hand platform</h2><p className="dev-note">The station prepares an estimate and a QR automatically. A guest’s scan saves the current estimate and opens their profile.</p><a className="action-button action-button--orange dev-run" href="#/station">Open hand station ↗</a></section>
        <details className="dev-card"><summary>Reader diagnostics and controls</summary><HandprintDevice onCapture={() => {window.location.hash="/station";}} onLocked={onLocked} /></details>
        </>
        )}

        {/* ---- Check-in QR codes ---- */}
        <section className="dev-card" aria-labelledby="qr-label">
          <h2 className="dev-card-title" id="qr-label">
            Check-in QR codes
          </h2>
          <p className="dev-note">
            Make a personal QR code for each person (with their hand length) so they can open the
            site on their phone already checked in.
          </p>
          <button type="button" className="action-button action-button--orange dev-run" onClick={() => setShowQr(true)}>
            <span>Open QR screen</span>
            <Arrow />
          </button>
        </section>

        {/* ---- Grouping controls ---- */}
        <section className="dev-card" aria-labelledby="grouping-label">
          <h2 className="dev-card-title" id="grouping-label">
            Grouping settings
          </h2>

          <div className="dev-toggle" role="group" aria-label="What to control">
            <button
              type="button"
              className={`dev-toggle-option ${driver === "count" ? "is-active" : ""}`}
              onClick={() => setDriver("count")}
              aria-pressed={driver === "count"}
            >
              Number of groups
            </button>
            <button
              type="button"
              className={`dev-toggle-option ${driver === "size" ? "is-active" : ""}`}
              onClick={() => setDriver("size")}
              aria-pressed={driver === "size"}
            >
              People per group
            </button>
          </div>

          <div className="dev-knob">
            {driver === "count" ? (
              <label className="dev-field">
                <span className="field-label">How many groups?</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={numGroupsText}
                  onChange={(event) => setNumGroupsText(event.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </label>
            ) : (
              <label className="dev-field">
                <span className="field-label">People per group?</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={groupSizeText}
                  onChange={(event) => setGroupSizeText(event.target.value.replace(/\D/g, "").slice(0, 3))}
                />
              </label>
            )}
            <p className="dev-knob-readout">
              {chosen === null
                ? "Type a whole number, 1 or more."
                : (preview ?? "No one is ready to group yet…")}
            </p>
          </div>

          <button
            type="button"
            className="action-button action-button--blue dev-run"
            onClick={runGrouping}
            disabled={ready.length === 0 || busy || chosen === null}
          >
            <span>{existingGroups > 0 ? "Group new arrivals" : "Create groups"}</span>
            <Arrow />
          </button>
          <p className="dev-note">
            {ready.length} ready to group · {groupedIds.size} already in groups. Grouped by hand
            length — closest sizes land together.
            {existingGroups > 0 &&
              " Existing groups are locked: only people who aren’t in a group yet are added, in new groups."}
          </p>
          {!connected && (
            <p className="dev-note" role="alert">
              Can’t reach the server. Retrying…
            </p>
          )}
          {error && (
            <p className="dev-note" role="alert">
              {error}
            </p>
          )}
        </section>

        {/* ---- Group results preview ---- */}
        {groups && groups.groups.length > 0 && (
          <section className="dev-results" aria-label="Group results">
            <div className="dev-section-heading">
              <h2>Group results</h2>
              <p>
                {groups.groups.length} {groups.groups.length === 1 ? "group" : "groups"} · last run{" "}
                {groups.driver === "count"
                  ? `set to ${groups.value} ${groups.value === 1 ? "group" : "groups"}`
                  : `aiming for ${groups.value} per group`}
              </p>
            </div>

            <div className="dev-group-list">
              {groups.groups.map((group) => (
                <article className="dev-group" key={group.label}>
                  <header className="dev-group-head">
                    <h3>{group.label}</h3>
                    <span>
                      {group.members.length} {group.members.length === 1 ? "person" : "people"}
                      {group.minHand !== null && group.maxHand !== null
                        ? ` · hands ${hand(group.minHand)}–${hand(group.maxHand)}`
                        : ""}
                    </span>
                  </header>
                  <ul className="dev-group-members">
                    {group.members.map((member) => (
                      <li key={member.id}>
                        <span className="dev-chip-avatar">{initialsOf(member)}</span>
                        <span className="dev-member-name">{member.name ?? member.id}</span>
                        <span className="dev-member-hand">{hand(member.handLength)}</span>
                        <button
                          type="button"
                          className="dev-move"
                          aria-label={`Move ${member.name ?? member.id} to another group`}
                          onClick={() => setToMove(member)}
                        >
                          Move
                        </button>
                        <button
                          type="button"
                          className="dev-remove"
                          aria-label={`Remove ${member.name ?? member.id}`}
                          onClick={() => setToRemove(member)}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* ---- Live check-in list ---- */}
        <section className="dev-results" aria-label="Everyone checked in">
          <div className="dev-section-heading">
            <h2>Checked in</h2>
            <p>Updates live as people scan in and submit profiles</p>
          </div>

          {total === 0 ? (
            <p className="dev-empty">
              No one has checked in yet. As people scan their hand and create a profile, they’ll
              appear here.
            </p>
          ) : (
            <div className="dev-table" role="table" aria-label="Registered people">
              <div className="dev-row dev-row--head" role="row">
                <span role="columnheader">ID</span>
                <span role="columnheader">Name</span>
                <span role="columnheader">Hand</span>
                <span role="columnheader">Profile</span>
                <span role="columnheader" aria-label="Actions" />
              </div>
              {[...people]
                .sort((a, b) => a.registeredAt - b.registeredAt)
                .map((person) => (
                  <div className="dev-row" role="row" key={person.id}>
                    <span role="cell" className="dev-cell-id">
                      {person.id}
                    </span>
                    <span role="cell">{person.name ?? "—"}</span>
                    <span role="cell">{hand(person.handLength)}{person.handMeasurement?.validationStatus === "not_validated" && <small className="handprint-estimate-label">{person.handMeasurement.simulatedWithinBand ? "Simulated within-range estimate" : "Prototype estimate"}</small>}</span>
                    <span role="cell">
                      <span
                        className={`dev-badge ${person.hasProfile ? "dev-badge--done" : "dev-badge--wait"}`}
                      >
                        {person.hasProfile ? "Complete" : "Waiting"}
                      </span>
                    </span>
                    <span role="cell" className="dev-row-actions">
                      {person.hasProfile && !groupedIds.has(person.id) && existingGroups > 0 && (
                        <button
                          type="button"
                          className="dev-move"
                          aria-label={`Add ${person.name ?? person.id} to a group`}
                          onClick={() => setToMove(person)}
                        >
                          Add to group
                        </button>
                      )}
                      <button
                        type="button"
                        className="dev-remove"
                        aria-label={`Remove ${person.name ?? person.id}`}
                        onClick={() => setToRemove(person)}
                      >
                        Remove
                      </button>
                    </span>
                  </div>
                ))}
            </div>
          )}
        </section>

        {/* ---- Testing tools (remove before the real event if you like) ---- */}
        <section className="dev-tools" aria-label="Testing tools">
          <p className="dev-tools-label">Testing tools</p>
          <div className="dev-tools-row">
            <button
              type="button"
              className="dev-ghost-button"
              onClick={addDemoPeople}
              disabled={busy}
            >
              Add 8 demo people
            </button>
            <button
              type="button"
              className="dev-ghost-button dev-ghost-button--danger"
              onClick={clearEverything}
              disabled={busy}
            >
              Clear all
            </button>
          </div>
        </section>
      </div>

      {showQr && <QrPanel onClose={() => setShowQr(false)} />}
      {toMove && (
        <MoveDialog
          name={toMove.name ?? toMove.id}
          currentLabel={
            groupNumberOf(toMove.id) === null
              ? null
              : (groups?.groups[(groupNumberOf(toMove.id) ?? 1) - 1]?.label ?? null)
          }
          options={moveOptions(toMove)}
          busy={moving}
          onMove={confirmMove}
          onCancel={() => setToMove(null)}
        />
      )}
      {toRemove && (
        <ConfirmDialog
          title={`Remove ${toRemove.name ?? toRemove.id}?`}
          message={`Their profile and hand length will be deleted${
            groupedIds.has(toRemove.id) ? " and their group will get one person smaller" : ""
          }. Their phone will go back to the start page.`}
          confirmLabel="Remove"
          busy={removing}
          onConfirm={confirmRemove}
          onCancel={() => setToRemove(null)}
        />
      )}
    </main>
  );
}

/* ---------- Sign-in ---------- */

// The dashboard is open on the computer that runs the site. On any other device it asks for the
// facilitator passcode (set in server/config.json).
export default function DevScreen() {
  const [phase, setPhase] = useState<"checking" | "locked" | "open" | "unreachable">("checking");
  const [passcodeSet, setPasscodeSet] = useState(true);
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const check = () => {
    setPhase("checking");
    fetchAdminStatus()
      .then((status) => {
        setPasscodeSet(status.passcodeSet);
        setPhase(status.admin ? "open" : "locked");
      })
      .catch(() => setPhase("unreachable"));
  };
  useEffect(check, []);

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await adminLogin(passcode);
      setPasscode("");
      setPhase("open");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Couldn’t sign in.");
    } finally {
      setBusy(false);
    }
  };

  if (phase === "open") {
    return (
      <Dashboard
        onLocked={() => {
          adminToken.clear();
          setPhase("locked");
        }}
      />
    );
  }

  return (
    <main className="page-shell">
      <div className="dev-page dev-signin">
        <p className="eyebrow">SAMEHAND · FACILITATOR DASHBOARD</p>
        {phase === "checking" && <p className="dev-note">Checking access…</p>}
        {phase === "unreachable" && (
          <>
            <header className="intro dev-intro">
              <h1>Can’t reach the server.</h1>
            </header>
            <button type="button" className="action-button action-button--blue dev-run" onClick={check}>
              <span>Try again</span>
              <Arrow />
            </button>
          </>
        )}
        {phase === "locked" && (
          <form onSubmit={signIn} className="dev-signin-form">
            <header className="intro dev-intro">
              <h1>Facilitator sign-in.</h1>
            </header>
            {passcodeSet ? (
              <>
                <p className="dev-note">
                  Enter the facilitator passcode to manage this station.
                </p>
                <label className="dev-field">
                  <span className="field-label">Passcode</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    autoFocus
                    value={passcode}
                    onChange={(event) => setPasscode(event.target.value)}
                  />
                </label>
                {error && (
                  <p className="dev-note" role="alert">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  className="action-button action-button--blue dev-run"
                  disabled={busy || passcode === ""}
                >
                  <span>{busy ? "Checking…" : "Sign in"}</span>
                  <Arrow />
                </button>
              </>
            ) : (
              <p className="dev-note" role="alert">
                Signing in from other devices is turned off. Open this page on the computer running
                the site, or set <code>facilitatorPasscode</code> in <code>server/config.json</code>.
              </p>
            )}
          </form>
        )}
      </div>
    </main>
  );
}
