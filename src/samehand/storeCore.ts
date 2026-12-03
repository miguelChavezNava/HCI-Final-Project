/**
 * SameHand shared state + operations. Pure functions, used by BOTH the browser and
 * the event server (server/storePlugin.ts), so every phone and the facilitator
 * laptop apply exactly the same rules.
 *
 * The event runs in ROUNDS: a batch of people scans in, the facilitator groups
 * the new arrivals, they do the hunt, and the next batch comes in. Earlier groups
 * (and their hunt progress) are kept while new groups are added.
 */
import { GROUP_COLORS, HUNT_BONUS, HUNT_ITEMS } from "./content";

export type Person = {
  id: string; // assigned at the scan station, e.g. "P-007"
  handLength: number; // inches (wrist crease to middle fingertip)
  handWidth?: number; // inches (across the palm), if the scanner reports it
  name?: string;
  country?: string;
  schoolYear?: string;
  interests?: string;
  skills?: string;
  about?: string;
  funFact?: string;
  photo?: string; // small data URL, only if the person added one
  registeredAt: number;
  profileAt?: number;
  hasProfile: boolean;
  icebreakersAsked?: number;
  icebreakersPassed?: number;
};

export type Group = {
  label: string; // "Group 01"
  number: number; // 1, 2, 3 … (keeps counting across rounds)
  round: number;
  color: string; // colour of the printed sign at the venue
  memberIds: string[];
  minHand: number;
  maxHand: number;
  createdAt: number;
};

export type HuntProgress = {
  found: string[]; // item ids
  startedAt?: number;
  claimedAt?: number;
};

export type State = {
  version: number;
  people: Person[];
  groups: Group[];
  hunts: Record<string, HuntProgress>; // keyed by group label
};

export type ProfileFields = Pick<
  Person,
  "name" | "country" | "schoolYear" | "interests" | "skills" | "about" | "funFact" | "photo"
>;

export type Op =
  | { type: "register"; handLength: number; handWidth?: number }
  | { type: "profile"; id: string; profile: ProfileFields }
  | { type: "leave"; id: string }
  | { type: "addGroups"; groups: Group[] }
  | { type: "replaceGroups"; groups: Group[] }
  | { type: "assign"; id: string; group: string }
  | { type: "hunt"; group: string; item: string; found: boolean }
  | { type: "claim"; group: string }
  | { type: "icebreaker"; id: string; action: "next" | "pass" }
  | { type: "seed"; people: Array<Omit<Person, "id">> }
  | { type: "clear" };

export const emptyState = (): State => ({ version: 0, people: [], groups: [], hunts: {} });

const HUNT_IDS = new Set([...HUNT_ITEMS.map((item) => item.id), HUNT_BONUS.id]);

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

const handRange = (people: Person[], ids: string[]) => {
  const hands = ids
    .map((id) => people.find((p) => p.id === id)?.handLength)
    .filter((n): n is number => typeof n === "number");
  return hands.length ? { minHand: Math.min(...hands), maxHand: Math.max(...hands) } : { minHand: 0, maxHand: 0 };
};

/** Applies one operation. Returns the new state plus an optional result for the caller. */
export function applyOp(state: State, op: Op): { state: State; result?: unknown } {
  const bump = (next: Omit<State, "version">): State => ({ ...next, version: state.version + 1 });

  switch (op.type) {
    case "register": {
      const length = Number(op.handLength);
      if (!Number.isFinite(length) || length < 3 || length > 12) {
        throw new Error("Hand length must be between 3 and 12 inches.");
      }
      const width = Number(op.handWidth);
      const person: Person = {
        id: nextId(state.people),
        handLength: Math.round(length * 10) / 10,
        handWidth: Number.isFinite(width) && width > 0 ? Math.round(width * 10) / 10 : undefined,
        registeredAt: Date.now(),
        hasProfile: false,
      };
      return { state: bump({ ...state, people: [...state.people, person] }), result: person };
    }

    case "profile": {
      if (!clean(op.profile.name, 40)) throw new Error("Please add a name or nickname.");
      const p = op.profile;
      const people = state.people.map((person) =>
        person.id === op.id
          ? {
              ...person,
              name: clean(p.name, 40),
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

    case "leave": {
      // "Leave quietly": removes the person AND their hand measurement.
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
        .map((g) => ({ ...g, memberIds: g.memberIds.filter((id) => !taken.has(id)) }))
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
      return { state: { ...emptyState(), version: state.version + 1 } };

    default:
      throw new Error("Unknown operation.");
  }
}

/* ------------------------------------------------------------- grouping */

export type GroupingDriver = "count" | "size";

/**
 * Groups people by HAND LENGTH (the core idea of the project): sort everyone by
 * hand length, then cut that line into contiguous chunks so each group's hands
 * are as close in size as possible. Same rule as the original dev screen.
 *
 * `firstNumber` continues the numbering from earlier rounds (Group 04, 05 …).
 */
export function buildGroups(
  people: Person[],
  driver: GroupingDriver,
  value: number,
  firstNumber = 1,
  round = 1,
): Group[] {
  const sorted = [...people].sort((a, b) => a.handLength - b.handLength);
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
    const members = sorted.slice(index, index + size);
    index += size;
    const number = firstNumber + g;
    const hands = members.map((m) => m.handLength);
    groups.push({
      label: `Group ${String(number).padStart(2, "0")}`,
      number,
      round,
      color: GROUP_COLORS[(number - 1) % GROUP_COLORS.length],
      memberIds: members.map((m) => m.id),
      minHand: Math.min(...hands),
      maxHand: Math.max(...hands),
      createdAt: Date.now(),
    });
  }
  return groups;
}

export function groupOf(state: State, id: string): Group | undefined {
  return state.groups.find((group) => group.memberIds.includes(id));
}

/** The existing group whose hand range is closest to this person (for latecomers). */
export function closestGroup(state: State, person: Person): Group | undefined {
  const distance = (g: Group) =>
    person.handLength < g.minHand
      ? g.minHand - person.handLength
      : person.handLength > g.maxHand
        ? person.handLength - g.maxHand
        : 0;
  const open = state.groups.filter((g) => !state.hunts[g.label]?.claimedAt);
  return [...open].sort((a, b) => distance(a) - distance(b) || a.memberIds.length - b.memberIds.length)[0];
}
