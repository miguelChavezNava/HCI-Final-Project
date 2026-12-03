/**
 * Facilitator dashboard for the live event (#/host).
 *
 * Builds on the team's original dev screen (src/DevScreen.tsx, left untouched)
 * and adds what the live event needs:
 *   - "Not grouped" tab: everyone who joined, with where they are (writing profile /
 *     waiting for the scan / waiting for a group, and for how long),
 *   - "Grouped" tab: groups as they form in real time, each member's email status,
 *     and each group's hunt progress and prize,
 *   - real-time grouping settings (on/off, group size, how long people may wait),
 *   - email status + test email, latecomers, removing a person, anonymous CSV export.
 */
import { useEffect, useMemo, useState } from "react";
import { HUNT_BONUS, HUNT_ITEMS } from "./content";
import {
  adminPost,
  buildGroups,
  closestGroup,
  dispatch,
  groupOf,
  isReady,
  nextGroupNumber,
  readyAt,
  seedDemo,
  useStore,
  type Group,
  type Person,
  type State,
} from "./store";
import { qrDataUrl } from "./qr";
import { phoneBaseUrl } from "./ScanStation";
import { Arrow, initialsOf, inches } from "./ui";

const minutesSince = (ms: number, now: number) => Math.max(0, Math.floor((now - ms) / 60000));

const time = (ms?: number) =>
  ms ? new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";

function exportCsv(state: State) {
  // Anonymous on purpose: no names, emails, countries, interests or photos.
  const header = [
    "person",
    "hand_length_in",
    "joined",
    "profile_shared",
    "hand_scanned",
    "minutes_join_to_group_ready",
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
      p.handLength ?? "",
      iso(p.registeredAt),
      iso(p.profileAt),
      iso(p.scannedAt),
      isReady(p) ? ((readyAt(p) - p.registeredAt) / 60000).toFixed(1) : "",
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

type Run = (op: Parameters<typeof dispatch>[0], done: string) => Promise<void>;

function EmailStatus({ person, canSend, onResend }: { person: Person; canSend: boolean; onResend: () => void }) {
  if (!person.email) return <span className="sh-mail sh-mail--none">no email</span>;
  const resend = canSend && (
    <button type="button" className="sh-mail-resend" onClick={onResend} title={`Send the group email to ${person.email} again`}>
      resend
    </button>
  );
  if (person.emailError)
    return (
      <span className="sh-mail sh-mail--error" title={person.emailError}>
        ⚠ not sent {resend}
      </span>
    );
  if (person.emailSentAt)
    return (
      <span className="sh-mail sh-mail--sent">
        ✉ sent {time(person.emailSentAt)} {resend}
      </span>
    );
  return <span className="sh-mail">{canSend ? "sending…" : "email off"}</span>;
}

function GroupCard({
  group,
  state,
  canSend,
  onResend,
  run,
}: {
  group: Group;
  state: State;
  canSend: boolean;
  onResend: (p: Person) => void;
  run: Run;
}) {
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
          {members.length} people · hands {inches(group.minHand)}–{inches(group.maxHand)} · formed {time(group.createdAt)}
          {group.auto ? " · auto" : ""}
        </span>
      </header>
      <ul className="dev-group-members">
        {members.map((member) => (
          <li key={member.id}>
            <span className="dev-chip-avatar">{initialsOf(member)}</span>
            <span className="dev-member-name">
              {member.name ?? member.id} <small className="sh-note">{member.id}</small>
            </span>
            <span className="dev-member-hand">{inches(member.handLength)}</span>
            <EmailStatus person={member} canSend={canSend} onResend={() => onResend(member)} />
            <button
              type="button"
              className="sh-host-remove"
              aria-label={`Remove ${member.id} and delete their data`}
              onClick={() => {
                if (window.confirm(`Remove ${member.name ?? member.id} and delete their data?`))
                  void run({ type: "leave", id: member.id }, `${member.id} removed.`);
              }}
            >
              ✕
            </button>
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

function statusOf(person: Person, now: number) {
  if (!person.hasProfile && typeof person.handLength !== "number") return { label: "Writing profile", tone: "wait" };
  if (!person.hasProfile) return { label: "Scanned · writing profile", tone: "wait" };
  if (typeof person.handLength !== "number") return { label: "Waiting for scan", tone: "scan" };
  return { label: `Ready · waiting ${minutesSince(readyAt(person), now)} min`, tone: "done" };
}

export default function HostDashboard() {
  const { state, lanUrl, mode } = useStore();
  const { people, groups, settings } = state;
  const [tab, setTab] = useState<"waiting" | "grouped">("waiting");
  const [message, setMessage] = useState("");
  const [testTo, setTestTo] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const grouped = new Set(groups.flatMap((g) => g.memberIds));
  const ungrouped = people.filter((p) => !grouped.has(p.id)).sort((a, b) => a.registeredAt - b.registeredAt);
  const writing = ungrouped.filter((p) => !p.hasProfile);
  const toScan = ungrouped.filter((p) => p.hasProfile && typeof p.handLength !== "number");
  const ready = ungrouped.filter(isReady);
  const claimed = groups.filter((g) => state.hunts[g.label]?.claimedAt).length;
  const canSend = mode === "server" && Boolean(state.emailReady);
  const emailFailures = people.filter((p) => grouped.has(p.id) && p.emailError).length;

  const preview = useMemo(() => {
    if (ready.length === 0) return "";
    const made = buildGroups(ready, "size", settings.targetSize);
    return `${ready.length} → ${made.length} group${made.length === 1 ? "" : "s"}`;
  }, [ready, settings.targetSize]);

  const run: Run = async (op, done) => {
    setMessage("");
    try {
      await dispatch(op);
      setMessage(done);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const resend = async (person: Person) => {
    setMessage("");
    try {
      await adminPost("/api/resend", { id: person.id });
      setMessage(`Group email sent again to ${person.name ?? person.id}.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  };

  const groupNow = () => {
    const made = buildGroups(ready, "size", settings.targetSize, nextGroupNumber(state), 1);
    void run({ type: "addGroups", groups: made }, `${made.length} new group(s) formed. Phones and emails update now.`);
  };

  const regroupEveryone = () => {
    if (!window.confirm("Regroup EVERYONE from scratch? All current groups and hunt progress are replaced, and everyone gets a new email.")) return;
    const made = buildGroups(people.filter(isReady), "size", settings.targetSize, 1, 1);
    void run({ type: "replaceGroups", groups: made }, `Regrouped everyone into ${made.length} group(s).`);
  };

  const setSetting = (patch: Partial<typeof settings>, done: string) => void run({ type: "settings", settings: patch }, done);

  return (
    <main className="page-shell">
      <div className="dev-page sh-host">
        <header className="intro dev-intro">
          <p className="eyebrow">FACILITATOR DASHBOARD</p>
          <h1>Run the event.</h1>
          <p className="intro-copy">
            Visitors join from the QR on the big screen, write a profile, get their hand scanned, and are
            grouped automatically by hand size.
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
          <p className="sh-note">
            Open the <a href="#/welcome">big welcome screen (join QR)</a> on the projector · the{" "}
            <a href="#/scan">scan station</a> by the scanner · print <a href="#/print">signs and posters</a>
          </p>
          {mode === "server" && (
            <details className="sh-host-details">
              <summary>Phone connection check</summary>
              <div className="sh-sheet-qr">
                <img src={qrDataUrl(`${phoneBaseUrl(lanUrl)}#/check`)} alt="QR code for the phone connection check" />
                <p>
                  Before visitors arrive, scan this with a phone on the event Wi-Fi.
                  <br />
                  It should say “This phone is connected.”
                </p>
              </div>
            </details>
          )}
        </header>

        <section className="dev-stats sh-host-stats sh-host-stats--5" aria-label="Live counts">
          <div className="dev-stat">
            <span className="dev-stat-num">{people.length}</span>
            <span className="dev-stat-label">Joined</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">{writing.length}</span>
            <span className="dev-stat-label">Writing profile</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">{toScan.length}</span>
            <span className="dev-stat-label">Waiting for scan</span>
          </div>
          <div className="dev-stat dev-stat--accent">
            <span className="dev-stat-num">{ready.length}</span>
            <span className="dev-stat-label">Waiting for group</span>
          </div>
          <div className="dev-stat">
            <span className="dev-stat-num">
              {claimed}/{groups.length}
            </span>
            <span className="dev-stat-label">Groups · prizes</span>
          </div>
        </section>

        <section className={`sh-mail-banner ${canSend ? "" : "is-off"}`} aria-label="Email">
          {mode !== "server" ? (
            <p>✉ Email needs the event server (single-device mode can’t send email).</p>
          ) : state.emailReady ? (
            <>
              <p>
                ✉ <strong>Email is on.</strong> Everyone gets their group by email the moment it forms.
                {emailFailures > 0 && ` ${emailFailures} email(s) failed — see the Grouped tab.`}
              </p>
              <form
                className="sh-mail-test"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setMessage("");
                  try {
                    await adminPost("/api/test-email", { to: testTo.trim() });
                    setMessage(`Test email sent to ${testTo.trim()}. Check the inbox (and spam).`);
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                <input type="email" placeholder="your@email.com" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
                <button type="submit" className="dev-ghost-button" disabled={!testTo.includes("@")}>
                  Send a test email
                </button>
              </form>
            </>
          ) : (
            <p>
              ✉ <strong>Email isn’t set up yet.</strong> Groups still appear on phones. To email them too, add
              your SMTP settings to <code>.env.samehand.local</code> and restart (README → Email).
            </p>
          )}
        </section>

        <section className="dev-card" aria-labelledby="sh-grouping">
          <h2 className="dev-card-title" id="sh-grouping">
            Real-time grouping
          </h2>
          <label className="sh-host-check sh-host-switch">
            <input
              type="checkbox"
              checked={settings.autoGroup}
              onChange={(e) =>
                setSetting(
                  { autoGroup: e.target.checked },
                  e.target.checked ? "Real-time grouping is on." : "Real-time grouping is paused — use “Group now”.",
                )
              }
            />
            <span>
              <strong>Group people automatically</strong> as soon as {settings.targetSize} people with close hand sizes
              are ready (profile shared + hand scanned).
            </span>
          </label>
          <div className="sh-host-settings">
            <label className="dev-field">
              <span className="field-label">Ideal group size</span>
              <input
                type="number"
                min={2}
                max={8}
                value={settings.targetSize}
                onChange={(e) => setSetting({ targetSize: Number(e.target.value) || 4 }, "Group size updated.")}
              />
            </label>
            <label className="dev-field">
              <span className="field-label">Smallest group</span>
              <input
                type="number"
                min={2}
                max={settings.targetSize}
                value={settings.minSize}
                onChange={(e) => setSetting({ minSize: Number(e.target.value) || 3 }, "Smallest group updated.")}
              />
            </label>
            <label className="dev-field">
              <span className="field-label">Max wait (minutes)</span>
              <input
                type="number"
                min={0}
                max={30}
                value={settings.maxWaitMin}
                onChange={(e) => setSetting({ maxWaitMin: Number(e.target.value) }, "Max wait updated.")}
              />
            </label>
          </div>
          <p className="dev-note">
            If someone has waited {settings.maxWaitMin} min, the people waiting form a smaller group (at least{" "}
            {settings.minSize}); if there are fewer than {settings.minSize}, they join the open group with the closest
            hand sizes. Group numbers keep counting up (Group {String(nextGroupNumber(state)).padStart(2, "0")} next).
          </p>
          <button
            type="button"
            className="action-button action-button--blue dev-run"
            onClick={groupNow}
            disabled={ready.length === 0}
          >
            <span>
              {ready.length === 0 ? "No one waiting to group" : `Group the ${ready.length} waiting now (${preview})`}
            </span>
            <Arrow />
          </button>
          {message && (
            <p className="sh-host-message" role="status">
              {message}
            </p>
          )}
        </section>

        <div className="sh-tabs" role="tablist" aria-label="People">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "waiting"}
            className={tab === "waiting" ? "is-active" : ""}
            onClick={() => setTab("waiting")}
          >
            Not grouped <span>{ungrouped.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "grouped"}
            className={tab === "grouped" ? "is-active" : ""}
            onClick={() => setTab("grouped")}
          >
            Grouped <span>{groups.length}</span>
          </button>
        </div>

        {tab === "waiting" && (
          <section className="dev-results" role="tabpanel" aria-label="Not grouped">
            {ungrouped.length === 0 ? (
              <p className="dev-empty">
                {people.length === 0
                  ? "No one has joined yet. Put the welcome screen with the join QR on the projector."
                  : "Everyone who joined is in a group. 🎉"}
              </p>
            ) : (
              <div className="dev-table sh-host-table sh-host-table--wait" role="table" aria-label="Not grouped yet">
                <div className="dev-row dev-row--head" role="row">
                  <span role="columnheader">Code</span>
                  <span role="columnheader">Name</span>
                  <span role="columnheader">Email</span>
                  <span role="columnheader">Hand</span>
                  <span role="columnheader">Status</span>
                  <span role="columnheader">
                    <span className="sr-only">Actions</span>
                  </span>
                </div>
                {ungrouped.map((person) => {
                  const status = statusOf(person, now);
                  const suggestion = isReady(person) ? closestGroup(state, person) : undefined;
                  return (
                    <div className="dev-row" role="row" key={person.id}>
                      <span role="cell" className="dev-cell-id">
                        {person.id}
                      </span>
                      <span role="cell">{person.name ?? "—"}</span>
                      <span role="cell" className="sh-cell-email">
                        {person.email ?? "—"}
                      </span>
                      <span role="cell">{inches(person.handLength)}</span>
                      <span role="cell">
                        <span className={`dev-badge sh-badge--${status.tone}`}>{status.label}</span>
                      </span>
                      <span role="cell" className="sh-cell-actions">
                        {suggestion && (
                          <button
                            type="button"
                            className="dev-ghost-button sh-host-small"
                            title="Add to the open group with the closest hand sizes"
                            onClick={() =>
                              void run(
                                { type: "assign", id: person.id, group: suggestion.label },
                                `${person.name ?? person.id} added to ${suggestion.label}.`,
                              )
                            }
                          >
                            + {suggestion.label.replace("Group ", "G")}
                          </button>
                        )}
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
        )}

        {tab === "grouped" && (
          <section className="dev-results" role="tabpanel" aria-label="Grouped">
            {groups.length === 0 ? (
              <p className="dev-empty">No groups yet. They appear here the moment they form.</p>
            ) : (
              <div className="dev-group-list">
                {[...groups].reverse().map((group) => (
                  <GroupCard
                    key={group.label}
                    group={group}
                    state={state}
                    canSend={canSend}
                    onResend={(p) => void resend(p)}
                    run={run}
                  />
                ))}
              </div>
            )}
          </section>
        )}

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
                if (window.confirm("Delete ALL joins, emails, hand data, profiles and groups? Do this when the event ends."))
                  void run({ type: "clear" }, "All event data deleted.");
              }}
            >
              Delete all data (end of event)
            </button>
          </div>
          <p className="dev-tools-label sh-host-rehearse">Rehearsal only</p>
          <div className="dev-tools-row">
            <button type="button" className="dev-ghost-button" onClick={() => void seedDemo(8)}>
              Add 8 demo people (scanned, no email)
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
