/**
 * Tiny shared "database" for the live event, served by the Vite dev/preview server.
 *
 *   GET  /api/state  -> { state, lanUrl }
 *   POST /api/op     -> body is an Op (see src/storeCore.ts); returns { state, result }
 *
 * Phones on the same Wi-Fi as the facilitator laptop reach it through the laptop's
 * network address (printed by `pnpm dev`, and encoded into each QR code).
 * State is kept in memory and mirrored to server/.data/samehand.json so a server restart
 * does not lose check-ins. "Clear all" on the dashboard wipes both.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { applyOp, emptyState, type Op, type State } from "../src/samehand/storeCore";

const DATA_DIR = path.resolve(process.cwd(), "server", ".data");
const DATA_FILE = path.join(DATA_DIR, "samehand.json");

function load(): State {
  try {
    return { ...emptyState(), ...JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) };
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

  const middleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = (req.url ?? "").split("?")[0];
    if (!url.startsWith("/api/")) return next();

    if (url === "/api/state" && req.method === "GET") {
      const port = (req.headers.host ?? "").split(":")[1];
      const ip = lanAddress();
      return send(res, 200, { state, lanUrl: ip ? `http://${ip}${port ? `:${port}` : ""}` : null });
    }

    if (url === "/api/op" && req.method === "POST") {
      try {
        const op = JSON.parse(await readBody(req)) as Op;
        const out = applyOp(state, op);
        state = out.state;
        persist();
        return send(res, 200, { state, result: out.result ?? null });
      } catch (error) {
        return send(res, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    return send(res, 404, { error: "Not found" });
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
