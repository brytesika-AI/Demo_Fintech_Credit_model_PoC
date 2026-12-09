// Bundles the built SPA + model data + all /api/* functions into ONE Worker module
// (deployable by pasting into the Cloudflare dashboard editor, or `wrangler deploy`).
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { build } from "esbuild";

const dist = "web/dist";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml" };
const assets = {};
const walk = (d) => readdirSync(d).forEach((f) => {
  const p = join(d, f);
  if (statSync(p).isDirectory()) return walk(p);
  const ext = extname(p), bin = ext === ".png";
  const url = "/" + relative(dist, p).replaceAll("\\", "/");
  assets[url === "/index.html" ? "/" : url] = { body: readFileSync(p, bin ? "base64" : "utf8"), type: TYPES[ext] ?? "application/octet-stream", b64: bin };
});
walk(dist);
writeFileSync("worker/assets.gen.js", `export default ${JSON.stringify(assets)};`);
await build({ entryPoints: ["worker/entry.js"], bundle: true, format: "esm", minify: true, outfile: "worker/dist/worker.js", target: "es2022" });
console.log(`worker/dist/worker.js ${(readFileSync("worker/dist/worker.js").length / 1024).toFixed(0)} KB · ${Object.keys(assets).length} assets`);
