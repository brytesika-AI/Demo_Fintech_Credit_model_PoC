// Verifies the browser scoring engine reproduces Python exactly:
// PD, TreeSHAP values, risk tier and Safe Affordability Limit for every exported borrower.
//   node tests/parity.test.mjs
import { readFileSync } from "node:fs";
import { scoreBorrower, baseValue, predictFraud, predictChallenger } from "../web/src/lib/scoring.js";

const data = JSON.parse(readFileSync(new URL("../web/public/data/dashboard_data.json", import.meta.url)));
let maxPd = 0, maxShap = 0, maxFraud = 0, maxChal = 0, mismatches = 0;

const base = baseValue(data.model);
const baseDiff = Math.abs(base - data.model.base_value);

for (const b of data.borrowers) {
  const r = scoreBorrower(data, b.features, b.capacity, b.market);
  if (b.challenger_pd != null) maxChal = Math.max(maxChal, Math.abs(predictChallenger(data, b.features) - b.challenger_pd));
  if (b.fraud_score != null) maxFraud = Math.max(maxFraud, Math.abs(predictFraud(data, b.features) - b.fraud_score));
  maxPd = Math.max(maxPd, Math.abs(r.pd - b.pd));
  r.shap.forEach((v, i) => (maxShap = Math.max(maxShap, Math.abs(v - b.shap[i]))));
  if (r.tier.tier !== b.tier || r.segment !== b.segment || Math.abs(r.limit - b.safe_limit) > 1) {
    mismatches++;
    console.log("mismatch", b.id, r.tier.tier, b.tier, r.limit, b.safe_limit);
  }
}

const markets = new Set(data.borrowers.map((b) => b.market));
const segs = new Set(data.borrowers.map((b) => b.segment));
if (markets.size !== 8 || data.borrowers.length !== 16 || segs.size !== 4) {
  console.error(`COVERAGE FAILED markets=${markets.size} borrowers=${data.borrowers.length} segments=${segs.size}`);
  process.exit(1);
}
for (const b of data.borrowers) if (b.currency !== data.markets[b.market].currency) { console.error("currency mismatch", b.id); process.exit(1); }
console.log(`borrowers=${data.borrowers.length} markets=${markets.size} segments=${segs.size} maxΔfraud(PyTorch)=${maxFraud.toExponential(2)} maxΔchallenger(PyTorch)=${maxChal.toExponential(2)}`);
console.log(`borrowers=${data.borrowers.length} maxΔPD=${maxPd.toExponential(2)} maxΔSHAP=${maxShap.toExponential(2)} Δbase=${baseDiff.toExponential(2)} policyMismatches=${mismatches}`);
if (maxPd > 1e-6 || maxShap > 1e-5 || baseDiff > 1e-5 || maxFraud > 1e-9 || maxChal > 1e-9 || mismatches) {
  console.error("PARITY FAILED");
  process.exit(1);
}
console.log("PARITY OK – browser engine matches Python LightGBM + TreeSHAP + policy");

// v11: browser portfolio engine (filters + metrics) agrees with Python where they overlap
{
  const { scoreRows, applyFilters, summarise, auc, DEFAULT_FILTERS } = await import("../web/src/lib/portfolio.js");
  const rows = scoreRows(data);
  const oot = applyFilters(rows, DEFAULT_FILTERS);
  const dev = applyFilters(rows, { ...DEFAULT_FILTERS, period: "dev" });
  if (!oot.length || !dev.length || oot.some((r) => r.period !== "oot")) { console.error("period filter broken"); process.exit(1); }
  const gh = applyFilters(rows, { ...DEFAULT_FILTERS, markets: ["Ghana"] });
  if (!gh.length || gh.some((r) => r.market !== "Ghana")) { console.error("market filter broken"); process.exit(1); }
  const fl = applyFilters(rows, { ...DEFAULT_FILTERS, fraud: "flagged" });
  if (fl.some((r) => !r.fraudFlag)) { console.error("fraud filter broken"); process.exit(1); }
  if (Math.abs(auc([0, 0, 1, 1], [0.1, 0.4, 0.35, 0.8]) - 0.75) > 1e-12) { console.error("auc wrong"); process.exit(1); }
  const s = summarise(oot);
  const g = data.metrics.lightgbm.gini;
  if (Math.abs(s.gini - g) > 0.08) { console.error(`sample Gini ${s.gini} too far from full-OOT ${g}`); process.exit(1); }
  console.log(`PORTFOLIO ENGINE OK rows=${rows.length} oot=${oot.length} sampleGini=${s.gini.toFixed(3)} (full ${g.toFixed(3)}) flagged=${fl.length}`);
}
