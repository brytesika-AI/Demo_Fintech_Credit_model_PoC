// /api/explain with a mocked Workers AI binding, using the brief's contract:
// { market, channel, pd_percent, risk_tier, safe_limit, currency, shap_drivers } -> { customer_notice, portfolio_memo }
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/explain.js";

const payload = {
  market: "Ghana", channel: "Partner Bank", pd_percent: 12.34, risk_tier: "Macro-Stressed", currency: "GHS",
  safe_limit: 412, requested_amount: 650, inflation: 38.1,
  shap_drivers: [
    { label: "Macro Inflation Stress", value: 38.1, shap: 0.62 },
    { label: "Affordability Ratio", value: 1.42, shap: 0.31 },
    { label: "Repeat Streak", value: 3, shap: -0.22 },
  ],
};
const req = (b) => new Request("http://x/api/explain", { method: "POST", body: JSON.stringify(b) });
const ai = (response) => ({ run: async () => ({ response }) });

// 1. grounded LLM output passes through, in the brief's output shape
let r = await (await onRequestPost({ request: req(payload), env: { AI: ai(JSON.stringify({
  customer_notice: "You have been offered up to GHS 412. Inflation of 38.1% in Ghana affected this. You may ask for human review.",
  portfolio_memo: "Macro-Stressed at PD 12.3%. Limit GHS 412 sits below the GHS 650 request and is sensitive to 38.1% inflation." })) } })).json();
assert.equal(r.source, "workers-ai");
assert.ok(r.portfolio_memo && r.customer_notice);

// 2. a hallucinated PD or limit triggers the deterministic fallback
r = await (await onRequestPost({ request: req(payload), env: { AI: ai(JSON.stringify({
  customer_notice: "Your risk is 4% so you are approved for GHS 2,000.", portfolio_memo: "Low risk." })) } })).json();
assert.equal(r.source, "template");
assert.match(r.reason, /grounding/);
assert.match(r.customer_notice, /GHS 412/);

// 3. unknown driver labels / free text are rejected (zero-PII contract)
const bad = await onRequestPost({ request: req({ ...payload, shap_drivers: [{ label: "Phone number 0712345678", shap: 1 }] }), env: {} });
assert.equal(bad.status, 422);
// wrong currency for market is rejected
assert.equal((await onRequestPost({ request: req({ ...payload, currency: "KES" }), env: {} })).status, 422);

// 4. no AI binding -> template, never an error
r = await (await onRequestPost({ request: req(payload), env: {} })).json();
assert.equal(r.source, "template");
assert.match(r.customer_notice, /Act 843/);
assert.match(r.portfolio_memo, /headroom|below/);
console.log("EXPLAIN TESTS OK\n---\n" + r.customer_notice + "\n---\n" + r.portfolio_memo);

// Role check: AI states the REQUESTED amount as the offer -> rejected, template used
{
  const ke = { market: "Kenya", channel: "Telco Mobile Wallet", pd_percent: 1.2, risk_tier: "Thin-File Growth", currency: "KES",
    safe_limit: 6406, requested_amount: 5975, inflation: 4.5,
    shap_drivers: [{ label: "Relative Loan Size", value: -0.2, shap: -0.36 }, { label: "Macro Inflation Stress", value: 4.5, shap: -0.25 }] };
  let r = await (await onRequestPost({ request: req(ke), env: { AI: ai(JSON.stringify({
    customer_notice: "You have been offered a loan of up to KES 5975. High inflation affected this.", portfolio_memo: "Thin-File Growth at PD 1.2%." })) } })).json();
  assert.equal(r.source, "template"); assert.match(r.reason, /not the safe limit/);
  assert.match(r.customer_notice, /KES 6,406/);
  r = await (await onRequestPost({ request: req(ke), env: { AI: ai(JSON.stringify({
    customer_notice: "You have been offered a loan of up to KES 6,406. Inflation is normal.", portfolio_memo: "Thin-File Growth at PD 1.2% with KES 431 of headroom over the KES 5,975 requested." })) } })).json();
  assert.equal(r.source, "workers-ai");
  console.log("ROLE CHECK OK");
}

// v10: all 8 markets, their currencies, and the telco feature labels
{
  const { sanitiseExplainInput, groundingCheck, templateExplanation } = await import("../shared/explain.js");
  const { MARKETS } = await import("../shared/markets.js");
  assert.equal(Object.keys(MARKETS).length, 8);
  for (const [market, m] of Object.entries(MARKETS)) {
    const v = sanitiseExplainInput({ market, currency: m.currency, pd_percent: 3.1, risk_tier: "Prime Repeat", safe_limit: 1200, requested_amount: 1000, inflation: m.cpi_now,
      shap_drivers: [{ label: "SIM Tenure", value: 40, shap: -0.2 }, { label: "SIM-Swap / Burst Flag", value: 0, shap: -0.05 }, { label: "Wallet Inflow Velocity", value: 9, shap: -0.1 }] });
    assert.ok(v.value, `${market} accepted: ${v.errors}`);
    const t = templateExplanation(v.value);
    assert.ok(t.customer_notice.includes(`${m.currency} 1,200`), market);
    assert.ok(t.customer_notice.includes(m.rules), `${market} rules in notice`);
    assert.deepEqual(groundingCheck(t.customer_notice + " " + t.portfolio_memo, v.value), [], `${market} template grounded`);
    // an invented amount in this market's currency is caught
    assert.ok(groundingCheck(`You have been offered ${m.currency} 9,999.`, v.value).length > 0, `${market} ungrounded amount caught`);
  }
  // wrong currency for a market is rejected; unknown market rejected
  assert.ok(sanitiseExplainInput({ market: "South Africa", currency: "KES", pd_percent: 2, risk_tier: "Prime Repeat", safe_limit: 1, shap_drivers: [{ label: "SIM Tenure", shap: 0.1 }] }).errors);
  assert.ok(sanitiseExplainInput({ market: "Cameroon", currency: "XAF", pd_percent: 2, risk_tier: "Prime Repeat", safe_limit: 1, shap_drivers: [{ label: "SIM Tenure", shap: 0.1 }] }).errors);
  // South African "R" prefix and CFA wording are policed
  const za = sanitiseExplainInput({ market: "South Africa", currency: "ZAR", pd_percent: 2, risk_tier: "Prime Repeat", safe_limit: 4500, requested_amount: 4000, inflation: 5.2, shap_drivers: [{ label: "Repeat Streak", value: 4, shap: -0.3 }] }).value;
  assert.ok(groundingCheck("You have been offered R 6,000.", za).length > 0);
  assert.deepEqual(groundingCheck("You have been offered R4,500 today.", za), []);
  const ci = sanitiseExplainInput({ market: "Côte d'Ivoire", currency: "XOF", pd_percent: 2, risk_tier: "Prime Repeat", safe_limit: 25000, requested_amount: 20000, inflation: 1.6, shap_drivers: [{ label: "Repeat Streak", value: 4, shap: -0.3 }] }).value;
  assert.ok(groundingCheck("Un prêt de 30000 FCFA... offered FCFA 30,000", ci).length > 0);
  assert.ok(groundingCheck("High inflation reduced this.", ci).some((x) => /neutral band/.test(x)));
  console.log("V10 MARKETS + TELCO LABELS OK (8 markets)");
}
