// GET /api/health: reports which Workers AI model is answering right now (tiny probe).
// Used by the Model Inventory panel so the page never claims a model that isn't live.
import { runModel, MODEL_CHAIN } from "../../shared/ai.js";

const H = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export async function onRequestGet({ env }) {
  if (!env?.AI) return new Response(JSON.stringify({ ai_bound: false, chain: MODEL_CHAIN }), { headers: H });
  const t0 = Date.now();
  try {
    const { model, tried } = await runModel(env, { messages: [{ role: "user", content: "Reply with the single word OK." }], max_tokens: 5, temperature: 0 }, { timeoutMs: 8000 });
    return new Response(JSON.stringify({ ai_bound: true, live_model: model, latency_ms: Date.now() - t0, unavailable: tried, chain: MODEL_CHAIN }), { headers: H });
  } catch (e) {
    return new Response(JSON.stringify({ ai_bound: true, live_model: null, error: String(e.message).slice(0, 300), chain: MODEL_CHAIN }), { headers: H });
  }
}
