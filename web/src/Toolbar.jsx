import React, { useEffect, useRef, useState } from "react";
import { scoreBorrower } from "./lib/scoring.js";


function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const csvCell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

export function DownloadMenu({ data }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);


  const borrowersCsv = () => {
    const cols = ["id", "market", "channel", "currency", "requested_amount", "capacity", "pd", "risk_tier", "grade", "safe_limit", "challenger_pd_pytorch", "fraud_score_pytorch", "observed_default", ...data.model.feature_order];
    const rows = data.borrowers.map((b) => {
      const r = scoreBorrower(data, b.features, b.capacity, b.market);
      return [b.id, b.market, b.channel, b.currency, b.requested_amount, Math.round(b.capacity), r.pd.toFixed(4), r.segment, r.tier.tier, r.limit, r.challenger?.toFixed(4), r.fraud?.toFixed(4), b.observed_default, ...data.model.feature_order.map((f) => b.features[f])];
    });
    download("jumo-workbench-borrowers.csv", [cols, ...rows].map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv");
  };
  const metricsCsv = () => {
    const m = data.metrics, p = data.fairness.parity;
    const rows = [["metric", "value"], ["oot_gini", m.lightgbm.gini], ["oot_ks", m.lightgbm.ks], ["oot_auc", m.lightgbm.auc], ["scorecard_gini", m.scorecard.gini], ["gini_lift", m.gini_lift], ["score_psi", m.score_psi],
      ["adverse_impact_ratio", p?.adverse_impact_ratio], ["equal_opportunity_gap", p?.equal_opportunity_gap],
      ...data.fairness.by_market.flatMap((x) => [[`${x.market}_default_rate`, x.observed_default_rate], [`${x.market}_approval_rate`, x.approval_rate]]),
      ...m.feature_psi.map((x) => [`psi_${x.feature}`, x.psi]), ...data.driver_share.map((x) => [`shap_share_${x.feature}`, x.share])];
    download("jumo-workbench-metrics.csv", rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv");
  };
  const printPdf = () => {
    setOpen(false);
    setTimeout(() => window.print(), 100);
  };

  const items = [
    ["Executive report (PDF)", "All six workspaces: choose “Save as PDF”", printPdf],
    ["Borrower scores (CSV)", `${data.borrowers.length} borrowers: PD, tier, limit, challenger, fraud`, borrowersCsv],
    ["Model metrics (CSV)", "Gini, KS, PSI, fairness, driver shares", metricsCsv],
    ["Model card (Markdown)", "Models used and Responsible-AI statement", () => window.open("/MODEL_CARD.md", "_blank")],
    ["Full model data (JSON)", "Trees, metrics, policy: for analysts", () => window.open("/data/dashboard_data.json", "_blank")],
  ];

  return (
    <div className="relative shrink-0" ref={ref}>
      <button onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}
        className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full border border-hair bg-white px-3 py-1 text-[12px] font-semibold text-navy hover:border-navy">
        Download ▾
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[300px] overflow-hidden rounded-xl border border-hair bg-white shadow-xl">
          {items.map(([t, s, fn]) => (
            <button key={t} onClick={(e) => { e.stopPropagation(); setOpen(false); fn(); }} className="block w-full border-b border-hair px-4 py-2.5 text-left last:border-0 hover:bg-canvas">
              <div className="text-[12.5px] font-semibold text-ink">{t}</div>
              <div className="text-[11px] text-mute">{s}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
