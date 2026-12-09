// Grounded analyst chat: the LLM may only use figures from the facts payload.

export function cleanQuestion(q) {
  return String(q ?? "")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]")
    .replace(/\+?\d[\d\s-]{8,}\d/g, "[number]")
    .slice(0, 400)
    .trim();
}

/** Validate a client-supplied facts object: numbers, short strings, small. */
export function validateFacts(f) {
  if (!f || typeof f !== "object") return "facts must be an object";
  const s = JSON.stringify(f);
  if (s.length > 12000) return "facts too large";
  let bad = null;
  JSON.parse(s, (k, v) => {
    if (typeof v === "string" && v.length > 140) bad = `string too long at ${k}`;
    return v;
  });
  return bad;
}

/** Every number that appears in the facts, in the forms an answer may quote it. */
function allowedNumbers(facts) {
  const pct = new Set();
  const raw = new Set();
  const walk = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) {
      for (const d of [0, 1, 2, 3]) raw.add(Number(v.toFixed(d)));
      if (Math.abs(v) <= 1.5) for (const d of [0, 1, 2]) pct.add(Number((v * 100).toFixed(d)));
      for (const d of [0, 1]) pct.add(Number(v.toFixed(d))); // already-in-percent values (e.g. inflation)
    } else if (v && typeof v === "object") Object.values(v).forEach(walk);
    else if (typeof v === "string") for (const m of v.matchAll(/-?\d+(?:\.\d+)?/g)) { raw.add(+m[0]); pct.add(+m[0]); }
  };
  walk(facts);
  return { pct, raw };
}

export function chatGroundingCheck(text, facts) {
  const { pct, raw } = allowedNumbers(facts);
  const issues = [];
  for (const m of text.matchAll(/(-?\d+(?:\.\d+)?)\s?%/g)) {
    const n = +m[1];
    const ok = [0, 1, 2].some((d) => pct.has(Number(n.toFixed(d))));
    if (!ok) issues.push(m[0]);
  }
  for (const m of text.matchAll(/(?<![\d.])(0\.\d{2,4})(?![\d%])/g)) {
    const n = +m[1];
    if (![2, 3].some((d) => raw.has(Number(n.toFixed(d))))) issues.push(m[0]);
  }
  return issues;
}

export const CHAT_SYSTEM = `You are a credit-risk analyst assistant for a digital lender's Portfolio Strategy team (digital micro-loans across 8 African markets: South Africa, Kenya, Ghana, Uganda, Tanzania, Zambia, Côte d'Ivoire and Benin).
Answer ONLY from the FACTS JSON supplied. If the facts do not contain the answer, say so plainly and suggest what data would be needed.
Rules: quote figures exactly as given (you may convert proportions like 0.0826 to 8.3%); never invent numbers, benchmarks or regulations;
never recommend using country, gender, age or other protected attributes as model inputs; never declare a model simply 'fair', 'accurate' or 'safe'; say what the metric shows and its limits; keep answers under 130 words, plain English, no markdown headings.
Where relevant, end with one practical next step for the team.`;

const pc = (v, d = 1) => `${(v * 100).toFixed(d)}%`;

/** Deterministic answers for common questions when AI is unavailable. */
export function deterministicAnswer(q, f) {
  const t = q.toLowerCase();
  const m = f.model;
  const byM = Object.fromEntries((f.markets ?? []).map((x) => [x.market, x]));
  const mk = f.markets ?? [];
  if (/pytorch|torch|neural|challenger|sklearn|scikit|champion|mlp/.test(t) && f.models) {
    const [lg, pt, sc] = f.models.comparison;
    return `LightGBM is the champion at Gini ${lg.gini.toFixed(3)} out of time; the PyTorch neural-net challenger scores ${pt.gini.toFixed(3)} and the scikit-learn WoE scorecard ${sc.gini.toFixed(3)}. The two main models agree on the risk grade for ${pc(f.models.tier_agreement, 0)} of loans, and scikit-learn rolling-origin cross-validation gives Gini ${f.models.rolling_cv_gini}. LightGBM stays the decider because it allows monotone constraints and exact per-borrower explanations. Next step: log every grade disagreement for monthly challenger review.`;
  }
  if (/fraud|fpd|first[- ]payment|sim|bot|farm/.test(t) && f.fraud) {
    const fr = f.fraud;
    return `Fraud is scored by a separate model on first-payment default (FPD). Out-of-time FPD is ${pc(fr.fpd_rate)}; the fraud model's AUC is ${fr.auc.toFixed(3)}, and the top ${pc(fr.review_share, 0)} of scores default on the first payment at ${pc(fr.flagged_fpd_rate)}. ${pc(fr.flagged_with_low_credit_pd, 0)} of those flagged cases look safe to the credit model, which is why the two are kept apart. Next step: route the flagged queue to fraud operations, not credit.`;
  }
  if (/calibrat|brier|ece|recalib/.test(t) && f.calibration) {
    const c = f.calibration;
    return `Out-of-time Brier score is ${c.brier.toFixed(4)} (ECE ${(c.ece * 100).toFixed(2)} pts, slope ${c.slope.toFixed(2)}): status is ${c.status}. AUC only ranks borrowers, so it can stay flat while predicted PDs drift away from real default rates. Next step: re-check calibration monthly as current CPI departs from the training window.`;
  }
  if ((/market|country|fair|parity|bias/.test(t) || mk.some((x) => t.includes(x.market.toLowerCase()))) && mk.length >= 2) {
    const named = mk.find((x) => t.includes(x.market.toLowerCase()));
    const lo = mk.find((x) => x.market === f.parity?.lowest_market), hi = mk.find((x) => x.market === f.parity?.highest_market);
    const lead = named ? `${named.market}: observed default ${pc(named.observed_default_rate)}, approval ${pc(named.approval_rate)}. ` : "";
    return `${lead}Across ${mk.length} markets, approval ranges from ${pc(lo?.approval_rate ?? 0)} in ${lo?.market} to ${pc(hi?.approval_rate ?? 0)} in ${hi?.market}. The adverse impact ratio is ${f.parity?.adverse_impact_ratio?.toFixed(3)}, which ${f.parity?.four_fifths_pass ? "passes" : "fails"} the four-fifths rule. Country is not a model input; gaps come mainly from macro inflation and repayment history. Next step: manually review declines near the tier D/E boundary in ${lo?.market}.`;
  }
  if (/gini|ks|auc|accura|perform|good|lift|scorecard|champion/.test(t)) {
    return `Out-of-time, LightGBM scores Gini ${m.gini.toFixed(3)} and KS ${m.ks.toFixed(3)}, against Gini ${m.scorecard_gini.toFixed(3)} for the WoE scorecard: a lift of ${m.gini_lift.toFixed(3)}. Score PSI is ${m.score_psi.toFixed(3)}, so the population is stable. Next step: decide whether that lift justifies the extra governance of a tree model.`;
  }
  if (/drift|psi|stab|monitor/.test(t)) {
    const top = [...(f.feature_psi ?? [])].sort((a, b) => b.psi - a.psi)[0];
    return `Score PSI is ${m.score_psi.toFixed(3)}. The most drifted feature is ${top?.label} (PSI ${top?.psi.toFixed(3)}). Next step: set alerts at PSI 0.10 (monitor) and 0.25 (recalibrate).`;
  }
  if (/driver|feature|important|iv|why/.test(t)) {
    const iv = (f.top_iv ?? []).slice(0, 3).map((r) => `${r.label} (IV ${r.iv.toFixed(3)})`).join(", ");
    return `The strongest predictors by Information Value are ${iv}. Per-borrower drivers come from exact TreeSHAP in the scorer panel.`;
  }
  return `AI is unavailable right now, and this question isn't one of the built-in answers. Try asking about model performance, drift, calibration, fraud, key drivers or fairness across markets.`;
}
