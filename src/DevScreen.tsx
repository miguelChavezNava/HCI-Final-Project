import { useEffect, useMemo, useState } from "react";
import {
  buildGroups,
  clearAll,
  getGroups,
  getPeople,
  saveGroups,
  seedDemo,
  subscribe,
  type GroupingDriver,
  type GroupingResult,
  type Person,
} from "./dataStore";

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

function hand(value: number): string {
  return `${value.toFixed(1)}"`;
}

/** Live data from the shared store, kept in sync as people check in / submit. */
function useStore() {
  const [people, setPeople] = useState<Person[]>([]);
  const [groups, setGroups] = useState<GroupingResult | null>(null);

  useEffect(() => {
    const refresh = () => {
      setPeople(getPeople());
      setGroups(getGroups());
    };
    refresh();
    return subscribe(refresh);
  }, []);

  return { people, groups };
}

export default function DevScreen() {
  const { people, groups } = useStore();

  const [driver, setDriver] = useState<GroupingDriver>("count");
  const [numGroups, setNumGroups] = useState(3);
  const [groupSize, setGroupSize] = useState(4);

  const total = people.length;
  const withProfiles = people.filter((person) => person.hasProfile).length;
  const awaiting = total - withProfiles;

  // Live read-out of what the OTHER knob works out to, so the facilitator can
  // see the trade-off before committing.
  const preview = useMemo(() => {
    if (total === 0) return null;
    if (driver === "count") {
      const g = Math.min(Math.max(Math.round(numGroups), 1), total);
      return `≈ ${Math.ceil(total / g)} people per group`;
    }
    const s = Math.max(Math.round(groupSize), 1);
    return `≈ ${Math.max(Math.ceil(total / s), 1)} groups`;
  }, [driver, numGroups, groupSize, total]);

  const runGrouping = () => {
    if (total === 0) return;
    const value = driver === "count" ? numGroups : groupSize;
    saveGroups(buildGroups(people, driver, value));
  };

  return (
    <main className="page-shell">
      <div className="dev-page">
        <header className="intro dev-intro">
          <p className="eyebrow">FACILITATOR DASHBOARD</p>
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
                  type="number"
                  min={1}
                  max={Math.max(total, 1)}
                  value={numGroups}
                  onChange={(event) => setNumGroups(Number(event.target.value) || 1)}
                />
              </label>
            ) : (
              <label className="dev-field">
                <span className="field-label">People per group?</span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(total, 1)}
                  value={groupSize}
                  onChange={(event) => setGroupSize(Number(event.target.value) || 1)}
                />
              </label>
            )}
            <p className="dev-knob-readout">{preview ?? "Waiting for check-ins…"}</p>
          </div>

          <button
            type="button"
            className="action-button action-button--blue dev-run"
            onClick={runGrouping}
            disabled={total === 0}
          >
            <span>{groups ? "Re-create groups" : "Create groups"}</span>
            <Arrow />
          </button>
          <p className="dev-note">Grouped by hand length — closest sizes land together.</p>
        </section>

        {/* ---- Group results preview ---- */}
        {groups && groups.groups.length > 0 && (
          <section className="dev-results" aria-label="Group results">
            <div className="dev-section-heading">
              <h2>Group results</h2>
              <p>
                {groups.groups.length} groups ·{" "}
                {groups.driver === "count"
                  ? `set to ${groups.value} groups`
                  : `aiming for ${groups.value} per group`}
              </p>
            </div>

            <div className="dev-group-list">
              {groups.groups.map((group) => (
                <article className="dev-group" key={group.label}>
                  <header className="dev-group-head">
                    <h3>{group.label}</h3>
                    <span>
                      {group.members.length} people · hands {hand(group.minHand)}–
                      {hand(group.maxHand)}
                    </span>
                  </header>
                  <ul className="dev-group-members">
                    {group.members.map((member) => (
                      <li key={member.id}>
                        <span className="dev-chip-avatar">{initialsOf(member)}</span>
                        <span className="dev-member-name">{member.name ?? member.id}</span>
                        <span className="dev-member-hand">{hand(member.handLength)}</span>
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
              </div>
              {[...people]
                .sort((a, b) => a.registeredAt - b.registeredAt)
                .map((person) => (
                  <div className="dev-row" role="row" key={person.id}>
                    <span role="cell" className="dev-cell-id">
                      {person.id}
                    </span>
                    <span role="cell">{person.name ?? "—"}</span>
                    <span role="cell">{hand(person.handLength)}</span>
                    <span role="cell">
                      <span
                        className={`dev-badge ${person.hasProfile ? "dev-badge--done" : "dev-badge--wait"}`}
                      >
                        {person.hasProfile ? "Complete" : "Waiting"}
                      </span>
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
            <button type="button" className="dev-ghost-button" onClick={() => seedDemo(8)}>
              Add 8 demo people
            </button>
            <button
              type="button"
              className="dev-ghost-button dev-ghost-button--danger"
              onClick={() => {
                if (window.confirm("Clear all check-ins and groups?")) clearAll();
              }}
            >
              Clear all
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
