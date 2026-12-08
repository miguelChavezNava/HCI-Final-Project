// Standalone server for real use: serves the built site (dist/) and the API together.
//
//   pnpm build
//   pnpm start            (then open http://localhost:3000)
//
// Options: PORT=8080  DATA_FILE=/path/to/db.json

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { apiMiddleware } from "./api.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "..", "dist");
const port = Number(process.env.PORT) || 3000;

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function serveStatic(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const requested = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = path.join(dist, requested);

  // Never serve anything outside dist/; fall back to index.html for unknown paths.
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(dist, "index.html");
  }
  if (!fs.existsSync(file)) {
    res.statusCode = 404;
    res.end("Build the site first: pnpm build");
    return;
  }

  res.setHeader("Content-Type", types[path.extname(file)] || "application/octet-stream");
  if (file.includes(`${path.sep}assets${path.sep}`)) {
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  }
  fs.createReadStream(file).pipe(res);
}

const api = apiMiddleware();

const server = http
  .createServer((req, res) => {
    api(req, res, () => serveStatic(req, res));
  })
  .listen(port, "0.0.0.0", () => {
    console.log(`SameHand running on http://localhost:${port}`);
  });
server.on("close", () => api.close?.());
