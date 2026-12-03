/**
 * Facilitator dashboard for the live event (#/host).
 *
 * Builds on the team's original dev screen (src/DevScreen.tsx, left untouched)
 * and adds what the event needs: rounds of groups, adding latecomers, live hunt
 * progress and prize claims, removing a person, and an anonymous CSV export for
 * the user evaluation.
 */
import { useMemo, useState } from "react";
import { HUNT_BONUS, HUNT_ITEMS } from "./content";
import {
  buildGroups,
  closestGroup,
  dispatch,
  groupOf,
  seedDemo,
  useStore,
  type Group,
  type GroupingDriver,
  type Person,
  type State,
} from "./store";
import { qrDataUrl } from "./qr";
import { phoneBaseUrl } from "./ScanStation";
import { Arrow, initialsOf, inches } from "./ui";

const time = (ms?: number) =>
  ms ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

function exportCsv(state: State) {
  // Anonymous on purpose: no names, countries, interests or photos.
  const header = [
    "person",
    "hand_length_in",
    "checked_in",
    "profile_shared",
    "minutes_to_profile",
    "group",
    "round",
    "icebreakers_next",
    "icebreakers_passed",
    "group_items_found",
    "group_bonus_found",
    "group_prize_claimed",
  ];
  const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : "");
  const rows = state.people.map((p) => {
    const g = groupOf(state, p.id);
    const hunt = g ? state.hunts[g.label] : undefined;
    return [
      p.id,
      p.handLength,
      iso(p.registeredAt),
      iso(p.profileAt),
      p.profileAt ? ((p.profileAt - p.registeredAt) / 60000).toFixed(1) : "",
      g?.label ?? "",
      g?.round ?? "",
      p.icebreakersAsked ?? 0,
      p.icebreakersPassed ?? 0,
      hunt ? HUNT_ITEMS.filter((i) => hunt.found.includes(i.id)).length : 0,
      hunt?.found.includes(HUNT_BONUS.id) ? "yes" : "no",
      iso(hunt?.claimedAt),
    ];
  });
  const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `samehand-evaluation-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function GroupCard({ group, state }: { group: Group; state: State }) {
  const hunt = state.hunts[group.label] ?? { found: [] };
  const found = HUNT_ITEMS.filter((item) => hunt.found.includes(item.id)).length;
  const members = group.memberIds
    .map((id) => state.people.find((p) => p.id === id))
    .filter((p): p is Person => Boolean(p));
  return (
    <article className="dev-group sh-host-group" style={{ borderTopColor: group.color }}>
      <header className="dev-group-head">
        <h3>{group.label}</h3>
        <span>
          Round {group.round} · {members.length} people · hands {inches(group.minHand)}–{inches(group.maxHand)}
        </span>
      </header>
      <ul className="dev-group-members">
        {members.map((member) => (
          <li key={member.id}>
            <span className="dev-chip-avatar">{initialsOf(member)}</span>
            <span className="dev-member-name">{member.name ?? member.id}</span>
            <span className="dev-member-hand">{inches(member.handLength)}</span>
          </li>
        ))}
        {members.length === 0 && <li className="sh-note">Everyone left this group.</li>}
      </ul>
      <div className="sh-host-hunt">
        <div className="sh-progress" aria-hidden="true">
          <span style={{ width: `${(found / HUNT_ITEMS.length) * 100}%`, background: group.color }} />
        </div>
        <p className={hunt.claimedAt ? "sh-host-claimed" : "sh-note"}>
          {hunt.claimedAt
            ? `🎁 Prize claimed at ${time(hunt.claimedAt)}`
            : hunt.startedAt
              ? `Hunt: ${found}/${HUNT_ITEMS.length} found`
              : "Hunt not started"}
          {hunt.found.includes(HUNT_BONUS.id) && " · 🦎 bonus"}
        </p>
      </div>
    </article>
  );
}

export default function HostDashboard() {
  const { state, lanUrl, mode } = useStore();
  const { people, groups } = state;

  const [driver, setDriver] = useState<GroupingDriver>("size");
  const [numGroups, setNumGroups] = useState(2);
  const [groupSize, setGroupSize] = useState(4);
  const [includeDrafting, setIncludeDrafting] = useState(false);
  const [message, setMessage] = useState("");

  const grouped = new Set(groups.flatMap((g) => g.memberIds));
  const ungrouped = people.filter((p) => !grouped.has(p.id));
  const ready = ungrouped.filter((p) => p.hasProfile);
  const drafting = ungrouped.filter((p) => !p.hasProfile);
  const pool = includeDrafting ? ungrouped : ready;
  const claimed = groups.filter((g) => state.hunts[g.label]?.claimedAt).length;
  const nextNumber = groups.reduce((max, g) => Math.max(max, g.number), 0) + 1;
  const nextRound = groups.reduce((max, g) => Math.max(max, g.round), 0) + 1;

  const preview = useMemo(() => {
    if (pool.length === 0) return "No one is waiting to be grouped.";
    const made = buildGroups(pool, driver, driver === "count" ? numGroups : groupSize);
    const sizes = made.map((g) => g.memberIds.length);
    return `${pool.length} people → ${made.length} group${made.length === 1 ? "" : "s"} of ${Math.min(...sizes)}${
      Math.min(...sizes) === Math.max(...sizes) ? "" : `–${Math.max(...sizes)}`
    }`;
  }, [pool, driver, numGroups, groupSize]);

  const run = async (op: Parameters<typeof dispatch>[0], done: string) => {
    setMessage("");
    try {
      await dispatch(op);
      setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const groupNewArrivals = () => {
    const made = buildGroups(pool, driver, driver === "count" ? numGroups : groupSize, nextNumber, nextRound);
    void run({ type: "addGroups", groups: made }, `Round ${nextRound}: ${made.length} new group(s). Phones update now.`);
  };

  const regroupEveryone = () => {
    if (!window.confirm("Regroup EVERYONE from scratch? All current groups and hunt progress are replaced.")) return;
    const everyone = people.filter((p) => p.hasProfile || includeDrafting);
    const made = buildGroups(everyone, driver, driver === "count" ? numGroups : groupSize, 1, 1);
    void run({ type: "replaceGroups", groups: made }, `Regrouped everyone into ${made.length} group(s).`);
  };

  return (
    <main className="page-shell">
      <div className="dev-page sh-host">
        <header className="intro dev-intro">
          <p className="eyebrow">FACILITATOR DASHBOARD</p>
          <h1>Run the event.</h1>
          <p className="intro-copy">
            Check people in at the scan station, group each round by hand length, and follow every
            group’s hunt.
          </p>
          <p className={`sh-host-conn ${mode === "server" ? "" : "is-local"}`}>
            {mode === "server" ? (
              <>
                ● Live across devices. Phones must be on the same Wi-Fi and reach{" "}
                <strong>{lanUrl ?? "this laptop"}</strong>. Test it first at <a href="#/check">#/check</a>.
              </>
            ) : (
              "● Single-device mode: no event server found, so data stays in this browser only."
            )}
          </p>
          {mode === "server" && (
            <div className="sh-sheet-qr">
              <img src={qrDataUrl(`${phoneBaseUrl(lanUrl)}#/check`)} alt="QR code for the phone connection check" />
              <p>
                Before visitors arrive, scan this with a phone on the event Wi-Fi.
                <br />
                It should say “This phone is connected.”
              </p>
            </div>
          )}
          <p className="sh-note">
            Open the <a href="#/scan">scan station</a> on the laptop by the scanner · Print{" "}
            <a href="#/print">signs and posters</a>
          </p>
        </header>

        <section className="dev-stats sh-host-stats" aria-label="Live counts">
          <div className="dev-stat">
            <span className="dev-stat-num">{people.length}</span>
            <span className="dev-stat-label">Checked in</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">{drafting.length}</span>
            <span className="dev-stat-label">Writing profile</span>
          </div>
          <div className="dev-stat dev-stat--accent">
            <span className="dev-stat-num">{ready.length}</span>
            <span className="dev-stat-label">Ready to group</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">
              {claimed}/{groups.length}
            </span>
            <span className="dev-stat-label">Prizes claimed</span>
          </div>
        </section>

        <section className="dev-card" aria-labelledby="sh-grouping">
          <h2 className="dev-card-title" id="sh-grouping">
            Group the next round
          </h2>
          <div className="dev-toggle" role="group" aria-label="What to control">
            <button
              type="button"
              className={`dev-toggle-option ${driver === "size" ? "is-active" : ""}`}
              onClick={() => setDriver("size")}
              aria-pressed={driver === "size"}
            >
              People per group
            </button>
            <button
              type="button"
              className={`dev-toggle-option ${driver === "count" ? "is-active" : ""}`}
              onClick={() => setDriver("count")}
              aria-pressed={driver === "count"}
            >
              Number of groups
            </button>
          </div>
          <div className="dev-knob">
            <label className="dev-field">
              <span className="field-label">{driver === "size" ? "People per group?" : "How many groups?"}</span>
              <input
                type="number"
                min={1}
                max={Math.max(pool.length, 1)}
                value={driver === "size" ? groupSize : numGroups}
                onChange={(event) => {
                  const value = Math.max(Number(event.target.value) || 1, 1);
                  if (driver === "size") setGroupSize(value);
                  else setNumGroups(value);
                }}
              />
            </label>
            <p className="dev-knob-readout">{preview}</p>
          </div>
          <label className="sh-host-check">
            <input type="checkbox" checked={includeDrafting} onChange={(e) => setIncludeDrafting(e.target.checked)} />
            Also group people still writing their profile ({drafting.length})
          </label>
          <button
            type="button"
            className="action-button action-button--blue dev-run"
            onClick={groupNewArrivals}
            disabled={pool.length === 0}
          >
            <span>
              {pool.length === 0
                ? "No one waiting to group"
                : `Group ${pool.length} new arrival${pool.length === 1 ? "" : "s"}`}
            </span>
            <Arrow />
          </button>
          <p className="dev-note">
            Closest hand lengths land together. Earlier groups and their hunts are kept; new groups
            continue the numbering (Group {String(nextNumber).padStart(2, "0")} next).
          </p>
          {message && (
            <p className="sh-host-message" role="status">
              {message}
            </p>
          )}
        </section>

        {groups.length > 0 && (
          <section className="dev-results" aria-label="Groups">
            <div className="dev-section-heading">
              <h2>Groups</h2>
              <p>
                {groups.length} groups · {claimed} finished
              </p>
            </div>
            <div className="dev-group-list">
              {[...groups].reverse().map((group) => (
                <GroupCard key={group.label} group={group} state={state} />
              ))}
            </div>
          </section>
        )}

        <section className="dev-results" aria-label="Everyone checked in">
          <div className="dev-section-heading">
            <h2>Checked in</h2>
            <p>Updates live as people scan in and share profiles</p>
          </div>
          {people.length === 0 ? (
            <p className="dev-empty">No one has checked in yet. Open the scan station to start.</p>
          ) : (
            <div className="dev-table sh-host-table" role="table" aria-label="Registered people">
              <div className="dev-row dev-row--head" role="row">
                <span role="columnheader">ID</span>
                <span role="columnheader">Name</span>
                <span role="columnheader">Hand</span>
                <span role="columnheader">Profile</span>
                <span role="columnheader">Group</span>
                <span role="columnheader">
                  <span className="sr-only">Actions</span>
                </span>
              </div>
              {[...people]
                .sort((a, b) => a.registeredAt - b.registeredAt)
                .map((person) => {
                  const g = groupOf(state, person.id);
                  const suggestion = !g && person.hasProfile ? closestGroup(state, person) : undefined;
                  return (
                    <div className="dev-row" role="row" key={person.id}>
                      <span role="cell" className="dev-cell-id">
                        {person.id}
                      </span>
                      <span role="cell">{person.name ?? "—"}</span>
                      <span role="cell">{inches(person.handLength)}</span>
                      <span role="cell">
                        <span className={`dev-badge ${person.hasProfile ? "dev-badge--done" : "dev-badge--wait"}`}>
                          {person.hasProfile ? "Shared" : "Writing"}
                        </span>
                      </span>
                      <span role="cell">
                        {g ? (
                          <span className="sh-host-chip" style={{ background: g.color }}>
                            {g.label.replace("Group ", "G")}
                          </span>
                        ) : suggestion ? (
                          <button
                            type="button"
                            className="dev-ghost-button sh-host-small"
                            title="Add this latecomer to the open group with the closest hand sizes"
                            onClick={() =>
                              void run(
                                { type: "assign", id: person.id, group: suggestion.label },
                                `${person.name ?? person.id} added to ${suggestion.label}.`,
                              )
                            }
                          >
                            + {suggestion.label.replace("Group ", "G")}
                          </button>
                        ) : (
                          "—"
                        )}
                      </span>
                      <span role="cell">
                        <button
                          type="button"
                          className="sh-host-remove"
                          aria-label={`Remove ${person.id} and delete their data`}
                          onClick={() => {
                            if (window.confirm(`Remove ${person.name ?? person.id} and delete their data?`))
                              void run({ type: "leave", id: person.id }, `${person.id} removed.`);
                          }}
                        >
                          ✕
                        </button>
                      </span>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        <section className="dev-tools" aria-label="Evaluation and end of event">
          <p className="dev-tools-label">Evaluation & end of event</p>
          <div className="dev-tools-row">
            <button type="button" className="dev-ghost-button" onClick={() => exportCsv(state)} disabled={people.length === 0}>
              Download anonymous CSV
            </button>
            <button type="button" className="dev-ghost-button" onClick={regroupEveryone} disabled={people.length === 0}>
              Regroup everyone from scratch
            </button>
            <button
              type="button"
              className="dev-ghost-button dev-ghost-button--danger"
              onClick={() => {
                if (window.confirm("Delete ALL check-ins, hand data, profiles and groups? Do this when the event ends."))
                  void run({ type: "clear" }, "All event data deleted.");
              }}
            >
              Delete all data (end of event)
            </button>
          </div>
          <p className="dev-tools-label sh-host-rehearse">Rehearsal only</p>
          <div className="dev-tools-row">
            <button type="button" className="dev-ghost-button" onClick={() => void seedDemo(8)}>
              Add 8 demo people
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
