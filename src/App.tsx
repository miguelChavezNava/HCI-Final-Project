import { ChangeEvent, FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import DevScreen from "./DevScreen";
import ConfirmDialog from "./ConfirmDialog";
import { registerPerson, removePerson, saveProfile } from "./dataStore";
import {
  ForbiddenError,
  NotFoundError,
  fetchStatus,
  setVisitorToken,
  type GroupInfo,
  type GroupMember,
  type ProfileFields,
  type QueueInfo,
  type ParticipantStatus,
} from "./api";

type Screen = "home" | "edit" | "profile" | "waiting" | "matching" | "person" | "activity" | "dev";

// The photo stays on the visitor's device; only the text fields are shared with the group.
type Profile = ProfileFields & { photo: string };

const emptyProfile: Profile = {
  name: "",
  country: "",
  schoolYear: "",
  interests: "",
  about: "",
  funFact: "",
  photo: "",
};

const formatGroupNumber = (number: number) => String(number).padStart(2, "0");
const firstWord = (name: string) => name.trim().split(/\s+/)[0] || "";
const toTags = (interests: string) =>
  interests
    .split(/[,&]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 2);

// The hand-scan / QR step can send visitors here as  https://…/?id=P-007  so their profile is
// attached to the check-in the facilitator already sees. Anything else is ignored.
// The link also carries a secret token  &t=…  that proves it is this person's own check-in.
type Identity = { id: string; token: string | null };
const idFromLink = (): Identity | null => {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("id")?.trim() ?? "";
  const token = params.get("t")?.trim() ?? "";
  if (!/^[A-Za-z0-9-]{1,20}$/.test(id)) return null;
  return { id, token: /^[a-f0-9]{16,64}$/.test(token) ? token : null };
};

// Remembers who this browser tab is, so a refresh doesn't lose its place in the queue.
const SAVED_ID_KEY = "interactive-profile:participant";
const savedId = {
  read: (): Identity | null => {
    try {
      const raw = sessionStorage.getItem(SAVED_ID_KEY);
      if (!raw) return null;
      if (raw.startsWith("{")) {
        const saved = JSON.parse(raw);
        return typeof saved?.id === "string" ? { id: saved.id, token: saved.token ?? null } : null;
      }
      return { id: raw, token: null }; // saved by an older version
    } catch {
      return null;
    }
  },
  write: (id: string, token: string | null) => {
    try {
      sessionStorage.setItem(SAVED_ID_KEY, JSON.stringify({ id, token }));
    } catch {
      /* storage unavailable: the visitor just can't resume after a refresh */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(SAVED_ID_KEY);
    } catch {
      /* ignore */
    }
  },
};

const fields: Array<{
  key: Exclude<keyof Profile, "photo">;
  label: string;
  placeholder: string;
  multiline?: boolean;
  required?: boolean;
}> = [
  {
    key: "name",
    label: "Your name",
    placeholder: "What should your group call you?",
    required: true,
  },
  {
    key: "country",
    label: "Home Country",
    placeholder: "Where are you from?",
  },
  {
    key: "schoolYear",
    label: "School Year",
    placeholder: "Freshman, Sophomore, etc...",
  },
  {
    key: "interests",
    label: "Your interests",
    placeholder: "What do you enjoy doing?",
  },
  {
    key: "about",
    label: "More about you",
    placeholder: "A few words to introduce yourself...",
    multiline: true,
  },
  {
    key: "funFact",
    label: "Fun Fact!",
    placeholder: "Be as silly as you want",
    multiline: true,
  },
];

// Remembers how far a visitor got on the welcome / profile screens, plus their typed text, so a
// page reload (a phone waking up, the browser refreshing the tab) puts them back where they were
// instead of on the welcome screen. The photo is not kept. Cleared once the profile is submitted.
const DRAFT_KEY = "interactive-profile:draft";
const draftStore = {
  read: (): { screen: "home" | "edit" | "profile"; profile: Partial<Profile> } => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null");
      if (
        saved &&
        (saved.screen === "edit" || saved.screen === "profile") &&
        saved.profile &&
        typeof saved.profile === "object"
      ) {
        return { screen: saved.screen, profile: saved.profile };
      }
    } catch {
      /* storage unavailable or damaged: start fresh */
    }
    return { screen: "home", profile: {} };
  },
  write: (profile: Profile, screen: "edit" | "profile") => {
    try {
      const { photo: _photo, ...text } = profile;
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ screen, profile: text }));
    } catch {
      /* ignore */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  },
};

const experienceSteps = [
  {
    title: "Scan your hand",
    body: "Your hand-size check-in is complete. This prototype can assign a random estimate within a detected size range for grouping; it does not measure your exact position within that range. You can also join without a hand measurement. Ask a facilitator to delete your data after the experience.",
  },
  {
    title: "Create a profile",
    body: "The next step is to create a profile to share with those you match with! You can choose how much information you want to give and it will only be shared with the people you are grouped with.",
  },
  {
    title: "Find your group",
    body: "After making the profile, you will be connected with a group! These people will have similar hand sizes to yours and you will receive their profile information so you can know a bit about them and start a conversation with them!",
  },
  {
    title: "Share an experience",
    body: "Once you’ve found your group, you will work together in a fun activity! You’ll receive instructions and your group will complete the tasks given! Talk to each other and have fun in the process!",
  },
  {
    title: "Connect with others",
    body: "When the activity is done, you’re free to connect with those in your group. What you do with these connections after is up to you! If you make a friend, stay in touch or share contact information to make it last!",
  },
];

// Files in public/assets. BASE_URL is "/" normally, and "./" in the online demo build, so the demo
// also works when it is hosted in a sub-folder (for example on GitHub Pages).
const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`;

// SCAVENGER HUNT: visitors only see "Item 1", "Item 2", ... Tapping an item opens its riddle.
// To change the hunt, edit the answer (for your own reference) and the riddle lines below.
const huntItems = [
  {
    answer: "Guitar",
    riddle: [
      "I'm made to play music, I have six strings,",
      "Strum me with your fingers and listen, I sing!",
      "Rock stars hold me up on the stage,",
      "People can play me at any age.",
    ],
  },
  {
    answer: "Mickey Mouse",
    riddle: [
      "Two round ears and bright red shorts,",
      "Big yellow shoes, a friend of all sorts.",
      "My sweetheart wears a bow with flair.",
      "\u201cOh boy!\u201d you'll hear me when I'm there.",
    ],
  },
  {
    answer: "Duck",
    riddle: [
      "I waddle on land and glide on a pond,",
      "Of bread crumbs I'm known to be fond.",
      "Water rolls right off my back,",
      "And when I talk, I say...",
    ],
  },
  {
    answer: "Nutcracker",
    riddle: [
      "I stand like a soldier, all painted and proud,",
      "My jaw does the work, though I don't talk aloud.",
      "At Christmas I dance in a famous ballet.",
      "Bring me a walnut and I'll crack away.",
    ],
  },
  {
    answer: "Football",
    riddle: [
      "I'm pointy at both ends, with laces up top,",
      "I spiral through air and I wobble and hop.",
      "They throw me and kick me and carry me far,",
      "Cross the goal line with me and you're a star.",
    ],
  },
  {
    answer: "Car",
    riddle: [
      "I have four wheels and a horn that goes beep,",
      "You drive me to school or to places you keep.",
      "Turn on my engine and off we will go,",
      "Stop at the red light, and green means \u201cGo!\u201d",
    ],
  },
];

/* ---------- Screens ---------- */

// The visitor's screen is plain app state: one state change = one render, with no URL events or
// redirects in between. The address bar only mirrors it (see App). The one exception is the
// facilitator dashboard, which lives at #/dev.

type VisitorScreen = Exclude<Screen, "dev">;
type View = { screen: VisitorScreen; personId?: string };

const paths = {
  home: "/",
  edit: "/create",
  profile: "/profile",
  waiting: "/waiting",
  matching: "/group",
  activity: "/activity",
} as const;

const addressFor = (view: View) =>
  view.screen === "person" ? `/group/${view.personId ?? ""}` : paths[view.screen];

const isDevHash = () => /^#\/dev(\/|$)/.test(window.location.hash);

/** True while the address is #/dev (the facilitator dashboard). */
function useIsDev(): boolean {
  const [isDev, setIsDev] = useState(isDevHash);
  useEffect(() => {
    const onChange = () => setIsDev(isDevHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return isDev;
}

/* ---------- One-way flow: visitors only ever move forward ---------- */

// Level 0 = welcome, 1 = profile, 2 = waiting for a match, 3 = group, 4 = activity.
const stepLevel: Record<VisitorScreen, number> = {
  home: 0,
  edit: 1,
  profile: 1,
  waiting: 2,
  matching: 3,
  person: 3,
  activity: 4,
};

const pageTitles: Record<Screen, string> = {
  home: "The Experience",
  edit: "Create your profile",
  profile: "Your profile",
  waiting: "Finding your group",
  dev: "Facilitator dashboard",
  matching: "Your group",
  person: "Group member",
  activity: "Photo scavenger hunt",
};

function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <span className="site-brand">SameHand</span>
      </div>
    </header>
  );
}

function SiteFooter({ screen, onLeave }: { screen: Screen; onLeave?: () => void }) {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p>SameHand</p>
        <p>Need a hand? Find a facilitator nearby.</p>
        {/* Facilitator shortcut: only on the start page, plus a way back from the dashboard. */}
        {screen === "home" && (
          <a className="site-footer-link" href="#/dev">
            Facilitator dashboard
          </a>
        )}
        {screen === "dev" && (
          <a className="site-footer-link" href="#/">
            ← Back to start
          </a>
        )}
        {/* Visitors can leave and delete their data at any point after they start. */}
        {onLeave && screen !== "dev" && (
          <button type="button" className="site-footer-link" onClick={onLeave}>
            Leave and delete my data
          </button>
        )}
      </div>
    </footer>
  );
}

function Arrow() {
  return (
    <span className="button-arrow" aria-hidden="true">
      ↗
    </span>
  );
}

function ActionButton({
  children,
  tone = "blue",
  type = "button",
  disabled = false,
  onClick,
}: {
  children: React.ReactNode;
  tone?: "blue" | "orange";
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      className={`action-button action-button--${tone}`}
      type={type}
      disabled={disabled}
      onClick={onClick}
    >
      <span>{children}</span>
      <Arrow />
    </button>
  );
}

function HomeScreen({ onStart }: { onStart: () => void }) {
  return (
    <main className="home-page">
      <div className="home-intro">
        <p className="project-label">SameHand</p>
        <div className="home-heading">
          <p className="home-eyebrow">WELCOME!</p>
          <h1>
            Your check-in is done.
            <br />
            Here’s what you’ll do next!
          </h1>
          <p>
            Read this section and learn more about what you’ll participate in and how your data will
            be used!
          </p>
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
        <p>Now that you understand the full experience, get started and create your profile!</p>
        <ActionButton tone="orange" onClick={onStart}>
          Create my profile
        </ActionButton>
      </section>
    </main>
  );
}

function EditProfile({
  profile,
  onChange,
  onView,
  error,
  nameMissing,
}: {
  profile: Profile;
  onChange: (profile: Profile) => void;
  onView: () => void;
  error: string;
  nameMissing: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  // When a submit is attempted without a name, bring the visitor to that field.
  useEffect(() => {
    if (nameMissing) {
      nameInput.current?.focus();
      nameInput.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [nameMissing]);

  const updateField = (key: Exclude<keyof Profile, "photo">, value: string) => {
    onChange({ ...profile, [key]: value });
  };

  const choosePhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        onChange({ ...profile, photo: reader.result });
      }
    });
    reader.readAsDataURL(file);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onView();
  };

  return (
    <main className="page-shell">
      <form className="edit-page" onSubmit={submit}>
        <header className="intro">
          <p className="eyebrow">CREATE YOUR PROFILE</p>
          <h1>A little about you.</h1>
          <p className="intro-copy">Introduce yourself so your future group can get to know you!</p>
        </header>

        <section className="photo-field" aria-labelledby="photo-label">
          <p className="field-label" id="photo-label">
            Add a Profile Picture
          </p>
          <div className="photo-picker-row">
            <button
              className="photo-picker"
              type="button"
              onClick={() => fileInput.current?.click()}
              aria-label="Choose a profile picture"
            >
              {profile.photo ? (
                <img src={profile.photo} alt="Current profile" />
              ) : (
                <span aria-hidden="true">+</span>
              )}
            </button>
            <button
              className="photo-picker-copy"
              type="button"
              onClick={() => fileInput.current?.click()}
            >
              Choose a profile picture
            </button>
            <input
              ref={fileInput}
              className="sr-only"
              type="file"
              accept="image/*"
              onChange={choosePhoto}
            />
          </div>
        </section>

        <div className="fields">
          {fields.map((field) => {
            const invalid = field.key === "name" && nameMissing;
            return (
              <label className="field" key={field.key}>
                <span className="field-label">
                  {field.label}
                  {field.required && <span className="field-required"> · Required</span>}
                </span>
                {field.multiline ? (
                  <textarea
                    value={profile[field.key]}
                    placeholder={field.placeholder}
                    onChange={(event) => updateField(field.key, event.target.value)}
                  />
                ) : (
                  <input
                    ref={field.key === "name" ? nameInput : undefined}
                    value={profile[field.key]}
                    placeholder={field.placeholder}
                    aria-required={field.required || undefined}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? "name-error" : undefined}
                    onChange={(event) => updateField(field.key, event.target.value)}
                  />
                )}
                {invalid && (
                  <span className="field-error" id="name-error" role="alert">
                    Please add your name so your group knows who you are.
                  </span>
                )}
              </label>
            );
          })}
        </div>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="form-actions">
          <ActionButton type="submit" tone="orange">
            Preview my profile
          </ActionButton>
        </div>
      </form>
    </main>
  );
}

function OwnProfile({
  profile,
  onEdit,
  onCreate,
  error,
  submitting,
}: {
  profile: Profile;
  onEdit: () => void;
  onCreate: () => void;
  error: string;
  submitting: boolean;
}) {
  // Only what was filled in is shown (the name is the heading), exactly as the group will see it.
  const information = [
    ["Home Country", profile.country],
    ["School Year", profile.schoolYear],
    ["Your interests", profile.interests],
    ["More Information", profile.about],
    ["Fun Fact!", profile.funFact],
  ].filter(([, value]) => value.trim());

  return (
    <main className="page-shell">
      <div className="profile-page">
        <header className="profile-hero">
          <p className="profile-eyebrow">PREVIEW · THIS IS WHAT YOUR GROUP WILL SEE</p>
          {profile.photo && (
            <img
              className="profile-portrait"
              src={profile.photo}
              alt={`${profile.name.trim()}'s profile`}
            />
          )}
          <h1>{profile.name.trim()}</h1>
        </header>

        <section className="profile-information" aria-label="Profile details">
          {information.length === 0 && <p className="profile-note">Only your name will be shared.</p>}
          {information.map(([label, value]) => (
            <div className="information-row" key={label}>
              <h2>{label}</h2>
              <p>{value}</p>
            </div>
          ))}
        </section>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="profile-actions">
          <ActionButton onClick={onEdit} disabled={submitting}>
            Edit profile
          </ActionButton>
          <ActionButton tone="orange" disabled={submitting} onClick={onCreate}>
            {submitting ? "Submitting…" : "Submit my profile"}
          </ActionButton>
        </div>
        <p className="profile-note">Once you submit, your profile is final and can’t be changed.</p>
      </div>
    </main>
  );
}

function InfoCard({
  icon,
  title,
  children,
  peach = false,
}: {
  icon: string;
  title: string;
  children: React.ReactNode;
  peach?: boolean;
}) {
  return (
    <div className={`match-info-card ${peach ? "match-info-card--peach" : ""}`}>
      <img
        className="match-card-shape"
        src={asset(`assets/${peach ? "eab89.svg" : "9aa58.svg"}`)}
        alt=""
      />
      <img className="match-info-icon" src={icon} alt="" />
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </div>
  );
}

function MemberCard({
  name,
  initials,
  tags,
  fact,
  avatarAsset,
  onClick,
}: {
  name: string;
  initials: string;
  tags: string[];
  fact: string;
  avatarAsset: string;
  onClick?: () => void;
}) {
  const content = (
    <>
      <img className="member-card-shape" src={asset("assets/b4262.svg")} alt="" />
      <span className="member-avatar">
        <img src={avatarAsset} alt="" />
        <span>{initials}</span>
      </span>
      <span className="member-content">
        <span className="member-name">{name}</span>
        <span className="member-tags">
          {tags.map((tag, index) => (
            <span className={`member-tag member-tag--${index + 1}`} key={tag}>
              <img src={asset(`assets/${index === 0 ? "aa322.svg" : "b4e9c.svg"}`)} alt="" />
              <span>{tag}</span>
            </span>
          ))}
        </span>
        <span className="member-fact">{fact}</span>
      </span>
      {onClick && (
        <span className="member-card-hint" aria-hidden="true">
          View profile
        </span>
      )}
    </>
  );

  return onClick ? (
    <button className="member-card" type="button" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="member-card member-card--static">{content}</div>
  );
}

function WaitingScreen({
  queue,
  connectionProblem,
}: {
  queue: QueueInfo | null;
  connectionProblem: boolean;
}) {
  const waiting = Math.max(queue?.waiting ?? 1, 1);

  return (
    <main className="page-shell">
      <div className="waiting-page">
        <header className="matching-heading">
          <p>FINDING YOUR GROUP</p>
          <h1>
            You’re in the queue.
            <br />
            Hang tight!
          </h1>
          <span>
            Your profile has been shared. A facilitator will create the groups soon, and this page
            will move on automatically. Keep it open.
          </span>
        </header>

        <section className="waiting-card" role="status" aria-live="polite">
          <div className="waiting-slots" aria-hidden="true">
            {[0, 1, 2].map((index) => (
              <span className="waiting-slot" key={index} />
            ))}
          </div>
          <h2>
            {waiting} {waiting === 1 ? "person is" : "people are"} waiting
          </h2>
          <p>
            {connectionProblem
              ? "We’re having trouble reaching the server. We’ll keep trying."
              : "Waiting for the facilitator to create the groups…"}
          </p>
        </section>

        <div className="facilitator-card">
          <img className="facilitator-shape" src={asset("assets/34471.svg")} alt="" />
          <img className="facilitator-icon" src={asset("assets/7d92d.svg")} alt="" />
          <div>
            <h2>Waiting a long time?</h2>
            <p>
              Show your screen to a facilitator nearby.
              <br />
              They can check the queue or help you join.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}

const avatarAssets = ["assets/2c5c9.svg", "assets/27b3f.svg", "assets/27863.svg"].map(asset);

function MatchingScreen({
  group,
  onPerson,
  onActivity,
}: {
  group: GroupInfo;
  onPerson: (person: GroupMember) => void;
  onActivity: () => void;
}) {
  const groupLabel = `Group ${formatGroupNumber(group.number)}`;
  // You first, then everyone else in the order they joined.
  const members = [...group.members].sort((a, b) => Number(b.isYou) - Number(a.isYou));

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
          <span>
            You’re in {groupLabel}. Read the introductions, then find your group in the shared
            activity area.
          </span>
        </header>

        <div className="matching-info">
          <InfoCard icon={asset("assets/cca06.svg")} title={`Find ${groupLabel}`}>
            Look for those in your group!
            <br />
            Ask a facilitator to help you find your group.
          </InfoCard>
          <InfoCard icon={asset("assets/20812.svg")} title="How you were grouped" peach>
            Organizers use similar hand sizes to form groups. Interests and skills give you
            something to talk about.
          </InfoCard>
        </div>

        <section className="group-members">
          <div className="group-members-heading">
            <h2>Meet your group</h2>
            <p>{members.length} people · including you</p>
          </div>
          <div className="member-list">
            {members.map((member, index) => {
              const name = firstWord(member.name) || "Guest";
              return (
                <MemberCard
                  key={member.id}
                  name={member.isYou ? `${name} · you` : name}
                  initials={member.initials}
                  tags={toTags(member.interests)}
                  fact={member.funFact}
                  avatarAsset={member.isYou ? avatarAssets[0] : avatarAssets[1 + (index % 2)]}
                  onClick={member.isYou ? undefined : () => onPerson(member)}
                />
              );
            })}
          </div>
        </section>

        <button className="group-ready-button" type="button" onClick={onActivity}>
          <img src={asset("assets/d2b3c.svg")} alt="" />
          <span>I’m with my group</span>
          <Arrow />
        </button>

        <div className="facilitator-card">
          <img className="facilitator-shape" src={asset("assets/34471.svg")} alt="" />
          <img className="facilitator-icon" src={asset("assets/7d92d.svg")} alt="" />
          <div>
            <h2>Still waiting, or can’t find your group?</h2>
            <p>
              Show your screen to a facilitator nearby.
              <br />
              They can check your assignment or help you join.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}

function PersonProfile({ person, onBack }: { person: GroupMember; onBack: () => void }) {
  // Same as the preview: only what this person chose to share (their name is the heading).
  const information = [
    ["Home Country", person.country],
    ["School Year", person.schoolYear],
    ["Interests", person.interests],
    ["More Information", person.about],
    ["Fun Fact", person.funFact],
  ].filter(([, value]) => value.trim());

  return (
    <main className="page-shell">
      <div className="person-page">
        <header className="person-hero">
          <p className="profile-eyebrow">GROUP MEMBER</p>
          <h1>{person.name}</h1>
        </header>
        <section
          className="profile-information person-information"
          aria-label={`${person.name}'s profile`}
        >
          {information.length === 0 && <p className="profile-note">Only their name was shared.</p>}
          {information.map(([label, value]) => (
            <div className="information-row" key={label}>
              <h2>{label}</h2>
              <p>{value}</p>
            </div>
          ))}
        </section>
        <div className="person-action">
          <ActionButton tone="orange" onClick={onBack}>
            Back to the group
          </ActionButton>
        </div>
      </div>
    </main>
  );
}

function ActivityScreen({ groupNumber }: { groupNumber: number }) {
  const [completed, setCompleted] = useState<boolean[]>(huntItems.map(() => false));
  const [openItem, setOpenItem] = useState<number | null>(null);
  const completedCount = completed.filter(Boolean).length;

  const toggleItem = (index: number) => {
    setCompleted((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? !item : item)),
    );
  };

  return (
    <main className="page-shell">
      <div className="activity-page">
        <header className="activity-heading">
          <p>GROUP {formatGroupNumber(groupNumber)} · SHARED ACTIVITY</p>
          <h1>
            Photo scavenger
            <br />
            hunt
          </h1>
          <span>
            Explore together, notice something new, and capture what you find.
            <br />
            Work together and have fun!
          </span>
        </header>

        <section className="how-to-play">
          <h2>HOW TO PLAY</h2>
          {[
            `Solve the riddles to find the ${huntItems.length} items around the venue.`,
            "Take a photo of each thing you find.",
            "Check it off and keep searching.",
            "Once you’re done, return to the table and claim a prize!",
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
              {completedCount} of {huntItems.length} found · tap an item for its riddle
            </p>
          </div>
          <div className="hunt-items">
            {huntItems.map((item, index) => (
              <div
                className={`hunt-item ${completed[index] ? "hunt-item--done" : ""} ${
                  openItem === index ? "hunt-item--open" : ""
                }`}
                key={item.answer}
              >
                <div className="hunt-item-row">
                  <button
                    type="button"
                    className="custom-checkbox"
                    role="checkbox"
                    aria-checked={completed[index]}
                    aria-label={`Item ${index + 1} found`}
                    onClick={() => toggleItem(index)}
                  >
                    {completed[index] ? "\u2713" : ""}
                  </button>
                  <button
                    type="button"
                    className="hunt-item-toggle"
                    aria-expanded={openItem === index}
                    aria-controls={`riddle-${index}`}
                    onClick={() => setOpenItem(openItem === index ? null : index)}
                  >
                    <span className="hunt-item-name">Item {index + 1}</span>
                    <span className="hunt-item-hint" aria-hidden="true">
                      {openItem === index ? "Hide riddle" : "Show riddle"}
                    </span>
                  </button>
                </div>
                {openItem === index && (
                  <p className="hunt-riddle" id={`riddle-${index}`}>
                    {item.riddle.map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                  </p>
                )}
              </div>
            ))}
          </div>
          {completedCount === huntItems.length && (
            <p className="completion-message" role="status">
              Photo list complete. Bring your photos back to the table.
            </p>
          )}
        </section>

        <section className="activity-return">
          <p>WHEN YOU’RE DONE</p>
          <h2>Bring your photos back to claim your prize.</h2>
          <span>
            Return to the table with your group at the end of the hunt. Share your pictures and the
            stories behind your finds.
          </span>
          <strong>Leave objects where they are—just take photos.</strong>
        </section>

      </div>
    </main>
  );
}

export default function App() {
  const isDev = useIsDev();
  const [savedDraft] = useState(draftStore.read);
  const [profile, setProfile] = useState<Profile>({ ...emptyProfile, ...savedDraft.profile });
  const [view, setView] = useState<View>({ screen: savedDraft.screen });
  const current = stepLevel[view.screen];

  const [participantId, setParticipantId] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueInfo | null>(null);
  const [group, setGroup] = useState<GroupInfo | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const [connectionProblem, setConnectionProblem] = useState(false);
  const [notice, setNotice] = useState<{ title?: string; text: string } | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const currentRef = useRef(0);
  currentRef.current = current;
  const groupNumberRef = useRef<number | null>(null);
  groupNumberRef.current = group?.number ?? null;

  // Who is this visitor? A scan / QR link (?id=…) wins, then whatever this tab remembers.
  // If they already joined, pick up where they left off after a refresh.
  const [startId] = useState<string | null>(() => {
    const fromLink = idFromLink();
    const saved = savedId.read();
    const found: Identity | null = fromLink
      ? { id: fromLink.id, token: fromLink.token ?? (saved?.id === fromLink.id ? saved.token : null) }
      : saved;
    if (found) {
      savedId.write(found.id, found.token);
      setVisitorToken(found.token);
    }
    return found?.id ?? null;
  });
  const [restoring, setRestoring] = useState(startId !== null);
  const [stationEstimate]=useState<{id:string;mm:number|null;simulated:boolean}|null>(()=>{try{const value=JSON.parse(sessionStorage.getItem("samehand:last-station-estimate")||"null");return value?.id===startId?value:null;}catch{return null;}});
  const [restoreFailed, setRestoreFailed] = useState(false);

  // Move forward to the next section.
  const advance = (screen: VisitorScreen) => {
    setNotice(null);
    setView({ screen });
  };

  // The server no longer has this visitor (the facilitator used "Clear all", or its data was
  // deleted): forget everything and send them back to the start.
  const resetSession = (reason: "cleared" | "removed" = "cleared") => {
    savedId.clear();
    setVisitorToken(null);
    setParticipantId(null);
    setQueue(null);
    setGroup(null);
    setProfile(emptyProfile);
    draftStore.clear();
    setSubmitError("");
    setNameMissing(false);
    setConnectionProblem(false);
    setView({ screen: "home" });
    setNotice(
      reason === "removed"
        ? {
            title: "Your data has been deleted.",
            text: "Thanks for stopping by. Your hand measurement and profile are gone. You can join again any time.",
          }
        : { text: "The session was reset by a facilitator. Please start again." },
    );
    // Drop any ?id=… from the address so this tab isn't re-linked to a check-in that is gone.
    window.history.replaceState(null, "", window.location.pathname);
  };

  const applyStatus = (status: ParticipantStatus, move: (screen: VisitorScreen) => void) => {
    if (status.status === "matched") {
      setGroup(status.group);
      move("matching");
    } else if (status.status === "waiting") {
      setQueue(status);
      move("waiting");
    }
  };

  const restore = () => {
    if (!startId) {
      setRestoring(false);
      return;
    }
    setRestoreFailed(false);
    fetchStatus(startId)
      .then((status) => {
        setParticipantId(startId);
        applyStatus(status, (screen) => setView({ screen }));
        setRestoring(false);
      })
      .catch((error) => {
        if (error instanceof NotFoundError) {
          // The server doesn't know this ID (for example its data was cleared).
          savedId.clear();
          if (error.removed) resetSession("removed");
          setRestoring(false);
        } else if (error instanceof ForbiddenError) {
          // An old or incomplete link: it has no valid secret token for this check-in.
          savedId.clear();
          setVisitorToken(null);
          window.history.replaceState(null, "", window.location.pathname);
          setNotice({ text: error.message });
          setRestoring(false);
        } else {
          setRestoreFailed(true);
        }
      });
  };

  useEffect(restore, []);

  // From the waiting screen onwards, keep checking in with the server. This moves a waiting
  // visitor into their group the moment the facilitator creates it, and brings visitors back to
  // the start if their data is cleared while they're on the waiting, group or activity screens.
  // Keep the draft while a visitor is on the profile screens; drop it everywhere else.
  useEffect(() => {
    if (view.screen === "edit" || view.screen === "profile") draftStore.write(profile, view.screen);
    else draftStore.clear();
  }, [view.screen, profile]);

  const watching = participantId !== null && !restoring && current >= 2;
  useEffect(() => {
    if (!watching || !participantId) return;
    let cancelled = false;
    let timer: number | undefined;
    const controller = new AbortController();

    const poll = async () => {
      try {
        const status = await fetchStatus(participantId, controller.signal);
        if (cancelled) return;
        setConnectionProblem(false);
        if (status.status === "matched") {
          if (currentRef.current === 2) {
            setGroup(status.group);
            advance("matching");
          } else {
            // Keep the group list current: people can leave, and the facilitator can move
            // someone. If this visitor was moved, say so.
            if (groupNumberRef.current !== null && groupNumberRef.current !== status.group.number) {
              setNotice({
                title: `You’ve been moved to Group ${String(status.group.number).padStart(2, "0")}.`,
                text: "Your groupmates have changed. Check the list and find your new group at the table.",
              });
            }
            setGroup(status.group);
          }
        } else if (status.status === "waiting") {
          setQueue(status);
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ForbiddenError) {
          resetSession("cleared");
          return;
        }
        if (error instanceof NotFoundError) {
          resetSession(error.removed ? "removed" : "cleared");
          return;
        }
        setConnectionProblem(true);
      }
      timer = window.setTimeout(poll, 2500);
    };

    poll();
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, participantId]);

  // Step from the form to the preview. A name is required before previewing.
  const previewProfile = () => {
    if (!profile.name.trim()) {
      setNameMissing(true);
      return;
    }
    setNameMissing(false);
    setView({ screen: "profile" });
  };

  // A visitor chose to leave: delete their data on the server, then show the confirmation.
  const leave = async () => {
    setLeaving(true);
    try {
      if (participantId) {
        try {
          await removePerson(participantId);
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
      }
      resetSession("removed");
    } catch {
      setNotice({ text: "We couldn’t delete your data. Check your connection and try again." });
    } finally {
      setLeaving(false);
      setConfirmLeave(false);
    }
  };

  // Save the profile on the shared server. If this visitor never checked in through the scan
  // step, they're registered now (without a hand length).
  const submitProfile = async () => {
    if (submitting) return;
    if (!profile.name.trim()) {
      setNameMissing(true);
      setView({ screen: "edit" });
      return;
    }
    setNameMissing(false);
    setSubmitting(true);
    setSubmitError("");
    try {
      const { photo: _photo, ...fields } = profile;
      const register = async () => {
        try {
          const person = await registerPerson();
          savedId.write(person.id, person.token ?? null);
          setVisitorToken(person.token);
          setParticipantId(person.id);
          return person.id;
        } catch (error) {
          // A 404 here means the running server doesn't have the check-in endpoint at all.
          if (error instanceof NotFoundError) {
            throw new Error(
              "the server doesn’t recognise check-ins. Check that vite.config.ts includes participantApi() and that server/api.js is the latest, then stop and restart pnpm dev",
            );
          }
          throw error;
        }
      };

      let id = participantId ?? (await register());
      try {
        await saveProfile(id, fields);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        id = await register(); // the server forgot this ID: check in again
        await saveProfile(id, fields);
      }
      applyStatus(await fetchStatus(id), advance);
    } catch (error) {
      console.error("Profile submit failed:", error);
      const reason = error instanceof Error && error.message ? ` (${error.message})` : "";
      setSubmitError(`We couldn’t submit your profile${reason}. Check your connection and try again.`);
    } finally {
      setSubmitting(false);
    }
  };

  // A group member can disappear while someone is looking at their profile: fall back to the list.
  const person =
    view.screen === "person" ? group?.members.find((member) => member.id === view.personId) : undefined;
  const shown: VisitorScreen = view.screen === "person" && !person ? "matching" : view.screen;

  // Keep the address bar in step with the screen. This only rewrites the current history entry,
  // so it never fires a navigation event and the Back button can't step through the screens.
  useEffect(() => {
    if (isDev) return;
    const sync = () => {
      if (isDevHash() || /^#\/station(\/|$)/.test(window.location.hash)) return;
      const { pathname, search, hash } = window.location;
      const target = `#${addressFor({ screen: shown, personId: view.personId })}`;
      if (hash !== target) window.history.replaceState(null, "", `${pathname}${search}${target}`);
    };
    sync();
    // If someone types a different address, put the right one back.
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [isDev, shown, view.personId]);

  // Every new screen glides up to the top. Started before the browser paints, so the new screen
  // never shows at the old scroll position first; the screen itself also fades in (see
  // index.css) so the move looks smooth on phones. To jump instead, change "smooth" to "instant".
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  }, [isDev, shown, view.personId]);

  useEffect(() => {
    const title = isDev
      ? pageTitles.dev
      : shown === "person" && person
        ? `${person.name} · Your group`
        : pageTitles[shown];
    document.title = `${title} · SameHand`;
  }, [isDev, shown, person]);

  let page: React.ReactNode;

  if (isDev) {
    page = <DevScreen />;
  } else if (restoring) {
    page = (
      <main className="page-shell">
        <div className="status-note" role="status">
          {restoreFailed ? (
            <>
              <p>We couldn’t reach the server.</p>
              <ActionButton onClick={restore}>Try again</ActionButton>
            </>
          ) : (
            <p>Loading…</p>
          )}
        </div>
      </main>
    );
  } else if (shown === "home") {
    page = <HomeScreen onStart={() => advance("edit")} />;
  } else if (shown === "edit") {
    page = (
      <EditProfile
        profile={profile}
        onChange={(next) => {
          setProfile(next);
          if (next.name.trim()) setNameMissing(false);
        }}
        onView={previewProfile}
        error={submitError}
        nameMissing={nameMissing}
      />
    );
  } else if (shown === "profile") {
    page = (
      <OwnProfile
        profile={profile}
        onEdit={() => setView({ screen: "edit" })}
        onCreate={submitProfile}
        error={submitError}
        submitting={submitting}
      />
    );
  } else if (shown === "waiting" && participantId) {
    page = <WaitingScreen queue={queue} connectionProblem={connectionProblem} />;
  } else if (shown === "matching" && group) {
    page = (
      <MatchingScreen
        group={group}
        onPerson={(member) => setView({ screen: "person", personId: member.id })}
        onActivity={() => advance("activity")}
      />
    );
  } else if (shown === "person" && person) {
    page = <PersonProfile person={person} onBack={() => setView({ screen: "matching" })} />;
  } else if (shown === "activity" && group) {
    page = <ActivityScreen groupNumber={group.number} />;
  } else {
    page = null;
  }

  return (
    <div className="site">
      <SiteHeader />
      <div className="site-content">
        {!isDev&&participantId&&stationEstimate?.id===participantId&&<p className="reset-notice">{stationEstimate.mm==null?"You joined without a hand measurement.":`Your hand-size estimate: ${(stationEstimate.mm/25.4).toFixed(1)} in (${stationEstimate.mm} mm).`}{stationEstimate.simulated&&<small> Randomly assigned within the detected range; accuracy unvalidated.</small>}</p>}
        {notice && !isDev && (
          <p className="reset-notice" role="status">
            {notice.title && <strong>{notice.title}</strong>}
            {notice.text}
          </p>
        )}
        {page}
      </div>
      <SiteFooter
        screen={isDev ? "dev" : shown}
        onLeave={restoring || (shown === "home" && !participantId) ? undefined : () => setConfirmLeave(true)}
      />
      {confirmLeave && (
        <ConfirmDialog
          title="Leave and delete your data?"
          message="Your profile and hand length will be deleted and you’ll leave your group. You can join again later, but you’ll start from the beginning."
          confirmLabel="Leave and delete"
          busy={leaving}
          onConfirm={leave}
          onCancel={() => setConfirmLeave(false)}
        />
      )}
    </div>
  );
}
