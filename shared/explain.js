// Shared by the Pages Function and the browser.
//  - sanitiseExplainInput: whitelist validation, so no PII or free text reaches the LLM
//  - templateExplanation:   deterministic fallback built only from the SHAP payload
//  - groundingCheck:        rejects LLM text that states a figure not in the payload

import { MARKETS, MARKET_NAMES } from "./markets.js";

export const FEATURE_LABELS = [
  "Affordability Ratio", "Repayment Velocity", "Repeat Streak", "Macro Inflation Stress",
  "Prior Defaults", "Pricing Ratio", "Tenor (days)", "Lender Share Funded",
  "Days Since Last Loan", "Relative Loan Size",
  // v10 telco / mobile-money signals
  "Wallet Inflow Velocity", "Airtime Top-up Regularity", "P2P Network Diversity",
  "SIM Tenure", "SIM-Swap / Burst Flag",
];

const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

export const SEGMENTS = ["Prime Repeat", "Thin-File Growth", "Macro-Stressed", "Decline / High Risk"];
const CHANNELS = ["Telco Mobile Wallet", "Partner Bank", "Digital"];

/** Accepts the brief's contract {market, channel, pd_percent, risk_tier, safe_limit, currency, shap_drivers}
 *  and the earlier {pd, tier, drivers} shape. Only numbers and whitelisted labels survive. */
export function sanitiseExplainInput(body) {
  const errors = [];
  if (!body || typeof body !== "object") return { errors: ["body must be JSON"] };
  const market = MARKETS[body.market] ? body.market : null;
  if (!market) errors.push(`market must be one of: ${MARKET_NAMES.join(", ")}`);
  const pd = num(body.pd_percent, 0, 100) ? body.pd_percent / 100 : num(body.pd, 0, 1) ? body.pd : null;
  if (pd == null) errors.push("pd_percent must be 0–100");
  const grade = ["A", "B", "C", "D", "E"].includes(body.grade ?? body.tier) ? (body.grade ?? body.tier) : null;
  const segment = SEGMENTS.includes(body.risk_tier) ? body.risk_tier : null;
  if (!segment && !grade) errors.push(`risk_tier must be one of: ${SEGMENTS.join(", ")}`);
  if (!num(body.safe_limit, 0, 1e9)) errors.push("safe_limit must be a non-negative number");
  if (!num(body.requested_amount ?? 0, 0, 1e9)) errors.push("requested_amount invalid");
  if (!num(body.inflation ?? 0, -5, 200)) errors.push("inflation invalid");
  const currency = market ? MARKETS[market].currency : null;
  if (body.currency && currency && body.currency !== currency) errors.push(`currency must be ${currency} for ${market}`);
  const channel = CHANNELS.includes(body.channel) ? body.channel : "Digital";
  const raw = Array.isArray(body.shap_drivers) ? body.shap_drivers : Array.isArray(body.drivers) ? body.drivers : [];
  const clean = [];
  for (const d of raw.slice(0, 5)) {
    const label = d?.label ?? d?.feature;
    if (!FEATURE_LABELS.includes(label) || !num(d?.shap, -50, 50)) {
      errors.push(`driver rejected: ${String(label).slice(0, 40)}`);
      continue;
    }
    clean.push({
      label,
      value: num(d.value, -1e9, 1e9) ? Number(d.value.toFixed(2)) : null,
      shap: Number(d.shap.toFixed(4)),
      direction: d.shap > 0 ? "increases risk" : "reduces risk",
    });
  }
  if (!clean.length) errors.push("at least one SHAP driver is required");
  if (errors.length) return { errors };
  const declined = segment === "Decline / High Risk" || grade === "E" || body.safe_limit === 0;
  return {
    value: {
      market, channel, currency,
      rules: MARKETS[market].rules,
      pd_pct: Number((pd * 100).toFixed(1)),
      segment: segment ?? `Grade ${grade}`,
      grade: grade ?? "",
      declined,
      decision: String(body.decision ?? "").slice(0, 60).replace(/[^\w\s–\-]/g, ""),
      safe_limit: Math.round(body.safe_limit),
      requested_amount: Math.round(body.requested_amount ?? 0),
      inflation: Number((body.inflation ?? 0).toFixed(1)),
      drivers: clean,
    },
  };
}

// Customer-facing wording: no model jargon in an adverse-action notice.
const PLAIN = {
  "Affordability Ratio": "the size of this request compared with what you have repaid before",
  "Repayment Velocity": "how regularly you have completed loans",
  "Repeat Streak": "your run of on-time repayments",
  "Macro Inflation Stress": "current inflation in your country",
  "Prior Defaults": "earlier loans that were not repaid",
  "Pricing Ratio": "the total cost of this loan product",
  "Tenor (days)": "the length of the repayment period",
  "Lender Share Funded": "how this loan is funded",
  "Days Since Last Loan": "the time since your last loan",
  "Relative Loan Size": "the size of the loan requested",
  "Wallet Inflow Velocity": "how often money flows into your mobile wallet",
  "Airtime Top-up Regularity": "how regularly you top up airtime",
  "P2P Network Diversity": "the range of people you send money to and receive money from",
  "SIM Tenure": "how long you have had your SIM card",
  "SIM-Swap / Burst Flag": "a recent SIM change or unusual burst of account activity",
};
const plain = (l) => PLAIN[l] ?? l.toLowerCase();

const fmt = (n) => Math.round(n).toLocaleString("en-US");

const TIPS = {
  "Affordability Ratio": "Request an amount closer to what you have repaid successfully before; your limit grows as you repay.",
  "Repeat Streak": "Each loan you repay on time extends your streak and is the fastest way to unlock a higher limit.",
  "Repayment Velocity": "Repaying regularly, and on or before the due date, builds a stronger repayment track record.",
  "Prior Defaults": "Settling any outstanding past loans will improve future assessments.",
  "Days Since Last Loan": "Steady, regular use of credit you can repay helps more than long gaps followed by large requests.",
  "Relative Loan Size": "Starting with a smaller loan and repaying it on time lets your limit increase safely.",
  "Tenor (days)": "A shorter repayment period can lower the risk assessment for the same amount.",
  "Pricing Ratio": "Loan products with a lower total cost of credit reduce your repayment burden.",
  "Wallet Inflow Velocity": "Receiving income such as wages or sales into your mobile wallet builds a visible cash-flow record.",
  "Airtime Top-up Regularity": "Keeping your number active with regular top-ups shows a stable account history.",
  "P2P Network Diversity": "Using your wallet for everyday payments with the people and businesses you deal with builds a stronger record.",
  "SIM Tenure": "Keeping the same registered SIM over time strengthens your profile.",
  "SIM-Swap / Burst Flag": "If you recently changed your SIM, contact customer care to verify your identity; this check protects your account.",
};

export function templateExplanation(v) {
  const up = v.drivers.filter((d) => d.shap > 0).slice(0, 2);
  const down = v.drivers.filter((d) => d.shap < 0).slice(0, 2);
  const declined = v.declined;
  const decisionLine = declined
    ? `We are unable to offer you a loan at this time.`
    : `You have been offered a loan of up to ${v.currency} ${fmt(v.safe_limit)}.`;
  const reasons = up.length
    ? `The main factors that limited this decision were: ${up.map((d) => plain(d.label)).join(" and ")}.`
    : `No single factor weighed strongly against you.`;
  const helped = down.length
    ? ` Factors working in your favour: ${down.map((d) => plain(d.label)).join(" and ")}.`
    : "";
  // Always two concrete actions (brief requirement): driver-specific first, then universal ones
  const tips = [...new Set([...up.map((d) => TIPS[d.label]).filter(Boolean),
    "Repay on or before each due date: every on-time repayment raises your future limit.",
    "Borrow only what you need now; smaller loans repaid on time unlock larger ones safely."])].slice(0, 2);
  const macro = v.drivers.find((d) => d.label === "Macro Inflation Stress" && d.shap > 0)
    ? ` Part of this decision reflects current economic conditions (inflation of ${v.inflation}%) in ${v.market}, not only your own history.`
    : "";
  const customer_notice =
    `${decisionLine} This decision was made by an automated credit assessment that estimates your ability to repay without over-indebtedness.` +
    ` ${reasons}${helped}${macro}` +
    ` What you can do: (1) ${tips[0]} (2) ${tips[1]}` +
    ` Under the ${v.rules}, you have the right to ask for this decision to be reviewed by a person and to contest it.`;

  const head = up[0] ?? v.drivers[0];
  const headroom = v.requested_amount ? v.safe_limit - v.requested_amount : null;
  const portfolio_memo =
    `${v.segment} borrower in ${v.market} (${v.channel}) at PD ${v.pd_pct}%: ${declined ? "declined and referred for human review" : `safe limit ${v.currency} ${fmt(v.safe_limit)}`}` +
    (headroom != null && !declined ? `, ${headroom >= 0 ? `${v.currency} ${fmt(headroom)} of headroom over` : `${v.currency} ${fmt(-headroom)} below`} the ${v.currency} ${fmt(v.requested_amount)} requested` : "") + `.` +
    ` Primary driver is ${head.label.toLowerCase()} (${head.direction}); inflation at ${v.inflation}% ${v.inflation > 6 ? "applies a macro-stress haircut, so this limit is sensitive to further CPI shocks" : "is within the neutral band, so macro sensitivity is low"}.`;

  return { customer_notice, portfolio_memo, risk_note: portfolio_memo };
}

// Currency tokens for all 8 markets (R only when directly followed by a number, so words are not matched).
const CUR = String.raw`(?:\b(?:KES|GHS|ZAR|UGX|TZS|ZMW|XOF|FCFA|CFA|Ksh)|GH₵|\bR(?=\s?\d)|\$)`;

/** Every percentage and currency amount in the LLM text must come from the payload. */
export function groundingCheck(text, v) {
  const allowedPct = new Set([v.pd_pct, v.inflation].map((n) => Number(n.toFixed(1))));
  const allowedAmt = new Set([v.safe_limit, v.requested_amount, Math.abs(v.safe_limit - v.requested_amount)].map(Math.round));
  const issues = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) {
    const n = Number(Number(m[1]).toFixed(1));
    if (!allowedPct.has(n)) issues.push(`ungrounded percentage ${m[0]}`);
  }
  for (const m of text.matchAll(new RegExp(`${CUR}\\s?([\\d,]+(?:\\.\\d+)?)`, "g"))) {
    const n = Math.round(Number(m[1].replace(/,/g, "")));
    if (!allowedAmt.has(n)) issues.push(`ungrounded amount ${m[0]}`);
  }
  if (/\b(guarantee|guaranteed|always approved|risk[- ]free)\b/i.test(text)) issues.push("prohibited promise language");
  // Role check: the amount "offered" must be the safe limit, never the requested amount
  for (const m of text.matchAll(new RegExp(`offer(?:ed)?[^.]{0,60}?${CUR}\\s?([\\d,]+)`, "gi"))) {
    if (Math.round(Number(m[1].replace(/,/g, ""))) !== Math.round(v.safe_limit)) issues.push(`offered amount ${m[1]} is not the safe limit ${v.safe_limit}`);
  }
  // Inflation must be described consistently with the policy band
  if (v.inflation <= 6 && /\b(high|rising|elevated|severe)\s+inflation\b/i.test(text)) issues.push("calls inflation high although it is within the neutral band");
  if (v.declined && /you have been offered/i.test(text)) issues.push("declined case described as an offer");
  return issues;
}
