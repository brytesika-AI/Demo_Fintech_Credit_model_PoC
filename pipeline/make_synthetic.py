"""
Generate a synthetic loan book in the Zindi "African Credit Scoring Challenge" schema,
extended to JUMO's eight live markets and five telco / mobile-money signals.

NOT real borrower data. It exists to exercise the code end to end; every number the
dashboard shows is labelled with its data source. Real Train.csv in data/raw/ takes priority.

Extra columns beyond the Zindi schema (absent in real Zindi data, so train.py drops them there):
  wallet_inflow_velocity_30d   inflow transactions into the mobile wallet in the 30 days before application
  airtime_topup_regularity     share of the last 12 weeks with at least one airtime top-up (0–1)
  p2p_network_entropy          Shannon entropy (bits) of P2P counterparties in the last 90 days
  sim_tenure_months            age of the SIM at application
  sim_swap_velocity_flag       1 = SIM swap in the last 14 days or an abnormal transaction burst
A small cohort of synthetic fraud actors (SIM farms / bot loops) borrows once and does not repay
(first-payment default), so fraud intent can be modelled separately from ability to pay.

Usage:  python pipeline/make_synthetic.py
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from markets import MARKETS

RNG = np.random.default_rng(42)
OUT = Path(__file__).resolve().parents[1] / "data" / "raw" / "synthetic_train.csv"
LOAN_TYPES = ["Type_1", "Type_2", "Type_4", "Type_5", "Type_7"]
START, END = pd.Timestamp("2021-01-01"), pd.Timestamp("2024-06-30")
FRAUD_SHARE = 0.025


def telco_signals(quality: float, fraud: bool) -> dict:
    if fraud:  # SIM farm / bot loop: new SIMs, recent swaps, bursty circular flows
        return dict(
            wallet_inflow_velocity_30d=float(RNG.poisson(28)),           # abnormal burst
            airtime_topup_regularity=float(np.clip(RNG.beta(1.2, 6), 0, 1)),
            p2p_network_entropy=float(np.clip(RNG.normal(0.6, 0.3), 0, 5)),  # few, circular counterparties
            sim_tenure_months=float(max(0, RNG.poisson(2))),
            sim_swap_velocity_flag=int(RNG.random() < 0.7),
        )
    return dict(
        wallet_inflow_velocity_30d=float(RNG.poisson(np.clip(7 + 3.0 * quality, 0.5, 25))),
        airtime_topup_regularity=float(np.clip(RNG.beta(max(0.5, 3 + 1.5 * quality), 2.5), 0, 1)),
        p2p_network_entropy=float(np.clip(RNG.normal(2.4 + 0.45 * quality, 0.6), 0, 5)),
        sim_tenure_months=float(np.clip(RNG.gamma(2.2, max(3.0, 14 + 6 * quality)), 1, 180)),
        sim_swap_velocity_flag=int(RNG.random() < 0.025),
    )


def simulate(n_customers: int = 12000) -> pd.DataFrame:
    names = list(MARKETS)
    p = np.array([MARKETS[m]["share"] for m in names]); p = p / p.sum()
    rows, loan_id = [], 100000
    for cid in range(n_customers):
        country = names[RNG.choice(len(names), p=p)]
        m = MARKETS[country]
        fraud = RNG.random() < FRAUD_SHARE
        quality = RNG.normal(0, 1)
        capacity = np.exp(m["log_amt"] + 0.35 * quality + RNG.normal(0, 0.3))
        lender = int(RNG.integers(1000, 300000)) % 7 + 1000 * (names.index(country) + 1)
        loan_type = str(RNG.choice(LOAN_TYPES, p=[0.55, 0.2, 0.1, 0.1, 0.05]))
        t = START + pd.Timedelta(days=int(RNG.integers(0, (END - START).days - 60)))
        n_loans = 1 if fraud else 1 + RNG.poisson(np.clip(3 + 1.5 * quality, 0.3, 9))
        amount = capacity * (RNG.uniform(0.9, 1.4) if fraud else RNG.uniform(0.4, 0.8))
        defaulted_before, streak = 0, 0
        sim = telco_signals(quality, fraud)
        for k in range(n_loans):
            if t > END:
                break
            duration = int(RNG.choice([7, 14, 30, 30, 60, 90]))
            pricing = 1 + {7: 0.06, 14: 0.09, 30: 0.15, 60: 0.24, 90: 0.33}[duration] * RNG.uniform(0.85, 1.15)
            repay = amount * pricing
            infl = m["cpi_history"][t.year]
            lender_share = float(np.clip(RNG.normal(0.3, 0.12), 0.05, 0.9))
            # signals drift a little between applications (SIM ages, behaviour changes)
            sig = dict(sim)
            if k:
                sig["sim_tenure_months"] = sim["sim_tenure_months"] + (t - START).days / 30 % 6
                sig["wallet_inflow_velocity_30d"] = float(max(0, sim["wallet_inflow_velocity_30d"] + RNG.normal(0, 1.5)))
                sig["sim_swap_velocity_flag"] = int(RNG.random() < 0.02)
            stretch = repay / capacity
            logit = (
                -4.1 - 0.85 * quality
                + 1.6 * max(stretch - 0.9, 0)
                - 0.18 * min(streak, 8)
                + 0.045 * max(infl - 6, 0)
                + 1.1 * defaulted_before
                + 0.004 * duration
                - 0.35 * sig["airtime_topup_regularity"]
                - 0.012 * min(sig["sim_tenure_months"], 60)
                + 0.9 * sig["sim_swap_velocity_flag"]
                + RNG.normal(0, 0.5)
            )
            pd_true = 1 / (1 + np.exp(-logit))
            if fraud:
                pd_true = 0.85  # intent not to repay: first-payment default
            target = int(RNG.random() < pd_true)
            rows.append(dict(
                ID=f"ID_{cid}{loan_id}", customer_id=cid, country_id=country, tbl_loan_id=loan_id,
                lender_id=lender, loan_type=loan_type,
                Total_Amount=round(amount, 0), Total_Amount_to_Repay=round(repay, 0),
                disbursement_date=t.date().isoformat(), due_date=(t + pd.Timedelta(days=duration)).date().isoformat(),
                duration=duration, New_versus_Repeat="New Loan" if k == 0 else "Repeat Loan",
                Amount_Funded_By_Lender=round(amount * lender_share, 0), Lender_portion_Funded=round(lender_share, 4),
                Lender_portion_to_be_repaid=round(repay * lender_share, 0), target=target,
                **{kk: round(v, 4) if isinstance(v, float) else v for kk, v in sig.items()},
                synthetic_fraud_actor=int(fraud),
            ))
            loan_id += 1
            if target:
                defaulted_before, streak = 1, 0
                amount *= RNG.uniform(0.5, 0.8)
                gap = RNG.integers(60, 240)
            else:
                streak += 1
                amount *= RNG.uniform(1.0, 1.35)
                gap = RNG.integers(2, 45)
            t = t + pd.Timedelta(days=int(duration + gap))
    return pd.DataFrame(rows)


if __name__ == "__main__":
    df = simulate()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(OUT, index=False)
    print(f"wrote {len(df):,} loans for {df.customer_id.nunique():,} customers -> {OUT}")
    print(df.groupby("country_id").agg(loans=("target", "size"), default=("target", "mean")).round(3))
    first = df[df.New_versus_Repeat == "New Loan"]
    print("FPD rate (first loans):", round(first.target.mean(), 4), "| fraud actors:", int(df.synthetic_fraud_actor.sum()))
