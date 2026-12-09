# Model Card & Responsible-AI Statement (v11)

**System:** Customer & Portfolio Intelligence Workbench (proposal prepared for JUMO by BryteSika Strategy AI · Bright C. Sikazwe)
**Use:** Thin-file credit, affordability and fraud screening for digital micro-loans in 8 African markets
**Status:** Prototype for discussion. Not approved for live credit decisions. Trained on a synthetic book in the Zindi schema.

---

## 1. What models are used

| Component | Technology | Role | Affects the credit decision? |
|---|---|---|---|
| Credit PD model | LightGBM (binary, 76 trees, 15 features, 10 monotone) | Probability of default (ability to pay) | **Yes**, deterministically |
| Credit challenger | **PyTorch** MLP 15→32→16→1 (1,057 parameters) | Second opinion on every PD; grade disagreements are logged | No: monitored only |
| Fraud / FPD model | **PyTorch** MLP 6→16→8→1 (257 parameters), separate model | First-payment-default risk from SIM, top-up and network signals | **No**: it routes cases to fraud operations and never changes the credit score or limit |
| Validation & calibration | **scikit-learn** (TimeSeriesSplit, calibration_curve, brier_score_loss, IsotonicRegression) | Rolling-origin CV, calibration diagnostics, isotonic recalibration candidate | No |
| Benchmark scorecard | WoE/IV + scikit-learn LogisticRegression | Interpretable benchmark and sense-check | No |
| Explainer | Exact TreeSHAP | Per-borrower reasons (top 5 drivers) | No |
| Affordability policy | Deterministic rules engine | Safe limit, risk tier, decline line, product caps | **Yes**, deterministically |
| Language model | Cloudflare Workers AI: `@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `llama-3.1-8b-instruct-fp8` → `mistral-small-3.1-24b-instruct` → `llama-4-scout-17b-16e-instruct` | Writes customer notices, memos and analyst answers; turns stress scenarios into model inputs | **No** |
| Deterministic fallback | Template generator | Used whenever AI is unavailable or fails grounding | No |

The browser re-implements LightGBM, TreeSHAP and both PyTorch networks (exported as JSON weights: median-impute → standardise → dense/ReLU → sigmoid). `tests/parity.test.mjs` checks all 16 showcase borrowers against Python: ΔPD 0, ΔSHAP 6e-16, ΔPyTorch fraud 3e-17, ΔPyTorch challenger 6e-17, and zero tier, segment or limit mismatches.

### Champion–challenger (out-of-time)

| Model | Library | Gini | KS | Brier | Explanation | Monotone |
|---|---|---|---|---|---|---|
| LightGBM (champion) | LightGBM 4.7 | 0.503 | 0.397 | 0.0230 | Exact TreeSHAP | ✓ |
| PyTorch MLP (challenger) | PyTorch 2.15 | 0.485 | 0.381 | 0.0231 | Approximate only | – |
| WoE scorecard (benchmark) | scikit-learn 1.9 | 0.465 | 0.370 | 0.0231 | Points table | ✓ |

- scikit-learn rolling-origin CV (5 time-ordered folds): Gini 0.457 ± 0.068.
- The champion and challenger agree on the risk grade for 76% of loans.
- Isotonic recalibration (Brier 0.0232 vs 0.0230 raw) gives no gain while the model is calibrated, so it is held in reserve and not applied.
- **Decision:** LightGBM stays the decider because it allows monotone constraints and exact per-borrower explanations, which consumer-credit rules require. The PyTorch fraud model (AUC 0.821) matches a LightGBM benchmark (0.823). It is used because fraud scoring needs neither monotonicity nor customer-facing reasons.

## 2. Markets (verified registry: `pipeline/markets.py`, which generates `shared/markets.js`)

| Market | Currency | Partner / channel | Regulator · privacy law | CPI now |
|---|---|---|---|---|
| South Africa | ZAR | Nedbank Quick Loans (bank app; max ZAR 50,000) | NCR / NCA · POPIA s.71 | 5.2% (Oct 2026, Stats SA) |
| Kenya | KES | Airtel Money (KopaCash) | CBK DCP Regs 2022 · DPA 2019 s.35 | 7.3% (Oct 2026, KNBS) |
| Ghana | GHS | MTN MoMo | Bank of Ghana · Act 843 | 5.5% (Oct 2026, GSS) |
| Uganda | UGX | MTN MoMo & Airtel Money | Bank of Uganda · DPPA 2019 | 7.2% (Nov 2026, UBOS) |
| Tanzania | TZS | Mixx by Yas (formerly Tigo Pesa) | Bank of Tanzania · PDPA 2022 | 4.2% (Jul 2026, NBS) |
| Zambia | ZMW | MTN MoMo (Kwanisa Na MoMo) | Bank of Zambia · DPA 2021 | 6.4% (Nov 2026, ZamStats) |
| Côte d'Ivoire | XOF | MTN MoMo with MANSA Bank (VitKash) | BCEAO · Law 2013-450 | 1.6% (2026, BCEAO) |
| Benin | XOF | MTN MoMo (MOMOKASH) & FAABA | BCEAO · Code du numérique 2018 | 1.6% (2026, BCEAO) |

Pipeline: Cameroon (XAF, XpressLoan), launch planned for 2026.

**Corrections to the v10 brief, made after verification:**
- Benin replaces Cameroon in the live set.
- Côte d'Ivoire runs on MTN/MANSA VitKash, not Orange.
- Tigo Pesa is now Mixx by Yas.
- All current CPI figures were refreshed from the national statistics offices and BCEAO.

Starter limits are illustrative policy settings, not published product terms.

## 3. Features

Repayment features are built point-in-time from the loan book: affordability ratio (+), repayment velocity (−), repeat streak (−), macro inflation (+), prior defaults (+), pricing, tenor, lender share, days since last loan, and relative loan size (normalised per market).

**v10 telco / mobile-money signals** (monotone sign in brackets):

| Feature | Sign | Meaning |
|---|---|---|
| `wallet_inflow_velocity_30d` | (−) | Wallet inflows in the 30 days before application |
| `airtime_topup_regularity` | (−) | Share of the last 12 weeks with a top-up |
| `p2p_network_entropy` | (−) | Diversity of P2P counterparties over 90 days |
| `sim_tenure_months` | (−) | SIM age at application |
| `sim_swap_velocity_flag` | (+) | SIM swap in the last 14 days, or an activity burst |

If a dataset (e.g. real Zindi `Train.csv`) lacks these columns, the pipeline drops them automatically and the fraud model is skipped. Only derived signals reach the model; raw MSISDNs and counterparties never leave the scoring layer.

## 4. Performance (out-of-time, synthetic book: 43,591 loans, 12,000 customers)

| Metric | Value |
|---|---|
| LightGBM OOT Gini / KS / AUC | 0.503 / 0.397 / 0.752 (dev Gini 0.644) |
| WoE scorecard OOT Gini | 0.465 (LightGBM lift +0.038) |
| Score PSI (dev → OOT) | 0.003 |
| Brier (OOT / dev / naive) | 0.0230 / 0.0203 / ≈ base-rate variance |
| ECE / calibration slope | 0.40 pts / 0.98 → **Calibrated** |
| Approval parity (AIR, lowest ÷ highest of 8 markets) | 0.989 (Ghana ÷ Zambia), passes four-fifths |
| Equal-opportunity gap | 1.0 pt |
| Fraud model (PyTorch) AUC on first-payment default | 0.821 (LightGBM benchmark 0.823; credit model on the same target 0.719) |
| FPD rate / FPD in top-5% fraud queue | 4.9% / 42.5% (8.7× lift) |
| Flagged cases the credit model rates PD < 5% | 57%, the reason fraud is a separate model |
| Fraud-vs-credit score correlation | 0.16 |

## 5. Calibration health

- **Status rule:** Recalibration Triggered if OOT ECE > 1.0 pt, the slope falls outside 0.80–1.25, or Brier exceeds 115% of development Brier.
- **Monthly trend:** the monthly predicted-vs-actual and Brier trend is exported in `calibration_health.trend`.
- **Why AUC is not enough:** AUC measures ranking only. It stays flat when every PD shifts up or down together, yet limits, pricing and expected loss depend on the PD level.
- **Regime watch-point:** training CPI (2021–24) was far above today's levels. At today's CPI, Ghana's mean OOT PD moves from 4.04% to 1.75% (training CPI 30.1% vs 5.5% now) before any new outcomes confirm it. Recalibrate once post-disinflation outcomes land.

## 6. Credit risk vs fraud separation

- Confirmed fraud (273 synthetic actors; in production, cases tagged by fraud operations) is **excluded from credit-model training**, so fraud losses do not inflate PDs for honest thin-file borrowers.
- A **separate fraud model** predicts first-payment default on a customer's first loan. The top 5% of scores go to fraud operations.
- A **SIM-farm / bot monitor** tracks the monthly share of applications combining a recent SIM swap, SIM tenure under 3 months and P2P entropy below 1 bit. It alerts at z > 3 against the development baseline (no alerts in the current OOT window).

## 7. Responsible-AI principles and how they are checked

The page's Responsible-AI panel recomputes these checks from the exported facts on every run.

| Principle | Control | Check |
|---|---|---|
| Fairness | Country and IDs excluded; loan size normalised per market | AIR ≥ 0.80 across 8 markets; EO gap < 10 pts; calibration within 2 pts per market; macro proxy disclosed |
| Transparency (POPIA s.71, Kenya DPA s.35 and peers) | Exact TreeSHAP; 10 monotone features; plain-language notice naming the borrower's own market law, with the right to human review | SHAP additivity < 1e-6 |
| Robustness | Point-in-time features; OOT validation; scikit-learn rolling CV; PSI; calibration health | Gini ≥ 0.30; dev→OOT drop < 0.10 (currently 0.14: **watch**); applicant-feature PSI < 0.10 (max 0.04); macro CPI PSI 0.99 reported separately as a regime shift (by design, not applicant drift); Calibrated status |
| Consumer protection | Safe cap = capacity × tier multiplier × macro haircut ÷ pricing, capped at product maximum; decline + human referral at PD ≥ 20% | Requests trimmed (46%); decline rate |
| Fraud vs credit | Separate fraud model; fraud excluded from credit training | Fraud AUC ≥ 0.70 |
| Privacy | LLM receives only numbers and whitelisted labels (now 15, including the 5 telco labels); free text → HTTP 422 | `tests/explain.test.mjs` |
| Generative-AI safety | Grounding check for % and currency amounts in all 8 currencies (ZAR/R, KES, GHS, UGX, TZS, ZMW, XOF/FCFA); offered amount must equal the safe limit; no "high inflation" wording at CPI ≤ 6%; declines never worded as offers; model fallback chain | `tests/explain.test.mjs`, `tests/ai.test.mjs` |
| Reproducibility | Seeded training; pinned versions; JS↔Python parity | `tests/parity.test.mjs` |

## 8. Known issues

- **Data is synthetic.** Synthetic fraud actors are deliberately easy to spot (top-5% capture = 100%), so real fraud-model AUC will be lower.
- **The dev→OOT Gini drop is 0.14 (watch).** Most of it is the cross-market macro regime change; review on real data.
- **The cap is conservative.** 46% of OOT requests exceed the safe limit; tune multipliers with Portfolio Strategy.
- **Macro inflation is both a real driver and a market proxy.** It is disclosed rather than hidden.
- **Small filter slices are unreliable.** The in-browser portfolio view (a stratified sample of 3,200 loans) hides Gini, KS and calibration when a slice has fewer than 150 loans or fewer than 10 defaults.

Thresholds are common credit-risk conventions and are illustrative, to be agreed with Risk and Compliance.
