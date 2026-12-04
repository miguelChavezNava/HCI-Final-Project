/**
 * Vite config for the SameHand event prototype.
 *
 * It reuses the team's vite.config.ts unchanged and only adds:
 *   - the shared event store (server/storePlugin.ts) for phones + laptop,
 *   - samehand.html as the page served at "/".
 *
 *   npx vite --config vite.samehand.config.ts          (event / development)
 *   npx vite build --config vite.samehand.config.ts    (static build, single-device mode)
 *
 * The original app still runs with `pnpm dev` exactly as before.
 */
import path from "node:path";
import { defineConfig, mergeConfig, type Plugin, type UserConfig } from "vite";
import baseConfig from "./vite.config";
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
  return mergeConfig(base, {
    plugins: [samehandHome(), samehandStore()],
    server: { watch: { ignored: ["**/server/.data/**"] } },
    build: {
      outDir: "dist/samehand",
      rollupOptions: { input: { samehand: path.resolve(__dirname, "samehand.html") } },
    },
  } satisfies UserConfig);
});
