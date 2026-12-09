/**
 * Demo mode only (pnpm build:demo). A browser-only stand-in for the server in server/api.js, so
 * the whole site can be hosted as plain static files. Everything is stored in THIS browser
 * (localStorage), so each visitor of the public demo gets a private sandbox, and tabs of the same
 * browser share it: one tab can be the facilitator and another a visitor.
 *
 * It answers the same requests as the real server, so the screens run unchanged. It is not used
 * by the normal build: src/api.ts only loads it when the build mode is "demo".
 */

import { NotFoundError } from "../api";

type Stored = {
  id: string;
  handLength: number | null;
  handLengthMm: number | null;
  registeredAt: number;
  hasProfile: boolean;
  publicId: string;
  token: string;
  name?: string;
  country?: string;
  schoolYear?: string;
  interests?: string;
  about?: string;
  funFact?: string;
};

type Db = {
  nextNumber: number;
  people: Record<string, Stored>;
  groups: { memberIds: string[] }[];
  lastRun: { createdAt: number; driver: "count" | "size"; value: number } | null;
  removed: string[];
};

const KEY = "samehand-demo:v1";
const LIMITS = { name: 60, country: 80, schoolYear: 40, interests: 200, about: 600, funFact: 300 };

/* ---------- Storage (falls back to memory if the browser blocks localStorage) ---------- */

let memory: string | null = null;

function readRaw(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return memory;
  }
}

function writeRaw(value: string | null) {
  memory = value;
  try {
    if (value === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch {
    /* in-memory only */
  }
}

const rand = () => Math.random().toString(16).slice(2, 10).padEnd(8, "0");
const pad = (n: number) => `P-${String(n).padStart(3, "0")}`;
const round1 = (n: number) => Math.round(n * 10) / 10;

const SAMPLE_PEOPLE = [
  ["Mina", "South Korea", "Sophomore", "Film, Hiking", "I can solve a Rubik’s cube in a minute."],
  ["Dayo", "Nigeria", "Junior", "Soccer, Cooking", "I’ve met three presidents."],
  ["Théo", "France", "Senior", "Music, Cycling", "I once cycled across Spain."],
  ["Priya", "India", "Freshman", "Dance, Reading", "I’ve read every Harry Potter book twice."],
  ["Jun", "Japan", "Junior", "Gaming, Ramen", "I can eat ramen faster than anyone."],
  ["Ana", "Brazil", "Sophomore", "Capoeira, Art", "I can draw with both hands."],
  ["Omar", "Egypt", "Senior", "Chess, Travel", "I’ve visited 14 countries."],
  ["Lena", "Germany", "Freshman", "Photography, Coffee", "I can name any coffee by smell."],
];

/** A fresh sandbox: a few sample guests with finished profiles, so the dashboard isn't empty. */
function freshDb(): Db {
  const db: Db = { nextNumber: 1, people: {}, groups: [], lastRun: null, removed: [] };
  const now = Date.now();
  SAMPLE_PEOPLE.forEach(([name, country, schoolYear, interests, funFact], index) => {
    const id = pad(db.nextNumber++);
    const handLength = round1(6.5 + ((index * 7) % 8) * 0.3);
    db.people[id] = {
      id,
      handLength,
      handLengthMm: round1(handLength * 25.4),
      registeredAt: now - (SAMPLE_PEOPLE.length - index) * 60_000,
      hasProfile: true,
      publicId: rand(),
      token: rand() + rand(),
      name,
      country,
      schoolYear,
      interests,
      about: "",
      funFact,
    };
  });
  return db;
}

function load(): Db {
  const raw = readRaw();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Db;
      if (parsed && parsed.people && Array.isArray(parsed.groups)) return parsed;
    } catch {
      /* fall through to a fresh sandbox */
    }
  }
  const db = freshDb();
  save(db);
  return db;
}

function save(db: Db) {
  writeRaw(JSON.stringify(db));
}

/** Wipes the sandbox (including this visitor's saved check-in) and starts over with the samples. */
export function resetDemo() {
  writeRaw(null);
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("samehand:") && key !== "samehand:facilitator-token") sessionStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}

/* ---------- Same rules as server/api.js ---------- */

class DemoError extends Error {}
const fail = (message: string) => new DemoError(message);

function groupedIds(db: Db) {
  const map = new Map<string, number>();
  db.groups.forEach((group, index) => group.memberIds.forEach((id) => map.set(id, index + 1)));
  return map;
}

const readyCount = (db: Db) => {
  const grouped = groupedIds(db);
  return Object.values(db.people).filter((p) => p.hasProfile && !grouped.has(p.id)).length;
};

function facilitatorPerson(person: Stored) {
  // Secrets never leave the "server", exactly like the real one.
  const { token: _token, publicId: _publicId, ...rest } = person;
  return rest;
}

const initials = (name: string) => (name.split(/\s+/)[0] || "?").slice(0, 2).toUpperCase();

function visitorStatus(db: Db, id: string) {
  const me = db.people[id];
  if (!me) return null;
  if (!me.hasProfile) return { status: "registered" };
  const number = groupedIds(db).get(id);
  if (!number) return { status: "waiting", waiting: readyCount(db) };
  const members = db.groups[number - 1].memberIds
    .map((memberId) => db.people[memberId])
    .filter(Boolean)
    .sort((a, b) => a.registeredAt - b.registeredAt)
    .map((person) => ({
      id: `member-${person.publicId}`,
      initials: initials(person.name || ""),
      isYou: person.id === id,
      name: person.name || "",
      country: person.country || "",
      schoolYear: person.schoolYear || "",
      interests: person.interests || "",
      about: person.about || "",
      funFact: person.funFact || "",
    }));
  return { status: "matched", group: { number, members } };
}

function groupsResult(db: Db) {
  if (db.groups.length === 0) return null;
  return {
    createdAt: db.lastRun?.createdAt ?? Date.now(),
    driver: db.lastRun?.driver ?? "count",
    value: db.lastRun?.value ?? db.groups.length,
    groups: db.groups.map((group, index) => {
      const members = group.memberIds.map((id) => db.people[id]).filter(Boolean).map(facilitatorPerson);
      const hands = members.map((m) => m.handLength).filter((h): h is number => h !== null);
      return {
        label: `Group ${String(index + 1).padStart(2, "0")}`,
        members,
        minHand: hands.length ? Math.min(...hands) : null,
        maxHand: hands.length ? Math.max(...hands) : null,
      };
    }),
  };
}

function cleanProfile(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  const profile: Record<string, string> = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = typeof source[key] === "string" ? (source[key] as string).trim() : "";
    profile[key] = value.slice(0, max);
  }
  return profile.name ? profile : null;
}

/* ---------- Request handler ---------- */

type Options = { method?: string; body?: unknown };

export async function demoRequest<T>(path: string, options: Options = {}): Promise<T> {
  const method = options.method ?? "GET";
  const body = (options.body ?? {}) as Record<string, unknown>;
  const parts = new URL(path, "http://demo.local").pathname.split("/").filter(Boolean); // ["api", ...]
  const db = load();
  const reply = (value: unknown) => value as T;

  if (parts[1] === "admin") {
    // Everyone is a facilitator in the demo: there is no passcode.
    if (method === "GET") return reply({ admin: true, passcodeSet: false });
    return reply({ token: "demo" });
  }

  if (parts[1] === "info") {
    return reply({ lanUrl: window.location.origin });
  }

  if (parts[1] === "people") {
    // POST /api/people: check in.
    if (method === "POST" && parts.length === 2) {
      let inches: number | null = null;
      if (typeof body.handLengthMm === "number" && body.handLengthMm > 0 && body.handLengthMm < 1270) {
        inches = body.handLengthMm / 25.4;
      } else if (typeof body.handLength === "number" && body.handLength > 0 && body.handLength < 50) {
        inches = body.handLength;
      }
      const id = pad(db.nextNumber++);
      const person: Stored = {
        id,
        handLength: inches,
        handLengthMm: inches === null ? null : round1(inches * 25.4),
        registeredAt: Date.now(),
        hasProfile: false,
        publicId: rand(),
        token: rand() + rand(),
      };
      db.people[id] = person;
      save(db);
      return reply({ ...facilitatorPerson(person), token: person.token });
    }

    if (method === "GET" && parts.length === 2) {
      return reply(Object.values(db.people).map(facilitatorPerson));
    }

    if (method === "DELETE" && parts.length === 2) {
      save({ nextNumber: db.nextNumber, people: {}, groups: [], lastRun: null, removed: [] });
      return reply({ ok: true });
    }

    const id = parts[2];

    if (method === "GET" && parts.length === 3) {
      const status = visitorStatus(db, id);
      if (!status) throw new NotFoundError("Not found", db.removed.includes(id));
      return reply(status);
    }

    if (method === "DELETE" && parts.length === 3) {
      if (!db.people[id]) throw new NotFoundError("Not found", db.removed.includes(id));
      delete db.people[id];
      for (const group of db.groups) group.memberIds = group.memberIds.filter((m) => m !== id);
      db.removed.push(id);
      save(db);
      return reply({ ok: true });
    }

    if (method === "PUT" && parts[3] === "profile") {
      const profile = cleanProfile(body.profile);
      if (!profile) throw fail("A name is required.");
      const person = db.people[id];
      if (!person) throw new NotFoundError("Not found", db.removed.includes(id));
      if (groupedIds(db).has(id)) throw fail("You are already in a group.");
      Object.assign(person, profile, { hasProfile: true });
      save(db);
      return reply({ ok: true });
    }

    if (method === "PUT" && parts[3] === "group") {
      const person = db.people[id];
      if (!person) throw new NotFoundError("Not found", db.removed.includes(id));
      if (!person.hasProfile) throw fail("They need to finish their profile before joining a group.");
      const target = body.group;
      if (target !== "new" && !(Number.isInteger(target) && db.groups[(target as number) - 1])) {
        throw fail("That group doesn't exist.");
      }
      if (target !== "new" && groupedIds(db).get(id) === target) return reply({ ok: true });
      for (const group of db.groups) group.memberIds = group.memberIds.filter((m) => m !== id);
      if (target === "new") db.groups.push({ memberIds: [id] });
      else db.groups[(target as number) - 1].memberIds.push(id);
      save(db);
      return reply({ ok: true });
    }
  }

  if (parts[1] === "groups") {
    if (method === "GET") return reply(groupsResult(db));

    if (method === "POST") {
      const groups = Array.isArray(body.groups) ? (body.groups as { memberIds?: string[] }[]) : [];
      if (groups.length === 0 || groups.length > 500) throw fail("No groups to save.");
      const grouped = groupedIds(db);
      const seen = new Set<string>();
      const added: { memberIds: string[] }[] = [];
      for (const group of groups) {
        const ids = Array.isArray(group?.memberIds) ? group.memberIds : [];
        if (ids.length === 0) throw fail("A group can't be empty.");
        for (const memberId of ids) {
          const person = db.people[memberId];
          if (!person || !person.hasProfile) throw fail(`${memberId} isn't ready to be grouped.`);
          if (grouped.has(memberId) || seen.has(memberId)) {
            throw fail("Some of these people are already in a group. Refresh and try again.");
          }
          seen.add(memberId);
        }
        added.push({ memberIds: [...ids] });
      }
      db.groups.push(...added);
      db.lastRun = {
        createdAt: Date.now(),
        driver: body.driver === "size" ? "size" : "count",
        value: typeof body.value === "number" && Number.isFinite(body.value) ? Math.round(body.value) : added.length,
      };
      save(db);
      return reply(groupsResult(db));
    }
  }

  throw fail("This feature isn't part of the online demo.");
}
