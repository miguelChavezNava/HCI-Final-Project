/**
 * Browser side of the SameHand store.
 *
 *   - Server mode (started with vite.samehand.config.ts): the laptop keeps the one
 *     shared copy; phones and the dashboard poll it every ~1.5 s.
 *   - Local mode (no /api, e.g. a static deploy): the same operations run against
 *     this browser's localStorage so the flow can still be demoed on one device.
 *
 * Separate from src/dataStore.ts (the original dev screen's store), which is left
 * untouched.
 */
import { useEffect, useState } from "react";
import { applyOp, emptyState, type Op, type State } from "./storeCore";

export * from "./storeCore";

const LOCAL_KEY = "samehand.state.v1";
const ME_KEY = "samehand.me.v1";
const EVENT = "samehand:store";
const POLL_MS = 1500;
const OFFLINE_AFTER = 3; // failed polls in a row before we tell the visitor

type Mode = "unknown" | "server" | "local";

let mode: Mode = "unknown";
let cache: State = emptyState();
let lanUrl: string | null = null;
let loaded = false;
let failures = 0;

function emit() {
  window.dispatchEvent(new CustomEvent(EVENT));
}

function readLocal(): State {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? { ...emptyState(), ...JSON.parse(raw) } : emptyState();
  } catch {
    return emptyState();
  }
}

async function refresh(): Promise<void> {
  if (mode !== "local") {
    try {
      const response = await fetch("/api/state", { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { state: State; lanUrl: string | null };
      const wasOffline = failures >= OFFLINE_AFTER;
      mode = "server";
      failures = 0;
      lanUrl = body.lanUrl;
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
  const next = readLocal();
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
        headers: { "Content-Type": "application/json" },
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
  localStorage.setItem(LOCAL_KEY, JSON.stringify(out.state));
  cache = out.state;
  emit();
  return out.result as T;
}

export type StoreSnapshot = {
  state: State;
  loaded: boolean;
  lanUrl: string | null;
  mode: Mode;
  offline: boolean;
};

const snapshot = (): StoreSnapshot => ({
  state: cache,
  loaded,
  lanUrl,
  mode,
  offline: failures >= OFFLINE_AFTER,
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

/* ---------- "Who am I" on this phone (set when the QR code is opened) ---------- */

export function getMyId(): string | null {
  try {
    return localStorage.getItem(ME_KEY);
  } catch {
    return null;
  }
}

export function setMyId(id: string | null) {
  try {
    if (id) localStorage.setItem(ME_KEY, id);
    else localStorage.removeItem(ME_KEY);
  } catch {
    // storage blocked: the visitor just has to keep the tab open
  }
  emit();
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

/** Adds demo registrants so the dashboard and grouping can be rehearsed. */
export function seedDemo(howMany = 8) {
  const offset = cache.people.length;
  const people = Array.from({ length: howMany }, (_, i) => {
    const [name, country, schoolYear, interests, skills] = DEMO_PEOPLE[(offset + i) % DEMO_PEOPLE.length];
    const hasProfile = Math.random() > 0.2;
    return {
      handLength: Math.round((6.3 + Math.random() * 2) * 10) / 10,
      registeredAt: Date.now() - (howMany - i) * 60000,
      hasProfile,
      ...(hasProfile ? { name, country, schoolYear, interests, skills, profileAt: Date.now() } : {}),
    };
  });
  return dispatch({ type: "seed", people });
}
