// Stress-scenario contract shared by /api/scenario and the browser.
// The LLM only translates words into these parameters. Every value is clamped
// here, shown to the user, and the deterministic model does all the scoring.

export const LIMITS = {
  inflation_set: [0, 80],      // absolute CPI %, replaces the market's current value
  inflation_add: [-20, 40],    // percentage-point shock added to current CPI
  affordability_mult: [0.5, 2.5], // multiplies affordability ratio (1.2 = borrowers stretch 20% more)
  streak_add: [-10, 10],       // change in consecutive on-time repayments (floored at 0)
  velocity_mult: [0.2, 3],     // multiplies repayment velocity
};
import { MARKET_NAMES } from "./markets.js";
const MARKETS = ["All", ...MARKET_NAMES];
const ALIASES = { "south africa": "South Africa", "sa": "South Africa", "rsa": "South Africa", kenya: "Kenya", ghana: "Ghana", uganda: "Uganda", tanzania: "Tanzania", zambia: "Zambia", "côte d'ivoire": "Côte d'Ivoire", "cote d'ivoire": "Côte d'Ivoire", "ivory coast": "Côte d'Ivoire", benin: "Benin", "bénin": "Benin" };

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(+v) ? +v : null);

export function sanitiseScenario(o = {}) {
  const out = { market: MARKETS.includes(o.market) ? o.market : "All" };
  for (const [k, range] of Object.entries(LIMITS)) {
    const v = numOrNull(o[k]);
    out[k] = v == null ? null : Number(clamp(k === "streak_add" ? Math.round(v) : v, range).toFixed(3));
  }
  if (out.inflation_set != null) out.inflation_add = null; // set wins over add
  out.label = String(o.label ?? "Custom scenario").replace(/[^\w\s%.,+\-–()]/g, "").slice(0, 80);
  out.active = Object.keys(LIMITS).some((k) => out[k] != null && !(k.endsWith("_mult") && out[k] === 1) && !(k.endsWith("_add") && out[k] === 0));
  return out;
}

export function cleanScenarioText(t) {
  return String(t ?? "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{8,}\d/g, "[number]")
    .slice(0, 300)
    .trim();
}

/** Deterministic fallback parser for common phrasings (used when AI is unavailable). */
export function parseScenarioDeterministic(text) {
  const t = text.toLowerCase();
  const o = { label: text.slice(0, 80) };
  const hits = [...new Set(Object.entries(ALIASES).filter(([k]) => new RegExp(`(^|[^a-zà-ÿ])${k}([^a-zà-ÿ]|$)`).test(t)).map(([, v]) => v))];
  if (hits.length === 1) o.market = hits[0];
  let m;
  if ((m = t.match(/inflation[^\d-]{0,25}(?:to|hits|reaches|at|of)\s*(-?\d+(?:\.\d+)?)\s*%/))) o.inflation_set = +m[1];
  else if ((m = t.match(/inflation[^\d]{0,25}(?:up|rises|increases|jumps|by|\+)\s*(?:by\s*)?(\d+(?:\.\d+)?)\s*(?:pp|points|%|percentage)/))) o.inflation_add = +m[1];
  else if ((m = t.match(/inflation[^\d]{0,25}(?:down|falls|drops|eases)\s*(?:by\s*)?(\d+(?:\.\d+)?)/))) o.inflation_add = -m[1];
  if ((m = t.match(/(?:borrow|request|loan size|affordability|stretch)[^\d]{0,25}(\d+(?:\.\d+)?)\s*%\s*(more|higher|less|lower)?/))) {
    const sign = /less|lower/.test(m[2] ?? "") ? -1 : 1;
    o.affordability_mult = 1 + (sign * +m[1]) / 100;
  }
  if (/(missed|late) payments?|repayment stress|streaks? (break|reset)/.test(t)) o.streak_add = -3;
  if ((m = t.match(/(?:velocity|cycles|repay(?:ment)?s?)[^\d]{0,20}(?:slow|drop|fall)s?[^\d]{0,10}(\d+)\s*%/))) o.velocity_mult = 1 - +m[1] / 100;
  return sanitiseScenario(o);
}

export const SCENARIO_SYSTEM = `You convert a credit-risk stress scenario written in plain English into JSON parameters for a deterministic credit model covering digital micro-loans in 8 African markets.
Return ONLY a JSON object with these keys (use null when the scenario does not mention that lever):
{"market": "All" | ${MARKET_NAMES.map((m) => `"${m}"`).join(" | ")},
 "inflation_set": number | null,      // absolute annual CPI % to apply
 "inflation_add": number | null,      // percentage-point change to current CPI (use instead of inflation_set for relative shocks)
 "affordability_mult": number | null, // e.g. 1.2 if borrowers request 20% more relative to past repayments; 0.9 if 10% less
 "streak_add": integer | null,        // e.g. -3 if a wave of missed payments breaks repayment streaks
 "velocity_mult": number | null,      // e.g. 0.7 if loan cycling slows 30%
 "label": string}                     // <= 8 words describing the scenario
Never invent levers that are not implied. Do not include any explanation outside the JSON.`;
