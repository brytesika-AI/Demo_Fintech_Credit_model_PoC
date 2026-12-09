// /api/chat and /api/scenario with a mocked Workers AI binding.
import assert from "node:assert/strict";
import * as chat from "../functions/api/chat.js";
import * as scen from "../functions/api/scenario.js";

const req = (b) => new Request("http://x", { method: "POST", body: JSON.stringify(b) });
const ai = (response) => ({ run: async () => ({ response }) });
const facts = { model: { gini: 0.419, ks: 0.332, scorecard_gini: 0.41, gini_lift: 0.009, score_psi: 0.033 },
  markets: [{ market: "Ghana", observed_default_rate: 0.0826, approval_rate: 0.9146 }, { market: "Kenya", observed_default_rate: 0.033, approval_rate: 1 }],
  parity: { adverse_impact_ratio: 0.915, four_fifths_pass: true }, feature_psi: [{ label: "Macro Inflation Stress", psi: 0.163 }], top_iv: [] };

let r = await (await chat.onRequestPost({ request: req({ question: "How good is the model?", facts }), env: { AI: ai("Gini is 0.419 and Ghana defaults at 8.3% vs 3.3% in Kenya.") } })).json();
assert.equal(r.source, "workers-ai", JSON.stringify(r));
r = await (await chat.onRequestPost({ request: req({ question: "How good is the model?", facts }), env: { AI: ai("Gini is 0.62, well above the industry benchmark of 45%.") } })).json();
assert.equal(r.source, "rules"); assert.match(r.reason, /grounding/);
r = await (await chat.onRequestPost({ request: req({ question: "fairness for ghana?", facts }), env: {} })).json();
assert.match(r.answer, /0\.915/);

r = await (await scen.onRequestPost({ request: req({ text: "Ghana inflation hits 45%" }), env: { AI: ai('{"market":"Ghana","inflation_set":45,"inflation_add":null,"affordability_mult":null,"streak_add":null,"velocity_mult":null,"label":"Ghana CPI 45%"}') } })).json();
assert.equal(r.source, "workers-ai"); assert.equal(r.params.inflation_set, 45); assert.equal(r.params.market, "Ghana");
r = await (await scen.onRequestPost({ request: req({ text: "Kenya inflation to 999%" }), env: { AI: ai('{"market":"Kenya","inflation_set":999}') } })).json();
assert.equal(r.params.inflation_set, 80, "clamped");
r = await (await scen.onRequestPost({ request: req({ text: "Kenya inflation rises by 6 points and borrowers request 25% more" }), env: {} })).json();
assert.equal(r.source, "rules"); assert.equal(r.params.inflation_add, 6); assert.equal(r.params.affordability_mult, 1.25); assert.equal(r.params.market, "Kenya");
console.log("AI ENDPOINT TESTS OK");

// Model fallback: first model deprecated -> second answers
{
  const calls = [];
  const env = { AI: { run: async (m) => { calls.push(m); if (calls.length === 1) throw new Error("5028: deprecated"); return { response: '{"market":"Kenya","inflation_set":12}' }; } } };
  const r = await (await scen.onRequestPost({ request: req({ text: "Kenya inflation to 12%" }), env })).json();
  assert.equal(r.source, "workers-ai"); assert.equal(calls.length, 2); assert.equal(r.model, calls[1]);
  console.log("MODEL FALLBACK OK ->", r.model);
}

// /api/health reports the live model, skipping a retired one
{
  const { onRequestGet } = await import("../functions/api/health.js");
  let n = 0;
  const env = { AI: { run: async () => { if (n++ === 0) throw new Error("5028: deprecated"); return { response: "OK" }; } } };
  const r = await (await onRequestGet({ env })).json();
  assert.equal(r.ai_bound, true); assert.ok(r.live_model); assert.equal(r.unavailable.length, 1);
  const r2 = await (await onRequestGet({ env: {} })).json();
  assert.equal(r2.ai_bound, false);
  console.log("HEALTH OK ->", r.live_model);
}

// v10: deterministic scenario parser recognises all 8 markets
{
  const { parseScenarioDeterministic } = await import("../shared/scenario.js");
  const cases = { "Zambia inflation hits 22%": "Zambia", "inflation in South Africa to 9%": "South Africa", "Ivory Coast inflation to 5%": "Côte d'Ivoire",
    "Benin inflation rises by 3 points": "Benin", "Uganda inflation to 12%": "Uganda", "Tanzania inflation to 8%": "Tanzania", "Kenya and Ghana inflation to 20%": "All" };
  for (const [t, m] of Object.entries(cases)) {
    const r = parseScenarioDeterministic(t);
    if (r.market !== m) { console.error("scenario market", t, r.market); process.exit(1); }
  }
  console.log("V10 SCENARIO MARKETS OK");
}
