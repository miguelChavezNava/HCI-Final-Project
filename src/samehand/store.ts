/**
 * Browser side of the SameHand store.
 *
 *   - Server mode (started with vite.samehand.config.ts): the laptop keeps the one
 *     shared copy; phones and the dashboard poll it every ~1.5 s. Each phone sends
 *     its secret token, and only gets back what that visitor may see.
 *   - Local mode (no /api, e.g. a static deploy): the same operations run against
 *     this browser's localStorage so the flow can still be demoed on one device.
 *
 * Separate from src/dataStore.ts (the original dev screen's store), which is left
 * untouched.
 */
import { useEffect, useState } from "react";
import { applyOp, autoGroupStep, defaultSettings, emptyState, type Op, type State } from "./storeCore";

export * from "./storeCore";

const LOCAL_KEY = "samehand.state.v1";
const ME_KEY = "samehand.me.v2"; // { id, token } of the visitor using this phone
const EVENT = "samehand:store";
const POLL_MS = 1500;
const OFFLINE_AFTER = 3; // failed polls in a row before we tell the visitor

type Mode = "unknown" | "server" | "local";

let mode: Mode = "unknown";
let cache: State = emptyState();
let lanUrl: string | null = null;
let loaded = false;
let failures = 0;
let laptop = false;

/** Headers that tell the server which visitor this phone belongs to. */
function authHeaders(): Record<string, string> {
  const token = getMe()?.token;
  return token ? { "X-SameHand-Token": token } : {};
}

function emit() {
  window.dispatchEvent(new CustomEvent(EVENT));
}

function readLocal(): State {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return emptyState();
    const saved = JSON.parse(raw);
    return { ...emptyState(), ...saved, settings: { ...defaultSettings(), ...saved.settings } };
  } catch {
    return emptyState();
  }
}

function writeLocal(state: State) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch {
    // storage full or blocked: keep going in memory
  }
}

async function refresh(): Promise<void> {
  if (mode !== "local") {
    try {
      const asked = getMe()?.token;
      const response = await fetch("/api/state", { cache: "no-store", headers: authHeaders() });
      // The visitor joined/left while this was in flight: that answer is for someone else.
      if (getMe()?.token !== asked) return;
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { state: State; lanUrl: string | null; laptop?: boolean };
      const wasOffline = failures >= OFFLINE_AFTER;
      mode = "server";
      failures = 0;
      lanUrl = body.lanUrl;
      laptop = Boolean(body.laptop);
      const changed = body.state.version !== cache.version || !loaded || wasOffline;
      cache = body.state;
      loaded = true;
      if (changed) emit();
      return;
    } catch {
      if (mode === "server") {
        // Keep the last known state; flag the connection after a few misses.
        failures += 1;
        if (failures === OFFLINE_AFTER) emit();
        return;
      }
      mode = "local";
    }
  }
  let next = readLocal();
  // Single-device mode: run the same real-time grouping the server would.
  const grouping = autoGroupStep(next);
  if (grouping.length) {
    for (const op of grouping) next = applyOp(next, op).state;
    writeLocal(next);
  }
  const changed = next.version !== cache.version || !loaded;
  cache = next;
  loaded = true;
  if (changed) emit();
}

let started = false;
function start() {
  if (started) return;
  started = true;
  void refresh();
  window.setInterval(() => void refresh(), POLL_MS);
  window.addEventListener("storage", (event) => {
    if (event.key === LOCAL_KEY) void refresh();
  });
  // Phones slow down timers while the screen is locked or the tab is hidden;
  // catch up immediately when the visitor comes back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });
  window.addEventListener("online", () => void refresh());
}

/** Sends one operation; resolves with the operation's result (e.g. the new Person). */
export async function dispatch<T = unknown>(op: Op): Promise<T> {
  if (mode === "unknown") await refresh();
  if (mode === "server") {
    let response: Response;
    try {
      response = await fetch("/api/op", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(op),
      });
    } catch {
      throw new Error("Can’t reach the event laptop. Check you’re on the event Wi-Fi and try again.");
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? "Something went wrong. Please try again.");
    cache = body.state;
    failures = 0;
    emit();
    return body.result as T;
  }
  const out = applyOp(readLocal(), op);
  let next = out.state;
  for (const extra of autoGroupStep(next)) next = applyOp(next, extra).state;
  writeLocal(next);
  cache = next;
  emit();
  return out.result as T;
}

export type StoreSnapshot = {
  state: State;
  loaded: boolean;
  lanUrl: string | null;
  mode: Mode;
  offline: boolean;
  laptop: boolean; // this browser is the event laptop (sees everyone)
};

const snapshot = (): StoreSnapshot => ({
  state: cache,
  loaded,
  lanUrl,
  mode,
  offline: failures >= OFFLINE_AFTER,
  laptop: mode === "local" || laptop,
});

/** Live shared state; re-renders whenever anything changes. */
export function useStore(): StoreSnapshot {
  const [value, setValue] = useState(snapshot);
  useEffect(() => {
    start();
    const update = () => setValue(snapshot());
    update();
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, []);
  return value;
}

/* ---------- "Who am I" on this phone (set when the visitor joins) ---------- */

type Me = { id: string; token?: string };

function getMe(): Me | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as Me) : null;
  } catch {
    return null;
  }
}

export function getMyId(): string | null {
  return getMe()?.id ?? null;
}

export function setMe(me: Me | null) {
  try {
    if (me) localStorage.setItem(ME_KEY, JSON.stringify(me));
    else localStorage.removeItem(ME_KEY);
  } catch {
    // storage blocked: the visitor just has to keep the tab open
  }
  emit();
}

/** Forgets the visitor on this phone (after leaving, or when the event is cleared). */
export const setMyId = (id: null) => setMe(id);

/** Called when someone opens the join QR: creates their record and remembers it here. */
let joining: Promise<string> | null = null;
export function joinEvent(): Promise<string> {
  joining ??= doJoin().finally(() => (joining = null));
  return joining;
}

async function doJoin(): Promise<string> {
  const result = await dispatch<{ id: string; token?: string } | null>({ type: "join" });
  if (!result?.id) throw new Error("Couldn’t join. Please try again.");
  setMe({ id: result.id, token: result.token });
  void refresh();
  return result.id;
}

export function useMyId(): string | null {
  const [id, setId] = useState(getMyId);
  useEffect(() => {
    const update = () => setId(getMyId());
    window.addEventListener(EVENT, update);
    return () => window.removeEventListener(EVENT, update);
  }, []);
  return id;
}

/** Laptop-only helpers for email (server mode). */
export async function adminPost(path: "/api/test-email" | "/api/resend", body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error ?? "Something went wrong.");
  if (json.state) {
    cache = json.state;
    emit();
  }
  return json;
}

/* ------------------------------------------------------------ demo seeding */

const DEMO_PEOPLE = [
  ["Mina", "South Korea", "Sophomore", "Film, Hiking", "Video editing"],
  ["Dayo", "Nigeria", "Junior", "Soccer, Cooking", "Jollof rice"],
  ["Théo", "France", "Senior", "Music, Cycling", "Guitar"],
  ["Priya", "India", "Freshman", "Dance, Reading", "Bharatanatyam"],
  ["Jun", "Japan", "Junior", "Gaming, Cooking", "Python"],
  ["Ana", "Argentina", "Sophomore", "Tango, Art", "Watercolor"],
  ["Omar", "Egypt", "Senior", "Chess, Travel", "Arabic tutoring"],
  ["Lena", "Germany", "Freshman", "Photography, Coffee", "Latte art"],
  ["Sofia", "Mexico", "Junior", "Baking, Volleyball", "Spanish"],
  ["Wei", "China", "Sophomore", "Calligraphy, Tennis", "Calligraphy"],
  ["Amara", "Ghana", "Senior", "Fashion, Poetry", "Sewing"],
  ["Kenji", "Zimbabwe", "Graduate", "Music, Cooking", "Mbira"],
];

/**
 * Adds demo visitors so grouping can be rehearsed. They are already scanned and have a
 * profile, but NO email (so nobody real gets mail). Real-time grouping picks them up.
 */
export function seedDemo(howMany = 8) {
  const offset = cache.people.length;
  const now = Date.now();
  const people = Array.from({ length: howMany }, (_, i) => {
    const [name, country, schoolYear, interests, skills] = DEMO_PEOPLE[(offset + i) % DEMO_PEOPLE.length];
    return {
      handLength: Math.round((6.3 + Math.random() * 2) * 10) / 10,
      registeredAt: now - (howMany - i) * 60000,
      hasProfile: true,
      name,
      country,
      schoolYear,
      interests,
      skills,
      profileAt: now,
      scannedAt: now,
    };
  });
  return dispatch({ type: "seed", people });
}
