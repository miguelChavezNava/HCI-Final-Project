/**
 * Task 3 + start of Task 4: the visitor's group, member profiles and icebreakers.
 */
import { useState } from "react";
import { ICEBREAKERS } from "./content";
import { ProfileDetails } from "./ProfileFlow";
import { dispatch } from "./store";
import type { Group, Person } from "./storeCore";
import { ActionButton, Arrow, Avatar, FacilitatorCard, splitTags } from "./ui";

/** Interests/skills two people both listed — shown as conversation starters only. */
export function sharedInterests(me: Person, other: Person): string[] {
  const mine = new Set(splitTags(`${me.interests ?? ""},${me.skills ?? ""}`).map((t) => t.toLowerCase()));
  return Array.from(
    new Set(splitTags(`${other.interests ?? ""},${other.skills ?? ""}`).filter((t) => mine.has(t.toLowerCase()))),
  );
}

function MemberCard({
  person,
  isMe,
  common,
  onClick,
}: {
  person: Person;
  isMe?: boolean;
  common?: string[];
  onClick?: () => void;
}) {
  const tags = splitTags(person.interests).slice(0, 3);
  const body = (
    <>
      <Avatar person={person} />
      <span className="sh-member-body">
        <span className="sh-member-name">
          {person.name ?? person.id}
          {isMe && <span className="sh-member-you"> · you</span>}
        </span>
        {person.country && <span className="sh-member-meta">{person.country}</span>}
        {tags.length > 0 && (
          <span className="sh-tags">
            {tags.map((tag) => (
              <span className="sh-tag" key={tag}>
                {tag}
              </span>
            ))}
          </span>
        )}
        {common && common.length > 0 && <span className="sh-common">You both like {common.join(", ")}</span>}
        {!person.hasProfile && <span className="sh-member-meta">Still writing their profile…</span>}
      </span>
      {onClick && (
        <span className="sh-member-cta" aria-hidden="true">
          View <Arrow />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button className="sh-member" type="button" onClick={onClick} aria-label={`View ${person.name ?? person.id}’s profile`}>
      {body}
    </button>
  ) : (
    <div className="sh-member sh-member--me">{body}</div>
  );
}

function Icebreakers({ me, group }: { me: Person; group: Group }) {
  // Each group starts on a different question so neighbouring groups don't all ask the same thing.
  const [index, setIndex] = useState(group.number % ICEBREAKERS.length);
  const [open, setOpen] = useState(false);
  const [passed, setPassed] = useState(false);

  const move = (action: "next" | "pass") => {
    void dispatch({ type: "icebreaker", id: me.id, action }).catch(() => {});
    setPassed(action === "pass");
    setIndex((i) => (i + 1) % ICEBREAKERS.length);
  };

  if (!open) {
    return (
      <button className="sh-icebreaker-open" type="button" onClick={() => setOpen(true)}>
        💬 Need something to say? Get an icebreaker
      </button>
    );
  }

  return (
    <section className="sh-icebreaker" aria-live="polite">
      <p className="profile-eyebrow">ICEBREAKER · OPTIONAL</p>
      <p className="sh-icebreaker-q">{ICEBREAKERS[index]}</p>
      <p className="sh-note">
        {passed ? "Passed — no problem. Here’s another one." : "Ask your group, or answer it yourself. Take your time."}
      </p>
      <div className="sh-button-row">
        <button className="dev-ghost-button" type="button" onClick={() => move("next")}>
          Next question
        </button>
        <button className="dev-ghost-button" type="button" onClick={() => move("pass")}>
          Pass
        </button>
        <button className="dev-ghost-button" type="button" onClick={() => setOpen(false)}>
          Back to group
        </button>
      </div>
    </section>
  );
}

export function GroupScreen({
  me,
  group,
  members,
  onMember,
  onActivity,
}: {
  me: Person;
  group: Group;
  members: Person[];
  onMember: (person: Person) => void;
  onActivity: () => void;
}) {
  const others = members.filter((m) => m.id !== me.id);
  return (
    <main className="page-shell">
      <div className="matching-page">
        <header className="matching-heading">
          <p>FIND YOUR GROUP</p>
          <h1>
            Your group
            <br />
            is ready.
          </h1>
          <span>Read the introductions, then meet at your group’s sign in the activity area.</span>
        </header>

        <div className="sh-sign" style={{ background: group.color }}>
          <span>Look for this sign</span>
          <strong>{group.label}</strong>
        </div>

        <div className="sh-explain">
          <h2>How you were grouped</h2>
          <p>
            Organizers put people with similar hand sizes together ({group.minHand.toFixed(1)}–
            {group.maxHand.toFixed(1)} in). It’s just a playful way to meet — the interests below are
            only conversation starters, not how you were matched.
          </p>
        </div>

        <section className="group-members">
          <div className="group-members-heading">
            <h2>Meet your group</h2>
            <p>
              {members.length} {members.length === 1 ? "person" : "people"} · including you
            </p>
          </div>
          <div className="sh-member-list">
            <MemberCard person={me} isMe />
            {others.map((person) => (
              <MemberCard key={person.id} person={person} common={sharedInterests(me, person)} onClick={() => onMember(person)} />
            ))}
            {others.length === 0 && (
              <p className="intro-copy">You’re the only one here so far — a facilitator will join you or add someone.</p>
            )}
          </div>
        </section>

        <Icebreakers me={me} group={group} />

        <button className="group-ready-button" type="button" onClick={onActivity}>
          <img src="/assets/d2b3c.svg" alt="" />
          <span>We found each other — start the hunt</span>
          <Arrow />
        </button>

        <FacilitatorCard title="Can’t find your group?">
          Show this screen to a facilitator nearby. They can point you to the {group.label} sign.
        </FacilitatorCard>
      </div>
    </main>
  );
}

export function MemberProfile({ me, person, onBack }: { me: Person; person: Person; onBack: () => void }) {
  const common = sharedInterests(me, person);
  return (
    <main className="page-shell">
      <div className="person-page">
        <header className="profile-hero">
          <p className="profile-eyebrow">IN YOUR GROUP</p>
          <Avatar person={person} large />
          <h1>{person.name ?? person.id}</h1>
          {common.length > 0 && <p className="sh-common">You both like {common.join(", ")}</p>}
        </header>
        <ProfileDetails person={person} />
        <div className="person-action">
          <ActionButton tone="orange" onClick={onBack}>
            Back to the group
          </ActionButton>
        </div>
      </div>
    </main>
  );
}
