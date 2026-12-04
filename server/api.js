// Shared people + groups store for the facilitator workflow.
//
//   POST   /api/people                 register a person (optionally with a hand length) -> { id }
//   PUT    /api/people/:id/profile     save that person's profile
//   GET    /api/people/:id             a visitor's own status: registered / waiting / matched
//   GET    /api/people                 everyone (for the facilitator dashboard)
//   GET    /api/groups                 all groups created so far (for the facilitator dashboard)
//   POST   /api/groups                 add groups (the dashboard sends who goes where)
//   DELETE /api/people                 clear everyone and every group
//   PUT    /api/people/:id/group       move one person into another group (or a new one)
//   DELETE /api/people/:id             remove one person (the facilitator, or a visitor leaving)
//   GET    /api/info                   this laptop's Wi-Fi address, for the QR codes
//
// Groups are permanent once created: grouping again never reshuffles anyone. People only change
// groups when the facilitator moves them by hand (PUT /api/people/:id/group), and someone who is
// removed (or leaves) just disappears from their group, so it gets smaller.
// Running the grouping again only adds new groups for people who aren't in one yet.
//
// Data lives in server/data/db.json (created automatically). Delete that file to start fresh.
// The same handler runs inside `pnpm dev` / `pnpm preview` (see vite.config.ts) and in the
// standalone server (`pnpm start`, see server/index.js).
//
// NOTE: there is no passcode yet, so anyone who can reach the server can use these endpoints.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE || path.join(here, "data", "db.json");

// Longest text accepted per profile field.
const LIMITS = { name: 60, country: 80, schoolYear: 40, interests: 200, about: 600, funFact: 300 };

/* ---------- Storage ---------- */

let cache = null;

// `nextNumber` is the number the next check-in gets. It keeps counting up even after "Clear all",
// so an old browser tab can never be mistaken for a new person who reuses its ID.
// `removed` remembers who was removed or left, so their phone can say so (instead of "reset").
const emptyDb = (nextNumber = 1) => ({ nextNumber, people: {}, groups: [], lastRun: null, removed: [] });

function loadDb() {
  // If the data file was deleted while the server runs, start over (handy between events).
  if (!fs.existsSync(DATA_FILE)) {
    cache = emptyDb();
    return cache;
  }
  if (!cache) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
      // Files from an older version have a different shape: start fresh.
      cache = parsed && parsed.people && Array.isArray(parsed.groups) ? parsed : emptyDb();
      if (!Number.isInteger(cache.nextNumber)) cache.nextNumber = highestNumber(cache) + 1;
      if (!Array.isArray(cache.removed)) cache.removed = [];
      // Older files: give everyone a stable public id (used for group-mate links).
      for (const person of Object.values(cache.people)) person.publicId ||= newPublicId();
    } catch {
      cache = emptyDb();
    }
  }
  return cache;
}

function saveDb(db) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const temp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(db, null, 2));
  fs.renameSync(temp, DATA_FILE);
}

/* ---------- Helpers ---------- */

function cleanProfile(input) {
  if (!input || typeof input !== "object") return null;
  const profile = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    const value = typeof input[key] === "string" ? input[key].trim() : "";
    profile[key] = value.slice(0, max);
  }
  return profile.name ? profile : null;
}

function cleanHandLength(value) {
  const number = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(number) && number > 0 && number < 50 ? number : null;
}

function highestNumber(db) {
  return Object.keys(db.people).reduce((max, id) => {
    const n = Number.parseInt(id.replace(/\D/g, ""), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
}

function newPublicId() {
  return crypto.randomBytes(4).toString("hex");
}

function nextId(db) {
  const number = Math.max(db.nextNumber, highestNumber(db) + 1);
  db.nextNumber = number + 1;
  return `P-${String(number).padStart(3, "0")}`;
}

function initials(name) {
  return (name.split(/\s+/)[0] || "?").slice(0, 2).toUpperCase();
}

const labelFor = (number) => `Group ${String(number).padStart(2, "0")}`;

// Everyone who has been put in a group, mapped to that group's number.
function groupedIds(db) {
  const map = new Map();
  db.groups.forEach((group, index) => group.memberIds.forEach((id) => map.set(id, index + 1)));
  return map;
}

// People with a finished profile who aren't in a group yet.
function readyCount(db) {
  const grouped = groupedIds(db);
  return Object.values(db.people).filter((person) => person.hasProfile && !grouped.has(person.id)).length;
}

// The facilitator's view of a person (includes hand length).
function facilitatorPerson(person) {
  return { ...person };
}

// What a visitor is allowed to see about themselves. Other people's ids and hand lengths are
// never sent; group members get simple labels (member-1, member-2, ...) and profile text only.
function visitorStatus(db, id) {
  const me = db.people[id];
  if (!me) return null;
  if (!me.hasProfile) return { status: "registered" };

  const grouped = groupedIds(db);
  const number = grouped.get(id);
  if (!number) return { status: "waiting", waiting: readyCount(db) };

  const members = db.groups[number - 1].memberIds
    .map((memberId) => db.people[memberId])
    .filter(Boolean)
    .sort((a, b) => a.registeredAt - b.registeredAt)
    .map((person) => ({
      // Stable even if someone else in the group is removed.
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

function groupsResult(db) {
  if (db.groups.length === 0) return null;
  return {
    createdAt: db.lastRun?.createdAt ?? Date.now(),
    driver: db.lastRun?.driver ?? "count",
    value: db.lastRun?.value ?? db.groups.length,
    groups: db.groups.map((group, index) => {
      const members = group.memberIds.map((id) => db.people[id]).filter(Boolean).map(facilitatorPerson);
      const hands = members.map((m) => m.handLength).filter((h) => h !== null);
      return {
        label: labelFor(index + 1),
        members,
        minHand: hands.length ? Math.min(...hands) : null,
        maxHand: hands.length ? Math.max(...hands) : null,
      };
    }),
  };
}

// The address phones on the same Wi-Fi can use to reach this computer. Skips virtual adapters
// (Docker, VPN, WSL, VMs) and prefers normal home / campus network ranges.
function lanAddress() {
  const virtual = /docker|veth|br-|virtual|vmware|vbox|vethernet|wsl|utun|tun|tap|tailscale|zt/i;
  const candidates = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    if (virtual.test(name)) continue;
    for (const net of list || []) {
      if (net.family === "IPv4" && !net.internal) candidates.push(net.address);
    }
  }
  const isPrivate = (ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  return candidates.find(isPrivate) ?? candidates[0] ?? null;
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

function readJson(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(fail(413, "Request too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(fail(400, "Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

/* ---------- Request handler (connect-style middleware) ---------- */

export function apiMiddleware() {
  return async function handler(req, res, next) {
    const url = new URL(req.url || "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) return next();

    try {
      const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
      const method = req.method;

      if (parts[1] === "people") {
        // POST /api/people
        if (method === "POST" && parts.length === 2) {
          const body = await readJson(req);
          const db = loadDb();
          const id = nextId(db);
          db.people[id] = {
            id,
            handLength: cleanHandLength(body.handLength),
            registeredAt: Date.now(),
            hasProfile: false,
            publicId: newPublicId(),
          };
          saveDb(db);
          return send(res, 201, facilitatorPerson(db.people[id]));
        }

        // GET /api/people  (facilitator)
        if (method === "GET" && parts.length === 2) {
          return send(res, 200, Object.values(loadDb().people).map(facilitatorPerson));
        }

        // DELETE /api/people  (clear everything)
        if (method === "DELETE" && parts.length === 2) {
          const db = emptyDb(loadDb().nextNumber);
          cache = db;
          saveDb(db);
          return send(res, 200, { ok: true });
        }

        // GET /api/people/:id  (a visitor's own status)
        if (method === "GET" && parts.length === 3) {
          const db = loadDb();
          const status = visitorStatus(db, parts[2]);
          if (status) return send(res, 200, status);
          return send(res, 404, { error: "Not found.", removed: db.removed.includes(parts[2]) });
        }

        // DELETE /api/people/:id  (remove one person: the facilitator, or a visitor leaving)
        // Their profile and hand length are deleted and they disappear from their group, which
        // simply gets smaller (group numbers never change).
        if (method === "DELETE" && parts.length === 3) {
          const db = loadDb();
          const id = parts[2];
          if (!db.people[id]) throw fail(404, "Not found.");
          delete db.people[id];
          for (const group of db.groups) group.memberIds = group.memberIds.filter((m) => m !== id);
          db.removed.push(id);
          saveDb(db);
          return send(res, 200, { ok: true });
        }

        // PUT /api/people/:id/profile
        if (method === "PUT" && parts.length === 4 && parts[3] === "profile") {
          const body = await readJson(req);
          const profile = cleanProfile(body.profile);
          if (!profile) throw fail(400, "A name is required.");
          const db = loadDb();
          const person = db.people[parts[2]];
          if (!person) throw fail(404, "Not found.");
          if (groupedIds(db).has(person.id)) throw fail(409, "You are already in a group.");
          Object.assign(person, profile, { hasProfile: true });
          saveDb(db);
          return send(res, 200, { ok: true });
        }

        // PUT /api/people/:id/group  { group: 2 }  or  { group: "new" }
        // The facilitator moves someone into an existing group (by its number), or into a brand
        // new group. Works for people already in a group and for finished profiles that are not
        // in one yet. Group numbers never change: a group that ends up empty keeps its number.
        if (method === "PUT" && parts.length === 4 && parts[3] === "group") {
          const body = await readJson(req);
          const db = loadDb();
          const person = db.people[parts[2]];
          if (!person) throw fail(404, "Not found.");
          if (!person.hasProfile) throw fail(400, "They need to finish their profile before joining a group.");
          if (body.group !== "new" && !(Number.isInteger(body.group) && db.groups[body.group - 1])) {
            throw fail(400, "That group doesn't exist.");
          }
          const current = groupedIds(db).get(person.id);
          if (body.group !== "new" && current === body.group) return send(res, 200, { ok: true });
          for (const group of db.groups) group.memberIds = group.memberIds.filter((m) => m !== person.id);
          if (body.group === "new") db.groups.push({ memberIds: [person.id] });
          else db.groups[body.group - 1].memberIds.push(person.id);
          saveDb(db);
          return send(res, 200, { ok: true });
        }
      }

      // GET /api/info  -> this laptop's Wi-Fi address, so QR codes work on phones
      if (parts[1] === "info" && method === "GET" && parts.length === 2) {
        const port = (req.headers.host || "").split(":")[1] || "";
        const ip = lanAddress();
        return send(res, 200, { lanUrl: ip ? `http://${ip}${port ? `:${port}` : ""}` : null });
      }

      if (parts[1] === "groups") {
        // GET /api/groups
        if (method === "GET" && parts.length === 2) {
          return send(res, 200, groupsResult(loadDb()));
        }

        // POST /api/groups  { driver, value, groups: [{ memberIds: [...] }] }
        // Adds new groups after the existing ones. Existing groups are never changed.
        if (method === "POST" && parts.length === 2) {
          const body = await readJson(req);
          if (!Array.isArray(body.groups) || body.groups.length === 0 || body.groups.length > 500) {
            throw fail(400, "No groups to save.");
          }

          const db = loadDb();
          const grouped = groupedIds(db);
          const seen = new Set();
          const newGroups = [];

          for (const group of body.groups) {
            const ids = Array.isArray(group?.memberIds) ? group.memberIds : [];
            if (ids.length === 0) throw fail(400, "A group can't be empty.");
            for (const id of ids) {
              const person = db.people[id];
              if (!person || !person.hasProfile) throw fail(400, `${id} isn't ready to be grouped.`);
              if (grouped.has(id) || seen.has(id)) {
                throw fail(409, "Some of these people are already in a group. Refresh and try again.");
              }
              seen.add(id);
            }
            newGroups.push({ memberIds: [...ids] });
          }

          db.groups.push(...newGroups);
          db.lastRun = {
            createdAt: Date.now(),
            driver: body.driver === "size" ? "size" : "count",
            value: Number.isFinite(body.value) ? Math.round(body.value) : newGroups.length,
          };
          saveDb(db);
          return send(res, 201, groupsResult(db));
        }
      }

      return send(res, 404, { error: "Not found." });
    } catch (error) {
      const status = typeof error?.status === "number" ? error.status : 500;
      if (status === 500) console.error(error);
      return send(res, status, { error: status === 500 ? "Something went wrong." : error.message });
    }
  };
}
