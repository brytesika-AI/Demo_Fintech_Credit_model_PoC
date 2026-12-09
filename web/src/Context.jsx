import React from "react";

// Band 05: how each design choice answers a real feature of African digital lending.
// Facts are sourced (see the small source line on each card) and kept to what is verifiable.
export default function Context({ data }) {
  const mc = data.model_card;
  const cards = [
    {
      title: "The wallet is the credit file",
      context: "Most borrowers are unbanked or thin-file. Loans are disbursed to a mobile-money wallet and repaid by automatic wallet deduction, so repayment behaviour is the richest signal available.",
      design: "Repayment features come from the loan book itself, joined by five telco signals (wallet inflow velocity, airtime top-up regularity, P2P network diversity, SIM tenure, SIM-swap flag), each with a monotone direction: affordability against the largest amount already repaid, on-time repeat streak, cycling velocity. New customers enter a Thin-File Growth tier with a small starter limit that grows with each on-time repayment.",
      src: "JUMO partner announcements: KopaCash on Airtel Money (Kenya), MTN MoMo (Ghana, Uganda, Zambia, Côte d'Ivoire, Benin)",
    },
    {
      title: "Nano-loans, short tenors",
      context: "Digital micro-loans run for days or weeks rather than months, and customers borrow repeatedly.",
      design: "Tenors of 7–90 days are modelled directly, velocity is measured in completed cycles per 30 days, and a prior loan's outcome is used only once its due date has passed, so fast repeat borrowing cannot leak future information.",
      src: "Zindi African Credit Scoring schema (duration, New_versus_Repeat)",
    },
    {
      title: "Macro shocks are real",
      context: `Ghana's headline inflation peaked at 54.1% in December 2022 and fell to 23.2% a year later. A model trained in calm years can misprice a shock year badly.`,
      design: `Market CPI is a model feature with a monotone constraint, an inflation haircut cuts the safe limit above ${data.policy.inflation_neutral}% CPI, a Macro-Stressed tier flags affected borrowers, and the stress test re-scores the book for any CPI path. Annual CPI comes from Zindi's economic_indicators.csv when present (an approximate built-in table otherwise).`,
      src: "Ghana Statistical Service; Bank of Ghana",
    },
    {
      title: "Regulators acted on predatory digital lending",
      context: "Kenya's CBK Digital Credit Providers Regulations (operational March 2022) license digital lenders in response to high costs, unethical debt collection and abuse of personal data.",
      design: "Every decision comes with a plain-language reason and the right to human review; high-risk applicants are declined and referred to a person rather than pushed a smaller, costlier loan; the affordability cap blocks over-indebtedness before it happens.",
      src: "Central Bank of Kenya, DCP Regulations 2022 (L.N. 46)",
    },
    {
      title: "Bureau listing is a blunt instrument",
      context: "Kenya bars negative credit-bureau listing for balances of KES 1,000 or less. Before the rule, 13 million of 42 million blacklisted records were for amounts under KES 1,000.",
      design: "The score works without bureau data. A past default counts against a borrower, but a rebuilt repeat streak earns trust back, so a small default does not become permanent exclusion. Customer notices never threaten listing.",
      src: "CBK CRB Regulations 2020; CBK DCP Regulations 2022",
    },
    {
      title: "Eight markets, seven currencies",
      context: "ZAR, KES, GHS, UGX, TZS, ZMW and the CFA franc (XOF, shared by Côte d'Ivoire and Benin) differ in price level by up to 1,000×; raw amounts are not comparable across borders.",
      design: "Loan size is normalised within each market, currency totals are never summed across markets, country is excluded from inputs, and fairness and calibration are audited per market (adverse impact ratio across all 8, equal-opportunity gap).",
      src: "Pipeline design; see Responsible-AI checks (band 04)",
    },
    {
      title: "A patchwork of data-protection law",
      context: "POPIA s.71 (South Africa), Kenya DPA s.35, Ghana Act 843, Uganda DPPA 2019, Tanzania PDPA 2022, Zambia DPA 2021, Côte d'Ivoire Law 2013-450 and Benin's Code du numérique each give people rights over personal data and automated decisions.",
      design: "The language model receives no personal data (only scores and whitelisted labels), each notice names the borrower's own market's law, and processing runs at Cloudflare's edge without storing applicant records.",
      src: "National data-protection statutes as listed",
    },
    {
      title: "SIM swaps and bot farms",
      context: "Mobile-money fraud often uses freshly swapped or newly registered SIMs and scripted (bot) applications that take one loan and never repay: a first-payment default, not a credit failure.",
      design: "A separate fraud model scores first-payment-default risk from SIM tenure, SIM-swap and burst flags, top-up regularity and P2P network diversity. A monthly SIM-farm monitor alerts at 3σ. Fraud cases go to fraud operations, and confirmed fraud is excluded from credit training.",
      src: "Telco fraud-ops practice; see Credit vs Fraud card (band 04)",
    },
    {
      title: "Low-end devices, patchy data",
      context: "Many users are on entry-level Android phones and expensive or intermittent mobile data.",
      design: "The app is a light installable web app (no app-store download), works offline after first load, and scores what-if scenarios on the device with no server round-trip.",
      src: "This app: PWA + in-browser LightGBM engine",
    },
  ];

  const mk = data.markets ?? {};
  const names = data.meta.markets.filter((m) => mk[m]);
  return (
    <section className="card">
      {names.length > 0 && (
        <div className="border-b border-hair">
          <div className="card-h">
            <div className="card-t">Market footprint · verified {names.length}-market registry</div>
            <h2 className="action">The book spans {names.length} markets on {new Set(names.map((n) => mk[n].currency)).size} currencies, and today's inflation sits far below the 2022–24 shock the model was trained through.</h2>
          </div>
          <div className="overflow-x-auto px-6 pb-4">
            <table className="w-full min-w-[860px] text-[12px]">
              <thead className="text-left text-[11px] uppercase tracking-[0.05em] text-slate2">
                <tr className="border-b border-hair">
                  {["Market", "Partner / channel", "Regulator", "Privacy law", "Starter limit", "CPI now", "Training CPI 2021–24"].map((h) => <th key={h} className="py-2 pr-3 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {names.map((n) => {
                  const m = mk[n];
                  const hist = Object.values(m.cpi_history ?? {});
                  const peak = hist.length ? Math.max(...hist) : null;
                  return (
                    <tr key={n} className="border-b border-hair align-top last:border-0">
                      <td className="py-2 pr-3 font-semibold text-ink"><span className="num mr-1.5 text-[10px] text-mute">{m.code}</span>{n}</td>
                      <td className="py-2 pr-3 text-ink">{m.partner}<div className="text-[10.5px] text-slate2">{m.channel}</div></td>
                      <td className="py-2 pr-3 text-slate2">{m.regulator}</td>
                      <td className="py-2 pr-3 text-slate2">{m.privacy}</td>
                      <td className="num py-2 pr-3 text-ink">{m.currency} {m.starter.toLocaleString("en-US")}{m.max_limit ? <div className="text-[10.5px] text-slate2">max {m.currency} {m.max_limit.toLocaleString("en-US")}</div> : null}</td>
                      <td className="num py-2 pr-3 font-semibold text-ink">{m.cpi_now}%<div className="font-sans text-[10.5px] font-normal text-slate2">{m.cpi_now_date} · {m.cpi_now_source}</div></td>
                      <td className="num py-2 text-slate2">{hist.map((v) => v.toFixed(1)).join(" · ")}{peak > 15 ? <span className="ml-1.5 chip border-amber-200 bg-amber-50 px-1.5 py-0 text-[10px] text-amber-800">peak {peak}%</span> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {(data.pipeline_markets ?? []).length > 0 && (
              <p className="src mt-2">Pipeline: {data.pipeline_markets.map((p) => `${p.market} (${p.currency}, ${p.partner}): ${p.status}`).join(" · ")}. Starter limits are illustrative policy settings, not published product terms; Nedbank Quick Loans' ZAR 50,000 maximum is a published product cap.</p>
            )}
          </div>
        </div>
      )}
      <div className="card-h">
        <div className="card-t">Built for African digital lending</div>
        <h2 className="action">Each design choice answers a specific feature of African mobile-money credit: thin files, nano-loans, inflation shocks, new digital-lending rules and multi-country data law.</h2>
      </div>
      <div className="grid gap-px bg-hair md:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <article key={c.title} className="flex flex-col bg-white px-5 py-4">
            <h3 className="text-[14px] font-semibold leading-snug text-ink">{c.title}</h3>
            <p className="mt-1.5 text-[12px] leading-relaxed text-slate2"><span className="font-semibold text-amber2">Context. </span>{c.context}</p>
            <p className="mt-1.5 text-[12px] leading-relaxed text-ink"><span className="font-semibold text-brand-700">Design response. </span>{c.design}</p>
            <p className="src mt-auto pt-2">{c.src}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
