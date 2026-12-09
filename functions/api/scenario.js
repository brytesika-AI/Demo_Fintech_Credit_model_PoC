// POST /api/scenario  { text: "Ghana inflation hits 45% and borrowers stretch 20% more" }
// Workers AI turns words into clamped model parameters. It never scores anything.
import { sanitiseScenario, cleanScenarioText, parseScenarioDeterministic, SCENARIO_SYSTEM } from "../../shared/scenario.js";
import { runModel } from "../../shared/ai.js";

const H = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return new Response(JSON.stringify({ error: "invalid JSON" }), { status: 400, headers: H }); }
  const text = cleanScenarioText(body?.text);
  if (text.length < 4) return new Response(JSON.stringify({ error: "describe a scenario" }), { status: 422, headers: H });

  const fallback = (reason) =>
    new Response(JSON.stringify({ params: parseScenarioDeterministic(text), source: "rules", reason, text }), { headers: H });
  if (!env.AI) return fallback("Workers AI binding not configured");

  const t0 = Date.now();
  try {
    const { text: r, model } = await runModel(env, { messages: [{ role: "system", content: SCENARIO_SYSTEM }, { role: "user", content: text }], temperature: 0, max_tokens: 200 });
    const s = r.indexOf("{"), e = r.lastIndexOf("}");
    if (s < 0 || e <= s) return fallback("model returned non-JSON output");
    const params = sanitiseScenario(JSON.parse(r.slice(s, e + 1)));
    if (!params.active) return fallback("model found no usable levers");
    return new Response(JSON.stringify({ params, source: "workers-ai", model, latency_ms: Date.now() - t0, text }), { headers: H });
  } catch (err) {
    return fallback(`Workers AI unavailable: ${String(err?.message ?? err).split("\n")[0].slice(0, 80)}`);
  }
}
