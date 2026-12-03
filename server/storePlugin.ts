/**
 * The event server: one shared copy of the SameHand data, served by Vite.
 *
 *   GET  /api/state       the state this device may see
 *   POST /api/op          apply one operation (see src/samehand/storeCore.ts)
 *
 * Who may do what:
 *   - The event laptop itself (requests from localhost: scan station, dashboard) sees
 *     everything and may run admin operations (scan, grouping, settings, clear …).
 *   - A visitor's phone identifies itself with the secret token it got when it joined.
 *     It only sees its own record, its group's shared profiles and its group's hunt,
 *     and may only change its own profile / its own group's hunt.
 *
 * Real-time grouping runs here every few seconds (and after every change), so groups
 * form even if nobody has the dashboard open. Each waiting phone polls and switches to its
 * group page the moment its group forms.
 *
 * Data is kept in memory and mirrored to server/.data/samehand.json (git-ignored).
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import {
  ADMIN_OPS,
  applyOp,
  autoGroupStep,
  defaultSettings,
  emptyState,
  groupOf,
  visitorView,
  type Op,
  type Person,
  type State,
} from "../src/samehand/storeCore";

const DATA_DIR = path.resolve(process.cwd(), "server", ".data");
const DATA_FILE = path.join(DATA_DIR, "samehand.json");
const TICK_MS = 5000;

function load(): State {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return { ...emptyState(), ...saved, settings: { ...defaultSettings(), ...saved.settings } };
  } catch {
    return emptyState();
  }
}

function lanAddress(): string | null {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) return net.address;
    }
  }
  return null;
}

function isEventLaptop(req: IncomingMessage) {
  const ip = req.socket.remoteAddress ?? "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error("Body too large"));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function send(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

export function samehandStore(): Plugin {
  let state = load();
  let lanUrl: string | null = null;
  let port = "";

  const persist = () => {
    try {
      if (state.people.length === 0 && state.groups.length === 0) fs.rmSync(DATA_FILE, { force: true });
      else {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(DATA_FILE, JSON.stringify(state));
      }
    } catch {
      // Disk problems should never take the event down; memory still works.
    }
  };

  /** Applies an op, then any automatic grouping. */
  function apply(op: Op): unknown {
    const out = applyOp(state, op);
    state = out.state;
    runAutoGroup();
    persist();
    return out.result;
  }

  function runAutoGroup() {
    for (const op of autoGroupStep(state)) state = applyOp(state, op).state;
  }

  // Groups also form while nobody touches anything (people who have waited long enough).
  setInterval(() => {
    const before = state.version;
    runAutoGroup();
    if (state.version !== before) persist();
  }, TICK_MS).unref();

  const personFromToken = (req: IncomingMessage) => {
    const token = String(req.headers["x-samehand-token"] ?? "");
    return token ? state.people.find((p) => p.token === token) : undefined;
  };

  const viewFor = (req: IncomingMessage): State => {
    return isEventLaptop(req) ? state : visitorView(state, personFromToken(req)?.id ?? null);
  };

  /** Checks a phone only touches its own record and its own group. */
  function checkVisitorOp(op: Op, me: Person | undefined) {
    if (ADMIN_OPS.includes(op.type)) throw new Error("Only the event laptop can do that.");
    if (op.type === "join") return;
    if (!me) throw new Error("Please scan the join code again.");
    if ((op.type === "profile" || op.type === "leave" || op.type === "icebreaker") && op.id !== me.id) {
      throw new Error("You can only change your own profile.");
    }
    if ((op.type === "hunt" || op.type === "claim") && groupOf(state, me.id)?.label !== op.group) {
      throw new Error("You can only update your own group’s hunt.");
    }
  }

  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = (req.url ?? "").split("?")[0];
    if (!url.startsWith("/api/")) return next();
    port = (req.headers.host ?? "").split(":")[1] ?? port;
    const ip = lanAddress();
    lanUrl = ip ? `http://${ip}${port ? `:${port}` : ""}` : null;
    const laptop = isEventLaptop(req);

    try {
      if (url === "/api/state" && req.method === "GET") {
        return send(res, 200, { state: viewFor(req), lanUrl, laptop });
      }

      if (url === "/api/op" && req.method === "POST") {
        const op = JSON.parse(await readBody(req)) as Op;
        if (!laptop) checkVisitorOp(op, personFromToken(req));
        // Joining phones get a fresh secret; the server never trusts one sent by the phone.
        const finalOp: Op = op.type === "join" ? { type: "join", token: randomUUID() } : op;
        const result = apply(finalOp) as Person | undefined;
        const body =
          op.type === "join" && result
            ? { id: result.id, token: result.token }
            : op.type === "join"
              ? null
              : (result ?? null);
        // A phone that just joined should immediately see its own record.
        const view = laptop
          ? viewFor(req)
          : visitorView(state, op.type === "join" ? (result?.id ?? null) : (personFromToken(req)?.id ?? null));
        return send(res, 200, { state: view, result: body });
      }

      return send(res, 404, { error: "Not found" });
    } catch (error) {
      return send(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  };

  return {
    name: "samehand-store",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
