// Scores the stratified portfolio sample once (LightGBM champion, PyTorch challenger, PyTorch fraud
// model, policy) and recomputes portfolio metrics for any filter combination, entirely in the browser.
import { predictPD, tierFor, safeLimit, segmentFor, predictMLP } from "./scoring.js";

export function scoreRows(data) {
  const { model, policy, portfolio } = data;
  const cols = portfolio.columns;
  const thr = data.fraud?.review_threshold;
  return portfolio.rows.map(([market, capacity, requested, observed, raw, month, period]) => {
    const x = raw.map((v) => (v == null ? NaN : v));
    const f = Object.fromEntries(cols.map((c, i) => [c, raw[i]]));
    const pd = predictPD(model, x);
    const tier = tierFor(policy, pd).tier;
    const fraud = data.fraud?.model?.type === "mlp" ? predictMLP(data.fraud.model, f) : null;
    return {
      market, capacity, requested, observed, month, period: period ?? "oot", f, pd, tier,
      segment: segmentFor(policy, pd, f),
      limit: safeLimit(policy, pd, capacity, f.macro_inflation ?? 0, f.pricing_ratio ?? 1, market),
      fraud, fraudFlag: fraud != null && thr != null && fraud >= thr,
      challenger: data.ml_stack?.torch_credit ? predictMLP(data.ml_stack.torch_credit, f) : null,
    };
  });
}

export const DEFAULT_FILTERS = { markets: [], segments: [], period: "oot", fraud: "all" };

export function applyFilters(rows, flt) {
  return rows.filter((r) =>
    (!flt.markets.length || flt.markets.includes(r.market)) &&
    (!flt.segments.length || flt.segments.includes(r.segment)) &&
    (flt.period === "all" || r.period === flt.period) &&
    (flt.fraud === "all" || (flt.fraud === "flagged" ? r.fraudFlag : !r.fraudFlag)));
}

export const isFiltered = (flt) => flt.markets.length || flt.segments.length || flt.period !== "oot" || flt.fraud !== "all";

// ---------------------------------------------------------------- metrics
export function auc(y, p) {
  const idx = p.map((v, i) => i).sort((a, b) => p[a] - p[b]);
  let rank = 0, sumPos = 0, nPos = 0, i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && p[idx[j + 1]] === p[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (y[idx[k]]) { sumPos += avg; nPos++; }
    rank = j + 1; i = j + 1;
  }
  const nNeg = y.length - nPos;
  return nPos && nNeg ? (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg) : null;
}

export function ks(y, p) {
  const o = p.map((v, i) => i).sort((a, b) => p[b] - p[a]);
  const nb = y.reduce((a, b) => a + b, 0), ng = y.length - nb;
  if (!nb || !ng) return null;
  let cb = 0, cg = 0, best = 0;
  for (const i of o) { y[i] ? cb++ : cg++; best = Math.max(best, Math.abs(cb / nb - cg / ng)); }
  return best;
}

export function deciles(rows, key = "pd", n = 10) {
  const s = [...rows].sort((a, b) => a[key] - b[key]);
  const out = [];
  for (let k = 0; k < n; k++) {
    const g = s.slice(Math.floor((k * s.length) / n), Math.floor(((k + 1) * s.length) / n));
    if (!g.length) continue;
    out.push({ decile: k + 1, predicted: g.reduce((a, r) => a + r[key], 0) / g.length, observed: g.reduce((a, r) => a + r.observed, 0) / g.length, n: g.length });
  }
  return out;
}

export function summarise(rows) {
  const n = rows.length;
  if (!n) return { n: 0 };
  const y = rows.map((r) => r.observed), p = rows.map((r) => r.pd);
  const a = auc(y, p);
  const dec = deciles(rows);
  const ece = dec.reduce((s, d) => s + Math.abs(d.predicted - d.observed) * (d.n / n), 0);
  const ch = rows[0].challenger != null ? auc(y, rows.map((r) => r.challenger)) : null;
  return {
    n, default_rate: y.reduce((s, v) => s + v, 0) / n, mean_pd: p.reduce((s, v) => s + v, 0) / n,
    auc: a, gini: a == null ? null : 2 * a - 1, ks: ks(y, p),
    brier: rows.reduce((s, r) => s + (r.pd - r.observed) ** 2, 0) / n, ece,
    approval: rows.filter((r) => r.tier !== "E").length / n,
    fraud_flag_rate: rows.filter((r) => r.fraudFlag).length / n,
    challenger_gini: ch == null ? null : 2 * ch - 1,
    trimmed: rows.filter((r) => r.requested > r.limit).length / n,
    deciles: dec,
  };
}

export function byMarket(rows, markets) {
  return markets.map((m) => ({ market: m, ...summarise(rows.filter((r) => r.market === m)) })).filter((x) => x.n);
}

export function parity(perMarket) {
  const ok = perMarket.filter((m) => m.n >= 50);
  if (ok.length < 2) return null;
  const s = [...ok].sort((a, b) => a.approval - b.approval);
  const lo = s[0], hi = s[s.length - 1];
  return { air: hi.approval ? lo.approval / hi.approval : null, lowest: lo.market, highest: hi.market };
}

export function segmentMix(rows, segments) {
  const n = rows.length || 1;
  return segments.map((s) => {
    const g = rows.filter((r) => r.segment === s);
    return { segment: s, share: g.length / n, n: g.length, default_rate: g.length ? g.reduce((a, r) => a + r.observed, 0) / g.length : null };
  });
}
