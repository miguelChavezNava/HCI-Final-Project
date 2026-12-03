/**
 * Visitor screens before grouping (on the visitor's phone):
 *   Welcome (how it works + data use) → Create profile + email (Task 2) → Preview → Share
 *   → "Show this code at the scan table" → (hand scanned) → Waiting for your group
 */
import { ChangeEvent, FormEvent, useRef, useState } from "react";
import { statsOf, type Person, type ProfileFields, type State } from "./storeCore";
import { ActionButton, Avatar, FacilitatorCard } from "./ui";

export type Draft = Required<{ [K in keyof ProfileFields]: string }>;

export const emptyDraft: Draft = {
  name: "",
  email: "",
  country: "",
  schoolYear: "",
  interests: "",
  skills: "",
  about: "",
  funFact: "",
  photo: "",
};

const fields: Array<{
  key: Exclude<keyof Draft, "photo">;
  label: string;
  placeholder: string;
  multiline?: boolean;
  required?: boolean;
  note?: string;
}> = [
  { key: "name", label: "Name or nickname", placeholder: "What should your group call you?", required: true },
  {
    key: "email",
    label: "Email",
    placeholder: "you@university.edu",
    required: true,
    note: "Only used to send you your group. Never shown to other visitors, deleted after the event.",
  },
  { key: "country", label: "Where you’re from", placeholder: "Country, city — or skip it" },
  { key: "schoolYear", label: "School year / program", placeholder: "Freshman, Master’s, PhD…" },
  { key: "interests", label: "Your interests", placeholder: "Separate with commas: cooking, soccer, film" },
  { key: "skills", label: "A skill you could share", placeholder: "Guitar, Python, making dumplings…" },
  { key: "about", label: "More about you", placeholder: "A few words to introduce yourself…", multiline: true },
  { key: "funFact", label: "Fun fact!", placeholder: "Be as silly as you want", multiline: true },
];

const experienceSteps = [
  {
    title: "Create a profile",
    body: "Right here on your phone. Only a name and an email are needed — everything else is optional. You’ll preview exactly what your group sees before you share it, and only your group sees it. Your email is only used to send you your group.",
  },
  {
    title: "Scan your hand",
    body: "Your phone then shows a short code. Show it at the scan table and place your hand on the scanner. It only records the length and width of your hand, so people with similar hand sizes end up together.",
  },
  {
    title: "Get your group",
    body: "Groups of 3–4 form automatically as people finish scanning. This page updates by itself, and we also email you your group number and who’s in it.",
  },
  {
    title: "Share an experience",
    body: "Meet at your group’s coloured sign and do a short photo scavenger hunt together. Tick items off on your phone. Icebreaker questions are there if you want them — passing is always fine.",
  },
  {
    title: "Connect with others",
    body: "Come back to the table with your photos to claim your group’s prize. Your hand measurement, profile and email are deleted when the event ends — or any time with “Leave quietly” at the bottom of the page.",
  },
];

/* ---------------------------------------------------------- drafts on the phone */

// Keyed by ID *and* check-in time: IDs restart at P-001 after "Clear all", and an old
// draft on a reused phone must never show up for a different person.
const draftKey = (person: Pick<Person, "id" | "registeredAt">) =>
  `samehand.draft.${person.id}.${person.registeredAt}`;

export function loadDraft(person: Person): Draft {
  try {
    const saved = localStorage.getItem(draftKey(person));
    if (saved) return { ...emptyDraft, ...JSON.parse(saved) };
  } catch {
    // ignore
  }
  const draft = { ...emptyDraft };
  for (const key of Object.keys(emptyDraft) as Array<keyof Draft>) draft[key] = person[key] ?? "";
  return draft;
}

export function saveDraft(person: Person, draft: Draft) {
  try {
    localStorage.setItem(draftKey(person), JSON.stringify(draft));
  } catch {
    // storage full: keep it in memory only
  }
}

export function forgetDraft(person: Person) {
  try {
    localStorage.removeItem(draftKey(person));
  } catch {
    // ignore
  }
}

/** Shrinks a chosen photo to a small square so it travels to the group quickly. */
function shrinkPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const size = 240;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("no canvas"));
      const side = Math.min(img.width, img.height);
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------------------------------------------------------- screens */

export function WelcomeScreen({ me, onStart }: { me: Person; onStart: () => void }) {
  return (
    <main className="home-page">
      <div className="home-intro">
        <p className="project-label">You’re {me.id}</p>
        <div className="home-heading">
          <p className="home-eyebrow">WELCOME!</p>
          <h1>
            Meet people who
            <br />
            share your hand size!
          </h1>
          <p>Read how the experience works and how your data is used.</p>
        </div>
      </div>

      <section className="experience-section">
        <div className="experience-inner">
          <h2>THE EXPERIENCE</h2>
          <ol className="experience-list">
            {experienceSteps.map((step, index) => (
              <li key={step.title}>
                <span className="step-number">{index + 1}</span>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="next-step">
        <p className="home-eyebrow">NEXT STEP</p>
        <p>
          {me.hasProfile
            ? "You’ve already shared a profile. Let’s keep going."
            : "Now that you understand the full experience, create your profile!"}
        </p>
        <ActionButton tone="orange" onClick={onStart}>
          {me.hasProfile ? "Continue" : "Create my profile"}
        </ActionButton>
      </section>
    </main>
  );
}

export function EditProfile({
  draft,
  onChange,
  onPreview,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onPreview: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const missingName = !draft.name.trim();
  const badEmail = !EMAIL_RE.test(draft.email.trim());
  const errorFor = (key: string) =>
    !touched
      ? ""
      : key === "name" && missingName
        ? "Add a name or nickname so your group knows who you are."
        : key === "email" && badEmail
          ? "Add a valid email — that’s how we send you your group."
          : "";

  const choosePhoto = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      onChange({ ...draft, photo: await shrinkPhoto(file) });
    } catch {
      // unreadable image: keep the previous photo
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!missingName && !badEmail) onPreview();
  };

  return (
    <main className="page-shell">
      <form className="edit-page" onSubmit={submit} noValidate>
        <header className="intro">
          <p className="eyebrow">CREATE YOUR PROFILE</p>
          <h1>A little about you.</h1>
          <p className="intro-copy">
            Only your group will see this. Everything except a name and email is optional — leave a
            field empty and it won’t be shown. You’ll see a preview before anything is shared.
          </p>
        </header>

        <section className="photo-field" aria-labelledby="sh-photo-label">
          <p className="field-label" id="sh-photo-label">
            Profile picture <span className="sh-optional">optional</span>
          </p>
          <div className="photo-picker-row">
            <button
              className="photo-picker"
              type="button"
              onClick={() => fileInput.current?.click()}
              aria-label="Choose a profile picture"
            >
              {draft.photo ? <img src={draft.photo} alt="Current profile" /> : <span aria-hidden="true">+</span>}
            </button>
            <div className="sh-photo-actions">
              <button className="photo-picker-copy" type="button" onClick={() => fileInput.current?.click()}>
                {draft.photo ? "Change picture" : "Choose a profile picture"}
              </button>
              {draft.photo && (
                <button className="photo-picker-copy" type="button" onClick={() => onChange({ ...draft, photo: "" })}>
                  Remove picture
                </button>
              )}
            </div>
            <input ref={fileInput} className="sr-only" type="file" accept="image/*" onChange={choosePhoto} />
          </div>
        </section>

        <div className="fields">
          {fields.map((field) => (
            <label className="field" key={field.key}>
              <span className="field-label">
                {field.label}{" "}
                {field.required ? (
                  <span className="sh-required">required</span>
                ) : (
                  <span className="sh-optional">optional</span>
                )}
              </span>
              {field.multiline ? (
                <textarea
                  value={draft[field.key]}
                  placeholder={field.placeholder}
                  maxLength={280}
                  onChange={(event) => onChange({ ...draft, [field.key]: event.target.value })}
                />
              ) : (
                <input
                  value={draft[field.key]}
                  placeholder={field.placeholder}
                  type={field.key === "email" ? "email" : "text"}
                  inputMode={field.key === "email" ? "email" : undefined}
                  autoComplete={field.key === "email" ? "email" : field.key === "name" ? "nickname" : undefined}
                  autoCapitalize={field.key === "email" ? "none" : undefined}
                  maxLength={field.key === "name" ? 40 : field.key === "email" ? 120 : 160}
                  aria-invalid={Boolean(errorFor(field.key))}
                  onChange={(event) => onChange({ ...draft, [field.key]: event.target.value })}
                />
              )}
              {field.note && <span className="sh-field-note">{field.note}</span>}
              {errorFor(field.key) && <span className="sh-error">{errorFor(field.key)}</span>}
            </label>
          ))}
        </div>

        <div className="form-actions">
          <ActionButton type="submit" tone="orange">
            Preview what my group sees
          </ActionButton>
        </div>
      </form>
    </main>
  );
}

export function ProfileDetails({ person }: { person: Partial<Pick<Person, keyof ProfileFields>> }) {
  const rows: Array<[string, string | undefined]> = [
    ["From", person.country],
    ["School year", person.schoolYear],
    ["Interests", person.interests],
    ["A skill to share", person.skills],
    ["About", person.about],
    ["Fun fact", person.funFact],
  ];
  const shown = rows.filter(([, value]) => value?.trim());
  return (
    <section className="profile-information" aria-label="Profile details">
      {shown.length === 0 && <p className="intro-copy">Only the name is shared.</p>}
      {shown.map(([label, value]) => (
        <div className="information-row" key={label}>
          <h2>{label}</h2>
          <p>{value}</p>
        </div>
      ))}
    </section>
  );
}

export function PreviewProfile({
  me,
  draft,
  onEdit,
  onShare,
}: {
  me: Person;
  draft: Draft;
  onEdit: () => void;
  onShare: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <main className="page-shell">
      <div className="profile-page">
        <header className="profile-hero">
          <p className="profile-eyebrow">PREVIEW · NOT SHARED YET</p>
          <Avatar person={{ id: me.id, name: draft.name, photo: draft.photo || undefined }} large />
          <h1>{draft.name.trim() || "No name yet"}</h1>
          <p className="intro-copy">This is exactly what your group will see.</p>
        </header>

        <ProfileDetails person={draft} />

        <p className="sh-private-note">
          Not shown to anyone: your email <strong>{draft.email.trim()}</strong> — we only use it to send you
          your group.
        </p>

        {error && <p className="sh-error">{error}</p>}
        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit profile</ActionButton>
          <ActionButton
            tone="orange"
            disabled={busy || !draft.name.trim() || !EMAIL_RE.test(draft.email.trim())}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await onShare();
              } catch (e) {
                setError(e instanceof Error ? e.message : "Couldn’t share. Try again.");
                setBusy(false);
              }
            }}
          >
            {busy ? "Sharing…" : me.hasProfile ? "Update what my group sees" : "Share with my group"}
          </ActionButton>
        </div>
      </div>
    </main>
  );
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** After sharing, before the hand is scanned: the visitor shows this code at the table. */
export function ScanCodeScreen({ me, onEdit }: { me: Person; onEdit: () => void }) {
  return (
    <main className="page-shell">
      <div className="matching-page">
        <header className="matching-heading">
          <p>PROFILE SHARED · NEXT STEP</p>
          <h1>
            Go to the
            <br />
            scan table
          </h1>
          <span>Show this code to the person at the scanner. They’ll scan your hand — this page moves on by itself.</span>
        </header>

        <div className="sh-bigcode" aria-label={`Your code is ${me.id}`}>
          <span>Your code</span>
          <strong>{me.id}</strong>
          <em>{me.name}</em>
        </div>

        <FacilitatorCard title="What the scanner records">
          Only the length and width of your hand, in inches. No photo, no fingerprint. It’s used to put
          people with similar hand sizes together and is deleted after the event.
        </FacilitatorCard>

        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit my profile</ActionButton>
        </div>
      </div>
    </main>
  );
}

export function WaitingScreen({ me, state, onEdit }: { me: Person; state: State; onEdit: () => void }) {
  const stats = statsOf(state);
  const waiting = Math.max(stats.ready - countGrouped(state), 0);
  return (
    <main className="page-shell">
      <div className="matching-page">
        <header className="matching-heading">
          <p>HAND SCANNED · YOU’RE IN!</p>
          <h1>
            Finding your
            <br />
            group…
          </h1>
          <span>
            Thanks, {me.name ?? "friend"}! We’re matching you with {state.settings.targetSize - 1 > 2 ? "2–3" : "a few"}{" "}
            people with a similar hand size. Groups form as people finish scanning — usually within a
            few minutes. This page updates by itself, and we’ll email your group to {me.email ?? "you"}.
          </span>
        </header>

        <div className="sh-waiting" role="status" aria-live="polite">
          <span className="sh-waiting-dot" />
          {stats.groups} {stats.groups === 1 ? "group has" : "groups have"} formed so far
          {waiting > 0 ? ` · ${waiting} ${waiting === 1 ? "person" : "people"} waiting` : ""}
        </div>

        <FacilitatorCard title="While you wait">
          Watch a group doing the scavenger hunt, grab a snack, or tweak your profile. Other visitors only
          see your profile once you’re in their group.
        </FacilitatorCard>

        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit what my group sees</ActionButton>
        </div>
      </div>
    </main>
  );
}

/** How many people are in groups (a phone only knows its own group, so use the counts). */
function countGrouped(state: State) {
  const s = (state as State & { stats?: { grouped?: number } }).stats;
  return s?.grouped ?? state.groups.reduce((n, g) => n + g.memberIds.length, 0);
}
