import { build } from "esbuild";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(path.join(root, "web", "dist"), { recursive: true });

const isDev = process.env.DEV === "1";
const outfile = path.join(root, "web", "dist", "game.bundle.js");

if (!isDev) {
  rmSync(`${outfile}.map`, { force: true });
}

await build({
  entryPoints: [path.join(root, "web", "js", "app.js")],
  bundle: true,
  format: "esm",
  minify: !isDev,
  sourcemap: isDev,
  target: ["es2022"],
  outfile,
  logLevel: "info",
});
