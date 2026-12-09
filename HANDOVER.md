# HANDOVER: JUMO Credit & Responsible-AI Workbench

**Owner:** Bright C. Sikazwe (https://bright-sikazwe-cv.pages.dev/)
**Purpose:** Interview prototype for JUMO's Customer Data Scientist role (reports to the Head of Data Science & Analytics). It shows deterministic alternative-data credit scoring (LightGBM + exact SHAP) paired with a grounded Cloudflare Workers AI explanation layer, built around African lending regulation.
**Handover date:** 2026-11-25, updated 2026-12-08 for v10 (Africa/Johannesburg)
**Status (2026-12-09):** **v10 is LIVE** (verified by Bright's screenshots, Workers AI Llama 3.3 70B answering). **v11 is built, tested and packaged as `UPLOAD-THIS-TO-CLOUDFLARE-v11.zip`; deploy next.** Source is on GitHub `main`.

---

## 1. Where everything is

| Item | Location |
|---|---|
| Live site | https://jumo-credit-workbench.pages.dev |
| Cloudflare account | Account ID `244693f2079c982e757ff6ec7dbd8f96` (Bryte.sika@gmail.com) |
| Pages project | `jumo-credit-workbench`: Direct Upload project (no Git connection), production branch `main` |
| Workers AI binding | `AI` → Workers AI, already set on the Pages project (Settings → Bindings) |
| GitHub repo | `brytesika-AI/Demo_Fintech_Credit_model_PoC`: **live on `main`** (v10 pushed 2026-12-09; v11 follows) |
| Local files (user's PC) | `C:\Users\bryte\Downloads\JUMO\` |
| Latest deploy package | `Downloads\JUMO\UPLOAD-THIS-TO-CLOUDFLARE-v11.zip` (upload this; build with `scripts/package.sh v11`) |
| Latest source code | `Downloads\JUMO\source-code-DO-NOT-UPLOAD-v11.zip`; canonical source is the GitHub repo |
| Model card | `Downloads\JUMO\MODEL_CARD.md` (also in repo root) |
| Preview image | `Downloads\JUMO\workbench_v6_preview.png` |

Older files in that folder (`jumo-pages-upload.zip`, `-v2`, `-v3`, `jumo-credit-workbench.zip`, `-source-v3.zip`, `pages-upload\`, `jumo-credit-workbench\`) are superseded. Use only the **v10** files.

---

## 2. Deployment history

| Version | Deployment | Status | Notes |
|---|---|---|---|
| v1 | `78806823.jumo-credit-workbench.pages.dev` | superseded | First design; used retired `llama-3.1-8b-instruct` |
| v3 | `9d0f5e8a.jumo-credit-workbench.pages.dev` | **LIVE (production)** | Executive redesign. Stress test + chat run live on Llama 3.3 70B; **briefing falls back to template** ("model returned non-JSON output") |
| v4, v5 | not deployed | skipped | Superseded by v6 |
| v6 | not deployed | superseded by v7 | Fixes briefing JSON parsing; adds Band 04 (models + Responsible-AI checks), Band 05 (African context), `/api/health`, MODEL_CARD |
| v7 | superseded | replaced by v8 |
| v8 | production (`UPLOAD-THIS-TO-CLOUDFLARE-v8.zip`) | **LIVE** | Install app always visible, sticky menu, Download menu, sections open by default |
| v9 | not deployed | **ready: deploy next** | Accuracy guard: offered amount must equal the safe limit; no \"high inflation\" wording at ≤ 6% CPI; declines never worded as offers | Everything in v6 plus: JUMO-inspired branding (navy `#000039`, yellow `#FFD600`, purple `#AD70D7`, General Sans; no logo), "By: BryteSika Strategy AI" under the title, RAG-coloured KPI cards, a 6-card Executive Summary (green = on track, amber = watch, red = act now, each with a next step), Bands 04–07 folded into expandable sections, page always opens at the top |

### How to deploy (verified working method)
Cloudflare dashboard → Workers & Pages → `jumo-credit-workbench` → **Create deployment** → Production → click **file** → choose `jumo-pages-upload-v7.zip` → **Save and deploy**.
Or CLI from the unzipped source: `npx wrangler login && npx wrangler pages deploy pages-upload --project-name=jumo-credit-workbench`. The zip contents *are* the `pages-upload` folder.

The Pages project uses **"advanced mode"**: the upload contains `_worker.js` (handles `/api/*` and calls `env.ASSETS.fetch` for everything else) plus `_routes.json` (`include: ["/api/*"]`). Dashboard drag-and-drop does not compile a `functions/` folder; that's why `_worker.js` is bundled.

### Post-deploy verification (do this after v7 is live)
In a browser console on the live site:
```js
const post=(u,b)=>fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json());
await fetch('/api/health').then(r=>r.json());   // expect live_model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
await post('/api/explain',{market:'Ghana',channel:'Partner Bank',pd_percent:12.34,risk_tier:'Macro-Stressed',currency:'GHS',safe_limit:412,requested_amount:650,inflation:38.1,shap_drivers:[{label:'Macro Inflation Stress',value:38.1,shap:0.62},{label:'Affordability Ratio',value:1.42,shap:0.31},{label:'Repeat Streak',value:3,shap:-0.22}]});
// expect source: "workers-ai". If "template", the reason now includes the first 90 chars of raw model output; fix parseModelJson accordingly.
await post('/api/scenario',{text:'Ghana inflation hits 45% and borrowers request 20% more'}); // expect workers-ai, inflation_set 45, affordability_mult 1.2
await post('/api/chat',{question:'Is LightGBM worth it over the scorecard?',facts:{model:{gini:0.419,ks:0.332,scorecard_gini:0.41,gini_lift:0.009,score_psi:0.033}}});
```

---

## 3. Architecture

```
pipeline/ (Python, offline)                 web/ (Vite + React 18 + Tailwind 3 + Recharts 2)
  make_synthetic.py  → data/raw/synthetic_train.csv     src/App.jsx        Bands 1–3 + governance + footer
  train.py           → web/public/data/dashboard_data.json  src/Trust.jsx   Band 04 models + RAI checks
                                                        src/Context.jsx    Band 05 African context
shared/ (used by browser AND edge)                      src/AiLab.jsx      Appendix: stress test + chat
  explain.js   input whitelist, template, grounding     src/lib/scoring.js LightGBM inference + exact TreeSHAP + policy (JS)
  scenario.js  scenario levers, clamps, rules parser    src/lib/stress.js  portfolio re-scoring
  chat.js      facts validation, grounding, rules answers  src/InstallButton.jsx  PWA install
  ai.js        Workers AI model fallback chain          public/manifest.webmanifest, sw.js, icons
functions/api/ (Cloudflare handlers)                  worker/
  explain.js  chat.js  scenario.js  health.js             pages_worker.js → bundled to pages-upload/_worker.js (esbuild)
tests/  parity.test.mjs  explain.test.mjs  ai.test.mjs    entry.js / build.mjs → single-file Worker alternative
wrangler.toml   README.md   MODEL_CARD.md   package.json (npm test, npm run build, npm run deploy)
```

**The core design rule:** the deterministic model decides; the LLM only writes.
- Credit decisions come from **LightGBM + a documented affordability policy** only.
- Workers AI receives finished outputs (no PII), writes language, and every `%` / currency figure it emits must exist in the payload (grounding check), or a deterministic template is returned instead.

---

## 4. Data & model

- **Data:** synthetic Kenya/Ghana loan book (33,257 loans, 9,000 customers, 4.56% default) in the **exact Zindi "African Credit Scoring Challenge" schema**: `ID, customer_id, country_id, tbl_loan_id, lender_id, loan_type, Total_Amount, Total_Amount_to_Repay, disbursement_date, due_date, duration, New_versus_Repeat, Amount_Funded_By_Lender, Lender_portion_Funded, Lender_portion_to_be_repaid, target`.
  - Drop real `Train.csv` (and optionally `economic_indicators.csv`) in `data/raw/` and re-run `python pipeline/train.py`; it auto-detects and the UI badge turns green.
  - Caveat: Zindi's labelled rows are mostly Kenyan, so Ghana metrics will be thin.
- **Features (10, point-in-time):** affordability_ratio (+), repayment_velocity (−), repeat_streak (−), macro_inflation (+), prior_defaults (+), pricing_ratio, duration, lender_portion_funded, days_since_last_loan, loan_size_rel (log amount ÷ market median). Signs = monotone constraints. A prior loan's outcome is used only after its due date.
- **Excluded from inputs:** country_id, customer_id, lender_id, loan IDs.
- **Split:** out-of-time. Dev = disbursements before 2023-07-15 (23,274); OOT = from 2023-07-15 to 2024-06-30 (9,983). Early stopping on the last 15% of dev (time-ordered).
- **Models:** LightGBM 4.7.0 (binary, 15 leaves, lr 0.05, 62 trees, monotone "advanced") vs WoE/IV logistic scorecard. SHAP 0.54.1 TreeExplainer.
- **Current metrics (synthetic):** LightGBM OOT Gini 0.419, KS 0.332, AUC 0.710, dev Gini 0.515; scorecard OOT Gini 0.410; score PSI 0.033; highest feature PSI = Macro Inflation Stress 0.163; adverse impact ratio (Ghana÷Kenya approval) 0.915; EO gap 7.0%; calibration gap Ghana +1.2%, Kenya −0.1%; top 2 drivers (Macro Inflation + Relative Loan Size) = 65% of mean |SHAP|.
- **Browser parity:** `tests/parity.test.mjs` proves the JS engine reproduces Python PD and SHAP to ~1e-16, plus identical tier, segment and limit for all 14 borrowers.

### Credit policy (identical in `train.py` POLICY and `scoring.js`)
- PD grades: A < 2% (×1.30), B < 5% (×1.10), C < 10% (×0.90), D < 20% (×0.50), E ≥ 20% (×0 → decline, human review).
- Safe limit = capacity × grade multiplier × (1 − macro haircut) ÷ pricing ratio. Haircut = 1% per CPI point above 6%, max 35%. Capacity = largest amount previously repaid (starter KES 3,000 / GHS 150 for new customers). LGD 0.85 for expected loss.
- **Risk tiers (brief's names), evaluated in order:** Decline / High Risk (PD ≥ 20%) → Macro-Stressed (market CPI ≥ 10%) → Prime Repeat (streak ≥ 2 and PD < 10%) → Thin-File Growth (everything else).
  - Consequence: all Ghana borrowers are Macro-Stressed or Decline (Ghana CPI 22–38% in the window). Disclosed as a talking point.
- Channels: Kenya → "Telco Mobile Wallet", Ghana → "Partner Bank". This is an **illustrative mapping by market** (Zindi lender_id is anonymised), disclosed in the footer.
- 14 showcase borrowers (7 per market, spread across tiers); 1,800-loan OOT portfolio sample for the stress test.

---

## 5. API contracts (Cloudflare edge)

| Endpoint | Input | Output |
|---|---|---|
| `POST /api/explain` | `{market, channel, pd_percent, risk_tier, safe_limit, currency, shap_drivers[≤5]{label,value,shap}}` (+ optional `requested_amount, inflation, grade`; legacy `{pd, tier, drivers}` also accepted) | `{customer_notice, portfolio_memo, risk_note(alias), source: "workers-ai"\|"template", model, latency_ms, reason?, grounded_on}` |
| `POST /api/scenario` | `{text}` (≤300 chars, emails/phones redacted) | `{params:{market, inflation_set, inflation_add, affordability_mult, streak_add, velocity_mult, label, active}, source, model}`; all levers clamped |
| `POST /api/chat` | `{question, facts, history?}` | `{answer, source, model, reason?}`; any % or 0.xx figure not in facts → rules answer |
| `GET /api/health` | n/a | `{ai_bound, live_model, latency_ms, unavailable[], chain[]}` |

- Validation: market ∈ {Kenya, Ghana}; currency must match market; driver labels must be one of 10 known labels; free text → 422.
- **Model chain** (`shared/ai.js`): `@cf/meta/llama-3.3-70b-instruct-fp8-fast` → `@cf/meta/llama-3.1-8b-instruct-fp8` → `@cf/mistralai/mistral-small-3.1-24b-instruct` → `@cf/meta/llama-4-scout-17b-16e-instruct`. Override with env `AI_MODEL`.
  - **Do not use `@cf/meta/llama-3.1-8b-instruct`**: Cloudflare retired it on 2026-05-30 (error 5028), even though Bright's original brief names it.
- Temperatures: explain 0.1, chat 0.1, scenario 0. Prompts forbid inventing numbers, protected attributes, promises of approval, and any mention of CRB listing or debt collection.

---

## 6. Page layout (matches Bright's executive brief)

- **Design system (v7):** JUMO-inspired brand colours sampled from jumo.world: navy `#000039` (header, buttons, chart ink), yellow `#FFD600` (accent), purple `#AD70D7` / lavender `#D3B5E8`, canvas `#FBF9F9`, hairline `#DEDEE5`. Font General Sans (Fontshare) + JetBrains Mono for numbers. **Status colours are separate and only mean status:** green `#047857` on track, amber `#B45309` watch, crimson `#BE123C` act now. No JUMO logo (it's a proposal).
- **Executive layout:** RAG KPI cards (risk ranking, separation, fairness, drift) → Executive Summary (6 RAG insight cards, each with a so-what and next step) → Band 02 decision engine → Band 03 AI notice and memo → collapsible Bands 04 Models & RAI, 05 African context, 06 AI stress test & Q&A, 07 technical appendix.
- Every card has a **data-driven action title** (computed, never hard-coded).

**Band 01: header & KPIs.** Eyebrow "ALTERNATIVE-DATA CREDIT & RESPONSIBLE AI PROTOTYPE • PREPARED FOR JUMO BY BRIGHT C. SIKAZWE" (CV link), title "Customer & Portfolio Intelligence Workbench", African-context line, pills POPIA Sec. 71 · NCA Affordability Cap · CBK & BoG Fair Lending, data-source badge, Install-app button. KPI cards: OOT Gini, KS, Kenya/Ghana parity, PSI drift status.

**Band 02: core decision engine.**
- Left: Kenya—Telco Wallet / Ghana—Partner Bank toggle, borrower selector, PD / tier / safe limit, Safe Affordability Cap callout, 4 sliders (Loan-to-Income Affordability Ratio, 30-Day Repayment Velocity, Repeat-Borrowing Tenure, Macro Inflation Stress).
- Right: top-5 local SHAP diverging bars (emerald reduces / crimson increases risk) and a Kenya vs Ghana fairness audit.

**Band 03: Workers AI copilot.** "Generate Live Regulatory & Portfolio Briefing" → Customer Decision Notice (POPIA s.71 / CBK) + Portfolio Strategy Risk Note side by side, badge "Grounded on Deterministic SHAP • Zero PII Passed to LLM", payload preview, live/fallback chip.

**Band 04: models & Responsible-AI checks (v6).**
- Generated model inventory, with a live model badge from `/api/health`.
- 25 computed checks: 21 pass, 3 watch, 1 fail.
  - The fail is synthetic data.
  - The watches are the market-proxy disclosure, feature PSI 0.163, and 63% of requests trimmed by the cap.

**Band 05: African market context (v6).** 8 sourced cards:
- Wallet = credit file
- Nano-loans
- Ghana CPI 54.1% peak (Dec 2022) → 23.2% (Dec 2023)
- CBK DCP Regulations 2022
- KES 1,000 CRB listing threshold (13M of 42M blacklisted records were under KES 1,000)
- Multi-currency markets
- Multi-country data-protection law
- Low-end devices

**Appendix.** Natural-language stress test (AI → clamped levers → in-browser re-score of 1,800 loans; KES/GHS never summed), grounded analyst chat, governance charts (driver share, champion vs challenger, calibration, vintage, IV/PSI table), consulting footnotes.

Also a **PWA:** manifest, icons, service worker (cache `workbench-v6`), offline-capable; `/api/*` is never cached.

---

## 7. Build & test

```bash
pip install -r pipeline/requirements.txt
python pipeline/make_synthetic.py && python pipeline/train.py
npm install && npm test        # parity + explain + ai/health tests: all must print OK
cd web && npm install && npx vite build && cd ..
# assemble upload folder
rm -rf pages-upload && cp -r web/dist pages-upload
npx esbuild worker/pages_worker.js --bundle --format=esm --minify --target=es2022 --outfile=pages-upload/_worker.js
echo '{"version":1,"include":["/api/*"],"exclude":[]}' > pages-upload/_routes.json
# add pages-upload/_headers (cache + security headers) and bump CACHE name in sw.js on each release
npx wrangler pages dev pages-upload   # local test (AI falls back to template locally)
```

---

## 8. Open items / next actions (in priority order)

1. **Deploy v9** (`UPLOAD-THIS-TO-CLOUDFLARE-v9.zip`). Verify with the Kenya case (safe limit 6,406, requested 5,975): the notice must say KES 6,406 or fall back to the template. ~~Deploy v7/v8~~ done. Note: two broken deployments (`bc22fd48`, `7f426423`) came from uploading the *source* zip by mistake. Only ever upload a zip whose root holds `index.html` + `_worker.js`. If a bad upload happens, roll back via ⋯ → Rollback on the last good deployment.
2. **GitHub repo is empty.** The Claude GitHub connector only has read access (403 on write). Grant the GitHub App write access to `Demo_Fintech_Credit_model_PoC`, or push manually from `jumo-credit-workbench-source-v6.zip`. Exclude `node_modules`, `web/dist`, `data/raw/*.csv` (`.gitignore` included).
3. **Real data:** download Zindi `Train.csv` (+ `economic_indicators.csv`) → `data/raw/` → retrain → repackage → redeploy. This clears the one failing RAI check. Re-check Ghana sample sizes.
4. **Cleanup in Cloudflare:** a stray Hello-World Worker **`dark-butterfly-af3e`** (with an AI binding) was created by accident. Delete it after confirming with Bright.
5. **Cleanup in Claude:** a private artifact "Workbench deploy handoff" (`claude.ai/artifact/D5VgWXfSqGQhmNy4Se3EYp`) from a failed transfer attempt can be deleted.
6. Optional: connect the Pages project to GitHub (needs a new Git-connected project, since direct-upload projects can't be converted) so pushes auto-deploy. `wrangler.toml` already declares `[ai] binding = "AI"`.
7. Optional: calibrate policy multipliers (63% of requests trimmed by the cap is conservative).

---

## 9. Decisions & rationale (don't undo without reason)

- **Llama 3.3 70B + fallback chain, not llama-3.1-8b:** the 8B was retired; the chain survives future retirements.
- **Synthetic data clearly labelled:** never present it as real borrowers. A JUMO reviewer would catch it.
- **Country excluded, inflation kept but disclosed:** inflation is a genuine risk driver and a market proxy; the honest move is disclosure plus human review.
- **Loan size normalised per market:** raw KES vs GHS amounts would encode country.
- **No hard-coded headline numbers:** the brief's "68%" example became the computed 65%.
- **LLM output must be grounded:** reject-and-fallback beats a hallucinated PD in a regulated notice.
- **Stress-test totals per market only:** KES and GHS are never added together.
- **Delivery method:** the shell can't reach Cloudflare's API (proxy blocks it) and agents can't operate Windows file dialogs, so Bright uploads the zip himself; the agent tests the live site in a browser.

---

## 10. Sources used for the African-context and regulatory claims

- CBK, Publication of DCP Regulations press release (centralbank.go.ke); CBK DCP Regulations 2022, L.N. 46.
- The Standard (Mar 2022): DCPs may not list balances ≤ KES 1,000.
- CBK Governor statement on the 2020 CRB Regulations (13M of 42M blacklisted under KES 1,000).
- Bank of Ghana via MyJoyOnline: inflation 54.1% (Dec 2022) → 23.2% (Dec 2023); Ghana Statistical Service CPI release.
- Raptor Group JUMO update (KopaCash on Airtel Money, Kenya); Condia (Orange Money × JUMO: wallet disbursement and auto-deduction).
- Regulatory frame cited in-app: POPIA s.71; NCA reckless-credit provisions (s.81); Kenya DPA 2019 s.35; Ghana Data Protection Act 2012 (Act 843).

---

## 11. v8 additions (LIVE)

- **Install app always visible:** in the header and the sticky top bar. It uses the browser's install prompt (now captured in `main.jsx` before React mounts; this was why the button had vanished in v7). Where no prompt is offered, it shows step-by-step instructions for Edge, Chrome, Android and iPhone.
- **Sticky top menu:** Summary · Decision engine · AI briefing · Responsible AI · African context · Stress test & Q&A · Governance.
- **Download menu:**
  - Executive report (print → Save as PDF, with all sections expanded and controls hidden)
  - Borrower scores CSV (PD, tier, grade, safe limit, features, recomputed by the in-browser engine)
  - Model metrics CSV
  - `MODEL_CARD.md`
  - Full model JSON
- **Sections open by default:** Responsible AI, African context, stress test and Q&A are open; only the technical governance appendix starts collapsed.

## 12. v9 fix (accuracy guard)

Live testing of v8 showed the LLM writing "offered a loan of up to KES 5975" (the *requested* amount) instead of the safe limit KES 6,406. It also called 4.5% CPI "high inflation". The grounding check now also enforces:
- any amount described as "offered" must equal the safe limit
- inflation must not be called high or rising when it is within the neutral band (≤ 6%)
- a declined case must never be described as an offer

The prompt now receives an `inflation_level` label. Covered by "ROLE CHECK OK" in `tests/explain.test.mjs`.

## 13. Upload checklist (avoid the two past mistakes)

1. Open https://dash.cloudflare.com/244693f2079c982e757ff6ec7dbd8f96/pages/view/jumo-credit-workbench/deployments/new
2. Production → click **file** → select **`UPLOAD-THIS-TO-CLOUDFLARE-vN.zip`**. The `source-code-DO-NOT-UPLOAD-vN.zip` sorts above it because it is newer.
3. Before deploying, the file list must show `index.html` and `_worker.js` at the top level, about 13–16 files.
4. Save and deploy → hard refresh (Ctrl+F5) → run the §2 verification.
5. If broken: on the last good deployment, ⋯ → Rollback to this deployment.

Deployments so far: `78806823` v1 · `9d0f5e8a` v3 · `47a2d403` v4 · `bc22fd48` and `7f426423` broken (source zip) · then v7 · then v8 (current).


## 14. v10 upgrade (built 2026-12-08, deploy next)

**Guardrails kept:**
- The deterministic model decides and the LLM explains, with the fallback chain in `shared/ai.js`.
- The v9 accuracy guards stay.
- Python↔JS parity holds: ΔPD 0, ΔSHAP 6e-16, Δfraud 9e-19.
- The design system is unchanged.
- Pages advanced mode (`_worker.js` + `_routes.json`) is unchanged.

**What changed:**
1. **8 markets** come from a single verified registry, `pipeline/markets.py`, which generates `shared/markets.js` via `pipeline/export_markets.py`.
   - Markets: South Africa (ZAR, Nedbank Quick Loans, max ZAR 50k), Kenya (KES, Airtel KopaCash), Ghana (GHS, MTN MoMo), Uganda (UGX), Tanzania (TZS, Mixx by Yas), Zambia (ZMW), Côte d'Ivoire (XOF, MTN/MANSA VitKash), Benin (XOF, MOMOKASH/FAABA).
   - Cameroon (XAF, XpressLoan) is listed as pipeline, 2026.
   - Each entry has currency, starter limit, product max, current CPI with date and source, CPI history, regulator, privacy law and a notice rules sentence.
   - Corrections vs the brief: Benin replaces Cameroon; Côte d'Ivoire is MTN/MANSA, not Orange; Tigo is now Yas/Mixx; CPIs refreshed.
2. **5 telco signals with monotone constraints:**
   - `wallet_inflow_velocity_30d` (−), `airtime_topup_regularity` (−), `p2p_network_entropy` (−), `sim_tenure_months` (−), `sim_swap_velocity_flag` (+).
   - `train.py` drops any that are absent, so real Zindi `Train.csv` still works.
   - Their labels are whitelisted in `shared/explain.js`, with plain-language wording and tips.
3. **Separate fraud model:** a second LightGBM predicts first-payment default (FPD) on first loans.
   - Confirmed fraud is excluded from credit training.
   - The top 5% of fraud scores go to fraud ops; the fraud score never changes the credit tier or limit.
   - A SIM-farm/bot monitor tracks swap + tenure < 3 months + entropy < 1 bit, with a 3σ alert.
   - `scoring.js` adds `predictFraud` / `fraudFlag`; the inspector shows a fraud-screen strip.
4. **Calibration health:** Brier, ECE, slope and a monthly trend, with a status of **Calibrated** or **Recalibration Triggered**. The trigger is ECE > 1 pt, slope outside 0.80–1.25, or Brier > 115% of dev.
   - A "today's CPI" regime check re-scores OOT at current CPI. Ghana's mean PD goes from 4.04% to 1.75%: a talking point on why AUC misses calibration decay.
5. **UI:**
   - KPI strip: OOT Gini · KS/Brier · 8-market AIR · PSI/calibration status.
   - Exec summary: 8 RAG cards, adding the stress market, calibration and fraud.
   - Inspector: 8-market selector and 2 extra telco sliders.
   - Fairness chart now covers 8 markets; the vintage chart has 8 lines.
   - Band 04: Calibration Health and Credit-vs-Fraud cards, plus inventory/check rows.
   - Band 05: a verified market-footprint table.
   - Analyst chat answers on calibration and fraud; the scenario parser knows all 8 markets.
6. **Grounding:** currency policing now covers ZAR/R, UGX, TZS, ZMW, XOF/FCFA/CFA. 16 showcase borrowers (2 per market) cover all 4 segments.

**v10 metrics (synthetic):**

| Metric | Value |
|---|---|
| OOT Gini / KS / AUC | 0.503 / 0.397 / 0.752 |
| Brier | 0.0230 (Calibrated, ECE 0.40 pt, slope 0.98) |
| PSI | 0.003 |
| AIR | 0.989 (Ghana ÷ Zambia) |
| EO gap | 1.0 pt |
| Fraud AUC | 0.823 (credit model on FPD: 0.719) |
| FPD in top-5% queue | 45% (base 4.9%) |
| Flagged cases with credit PD < 5% | 42% |

**Tests:** `npm test` covers parity (8 markets / 16 borrowers / 4 segments / fraud parity), explain (all 8 markets' templates grounded, currency mismatch, R/FCFA policing), AI endpoints, and scenario market parsing. Everything passes.

**GitHub (2026-12-08):** pushes from Claude still returned 403 ("Resource not accessible by integration"), and the session reports the GitHub account isn't linked. Fallback: drag the contents of `Downloads\JUMO\github-upload-v10\` onto the repo's "uploading an existing file" page.


## 15. v11: app layout, global filters, scikit-learn + PyTorch (2026-12-09)

Requested by Bright after v10 went live: "make it intuitive with filters, not one long page" and "the job spec says scikit-learn and PyTorch".

**Layout.** A sidebar app with six hash-routed workspaces: `#/overview`, `#/engine`, `#/portfolio`, `#/trust`, `#/markets`, `#/lab`.
- Next/previous buttons and a quick-links grid on Overview.
- On mobile, the sidebar becomes a horizontal tab strip and the filters collapse behind a "Filters" button.
- Printing (Download → Executive report) renders all six workspaces.

**Global filters.** Market (8), risk tier (4 segments), period (out-of-time / development / all) and fraud flag (all / flagged / clear).
- `web/src/lib/portfolio.js` scores a stratified sample once: 140 development + 260 out-of-time loans per market (3,200 rows, exported in `portfolio.rows` with month and period).
- Each row gets the LightGBM champion, the PyTorch challenger, the PyTorch fraud model and the policy.
- On every filter change it recomputes Gini, KS, Brier, ECE, approval, AIR, trim rate and fraud-flag rate.
- Overview KPIs switch to the filtered values when filters are active.
- A small-sample guard hides ranking and calibration statistics below 150 loans or 10 defaults.

**Models.** `pipeline/ml_stack.py`:
- **scikit-learn:** TimeSeriesSplit rolling CV (Gini 0.457 ± 0.068), calibration_curve, brier_score_loss, and an IsotonicRegression candidate (reported, not applied).
- **PyTorch credit challenger:** MLP 15→32→16→1, Gini 0.485 vs LightGBM 0.503, 76% grade agreement.
- **PyTorch fraud model:** MLP 6→16→8→1, AUC 0.821, replacing the LightGBM fraud model (kept as a 0.823 benchmark).
- Both networks are exported as JSON and run identically in the browser (`predictMLP` in `scoring.js`).

**Decision engine.**
- The plain-English AI explanation sits beside the inspector and generates automatically: an instant deterministic draft, then live Workers AI after 0.9 s.
- A "Three models, one decision" card shows the champion PD, the challenger PD and grade, and the fraud screen.

**Responsible AI.** A champion–challenger table plus the CV, isotonic and agreement tiles.
- The feature-stability check now excludes exogenous macro CPI.
- CPI's 0.99 PSI is its own "Macro regime shift monitored" item: the test window is in different inflation years by design.
- This cleared the v10 false "Fail".

**Tests.** `npm test` adds a portfolio-engine test (filters plus sample Gini within 0.08 of the full out-of-time Gini) and PyTorch parity at 1e-9. Everything passes.

**Packaging.** `scripts/package.sh v11` builds `pages-upload/` (bumps the service-worker cache, bundles `_worker.js`, writes `_routes.json` and `_headers`).

**Deploy note.** On 2026-12-09 the Chrome extension refused dash.cloudflare.com ("could not verify this site's safety category"), and the built-in browser is signed out and can't pick local files. Bright uploads the zip himself: Create deployment → click the word **file** (not "folder") → select the zip.
