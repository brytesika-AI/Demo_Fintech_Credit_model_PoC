// Single-file Cloudflare Worker: static PWA + /api/explain, /api/chat, /api/scenario (Workers AI binding `AI`).
import assets from "./assets.gen.js";
import * as explain from "../functions/api/explain.js";
import * as chat from "../functions/api/chat.js";
import * as scenario from "../functions/api/scenario.js";
import * as health from "../functions/api/health.js";

const API = { "/api/explain": explain, "/api/chat": chat, "/api/scenario": scenario, "/api/health": health };
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const api = API[url.pathname];
    if (api) {
      if (request.method === "POST") return api.onRequestPost({ request, env });
      if (request.method === "GET" && api.onRequestGet) return api.onRequestGet({ request, env });
      return new Response(JSON.stringify({ endpoint: url.pathname, method: "POST" }), { status: 405, headers: { "content-type": "application/json" } });
    }
    const isFile = /\.[a-z0-9]+$/i.test(url.pathname);
    const a = assets[url.pathname] ?? (isFile ? null : assets["/"]);
    if (!a) return new Response("Not found", { status: 404 });
    const cache = url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable"
      : url.pathname === "/sw.js" ? "no-cache" : "public, max-age=300";
    return new Response(a.b64 ? b64(a.body) : a.body, {
      headers: { "content-type": a.type, "cache-control": cache, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" },
    });
  },
};
