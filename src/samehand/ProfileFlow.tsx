/**
 * Visitor screens before grouping (on the visitor's phone):
 *   Welcome (how it works + data use) → Create profile (Task 2) → Preview → Share → Waiting
 */
import { ChangeEvent, FormEvent, useRef, useState } from "react";
import type { Person, ProfileFields, State } from "./storeCore";
import { ActionButton, Avatar, FacilitatorCard } from "./ui";

export type Draft = Required<{ [K in keyof ProfileFields]: string }>;

export const emptyDraft: Draft = {
  name: "",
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
}> = [
  { key: "name", label: "Name or nickname", placeholder: "What should your group call you?", required: true },
  { key: "country", label: "Where you’re from", placeholder: "Country, city — or skip it" },
  { key: "schoolYear", label: "School year / program", placeholder: "Freshman, Master’s, PhD…" },
  { key: "interests", label: "Your interests", placeholder: "Separate with commas: cooking, soccer, film" },
  { key: "skills", label: "A skill you could share", placeholder: "Guitar, Python, making dumplings…" },
  { key: "about", label: "More about you", placeholder: "A few words to introduce yourself…", multiline: true },
  { key: "funFact", label: "Fun fact!", placeholder: "Be as silly as you want", multiline: true },
];

const experienceSteps = [
  {
    title: "Scan your hand",
    body: "Done! The scanner only recorded the length and width of your hand. Organizers use it to put people with similar hand sizes in the same group. It is deleted when the event ends, and you can delete it yourself any time with “Leave quietly” at the bottom of the page.",
  },
  {
    title: "Create a profile",
    body: "Only a name or nickname is needed — everything else is optional. You’ll preview exactly what your group sees before you share it, and only your group sees it.",
  },
  {
    title: "Find your group",
    body: "When the organizers form the groups, this page updates by itself. You’ll see your group’s colour and the profiles they chose to share.",
  },
  {
    title: "Share an experience",
    body: "Together you’ll do a short photo scavenger hunt around this space. Icebreaker questions are there if you want them — passing is always fine.",
  },
  {
    title: "Connect with others",
    body: "Bring your photos back to the table to claim your group’s prize. What happens after is up to you!",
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
            Your scan is done.
            <br />
            Here’s what you’ll do next!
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
            ? "You’ve already shared a profile. Head back to your group page."
            : "Now that you understand the full experience, create your profile!"}
        </p>
        <ActionButton tone="orange" onClick={onStart}>
          {me.hasProfile ? "Go to my group" : "Create my profile"}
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
    if (!missingName) onPreview();
  };

  return (
    <main className="page-shell">
      <form className="edit-page" onSubmit={submit} noValidate>
        <header className="intro">
          <p className="eyebrow">CREATE YOUR PROFILE</p>
          <h1>A little about you.</h1>
          <p className="intro-copy">
            Only your group will see this. Everything except a name is optional — leave a field
            empty and it won’t be shown. You’ll see a preview before anything is shared.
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
                  maxLength={field.key === "name" ? 40 : 160}
                  aria-invalid={field.required && touched && missingName}
                  onChange={(event) => onChange({ ...draft, [field.key]: event.target.value })}
                />
              )}
              {field.required && touched && missingName && (
                <span className="sh-error">Add a name or nickname so your group knows who you are.</span>
              )}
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

        {error && <p className="sh-error">{error}</p>}
        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit profile</ActionButton>
          <ActionButton
            tone="orange"
            disabled={busy || !draft.name.trim()}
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

export function WaitingScreen({ me, state, onEdit }: { me: Person; state: State; onEdit: () => void }) {
  const ready = state.people.filter((p) => p.hasProfile).length;
  // Groups already exist but not for this person: a later round, or a facilitator will add them.
  const roundRunning = state.groups.length > 0;
  return (
    <main className="page-shell">
      <div className="matching-page">
        <header className="matching-heading">
          <p>YOU’RE IN!</p>
          <h1>
            Waiting for
            <br />
            your group…
          </h1>
          <span>
            {roundRunning
              ? `Thanks, ${me.name ?? "friend"}! A round is under way — you’ll be grouped in the next one, or a facilitator will add you to a group. This page updates by itself.`
              : "The organizers will form groups once everyone has scanned. This page updates by itself — keep it open."}
          </span>
        </header>

        <div className="sh-waiting" role="status" aria-live="polite">
          <span className="sh-waiting-dot" />
          {ready} {ready === 1 ? "person has" : "people have"} shared a profile so far
        </div>

        <FacilitatorCard title="While you wait">
          Watch a round of the scavenger hunt, grab a snack, or tweak your profile. Other visitors only
          see your profile once you’re in their group.
        </FacilitatorCard>

        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit what my group sees</ActionButton>
        </div>
      </div>
    </main>
  );
}
