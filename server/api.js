// Shared people + groups store for the facilitator workflow.
//
// Who may call what ("facilitator" = the computer running the site, or anyone who signed in
// with the passcode from server/config.json; "visitor" = the person with that check-in's token):
//
//   POST   /api/people                 anyone: check in -> { id, token }. Only a facilitator can
//                                      set a hand length.
//   PUT    /api/people/:id/profile     visitor (own token) or facilitator: save a profile
//   GET    /api/people/:id             visitor (own token) or facilitator: registered / waiting / matched
//   DELETE /api/people/:id             visitor (leaving) or facilitator: remove one person
//   GET    /api/people                 facilitator: everyone, with hand lengths
//   DELETE /api/people                 facilitator: clear everyone and every group
//   PUT    /api/people/:id/group       facilitator: move one person into another group (or a new one)
//   GET    /api/groups                 facilitator: all groups created so far
//   POST   /api/groups                 facilitator: add groups (the dashboard sends who goes where)
//   GET    /api/info                   facilitator: this laptop's Wi-Fi address, for the QR codes
//   GET    /api/admin/status           anyone: am I signed in as a facilitator?
//   POST   /api/admin/login            anyone: { passcode } -> { token } (limited wrong guesses)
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
// Settings live in server/config.json (restart the site after changing it):
//   facilitatorPasscode          the passcode for signing in to the dashboard from another device
//                                (empty = no remote sign-in at all; the computer running the site
//                                can still use the dashboard)
//   localAccessWithoutPasscode   true  = the computer running the site never needs the passcode
//                                false = everyone, including that computer, must sign in
// The environment variables FACILITATOR_PASSCODE and FACILITATOR_LOCAL_ACCESS (0 or 1) override it.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandprintFeed } from "./handprint.js";
import { createHandprintDevice } from "./handprint-device.js";
import { createHandprintStation } from "./handprint-station.js";
import { createRemoteHandprintDevice } from "./handprint-remote.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = process.env.DATA_FILE || path.join(here, "data", "db.json");

// Longest text accepted per profile field.
const LIMITS = { name: 60, country: 80, schoolYear: 40, interests: 200, about: 600, funFact: 300 };

/* ---------- Facilitator access ---------- */

function readConfig() {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(path.join(here, "config.json"), "utf8"));
  } catch {
    /* no config file: remote sign-in stays off */
  }
  const passcode = process.env.FACILITATOR_PASSCODE ?? file.facilitatorPasscode ?? "";
  const localEnv = process.env.FACILITATOR_LOCAL_ACCESS;
  const local = localEnv !== undefined ? !["0", "false"].includes(localEnv) : file.localAccessWithoutPasscode !== false;
  return { passcode: typeof passcode === "string" ? passcode : "", local };
}

const config = readConfig();
const sessions = new Set(); // sign-in tokens; forgotten when the server restarts
const failures = new Map(); // address -> { count, lockedUntil }
const MAX_FAILURES = 5;
const LOCK_MS = 60_000;

const hash = (value) => crypto.createHash("sha256").update(String(value)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));

const remoteAddress = (req) => (req.socket?.remoteAddress || "").replace(/^::ffff:/, "");

// Is this request coming from the computer that runs the site? (Its own loopback or Wi-Fi
// address.) A phone on the network can't fake this.
function isLocal(req) {
  if (req.headers["x-forwarded-for"]) return false;
  const address = remoteAddress(req);
  if (address === "127.0.0.1" || address === "::1") return true;
  return Object.values(os.networkInterfaces()).some((list) =>
    (list || []).some((net) => net.address === address),
  );
}

function isAdmin(req) {
  if (config.local && isLocal(req)) return true;
  const token = req.headers["x-facilitator-token"];
  return typeof token === "string" && sessions.has(token);
}

function requireAdmin(req) {
  if (!isAdmin(req)) throw fail(401, "Facilitator sign-in required.");
}

// A visitor may act on their own check-in with the secret token they got at check-in.
function requirePersonOrAdmin(req, person) {
  if (isAdmin(req)) return;
  const token = req.headers["x-person-token"];
  if (typeof token === "string" && person.token && safeEqual(token, person.token)) return;
  throw fail(403, "This check-in link isn't valid. Ask a facilitator for a new QR code.");
}

function login(req, passcode) {
  if (!config.passcode) {
    throw fail(403, "Signing in from other devices is turned off. Set facilitatorPasscode in server/config.json.");
  }
  const key = remoteAddress(req);
  const record = failures.get(key) ?? { count: 0, lockedUntil: 0 };
  if (record.lockedUntil > Date.now()) throw fail(429, "Too many wrong guesses. Wait a minute and try again.");
  if (typeof passcode === "string" && safeEqual(passcode, config.passcode)) {
    failures.delete(key);
    const token = crypto.randomBytes(24).toString("hex");
    sessions.add(token);
    return token;
  }
  record.count += 1;
  if (record.count >= MAX_FAILURES) Object.assign(record, { count: 0, lockedUntil: Date.now() + LOCK_MS });
  failures.set(key, record);
  throw fail(401, "Wrong passcode.");
}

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
      for (const person of Object.values(cache.people)) {
        person.publicId ||= newPublicId();
        person.token ||= newToken();
      }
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

function newToken() {
  return crypto.randomBytes(16).toString("hex");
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

// The facilitator's view of a person (includes hand length). Secrets never leave the server.
function facilitatorPerson(person) {
  const { token: _token, publicId: _publicId, ...rest } = person;
  // The legacy field stays in inches for old records and grouping clients.
  return { ...rest, handLengthMm: person.handLengthMm ??
    (person.handLength == null ? null : Math.round(person.handLength * 25.4 * 10) / 10) };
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

export function apiMiddleware(options = {}) {
  const sampleWithinBand = process.env.HANDPRINT_SAMPLE_WITHIN_BAND === "1";
  const handprint = createHandprintFeed({ uuid: () => crypto.randomUUID(),
    allowTest: process.env.HANDPRINT_ALLOW_TEST === "1", allowEstimates: process.env.HANDPRINT_ALLOW_ESTIMATES === "1",
    sampleWithinBand, clock: options.clock, randomInteger: options.randomInteger });
  const remoteMode=process.env.HANDPRINT_DEVICE_MODE==="remote";
  if(remoteMode&&(config.local||!config.passcode))throw Error("Remote deployments require FACILITATOR_LOCAL_ACCESS=0 and a private FACILITATOR_PASSCODE.");
  const receiveReading=value=>handprint.receive(value);
  const device=remoteMode?createRemoteHandprintDevice({token:process.env.HANDPRINT_DEVICE_TOKEN,deviceId:process.env.HANDPRINT_DEVICE_ID||"handprint-main",clock:options.clock,onReading:receiveReading}):
    createHandprintDevice({sourceUrl:process.env.HANDPRINT_DEVICE_URL,onReading:receiveReading,autoConnect:process.env.HANDPRINT_AUTO_CONNECT==="1",autoStateFile:process.env.HANDPRINT_AUTO_STATE_FILE||path.join(path.dirname(DATA_FILE),"reader-auto-state.json")});
  function createCheckIn({mm=null,inches=null,measurement=null,handSide="unspecified"}={}){
    if(mm!==null)inches=mm/25.4;
    const db=structuredClone(loadDb()),id=nextId(db),token=newToken();
    db.people[id]={id,handLength:inches,handLengthMm:mm??(inches===null?null:Math.round(inches*25.4*10)/10),
      ...(measurement?{handMeasurement:{...measurement,handSide:["left","right"].includes(handSide)?handSide:"unspecified"}}:{}),
      registeredAt:Date.now(),hasProfile:false,publicId:newPublicId(),token};
    saveDb(db);cache=db;return {...facilitatorPerson(db.people[id]),token};
  }
  const station=createHandprintStation({feed:handprint,clock:options.clock,automatic:process.env.HANDPRINT_AUTOMATIC_STATION==="1",
    createPerson:measurement=>createCheckIn({mm:measurement?.estimatedLengthMm??null,measurement})});
  const handler = async function handler(req, res, next) {
    const url = new URL(req.url || "/", "http://localhost");
    if (!url.pathname.startsWith("/api/")) return next();

    try {
      const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
      const method = req.method;

      if(parts[1]==="health"&&method==="GET")return send(res,200,{app:"SameHand",version:5,deviceMode:remoteMode?"remote":"local"});
      if(parts[1]==="device"&&parts[2]==="heartbeat"&&method==="POST"){
        if(!remoteMode)throw fail(404,"Device relay is not configured.");
        device.authenticate(req.headers["x-handprint-device-token"]);
        return send(res,200,device.receive(await readJson(req,24000)));
      }

      if(parts[1]==="station"){
        const origin=req.headers.origin;
        if(origin&&new URL(origin).host!==req.headers.host)throw fail(403,"Use the SameHand check-in page.");
        if(method==="GET"&&parts[2]==="state"){requireAdmin(req);return send(res,200,{...station.snapshot(),device:device.snapshot()});}
        if(method==="POST"&&parts[2]==="start"){requireAdmin(req);return send(res,200,station.start());}
        if(method==="POST"&&parts[2]==="claim"){const body=await readJson(req,1000);return send(res,200,station.claim(body.ticket,body.claimId));}
        if(method==="POST"&&parts[2]==="tap"){const body=await readJson(req,1000);return send(res,200,station.tap(body.claimId));}
        if(method==="POST"&&parts[2]==="skip"){const body=await readJson(req,1000);return send(res,200,station.skip(body.claimId));}
        throw fail(404,"Not found.");
      }

      // Private live feed; the bridge runs on this laptop and never writes a person directly.
      if (parts[1] === "handprint") {
        requireAdmin(req);
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw fail(403, "Use this site's measurement screen.");
        if (method === "GET" && parts.length === 3 && parts[2] === "device") return send(res, 200, { ...device.snapshot(), withinBandSampling: sampleWithinBand });
        if (method === "POST" && parts.length === 3 && parts[2] === "control") {
          const body = await readJson(req, 1000);return send(res, 202, await device.command(body.command));
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "readings") {
          return send(res, 200, handprint.receive(await readJson(req, 8000)));
        }
        if (method === "GET" && parts.length === 3 && parts[2] === "latest") {
          return send(res, 200, handprint.snapshot());
        }
        if (method === "POST" && parts.length === 3 && parts[2] === "arm") {
          station.suspend();
          return send(res, 200, handprint.arm());
        }
        throw fail(404, "Not found.");
      }

      // Facilitator sign-in
      if (parts[1] === "admin") {
        if (method === "GET" && parts[2] === "status") {
          return send(res, 200, { admin: isAdmin(req), passcodeSet: config.passcode !== "" });
        }
        if (method === "POST" && parts[2] === "login") {
          const body = await readJson(req);
          return send(res, 200, { token: login(req, body.passcode) });
        }
        throw fail(404, "Not found.");
      }

      if (parts[1] === "people") {
        // POST /api/people  (anyone can check in; only a facilitator can set a hand length)
        if (method === "POST" && parts.length === 2) {
          const body = await readJson(req);
          let measurement = null;
          let mm = null;
          if (["handprintReadingId", "handLengthMm", "handLength"].filter((key) => body[key] !== undefined).length > 1) {
            throw fail(400, "Send one hand-length source.");
          }
          if (body.handprintReadingId !== undefined) {
            requireAdmin(req);
            measurement = handprint.capture(body.handprintReadingId, body.measurementSessionId);
            mm = measurement.estimatedLengthMm;
          } else if (body.handLengthMm !== undefined) {
            requireAdmin(req);
            if (typeof body.handLengthMm !== "number" || !Number.isFinite(body.handLengthMm) ||
                body.handLengthMm <= 0 || body.handLengthMm >= 1270) throw fail(400, "Enter a valid length in mm.");
            mm = body.handLengthMm;
          }
          if (mm !== null && body.handLength !== undefined) throw fail(400, "Send one hand-length source.");
          const inches = mm === null ? (isAdmin(req) ? cleanHandLength(body.handLength) : null) : mm / 25.4;
          const person=createCheckIn({mm,inches,measurement,handSide:body.handSide});
          if (measurement) handprint.complete();
          // The secret token is only ever sent here, to whoever just checked in.
          return send(res, 201, person);
        }

        // GET /api/people  (facilitator)
        if (method === "GET" && parts.length === 2) {
          requireAdmin(req);
          return send(res, 200, Object.values(loadDb().people).map(facilitatorPerson));
        }

        // DELETE /api/people  (clear everything)
        if (method === "DELETE" && parts.length === 2) {
          requireAdmin(req);
          const db = emptyDb(loadDb().nextNumber);
          cache = db;
          saveDb(db);
          handprint.complete();
          return send(res, 200, { ok: true });
        }

        // GET /api/people/:id  (a visitor's own status)
        if (method === "GET" && parts.length === 3) {
          const db = loadDb();
          const person = db.people[parts[2]];
          if (!person) return send(res, 404, { error: "Not found.", removed: db.removed.includes(parts[2]) });
          requirePersonOrAdmin(req, person);
          return send(res, 200, visitorStatus(db, parts[2]));
        }

        // DELETE /api/people/:id  (remove one person: the facilitator, or a visitor leaving)
        // Their profile and hand length are deleted and they disappear from their group, which
        // simply gets smaller (group numbers never change).
        if (method === "DELETE" && parts.length === 3) {
          const db = loadDb();
          const id = parts[2];
          if (!db.people[id]) throw fail(404, "Not found.");
          requirePersonOrAdmin(req, db.people[id]);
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
          requirePersonOrAdmin(req, person);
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
          requireAdmin(req);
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
        requireAdmin(req);
        if(process.env.PUBLIC_BASE_URL)return send(res,200,{lanUrl:process.env.PUBLIC_BASE_URL.replace(/\/+$/,"")});
        const port = (req.headers.host || "").split(":")[1] || "";
        const ip = lanAddress();
        return send(res, 200, { lanUrl: ip ? `http://${ip}${port ? `:${port}` : ""}` : null });
      }

      if (parts[1] === "groups") {
        requireAdmin(req);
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
  return Object.assign(handler, { close: () => device.close() });
}
