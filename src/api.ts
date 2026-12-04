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

type RequestOptions = { method?: string; body?: unknown; signal?: AbortSignal };

/** Sends a JSON request to the server and returns the JSON reply. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal } = options;
  const response = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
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
    throw new Error(message || `Request failed (${response.status})`);
  }
  return data as T;
}

/** Check where this person stands: registered, waiting for groups, or in a group. */
export function fetchStatus(id: string, signal?: AbortSignal): Promise<ParticipantStatus> {
  return request(`/api/people/${encodeURIComponent(id)}`, { signal });
}
