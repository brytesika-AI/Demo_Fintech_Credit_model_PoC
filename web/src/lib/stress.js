// Deterministic portfolio stress test: apply clamped scenario parameters to the
// out-of-time portfolio sample and re-score every loan with the same LightGBM trees.
import { predictPD, tierFor, safeLimit } from "./scoring.js";

function scorePortfolio(data, params) {
  const { model, policy, portfolio } = data;
  const idx = Object.fromEntries(portfolio.columns.map((c, i) => [c, i]));
  const agg = {};
  for (const [market, capacity, , observed, feats, , period] of portfolio.rows) {
    if (period === "dev") continue; // stress tests run on the out-of-time book only
    const x = feats.map((v) => (v == null ? NaN : v));
    const hit = params && (params.market === "All" || params.market === market);
    if (hit) {
      const i = idx.macro_inflation;
      if (params.inflation_set != null) x[i] = params.inflation_set;
      else if (params.inflation_add != null) x[i] = Math.max(0, x[i] + params.inflation_add);
      if (params.affordability_mult != null && !Number.isNaN(x[idx.affordability_ratio])) x[idx.affordability_ratio] *= params.affordability_mult;
      if (params.streak_add != null) x[idx.repeat_streak] = Math.max(0, x[idx.repeat_streak] + params.streak_add);
      if (params.velocity_mult != null) x[idx.repayment_velocity] *= params.velocity_mult;
    }
    const pd = predictPD(model, x);
    const t = tierFor(policy, pd);
    const limit = safeLimit(policy, pd, capacity, x[idx.macro_inflation], x[idx.pricing_ratio], market);
    for (const key of [market, "All"]) {
      const a = (agg[key] ??= { n: 0, pd: 0, approved: 0, limit: 0, el: 0, observed: 0, tiers: { A: 0, B: 0, C: 0, D: 0, E: 0 } });
      a.n++; a.pd += pd; a.approved += t.tier !== "E"; a.observed += observed;
      // currency totals only per market: different currencies must never be summed together
      if (key !== "All") { a.limit += limit; a.el += pd * policy.lgd * limit; }
      a.tiers[t.tier]++;
    }
  }
  for (const a of Object.values(agg)) {
    a.mean_pd = a.pd / a.n; a.approval_rate = a.approved / a.n; a.el_rate = a.limit ? a.el / a.limit : null;
  }
  return agg;
}

export function runStress(data, params) {
  return { base: scorePortfolio(data, null), stressed: scorePortfolio(data, params) };
}
