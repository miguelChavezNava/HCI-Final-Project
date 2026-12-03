/**
 * Vite config for the SameHand event prototype.
 *
 * It reuses the team's vite.config.ts unchanged and only adds:
 *   - the shared event store (server/storePlugin.ts) for phones + laptop,
 *   - samehand.html as the page served at "/",
 *   - email settings from .env.samehand.local (SAMEHAND_SMTP_*).
 *
 *   npx vite --config vite.samehand.config.ts          (event / development)
 *   npx vite build --config vite.samehand.config.ts    (static build, single-device mode)
 *
 * The original app still runs with `pnpm dev` exactly as before.
 */
import path from "node:path";
import { defineConfig, loadEnv, mergeConfig, type Plugin, type UserConfig } from "vite";
import baseConfig from "./vite.config";
import { mailConfigFrom } from "./server/mailer";
import { samehandStore } from "./server/storePlugin";

function samehandHome(): Plugin {
  const redirect = (req: { url?: string }, res: { statusCode: number; setHeader: (k: string, v: string) => void; end: () => void }, next: () => void) => {
    if (req.url === "/" || req.url === "/index.html") {
      res.statusCode = 302;
      res.setHeader("Location", "/samehand.html");
      return res.end();
    }
    next();
  };
  return {
    name: "samehand-home",
    configureServer(server) {
      server.middlewares.use(redirect);
    },
    configurePreviewServer(server) {
      server.middlewares.use(redirect);
    },
  };
}

export default defineConfig((env) => {
  const base = (typeof baseConfig === "function" ? baseConfig(env) : baseConfig) as UserConfig;
  // Email settings come from .env.samehand.local (git-ignored); see README → Email.
  // loadEnv("samehand") reads .env.samehand and .env.samehand.local; real env vars win.
  const mail = mailConfigFrom({
    ...loadEnv("samehand", process.cwd(), "SAMEHAND_"),
    ...loadEnv(env.mode, process.cwd(), "SAMEHAND_"),
  });
  return mergeConfig(base, {
    plugins: [samehandHome(), samehandStore({ mail })],
    server: { watch: { ignored: ["**/server/.data/**"] } },
    build: {
      outDir: "dist/samehand",
      rollupOptions: { input: { samehand: path.resolve(__dirname, "samehand.html") } },
    },
  } satisfies UserConfig);
});
