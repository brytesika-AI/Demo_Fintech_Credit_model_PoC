// POST /api/explain  (Cloudflare Pages Function)
//
// The model never decides credit. It only rewrites deterministic outputs
// (PD, tier, Safe Affordability Limit, SHAP drivers) into plain language.
//   1. Whitelist-validate the payload. Only numbers and known feature labels pass; no PII.
//   2. Ask Workers AI (Llama 3.3 70B + fallbacks, temperature 0.1) for JSON {customer_notice, portfolio_memo}.
//   3. Grounding check: any % or currency figure not in the payload makes us reject the output.
//   4. If AI is unbound, rate-limited, errors, or fails grounding, use the deterministic template.
import { sanitiseExplainInput, templateExplanation, groundingCheck } from "../../shared/explain.js";
import { runModel, MODEL_CHAIN } from "../../shared/ai.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

const SYSTEM = `You are a credit-communications assistant for a regulated digital lender in Africa.
You explain decisions that were ALREADY MADE by a deterministic credit model. You must never change, re-estimate or invent any number.
Rules:
- Use only the facts in the JSON you are given. Use plain words a customer understands (say "loan size compared with what you have repaid before", not "affordability ratio"; "high inflation in Ghana", not "macro inflation stress").
- Use only the facts in the JSON you are given. Quote PD, limit, amounts and inflation exactly as given, or not at all.
- Never mention gender, age, ethnicity, religion, location within a country or any personal attribute.
- Never promise approval or a future limit.
- Never mention credit-bureau (CRB) listing, blacklisting, debt collection or penalties; the tone is supportive, not threatening.
- The amount OFFERED is always safe_affordability_limit (never requested_amount). Describe inflation using inflation_level exactly (\"normal\" means do not call it high).
- Customer notice: the FIRST sentence states the outcome with the exact amount and currency (e.g. "You have been offered a loan of up to GHS 412.") or, if declined is true, that the loan cannot be offered now. Then 90–140 words in total, plain English (reading age ~12), empathetic, states the decision, the 2–3 main reasons in everyday words, exactly 2 concrete numbered actions the customer can take to improve their affordability limit, and that they may request human review and contest the decision under the named regulations.
- Portfolio memo: exactly 2 sentences for the Portfolio Strategy team, mentioning risk tier, PD, affordability headroom and macro-stress sensitivity. Express headroom in words with currency, e.g. "GHS 238 below the GHS 650 requested" or "KES 431 of headroom"; never write a negative number.
Return ONLY a JSON object on one line, no code fences, no line breaks inside strings: {"customer_notice": "...", "portfolio_memo": "..."}`;

// Tolerant parser: models may wrap JSON in code fences, add prose, or put raw line breaks inside strings.
export function parseModelJson(text) {
  if (text && typeof text === "object") text = JSON.stringify(text);
  if (typeof text !== "string") return null;
  const pick = (o) => {
    if (!o || typeof o !== "object") return null;
    const memo = o.portfolio_memo ?? o.risk_note ?? o.portfolioMemo;
    const notice = o.customer_notice ?? o.customerNotice;
    return typeof notice === "string" && typeof memo === "string"
      ? { customer_notice: notice.trim(), portfolio_memo: memo.trim(), risk_note: memo.trim() } : null;
  };
  const t = text.replace(/```(?:json)?/gi, "");
  const s = t.indexOf("{"), e = t.lastIndexOf("}");
  if (s >= 0 && e > s) {
    const body = t.slice(s, e + 1);
    for (const candidate of [body, body.replace(/\r?\n/g, " "), body.replace(/[\u201C\u201D]/g, '"')]) {
      try { const r = pick(JSON.parse(candidate)); if (r) return r; } catch {}
    }
  }
  // last resort: pull the two fields out by key
  const grab = (k) => t.match(new RegExp(`"?${k}"?\\s*:\\s*"([\\s\\S]*?)"\\s*(?:,\\s*"?\\w+"?\\s*:|}|$)`))?.[1];
  return pick({ customer_notice: grab("customer_notice"), portfolio_memo: grab("portfolio_memo") ?? grab("risk_note") });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "invalid JSON" }), { status: 400, headers: JSON_HEADERS });
  }
  const { value, errors } = sanitiseExplainInput(body);
  if (errors) return new Response(JSON.stringify({ error: "validation failed", details: errors }), { status: 422, headers: JSON_HEADERS });

  const fallback = (reason) =>
    new Response(JSON.stringify({ ...templateExplanation(value), source: "template", reason, grounded_on: value }), { headers: JSON_HEADERS });

  if (!env.AI) return fallback("Workers AI binding not configured");

  const facts = {
    market: value.market, currency: value.currency, regulations: value.rules,
    channel: value.channel, pd_percent: value.pd_pct, risk_tier: value.segment, declined: value.declined, decision: value.decision,
    safe_affordability_limit: value.safe_limit, requested_amount: value.requested_amount,
    affordability_headroom: value.safe_limit - value.requested_amount,
    inflation_percent: value.inflation,
    inflation_level: value.inflation > 15 ? "very high" : value.inflation > 6 ? "elevated" : "normal",
    top_drivers: value.drivers.map(({ label, value: v, direction }) => ({ factor: label, value: v, effect: direction })),
  };

  const started = Date.now();
  try {
    const { text, model } = await runModel(env, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify(facts) },
      ],
      temperature: 0.1,
      max_tokens: 600,
    });
    const parsed = parseModelJson(text);
    if (!parsed) return fallback(`model returned non-JSON output: ${String(text).slice(0, 90).replace(/\s+/g, " ")}`);
    const issues = groundingCheck(`${parsed.customer_notice} ${parsed.portfolio_memo}`, value);
    if (issues.length) return fallback(`grounding check failed: ${issues.join("; ")}`);
    return new Response(
      JSON.stringify({ ...parsed, source: "workers-ai", model, latency_ms: Date.now() - started, grounded_on: value }),
      { headers: JSON_HEADERS },
    );
  } catch (e) {
    return fallback(`Workers AI unavailable: ${String(e?.message ?? e).split("\n")[0].replace(/\(?\/[^\s)]+\)?/g, "").trim().slice(0, 100)}`);
  }
}

export function onRequestGet() {
  return new Response(JSON.stringify({ ok: true, endpoint: "POST /api/explain", models: MODEL_CHAIN }), { headers: JSON_HEADERS });
}
