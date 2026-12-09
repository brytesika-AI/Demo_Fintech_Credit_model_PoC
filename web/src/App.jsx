import React, { useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, LineChart, ReferenceLine,
  ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis,
} from "recharts";
import { scoreBorrower, tierFor } from "./lib/scoring.js";
import { scoreRows, applyFilters, summarise, byMarket, parity, segmentMix, isFiltered, DEFAULT_FILTERS } from "./lib/portfolio.js";
import { sanitiseExplainInput, templateExplanation } from "../../shared/explain.js";
import AiLab from "./AiLab.jsx";
import InstallButton from "./InstallButton.jsx";
import Trust from "./Trust.jsx";
import Context from "./Context.jsx";
import { DownloadMenu } from "./Toolbar.jsx";

// ------------------------------------------------------------------ helpers
const C = { ink: "#000039", slate: "#4B4F57", hair: "#DEDEE5", emerald: "#047857", emerald2: "#059669", teal: "#0D9488", amber: "#D97706", crimson: "#BE123C", mute: "#94A3B8" };
const pct = (v, d = 1) => (v == null || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(d)}%`);
const f2 = (v, d = 2) => (v == null || Number.isNaN(v) ? "–" : Number(v).toFixed(d));
const money = (c, v) => `${c} ${Math.round(v).toLocaleString("en-US")}`;
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const CV = "https://bright-sikazwe-cv.pages.dev/";
const SEG = {
  "Prime Repeat": { color: C.emerald, cls: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  "Thin-File Growth": { color: C.teal, cls: "border-teal-200 bg-teal-50 text-teal-800" },
  "Macro-Stressed": { color: C.amber, cls: "border-amber-200 bg-amber-50 text-amber-800" },
  "Decline / High Risk": { color: C.crimson, cls: "border-rose-200 bg-rose-50 text-rose-800" },
};
// One colour per market for multi-market charts (brand navy/purple first, then neutrals and RAG hues)
export const MCOL = ["#000039", "#AD70D7", "#0D9488", "#D97706", "#BE123C", "#047857", "#4B4F57", "#6366F1"];
// Executive slider set. Values are the model's own features; display transforms are labelled.
const SLIDERS = [
  { key: "affordability_ratio", label: "Loan-to-Income Affordability Ratio", min: 0.2, max: 2.5, step: 0.05,
    show: (v) => `${f2(v)}×`, hint: "repayment ÷ largest amount previously repaid (income proxy)" },
  { key: "repayment_velocity", label: "30-Day Repayment Velocity", min: 0, max: 6, step: 0.15,
    show: (v) => `${f2(v / 3, 2)} cycles`, hint: "completed loan cycles per 30 days" },
  { key: "repeat_streak", label: "Repeat-Borrowing Tenure", min: 0, max: 15, step: 1,
    show: (v) => `${v} loan${v === 1 ? "" : "s"}`, hint: "consecutive on-time repeat loans" },
  { key: "macro_inflation", label: "Macro Inflation Stress", min: 0, max: 45, step: 0.5,
    show: (v) => `${f2(v, 1)}% CPI`, hint: "market inflation scenario" },
  // v10 telco / mobile-money signals (shown only when the model was trained with them)
  { key: "airtime_topup_regularity", label: "Airtime Top-up Regularity", min: 0, max: 1, step: 0.05,
    show: (v) => `${Math.round(v * 12)}/12 weeks`, hint: "weeks with at least one top-up" },
  { key: "sim_tenure_months", label: "SIM Tenure", min: 1, max: 120, step: 1,
    show: (v) => `${Math.round(v)} months`, hint: "older SIMs are harder to fake" },
];

export default function App() {
  const [data, setData] = useState(null);
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => { if (data) requestAnimationFrame(() => window.scrollTo(0, 0)); }, [data]);
  const [err, setErr] = useState(null);
  useEffect(() => {
    fetch("/data/dashboard_data.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setData)
      .catch((e) => setErr(String(e)));
  }, []);
  if (err) return <div className="p-10 text-crimson">Could not load model data: {err}</div>;
  if (!data) return <div className="grid h-screen place-items-center text-slate2">Loading model…</div>;
  return <Workbench data={data} />;
}

const WS = [
  { id: "overview", label: "Overview", sub: "KPIs and what leadership needs to know", icon: "M3 3h7v7H3zM14 3h7v4h-7zM14 10h7v11h-7zM3 13h7v8H3z" },
  { id: "engine", label: "Decision engine", sub: "Score a borrower, explained in plain English", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5v4l3 2" },
  { id: "portfolio", label: "Portfolio", sub: "Filtered risk, calibration and monitoring", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  { id: "trust", label: "Responsible AI", sub: "Models, fairness, calibration, fraud", icon: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5" },
  { id: "markets", label: "Markets", sub: "8 African markets: partners, rules, CPI", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" },
  { id: "lab", label: "AI lab", sub: "Stress tests and analyst Q&A", icon: "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" },
];
const Icon = ({ d, className = "h-[18px] w-[18px]" }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className}><path d={d} /></svg>
);

function useHashWs() {
  const read = () => { const h = location.hash.replace("#/", "").replace("#", ""); return WS.some((w) => w.id === h) ? h : "overview"; };
  const [ws, setWs] = useState(read);
  useEffect(() => { const f = () => setWs(read()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const go = (id) => { if (location.hash !== `#/${id}`) history.pushState(null, "", `#/${id}`); setWs(id); window.scrollTo(0, 0); };
  return [ws, go];
}

function Workbench({ data }) {
  const [ws, go] = useHashWs();
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const on = () => setPrinting(true), off = () => setPrinting(false);
    addEventListener("beforeprint", on); addEventListener("afterprint", off);
    return () => { removeEventListener("beforeprint", on); removeEventListener("afterprint", off); };
  }, []);
  const [flt, setFlt] = useState(DEFAULT_FILTERS);
  const rows = useMemo(() => scoreRows(data), [data]);
  const view = useMemo(() => applyFilters(rows, flt), [rows, flt]);
  const live = useMemo(() => summarise(view), [view]);
  const liveMarkets = useMemo(() => byMarket(view, data.meta.markets), [view, data]);
  const liveParity = useMemo(() => parity(liveMarkets), [liveMarkets]);
  const ctx = { data, rows, view, live, liveMarkets, liveParity, flt, setFlt, go };
  const show = (id) => printing || ws === id;
  const cur = WS.find((w) => w.id === ws);

  return (
    <div className="min-h-screen lg:flex">
      <Sidebar ws={ws} go={go} data={data} />
      <div className="min-w-0 flex-1">
        <TopBar cur={cur} ctx={ctx} />
        <main className="mx-auto max-w-[1360px] px-4 pb-14 pt-5 sm:px-7">
          {show("overview") && <Overview ctx={ctx} />}
          {show("engine") && <Engine ctx={ctx} />}
          {show("portfolio") && <PortfolioWs ctx={ctx} />}
          {show("trust") && <TrustWs ctx={ctx} />}
          {show("markets") && <div className="print-break"><WsTitle id="markets" /><Context data={data} /></div>}
          {show("lab") && <div className="print-break"><WsTitle id="lab" /><AiLab data={data} filters={flt} /></div>}
          <NextPrev ws={ws} go={go} />
          <Footer data={data} />
        </main>
      </div>
    </div>
  );
}

function Sidebar({ ws, go, data }) {
  return (
    <aside className="no-print sticky top-0 z-40 bg-navy text-white lg:h-screen lg:w-[248px] lg:shrink-0 lg:overflow-y-auto">
      <div className="flex items-center gap-3 px-4 py-3 lg:block lg:px-5 lg:pb-4 lg:pt-6">
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-jlav">Proposal for JUMO</div>
          <div className="text-[15px] font-semibold leading-tight lg:mt-1 lg:text-[17px]">Credit &amp; Responsible-AI Workbench</div>
          <a href={CV} target="_blank" rel="noreferrer" className="text-[11.5px] text-jyellow hover:underline">By: BryteSika Strategy AI</a>
        </div>
        <div className="lg:hidden"><InstallButton /></div>
      </div>
      <nav className="scroll flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:space-y-1 lg:overflow-visible lg:px-3 lg:pb-0">
        {WS.map((w, i) => {
          const on = ws === w.id;
          return (
            <button key={w.id} onClick={() => go(w.id)} aria-current={on ? "page" : undefined}
              className={`group flex shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors lg:w-full lg:py-2.5 ${on ? "bg-white text-navy" : "text-white/75 hover:bg-white/10 hover:text-white"}`}>
              <span className={`num hidden text-[10px] lg:inline ${on ? "text-navy/50" : "text-white/35"}`}>0{i + 1}</span>
              <Icon d={w.icon} />
              <span className="min-w-0">
                <span className="block whitespace-nowrap text-[13px] font-semibold">{w.label}</span>
                <span className={`hidden text-[11px] leading-snug lg:block ${on ? "text-slate2" : "text-white/45"}`}>{w.sub}</span>
              </span>
            </button>
          );
        })}
      </nav>
      <div className="hidden space-y-2 px-5 pb-6 pt-6 lg:block">
        <InstallButton />
        <div className="rounded-lg border border-white/15 px-3 py-2.5 text-[11px] leading-relaxed text-white/60">
          <div className="font-semibold text-white/85">Model stack</div>
          LightGBM decides · scikit-learn validates · PyTorch challenges and screens fraud · Workers AI explains
        </div>
        <div className="text-[10.5px] text-white/40">{data.meta.is_synthetic ? "Synthetic sample in the Zindi schema" : "Zindi data"} · v11</div>
      </div>
    </aside>
  );
}

const SEGS = ["Prime Repeat", "Thin-File Growth", "Macro-Stressed", "Decline / High Risk"];
function TopBar({ cur, ctx }) {
  const { data, flt, setFlt, live } = ctx;
  const [openF, setOpenF] = useState(false);
  const nActive = flt.markets.length + flt.segments.length + (flt.period !== "oot") + (flt.fraud !== "all");
  const tog = (k, v) => setFlt((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }));
  const chip = (on) => `rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${on ? "border-navy bg-navy text-white" : "border-hair bg-white text-slate2 hover:border-navy hover:text-navy"}`;
  const seg = (on) => `px-2.5 py-1 text-[11.5px] font-medium ${on ? "bg-navy text-white" : "text-slate2 hover:text-navy"}`;
  const filtered = isFiltered(flt);
  return (
    <div className="no-print z-30 border-b border-hair bg-canvas/95 backdrop-blur lg:sticky lg:top-0">
      <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:px-7">
        <div className="mr-auto min-w-0">
          <div className="text-[15px] font-semibold text-ink">{cur.label}</div>
          <div className="text-[11.5px] text-slate2">{cur.sub}</div>
        </div>
        <span className="num rounded-full bg-white px-2.5 py-1 text-[11px] text-slate2 shadow-[0_0_0_1px_#DEDEE5]">{live.n.toLocaleString()} loans in view</span>
        {filtered ? <button onClick={() => setFlt(DEFAULT_FILTERS)} className="text-[11.5px] font-semibold text-crimson hover:underline">Reset filters</button> : null}
        <button onClick={() => setOpenF((o) => !o)} className="rounded-full border border-hair bg-white px-3 py-1 text-[12px] font-semibold text-navy lg:hidden">
          Filters{nActive ? ` · ${nActive}` : ""} {openF ? "▴" : "▾"}
        </button>
        <DownloadMenu data={data} />
      </div>
      <div className={`mx-auto max-w-[1360px] flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-2.5 sm:px-7 lg:flex ${openF ? "flex" : "hidden"}`}>
        <FilterGroup label="Market">
          <button className={chip(!flt.markets.length)} onClick={() => setFlt((f) => ({ ...f, markets: [] }))}>All 8</button>
          {data.meta.markets.map((m) => (
            <button key={m} className={chip(flt.markets.includes(m))} onClick={() => tog("markets", m)} title={m}>
              <span className="num mr-1 text-[9.5px] opacity-60">{data.markets?.[m]?.code}</span>{m.replace("Côte d'Ivoire", "Côte d'Iv.").replace("South Africa", "S. Africa")}
            </button>
          ))}
        </FilterGroup>
        <FilterGroup label="Risk tier">
          {SEGS.map((s) => <button key={s} className={chip(flt.segments.includes(s))} onClick={() => tog("segments", s)}>{s.replace(" / High Risk", "")}</button>)}
        </FilterGroup>
        <FilterGroup label="Period">
          <div className="inline-flex overflow-hidden rounded-full border border-hair bg-white">
            {[["oot", "Out-of-time"], ["dev", "Development"], ["all", "All"]].map(([v, l]) => <button key={v} className={seg(flt.period === v)} onClick={() => setFlt((f) => ({ ...f, period: v }))}>{l}</button>)}
          </div>
        </FilterGroup>
        <FilterGroup label="Fraud flag">
          <div className="inline-flex overflow-hidden rounded-full border border-hair bg-white">
            {[["all", "All"], ["flagged", "Flagged"], ["clear", "Clear"]].map(([v, l]) => <button key={v} className={seg(flt.fraud === v)} onClick={() => setFlt((f) => ({ ...f, fraud: v }))}>{l}</button>)}
          </div>
        </FilterGroup>
      </div>
    </div>
  );
}
const FilterGroup = ({ label, children }) => (
  <div className="flex flex-wrap items-center gap-1.5">
    <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-mute">{label}</span>{children}
  </div>
);

function WsTitle({ id, note }) {
  const w = WS.find((x) => x.id === id), i = WS.indexOf(w);
  return (
    <div className="band-label mb-3 mt-1"><span>0{i + 1}</span><span>{w.label}</span>
      {note && <span className="ml-auto hidden text-[11px] font-medium normal-case tracking-normal text-mute sm:inline">{note}</span>}
    </div>
  );
}

function NextPrev({ ws, go }) {
  const i = WS.findIndex((w) => w.id === ws), nx = WS[i + 1], pv = WS[i - 1];
  return (
    <div className="no-print mt-8 flex justify-between gap-3">
      {pv ? <button onClick={() => go(pv.id)} className="rounded-lg border border-hair bg-white px-4 py-2.5 text-left text-[12px] hover:border-navy"><span className="text-mute">← Previous</span><div className="font-semibold text-ink">{pv.label}</div></button> : <span />}
      {nx && <button onClick={() => go(nx.id)} className="rounded-lg bg-navy px-4 py-2.5 text-right text-[12px] text-white hover:bg-navy-2"><span className="text-white/60">Next →</span><div className="font-semibold">{nx.label}</div></button>}
    </div>
  );
}

// ------------------------------------------------------------- workspaces
function Overview({ ctx }) {
  const { data, live, liveParity, flt } = ctx;
  return (
    <div>
      <Header data={data} live={live} liveParity={liveParity} filtered={isFiltered(flt)} period={flt.period} />
      <ExecSummary data={data} />
      <QuickLinks go={ctx.go} />
    </div>
  );
}

function QuickLinks({ go }) {
  return (
    <div className="no-print mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {WS.slice(1).map((w) => (
        <button key={w.id} onClick={() => go(w.id)} className="card flex items-start gap-3 px-4 py-3.5 text-left transition-shadow hover:shadow-[0_0_0_2px_#000039]">
          <span className="rounded-lg bg-jlav/40 p-2 text-navy"><Icon d={w.icon} /></span>
          <span><span className="block text-[13px] font-semibold text-ink">{w.label} →</span><span className="text-[11.5px] leading-snug text-slate2">{w.sub}</span></span>
        </button>
      ))}
    </div>
  );
}

function Engine({ ctx }) {
  const { data, flt } = ctx;
  const { borrowers, features } = data;
  const labels = Object.fromEntries(features.map((f) => [f.name, f.label]));
  const pool = borrowers.filter((b) => (!flt.markets.length || flt.markets.includes(b.market)));
  const usable = pool.length ? pool : borrowers;
  const [lane, setLane] = useState(() => (usable.find((b) => b.market === "Kenya") ?? usable[0]).market);
  useEffect(() => { if (flt.markets.length && !flt.markets.includes(lane)) setLane(flt.markets[0]); }, [flt.markets.join()]);
  const laneAll = borrowers.filter((b) => b.market === lane);
  const segPick = laneAll.filter((b) => !flt.segments.length || flt.segments.includes(b.segment));
  const laneBorrowers = segPick.length ? segPick : laneAll;
  const [selId, setSelId] = useState(() => (laneBorrowers.find((b) => b.segment !== "Decline / High Risk") ?? laneBorrowers[0]).id);
  useEffect(() => {
    if (!laneBorrowers.some((b) => b.id === selId)) setSelId((laneBorrowers.find((b) => b.segment !== "Decline / High Risk") ?? laneBorrowers[0]).id);
  }, [lane, flt.segments.join()]);
  const base = borrowers.find((b) => b.id === selId) ?? laneBorrowers[0];
  const [overrides, setOverrides] = useState({});
  useEffect(() => { setOverrides({}); }, [selId]);
  const feats = { ...base.features, ...overrides };
  const result = useMemo(() => scoreBorrower(data, feats, base.capacity, base.market), [data, selId, JSON.stringify(overrides)]);
  const baseline = useMemo(() => scoreBorrower(data, base.features, base.capacity, base.market), [data, selId]);
  const drivers = data.model.feature_order
    .map((f, i) => ({ key: f, label: labels[f], value: feats[f], shap: result.shap[i] }))
    .sort((a, b) => Math.abs(b.shap) - Math.abs(a.shap));
  const changed = Object.keys(overrides).length > 0;
  return (
    <div className="print-break">
      <WsTitle id="engine" note="Pick a borrower, move a slider: the score, limit, reasons and plain-English explanation update" />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <Inspector {...{ data, lane, setLane, laneBorrowers, selId, setSelId, base, result, baseline, feats, overrides, setOverrides, changed }} />
        <div className="space-y-5">
          <Copilot base={base} result={result} drivers={drivers} feats={feats} />
          <section className="card"><ShapPanel drivers={drivers.slice(0, 5)} result={result} baseValue={data.model.base_value} base={base} /></section>
          <ModelVerdicts data={data} result={result} base={base} />
        </div>
      </div>
    </div>
  );
}

function ModelVerdicts({ data, result, base }) {
  const ch = result.challenger, gap = ch == null ? null : ch - result.pd;
  const chTier = ch == null ? null : tierFor(data.policy, ch).tier;
  return (
    <section className="card">
      <div className="card-h">
        <div className="card-t">Three models, one decision</div>
        <h2 className="action">LightGBM decides; the PyTorch challenger {chTier === result.tier.tier ? "agrees on the grade" : `would grade ${base.id} ${chTier}, so the case is logged for review`}; fraud is screened separately.</h2>
      </div>
      <div className="grid grid-cols-3 divide-x divide-hair">
        {[
          ["Champion · LightGBM", pct(result.pd, 2), `Grade ${result.tier.tier} · decides`, "text-ink"],
          ["Challenger · PyTorch MLP", ch == null ? "–" : pct(ch, 2), gap == null ? "" : `${gap >= 0 ? "+" : ""}${(gap * 100).toFixed(2)} pts · grade ${chTier} · monitor only`, Math.abs(gap ?? 0) > 0.02 ? "text-amber2" : "text-ink"],
          ["Fraud · PyTorch MLP", result.fraud == null ? "–" : pct(result.fraud, 1), result.fraudFlag ? "Refer to fraud ops" : "Clear · never changes credit", result.fraudFlag ? "text-crimson" : "text-good"],
        ].map(([k, v, n, c]) => (
          <div key={k} className="px-4 py-3.5">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-mute">{k}</div>
            <div className={`num mt-1 text-[22px] font-semibold ${c}`}>{v}</div>
            <div className="text-[11px] text-slate2">{n}</div>
          </div>
        ))}
      </div>
    </section>
  );
}

function PortfolioWs({ ctx }) {
  const { data, view, live, liveMarkets, liveParity, flt } = ctx;
  const mix = segmentMix(view, SEGS);
  const axis = { fontSize: 10, fill: C.mute, fontFamily: "JetBrains Mono" };
  const cal = (live.deciles ?? []).map((d) => ({ decile: `D${d.decile}`, Predicted: +(d.predicted * 100).toFixed(2), Actual: +(d.observed * 100).toFixed(2) }));
  const mk = liveMarkets.map((m) => ({ market: m.market.replace("Côte d'Ivoire", "Côte d'Iv.").replace("South Africa", "S. Africa"), "Mean PD": +(m.mean_pd * 100).toFixed(2), "Actual default": +(m.default_rate * 100).toFixed(2), Approval: +(m.approval * 100).toFixed(1) }));
  const worst = [...liveMarkets].sort((a, b) => b.default_rate - a.default_rate)[0];
  const nBad = Math.round((live.default_rate ?? 0) * live.n);
  const reliable = live.n >= 150 && nBad >= 10;   // below this, ranking and calibration statistics are noise
  const g = (v) => (reliable ? v : "–");
  const head = !live.n ? "No loans match these filters: widen the selection."
    : `${live.n.toLocaleString()} loans in view: ${pct(live.default_rate)} actually defaulted against ${pct(live.mean_pd)} predicted${worst && liveMarkets.length > 1 ? `; ${worst.market} carries the most risk` : ""}.${reliable ? "" : ` Only ${nBad} default${nBad === 1 ? "" : "s"} in this slice, too few for reliable Gini, KS or calibration: widen the filters.`}`;
  const tiles = [
    ["Gini (LightGBM)", g(f2(live.gini, 3)), reliable ? (live.challenger_gini != null ? `PyTorch challenger ${f2(live.challenger_gini, 3)} · stratified sample` : "") : `needs ≥ 10 defaults (has ${nBad})`],
    ["KS", g(f2(live.ks, 3)), reliable ? "best good/bad separation" : "too few defaults"],
    ["Brier · ECE (pts)", g(`${f2(live.brier, 4)} · ${f2((live.ece ?? 0) * 100, 2)}`), reliable ? "calibration: lower is better" : "too few defaults"],
    ["Approval rate", pct(live.approval), liveParity ? `AIR ${f2(liveParity.air, 2)} (${liveParity.lowest} ÷ ${liveParity.highest})` : "select ≥ 2 markets for parity"],
    ["Requests trimmed", pct(live.trimmed, 0), "asked above the safe cap"],
    ["Fraud-flagged", pct(live.fraud_flag_rate), "PyTorch fraud model, top 5%"],
  ];
  return (
    <div className="print-break">
      <WsTitle id="portfolio" note="Every number on this page recalculates from the filters above" />
      <section className="card">
        <div className="card-h"><div className="card-t">Filtered portfolio · {flt.period === "oot" ? "out-of-time" : flt.period === "dev" ? "development" : "all periods"}</div><h2 className="action">{head}</h2></div>
        <div className="grid grid-cols-2 border-t border-hair md:grid-cols-3 xl:grid-cols-6">
          {tiles.map(([k, v, n]) => (
            <div key={k} className="border-hair px-5 py-3.5 [&:not(:first-child)]:border-l">
              <div className="text-[11px] font-semibold text-slate2">{k}</div>
              <div className="num mt-1 text-[22px] font-semibold text-ink">{live.n ? v : "–"}</div>
              <div className="text-[10.5px] leading-snug text-mute">{n}</div>
            </div>
          ))}
        </div>
      </section>
      {live.n > 0 && (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <section className="card">
            <div className="card-h"><div className="card-t">By market</div><h2 className="action">Predicted vs actual default, and approval, for each market in view.</h2></div>
            <div className="h-[260px] px-4 pb-4">
              <ResponsiveContainer>
                <BarChart data={mk} margin={{ left: -14, right: 6, top: 10, bottom: 18 }}>
                  <CartesianGrid vertical={false} stroke="#F1F5F9" />
                  <XAxis dataKey="market" tick={{ fontSize: 10, fill: C.slate }} interval={0} angle={-25} textAnchor="end" height={40} axisLine={{ stroke: C.hair }} tickLine={false} />
                  <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} />
                  <Bar dataKey="Mean PD" fill="#D3B5E8" barSize={12} isAnimationActive={false} />
                  <Bar dataKey="Actual default" fill="#000039" barSize={12} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <section className="card">
            {!reliable && <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-[12px] text-amber-800">Too few defaults in this slice for a meaningful calibration curve.</div>}
            <div className="card-h"><div className="card-t">Calibration in view</div><h2 className="action">Predicted vs actual default rate by risk decile: bars and line should track each other.</h2></div>
            <div className="h-[260px] px-4 pb-4">
              <ResponsiveContainer>
                <ComposedChart data={reliable ? cal : []} margin={{ left: -14, right: 6, top: 10 }}>
                  <CartesianGrid vertical={false} stroke="#F1F5F9" />
                  <XAxis dataKey="decile" tick={axis} axisLine={{ stroke: C.hair }} tickLine={false} />
                  <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
                  <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} />
                  <Bar dataKey="Predicted" fill="#D3B5E8" barSize={16} isAnimationActive={false} />
                  <Line dataKey="Actual" stroke="#000039" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>
          <section className="card lg:col-span-2">
            <div className="card-h"><div className="card-t">Risk-tier mix</div><h2 className="action">How the loans in view split across the four policy segments, with each segment's actual default rate.</h2></div>
            <div className="grid gap-px bg-hair sm:grid-cols-4">
              {mix.map((m) => (
                <div key={m.segment} className="bg-white px-5 py-3.5">
                  <div className="text-[12px] font-semibold text-ink">{m.segment}</div>
                  <div className="mt-2 h-2 rounded-full bg-canvas"><div className="h-2 rounded-full bg-navy" style={{ width: `${(m.share * 100).toFixed(1)}%` }} /></div>
                  <div className="num mt-1.5 text-[12px] text-slate2">{pct(m.share)} of loans · {m.default_rate == null ? "–" : pct(m.default_rate)} defaulted</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      <div className="mt-5"><Governance data={data} markets={flt.markets} /></div>
    </div>
  );
}

function TrustWs({ ctx }) {
  const { data } = ctx;
  return (
    <div className="print-break">
      <WsTitle id="trust" note="scikit-learn · PyTorch · LightGBM · Workers AI" />
      <ModelCompare data={data} />
      <div className="mt-5"><Trust data={data} /></div>
      <section className="card mt-5"><FairnessPanel fairness={data.fairness} /></section>
    </div>
  );
}

function ModelCompare({ data }) {
  const ms = data.ml_stack;
  if (!ms) return null;
  const best = [...ms.comparison].sort((a, b) => b.gini - a.gini)[0];
  return (
    <section className="card">
      <div className="card-h">
        <div className="card-t">Champion vs challenger · out-of-time</div>
        <h2 className="action">The PyTorch neural net comes within {f2(ms.comparison[0].gini - ms.comparison[1].gini, 3)} Gini of LightGBM but cannot be explained exactly or held monotone, so LightGBM stays the decider and PyTorch runs alongside as the challenger.</h2>
      </div>
      <div className="overflow-x-auto px-6 pb-2">
        <table className="w-full min-w-[760px] text-[12.5px]">
          <thead className="text-left text-[10.5px] uppercase tracking-[0.06em] text-slate2">
            <tr className="border-b border-hair">{["Model", "Library", "Role", "Gini", "KS", "Brier", "Explanation", "Monotone"].map((h) => <th key={h} className="py-2 pr-3 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody>
            {ms.comparison.map((c) => (
              <tr key={c.model} className="border-b border-hair last:border-0">
                <td className="py-2.5 pr-3 font-semibold text-ink">{c.model}{c === best && <span className="ml-1.5 chip border-emerald-200 bg-emerald-50 px-1.5 py-0 text-[10px] text-emerald-800">best Gini</span>}</td>
                <td className="num py-2.5 pr-3 text-slate2">{c.library}</td>
                <td className="py-2.5 pr-3 text-slate2">{c.role}</td>
                <td className="num py-2.5 pr-3 font-semibold text-ink">{f2(c.gini, 3)}</td>
                <td className="num py-2.5 pr-3">{f2(c.ks, 3)}</td>
                <td className="num py-2.5 pr-3">{f2(c.brier, 4)}</td>
                <td className="py-2.5 pr-3">{c.explain}</td>
                <td className="py-2.5">{c.monotone ? "✓" : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid gap-px border-t border-hair bg-hair sm:grid-cols-3">
        {[
          ["scikit-learn rolling-origin CV", `Gini ${f2(ms.cv.mean, 3)} ± ${f2(ms.cv.sd, 3)}`, `${ms.cv.folds.length} time-ordered folds: ${ms.cv.folds.map((g) => g.toFixed(2)).join(" · ")}`],
          ["Isotonic recalibration (scikit-learn)", `Brier ${f2(ms.sklearn_calibration.brier_isotonic, 4)} vs ${f2(ms.sklearn_calibration.brier_raw, 4)}`, ms.sklearn_calibration.brier_isotonic < ms.sklearn_calibration.brier_raw ? "Candidate improves calibration: queue for Risk sign-off" : "No gain while calibrated: held in reserve, not applied"],
          ["Champion–challenger agreement", `${pct(ms.tier_agreement, 0)} same grade`, `PyTorch ${data.ml_stack.torch_credit.architecture} · ${data.ml_stack.torch_credit.n_params.toLocaleString()} parameters`],
        ].map(([k, v, n]) => (
          <div key={k} className="bg-white px-5 py-3.5">
            <div className="text-[11px] font-semibold text-slate2">{k}</div>
            <div className="num mt-1 text-[17px] font-semibold text-ink">{v}</div>
            <div className="text-[11px] leading-snug text-mute">{n}</div>
          </div>
        ))}
      </div>
      <p className="src px-6 py-2.5">{ms.decision}</p>
    </section>
  );
}

// =================================================================== BAND 1
// RAG helper: green = good, amber = watch, red = act now
export const RAG = {
  good: { label: "On track", text: "text-good", bg: "bg-emerald-50", bar: "bg-good", pill: "border-emerald-200 bg-emerald-50 text-emerald-800", arrow: "▲" },
  watch: { label: "Watch", text: "text-amber2", bg: "bg-amber-50", bar: "bg-amber-500", pill: "border-amber-200 bg-amber-50 text-amber-800", arrow: "■" },
  bad: { label: "Act now", text: "text-crimson", bg: "bg-rose-50", bar: "bg-crimson", pill: "border-rose-200 bg-rose-50 text-rose-800", arrow: "▼" },
};
const rag = (v, goodIf, watchIf) => (goodIf(v) ? "good" : watchIf(v) ? "watch" : "bad");

function Header({ data, live, liveParity, filtered, period = "oot" }) {
  const { meta, metrics, fairness } = data;
  const useLive = filtered && live?.n >= 200 && live.gini != null;
  const m = useLive ? { gini: live.gini, ks: live.ks, auc: live.auc } : metrics.lightgbm;
  const p0 = fairness.parity;
  const p = useLive ? (liveParity ? { adverse_impact_ratio: liveParity.air, four_fifths_pass: liveParity.air >= 0.8, lowest_market: liveParity.lowest } : null) : p0;
  const scope = useLive ? `${live.n.toLocaleString()} filtered ${period === "dev" ? "development" : period === "all" ? "" : "unseen "}loans` : `${meta.n_oot.toLocaleString()} unseen loans`;
  const giniS = rag(m.gini, (v) => v >= 0.4, (v) => v >= 0.3);
  const ksS = rag(m.ks, (v) => v >= 0.3, (v) => v >= 0.2);
  const airS = p ? rag(p.adverse_impact_ratio, (v) => v >= 0.9, (v) => v >= 0.8) : "watch";
  const ch = data.calibration_health;
  const calOk = ch?.status === "Calibrated";
  const psiS = metrics.score_psi >= 0.25 || !calOk ? "bad" : metrics.score_psi >= 0.1 ? "watch" : "good";
  const nM = meta.markets.length;
  return (
    <header className="card overflow-hidden">
      <div className="bg-navy px-6 pb-6 pt-5 text-white sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-jlav">
            Alternative-data credit &amp; Responsible AI · Proposal prepared for JUMO
          </p>
          <div className="flex items-center gap-2">
            <span className={`chip ${meta.is_synthetic ? "border-jyellow/60 bg-jyellow/10 text-jyellow" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}>
              {meta.is_synthetic ? "Synthetic sample · Zindi schema" : "Zindi African Credit Scoring data"}
            </span>
          </div>
        </div>
        <h1 className="mt-3 text-[30px] font-semibold leading-[1.08] tracking-tight sm:text-[38px]">Customer &amp; Portfolio Intelligence Workbench</h1>
        <p className="mt-2 text-[14px] text-white/80">
          By: <a href={CV} target="_blank" rel="noreferrer" className="font-semibold text-jyellow underline decoration-jyellow/40 underline-offset-2 hover:decoration-jyellow">BryteSika Strategy AI</a>
          <span className="text-white/50"> · Bright C. Sikazwe</span>
        </p>
        <div className="mt-4 h-[3px] w-16 rounded-full bg-jyellow" />
        <p className="mt-4 max-w-[900px] text-[15px] leading-relaxed text-white/85">
          Thin-file credit for mobile-money borrowers across {nM} African markets, from South Africa to Côte d'Ivoire: a deterministic model sets every score and limit, a separate model screens for fraud, and AI explains decisions in plain language under each market's credit and data-protection rules.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {["POPIA s.71 Right to Explanation", "NCA Affordability Cap", "CBK DCP Regs 2022", "BoG · BoU · BoT · BoZ · BCEAO", "Fraud ≠ Credit Risk"].map((t) => (
            <span key={t} className="chip border-white/20 bg-white/5 text-white/85">{t}</span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4">
        <Kpi s={giniS} label="Risk ranking power" metric={useLive ? "Gini · filtered" : "OOT Gini"} value={f2(m.gini, 3)} note={useLive ? `on ${scope}` : `${m.gini >= metrics.scorecard.gini ? "▲" : "▼"} ${f2(Math.abs(metrics.gini_lift), 3)} vs simple scorecard`} />
        <Kpi s={ksS} label="Separation & accuracy" metric={ch ? "KS · Brier" : "KS"} value={ch ? `${f2(m.ks, 2)} · ${f2(useLive ? live.brier : ch.oot.brier, 3)}` : f2(m.ks, 3)} note={`AUC ${f2(m.auc, 3)} on ${scope}`} />
        <Kpi s={airS} label={useLive ? "Fairness in view" : `Fairness across ${nM} markets`} metric="Approval parity (AIR)" value={p ? `${f2(p.adverse_impact_ratio, 2)}×` : "n/a"} note={p ? `${p.four_fifths_pass ? "Passes" : "Fails"} four-fifths rule · lowest ${p.lowest_market}` : "Select 2+ markets to measure parity"} />
        <Kpi s={psiS} label="Drift & calibration" metric={ch ? `PSI · ${ch.status}` : "Score PSI"} value={f2(metrics.score_psi, 3)} note={ch ? `${calOk ? "Calibrated" : "Recalibration triggered"}: ECE ${f2(ch.oot.ece * 100, 2)} pts, slope ${f2(ch.oot.slope, 2)}` : psiS === "good" ? "Stable" : "Drifting"} />
      </div>
    </header>
  );
}

function Kpi({ s, label, metric, value, note }) {
  const r = RAG[s];
  return (
    <div className={`relative border-hair px-6 py-4 sm:px-8 [&:not(:first-child)]:border-l max-lg:[&:nth-child(3)]:border-l-0 max-lg:[&:nth-child(n+3)]:border-t`}>
      <span className={`absolute inset-x-0 top-0 h-[3px] ${r.bar}`} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-semibold text-ink">{label}</span>
        <span className={`chip px-2 py-0 text-[10px] ${r.pill}`}>{r.label}</span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={`num text-[28px] font-semibold leading-none ${r.text}`}>{value}</span>
        <span className="text-[11px] text-mute">{metric}</span>
      </div>
      <div className="mt-1.5 text-[11.5px] text-slate2">{note}</div>
    </div>
  );
}

// ------------------------------------------------------------ executive insights
function ExecSummary({ data }) {
  const { metrics, fairness, model_card: mc, meta } = data;
  const by = Object.fromEntries(fairness.by_market.map((m) => [m.market, m]));
  const p = fairness.parity;
  const sorted = [...fairness.by_market].sort((a, b) => b.observed_default_rate - a.observed_default_rate);
  const hiM = sorted[0], loM = sorted[sorted.length - 1];
  const spread = hiM && loM && loM.observed_default_rate ? hiM.observed_default_rate / loM.observed_default_rate : null;
  const ch = data.calibration_health, fr = data.fraud;
  const regime = ch?.regime_shift ?? [];
  const biggest = [...regime].sort((a, b) => (b.cpi_train - b.cpi_now) - (a.cpi_train - a.cpi_now))[0];
  const items = [
    {
      s: rag(metrics.lightgbm.gini, (v) => v >= 0.4, (v) => v >= 0.3),
      kpi: f2(metrics.lightgbm.gini, 2), unit: "Gini",
      head: "The model ranks risk well on unseen loans",
      sowhat: `Strong enough to set limits and price risk; it beats a simple scorecard by ${f2(metrics.gini_lift, 3)} Gini.`,
      act: "Approve for pilot on real data.",
    },
    spread && {
      s: spread >= 2 ? "bad" : spread >= 1.3 ? "watch" : "good",
      kpi: `${f2(spread, 1)}×`, unit: `${hiM.market} vs ${loM.market} defaults`,
      head: `${hiM.market}'s book carries the most stress`,
      sowhat: `Defaults run at ${pct(hiM.observed_default_rate)} in ${hiM.market} vs ${pct(loM.observed_default_rate)} in ${loM.market}, largely from the 2022–24 inflation shock in the training window.`,
      act: `Keep the inflation haircut; review ${hiM.market} limits monthly.`,
    },
    ch && {
      s: ch.status === "Calibrated" ? (biggest && biggest.cpi_train - biggest.cpi_now > 10 ? "watch" : "good") : "bad",
      kpi: f2(ch.oot.brier, 4), unit: `Brier · ${ch.status}`,
      head: ch.status === "Calibrated" ? "PDs match real default rates today, but the macro regime has moved" : "Predicted PDs have drifted from reality",
      sowhat: biggest ? `${biggest.market}'s CPI averaged ${f2(biggest.cpi_train, 1)}% in training vs ${f2(biggest.cpi_now, 1)}% now (${data.markets?.[biggest.market]?.cpi_now_source}). AUC would not show this; calibration does.` : "AUC ranks borrowers; calibration checks the PDs used for pricing.",
      act: "Re-check calibration monthly; recalibrate when new outcomes land.",
    },
    fr && {
      s: fr.flagged_with_low_credit_pd > 0.25 ? "watch" : "good",
      kpi: pct(fr.flagged_fpd_rate, 0), unit: "FPD in fraud-flagged queue",
      head: "Fraud is caught by its own model, not by credit risk",
      sowhat: `The top ${pct(fr.review_share, 0)} of fraud scores default on the first payment ${f2(fr.flagged_fpd_rate / fr.fpd_rate, 0)}× more often; ${pct(fr.flagged_with_low_credit_pd, 0)} of them look safe to the credit model.`,
      act: "Route the flagged queue to fraud operations before disbursement.",
    },
    p && {
      s: rag(p.adverse_impact_ratio, (v) => v >= 0.9, (v) => v >= 0.8),
      kpi: `${f2(p.adverse_impact_ratio, 2)}×`, unit: "approval parity",
      head: p.four_fifths_pass ? "Approvals are fair across markets" : "Approval gap breaches the fairness test",
      sowhat: `${p.lowest_market} approvals are ${pct(p.adverse_impact_ratio, 0)} of ${p.highest_market}'s; country is not a model input and the gap tracks observed risk.`,
      act: "Human review for declines near the cut-off.",
    },
    {
      s: mc.oot_share_requests_over_cap > 0.5 ? "watch" : "good",
      kpi: pct(mc.oot_share_requests_over_cap, 0), unit: "requests trimmed",
      head: "The affordability cap is protective but tight",
      sowhat: "Most requests are cut to a safer amount. This prevents over-indebtedness but may leave growth on the table.",
      act: "Tune limit multipliers with Portfolio Strategy.",
    },
    {
      s: rag(metrics.score_psi, (v) => v < 0.1, (v) => v < 0.25),
      kpi: f2(metrics.score_psi, 3), unit: "score PSI",
      head: "The score is stable over time",
      sowhat: "Applicant mix in the latest period looks like the training period, so scores remain reliable.",
      act: "Monitor monthly; alert at 0.10.",
    },
    {
      s: meta.is_synthetic ? "bad" : "good",
      kpi: meta.is_synthetic ? "Synthetic" : "Real", unit: "training data",
      head: meta.is_synthetic ? "Not yet trained on real borrowers" : "Trained on real lending data",
      sowhat: meta.is_synthetic ? "Results show the method, not JUMO's real numbers." : "Metrics reflect real repayment behaviour.",
      act: meta.is_synthetic ? "Retrain on Zindi / JUMO data before any decision." : "Proceed to shadow-mode pilot.",
    },
  ].filter(Boolean);
  const count = (k) => items.filter((i) => i.s === k).length;
  return (
    <section className="card mt-5">
      <div className="card-h flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="card-t">Executive summary</div>
          <h2 className="action">{["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"][items.length] ?? items.length} things leadership needs to know: green is on track, amber needs watching, red needs action.</h2>
        </div>
        <div className="flex gap-1.5">
          {["good", "watch", "bad"].map((k) => <span key={k} className={`chip ${RAG[k].pill}`}><span className="num font-semibold">{count(k)}</span> {RAG[k].label}</span>)}
        </div>
      </div>
      <div className={`grid gap-px bg-hair sm:grid-cols-2 ${items.length % 4 === 0 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        {items.map((i) => {
          const r = RAG[i.s];
          return (
            <article key={i.head} className="relative bg-white px-5 py-4">
              <span className={`absolute inset-y-0 left-0 w-[4px] ${r.bar}`} />
              <div className="flex items-center justify-between gap-2">
                <span className={`chip px-2 py-0 text-[10px] ${r.pill}`}>{r.arrow} {r.label}</span>
                <span className="text-[11px] text-mute">{i.unit}</span>
              </div>
              <div className="mt-2 flex items-baseline gap-3">
                <span className={`num text-[26px] font-semibold leading-none ${r.text}`}>{i.kpi}</span>
              </div>
              <h3 className="mt-2 text-[14.5px] font-semibold leading-snug text-ink">{i.head}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-slate2">{i.sowhat}</p>
              <p className="mt-2 text-[12px] font-medium text-navy"><span className="text-mute">Next step: </span>{i.act}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// collapsible band for detail an executive can open on demand
function Fold({ id, n, title, summary, children, open = false }) {
  return (
    <details id={id} className="group mt-8 scroll-mt-16" open={open}>
      <summary className="band-label mb-3 cursor-pointer select-none items-center hover:text-ink">
        <span>{n}</span><span>{title}</span>
        <span className="ml-auto flex items-center gap-2 text-[11px] font-medium normal-case tracking-normal text-mute">
          {summary}
          <span className="inline-block rounded-md border border-hair bg-white px-2 py-0.5 text-navy transition-transform group-open:rotate-180">⌄</span>
        </span>
      </summary>
      {children}
    </details>
  );
}

// =================================================================== BAND 2 · left
function Inspector({ data, lane, setLane, laneBorrowers, selId, setSelId, base, result, baseline, feats, overrides, setOverrides, changed }) {
  const cur = base.currency;
  const gap = result.limit - base.requested_amount;
  const action = result.segment === "Decline / High Risk"
    ? `PD of ${pct(result.pd)} puts ${base.id} past the decline line, so the safe cap is zero and the case goes to human review`
    : gap >= 0
      ? `${base.id}'s ${money(cur, base.requested_amount)} request fits inside the safe cap with ${money(cur, gap)} to spare`
      : `The safe cap holds ${base.id} at ${money(cur, result.limit)}, ${money(cur, -gap)} below the ${money(cur, base.requested_amount)} requested`;
  return (
    <section className="card">
      <div className="card-h">
        <div className="card-t">Customer &amp; affordability inspector</div>
        <h2 className="action">{action}.</h2>
      </div>
      <div className="space-y-5 px-6 py-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex w-full flex-wrap gap-1 rounded-lg border border-hair bg-canvas p-1" role="tablist" aria-label="Market">
            {data.meta.markets.map((mk) => (
              <button key={mk} role="tab" aria-selected={lane === mk} onClick={() => setLane(mk)} title={`${mk} · ${data.markets?.[mk]?.partner ?? ""}`}
                className={`rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors ${lane === mk ? "bg-navy text-white" : "text-slate2 hover:bg-white hover:text-ink"}`}>
                <span className="num mr-1 text-[10px] opacity-70">{data.markets?.[mk]?.code}</span>{mk}
              </button>
            ))}
          </div>
          <select value={selId} onChange={(e) => setSelId(e.target.value)} aria-label="Borrower"
            className="min-w-0 flex-1 rounded-lg border border-hair bg-white px-3 py-2 text-[13px] font-medium focus:border-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-100">
            {laneBorrowers.map((b) => (
              <option key={b.id} value={b.id}>{b.id} · {b.segment} · PD {pct(b.pd)}</option>
            ))}
          </select>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-y border-hair py-3 text-[12px] sm:grid-cols-4">
          {[
            ["Channel", base.partner ?? base.channel],
            ["Requested", money(cur, base.requested_amount)],
            ["Demonstrated capacity", `${money(cur, base.capacity)}${base.capacity_observed ? "" : " · starter"}`],
            ["Observed outcome", base.observed_default ? "Defaulted" : "Repaid"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-slate2">{k}</dt>
              <dd className={`${/\d/.test(v) ? "num" : ""} font-semibold ${k === "Observed outcome" ? (base.observed_default ? "text-crimson" : "text-good") : "text-ink"}`}>{v}</dd>
            </div>
          ))}
        </dl>

        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-hair bg-hair sm:grid-cols-3">
          <Metric label="Probability of default" value={pct(result.pd)} delta={changed ? (result.pd - baseline.pd) * 100 : null} unit=" pts" worseIfUp />
          <div className="bg-white p-3.5">
            <div className="kpi-l">Risk tier</div>
            <div className="mt-1.5"><span className={`chip text-[12px] font-semibold ${SEG[result.segment].cls}`}>{result.segment}</span></div>
            <div className="mt-1 text-[11px] text-slate2">Grade {result.tier.tier} · {result.tier.decision}</div>
          </div>
          <Metric label="Safe credit limit" value={money(cur, result.limit)} delta={changed ? result.limit - baseline.limit : null} unit="" />
        </div>

        <CapCallout base={base} result={result} policy={data.policy} feats={feats} />
        {result.fraud != null && (
          <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-[12px] ${result.fraudFlag ? "border-rose-200 bg-rose-50" : "border-hair bg-canvas"}`}>
            <span><b className="font-semibold text-ink">Fraud screen (separate model):</b> <span className="num">{pct(result.fraud)}</span> first-payment-default risk from SIM, top-up and network signals</span>
            <span className={`chip ${result.fraudFlag ? "border-rose-300 bg-white text-crimson" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{result.fraudFlag ? "Refer to fraud ops · does not change credit score" : "Clear"}</span>
          </div>
        )}

        <div>
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-ink">What-if sensitivity</h3>
            <button onClick={() => setOverrides({})} disabled={!changed}
              className="rounded-md px-2 py-1 text-[12px] font-semibold text-navy hover:bg-jlav/20 disabled:text-slate-300">Reset to observed</button>
          </div>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {SLIDERS.filter((s) => data.model.feature_order.includes(s.key)).map((s) => (
              <Slider key={s.key} s={s} value={feats[s.key]} observed={base.features[s.key]}
                onChange={(v) => setOverrides((o) => ({ ...o, [s.key]: v }))} />
            ))}
          </div>
          <p className="src mt-3">Monotone constraints guarantee the direction: more stretch or inflation can never lower PD; more tenure or velocity can never raise it.</p>
        </div>
      </div>
    </section>
  );
}

function Metric({ label, value, delta, unit, worseIfUp }) {
  const show = delta != null && Math.abs(delta) > 1e-9;
  const bad = worseIfUp ? delta > 0 : delta < 0;
  return (
    <div className="bg-white p-3.5">
      <div className="kpi-l">{label}</div>
      <div className="num mt-1 text-[22px] font-semibold text-ink">{value}</div>
      {show && (
        <div className={`num text-[11px] font-medium ${bad ? "text-crimson" : "text-brand-700"}`}>
          {delta > 0 ? "+" : ""}{unit === " pts" ? delta.toFixed(1) : Math.round(delta).toLocaleString()}{unit} vs observed
        </div>
      )}
    </div>
  );
}

function CapCallout({ base, result, policy, feats }) {
  const cur = base.currency;
  const max = Math.max(base.requested_amount, result.limit, base.capacity) * 1.12 || 1;
  const haircut = Math.min(policy.max_haircut, Math.max(0, (feats.macro_inflation ?? 0) - policy.inflation_neutral) * policy.haircut_per_point);
  const over = base.requested_amount > result.limit;
  return (
    <div className={`rounded-lg border-l-[3px] bg-canvas px-4 py-3 ${over ? "border-l-crimson" : "border-l-brand-700"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
        <span className="font-semibold text-ink">Safe Affordability Cap · reckless-lending guardrail (NCA s.81 / CBK)</span>
        <span className="num text-slate2">Expected loss {money(cur, result.expectedLoss)}</span>
      </div>
      <div className="relative mt-3 h-2.5 rounded-full bg-hair">
        <div className="absolute inset-y-0 left-0 rounded-full bg-brand-700" style={{ width: `${(result.limit / max) * 100}%` }} />
        {over && <div className="absolute inset-y-0 rounded-r-full bg-crimson/25" style={{ left: `${(result.limit / max) * 100}%`, width: `${((base.requested_amount - result.limit) / max) * 100}%` }} />}
        <div className="absolute -top-1 h-[18px] w-0.5 bg-ink" style={{ left: `${(base.requested_amount / max) * 100}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 text-[11.5px]">
        <span className="font-medium text-brand-700">■ Safe cap {money(cur, result.limit)}</span>
        <span className="text-ink">▮ Requested {money(cur, base.requested_amount)}</span>
        <span className={`font-semibold ${over ? "text-crimson" : "text-brand-700"}`}>
          {over ? `${money(cur, base.requested_amount - result.limit)} blocked as over-indebtedness risk` : "Within affordability"}
        </span>
      </div>
      <p className="src mt-1.5 num">cap = capacity × grade {result.tier.tier} multiplier {result.tier.multiplier}× × (1 − {pct(haircut, 0)} macro haircut) ÷ pricing</p>
    </div>
  );
}

function Slider({ s, value, observed, onChange }) {
  const missing = value == null || Number.isNaN(value);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-[12px]">
        <span className="font-medium text-ink">{s.label}</span>
        <span className="num shrink-0 font-semibold text-ink">
          {missing ? <span className="font-normal text-slate2">no history</span> : s.show(value)}
        </span>
      </div>
      <input type="range" className="mt-1 w-full" min={s.min} max={s.max} step={s.step} value={missing ? s.min : value}
        onChange={(e) => onChange(Number(e.target.value))} aria-label={s.label} />
      <div className="flex justify-between text-[10.5px] text-slate-400">
        <span>{s.hint}</span>
        {!missing && observed != null && Math.abs(value - observed) > 1e-9 && <span className="num">obs {s.show(observed)}</span>}
      </div>
    </div>
  );
}

// =================================================================== BAND 2 · right
function ShapPanel({ drivers, result, baseValue, base }) {
  const avgPd = sigmoid(baseValue);
  const above = result.pd > avgPd;
  const dir = above ? "above" : "below";
  // headline names the largest driver pushing in the SAME direction as the outcome
  const top = drivers.find((d) => (above ? d.shap > 0 : d.shap < 0)) ?? drivers[0];
  const counter = drivers.find((d) => (above ? d.shap < 0 : d.shap > 0) && Math.abs(d.shap) > Math.abs(top.shap));
  const action = `${top.label} is the biggest reason ${base.id}'s PD sits ${dir} the ${pct(avgPd)} portfolio average${counter ? `, despite ${counter.label.toLowerCase()} pulling the other way` : ""}`;
  const rows = drivers.map((d) => ({ ...d, v: Number(d.shap.toFixed(3)) })).reverse();
  const m = Math.max(0.05, ...rows.map((r) => Math.abs(r.v))) * 1.25;
  const valueLabel = ({ x, y, width, height, value }) => {
    const l = Math.min(x, x + width), r = Math.max(x, x + width);
    const neg = value < 0;
    return <text x={neg ? l - 4 : r + 4} y={y + height / 2} dy={3.5} textAnchor={neg ? "end" : "start"} fontSize={10.5} fill={C.slate} fontFamily="JetBrains Mono">{`${value > 0 ? "+" : ""}${value}`}</text>;
  };
  return (
    <div className="px-6 pb-4 pt-4">
      <div className="card-t">Local SHAP attribution · top 5 drivers</div>
      <h2 className="action">{action}.</h2>
      <div className="mt-1 flex gap-4 text-[11px] text-slate2">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: C.crimson }} />increases risk</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: C.emerald }} />reduces risk</span>
        <span className="num">exact TreeSHAP · log-odds</span>
      </div>
      <div className="mt-2 h-[220px]">
        <ResponsiveContainer>
          <BarChart data={rows} layout="vertical" margin={{ left: 4, right: 16, top: 4, bottom: 0 }}>
            <CartesianGrid horizontal={false} stroke="#F1F5F9" />
            <XAxis type="number" domain={[-m, m]} ticks={[-m, -m / 2, 0, m / 2, m]} tickFormatter={(v) => (v === 0 ? "0" : v.toFixed(2))} tick={{ fontSize: 10, fill: C.mute, fontFamily: "JetBrains Mono" }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="label" width={168} tick={{ fontSize: 12, fill: C.slate }} interval={0} axisLine={false} tickLine={false} />
            <ReferenceLine x={0} stroke={C.slate} />
            <Tooltip formatter={(v, _n, p) => [`${v > 0 ? "+" : ""}${v} log-odds`, `value ${p.payload.value == null ? "missing" : f2(p.payload.value)}`]} contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: C.hair }} />
            <Bar dataKey="v" barSize={14} radius={2} isAnimationActive={false}>
              {rows.map((r) => <Cell key={r.key} fill={r.v > 0 ? C.crimson : C.emerald} />)}
              <LabelList dataKey="v" content={valueLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function FairnessPanel({ fairness }) {
  const p = fairness.parity;
  const by = Object.fromEntries(fairness.by_market.map((m) => [m.market, m]));
  const rows = fairness.by_market.map((m) => ({
    market: m.market.replace("Côte d'Ivoire", "Côte d'Iv.").replace("South Africa", "S. Africa"),
    "Approval rate": +(m.approval_rate * 100).toFixed(1),
    "Default rate": +(m.observed_default_rate * 100).toFixed(1),
  }));
  const lo = p && by[p.lowest_market], hi = p && by[p.highest_market];
  const ratio = lo && hi && hi.observed_default_rate ? lo.observed_default_rate / hi.observed_default_rate : null;
  const action = p
    ? `Across ${fairness.by_market.length} markets, the lowest approval rate (${p.lowest_market}) is ${f2(p.adverse_impact_ratio, 2)}× the highest (${p.highest_market}), ${p.four_fifths_pass ? "inside" : "outside"} the four-fifths test${ratio && ratio > 1 ? `, tracking ${f2(ratio, 1)}× higher observed default` : ""}`
    : "Only one market has labelled outcomes, so parity cannot be measured yet";
  const worst = [...fairness.by_market].sort((a, b) => Math.abs(b.calibration_gap) - Math.abs(a.calibration_gap)).slice(0, 3);
  return (
    <div className="px-6 pb-5 pt-4">
      <div className="card-t">Cross-market fairness audit · out-of-time</div>
      <h2 className="action">{action}.</h2>
      <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="h-[210px]">
          <ResponsiveContainer>
            <BarChart data={rows} margin={{ left: -16, right: 4, top: 14 }} barGap={4}>
              <CartesianGrid vertical={false} stroke="#F1F5F9" />
              <XAxis dataKey="market" tick={{ fontSize: 9.5, fill: C.slate }} interval={0} angle={-30} textAnchor="end" height={44} axisLine={{ stroke: C.hair }} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: C.mute, fontFamily: "JetBrains Mono" }} unit="%" axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8, borderColor: C.hair }} />
              <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} iconType="square" />
              <Bar dataKey="Approval rate" fill="#000039" barSize={12} radius={[2, 2, 0, 0]} isAnimationActive={false}>
                
              </Bar>
              <Bar dataKey="Default rate" fill={C.crimson} barSize={12} radius={[2, 2, 0, 0]} isAnimationActive={false}>
                
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        <dl className="space-y-1.5 self-center text-[12px]">
          {p && <>
            <Row k="Adverse impact ratio" v={`${f2(p.adverse_impact_ratio, 3)}`} ok={p.four_fifths_pass} n="≥ 0.80 passes" />
            <Row k="Equal-opportunity gap" v={pct(p.equal_opportunity_gap)} ok={p.equal_opportunity_gap < 0.1} n="approval gap among repayers" />
          </>}
          {worst.map((m) => (
            <Row key={m.market} k={`${m.market} calibration gap`} v={`${m.calibration_gap > 0 ? "+" : ""}${pct(m.calibration_gap)}`} ok={Math.abs(m.calibration_gap) < 0.02} n={`AUC ${f2(m.auc, 3)}`} />
          ))}
        </dl>
      </div>
      <p className="src mt-2">Country is excluded from model inputs and audited after scoring. Macro inflation is a legitimate risk driver but also a market proxy, so it is disclosed for human review rather than hidden.</p>
    </div>
  );
}

function Row({ k, v, ok, n }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-hair pb-1.5 last:border-0">
      <div><dt className="font-medium text-ink">{k}</dt><dd className="text-[10.5px] text-slate2">{n}</dd></div>
      <span className={`num font-semibold ${ok ? "text-brand-700" : "text-amber2"}`}>{v} {ok ? "✓" : "!"}</span>
    </div>
  );
}

// =================================================================== BAND 3
function Copilot({ base, result, drivers, feats }) {
  const [state, setState] = useState({ status: "idle" });
  const key = `${base.id}|${result.pd.toFixed(6)}|${result.limit}`;
  // plain-English explanation appears automatically: instant deterministic draft, then the live AI version
  useEffect(() => {
    const { value } = sanitiseExplainInput(payload);
    if (value) setState({ status: "draft", ...templateExplanation(value), source: "template", reason: "Instant draft from the model's own numbers; live AI version loading…" });
    const t = setTimeout(() => generate(true), 900);
    return () => clearTimeout(t);
  }, [key]);
  const payload = {
    market: base.market,
    channel: base.channel,
    pd_percent: Number((result.pd * 100).toFixed(2)),
    risk_tier: result.segment,
    grade: result.tier.tier,
    safe_limit: result.limit,
    currency: base.currency,
    requested_amount: base.requested_amount,
    inflation: feats.macro_inflation ?? 0,
    shap_drivers: drivers.slice(0, 5).map((d) => ({ label: d.label, value: d.value ?? undefined, shap: Number(d.shap.toFixed(4)) })),
  };

  async function generate(auto = false) {
    if (!auto) setState({ status: "loading" });
    try {
      const r = await fetch("/api/explain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error(`endpoint HTTP ${r.status}`);
      setState({ status: "done", ...(await r.json()) });
    } catch (e) {
      const { value } = sanitiseExplainInput(payload);
      setState({ status: "done", ...templateExplanation(value), source: "template", reason: "Live AI unavailable here: showing the deterministic plain-English explanation built from the same numbers." });
    }
  }

  const live = state.source === "workers-ai";
  return (
    <section className="card">
      <div className="card-h flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="card-t">Why this decision, in plain English · {base.id}</div>
          <h2 className="action">AI explains the decision in everyday language but cannot change it: any figure the model did not supply is rejected.</h2>
        </div>
        <span className="chip border-emerald-200 bg-emerald-50 text-emerald-800">Grounded on Deterministic SHAP • Zero PII Passed to LLM</span>
      </div>
      <div className="px-6 py-5">
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={generate} disabled={state.status === "loading"}
            className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2.5 text-[13.5px] font-semibold text-white hover:bg-navy-2 disabled:opacity-60">
            {state.status === "loading" ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />Writing…</> : "Regenerate with live AI"}
          </button>
          {(state.status === "done" || state.status === "draft") && (
            <span className={`chip ${live ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-hair bg-canvas text-slate2"}`}>
              {live ? `Live Workers AI · ${String(state.model ?? "").split("/").pop()}${state.latency_ms ? ` · ${state.latency_ms} ms` : ""}` : "Deterministic template fallback"}
            </span>
          )}
          {state.reason && <span className="src">{state.reason}</span>}
        </div>
        <div className="num mt-3 rounded-lg bg-canvas px-3 py-2 text-[11px] leading-relaxed text-slate2">
          payload → market {payload.market} · channel {payload.channel} · pd_percent {payload.pd_percent} · risk_tier {payload.risk_tier} · safe_limit {payload.currency} {Math.round(payload.safe_limit).toLocaleString()} · shap_drivers [{payload.shap_drivers.map((d) => d.label).join(", ")}]
        </div>
        <div className="mt-4 grid gap-4 2xl:grid-cols-2">
          <Memo title="What we tell the customer" sub={`${base.market} credit & data-protection rules`} text={state.customer_notice} status={state.status} />
          <Memo title="What it means for the portfolio" sub="For JUMO Portfolio Strategy" text={state.portfolio_memo ?? state.risk_note} status={state.status} />
        </div>
      </div>
    </section>
  );
}

function Memo({ title, sub, text, status }) {
  return (
    <div className="rounded-lg border border-hair">
      <div className="flex items-baseline justify-between border-b border-hair px-4 py-2.5">
        <span className="text-[13px] font-semibold text-ink">{title}</span>
        <span className="text-[10.5px] text-slate2">{sub}</span>
      </div>
      <div className="min-h-[150px] px-4 py-3">
        {status === "loading" ? (
          <div className="space-y-2">{[90, 100, 80, 95, 60].map((w, i) => <div key={i} className="h-2.5 animate-pulse rounded bg-hair" style={{ width: `${w}%` }} />)}</div>
        ) : text ? (
          <p className="text-[13.5px] leading-relaxed text-ink">{text}</p>
        ) : (
          <p className="text-[12.5px] text-slate-400">Generate the briefing to draft this from the borrower's deterministic PD, tier, cap and SHAP drivers.</p>
        )}
      </div>
    </div>
  );
}

// =================================================================== appendix: governance
function Governance({ data, markets = [] }) {
  const { metrics, calibration, iv, meta, driver_share } = data;
  const vintage = markets.length ? data.vintage.filter((v) => markets.includes(v.market)) : data.vintage;
  const top2 = driver_share.slice(0, 2);
  const share2 = top2.reduce((s, d) => s + d.share, 0);
  const calib = calibration.map((c) => ({ decile: c.decile, Predicted: +(c.predicted * 100).toFixed(2), Observed: +(c.observed * 100).toFixed(2) }));
  const months = [...new Set(vintage.map((v) => v.vintage))].sort();
  const vin = months.map((m) => {
    const row = { vintage: m };
    for (const v of vintage.filter((x) => x.vintage === m && x.n >= 40)) row[v.market] = +(v.default_rate * 100).toFixed(2);
    return row;
  });
  const shareRows = driver_share.slice(0, 6).map((d) => ({ label: d.label, share: +(d.share * 100).toFixed(1) })).reverse();
  const cmp = [
    { model: "WoE scorecard", Gini: +metrics.scorecard.gini.toFixed(3), KS: +metrics.scorecard.ks.toFixed(3) },
    { model: "LightGBM", Gini: +metrics.lightgbm.gini.toFixed(3), KS: +metrics.lightgbm.ks.toFixed(3) },
  ];
  const axis = { fontSize: 10, fill: C.mute, fontFamily: "JetBrains Mono" };
  return (
    <section className="card mt-5">
      <div className="card-h">
        <div className="card-t">Model governance &amp; monitoring</div>
        <h2 className="action">{top2.map((d) => d.label).join(" and ")} drive {pct(share2, 0)} of risk separation; the challenger adds {f2(metrics.gini_lift, 3)} Gini over the scorecard with stable drift.</h2>
      </div>
      <div className="grid gap-6 px-6 py-5 md:grid-cols-2 xl:grid-cols-4">
        <Mini title="Share of risk separation" note="Mean |SHAP| across the out-of-time book.">
          <BarChart data={shareRows} layout="vertical" margin={{ left: 0, right: 34, top: 4 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="label" width={120} tick={{ fontSize: 10.5, fill: C.slate }} axisLine={false} tickLine={false} />
            <Bar dataKey="share" fill="#AD70D7" barSize={11} radius={2} isAnimationActive={false}>
              <LabelList dataKey="share" position="right" formatter={(v) => `${v}%`} style={{ fontSize: 10, fill: C.slate, fontFamily: "JetBrains Mono" }} />
            </Bar>
          </BarChart>
        </Mini>
        <Mini title="Champion vs challenger (OOT)" note="Interpretability vs lift on identical features.">
          <BarChart data={cmp} margin={{ left: -20, right: 4, top: 14 }}>
            <CartesianGrid vertical={false} stroke="#F1F5F9" />
            <XAxis dataKey="model" tick={{ fontSize: 10.5, fill: C.slate }} axisLine={{ stroke: C.hair }} tickLine={false} />
            <YAxis tick={axis} axisLine={false} tickLine={false} />
            <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} iconType="square" />
            <Bar dataKey="Gini" fill="#000039" barSize={22} isAnimationActive={false}><LabelList dataKey="Gini" position="top" style={{ fontSize: 10, fill: C.slate, fontFamily: "JetBrains Mono" }} /></Bar>
            <Bar dataKey="KS" fill={C.mute} barSize={22} isAnimationActive={false}><LabelList dataKey="KS" position="top" style={{ fontSize: 10, fill: C.slate, fontFamily: "JetBrains Mono" }} /></Bar>
          </BarChart>
        </Mini>
        <Mini title="Calibration by PD decile" note="Predicted vs observed default: PDs are usable for pricing and expected loss.">
          <ComposedChart data={calib} margin={{ left: -20, right: 4, top: 8 }}>
            <CartesianGrid vertical={false} stroke="#F1F5F9" />
            <XAxis dataKey="decile" tick={axis} axisLine={{ stroke: C.hair }} tickLine={false} />
            <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
            <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
            <Legend wrapperStyle={{ fontSize: 11 }} iconSize={8} />
            <Line dataKey="Predicted" stroke={C.emerald} strokeWidth={2} dot={false} isAnimationActive={false} />
            <Scatter dataKey="Observed" fill={C.crimson} isAnimationActive={false} />
          </ComposedChart>
        </Mini>
        <Mini title="Vintage default rate by market" note="High-inflation vintages (Ghana 2022–23, Zambia 2021) show as level shifts the model must absorb.">
          <LineChart data={vin} margin={{ left: -20, right: 4, top: 8 }}>
            <CartesianGrid vertical={false} stroke="#F1F5F9" />
            <XAxis dataKey="vintage" tick={{ ...axis, fontSize: 9 }} minTickGap={28} axisLine={{ stroke: C.hair }} tickLine={false} />
            <YAxis tick={axis} unit="%" axisLine={false} tickLine={false} />
            <Tooltip formatter={(v) => `${v}%`} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
            <Legend wrapperStyle={{ fontSize: 9.5 }} iconSize={7} />
            {meta.markets.filter((mk) => !markets.length || markets.includes(mk)).map((mk, i) => <Line key={mk} dataKey={mk} stroke={MCOL[i % MCOL.length]} strokeWidth={1.4} dot={false} connectNulls isAnimationActive={false} />)}
          </LineChart>
        </Mini>
      </div>
      <details className="border-t border-hair px-6 py-3 text-[12px]">
        <summary className="cursor-pointer font-semibold text-slate2">Information Value and feature drift table</summary>
        <table className="mt-2 w-full max-w-[640px] text-[12px]">
          <thead className="text-left text-slate2"><tr><th className="py-1 font-medium">Feature</th><th className="py-1 text-right font-medium">IV (dev)</th><th className="py-1 text-right font-medium">PSI (dev → OOT)</th></tr></thead>
          <tbody className="num">
            {iv.map((r) => {
              const ps = metrics.feature_psi.find((p) => p.feature === r.feature)?.psi;
              return (
                <tr key={r.feature} className="border-t border-hair" title={data.features.find((f) => f.name === r.feature)?.description}>
                  <td className="py-1 font-sans text-ink">{r.label}</td>
                  <td className={`py-1 text-right ${r.iv >= 0.1 ? "font-semibold text-brand-700" : "text-slate2"}`}>{f2(r.iv, 3)}</td>
                  <td className={`py-1 text-right ${ps > 0.25 ? "font-semibold text-crimson" : ps > 0.1 ? "text-amber2" : "text-slate2"}`}>{f2(ps, 3)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="src mt-2">Dev {meta.dev_window[0]} → {meta.dev_window[1]} · OOT {meta.oot_window[0]} → {meta.oot_window[1]}</p>
      </details>
    </section>
  );
}

function Mini({ title, note, children }) {
  return (
    <div>
      <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
      <p className="mb-2 min-h-[30px] text-[11px] leading-snug text-slate2">{note}</p>
      <div className="h-[190px]"><ResponsiveContainer>{children}</ResponsiveContainer></div>
    </div>
  );
}

function Footer({ data }) {
  const { meta } = data;
  return (
    <footer className="mt-8 border-t border-hair pt-4 text-[11px] leading-relaxed text-slate2">
      <ol className="list-decimal space-y-1 pl-4">
        <li><b className="font-semibold text-ink">Source:</b> {meta.is_synthetic
          ? `Synthetic ${meta.markets.length}-market loan book generated with the exact Zindi African Credit Scoring Challenge schema plus five telco / mobile-money signals; drop Train.csv into data/raw/ and re-run pipeline/train.py to switch to real data (telco signals drop out automatically if absent).`
          : "Zindi African Credit Scoring Challenge."} {meta.n_loans.toLocaleString()} loans, {meta.n_customers.toLocaleString()} customers. Partner and channel labels follow JUMO's publicly announced partnerships (see African market context). Training CPI: {meta.inflation_source}; current CPI from national statistics offices and BCEAO.</li>
        <li><b className="font-semibold text-ink">Methodology:</b> Point-in-time features (prior outcomes used only after their due date); out-of-time split (dev {meta.dev_window[0]} → {meta.dev_window[1]}, test {meta.oot_window[0]} → {meta.oot_window[1]}); LightGBM with monotone constraints vs WoE/IV logistic scorecard; exact TreeSHAP; PSI on score and features. The browser engine reproduces the Python model to floating-point precision.</li>
        <li><b className="font-semibold text-ink">Regulatory frame:</b> South Africa POPIA s.71 and NCA reckless-credit provisions; Kenya DPA 2019 s.35 and CBK DCP Regulations 2022; Ghana Act 843; Uganda DPPA 2019; Tanzania PDPA 2022; Zambia DPA 2021; Côte d'Ivoire Law 2013-450 and Benin Code du numérique under BCEAO. Every customer notice states the right to human review.</li>
        <li><b className="font-semibold text-ink">Fraud separation:</b> a second LightGBM model scores first-payment-default risk from SIM, top-up and network signals; confirmed fraud is excluded from credit-model training so fraud losses do not distort ability-to-pay PDs.</li>
        <li><b className="font-semibold text-ink">Responsible-AI boundary:</b> Cloudflare Workers AI receives only model outputs (no PII) and drafts language; a grounding check rejects any figure not in the payload, with a deterministic fallback.</li>
      </ol>
      <p className="mt-3">Prototype for discussion, not a production credit policy · Built {meta.generated_utc.slice(0, 10)} by <a href={CV} target="_blank" rel="noreferrer" className="font-semibold text-navy hover:underline">BryteSika Strategy AI · Bright C. Sikazwe</a> · <a href="https://github.com/brytesika-AI/Demo_Fintech_Credit_model_PoC" target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">Source</a></p>
    </footer>
  );
}
