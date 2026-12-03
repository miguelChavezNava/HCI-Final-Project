/**
 * SameHand shared state + operations. Pure functions, used by BOTH the browser and
 * the event server (server/storePlugin.ts), so every phone and the facilitator
 * laptop apply exactly the same rules.
 *
 * Live event flow:
 *   1. A visitor scans the join QR on the big screen → "join" creates their record.
 *   2. On their phone they fill in a profile (with email) → "profile".
 *   3. At the table the demonstrator picks them from the queue and scans their hand → "scan".
 *   4. Groups of 3–4 with similar hand sizes form automatically as people become ready
 *      (see autoGroupStep), or the facilitator groups by hand. Groups are emailed.
 *   5. Each group does the scavenger hunt and claims its prize.
 */
import { GROUP_COLORS, HUNT_BONUS, HUNT_ITEMS } from "./content";

export type Person = {
  id: string; // short code shown to the visitor, e.g. "P-007"
  token?: string; // secret that proves "this phone is P-007" (server only hands it to its owner)
  handLength?: number; // inches, set by the scan station
  handWidth?: number;
  name?: string;
  email?: string;
  country?: string;
  schoolYear?: string;
  interests?: string;
  skills?: string;
  about?: string;
  funFact?: string;
  photo?: string; // small data URL, only if the person added one
  registeredAt: number; // joined from the QR code
  profileAt?: number;
  scannedAt?: number;
  hasProfile: boolean;
  emailSentAt?: number;
  emailError?: string;
  icebreakersAsked?: number;
  icebreakersPassed?: number;
};

export type Group = {
  label: string; // "Group 01"
  number: number; // keeps counting up all event
  round: number;
  color: string; // colour of the printed sign at the venue
  memberIds: string[];
  minHand: number;
  maxHand: number;
  createdAt: number;
  auto?: boolean; // formed by automatic grouping
};

export type HuntProgress = {
  found: string[]; // item ids
  startedAt?: number;
  claimedAt?: number;
};

export type Settings = {
  autoGroup: boolean; // form groups automatically as people become ready
  targetSize: number; // ideal group size (4)
  minSize: number; // smallest group allowed when people have waited too long (3)
  maxWaitMin: number; // after this many minutes, form a smaller group or join an open one
};

export type State = {
  version: number;
  people: Person[];
  groups: Group[];
  hunts: Record<string, HuntProgress>; // keyed by group label
  settings: Settings;
  emailReady?: boolean; // server has email configured (filled in by the server)
};

export type ProfileFields = Pick<
  Person,
  "name" | "email" | "country" | "schoolYear" | "interests" | "skills" | "about" | "funFact" | "photo"
>;

export type Op =
  | { type: "join"; token?: string }
  | { type: "profile"; id: string; profile: ProfileFields }
  | { type: "scan"; id: string; handLength: number; handWidth?: number }
  | { type: "leave"; id: string }
  | { type: "addGroups"; groups: Group[] }
  | { type: "replaceGroups"; groups: Group[] }
  | { type: "assign"; id: string; group: string }
  | { type: "settings"; settings: Partial<Settings> }
  | { type: "emailStatus"; id: string; sentAt?: number; error?: string }
  | { type: "hunt"; group: string; item: string; found: boolean }
  | { type: "claim"; group: string }
  | { type: "icebreaker"; id: string; action: "next" | "pass" }
  | { type: "seed"; people: Array<Omit<Person, "id">> }
  | { type: "clear" };

/** Operations only the event laptop itself may send (never a visitor's phone). */
export const ADMIN_OPS: ReadonlyArray<Op["type"]> = [
  "scan",
  "addGroups",
  "replaceGroups",
  "assign",
  "settings",
  "emailStatus",
  "seed",
  "clear",
];

export const defaultSettings = (): Settings => ({ autoGroup: true, targetSize: 4, minSize: 3, maxWaitMin: 3 });

export const emptyState = (): State => ({
  version: 0,
  people: [],
  groups: [],
  hunts: {},
  settings: defaultSettings(),
});

const HUNT_IDS = new Set([...HUNT_ITEMS.map((item) => item.id), HUNT_BONUS.id]);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function nextId(people: Person[]): string {
  const highest = people.reduce((max, person) => {
    const n = Number.parseInt(person.id.replace(/\D/g, ""), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return `P-${String(highest + 1).padStart(3, "0")}`;
}

const clean = (value: string | undefined, max = 280) => {
  const trimmed = (value ?? "").trim().slice(0, max);
  return trimmed || undefined;
};

/** Ready to be grouped: profile shared AND hand scanned. */
export const isReady = (p: Person) => p.hasProfile && typeof p.handLength === "number";
export const readyAt = (p: Person) => Math.max(p.profileAt ?? 0, p.scannedAt ?? 0);

const handRange = (people: Person[], ids: string[]) => {
  const hands = ids
    .map((id) => people.find((p) => p.id === id)?.handLength)
    .filter((n): n is number => typeof n === "number");
  return hands.length ? { minHand: Math.min(...hands), maxHand: Math.max(...hands) } : { minHand: 0, maxHand: 0 };
};

/** Applies one operation. Returns the new state plus an optional result for the caller. */
export function applyOp(state: State, op: Op): { state: State; result?: unknown } {
  const bump = (next: Omit<State, "version">): State => ({ ...next, version: state.version + 1 });
  const exists = (id: string) => state.people.some((p) => p.id === id);

  switch (op.type) {
    case "join": {
      const person: Person = {
        id: nextId(state.people),
        token: op.token,
        registeredAt: Date.now(),
        hasProfile: false,
      };
      return { state: bump({ ...state, people: [...state.people, person] }), result: person };
    }

    case "profile": {
      if (!exists(op.id)) throw new Error("We couldn’t find you — please scan the join code again.");
      const p = op.profile;
      if (!clean(p.name, 40)) throw new Error("Please add a name or nickname.");
      const email = clean(p.email, 120)?.toLowerCase();
      if (!email || !EMAIL_RE.test(email)) throw new Error("Please add a valid email so we can send you your group.");
      const people = state.people.map((person) =>
        person.id === op.id
          ? {
              ...person,
              name: clean(p.name, 40),
              email,
              country: clean(p.country, 60),
              schoolYear: clean(p.schoolYear, 40),
              interests: clean(p.interests, 160),
              skills: clean(p.skills, 160),
              about: clean(p.about),
              funFact: clean(p.funFact),
              photo: p.photo && p.photo.startsWith("data:image/") && p.photo.length < 200_000 ? p.photo : undefined,
              profileAt: person.profileAt ?? Date.now(),
              hasProfile: true,
            }
          : person,
      );
      return { state: bump({ ...state, people }) };
    }

    case "scan": {
      if (!exists(op.id)) throw new Error(`${op.id} isn’t checked in.`);
      const length = Number(op.handLength);
      if (!Number.isFinite(length) || length < 3 || length > 12) {
        throw new Error("Hand length must be between 3 and 12 inches.");
      }
      const width = Number(op.handWidth);
      const people = state.people.map((person) =>
        person.id === op.id
          ? {
              ...person,
              handLength: Math.round(length * 10) / 10,
              handWidth: Number.isFinite(width) && width > 0 ? Math.round(width * 10) / 10 : undefined,
              scannedAt: Date.now(),
            }
          : person,
      );
      return { state: bump({ ...state, people }) };
    }

    case "leave": {
      // "Leave quietly": removes the person AND their hand measurement and email.
      const people = state.people.filter((person) => person.id !== op.id);
      const groups = state.groups.map((group) => {
        const memberIds = group.memberIds.filter((id) => id !== op.id);
        return { ...group, memberIds, ...handRange(people, memberIds) };
      });
      return { state: bump({ ...state, people, groups }) };
    }

    case "addGroups": {
      const taken = new Set(state.groups.flatMap((g) => g.memberIds));
      const fresh = op.groups
        .map((g) => ({ ...g, memberIds: g.memberIds.filter((id) => !taken.has(id) && exists(id)) }))
        .filter((g) => g.memberIds.length > 0);
      return { state: bump({ ...state, groups: [...state.groups, ...fresh] }) };
    }

    case "replaceGroups":
      return { state: bump({ ...state, groups: op.groups, hunts: {} }) };

    case "assign": {
      const groups = state.groups.map((group) => {
        const without = group.memberIds.filter((id) => id !== op.id);
        const memberIds = group.label === op.group ? [...without, op.id] : without;
        return { ...group, memberIds, ...handRange(state.people, memberIds) };
      });
      return { state: bump({ ...state, groups }) };
    }

    case "settings": {
      const s = { ...state.settings, ...op.settings };
      s.targetSize = Math.min(Math.max(Math.round(s.targetSize), 2), 8);
      s.minSize = Math.min(Math.max(Math.round(s.minSize), 2), s.targetSize);
      s.maxWaitMin = Math.min(Math.max(Number(s.maxWaitMin) || 0, 0), 30);
      return { state: bump({ ...state, settings: s }) };
    }

    case "emailStatus": {
      const people = state.people.map((person) =>
        person.id === op.id ? { ...person, emailSentAt: op.sentAt, emailError: op.error } : person,
      );
      return { state: bump({ ...state, people }) };
    }

    case "hunt": {
      if (!HUNT_IDS.has(op.item)) throw new Error("Unknown hunt item.");
      const current = state.hunts[op.group] ?? { found: [] };
      if (current.claimedAt) return { state };
      const found = op.found
        ? Array.from(new Set([...current.found, op.item]))
        : current.found.filter((item) => item !== op.item);
      const next = { ...current, found, startedAt: current.startedAt ?? Date.now() };
      return { state: bump({ ...state, hunts: { ...state.hunts, [op.group]: next } }) };
    }

    case "claim": {
      const current = state.hunts[op.group] ?? { found: [] };
      const done = HUNT_ITEMS.every((item) => current.found.includes(item.id));
      if (!done) throw new Error(`Find all ${HUNT_ITEMS.length} items before claiming the prize.`);
      if (current.claimedAt) return { state };
      return {
        state: bump({ ...state, hunts: { ...state.hunts, [op.group]: { ...current, claimedAt: Date.now() } } }),
      };
    }

    case "icebreaker": {
      const people = state.people.map((person) =>
        person.id !== op.id
          ? person
          : op.action === "pass"
            ? { ...person, icebreakersPassed: (person.icebreakersPassed ?? 0) + 1 }
            : { ...person, icebreakersAsked: (person.icebreakersAsked ?? 0) + 1 },
      );
      return { state: bump({ ...state, people }) };
    }

    case "seed": {
      const people = [...state.people];
      for (const template of op.people) people.push({ ...template, id: nextId(people) });
      return { state: bump({ ...state, people }) };
    }

    case "clear":
      return { state: { ...emptyState(), settings: state.settings, version: state.version + 1 } };

    default:
      throw new Error("Unknown operation.");
  }
}

/* ------------------------------------------------------------- grouping */

export type GroupingDriver = "count" | "size";

function makeGroup(members: Person[], number: number, round: number, auto = false): Group {
  const hands = members.map((m) => m.handLength ?? 0);
  return {
    label: `Group ${String(number).padStart(2, "0")}`,
    number,
    round,
    color: GROUP_COLORS[(number - 1) % GROUP_COLORS.length],
    memberIds: members.map((m) => m.id),
    minHand: Math.min(...hands),
    maxHand: Math.max(...hands),
    createdAt: Date.now(),
    auto,
  };
}

/**
 * Groups people by HAND LENGTH (the core idea of the project): sort everyone by
 * hand length, then cut that line into contiguous chunks so each group's hands
 * are as close in size as possible. Same rule as the original dev screen.
 */
export function buildGroups(
  people: Person[],
  driver: GroupingDriver,
  value: number,
  firstNumber = 1,
  round = 1,
): Group[] {
  const sorted = people.filter((p) => typeof p.handLength === "number").sort((a, b) => a.handLength! - b.handLength!);
  const total = sorted.length;
  if (total === 0) return [];
  const numGroups =
    driver === "count"
      ? Math.min(Math.max(Math.round(value), 1), total)
      : Math.max(Math.ceil(total / Math.max(Math.round(value), 1)), 1);
  const base = Math.floor(total / numGroups);
  const remainder = total % numGroups;
  const groups: Group[] = [];
  let index = 0;
  for (let g = 0; g < numGroups; g += 1) {
    const size = base + (g < remainder ? 1 : 0);
    groups.push(makeGroup(sorted.slice(index, index + size), firstNumber + g, round));
    index += size;
  }
  return groups;
}

export function groupOf(state: State, id: string): Group | undefined {
  return state.groups.find((group) => group.memberIds.includes(id));
}

export function nextGroupNumber(state: State) {
  return state.groups.reduce((max, g) => Math.max(max, g.number), 0) + 1;
}

/** Open groups (prize not claimed yet) that still have room, closest hand range first. */
export function closestGroup(state: State, person: Person, maxSize = Infinity): Group | undefined {
  const hand = person.handLength ?? 0;
  const distance = (g: Group) => (hand < g.minHand ? g.minHand - hand : hand > g.maxHand ? hand - g.maxHand : 0);
  const open = state.groups.filter((g) => !state.hunts[g.label]?.claimedAt && g.memberIds.length < maxSize);
  return [...open].sort((a, b) => distance(a) - distance(b) || a.memberIds.length - b.memberIds.length)[0];
}

/**
 * One step of REAL-TIME grouping, run every few seconds and after every change.
 *
 *  - As soon as `targetSize` people are ready, the closest-handed `targetSize` of them
 *    become a group (the tightest window in hand-length order).
 *  - If someone has waited `maxWaitMin` minutes and at least `minSize` are ready, the
 *    ones waiting form a smaller group.
 *  - If someone has waited that long and fewer than `minSize` are ready, they join the
 *    open group with the closest hand sizes (up to targetSize + 1 people).
 *
 * Returns the operations to apply (nothing when there's nothing to do).
 */
export function autoGroupStep(state: State, now = Date.now()): Op[] {
  const { autoGroup, targetSize, minSize, maxWaitMin } = state.settings;
  if (!autoGroup) return [];
  const grouped = new Set(state.groups.flatMap((g) => g.memberIds));
  const pool = state.people
    .filter((p) => isReady(p) && !grouped.has(p.id))
    .sort((a, b) => a.handLength! - b.handLength!);
  if (pool.length === 0) return [];

  const ops: Op[] = [];
  let number = nextGroupNumber(state);
  const round = state.groups.reduce((max, g) => Math.max(max, g.round), 0) + 1;
  const made: Group[] = [];

  // 1. Full groups from the tightest windows of hand length.
  while (pool.length >= targetSize) {
    let best = 0;
    for (let i = 1; i + targetSize <= pool.length; i += 1) {
      const span = pool[i + targetSize - 1].handLength! - pool[i].handLength!;
      const bestSpan = pool[best + targetSize - 1].handLength! - pool[best].handLength!;
      if (span < bestSpan) best = i;
    }
    made.push(makeGroup(pool.splice(best, targetSize), number, round, true));
    number += 1;
  }

  // 2. People who have waited long enough.
  const waitedTooLong = pool.some((p) => now - readyAt(p) >= maxWaitMin * 60_000);
  if (pool.length > 0 && waitedTooLong) {
    if (pool.length >= minSize) {
      made.push(makeGroup(pool.splice(0, pool.length), number, round, true));
    } else {
      // Copies, so counting newcomers below never mutates the real state.
      const withNew: State = { ...state, groups: [...state.groups, ...made].map((g) => ({ ...g })) };
      for (const person of pool) {
        const target = closestGroup(withNew, person, targetSize + 1);
        if (target) {
          ops.push({ type: "assign", id: person.id, group: target.label });
          target.memberIds = [...target.memberIds, person.id]; // count them for the next person
        }
      }
    }
  }

  return made.length ? [{ type: "addGroups", groups: made }, ...ops] : ops;
}

/* ---------------------------------------------------------- what a phone may see */

/** Fields of another group member that a visitor is allowed to see. */
const PUBLIC_FIELDS = [
  "id",
  "name",
  "country",
  "schoolYear",
  "interests",
  "skills",
  "about",
  "funFact",
  "photo",
  "hasProfile",
  "registeredAt",
] as const;

/**
 * The slice of state sent to a visitor's phone: their own record, their group and
 * its members' shared profiles (no emails, hand sizes or tokens), their group's hunt,
 * and anonymous counts. Everything else stays on the event laptop.
 */
export function visitorView(state: State, meId: string | null): State {
  const me = meId ? state.people.find((p) => p.id === meId) : undefined;
  const group = me ? groupOf(state, me.id) : undefined;
  const others = (group?.memberIds ?? [])
    .filter((id) => id !== me?.id)
    .map((id) => state.people.find((p) => p.id === id))
    .filter((p): p is Person => Boolean(p))
    .map((p) => {
      const copy: Partial<Person> = {};
      for (const key of PUBLIC_FIELDS) (copy as Record<string, unknown>)[key] = p[key];
      return copy as Person;
    });
  const meCopy = me ? { ...me, token: undefined } : undefined;
  return {
    version: state.version,
    people: meCopy ? [meCopy, ...others] : [],
    groups: group ? [group] : [],
    hunts: group && state.hunts[group.label] ? { [group.label]: state.hunts[group.label] } : {},
    settings: state.settings,
    emailReady: state.emailReady,
    // Anonymous counts for the waiting screen and the big welcome screen.
    stats: {
      joined: state.people.length,
      ready: state.people.filter(isReady).length,
      groups: state.groups.length,
      grouped: state.groups.reduce((n, g) => n + g.memberIds.length, 0),
    },
  } as State;
}

export type Stats = { joined: number; ready: number; groups: number; grouped?: number };

export function statsOf(state: State): Stats {
  const s = (state as State & { stats?: Stats }).stats;
  return (
    s ?? {
      joined: state.people.length,
      ready: state.people.filter(isReady).length,
      groups: state.groups.length,
      grouped: state.groups.reduce((n, g) => n + g.memberIds.length, 0),
    }
  );
}
