/**
 * Shared data store for SameHand.
 *
 * Everything lives on the shared server (server/api.js), so every device sees the same
 * people and groups:
 *
 *   - The hand-scan / QR screen calls `registerPerson()` when someone scans in.
 *   - The "create your profile" screen calls `saveProfile()` when they submit.
 *   - The dev / facilitator screen reads everyone and creates the groups.
 *
 * Every function that talks to the server is async: use `await`.
 *
 * Groups are permanent once created. Running the grouping again only creates NEW groups
 * for people who aren't in a group yet (see `buildGroups` and `saveGroups`).
 */

import { request } from "./api";

export type Person = {
  id: string; // assigned when they check in, e.g. "P-007"
  handLength: number | null; // inches; null if they never did a hand scan
  handLengthMm?: number | null;
  handMeasurement?: { source: "handprint-rfid"; unit: "mm"; estimatedLengthMm: number; intervalMm: [number, number] | null; handSide: string; mode?: "live" | "prototype-estimate" | "integration-test"; validationStatus?: "not_validated" | "position_checked"; estimateProfileId?: string | null; approximateBandMm?: [number, number] | null; simulatedWithinBand?: boolean; tagBandMidpointMm?: number | null; valueSource?: "uniform_within_tag_band" | "tag_estimator" };
  name?: string;
  country?: string;
  schoolYear?: string;
  interests?: string;
  about?: string;
  funFact?: string;
  registeredAt: number;
  hasProfile: boolean;
  /** Secret check-in token. Only present on the reply to `registerPerson`; put it in the QR link. */
  token?: string;
};

export type Group = {
  label: string; // "Group 01"
  members: Person[];
  minHand: number | null;
  maxHand: number | null;
};

export type GroupingDriver = "count" | "size";

export type GroupingResult = {
  createdAt: number; // when the most recent run happened
  driver: GroupingDriver;
  value: number;
  groups: Group[]; // every group created so far, oldest first
};

/* ------------------------------------------------------------------ live updates */

const listeners = new Set<() => void>();
const POLL_MS = 2000;

function notify() {
  listeners.forEach((listener) => listener());
}

/**
 * Calls back right after any change made here, every couple of seconds for changes made
 * elsewhere, and immediately when the tab becomes visible again (browsers slow timers down in
 * background tabs, so this keeps a dashboard tab fresh the moment you switch back to it).
 */
export function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const timer = window.setInterval(callback, POLL_MS);
  const onVisible = () => {
    if (document.visibilityState === "visible") callback();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", callback);
  return () => {
    listeners.delete(callback);
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", callback);
  };
}

/* ------------------------------------------------------------------ people */

export function getPeople(): Promise<Person[]> {
  return request<Person[]>("/api/people");
}

/**
 * Called by the hand-scan / QR screen: records a new check-in (with their hand length, if
 * known) and returns the person, including the assigned ID to put in the QR code.
 */
export async function registerPerson(handLength?: number): Promise<Person> {
  const person = await request<Person>("/api/people", { method: "POST", body: { handLength } });
  notify();
  return person;
}

export async function registerMeasuredPerson(input: { handLengthMm?: number; handprintReadingId?: string; measurementSessionId?: string; handSide?: "left" | "right" }): Promise<Person> {
  const person = await request<Person>("/api/people", { method: "POST", body: input });
  notify();
  return person;
}

/** Called by the profile screen once someone fills in and submits their profile. */
export async function saveProfile(
  id: string,
  profile: Pick<Person, "name" | "country" | "schoolYear" | "interests" | "about" | "funFact">,
): Promise<void> {
  await request(`/api/people/${encodeURIComponent(id)}/profile`, {
    method: "PUT",
    body: { profile },
  });
  notify();
}

/**
 * Moves someone into another group: a group number (1 = Group 01) or "new" for a new group.
 * Also puts a finished profile that isn't in any group yet into one.
 */
export async function movePerson(id: string, group: number | "new"): Promise<void> {
  await request(`/api/people/${encodeURIComponent(id)}/group`, { method: "PUT", body: { group } });
  notify();
}

/**
 * Removes one person: their profile and hand length are deleted, and they disappear from their
 * group (which gets smaller). Used by the dashboard, and by a visitor choosing to leave.
 */
export async function removePerson(id: string): Promise<void> {
  await request(`/api/people/${encodeURIComponent(id)}`, { method: "DELETE" });
  notify();
}

/** This laptop's Wi-Fi address (like "http://192.168.1.20:5173"), or null if it has none. */
export async function getLanUrl(): Promise<string | null> {
  return (await request<{ lanUrl: string | null }>("/api/info")).lanUrl;
}

/** Deletes every person and every group. */
export async function clearAll(): Promise<void> {
  await request("/api/people", { method: "DELETE" });
  notify();
}

/* ------------------------------------------------------------------ groups */

export function getGroups(): Promise<GroupingResult | null> {
  return request<GroupingResult | null>("/api/groups");
}

/**
 * Adds the groups in `result` to the existing ones. Existing groups are never changed, and the
 * server refuses the request if anyone in it is already in a group.
 */
export async function saveGroups(result: GroupingResult): Promise<void> {
  await request("/api/groups", {
    method: "POST",
    body: {
      driver: result.driver,
      value: result.value,
      groups: result.groups.map((group) => ({ memberIds: group.members.map((m) => m.id) })),
    },
  });
  notify();
}

/**
 * Builds groups by clustering people with similar HAND LENGTH (the core idea of the project):
 * sort everyone by hand length, then split that sorted line into contiguous chunks so each
 * group's hands are as close in size as possible. People with no hand length go last.
 *
 * `driver` chooses which knob the facilitator set:
 *   - "count": make exactly `value` groups.
 *   - "size":  aim for `value` people per group (number of groups is computed).
 *
 * `startAt` is how many groups already exist, so new labels continue the numbering.
 * Pass only people who aren't in a group yet.
 */
export function buildGroups(
  people: Person[],
  driver: GroupingDriver,
  value: number,
  startAt = 0,
): GroupingResult {
  const sorted = [...people].sort((a, b) => {
    if (a.handLength === b.handLength) return a.registeredAt - b.registeredAt;
    if (a.handLength === null) return 1;
    if (b.handLength === null) return -1;
    return a.handLength - b.handLength;
  });
  const total = sorted.length;

  let numGroups: number;
  if (driver === "count") {
    numGroups = Math.min(Math.max(Math.round(value), 1), Math.max(total, 1));
  } else {
    const size = Math.max(Math.round(value), 1);
    numGroups = Math.max(Math.ceil(total / size), 1);
  }

  const base = Math.floor(total / numGroups);
  const remainder = total % numGroups;

  const groups: Group[] = [];
  let index = 0;
  for (let g = 0; g < numGroups; g += 1) {
    const size = base + (g < remainder ? 1 : 0);
    const members = sorted.slice(index, index + size);
    index += size;
    const hands = members.map((m) => m.handLength).filter((h): h is number => h !== null);
    groups.push({
      label: `Group ${String(startAt + g + 1).padStart(2, "0")}`,
      members,
      minHand: hands.length ? Math.min(...hands) : null,
      maxHand: hands.length ? Math.max(...hands) : null,
    });
  }

  return { createdAt: Date.now(), driver, value: Math.round(value), groups };
}

/* -------------------------------------------------------------- demo seeding */

const DEMO_PEOPLE = [
  ["Mina", "South Korea", "Sophomore", "Film, Hiking", "I can solve a Rubik’s cube in a minute."],
  ["Dayo", "Nigeria", "Junior", "Soccer, Cooking", "I’ve met three presidents."],
  ["Théo", "France", "Senior", "Music, Cycling", "I once cycled across Spain."],
  ["Priya", "India", "Freshman", "Dance, Reading", "I’ve read every Harry Potter book twice."],
  ["Jun", "Japan", "Junior", "Gaming, Ramen", "I can eat ramen faster than anyone."],
  ["Ana", "Brazil", "Sophomore", "Capoeira, Art", "I can draw with both hands."],
  ["Omar", "Egypt", "Senior", "Chess, Travel", "I’ve visited 14 countries."],
  ["Lena", "Germany", "Freshman", "Photography, Coffee", "I can name any coffee by smell."],
  ["Sofia", "Mexico", "Junior", "Baking, Volleyball", "I once baked 100 cookies in a day."],
  ["Wei", "China", "Sophomore", "Calligraphy, Tennis", "I can write my name in five scripts."],
  ["Amara", "Ghana", "Senior", "Fashion, Poetry", "I’ve performed on stage in two languages."],
  ["Ivan", "Ukraine", "Junior", "Coding, Climbing", "I can climb a rope with no feet."],
];

/** Fills the server with demo registrants so the dashboard can be tested/demoed. */
export async function seedDemo(howMany = 10): Promise<void> {
  const start = (await getPeople()).length;
  for (let i = 0; i < howMany; i += 1) {
    const template = DEMO_PEOPLE[(start + i) % DEMO_PEOPLE.length];
    // Hand lengths roughly 6.3"–8.3"
    const handLength = Math.round((6.3 + Math.random() * 2) * 10) / 10;
    const person = await registerPerson(handLength);
    if (Math.random() > 0.25) {
      // most, but not all, have a profile yet
      await saveProfile(person.id, {
        name: template[0],
        country: template[1],
        schoolYear: template[2],
        interests: template[3],
        about: "",
        funFact: template[4],
      });
    }
  }
  notify();
}
