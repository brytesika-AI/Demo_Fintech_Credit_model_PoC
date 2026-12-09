# Alternative-Data Credit & Responsible AI Workbench

> **v11:** sidebar app with six workspaces and global filters (market, tier, period, fraud flag) · scikit-learn validation + PyTorch challenger and fraud models alongside the LightGBM champion.
>
> **v10:** 8 African markets (ZA, KE, GH, UG, TZ, ZM, CI, BJ) · 5 telco / mobile-money signals with monotone constraints · separate first-payment-default fraud model and SIM-farm monitor · calibration health (Brier, ECE, slope, Calibrated / Recalibration Triggered) · see `MODEL_CARD.md`.

**Prototype for JUMO by Bright C. Sikazwe.** Thin-file credit and affordability scoring for Kenya and Ghana: a deterministic LightGBM + exact TreeSHAP core, with a grounded Cloudflare Workers AI layer that explains decisions and never makes them.

> **Live:** https://jumo-credit-workbench.pages.dev

---

## What's on the page

1. **Executive header & governance strip:** OOT Gini, KS, Kenya/Ghana fairness parity, PSI drift.
2. **Core decision engine:** borrower inspector with what-if sliders, Safe Affordability Cap, local SHAP and a cross-market fairness audit.
3. **Live Workers AI copilot:** customer decision notice and portfolio memo, grounded and PII-free.
4. **Models used & Responsible-AI checks:** a generated model inventory (with the live AI model from `/api/health`) and pass/watch/fail checks. See [MODEL_CARD.md](MODEL_CARD.md).
5. **African market context:** how each design choice answers thin files, nano-loans, inflation shocks, CBK digital-lending rules, CRB listing limits and multi-country data law.
6. **Appendix:** natural-language stress test, grounded analyst chat, model governance charts.

## The design rule

| Layer | Does | Never does |
|---|---|---|
| **Deterministic core** (LightGBM + policy) | Computes PD, risk tier, Safe Affordability Limit, exact SHAP attributions | n/a |
| **Generative layer** (Workers AI: Llama 3.3 70B with automatic fallbacks, temp 0.1) | Rewrites those outputs as a customer notice and a risk-officer note | Sees PII, changes a number, decides credit |

Regulators across the region allow automated credit decisions only when they are explainable and contestable. Letting an LLM *decide* creditworthiness is non-deterministic and can't be audited. Using it to *explain* a deterministic decision is accepted Responsible-AI practice. This repo enforces that boundary in code:

1. **Whitelist input.** `/api/explain` accepts only numbers and known feature labels. Free text or unknown fields → `422`.
2. **Grounding check.** Every `%` and currency amount in the LLM output must match the payload. A hallucinated PD or limit is rejected.
3. **Deterministic fallback.** No AI binding, rate limit, timeout, non-JSON output or failed grounding all return a template generated only from the SHAP payload. The demo can't break.

## Regulatory mapping

| Requirement | Where it's implemented |
|---|---|
| **South Africa NCA:** reckless-credit prevention / affordability | Safe Affordability Limit: capacity-anchored, risk-tiered, macro-stressed (`POLICY` in `pipeline/train.py`, mirrored in `web/src/lib/scoring.js`) |
| **POPIA s.71 / Kenya DPA s.35:** automated decisions, right to explanation & human review | Per-borrower TreeSHAP + plain-language notice that always states the right to human review and to contest |
| **CBK Digital Credit Providers Regulations:** transparent reasons when credit is limited or declined | Adverse-action notice built from the top SHAP drivers |
| **Ghana Act 843 / BoG consumer protection:** fair, transparent lending | Country excluded from features; Kenya-vs-Ghana parity audit (adverse-impact ratio, equal-opportunity gap, calibration by market) |

## Credit-modelling choices

- **Point-in-time features.** A prior loan's outcome is used only once its due date has passed, so no future information leaks into a decision.
- **Out-of-time validation.** Train on the earliest 70% of disbursements, evaluate on the latest 30%. Early stopping uses a time-ordered holdout. No random k-fold.
- **Champion vs challenger.** WoE/IV logistic scorecard (interpretable baseline) vs LightGBM on the same features, both reported on OOT Gini/KS. This makes the interpretability-vs-lift trade-off explicit.
- **Monotone constraints.** PD can never fall as the affordability ratio or inflation rises, and never rise as the repeat streak or repayment velocity improves. This guarantees directional logic a credit committee can sign off.
- **Currency-neutral amounts.** Raw KES vs GHS amounts would silently encode the market (a protected-cohort proxy), so loan size is normalised per market.
- **Monitoring.** Score and feature PSI (dev → OOT), calibration by decile, vintage default rates by market.
- **One model, two runtimes.** The trained trees are exported to JSON, and the browser re-scores what-if scenarios with a JS port of LightGBM inference and **exact TreeSHAP** (Lundberg et al., Algorithm 2). `tests/parity.test.mjs` shows it matches Python to ~1e-16 on PD and SHAP.

### Features (alternative data, from the loan book only)

| Feature | Meaning | Monotone |
|---|---|---|
| Affordability Ratio | amount to repay ÷ largest amount previously repaid | ↑ risk |
| Repayment Velocity | completed loan cycles per 90 days of tenure | ↓ risk |
| Repeat Streak | consecutive on-time repayments before this loan | ↓ risk |
| Macro Inflation Stress | market CPI in the disbursement year | ↑ risk |
| Prior Defaults | earlier defaulted loans (already past due) | ↑ risk |
| Pricing Ratio, Tenor, Lender Share Funded, Days Since Last Loan, Relative Loan Size | loan terms and cadence | free |

## Data

Built for the Zindi **African Credit Scoring Challenge** schema (`customer_id, country_id, loan_type, Total_Amount, Total_Amount_to_Repay, disbursement_date, due_date, duration, New_versus_Repeat, Lender_portion_Funded, target`, …).

- **Default:** `pipeline/make_synthetic.py` generates a synthetic Kenya/Ghana loan book with that exact schema, so everything runs out of the box. The dashboard shows an amber **Synthetic data** badge.
- **Real data:** put `Train.csv` (and optionally `economic_indicators.csv`) in `data/raw/` and re-run training. The pipeline picks it up automatically and the badge turns green.
- Caveat: in Zindi's `Train.csv`, labelled loans are predominantly Kenyan, so the Ghana side of the parity audit is thin on real data. The UI says so rather than hiding it.

## Run it

```bash
# 1. Train (Python 3.10+)
pip install -r pipeline/requirements.txt
python pipeline/make_synthetic.py      # skip if data/raw/Train.csv exists
python pipeline/train.py               # -> web/public/data/dashboard_data.json

# 2. Test
npm install
npm test                               # JS/Python parity + explain-endpoint guardrails

# 3. Run locally on the Cloudflare runtime
npm run dev                            # http://localhost:8788 (AI falls back to template locally)
```

## Deploy (Cloudflare Pages + Workers AI)

`wrangler.toml` declares `pages_build_output_dir = "web/dist"` and the `[ai] binding = "AI"`, so Workers AI is attached to `functions/api/explain.js` automatically.

- **Git-connected (recommended):** Cloudflare dashboard → Workers & Pages → Create → Pages → Connect to Git → this repo. Build command `npm run build`, output directory `web/dist`. Every push redeploys.
- **CLI:** `npx wrangler login && npm run deploy`.

## Layout

```
pipeline/            make_synthetic.py · train.py · requirements.txt
functions/api/       explain.js        Pages Function: Workers AI + guardrails
shared/              explain.js        input whitelist, grounding check, template fallback
web/src/lib/         scoring.js        LightGBM inference + exact TreeSHAP + credit policy (browser)
web/src/App.jsx      single-screen workbench (React, Tailwind, Recharts)
web/public/data/     dashboard_data.json (model trees, metrics, borrowers)
tests/               parity.test.mjs · explain.test.mjs
```

---

*Prototype for discussion. Not a production credit policy. Policy parameters (tier multipliers, inflation haircut, starter capacity, LGD) are illustrative and would be calibrated with Portfolio Strategy and Compliance.*
