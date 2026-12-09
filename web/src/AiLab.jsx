import React, { useMemo, useRef, useState, useEffect } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { runStress } from "./lib/stress.js";
import { parseScenarioDeterministic, sanitiseScenario, cleanScenarioText, LIMITS } from "../../shared/scenario.js";
import { deterministicAnswer } from "../../shared/chat.js";

const pct = (v, d = 1) => (v == null ? "–" : `${(v * 100).toFixed(d)}%`);
// currency per market comes from the exported registry (data.markets)

const PRESETS = [
  "Ghana inflation hits 45%",
  "Kenya inflation rises by 6 points and borrowers request 25% more",
  "A wave of missed payments breaks repayment streaks across all markets",
  "Loan cycling slows 40% in Ghana",
  "Zambia inflation hits 22% and borrowers request 15% more",
];

const SOURCE_CHIP = (src, ms) =>
  src === "workers-ai"
    ? { cls: "border-emerald-300 bg-emerald-50 text-emerald-800", text: `● Live Workers AI${ms ? ` · ${ms} ms` : ""}` }
    : { cls: "border-slate-300 bg-slate-50 text-slate-700", text: "● Deterministic rules fallback" };

async function postJSON(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export default function AiLab({ data }) {
  return (
    <section className="card">
      <div className="card-h">
        <div className="card-t">AI portfolio lab · Cloudflare Workers AI</div>
        <h2 className="action">Executives can pose shocks and questions in plain English; the deterministic model still does every calculation.</h2>
      </div>
      <div className="grid gap-6 px-6 py-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <StressTest data={data} />
        <AnalystChat data={data} />
      </div>
    </section>
  );
}

// ============================================================ stress test
function StressTest({ data }) {
  const [text, setText] = useState(PRESETS[0]);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(t = text) {
    const clean = cleanScenarioText(t);
    if (clean.length < 4) return;
    setBusy(true);
    let out;
    try {
      out = await postJSON("/api/scenario", { text: clean });
    } catch (e) {
      out = { params: parseScenarioDeterministic(clean), source: "rules", reason: `API unreachable (${e.message}): parsed in browser`, text: clean };
    }
    setRes(out);
    setBusy(false);
  }

  const params = res?.params;
  const stress = useMemo(() => (params ? runStress(data, params) : null), [data, params]);
  const setParam = (k, v) => setRes((r) => ({ ...r, params: sanitiseScenario({ ...r.params, [k]: v === "" ? null : Number(v) }), edited: true }));

  const markets = data.meta.markets;
  const chart = stress
    ? markets.map((m) => ({
        market: m,
        "Base PD": +(stress.base[m].mean_pd * 100).toFixed(2),
        "Stressed PD": +(stress.stressed[m].mean_pd * 100).toFixed(2),
        "Base approval": +(stress.base[m].approval_rate * 100).toFixed(1),
        "Stressed approval": +(stress.stressed[m].approval_rate * 100).toFixed(1),
      }))
    : [];

  return (
    <div>
      <h3 className="text-[13px] font-semibold text-ink">Natural-language stress test</h3>
      <p className="mb-2 text-[11px] leading-snug text-slate-400">
        Describe a shock in words. Workers AI converts it into bounded model levers (shown below, editable), and the LightGBM model
        re-scores {data.portfolio.rows.length.toLocaleString()} out-of-time loans in your browser.
      </p>
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
          maxLength={300}
          placeholder="e.g. Ghana inflation hits 45% and borrowers request 20% more"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-100"
        />
        <button onClick={() => run()} disabled={busy}
          className="shrink-0 rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy-2 disabled:opacity-60">
          {busy ? "Running…" : "Run stress test"}
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p} onClick={() => { setText(p); run(p); }}
            className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:border-brand hover:text-brand-700">
            {p}
          </button>
        ))}
      </div>

      {res && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`chip ${SOURCE_CHIP(res.source, res.latency_ms).cls}`}>{SOURCE_CHIP(res.source, res.latency_ms).text}</span>
            {res.edited && <span className="chip border-amber-300 bg-amber-50 text-amber-800">edited by analyst</span>}
            {res.reason && <span className="text-[10px] text-slate-400">{res.reason}</span>}
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-3 lg:grid-cols-6">
            <label className="flex flex-col gap-1">
              <span className="text-slate-400">Market</span>
              <select value={params.market} onChange={(e) => setRes((r) => ({ ...r, params: sanitiseScenario({ ...r.params, market: e.target.value }), edited: true }))}
                className="rounded border border-slate-300 bg-white px-1.5 py-1">
                {["All", ...markets].map((m) => <option key={m}>{m}</option>)}
              </select>
            </label>
            {[
              ["inflation_set", "CPI set to (%)"],
              ["inflation_add", "CPI shock (pp)"],
              ["affordability_mult", "Affordability ×"],
              ["streak_add", "Streak Δ"],
              ["velocity_mult", "Velocity ×"],
            ].map(([k, l]) => (
              <label key={k} className="flex flex-col gap-1">
                <span className="text-slate-400">{l}</span>
                <input type="number" step="any" min={LIMITS[k][0]} max={LIMITS[k][1]} value={params[k] ?? ""} placeholder="–"
                  onChange={(e) => setParam(k, e.target.value)}
                  className="tabular rounded border border-slate-300 bg-white px-1.5 py-1" />
              </label>
            ))}
          </div>

          {!params.active ? (
            <p className="text-xs text-amber-700">No model levers recognised in that scenario. Set one above, or rephrase (e.g. "Kenya inflation to 15%").</p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="h-[210px]">
                <ResponsiveContainer>
                  <BarChart data={chart} margin={{ left: -14, right: 6, top: 8 }}>
                    <CartesianGrid vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="market" tick={{ fontSize: 11, fill: "#475569" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} unit="%" />
                    <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} iconSize={9} />
                    <Bar dataKey="Base PD" fill="#CBD5E1" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="Stressed PD" fill="#BE123C" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <table className="w-full self-start text-[11px]">
                <thead className="text-left text-slate-400">
                  <tr><th className="pb-1 font-medium">Market</th><th className="pb-1 text-right font-medium">Mean PD</th><th className="pb-1 text-right font-medium">Approval</th><th className="pb-1 text-right font-medium">Safe limits</th><th className="pb-1 text-right font-medium">Exp. loss</th></tr>
                </thead>
                <tbody className="tabular">
                  {markets.map((m) => {
                    const b = stress.base[m], s = stress.stressed[m];
                    const d = (x, y, inv) => {
                      const diff = y - x;
                      if (Math.abs(diff) < 1e-9) return null;
                      return <span className={(diff > 0) !== inv ? "text-rose-600" : "text-brand-700"}> ({diff > 0 ? "+" : ""}{(diff * 100).toFixed(1)})</span>;
                    };
                    const chg = (x, y) => (x ? `${y >= x ? "+" : ""}${(((y - x) / x) * 100).toFixed(0)}%` : "–");
                    return (
                      <tr key={m} className="border-t border-slate-100 align-top">
                        <td className="py-1.5 font-medium text-slate-700">{m}<div className="text-[10px] font-normal text-slate-400">n={s.n}</div></td>
                        <td className="num py-1.5 text-right">{pct(s.mean_pd)}{d(b.mean_pd, s.mean_pd, false)}</td>
                        <td className="num py-1.5 text-right">{pct(s.approval_rate)}{d(b.approval_rate, s.approval_rate, true)}</td>
                        <td className="num py-1.5 text-right">{data.markets?.[m]?.currency} {Math.round(s.limit).toLocaleString()}<div className={s.limit < b.limit ? "text-rose-600" : "text-slate-400"}>{chg(b.limit, s.limit)}</div></td>
                        <td className="num py-1.5 text-right">{data.markets?.[m]?.currency} {Math.round(s.el).toLocaleString()}<div className={s.el > b.el ? "text-rose-600" : "text-slate-400"}>{chg(b.el, s.el)}</div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] leading-snug text-slate-400">
            Levers are clamped to plausible ranges before scoring. Exposure totals are kept per market (different currencies are never summed; XOF is shared by Côte d'Ivoire and Benin but still reported per market).
            Monotone constraints ensure a worse shock can never improve a borrower's PD.
          </p>
        </div>
      )}
    </div>
  );
}

// ============================================================ analyst chat
function buildFacts(data) {
  const { metrics, fairness, iv, meta, calibration } = data;
  return {
    data_source: meta.data_source,
    is_synthetic: meta.is_synthetic,
    loans: meta.n_loans,
    customers: meta.n_customers,
    overall_default_rate: +meta.default_rate.toFixed(4),
    dev_window: meta.dev_window.join(" to "),
    oot_window: meta.oot_window.join(" to "),
    model: {
      gini: +metrics.lightgbm.gini.toFixed(3), ks: +metrics.lightgbm.ks.toFixed(3), auc: +metrics.lightgbm.auc.toFixed(3),
      scorecard_gini: +metrics.scorecard.gini.toFixed(3), scorecard_ks: +metrics.scorecard.ks.toFixed(3),
      gini_lift: +metrics.gini_lift.toFixed(3), score_psi: +metrics.score_psi.toFixed(3),
    },
    markets: fairness.by_market.map((m) => ({
      market: m.market, n: m.n, observed_default_rate: +m.observed_default_rate.toFixed(4), mean_pd: +m.mean_pd.toFixed(4),
      approval_rate: +m.approval_rate.toFixed(4), good_borrower_approval: m.good_borrower_approval == null ? null : +m.good_borrower_approval.toFixed(4),
      auc: m.auc == null ? null : +m.auc.toFixed(3), calibration_gap: +m.calibration_gap.toFixed(4),
    })),
    parity: fairness.parity && {
      adverse_impact_ratio: +fairness.parity.adverse_impact_ratio.toFixed(3),
      four_fifths_pass: fairness.parity.four_fifths_pass,
      equal_opportunity_gap: +fairness.parity.equal_opportunity_gap.toFixed(4),
      lowest_market: fairness.parity.lowest_market, highest_market: fairness.parity.highest_market,
    },
    calibration: data.calibration_health && {
      status: data.calibration_health.status, brier: +data.calibration_health.oot.brier.toFixed(4),
      ece: +data.calibration_health.oot.ece.toFixed(4), slope: +data.calibration_health.oot.slope.toFixed(2),
      cpi_regime: data.calibration_health.regime_shift.map((r) => ({ market: r.market, cpi_train: +r.cpi_train.toFixed(1), cpi_now: r.cpi_now })),
    },
    models: data.ml_stack && {
      comparison: data.ml_stack.comparison.map((c) => ({ model: c.model, library: c.library, gini: +c.gini.toFixed(3), brier: +c.brier.toFixed(4) })),
      rolling_cv_gini: `${data.ml_stack.cv.mean.toFixed(3)} ± ${data.ml_stack.cv.sd.toFixed(3)}`,
      tier_agreement: +data.ml_stack.tier_agreement.toFixed(3), decider: "LightGBM (monotone, exact TreeSHAP)",
    },
    fraud: data.fraud && {
      fpd_rate: +data.fraud.fpd_rate.toFixed(4), auc: +data.fraud.auc.toFixed(3), credit_model_auc_on_fpd: +data.fraud.credit_model_auc_on_fpd.toFixed(3),
      review_share: data.fraud.review_share, flagged_fpd_rate: +data.fraud.flagged_fpd_rate.toFixed(4),
      flagged_with_low_credit_pd: +data.fraud.flagged_with_low_credit_pd.toFixed(3), sim_farm_alerts: data.fraud.monitor.filter((m) => m.alert).length,
    },
    top_iv: iv.slice(0, 6).map((r) => ({ label: r.label, iv: +r.iv.toFixed(3), strength: r.strength })),
    feature_psi: metrics.feature_psi.map((p) => ({ label: p.label, psi: +p.psi.toFixed(3) })),
    top_decile: { predicted: +calibration.at(-1).predicted.toFixed(4), observed: +calibration.at(-1).observed.toFixed(4) },
    inflation_pct_by_year: data.inflation,
    policy_tiers: data.policy.tiers.map((t) => `${t.tier}: PD < ${(t.max_pd * 100).toFixed(0)}%, limit ×${t.multiplier}`).join("; "),
  };
}

const SUGGESTED = [
  "Which market carries the most risk, and is the model fair across all 8?",
  "How well calibrated is the model, and would AUC show calibration decay?",
  "How is fraud kept separate from credit risk?",
  "How does the PyTorch challenger compare with LightGBM?",
  "Is LightGBM worth it over the scorecard?",
  "Which features are drifting?",
  "What are the strongest predictors?",
];

function AnalystChat({ data }) {
  const facts = useMemo(() => buildFacts(data), [data]);
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  // only scroll the chat box itself, and only once a conversation exists (never jump the page on load)
  useEffect(() => { const box = end.current?.parentElement; if (msgs.length && box) box.scrollTop = box.scrollHeight; }, [msgs.length]);

  async function ask(question = q) {
    const text = question.trim();
    if (!text || busy) return;
    setQ("");
    const history = msgs.slice(-4).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: text }]);
    setBusy(true);
    let r;
    try {
      r = await postJSON("/api/chat", { question: text, facts, history });
    } catch (e) {
      r = { answer: deterministicAnswer(text, facts), source: "rules", reason: `API unreachable (${e.message})` };
    }
    setMsgs((m) => [...m, { role: "assistant", content: r.answer, source: r.source, reason: r.reason, ms: r.latency_ms }]);
    setBusy(false);
  }

  return (
    <div className="flex min-h-[420px] flex-col">
      <h3 className="text-[13px] font-semibold text-ink">Grounded analyst chat</h3>
      <p className="mb-2 text-[11px] leading-snug text-slate-400">
        Ask about performance, drift, drivers or fairness. Answers may only quote figures from this dashboard; any other number is rejected.
      </p>
      <div className="flex-1 space-y-2.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-3" style={{ maxHeight: 360 }}>
        {msgs.length === 0 && (
          <div className="space-y-1.5">
            {SUGGESTED.map((s) => (
              <button key={s} onClick={() => ask(s)}
                className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-600 hover:border-brand hover:text-brand-700">
                {s}
              </button>
            ))}
          </div>
        )}
        {msgs.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="ml-8 rounded-xl rounded-tr-sm bg-navy px-3 py-2 text-[13px] text-white">{m.content}</div>
          ) : (
            <div key={i} className="mr-4 rounded-xl rounded-tl-sm border border-slate-200 bg-white px-3 py-2">
              <p className="whitespace-pre-line text-[13px] leading-relaxed text-slate-700">{m.content}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <span className={`chip ${SOURCE_CHIP(m.source, m.ms).cls}`}>{m.source === "workers-ai" ? `${SOURCE_CHIP(m.source, m.ms).text} · grounded ✓` : SOURCE_CHIP(m.source).text}</span>
                {m.reason && <span className="text-[10px] text-slate-400">{m.reason}</span>}
              </div>
            </div>
          ),
        )}
        {busy && <div className="mr-4 animate-pulse rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-400">Thinking with Workers AI…</div>}
        <div ref={end} />
      </div>
      <div className="mt-2 flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ask()} maxLength={400}
          placeholder="Ask the portfolio a question…"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-100" />
        <button onClick={() => ask()} disabled={busy || !q.trim()}
          className="shrink-0 rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy-2 disabled:opacity-50">Ask</button>
      </div>
    </div>
  );
}
