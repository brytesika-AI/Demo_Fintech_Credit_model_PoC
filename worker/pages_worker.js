// Cloudflare Pages "advanced mode" _worker.js: /api/* handled here (Workers AI via env.AI),
// everything else served from the uploaded static assets.
import * as explain from "../functions/api/explain.js";
import * as chat from "../functions/api/chat.js";
import * as scenario from "../functions/api/scenario.js";
import * as health from "../functions/api/health.js";

const API = { "/api/explain": explain, "/api/chat": chat, "/api/scenario": scenario, "/api/health": health };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const api = API[url.pathname];
    if (api) {
      if (request.method === "POST") return api.onRequestPost({ request, env });
      if (request.method === "GET" && api.onRequestGet) return api.onRequestGet({ request, env });
      return new Response(JSON.stringify({ endpoint: url.pathname, method: "POST" }), { status: 405, headers: { "content-type": "application/json" } });
    }
    return env.ASSETS.fetch(request);
  },
};
