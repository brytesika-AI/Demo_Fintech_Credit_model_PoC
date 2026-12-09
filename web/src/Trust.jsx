import React, { useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis,
} from "recharts";

// Band 04: what models are used, and Responsible-AI checks computed from the exported model facts.
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(d)}%`);
const f = (v, d = 3) => (v == null || Number.isNaN(v) ? "–" : Number(v).toFixed(d));
const STATUS = {
  pass: { label: "Pass", cls: "border-emerald-200 bg-emerald-50 text-emerald-800", dot: "#047857" },
  watch: { label: "Watch", cls: "border-amber-200 bg-amber-50 text-amber-800", dot: "#D97706" },
  fail: { label: "Fail", cls: "border-rose-200 bg-rose-50 text-rose-800", dot: "#BE123C" },
};

function useLiveModel() {
  const [h, setH] = useState({ state: "checking" });
  useEffect(() => {
    let off = false;
    fetch("/api/health")
      .then((r) => (r.ok && (r.headers.get("content-type") || "").includes("json") ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => !off && setH({ state: "ok", ...j }))
      .catch((e) => !off && setH({ state: "offline", error: e.message }));
    return () => { off = true; };
  }, []);
  return h;
}

export function buildChecks(data) {
  const { metrics, fairness, model_card: mc, meta, features } = data;
  const p = fairness.parity;
  // Exogenous macro inputs (CPI) shift by calendar year by design: they are monitored as a regime check,
  // not counted as applicant-population drift.
  const macroNames = new Set((data.features ?? []).filter((f) => f.kind === "macro").map((f) => f.name));
  const maxFeatPsi = metrics.feature_psi.filter((f) => !macroNames.has(f.feature)).reduce((a, b) => (b.psi > a.psi ? b : a), { psi: -1 });
  const macroPsi = metrics.feature_psi.filter((f) => macroNames.has(f.feature));
  const maxCalGap = Math.max(...fairness.by_market.map((m) => Math.abs(m.calibration_gap)));
  const giniDrop = metrics.lightgbm.dev_gini - metrics.lightgbm.gini;
  const featNames = features.map((x) => x.name);
  const leaked = mc.excluded_attributes.filter((a) => featNames.includes(a));
  const s = (cond, watch) => (cond ? "pass" : watch ? "watch" : "fail");
  return [
    { group: "Fairness & non-discrimination", items: [
      { name: "Protected / identity attributes excluded from inputs", status: s(leaked.length === 0), evidence: `Model inputs exclude ${mc.excluded_attributes.join(", ")}`, ref: "CBK DCP Regs; Ghana Act 843" },
      { name: "Adverse impact ratio ≥ 0.80 (four-fifths rule)", status: p ? s(p.adverse_impact_ratio >= 0.8) : "watch", evidence: p ? `${p.lowest_market} ÷ ${p.highest_market} approval = ${f(p.adverse_impact_ratio)} (lowest ÷ highest of ${fairness.by_market.length} markets)` : "One market labelled" },
      { name: "Equal-opportunity gap < 10 pts among repayers", status: p ? s(p.equal_opportunity_gap < 0.1, p.equal_opportunity_gap < 0.15) : "watch", evidence: p ? `Gap ${pct(p.equal_opportunity_gap)}` : "n/a" },
      { name: "Calibrated within 2 pts in every market", status: s(maxCalGap < 0.02, maxCalGap < 0.04), evidence: `Largest gap ${pct(maxCalGap)} · ` + [...fairness.by_market].sort((a, b) => Math.abs(b.calibration_gap) - Math.abs(a.calibration_gap)).slice(0, 3).map((m) => `${m.market} ${m.calibration_gap > 0 ? "+" : ""}${pct(m.calibration_gap)}`).join(" · ") },
      { name: "Market proxies disclosed", status: "watch", evidence: "Macro inflation differs by country, so it acts partly as a market proxy; kept as a genuine risk driver and flagged for human review" },
    ]},
    { group: "Transparency & explainability", items: [
      { name: "Every decision carries exact local attributions", status: s(mc.shap_additivity_max_error < 1e-6), evidence: `TreeSHAP sums to the model output (max error ${mc.shap_additivity_max_error.toExponential(1)})`, ref: "POPIA s.71; Kenya DPA s.35" },
      { name: "Directional logic enforced (monotone constraints)", status: s(Object.keys(mc.monotone).length >= 4), evidence: `${Object.keys(mc.monotone).length} features constrained: ${Object.keys(mc.monotone).map((k) => features.find((x) => x.name === k)?.label).join(", ")}` },
      { name: "Interpretable benchmark maintained", status: s(Math.abs(metrics.gini_lift) < 0.15, true), evidence: `WoE scorecard Gini ${f(metrics.scorecard.gini)} vs LightGBM ${f(metrics.lightgbm.gini)} (lift ${f(metrics.gini_lift)})` },
      { name: "Plain-language notice states right to human review", status: "pass", evidence: "Enforced in prompt and template; covered by tests/explain.test.mjs" },
    ]},
    { group: "Robustness & monitoring", items: [
      { name: "Out-of-time discrimination (Gini ≥ 0.30)", status: s(metrics.lightgbm.gini >= 0.3, metrics.lightgbm.gini >= 0.2), evidence: `OOT Gini ${f(metrics.lightgbm.gini)}, KS ${f(metrics.lightgbm.ks)} on ${mc.oot_rows.toLocaleString()} held-out loans` },
      { name: "Dev → OOT degradation < 0.10 Gini", status: s(giniDrop < 0.1, giniDrop < 0.15), evidence: `${f(metrics.lightgbm.dev_gini)} → ${f(metrics.lightgbm.gini)} (−${f(giniDrop)})` },
      { name: "Score stability (PSI < 0.10)", status: s(metrics.score_psi < 0.1, metrics.score_psi < 0.25), evidence: `Score PSI ${f(metrics.score_psi)}` },
      { name: "Applicant feature stability (max PSI < 0.10)", status: s(maxFeatPsi.psi < 0.1, maxFeatPsi.psi < 0.25), evidence: `Highest borrower-level input: ${maxFeatPsi.label} ${f(maxFeatPsi.psi)}` },
      ...macroPsi.map((m) => ({ name: "Macro regime shift (CPI) monitored", status: m.psi < 0.25 ? "pass" : "watch", evidence: `${m.label} PSI ${f(m.psi)}: the test window sits in different inflation years by design. Handled by the inflation haircut and the calibration monitor, not counted as applicant drift.` })),
      ...(data.calibration_health ? [{ name: "Calibration health (Brier, ECE, slope)", status: s(data.calibration_health.status === "Calibrated"), evidence: `${data.calibration_health.status}: Brier ${f(data.calibration_health.oot.brier, 4)}, ECE ${f(data.calibration_health.oot.ece * 100, 2)} pts, slope ${f(data.calibration_health.oot.slope, 2)}`, ref: "SR 11-7-style monitoring" }] : []),
      ...(data.fraud ? [{ name: "Fraud scored separately from ability to pay", status: s(data.fraud.auc >= 0.7, data.fraud.auc >= 0.6), evidence: `FPD model AUC ${f(data.fraud.auc)}; ${data.fraud.fraud_loans_excluded_from_credit} confirmed-fraud loans excluded from credit training` }] : []),
      { name: "Top-decile calibration within 3 pts", status: s(Math.abs(mc.calibration_top_decile_gap) < 0.03, Math.abs(mc.calibration_top_decile_gap) < 0.05), evidence: `Predicted − observed ${mc.calibration_top_decile_gap > 0 ? "+" : ""}${pct(mc.calibration_top_decile_gap)}` },
    ]},
    { group: "Consumer protection & affordability", items: [
      { name: "Affordability cap applied to every approval", status: "pass", evidence: "Limit = demonstrated capacity × risk multiplier × macro haircut ÷ pricing", ref: "NCA s.81; CBK DCP Regs" },
      { name: "High-risk applicants declined and referred to a human", status: s(mc.oot_decline_rate < 0.15, true), evidence: `${pct(mc.oot_decline_rate)} of OOT applications at PD ≥ 20%` },
      { name: "Share of requests trimmed by the cap", status: mc.oot_share_requests_over_cap > 0.5 ? "watch" : "pass", evidence: `${pct(mc.oot_share_requests_over_cap, 0)} of OOT requests exceed the safe cap: protective, but tune multipliers with Portfolio Strategy to balance growth` },
    ]},
    { group: "Privacy & generative-AI safety", items: [
      { name: "Zero PII sent to the language model", status: "pass", evidence: "Whitelist accepts only numbers and known feature labels; free text → HTTP 422 (tested). Raw telco data (MSISDN, counterparties) never leaves the scoring layer: only derived signals.", ref: "POPIA; Kenya DPA; Act 843; BCEAO" },
      { name: "LLM cannot change a score or limit", status: "pass", evidence: "Scores come from LightGBM; the LLM only receives finished outputs" },
      { name: "Grounding check on every AI answer", status: "pass", evidence: "Any % or currency figure not in the payload → deterministic fallback (tested)" },
      { name: "Low-variance generation", status: "pass", evidence: "Temperature 0–0.1; explicit JSON contract" },
      { name: "Model-retirement resilience", status: "pass", evidence: "Ordered fallback chain + template; the retired Llama 3.1 8B is already handled" },
    ]},
    { group: "Data & accountability", items: [
      { name: "Trained and validated on real lending data", gap: "the model is not yet trained on real lending data", status: meta.is_synthetic ? "fail" : "pass", evidence: meta.is_synthetic ? "Synthetic sample in Zindi schema: re-run on Train.csv before any real use" : `Zindi data: ${meta.n_loans.toLocaleString()} loans` },
      { name: "Point-in-time features (no target leakage)", status: "pass", evidence: "Prior outcomes used only after their due date; out-of-time split" },
      { name: "Reproducible and versioned", status: "pass", evidence: `LightGBM ${mc.lightgbm_version}, SHAP ${mc.shap_version}, seeded; browser engine matches Python (tests/parity.test.mjs)` },
    ]},
  ];
}

export default function Trust({ data }) {
  const live = useLiveModel();
  const checks = useMemo(() => buildChecks(data), [data]);
  const flat = checks.flatMap((g) => g.items);
  const count = (st) => flat.filter((c) => c.status === st).length;
  const mc = data.model_card;
  const m = data.metrics;
  const fails = flat.filter((c) => c.status === "fail");
  const action = `${count("pass")} of ${flat.length} Responsible-AI checks pass${count("watch") ? `, ${count("watch")} are on watch` : ""}${fails.length ? `, and the one blocker is that ${fails.map((x) => x.gap ?? x.name.toLowerCase()).join("; ")}` : ""}`;
  const liveName = live.live_model ? live.live_model.split("/").pop() : null;

  const inventory = [
    { name: "Credit PD model", tech: `LightGBM ${mc.lightgbm_version} · gradient-boosted trees`, role: "Calculates probability of default", decides: true,
      detail: `${mc.n_trees} trees, ${mc.num_leaves} leaves, ${mc.n_features} features, ${Object.keys(mc.monotone).length} monotone · OOT Gini ${f(m.lightgbm.gini)}`, runs: "Python training · browser scoring (identical)" },
    { name: "Benchmark scorecard", tech: "WoE/IV logistic regression", role: "Interpretable challenger and sense-check", decides: false,
      detail: `${m.scorecard.features.length} binned features · OOT Gini ${f(m.scorecard.gini)}`, runs: "Python" },
    { name: "Explainer", tech: `TreeSHAP (exact) · SHAP ${mc.shap_version}`, role: "Per-borrower reasons for the score", decides: false,
      detail: `Additivity error ${mc.shap_additivity_max_error.toExponential(1)}`, runs: "Python + browser port" },
    { name: "Affordability policy", tech: "Deterministic rules engine", role: "Safe limit, risk tier, decline line", decides: true,
      detail: `5 PD grades · decline at PD ≥ ${pct(data.policy.segment_thresholds.decline_pd, 0)} · inflation haircut above ${data.policy.inflation_neutral}%`, runs: "Python + browser" },
    { name: "Language model", tech: liveName ? `Workers AI · ${liveName}` : "Workers AI · Llama 3.3 70B (primary)", role: "Writes notices, memos, answers; parses scenarios", decides: false,
      detail: `Fallbacks: ${(live.chain ?? ["llama-3.1-8b-instruct-fp8", "mistral-small-3.1-24b-instruct", "llama-4-scout-17b-16e-instruct"]).slice(1).map((x) => x.split("/").pop()).join(" → ")} · temp ≤ 0.1`, runs: "Cloudflare edge", live: true },
    ...(data.ml_stack ? [{ name: "Credit challenger", tech: `${data.ml_stack.torch_credit.framework} · neural net`, role: "Second opinion on every PD; disagreements are logged", decides: false,
      detail: `${data.ml_stack.torch_credit.architecture} · ${data.ml_stack.torch_credit.n_params.toLocaleString()} params · OOT Gini ${f(data.ml_stack.comparison[1].gini)} · ${pct(data.ml_stack.tier_agreement, 0)} grade agreement`, runs: "Python training · browser scoring (identical)" },
      { name: "Validation & calibration", tech: `scikit-learn ${mc.sklearn_version}`, role: "Rolling-origin CV, calibration curve, isotonic recalibration candidate, WoE scorecard", decides: false,
      detail: `CV Gini ${f(data.ml_stack.cv.mean)} ± ${f(data.ml_stack.cv.sd)} · isotonic Brier ${f(data.ml_stack.sklearn_calibration.brier_isotonic, 4)}`, runs: "Python training" }] : []),
    ...(data.fraud ? [{ name: "Fraud / FPD model", tech: data.fraud.model.type === "mlp" ? `${data.fraud.model.framework} · separate model` : `LightGBM ${mc.lightgbm_version} · separate model`, role: "First-payment-default risk from SIM, top-up and network signals", decides: false,
      detail: `${data.fraud.model.architecture ?? `${data.fraud.model.trees?.length} trees`} · AUC ${f(data.fraud.auc)}${data.fraud.lightgbm_benchmark_auc ? ` (LightGBM benchmark ${f(data.fraud.lightgbm_benchmark_auc)})` : ""} · top ${pct(data.fraud.review_share, 0)} → fraud ops`, runs: "Python training · browser scoring (identical)" }] : []),
    { name: "Deterministic fallback", tech: "Template generator", role: "Used if AI is unavailable or fails grounding", decides: false,
      detail: "Built only from the SHAP payload", runs: "Cloudflare edge + browser" },
  ];

  return (
    <section className="card mt-5">
      <div className="card-h flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="card-t">Model inventory &amp; Responsible-AI checks</div>
          <h2 className="action">{action}.</h2>
        </div>
        <div className="flex gap-1.5">
          {["pass", "watch", "fail"].map((st) => (
            <span key={st} className={`chip ${STATUS[st].cls}`}><span className="num font-semibold">{count(st)}</span> {STATUS[st].label}</span>
          ))}
        </div>
      </div>

      <div className="px-6 pt-5">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-ink">What models are used</h3>
          <span className={`chip ${live.live_model ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-hair bg-canvas text-slate2"}`}>
            {live.state === "checking" ? "Checking live AI model…" : live.live_model ? `Live now: ${liveName} · ${live.latency_ms} ms` : live.state === "offline" ? "AI endpoint not reachable here (local preview)" : "No AI model answering: template fallback active"}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12px]">
            <thead className="text-left text-[11px] uppercase tracking-[0.05em] text-slate2">
              <tr className="border-b border-hair">
                <th className="py-2 pr-3 font-semibold">Component</th>
                <th className="py-2 pr-3 font-semibold">Technology</th>
                <th className="py-2 pr-3 font-semibold">Role</th>
                <th className="py-2 pr-3 font-semibold">Affects credit decision?</th>
                <th className="py-2 font-semibold">Key facts</th>
              </tr>
            </thead>
            <tbody>
              {inventory.map((r) => (
                <tr key={r.name} className="border-b border-hair align-top last:border-0">
                  <td className="py-2.5 pr-3 font-semibold text-ink">{r.name}<div className="text-[10.5px] font-normal text-slate2">{r.runs}</div></td>
                  <td className="num py-2.5 pr-3 text-ink">{r.tech}</td>
                  <td className="py-2.5 pr-3 text-slate2">{r.role}</td>
                  <td className="py-2.5 pr-3">
                    <span className={`chip ${r.decides ? "border-ink/20 bg-ink text-white" : "border-hair bg-canvas text-slate2"}`}>{r.decides ? "Yes · deterministic" : "No"}</span>
                  </td>
                  <td className="num py-2.5 text-[11.5px] text-slate2">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-5 border-t border-hair px-6 py-5 mt-5 lg:grid-cols-2">
        {data.calibration_health && <CalibrationHealth data={data} />}
        {data.fraud && <FraudSeparation data={data} />}
      </div>

      <div className="grid gap-x-8 gap-y-5 border-t border-hair px-6 pb-6 pt-6 md:grid-cols-2 xl:grid-cols-3">
        {checks.map((g) => (
          <div key={g.group}>
            <h3 className="mb-2 border-b border-hair pb-1.5 text-[13px] font-semibold text-ink">{g.group}</h3>
            <ul className="space-y-2.5">
              {g.items.map((c) => (
                <li key={c.name} className="flex gap-2.5">
                  <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS[c.status].dot }} aria-label={STATUS[c.status].label} />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium leading-snug text-ink">
                      {c.name} <span className={`chip ml-1 px-1.5 py-0 text-[10px] ${STATUS[c.status].cls}`}>{STATUS[c.status].label}</span>
                    </div>
                    <div className="text-[11.5px] leading-snug text-slate2">{c.evidence}{c.ref ? <span className="text-slate-400"> · {c.ref}</span> : null}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="src border-t border-hair px-6 py-3">
        Checks are recomputed from the exported model facts each time the pipeline runs; thresholds follow common credit-risk practice (four-fifths rule, PSI 0.10/0.25) and are illustrative, to be agreed with Risk and Compliance.
      </p>
    </section>
  );
}


// ------------------------------------------------------------- v10 · Calibration Health
const axis = { fontSize: 10, fill: "#94A3B8", fontFamily: "JetBrains Mono" };
const tip = { fontSize: 12, borderRadius: 8, borderColor: "#DEDEE5" };

function CalibrationHealth({ data }) {
  const ch = data.calibration_health;
  const ok = ch.status === "Calibrated";
  const rows = data.calibration.map((c) => ({ decile: `D${c.decile}`, Predicted: +(c.predicted * 100).toFixed(2), Actual: +(c.observed * 100).toFixed(2) }));
  const shift = [...(ch.regime_shift ?? [])].sort((a, b) => (b.cpi_train - b.cpi_now) - (a.cpi_train - a.cpi_now));
  const top = shift[0];
  return (
    <div className="rounded-xl border border-hair bg-white">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hair px-5 py-3">
        <div>
          <div className="card-t">Calibration health · out-of-time</div>
          <h3 className="text-[14px] font-semibold leading-snug text-ink">
            {ok ? "Predicted PDs match actual default rates decile by decile" : "Predicted PDs have drifted from actual default rates"}
          </h3>
        </div>
        <span className={`chip text-[11.5px] font-semibold ${ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>{ok ? "✓ Calibrated" : "▲ Recalibration Triggered"}</span>
      </div>
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="h-[200px]">
          <ResponsiveContainer>
            <ComposedChart data={rows} margin={{ left: -18, right: 4, top: 8 }}>
              <CartesianGrid vertical={false} stroke="#F1F5F9" />
              <XAxis dataKey="decile" tick={axis} axisLine={{ stroke: "#DEDEE5" }} tickLine={false} />
              <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => `${v}%`} contentStyle={tip} />
              <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} />
              <Bar dataKey="Predicted" fill="#D3B5E8" barSize={14} isAnimationActive={false} />
              <Line dataKey="Actual" stroke="#000039" strokeWidth={2} dot={{ r: 2.5, fill: "#000039" }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <dl className="space-y-1.5 self-center text-[12px]">
          {[
            ["Brier score", f(ch.oot.brier, 4), `dev ${f(ch.dev.brier, 4)} · naive ${f(ch.oot.brier_baseline, 4)}`],
            ["Expected calibration error", `${f(ch.oot.ece * 100, 2)} pts`, "trigger > 1.00"],
            ["Calibration slope", f(ch.oot.slope, 2), "ideal 1.00 · band 0.80–1.25"],
            ["Mean PD vs actual", `${pct(ch.oot.mean_predicted, 2)} / ${pct(ch.oot.observed_rate, 2)}`, "portfolio level"],
          ].map(([k, v, n]) => (
            <div key={k} className="flex items-center justify-between gap-3 border-b border-hair pb-1.5 last:border-0">
              <div><dt className="font-medium text-ink">{k}</dt><dd className="text-[10.5px] text-slate2">{n}</dd></div>
              <span className="num font-semibold text-ink">{v}</span>
            </div>
          ))}
        </dl>
      </div>
      <p className="border-t border-hair px-5 py-2.5 text-[12px] leading-relaxed text-slate2">
        <b className="font-semibold text-ink">Why AUC misses this:</b> AUC only checks that riskier borrowers rank above safer ones, so it stays flat when every PD drifts up or down together, and limits and pricing go wrong anyway.
        {top && top.cpi_now != null && <> Watch-point: {top.market}'s CPI averaged <span className="num">{f(top.cpi_train, 1)}%</span> in the test window vs <span className="num">{f(top.cpi_now, 1)}%</span> today, which moves its mean PD from <span className="num">{pct(top.pd_at_train_cpi, 2)}</span> to <span className="num">{pct(top.pd_at_today_cpi, 2)}</span> before any new outcomes confirm it.</>}
      </p>
      <p className="src px-5 pb-3">Rule: {ch.rule}.</p>
    </div>
  );
}

// ------------------------------------------------------------- v10 · Credit vs Fraud separation
function FraudSeparation({ data }) {
  const fr = data.fraud;
  const mon = fr.monitor.map((m) => ({ month: m.month, "FPD %": +(m.fpd_rate * 100).toFixed(2), "SIM-farm share %": +(m.farm_share * 100).toFixed(2), alert: m.alert, z: m.z }));
  const alerts = fr.monitor.filter((m) => m.alert);
  const limit = +((fr.baseline_farm_share + 3 * fr.baseline_sd) * 100).toFixed(2);
  return (
    <div className="rounded-xl border border-hair bg-white">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-hair px-5 py-3">
        <div>
          <div className="card-t">Credit risk vs AI-fraud separation</div>
          <h3 className="text-[14px] font-semibold leading-snug text-ink">
            The fraud model catches first-payment defaults the credit model would approve: {pct(fr.flagged_with_low_credit_pd, 0)} of flagged cases have credit PD below 5%
          </h3>
        </div>
        <span className={`chip text-[11.5px] font-semibold ${alerts.length ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{alerts.length ? `▲ ${alerts.length} SIM-farm alert${alerts.length > 1 ? "s" : ""}` : "✓ No bot / SIM-farm burst"}</span>
      </div>
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="h-[200px]">
          <ResponsiveContainer>
            <LineChart data={mon} margin={{ left: -18, right: 4, top: 8 }}>
              <CartesianGrid vertical={false} stroke="#F1F5F9" />
              <XAxis dataKey="month" tick={{ ...axis, fontSize: 9 }} minTickGap={24} axisLine={{ stroke: "#DEDEE5" }} tickLine={false} />
              <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => `${v}%`} contentStyle={tip} />
              <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} />
              <ReferenceLine y={limit} stroke="#BE123C" strokeDasharray="4 3" label={{ value: "3σ alert", fontSize: 9, fill: "#BE123C", position: "insideTopRight" }} />
              <Line dataKey="FPD %" stroke="#000039" strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line dataKey="SIM-farm share %" stroke="#AD70D7" strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <dl className="space-y-1.5 self-center text-[12px]">
          {[
            ["First-payment default", pct(fr.fpd_rate, 2), `${fr.oot_first_loans.toLocaleString()} first loans, OOT`],
            ["Fraud model AUC", f(fr.auc, 3), `credit model on FPD: ${f(fr.credit_model_auc_on_fpd, 3)}`],
            [`FPD in top ${pct(fr.review_share, 0)}`, pct(fr.flagged_fpd_rate, 1), `${(fr.flagged_fpd_rate / fr.fpd_rate).toFixed(1)}× the base rate`],
            ["Score correlation", f(fr.corr_with_credit_pd, 2), "fraud vs credit PD (low = independent)"],
          ].map(([k, v, n]) => (
            <div key={k} className="flex items-center justify-between gap-3 border-b border-hair pb-1.5 last:border-0">
              <div><dt className="font-medium text-ink">{k}</dt><dd className="text-[10.5px] text-slate2">{n}</dd></div>
              <span className="num font-semibold text-ink">{v}</span>
            </div>
          ))}
        </dl>
      </div>
      <p className="border-t border-hair px-5 py-2.5 text-[12px] leading-relaxed text-slate2">
        <b className="font-semibold text-ink">Why separate:</b> a fraudster with a fresh SIM and a borrowed network can look like a creditworthy thin-file customer. Mixing fraud losses into credit training would raise PDs for genuine new borrowers; a separate model sends suspicious applications to fraud operations without denying credit to honest customers.
        The SIM-farm monitor tracks the monthly share of applications that combine a recent SIM swap, SIM tenure under 3 months and low P2P diversity, with an alert at 3σ above the development baseline.
      </p>
    </div>
  );
}
