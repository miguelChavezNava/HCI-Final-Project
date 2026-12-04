import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  emptyDraft,
  EditProfile,
  forgetDraft,
  loadDraft,
  PreviewProfile,
  saveDraft,
  ScanCodeScreen,
  WaitingScreen,
  WelcomeScreen,
  type Draft,
} from "./ProfileFlow";
import { GroupScreen, MemberProfile } from "./GroupFlow";
import { BigScreen, ConnectionCheck, PrintKit } from "./EventTools";
import HostDashboard from "./HostDashboard";
import { HuntScreen } from "./Hunt";
import ScanStation from "./ScanStation";
import { dispatch, groupOf, joinEvent, setMyId, useMyId, useStore, type Group, type Person, type State } from "./store";
import { ActionButton, navigate, OfflineBanner, SiteFooter, SiteHeader } from "./ui";

/* =====================================================================
 * SameHand routes (hash-based, so it works on any static host)
 *
 * Visitor (their phone, opened from the join QR on the big screen / poster)
 *   #/join        joins the event: gets a code (P-007) + a secret kept on this phone
 *   #/            welcome: how it works + how data is used
 *   #/create      write a profile (Task 2)
 *   #/profile     preview exactly what the group sees → share
 *   #/group       "show code P-007 at the scan table" → waiting → your group (Task 3, 4)
 *   #/group/P-002 a group member's profile
 *   #/activity    shared photo scavenger hunt → prize (Task 4)
 *
 * Organizer screens (on the event laptop)
 *   #/welcome     big screen / projector: join QR + live counts
 *   #/scan        laptop next to the hand scanner: pick the visitor, scan (Task 1)
 *   #/host        facilitator dashboard: rounds, latecomers, hunt progress, export
 *   #/print       printable group signs, table poster, hunt hiding checklist
 *   #/check       open on a phone to test it can reach the event laptop
 * ===================================================================== */

export type Route =
  | {
      screen: "home" | "join" | "edit" | "preview" | "group" | "activity" | "welcome" | "scan" | "host" | "print" | "check";
    }
  | { screen: "member"; memberId: string };

function parseHash(): Route {
  const parts = window.location.hash.replace(/^#/, "").split("/").filter(Boolean);
  switch (parts[0]) {
    case "join":
      return { screen: "join" };
    case "welcome":
      return { screen: "welcome" };
    case "create":
      return { screen: "edit" };
    case "profile":
      return { screen: "preview" };
    case "group":
      return parts[1] ? { screen: "member", memberId: parts[1].toUpperCase() } : { screen: "group" };
    case "activity":
      return { screen: "activity" };
    case "scan":
      return { screen: "scan" };
    case "host":
      return { screen: "host" };
    case "print":
      return { screen: "print" };
    case "check":
      return { screen: "check" };
    default:
      return { screen: "home" };
  }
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

const titles: Record<Route["screen"], string> = {
  home: "The Experience",
  join: "Joining",
  welcome: "Welcome",
  edit: "Create your profile",
  preview: "Preview your profile",
  group: "Your group",
  member: "Group member",
  activity: "Photo scavenger hunt",
  scan: "Scan station",
  host: "Facilitator dashboard",
  print: "Print kit",
  check: "Connection check",
};

function LandingScreen({ removed, joinError }: { removed: boolean; joinError: string }) {
  const heading = removed
    ? "Your data has been deleted."
    : joinError
      ? "We couldn’t sign you in."
      : "Meet people who share your hand size.";
  const body = removed
    ? "Thanks for stopping by. Your hand measurement and profile are gone. You can join again any time."
    : joinError
      ? `${joinError} Check you’re on the event Wi-Fi, then try again.`
      : "Join on your phone, create a short profile, scan your hand at the table — and get matched with 2–3 people with a similar hand size. Just want to watch a round first? That’s welcome too.";
  return (
    <main className="home-page">
      <div className="home-intro">
        <p className="project-label">SameHand</p>
        <div className="home-heading">
          <p className="home-eyebrow">{removed ? "YOU’VE LEFT" : "WELCOME!"}</p>
          <h1>{heading}</h1>
          <p>{body}</p>
        </div>
        <div className="sh-landing-action">
          <ActionButton tone="orange" onClick={() => navigate("/join")}>
            {removed ? "Join again" : joinError ? "Try again" : "Join SameHand"}
          </ActionButton>
        </div>
      </div>
    </main>
  );
}

function LoadingScreen() {
  return (
    <main className="page-shell">
      <div className="matching-page">
        <p className="intro-copy" role="status">
          Loading…
        </p>
      </div>
    </main>
  );
}

/** Screens a visitor reaches once they're in a group. */
function grouped(me: Person, group: Group, members: Person[], route: Route, state: State): ReactNode {
  if (route.screen === "activity") return <HuntScreen group={group} state={state} />;
  const showGroup = (
    <GroupScreen
      me={me}
      group={group}
      members={members}
      onMember={(p) => navigate(`/group/${p.id}`)}
      onActivity={() => navigate("/activity")}
    />
  );
  if (route.screen === "member") {
    const person = members.find((m) => m.id === route.memberId && m.id !== me.id);
    return person ? <MemberProfile me={me} person={person} onBack={() => navigate("/group")} /> : showGroup;
  }
  return showGroup;
}

export default function App() {
  const route = useRoute();
  const { state, loaded, offline } = useStore();
  const myId = useMyId();
  const [removed, setRemoved] = useState(false);
  const [joinError, setJoinError] = useState("");

  // Opening the join QR: create this visitor (once per phone), then show the welcome page.
  const joinStarted = useRef(false);
  useEffect(() => {
    if (route.screen !== "join") {
      joinStarted.current = false;
      return;
    }
    if (!loaded || joinStarted.current) return;
    joinStarted.current = true;
    if (myId && state.people.some((p) => p.id === myId)) {
      navigate("/", true);
      return;
    }
    joinEvent()
      .then(() => {
        setRemoved(false);
        setJoinError("");
        navigate("/", true);
      })
      .catch((e) => {
        setJoinError(e instanceof Error ? e.message : "Something went wrong.");
        navigate("/", true);
      });
  }, [route, loaded, myId, state.people]);

  useEffect(() => {
    document.title = `${titles[route.screen]} · SameHand`;
  }, [route.screen]);

  const me = useMemo(() => state.people.find((p) => p.id === myId), [state.people, myId]);
  const group = me ? groupOf(state, me.id) : undefined;
  const members = useMemo(
    () =>
      group
        ? group.memberIds.map((id) => state.people.find((p) => p.id === id)).filter((p): p is Person => Boolean(p))
        : [],
    [group, state.people],
  );

  // If the facilitator removes this person (or clears the event), send them back to the start.
  useEffect(() => {
    if (loaded && myId && !me) {
      setMyId(null);
      setRemoved(true);
    }
  }, [loaded, myId, me]);

  // The moment this person's group forms: buzz the phone (where supported) so they look.
  const hadGroup = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!loaded || !me) return;
    const label = group?.label ?? null;
    if (hadGroup.current === null && label) navigator.vibrate?.([200, 100, 200]);
    hadGroup.current = label;
  }, [loaded, me, group?.label]);

  // The profile draft stays on this phone until it is shared, so nothing is lost going back.
  const [draft, setDraftState] = useState<Draft>(emptyDraft);
  const draftFor = useRef<string | null>(null);
  useEffect(() => {
    if (me && draftFor.current !== me.id) {
      draftFor.current = me.id;
      setDraftState(loadDraft(me));
    }
  }, [me]);
  const setDraft = (next: Draft) => {
    setDraftState(next);
    if (me) saveDraft(me, next);
  };

  const leave = async () => {
    if (!me) return;
    if (!window.confirm("Leave the experience? Your hand measurement and profile will be deleted.")) return;
    try {
      await dispatch({ type: "leave", id: me.id });
    } catch {
      window.alert("Couldn’t reach the event laptop. Ask a facilitator to remove you.");
      return;
    }
    forgetDraft(me);
    setMyId(null);
    setRemoved(true);
    navigate("/", true);
  };

  let page: ReactNode;
  if (route.screen === "welcome") page = <BigScreen />;
  else if (route.screen === "scan") page = <ScanStation />;
  else if (route.screen === "host") page = <HostDashboard />;
  else if (route.screen === "print") page = <PrintKit />;
  else if (route.screen === "check") page = <ConnectionCheck />;
  else if (!loaded || route.screen === "join") page = <LoadingScreen />;
  else if (!me) page = <LandingScreen removed={removed} joinError={joinError} />;
  else if (route.screen === "home") {
    page = <WelcomeScreen me={me} onStart={() => navigate(me.hasProfile ? "/group" : "/create")} />;
  } else if (route.screen === "edit" || (!me.hasProfile && route.screen !== "preview")) {
    page = <EditProfile draft={draft} onChange={setDraft} onPreview={() => navigate("/profile")} />;
  } else if (route.screen === "preview") {
    page = (
      <PreviewProfile
        me={me}
        draft={draft}
        onEdit={() => navigate("/create")}
        onShare={async () => {
          const { photo, ...rest } = draft;
          await dispatch({ type: "profile", id: me.id, profile: { ...rest, photo: photo || undefined } });
          navigate("/group");
        }}
      />
    );
  } else if (typeof me.handLength !== "number") {
    page = <ScanCodeScreen me={me} onEdit={() => navigate("/create")} />;
  } else if (!group) {
    page = <WaitingScreen me={me} state={state} onEdit={() => navigate("/create")} />;
  } else {
    page = grouped(me, group, members, route, state);
  }

  const organizer = ["welcome", "scan", "host", "print", "check"].includes(route.screen);
  if (route.screen === "welcome") return <div className="site sh-bigscreen-site">{page}</div>;

  return (
    <div className="site">
      <SiteHeader group={organizer ? undefined : group} label={organizer ? titles[route.screen] : undefined} />
      {offline && <OfflineBanner />}
      <div className="site-content">{page}</div>
      <SiteFooter onLeave={!organizer && me ? leave : undefined} />
    </div>
  );
}
