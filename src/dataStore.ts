/**
 * Shared data store for the HCI group project.
 *
 * Everything lives in the browser's localStorage so that the different screens
 * built by different teammates all read and write the SAME data on one laptop
 * during the live event:
 *
 *   - The hand-scan / QR screen calls `registerPerson()` when someone scans in.
 *   - The "create your profile" screen calls `saveProfile()` when they submit.
 *   - This dev / facilitator screen reads everyone and runs the grouping.
 *
 * When the real database is ready, only the bodies of the functions in this
 * file need to change (e.g. point reads/writes at Firebase/Supabase/an API).
 * No screen that imports from here has to change.
 */

export type Person = {
  id: string; // assigned after the hand scan + QR step, e.g. "P-007"
  handLength: number; // inches
  name?: string;
  country?: string;
  schoolYear?: string;
  interests?: string;
  funFact?: string;
  registeredAt: number;
  hasProfile: boolean;
};

export type Group = {
  label: string; // "Group 01"
  members: Person[];
  minHand: number;
  maxHand: number;
};

export type GroupingDriver = "count" | "size";

export type GroupingResult = {
  createdAt: number;
  driver: GroupingDriver;
  value: number;
  groups: Group[];
};

const PEOPLE_KEY = "hci.people.v1";
const GROUPS_KEY = "hci.groups.v1";
const STORE_EVENT = "hci:store"; // fired for same-tab listeners

/* ---------------------------------------------------------------- helpers */

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    // Notify listeners in THIS tab (the native "storage" event only fires in
    // other tabs). Cross-tab updates come through the "storage" event.
    window.dispatchEvent(new CustomEvent(STORE_EVENT, { detail: { key } }));
  } catch {
    // Storage full or blocked (private mode) — fail quietly so the UI keeps working.
  }
}

/** Subscribe to any change in the store (same tab or another tab). */
export function subscribe(callback: () => void): () => void {
  const sameTab = () => callback();
  const otherTab = (event: StorageEvent) => {
    if (event.key === PEOPLE_KEY || event.key === GROUPS_KEY) callback();
  };
  window.addEventListener(STORE_EVENT, sameTab);
  window.addEventListener("storage", otherTab);
  return () => {
    window.removeEventListener(STORE_EVENT, sameTab);
    window.removeEventListener("storage", otherTab);
  };
}

/* ------------------------------------------------------------------ people */

export function getPeople(): Person[] {
  return read<Person[]>(PEOPLE_KEY, []);
}

function savePeople(people: Person[]) {
  write(PEOPLE_KEY, people);
}

function nextId(people: Person[]): string {
  const highest = people.reduce((max, person) => {
    const n = Number.parseInt(person.id.replace(/\D/g, ""), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return `P-${String(highest + 1).padStart(3, "0")}`;
}

/**
 * Called by the hand-scan / QR screen: records a new check-in with their hand
 * length and returns the assigned ID (to encode into the QR code / show them).
 */
export function registerPerson(handLength: number): Person {
  const people = getPeople();
  const person: Person = {
    id: nextId(people),
    handLength,
    registeredAt: Date.now(),
    hasProfile: false,
  };
  savePeople([...people, person]);
  return person;
}

/** Called by the profile screen once someone fills in and submits their profile. */
export function saveProfile(
  id: string,
  profile: Pick<Person, "name" | "country" | "schoolYear" | "interests" | "funFact">,
): void {
  const people = getPeople().map((person) =>
    person.id === id ? { ...person, ...profile, hasProfile: true } : person,
  );
  savePeople(people);
}

export function clearAll(): void {
  write(PEOPLE_KEY, []);
  write(GROUPS_KEY, null);
}

/* ------------------------------------------------------------------ groups */

export function getGroups(): GroupingResult | null {
  return read<GroupingResult | null>(GROUPS_KEY, null);
}

export function saveGroups(result: GroupingResult): void {
  write(GROUPS_KEY, result);
}

/**
 * Builds groups by clustering people with similar HAND LENGTH (the core idea of
 * the project): sort everyone by hand length, then split that sorted line into
 * contiguous chunks so each group's hands are as close in size as possible.
 *
 * `driver` chooses which knob the facilitator set:
 *   - "count": make exactly `value` groups.
 *   - "size":  aim for `value` people per group (number of groups is computed).
 */
export function buildGroups(
  people: Person[],
  driver: GroupingDriver,
  value: number,
): GroupingResult {
  const sorted = [...people].sort((a, b) => a.handLength - b.handLength);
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
    const hands = members.map((m) => m.handLength);
    groups.push({
      label: `Group ${String(g + 1).padStart(2, "0")}`,
      members,
      minHand: hands.length ? Math.min(...hands) : 0,
      maxHand: hands.length ? Math.max(...hands) : 0,
    });
  }

  return { createdAt: Date.now(), driver, value: Math.round(value), groups };
}

/* -------------------------------------------------------------- demo seeding */

const DEMO_NAMES = [
  ["Mina", "South Korea", "Sophomore", "Film, Hiking"],
  ["Dayo", "Nigeria", "Junior", "Soccer, Cooking"],
  ["Théo", "France", "Senior", "Music, Cycling"],
  ["Priya", "India", "Freshman", "Dance, Reading"],
  ["Jun", "Japan", "Junior", "Gaming, Ramen"],
  ["Ana", "Brazil", "Sophomore", "Capoeira, Art"],
  ["Omar", "Egypt", "Senior", "Chess, Travel"],
  ["Lena", "Germany", "Freshman", "Photography, Coffee"],
  ["Sofia", "Mexico", "Junior", "Baking, Volleyball"],
  ["Wei", "China", "Sophomore", "Calligraphy, Tennis"],
  ["Amara", "Ghana", "Senior", "Fashion, Poetry"],
  ["Ivan", "Ukraine", "Junior", "Coding, Climbing"],
];

/** Fills the store with demo registrants so the dashboard can be tested/demoed. */
export function seedDemo(howMany = 10): void {
  const existing = getPeople();
  const people = [...existing];
  for (let i = 0; i < howMany; i += 1) {
    const template = DEMO_NAMES[(existing.length + i) % DEMO_NAMES.length];
    const id = nextId(people);
    // Hand lengths roughly 6.3"–8.3"
    const handLength = Math.round((6.3 + Math.random() * 2) * 10) / 10;
    const giveProfile = Math.random() > 0.25; // most, but not all, have a profile yet
    people.push({
      id,
      handLength,
      registeredAt: Date.now() - (howMany - i) * 60000,
      hasProfile: giveProfile,
      ...(giveProfile
        ? {
            name: template[0],
            country: template[1],
            schoolYear: template[2],
            interests: template[3],
          }
        : {}),
    });
  }
  savePeople(people);
}
