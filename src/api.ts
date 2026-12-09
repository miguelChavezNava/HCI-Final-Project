// Talks to the shared people / groups server (server/api.js).

export type ProfileFields = {
  name: string;
  country: string;
  schoolYear: string;
  interests: string;
  about: string;
  funFact: string;
};

export type GroupMember = ProfileFields & {
  id: string; // "member-1", "member-2", ... (only meaningful inside this group)
  initials: string;
  isYou: boolean;
};

export type GroupInfo = { number: number; members: GroupMember[] };

/** Checked in, but hasn't submitted a profile yet. */
export type RegisteredInfo = { status: "registered" };
/** Profile submitted; waiting for the facilitator to create groups. */
export type QueueInfo = { status: "waiting"; waiting: number };
/** In a group. Groups never change once created. */
export type MatchedInfo = { status: "matched"; group: GroupInfo };
export type ParticipantStatus = RegisteredInfo | QueueInfo | MatchedInfo;

/** The server doesn't know this person (for example its data was cleared). */
export class NotFoundError extends Error {
  /** True when the facilitator removed this person, or they chose to leave. */
  removed: boolean;
  constructor(message = "Not found", removed = false) {
    super(message);
    this.removed = removed;
  }
}

/** The facilitator needs to sign in (or their sign-in expired, e.g. the server restarted). */
export class AuthError extends Error {}

/** A station scan is valid, but a fresh steady RF reading must return before it can be saved. */
export class ReadingPendingError extends Error {}

/** This visitor's secret check-in token is missing or wrong (for example an old QR link). */
export class ForbiddenError extends Error {}

/* ---------- Who is asking ---------- */

// A facilitator who signed in with the passcode keeps their token for this tab only.
const ADMIN_KEY = "samehand:facilitator-token";
export const adminToken = {
  get: (): string | null => {
    try {
      return sessionStorage.getItem(ADMIN_KEY);
    } catch {
      return null;
    }
  },
  set: (token: string) => {
    try {
      sessionStorage.setItem(ADMIN_KEY, token);
    } catch {
      /* storage unavailable: they will have to sign in again after a refresh */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(ADMIN_KEY);
    } catch {
      /* ignore */
    }
  },
};

// A visitor's secret check-in token (from their QR link). Sent with every request.
let visitorToken: string | null = null;
export const setVisitorToken = (token: string | null | undefined) => {
  visitorToken = token || null;
};

type RequestOptions = { method?: string; body?: unknown; signal?: AbortSignal };

/** Sends a JSON request to the server and returns the JSON reply. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  // Online demo build (pnpm build:demo): answer from the browser instead of a server. In the normal
  // build this condition is false at build time, so none of the demo code is included.
  if (import.meta.env.MODE === "demo") {
    const { demoRequest } = await import("./demo/mockApi");
    return demoRequest<T>(path, options);
  }
  const { method = "GET", body, signal } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const admin = adminToken.get();
  if (admin) headers["x-facilitator-token"] = admin;
  if (visitorToken) headers["x-person-token"] = visitorToken;
  const response = await fetch(path, {
    method,
    signal,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 404) {
    const body = (await response.json().catch(() => null)) as { removed?: boolean } | null;
    throw new NotFoundError("Not found", body?.removed === true);
  }

  // The API always answers with JSON. Anything else (such as a web page) means the request never
  // reached it, for example because the server is an older copy or the API isn't running.
  // Note that a valid reply can be the JSON value `null` (for example "no groups yet").
  const isJson = (response.headers.get("content-type") || "").includes("json");
  const data: unknown = isJson ? await response.json().catch(() => undefined) : undefined;
  if (data === undefined) {
    throw new Error(`The server sent an unexpected reply (${response.status}). Is the API running?`);
  }
  if (!response.ok) {
    const message = (data as { error?: string } | null)?.error;
    if (response.status === 401) throw new AuthError(message || "Sign-in required.");
    if (response.status === 403) throw new ForbiddenError(message || "Not allowed.");
    if (response.status === 425) throw new ReadingPendingError(message || "Waiting for the slider reading.");
    throw new Error(message || `Request failed (${response.status})`);
  }
  return data as T;
}

/** Check where this person stands: registered, waiting for groups, or in a group. */
export function fetchStatus(id: string, signal?: AbortSignal): Promise<ParticipantStatus> {
  return request(`/api/people/${encodeURIComponent(id)}`, { signal });
}

/** Is this device already allowed to use the facilitator dashboard (it is the computer running
 *  the site, or it signed in earlier)? `passcodeSet` is false when sign-in is turned off. */
export function fetchAdminStatus(): Promise<{ admin: boolean; passcodeSet: boolean }> {
  return request("/api/admin/status");
}

/** Signs in with the facilitator passcode. Throws AuthError("Wrong passcode.") if it is wrong. */
export async function adminLogin(passcode: string): Promise<void> {
  const { token } = await request<{ token: string }>("/api/admin/login", {
    method: "POST",
    body: { passcode },
  });
  adminToken.set(token);
}
