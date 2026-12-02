import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import DevScreen from "./DevScreen";

type Screen = "home" | "edit" | "profile" | "matching" | "person" | "activity" | "dev";

type Profile = {
  name: string;
  country: string;
  schoolYear: string;
  interests: string;
  about: string;
  funFact: string;
  photo: string;
};

type GroupMember = {
  id: "amina" | "daniel";
  name: string;
  initials: string;
  country: string;
  schoolYear: string;
  interests: string;
  funFact: string;
};

const initialProfile: Profile = {
  name: "Alex Morgan",
  country: "Argentina",
  schoolYear: "Sophomore",
  interests: "Hiking, cooking & discovering new cafés",
  about:
    "I love getting outdoors, sharing a good meal and meeting new people. Always up for a weekend walk or trying something new!",
  funFact: "I’ve visited 10 different countries!",
  photo: "/assets/78220.png",
};

const groupMembers: GroupMember[] = [
  {
    id: "amina",
    name: "Amina",
    initials: "AM",
    country: "The Philippines",
    schoolYear: "Junior",
    interests: "Cooking, Music, Movies",
    funFact: "I can sleep through any noise.",
  },
  {
    id: "daniel",
    name: "Daniel",
    initials: "DA",
    country: "Canada",
    schoolYear: "Senior",
    interests: "Photography, Games",
    funFact: "I can do a back flip!",
  },
];

const fields: Array<{
  key: Exclude<keyof Profile, "photo">;
  label: string;
  placeholder: string;
  multiline?: boolean;
}> = [
  {
    key: "name",
    label: "Your name",
    placeholder: "What should your group call you?",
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

const experienceSteps = [
  {
    title: "Scan your hand",
    body: "This part is already complete! The only data recorded is the length of your hand, which will be used to match you with a group of people with similar lengths! This data will be destroyed after the experience.",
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

const huntItems = [
  "Something red",
  "A plant or flower",
  "An item that starts with W",
  "Something really small",
  "Something that makes you smile",
];

/* ---------- Routing (hash-based, so it works on any static host) ---------- */

type Route = { screen: Screen; person?: GroupMember };

const paths = {
  home: "/",
  edit: "/create",
  profile: "/profile",
  matching: "/group",
  activity: "/activity",
} as const;

function parseHash(): Route {
  const parts = window.location.hash.replace(/^#/, "").split("/").filter(Boolean);
  switch (parts[0]) {
    case "create":
      return { screen: "edit" };
    case "profile":
      return { screen: "profile" };
    case "activity":
      return { screen: "activity" };
    case "dev":
      return { screen: "dev" };
    case "group": {
      const person = groupMembers.find((member) => member.id === parts[1]);
      return person ? { screen: "person", person } : { screen: "matching" };
    }
    default:
      return { screen: "home" };
  }
}

function navigate(path: string) {
  window.location.hash = path;
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);

  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return route;
}

/* ---------- One-way flow: visitors can only be in the section they have reached ---------- */

// Level 0 = welcome, 1 = profile, 2 = group, 3 = activity.
const stepLevel: Record<Screen, number> = {
  home: 0,
  edit: 1,
  profile: 1,
  matching: 2,
  person: 2,
  activity: 3,
  dev: 0, // not part of the visitor flow; handled separately below
};

// Where a visitor lands if they try to reach any section other than their current one.
const levelEntry: Array<{ screen: Screen; path: string }> = [
  { screen: "home", path: paths.home },
  { screen: "edit", path: paths.edit },
  { screen: "matching", path: paths.matching },
  { screen: "activity", path: paths.activity },
];

const pageTitles: Record<Screen, string> = {
  home: "The Experience",
  edit: "Create your profile",
  profile: "Your profile",
  matching: "Your group",
  person: "Group member",
  activity: "Photo scavenger hunt",
  dev: "Facilitator dashboard",
};

function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <span className="site-brand">Interactive Profile</span>
      </div>
    </header>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p>HCI Group Project</p>
        <p>Need a hand? Find a facilitator nearby.</p>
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
  onClick,
}: {
  children: React.ReactNode;
  tone?: "blue" | "orange";
  type?: "button" | "submit";
  onClick?: () => void;
}) {
  return (
    <button className={`action-button action-button--${tone}`} type={type} onClick={onClick}>
      <span>{children}</span>
      <Arrow />
    </button>
  );
}

function HomeScreen({ onStart }: { onStart: () => void }) {
  return (
    <main className="home-page">
      <div className="home-intro">
        <p className="project-label">HCI Group Project</p>
        <div className="home-heading">
          <p className="home-eyebrow">WELCOME!</p>
          <h1>
            Your scan is done.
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
  onCreate,
}: {
  profile: Profile;
  onChange: (profile: Profile) => void;
  onView: () => void;
  onCreate: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);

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
    onCreate();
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
          {fields.map((field) => (
            <label className="field" key={field.key}>
              <span className="field-label">{field.label}</span>
              {field.multiline ? (
                <textarea
                  value={profile[field.key]}
                  placeholder={field.placeholder}
                  onChange={(event) => updateField(field.key, event.target.value)}
                />
              ) : (
                <input
                  value={profile[field.key]}
                  placeholder={field.placeholder}
                  onChange={(event) => updateField(field.key, event.target.value)}
                />
              )}
            </label>
          ))}
        </div>

        <div className="form-actions">
          <ActionButton onClick={onView}>View Profile</ActionButton>
          <ActionButton type="submit" tone="orange">
            Create my profile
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
}: {
  profile: Profile;
  onEdit: () => void;
  onCreate: () => void;
}) {
  const display = (value: string) => value.trim() || "Not provided";
  const information = [
    ["Your name", display(profile.name)],
    ["Home Country", display(profile.country)],
    ["School Year", display(profile.schoolYear)],
    ["Your interests", display(profile.interests)],
    ["More Information", display(profile.about)],
    ["Fun Fact!", display(profile.funFact)],
  ];

  return (
    <main className="page-shell">
      <div className="profile-page">
        <header className="profile-hero">
          <p className="profile-eyebrow">EXAMPLE PROFILE</p>
          <img
            className="profile-portrait"
            src={profile.photo || "/assets/78220.png"}
            alt={`${display(profile.name)}'s profile`}
          />
          <h1>{display(profile.name)}</h1>
        </header>

        <section className="profile-information" aria-label="Profile details">
          {information.map(([label, value]) => (
            <div className="information-row" key={label}>
              <h2>{label}</h2>
              <p>{value}</p>
            </div>
          ))}
        </section>

        <div className="profile-actions">
          <ActionButton onClick={onEdit}>Edit profile</ActionButton>
          <ActionButton tone="orange" onClick={onCreate}>
            Create my profile
          </ActionButton>
        </div>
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
        src={`/assets/${peach ? "eab89.svg" : "9aa58.svg"}`}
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
      <img className="member-card-shape" src="/assets/b4262.svg" alt="" />
      <span className="member-avatar">
        <img src={avatarAsset} alt="" />
        <span>{initials}</span>
      </span>
      <span className="member-content">
        <span className="member-name">{name}</span>
        <span className="member-tags">
          {tags.map((tag, index) => (
            <span className={`member-tag member-tag--${index + 1}`} key={tag}>
              <img src={`/assets/${index === 0 ? "aa322.svg" : "b4e9c.svg"}`} alt="" />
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

function MatchingScreen({
  profile,
  onPerson,
  onActivity,
}: {
  profile: Profile;
  onPerson: (person: GroupMember) => void;
  onActivity: () => void;
}) {
  const firstName = profile.name.trim().split(/\s+/)[0] || "Alex";
  const ownTags = profile.interests
    .split(/[,&]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 2);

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
            You’re in Group 03. Read the introductions, then find your group in the shared activity
            area.
          </span>
        </header>

        <div className="matching-info">
          <InfoCard icon="/assets/cca06.svg" title="Find Group 03">
            Look for those in your group!
            <br />
            Ask a facilitator to help you find your group.
          </InfoCard>
          <InfoCard icon="/assets/20812.svg" title="How you were grouped" peach>
            Organizers use similar hand sizes to form groups. Interests and skills give you
            something to talk about.
          </InfoCard>
        </div>

        <section className="group-members">
          <div className="group-members-heading">
            <h2>Meet your group</h2>
            <p>3 people · including you</p>
          </div>
          <div className="member-list">
            <MemberCard
              name={`${firstName} · you`}
              initials={firstName.slice(0, 2).toUpperCase()}
              tags={ownTags.length ? ownTags : ["Hiking", "Cooking"]}
              fact={profile.funFact.trim() || "I’ve visited 10 different countries!"}
              avatarAsset="/assets/2c5c9.svg"
            />
            <MemberCard
              name="Amina"
              initials="AM"
              tags={["Cooking", "Music"]}
              fact="I can sleep through any noise."
              avatarAsset="/assets/27b3f.svg"
              onClick={() => onPerson(groupMembers[0])}
            />
            <MemberCard
              name="Daniel"
              initials="DA"
              tags={["Photography", "Games"]}
              fact="I can do a back flip!"
              avatarAsset="/assets/27863.svg"
              onClick={() => onPerson(groupMembers[1])}
            />
          </div>
        </section>

        <button className="group-ready-button" type="button" onClick={onActivity}>
          <img src="/assets/d2b3c.svg" alt="" />
          <span>I’m with my group</span>
          <Arrow />
        </button>

        <div className="facilitator-card">
          <img className="facilitator-shape" src="/assets/34471.svg" alt="" />
          <img className="facilitator-icon" src="/assets/7d92d.svg" alt="" />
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
  const information = [
    ["Your name", person.name],
    ["Home Country", person.country],
    ["School Year", person.schoolYear],
    ["Your interests", person.interests],
    ["Fun Fact", person.funFact],
  ];

  return (
    <main className="page-shell">
      <div className="person-page">
        <header className="person-hero">
          <p className="profile-eyebrow">EXAMPLE PROFILE</p>
          <h1>{person.name}</h1>
        </header>
        <section
          className="profile-information person-information"
          aria-label={`${person.name}'s profile`}
        >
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

function ActivityScreen() {
  const [completed, setCompleted] = useState<boolean[]>(huntItems.map(() => false));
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
          <p>GROUP 03 · SHARED ACTIVITY</p>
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
            "Look for the five items around the venue.",
            "Take a photo of each thing you find.",
            "Check it off, then return to the table.",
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
              {completedCount} of {huntItems.length} found · check off after each photo
            </p>
          </div>
          <div className="hunt-items">
            {huntItems.map((item, index) => (
              <label
                className={`hunt-item ${completed[index] ? "hunt-item--done" : ""}`}
                key={item}
              >
                <input
                  type="checkbox"
                  checked={completed[index]}
                  onChange={() => toggleItem(index)}
                />
                <span className="custom-checkbox" aria-hidden="true">
                  {completed[index] ? "✓" : ""}
                </span>
                <span>{item}</span>
              </label>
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
          <h2>Bring your photos back.</h2>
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
  const requested = useRoute();
  const [profile, setProfile] = useState<Profile>(initialProfile);
  const [current, setCurrent] = useState(0);

  // The facilitator dashboard lives outside the one-way visitor flow: it is always
  // reachable at #/dev (and is never where a blocked visitor is sent).
  const isDev = requested.screen === "dev";

  // The flow only moves forward. Anything outside the current section (earlier or later) is
  // not reachable: typed URLs, bookmarks, reloads and the browser's Back button all land on
  // the section the visitor is currently in.
  const blocked = !isDev && stepLevel[requested.screen] !== current;
  const route: Route = blocked ? { screen: levelEntry[current].screen } : requested;

  useEffect(() => {
    if (blocked) window.location.replace(`#${levelEntry[current].path}`);
  }, [blocked, current]);

  useEffect(() => {
    const title =
      route.screen === "person" && route.person
        ? `${route.person.name} · Your group`
        : pageTitles[route.screen];
    document.title = `${title} · Interactive Profile`;
  }, [route.screen, route.person]);

  const advance = (level: number, path: string) => {
    setCurrent(level);
    navigate(path);
  };

  let page: React.ReactNode;

  if (route.screen === "dev") {
    page = <DevScreen />;
  } else if (route.screen === "home") {
    page = <HomeScreen onStart={() => advance(1, paths.edit)} />;
  } else if (route.screen === "edit") {
    page = (
      <EditProfile
        profile={profile}
        onChange={setProfile}
        onView={() => navigate(paths.profile)}
        onCreate={() => advance(2, paths.matching)}
      />
    );
  } else if (route.screen === "profile") {
    page = (
      <OwnProfile
        profile={profile}
        onEdit={() => navigate(paths.edit)}
        onCreate={() => advance(2, paths.matching)}
      />
    );
  } else if (route.screen === "matching") {
    page = (
      <MatchingScreen
        profile={profile}
        onPerson={(person) => navigate(`/group/${person.id}`)}
        onActivity={() => advance(3, paths.activity)}
      />
    );
  } else if (route.screen === "person" && route.person) {
    page = <PersonProfile person={route.person} onBack={() => navigate(paths.matching)} />;
  } else {
    page = <ActivityScreen />;
  }

  return (
    <div className="site">
      <SiteHeader />
      <div className="site-content">{page}</div>
      <SiteFooter />
    </div>
  );
}
