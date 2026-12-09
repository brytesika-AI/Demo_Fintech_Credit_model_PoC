"""
Alternative-Data Credit & Responsible AI Workbench: offline training pipeline.

  python pipeline/train.py                 # uses data/raw/Train.csv if present, else synthetic
  python pipeline/train.py --data path.csv  # explicit file

What it does
  1. Loads a loan book in the Zindi African Credit Scoring schema.
  2. Builds point-in-time behavioural features. A prior loan's outcome is only
     used once its due date has passed, so nothing from the future leaks in.
  3. Out-of-time split: trains on the earliest 70% of disbursements and
     evaluates on the most recent 30%.
  4. Trains two models on identical features:
       - WoE/IV logistic scorecard (the interpretable regulatory baseline)
       - LightGBM with monotone constraints (the challenger)
  5. Reports OOT AUC/Gini/KS, PSI drift, calibration health (Brier, ECE, slope),
     vintage default rates, and an 8-market fairness audit (country is NOT a model input).
  5b. Trains a SEPARATE fraud model on first-payment default (FPD) from telco / wallet
     signals, so fraud intent is scored apart from credit ability-to-pay.
  6. Computes exact TreeSHAP per borrower plus a deterministic Safe
     Affordability Limit.
  7. Exports web/public/data/dashboard_data.json (including the model's trees,
     so the browser can re-score what-if scenarios with the same model).
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import shap
import warnings
warnings.filterwarnings("ignore", message=".*shap values output has changed.*")
from sklearn.linear_model import LogisticRegression

from markets import MARKETS, PIPELINE_MARKETS
import ml_stack as mls
from sklearn.metrics import roc_auc_score, roc_curve

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
OUT = ROOT / "web" / "public" / "data" / "dashboard_data.json"
SEED = 7

# ---------------------------------------------------------------- macro data
# Approximate annual CPI inflation (%), used only when the Zindi
# economic_indicators.csv is absent. Override by dropping that file in data/raw/.
FALLBACK_INFLATION = {m: v["cpi_history"] for m, v in MARKETS.items()}

FEATURES = [
    # name, label, monotone direction (+1 = higher value -> higher PD), description
    ("affordability_ratio", "Affordability Ratio", +1,
     "Amount to repay ÷ largest amount this customer has previously repaid. Above 1.0 means borrowing beyond demonstrated capacity."),
    ("repayment_velocity", "Repayment Velocity", -1,
     "Completed loan cycles per 90 days of tenure. Fast, regular cycling is a positive behavioural signal."),
    ("repeat_streak", "Repeat Streak", -1,
     "Consecutive loans repaid on time immediately before this one."),
    ("macro_inflation", "Macro Inflation Stress", +1,
     "Annual CPI inflation (%) in the borrower's market in the disbursement year."),
    ("prior_defaults", "Prior Defaults", +1,
     "Number of earlier loans that defaulted (only loans already past due date)."),
    ("pricing_ratio", "Pricing Ratio", 0,
     "Total amount to repay ÷ principal (cost of credit)."),
    ("duration", "Tenor (days)", 0, "Loan duration in days."),
    ("lender_portion_funded", "Lender Share Funded", 0,
     "Share of principal funded by the partner lender."),
    ("days_since_last_loan", "Days Since Last Loan", 0,
     "Gap between previous disbursement and this one."),
    ("loan_size_rel", "Relative Loan Size", 0,
     "log(principal ÷ market median principal). Normalised per market so currency scale cannot act as a country proxy."),
    # --- telco / mobile-money signals (measured at application; absent in real Zindi data)
    ("wallet_inflow_velocity_30d", "Wallet Inflow Velocity", -1,
     "Inflow transactions into the mobile wallet in the 30 days before application. Steady inflows signal cash-flow."),
    ("airtime_topup_regularity", "Airtime Top-up Regularity", -1,
     "Share of the last 12 weeks with at least one airtime top-up. A steady cadence signals stable income."),
    ("p2p_network_entropy", "P2P Network Diversity", -1,
     "Shannon entropy (bits) of P2P counterparties over 90 days. Diverse organic networks vs circular / bot loops."),
    ("sim_tenure_months", "SIM Tenure", -1,
     "Age of the SIM in months at application. Older SIMs are harder to fake."),
    ("sim_swap_velocity_flag", "SIM-Swap / Burst Flag", +1,
     "1 = SIM swap in the last 14 days or an abnormal transaction burst. A classic account-takeover / fraud signal."),
]
TELCO = ["wallet_inflow_velocity_30d", "airtime_topup_regularity", "p2p_network_entropy",
         "sim_tenure_months", "sim_swap_velocity_flag"]
FEAT = [f[0] for f in FEATURES]  # narrowed to available columns in main()

# Fraud model: first-payment default (FPD) on a customer's first loan, from identity / network signals.
FRAUD_FEATURES = [
    ("sim_swap_velocity_flag", +1), ("sim_tenure_months", -1), ("p2p_network_entropy", -1),
    ("airtime_topup_regularity", -1), ("wallet_inflow_velocity_30d", 0), ("loan_size_rel", 0),
]
FRAUD_REVIEW_SHARE = 0.05  # top 5% of fraud scores are referred to a fraud analyst

# --------------------------------------------------------------- credit policy
# Deterministic, documented, and identical in Python and in the browser.
POLICY = {
    "tiers": [  # upper PD bound (exclusive), tier, limit multiplier vs capacity, decision
        {"max_pd": 0.02, "tier": "A", "multiplier": 1.30, "decision": "Approve – grow limit"},
        {"max_pd": 0.05, "tier": "B", "multiplier": 1.10, "decision": "Approve"},
        {"max_pd": 0.10, "tier": "C", "multiplier": 0.90, "decision": "Approve – hold limit"},
        {"max_pd": 0.20, "tier": "D", "multiplier": 0.50, "decision": "Approve – reduced limit"},
        {"max_pd": 1.01, "tier": "E", "multiplier": 0.00, "decision": "Decline – refer for review"},
    ],
    "inflation_neutral": 6.0,       # % above which a stress haircut applies
    "haircut_per_point": 0.01,      # 1% of limit per inflation point above neutral
    "max_haircut": 0.35,
    "max_burden": 1.0,              # NCA/CBK guardrail: repayment ≤ 1.0× demonstrated capacity × tier multiplier
    "new_customer_capacity": {m: v["starter"] for m, v in MARKETS.items()},  # starter capacity, local currency
    "max_limit": {m: v["max_limit"] for m, v in MARKETS.items() if v.get("max_limit")},  # product caps (e.g. Nedbank Quick Loans ZAR 50,000)
    "lgd": 0.85,                    # unsecured digital micro-loan assumption for EL
    # Executive risk segments (deterministic, evaluated in order; identical in scoring.js)
    "segments": [
        {"name": "Decline / High Risk", "rule": "PD ≥ 20%", "action": "Decline; refer for human review"},
        {"name": "Macro-Stressed", "rule": "Market CPI ≥ 10%", "action": "Lend with inflation haircut; monitor vintage"},
        {"name": "Prime Repeat", "rule": "≥ 2 on-time repayments in a row and PD < 10%", "action": "Grow limit"},
        {"name": "Thin-File Growth", "rule": "Short or broken repayment history", "action": "Start small; grow with each on-time repayment"},
    ],
    "segment_thresholds": {"decline_pd": 0.20, "macro_cpi": 10.0, "prime_streak": 2, "prime_pd": 0.10},
}

# Distribution channel by market (verified partner products; see pipeline/markets.py).
CHANNELS = {m: v["channel"] for m, v in MARKETS.items()}


def segment_for(pd_: float, streak: float, inflation: float) -> str:
    th = POLICY["segment_thresholds"]
    if pd_ >= th["decline_pd"]:
        return "Decline / High Risk"
    if (inflation or 0) >= th["macro_cpi"]:
        return "Macro-Stressed"
    if (streak or 0) >= th["prime_streak"] and pd_ < th["prime_pd"]:
        return "Prime Repeat"
    return "Thin-File Growth"


def tier_for(pd_: float) -> dict:
    for t in POLICY["tiers"]:
        if pd_ < t["max_pd"]:
            return t
    return POLICY["tiers"][-1]


def safe_limit(pd_: float, capacity: float, inflation: float, pricing: float, market: str | None = None) -> float:
    """Largest principal the borrower can safely take: capacity-anchored, risk-scaled,
    macro-stressed, expressed as principal (repayment ÷ pricing), and capped by the product maximum."""
    t = tier_for(pd_)
    haircut = min(POLICY["max_haircut"],
                  max(0.0, inflation - POLICY["inflation_neutral"]) * POLICY["haircut_per_point"])
    max_repay = capacity * t["multiplier"] * POLICY["max_burden"] * (1 - haircut)
    limit = float(np.floor(max_repay / max(pricing, 1.0)))
    cap = POLICY["max_limit"].get(market) if market else None
    return float(min(limit, cap)) if cap else limit


# ------------------------------------------------------------------- loading
def load(path: Path | None) -> tuple[pd.DataFrame, str]:
    if path is None:
        real = RAW / "Train.csv"
        path = real if real.exists() else RAW / "synthetic_train.csv"
    if not path.exists():
        raise SystemExit(f"{path} not found – run pipeline/make_synthetic.py or add Train.csv")
    df = pd.read_csv(path)
    source = "synthetic" if "synthetic" in path.name.lower() else "zindi"
    need = {"customer_id", "country_id", "Total_Amount", "Total_Amount_to_Repay",
            "disbursement_date", "due_date", "duration", "target"}
    missing = need - set(df.columns)
    if missing:
        raise SystemExit(f"{path.name} is missing columns: {sorted(missing)}")
    df["disbursement_date"] = pd.to_datetime(df["disbursement_date"], errors="coerce")
    df["due_date"] = pd.to_datetime(df["due_date"], errors="coerce")
    df = df.dropna(subset=["disbursement_date", "due_date", "target"])
    df = df[df["Total_Amount"] > 0].copy()
    df["target"] = df["target"].astype(int)
    return df, f"{source}:{path.name}"


def load_inflation() -> dict:
    p = RAW / "economic_indicators.csv"
    if not p.exists():
        return FALLBACK_INFLATION
    eco = pd.read_csv(p)
    row = eco[eco["Indicator"].str.contains("Inflation, consumer prices", case=False, na=False)]
    out = {}
    for _, r in row.iterrows():
        out[r["Country"]] = {int(c[2:]): float(r[c]) for c in eco.columns
                             if c.startswith("YR") and pd.notna(r[c])}
    for k, v in FALLBACK_INFLATION.items():
        out.setdefault(k, v)
    return out


# --------------------------------------------------------- feature engineering
def build_features(df: pd.DataFrame, inflation: dict) -> pd.DataFrame:
    df = df.sort_values(["customer_id", "disbursement_date"]).reset_index(drop=True)
    cols = {k: np.full(len(df), np.nan) for k in
            ["affordability_ratio", "repayment_velocity", "repeat_streak", "prior_defaults",
             "days_since_last_loan", "capacity"]}

    for _, g in df.groupby("customer_id", sort=False):
        idx = g.index.to_numpy()
        disb = g["disbursement_date"].to_numpy()
        due = g["due_date"].to_numpy()
        tgt = g["target"].to_numpy()
        repay = g["Total_Amount_to_Repay"].to_numpy(dtype=float)
        for j, i in enumerate(idx):
            known = due[:j] < disb[j]                     # outcomes observable at decision time
            prior_t, prior_r = tgt[:j][known], repay[:j][known]
            good = prior_r[prior_t == 0]
            cap = good.max() if len(good) else np.nan
            cols["capacity"][i] = cap
            cols["affordability_ratio"][i] = repay[j] / cap if cap and cap > 0 else np.nan
            cols["prior_defaults"][i] = prior_t.sum()
            streak = 0
            for v in prior_t[::-1]:
                if v == 0:
                    streak += 1
                else:
                    break
            cols["repeat_streak"][i] = streak
            if j > 0:
                tenure = (disb[j] - disb[0]) / np.timedelta64(1, "D")
                cols["repayment_velocity"][i] = known.sum() / max(tenure, 30) * 90
                cols["days_since_last_loan"][i] = (disb[j] - disb[j - 1]) / np.timedelta64(1, "D")
            else:
                cols["repayment_velocity"][i] = 0.0

    for k, v in cols.items():
        df[k] = v
    df["pricing_ratio"] = df["Total_Amount_to_Repay"] / df["Total_Amount"]
    # Currency-neutral loan size: raw amounts are in KES/GHS, so an un-normalised
    # amount would silently encode the market (a proxy for a protected cohort).
    med = df.groupby("country_id")["Total_Amount"].transform("median")
    df["loan_size_rel"] = np.log(df["Total_Amount"] / med)
    df["lender_portion_funded"] = df.get("Lender_portion_Funded", np.nan)
    years = df["disbursement_date"].dt.year
    df["macro_inflation"] = [
        inflation.get(c, {}).get(y, np.nan) for c, y in zip(df["country_id"], years)
    ]
    # forward-fill a missing year with the latest known value for that market
    for c in df["country_id"].unique():
        latest = inflation.get(c, {})
        if latest:
            m = (df["country_id"] == c) & df["macro_inflation"].isna()
            df.loc[m, "macro_inflation"] = latest[max(latest)]
    return df


# ----------------------------------------------------------------- metrics
def ks_stat(y, p) -> float:
    fpr, tpr, _ = roc_curve(y, p)
    return float(np.max(tpr - fpr))


def gini(y, p) -> float:
    return float(2 * roc_auc_score(y, p) - 1)


def psi(expected: np.ndarray, actual: np.ndarray, bins: int = 10) -> float:
    e = expected[~np.isnan(expected)]
    a = actual[~np.isnan(actual)]
    if len(e) == 0 or len(a) == 0:
        return float("nan")
    edges = np.unique(np.quantile(e, np.linspace(0, 1, bins + 1)))
    if len(edges) < 3:
        return 0.0
    edges[0], edges[-1] = -np.inf, np.inf
    pe = np.histogram(e, edges)[0] / len(e)
    pa = np.histogram(a, edges)[0] / len(a)
    pe, pa = np.clip(pe, 1e-4, None), np.clip(pa, 1e-4, None)
    return float(np.sum((pa - pe) * np.log(pa / pe)))


def calibration_health(y: np.ndarray, p: np.ndarray) -> dict:
    """Brier score, expected calibration error over 10 deciles, and calibration slope/intercept
    (logistic regression of the outcome on logit(p)). Slope 1 and intercept 0 = perfectly calibrated."""
    p = np.clip(p, 1e-6, 1 - 1e-6)
    brier = float(np.mean((p - y) ** 2))
    q = pd.qcut(pd.Series(p).rank(method="first"), 10, labels=False)
    ece = float(sum(abs(p[q == k].mean() - y[q == k].mean()) * (q == k).mean() for k in range(10)))
    lg = np.log(p / (1 - p)).reshape(-1, 1)
    lr = LogisticRegression(C=1e6, max_iter=1000).fit(lg, y)
    return {"brier": brier, "brier_baseline": float(np.mean((y.mean() - y) ** 2)), "ece": ece,
            "slope": float(lr.coef_[0][0]), "intercept": float(lr.intercept_[0]),
            "mean_predicted": float(p.mean()), "observed_rate": float(y.mean())}


# ------------------------------------------------------------ WoE scorecard
def woe_bins(x: pd.Series, y: pd.Series, n_bins: int = 6):
    """Quantile bins + a dedicated 'missing' bin. Returns edges, woe map, IV."""
    xs = x.to_numpy(dtype=float)
    finite = xs[~np.isnan(xs)]
    uniq = np.unique(finite)
    if len(uniq) <= n_bins:      # low-cardinality (counts, flags): one bin per value
        edges = np.concatenate([[-np.inf], (uniq[:-1] + uniq[1:]) / 2, [np.inf]]) if len(uniq) > 1 else np.array([-np.inf, np.inf])
    else:
        edges = np.unique(np.quantile(finite, np.linspace(0, 1, n_bins + 1)))
        edges[0], edges[-1] = -np.inf, np.inf
    b = np.where(np.isnan(xs), -1, np.digitize(xs, edges[1:-1]) if len(edges) > 2 else 0)
    tot_bad, tot_good = y.sum(), (1 - y).sum()
    table, woe, iv = [], {}, 0.0
    for k in sorted(set(b)):
        m = b == k
        bad, good = y[m].sum() + 0.5, (1 - y[m]).sum() + 0.5
        dist_b, dist_g = bad / tot_bad, good / tot_good
        w = float(np.log(dist_g / dist_b))
        woe[k] = w
        iv += (dist_g - dist_b) * w
        label = "missing" if k == -1 else (f"[{edges[k]:.3g}, {edges[k+1]:.3g})" if len(edges) > 2 else "all")
        table.append({"bin": label, "count": int(m.sum()), "bad_rate": float(y[m].mean()), "woe": w})
    return edges, woe, float(iv), table


def woe_transform(x: pd.Series, edges, woe) -> np.ndarray:
    xs = x.to_numpy(dtype=float)
    b = np.where(np.isnan(xs), -1, np.digitize(xs, edges[1:-1]) if len(edges) > 2 else 0)
    return np.array([woe.get(k, 0.0) for k in b])


def iv_strength(iv: float) -> str:
    return ("Unpredictive" if iv < 0.02 else "Weak" if iv < 0.1 else
            "Medium" if iv < 0.3 else "Strong" if iv < 0.5 else "Suspicious (check leakage)")


# ------------------------------------------------------------- tree export
def export_trees(booster: lgb.Booster) -> list:
    """Compact, browser-friendly tree format. Each node:
    internal: [feature, threshold, default_left(0/1), left, right, cover]
    leaf:     [value, cover]   (stored in a separate array, referenced as -(k+1))"""
    dump = booster.dump_model()
    trees = []
    for t in dump["tree_info"]:
        nodes, leaves = [], []

        def walk(n):
            if "leaf_index" in n or "leaf_value" in n and "split_feature" not in n:
                leaves.append([n["leaf_value"], n.get("leaf_count", 0)])
                return -len(leaves)
            me = len(nodes)
            nodes.append(None)
            left = walk(n["left_child"])
            right = walk(n["right_child"])
            missing_left = 1 if n.get("default_left", True) else 0
            # LightGBM treats NaN as missing only when missing_type == "NaN";
            # with missing_type "None" NaN is converted to 0 before comparison.
            mtype = {"None": 0, "Zero": 1, "NaN": 2}[n.get("missing_type", "None")]
            nodes[me] = [n["split_feature"], n["threshold"], missing_left, left, right,
                         n["internal_count"], mtype]
            return me

        root = walk(t["tree_structure"])
        trees.append({"root": root, "nodes": nodes, "leaves": leaves})
    return trees


# ------------------------------------------------------------------- main
def train_lgbm(trn, val, dev, feats, mono, rounds=600):
    params = dict(objective="binary", learning_rate=0.05, num_leaves=15, min_child_samples=80,
                  feature_fraction=0.85, bagging_fraction=0.85, bagging_freq=1, lambda_l2=5.0,
                  monotone_constraints=mono, monotone_constraints_method="advanced",
                  seed=SEED, verbose=-1)
    dtrn = lgb.Dataset(trn[feats], trn["target_"], free_raw_data=False)
    dval = lgb.Dataset(val[feats], val["target_"], reference=dtrn)
    b = lgb.train(params, dtrn, num_boost_round=rounds, valid_sets=[dval],
                  callbacks=[lgb.early_stopping(50, verbose=False)])
    best = max(int(b.best_iteration), 10)
    return lgb.train(params, lgb.Dataset(dev[feats], dev["target_"]), num_boost_round=best), params, best


def main():
    global FEAT
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=None)
    ap.add_argument("--oot-share", type=float, default=0.30)
    args = ap.parse_args()

    df, source = load(args.data)
    inflation = load_inflation()
    df = build_features(df, inflation)
    # Telco / wallet signals exist only where the data carries them (not in real Zindi Train.csv)
    for c in TELCO:
        if c not in df.columns:
            df[c] = np.nan
    available = [f for f in FEAT if df[f].notna().any()]
    dropped = [f for f in FEAT if f not in available]
    FEAT = available
    feat_meta = [f for f in FEATURES if f[0] in FEAT]
    has_telco = all(c in FEAT for c in TELCO)
    print(f"[data] {source}: {len(df):,} loans, {df.customer_id.nunique():,} customers, "
          f"default rate {df.target.mean():.2%} | features {len(FEAT)}" + (f" (dropped {dropped})" if dropped else ""))

    # ---------------- out-of-time split
    df = df.sort_values("disbursement_date").reset_index(drop=True)
    df["target_"] = df["target"]
    cut = df["disbursement_date"].quantile(1 - args.oot_share)
    # Confirmed-fraud cases (tagged by fraud operations) are not credit defaults: they are
    # excluded from the credit model and handled by the separate fraud model below.
    fraud_tag = "synthetic_fraud_actor" if "synthetic_fraud_actor" in df.columns else ("confirmed_fraud" if "confirmed_fraud" in df.columns else None)
    n_fraud_excluded = int(df[fraud_tag].sum()) if fraud_tag else 0
    credit_df = df[df[fraud_tag] == 0] if fraud_tag else df
    dev, oot = credit_df[credit_df.disbursement_date < cut].copy(), credit_df[credit_df.disbursement_date >= cut].copy()
    vcut = dev["disbursement_date"].quantile(0.85)
    trn, val = dev[dev.disbursement_date < vcut], dev[dev.disbursement_date >= vcut]
    print(f"[split] dev < {cut.date()} ({len(dev):,})  |  OOT ≥ {cut.date()} ({len(oot):,})")

    # ---------------- WoE / IV scorecard baseline
    bins, iv_rows = {}, []
    for f, label, *_ in feat_meta:
        edges, woe, iv, table = woe_bins(dev[f], dev["target"])
        bins[f] = (edges, woe)
        iv_rows.append({"feature": f, "label": label, "iv": iv, "strength": iv_strength(iv), "bins": table})
    iv_rows.sort(key=lambda r: -r["iv"])
    sc_feats = [r["feature"] for r in iv_rows if r["iv"] >= 0.02]
    Xw_dev = np.column_stack([woe_transform(dev[f], *bins[f]) for f in sc_feats])
    Xw_oot = np.column_stack([woe_transform(oot[f], *bins[f]) for f in sc_feats])
    scorecard = LogisticRegression(C=1.0, max_iter=1000).fit(Xw_dev, dev["target"])
    p_sc_oot = scorecard.predict_proba(Xw_oot)[:, 1]
    p_sc_dev = scorecard.predict_proba(Xw_dev)[:, 1]

    # ---------------- LightGBM credit model (monotone)
    booster, params, best = train_lgbm(trn, val, dev, FEAT, [f[2] for f in feat_meta])
    p_dev = booster.predict(dev[FEAT])
    p_oot = booster.predict(oot[FEAT])
    oot["pd"] = p_oot

    metrics = {
        "lightgbm": {"auc": float(roc_auc_score(oot.target, p_oot)), "gini": gini(oot.target, p_oot),
                     "ks": ks_stat(oot.target, p_oot), "dev_gini": gini(dev.target, p_dev), "rounds": int(best)},
        "scorecard": {"auc": float(roc_auc_score(oot.target, p_sc_oot)), "gini": gini(oot.target, p_sc_oot),
                      "ks": ks_stat(oot.target, p_sc_oot), "dev_gini": gini(dev.target, p_sc_dev), "features": sc_feats},
        "score_psi": psi(p_dev, p_oot),
        "feature_psi": [{"feature": f, "label": l, "psi": psi(dev[f].to_numpy(float), oot[f].to_numpy(float))}
                        for f, l, *_ in feat_meta],
    }
    metrics["gini_lift"] = metrics["lightgbm"]["gini"] - metrics["scorecard"]["gini"]

    # ---------------- scikit-learn: rolling-origin CV of the champion + calibration diagnostics
    def _lgb_fold(a, b):
        cut_ = a["disbursement_date"].quantile(0.85)
        bst, _, _ = train_lgbm(a[a.disbursement_date < cut_], a[a.disbursement_date >= cut_], a, FEAT, [f[2] for f in feat_meta])
        return bst.predict(b[FEAT])
    cv = mls.rolling_cv(dev, FEAT, _lgb_fold)
    sk_cal = mls.calibration_report(dev.target.to_numpy(), p_dev, oot.target.to_numpy(), p_oot)

    # ---------------- PyTorch: credit challenger (MLP)
    torch_credit = mls.TorchTabular(FEAT, hidden=(32, 16)).fit(trn, val)
    tc_exp = torch_credit.export()
    p_torch_oot = mls.score_export(tc_exp, oot)
    comparison = [
        {**mls.compare("LightGBM (champion)", oot.target, p_oot), "library": f"LightGBM {lgb.__version__}", "role": "Decides PD, tier and limit", "explain": "Exact TreeSHAP", "monotone": True},
        {**mls.compare("PyTorch MLP (challenger)", oot.target, p_torch_oot), "library": tc_exp["framework"], "role": "Challenger: monitored, never decides", "explain": "Approximate only", "monotone": False},
        {**mls.compare("WoE scorecard (benchmark)", oot.target, p_sc_oot), "library": f"scikit-learn {__import__('sklearn').__version__}", "role": "Transparent benchmark", "explain": "Points table", "monotone": True},
    ]
    agree = float(np.mean([tier_for(a)["tier"] == tier_for(b)["tier"] for a, b in zip(p_oot, p_torch_oot)]))
    ml_stack = {"cv": cv, "sklearn_calibration": sk_cal, "comparison": comparison, "tier_agreement": agree,
                "torch_credit": tc_exp,
                "decision": "LightGBM stays champion: comparable or better ranking, monotone constraints and exact per-borrower explanations, which consumer-credit rules require."}
    print(f"[sklearn] rolling CV Gini {cv['mean']:.3f} ± {cv['sd']:.3f} | isotonic Brier {sk_cal['brier_isotonic']:.4f} vs raw {sk_cal['brier_raw']:.4f}")
    print("[compare] " + " | ".join(f"{c['model']}: Gini {c['gini']:.3f} Brier {c['brier']:.4f}" for c in comparison) + f" | tier agreement {agree:.1%}")

    # ---------------- calibration health
    oot["decile"] = pd.qcut(oot["pd"].rank(method="first"), 10, labels=False) + 1
    calib = (oot.groupby("decile").agg(predicted=("pd", "mean"), observed=("target", "mean"), n=("pd", "size"))
             .reset_index().to_dict("records"))
    ch_dev = calibration_health(dev.target.to_numpy(), p_dev)
    ch_oot = calibration_health(oot.target.to_numpy(), p_oot)
    oot["month"] = oot["disbursement_date"].dt.to_period("M").astype(str)
    cal_trend = [{"month": m, "predicted": float(g.pd.mean()), "observed": float(g.target.mean()),
                  "brier": float(np.mean((g.pd - g.target) ** 2)), "n": int(len(g))}
                 for m, g in oot.groupby("month") if len(g) >= 100]
    triggered = bool(ch_oot["ece"] > 0.01 or not (0.8 <= ch_oot["slope"] <= 1.25)
                     or ch_oot["brier"] > ch_dev["brier"] * 1.15)
    # Today's-CPI what-if: re-score the OOT book at each market's latest official CPI. Large shifts in
    # predicted PD with no new outcomes yet = the macro regime has moved; recalibrate once outcomes land.
    today = oot[FEAT].copy()
    today["macro_inflation"] = oot["country_id"].map({m: v["cpi_now"] for m, v in MARKETS.items()}).fillna(today["macro_inflation"])
    p_today = booster.predict(today[FEAT]) if "macro_inflation" in FEAT else p_oot
    regime = [{"market": m, "cpi_train": float(g.macro_inflation.mean()), "cpi_now": MARKETS.get(m, {}).get("cpi_now"),
               "pd_at_train_cpi": float(g.pd.mean()), "pd_at_today_cpi": float(p_today[oot.country_id.values == m].mean())}
              for m, g in oot.groupby("country_id")]
    calibration_health_out = {
        "dev": ch_dev, "oot": ch_oot, "trend": cal_trend, "regime_shift": regime,
        "status": "Recalibration Triggered" if triggered else "Calibrated",
        "rule": "Trigger if OOT ECE > 1.0 pt, slope outside 0.80–1.25, or Brier > 115% of development Brier",
    }
    print(f"[oot] Gini {metrics['lightgbm']['gini']:.3f} KS {metrics['lightgbm']['ks']:.3f} | Brier {ch_oot['brier']:.4f} "
          f"ECE {ch_oot['ece']:.4f} slope {ch_oot['slope']:.2f} -> {calibration_health_out['status']} | PSI {metrics['score_psi']:.3f}")

    # ---------------- vintage default rate (full book, monthly cohorts)
    df["vintage"] = df["disbursement_date"].dt.to_period("M").astype(str)
    vintage = [{"vintage": v, "market": c, "default_rate": float(g.target.mean()), "n": int(len(g))}
               for (v, c), g in df.groupby(["vintage", "country_id"])]

    # ---------------- policy outcomes + fairness audit (country is not a model feature)
    cap_fill = oot["country_id"].map(POLICY["new_customer_capacity"]).fillna(np.nanmedian(oot["Total_Amount_to_Repay"]))
    oot["capacity_used"] = oot["capacity"].fillna(cap_fill)
    oot["tier"] = [tier_for(p)["tier"] for p in oot["pd"]]
    oot["approved"] = oot["tier"] != "E"
    oot["segment"] = [segment_for(p, st, i) for p, st, i in zip(oot["pd"], oot["repeat_streak"], oot["macro_inflation"])]
    oot["limit"] = [safe_limit(p, c, i, r, mk) for p, c, i, r, mk in
                    zip(oot["pd"], oot["capacity_used"], oot["macro_inflation"], oot["pricing_ratio"], oot["country_id"])]

    fairness = []
    for c, g in oot.groupby("country_id"):
        good = g[g.target == 0]
        has_both = g.target.nunique() == 2
        fairness.append({
            "market": c, "channel": CHANNELS.get(c, "Digital"), "n": int(len(g)),
            "observed_default_rate": float(g.target.mean()), "mean_pd": float(g.pd.mean()),
            "approval_rate": float(g.approved.mean()),
            "good_borrower_approval": float(good.approved.mean()) if len(good) else None,
            "auc": float(roc_auc_score(g.target, g.pd)) if has_both else None,
            "calibration_gap": float(g.pd.mean() - g.target.mean()),
        })
    parity = None
    if len(fairness) >= 2:
        rates = sorted(fairness, key=lambda f: f["approval_rate"])
        lo, hi = rates[0], rates[-1]
        air = lo["approval_rate"] / hi["approval_rate"] if hi["approval_rate"] else None
        goods = [f["good_borrower_approval"] for f in fairness if f["good_borrower_approval"] is not None]
        parity = {"adverse_impact_ratio": air, "four_fifths_pass": bool(air is not None and air >= 0.8),
                  "equal_opportunity_gap": float(max(goods) - min(goods)) if len(goods) >= 2 else None,
                  "lowest_market": lo["market"], "highest_market": hi["market"],
                  "min_market_n": int(min(f["n"] for f in fairness))}

    # ---------------- SEPARATE fraud model: first-payment default from identity / network signals
    fraud = None
    fraud_booster = None
    fr_feats = [f for f, _ in FRAUD_FEATURES if f in FEAT]
    if has_telco:
        df["is_first"] = df.groupby("customer_id")["disbursement_date"].rank(method="first") == 1
        first = df[df.is_first].copy()
        first["target_"] = first["target"]  # FPD = default on the first loan
        fdev, foot = first[first.disbursement_date < cut], first[first.disbursement_date >= cut].copy()
        fv = fdev["disbursement_date"].quantile(0.85)
        fraud_booster, _, fbest = train_lgbm(fdev[fdev.disbursement_date < fv], fdev[fdev.disbursement_date >= fv],
                                             fdev, fr_feats, [m for f, m in FRAUD_FEATURES if f in fr_feats])
        fraud_lgb_auc = float(roc_auc_score(foot.target, fraud_booster.predict(foot[fr_feats])))
        # PyTorch fraud model (production fraud scorer); LightGBM kept as a benchmark
        torch_fraud = mls.TorchTabular(fr_feats, hidden=(16, 8), epochs=80).fit(fdev[fdev.disbursement_date < fv], fdev[fdev.disbursement_date >= fv])
        tf_exp = torch_fraud.export()
        foot["fraud_score"] = mls.score_export(tf_exp, foot)
        foot["credit_pd"] = booster.predict(foot[FEAT])
        thr = float(np.quantile(foot.fraud_score, 1 - FRAUD_REVIEW_SHARE))
        flagged = foot[foot.fraud_score >= thr]
        foot["fdec"] = pd.qcut(foot.fraud_score.rank(method="first"), 10, labels=False) + 1
        foot["month"] = foot.disbursement_date.dt.to_period("M").astype(str)
        fdev = fdev.copy()
        sig = lambda d: (d.sim_swap_velocity_flag == 1) & (d.sim_tenure_months < 3) & (d.p2p_network_entropy < 1.0)
        fdev["farm"] = sig(fdev)
        fdev["month"] = fdev.disbursement_date.dt.to_period("M").astype(str)
        base_m = fdev.groupby("month").farm.mean()
        mu, sd = float(base_m.mean()), float(base_m.std() or 1e-6)
        foot["farm"] = sig(foot)
        monitor = []
        for m, g in foot.groupby("month"):
            if len(g) < 30:
                continue
            share = float(g.farm.mean())
            monitor.append({"month": m, "fpd_rate": float(g.target.mean()), "farm_share": share,
                            "z": (share - mu) / sd, "alert": bool((share - mu) / sd > 3), "n": int(len(g))})
        has_actor = "synthetic_fraud_actor" in foot.columns
        fraud = {
            "features": fr_feats, "rounds": int(fbest),
            "oot_first_loans": int(len(foot)), "fpd_rate": float(foot.target.mean()),
            "auc": float(roc_auc_score(foot.target, foot.fraud_score)),
            "credit_model_auc_on_fpd": float(roc_auc_score(foot.target, foot.credit_pd)),
            "review_threshold": thr, "review_share": FRAUD_REVIEW_SHARE,
            "flagged_fpd_rate": float(flagged.target.mean()),
            "flagged_with_low_credit_pd": float((flagged.credit_pd < 0.05).mean()),
            "corr_with_credit_pd": float(np.corrcoef(foot.fraud_score, foot.credit_pd)[0, 1]),
            "by_decile": foot.groupby("fdec").agg(score=("fraud_score", "mean"), fpd=("target", "mean"), n=("target", "size")).reset_index().to_dict("records"),
            "monitor": monitor, "baseline_farm_share": mu, "baseline_sd": sd,
            "synthetic_actor_capture_top5": float(flagged.synthetic_fraud_actor.sum() / max(foot.synthetic_fraud_actor.sum(), 1)) if has_actor else None,
            "model": {"type": "mlp", **tf_exp}, "lightgbm_benchmark_auc": fraud_lgb_auc,
            "fraud_loans_excluded_from_credit": n_fraud_excluded,
        }
        print(f"[fraud] OOT first loans {len(foot):,} FPD {fraud['fpd_rate']:.2%} | fraud AUC {fraud['auc']:.3f} vs credit-model AUC on FPD "
              f"{fraud['credit_model_auc_on_fpd']:.3f} | top-5% FPD {fraud['flagged_fpd_rate']:.1%} | flagged with credit PD<5%: {fraud['flagged_with_low_credit_pd']:.0%}")

    # ---------------- exact TreeSHAP + 16 showcase borrowers (2 per market, all four tiers covered)
    explainer = shap.TreeExplainer(booster)
    seg_names = [x["name"] for x in POLICY["segments"]]
    picks, used = [], {s: 0 for s in seg_names}
    for mi, (c, g) in enumerate(sorted(oot.groupby("country_id"), key=lambda t: list(MARKETS).index(t[0]) if t[0] in MARKETS else 99)):
        present = [s for s in seg_names if (g.segment == s).any()]
        present.sort(key=lambda s: (used[s], seg_names.index(s)))   # least-shown tiers first
        chosen = []
        for s in present[:2]:
            q = g[g.segment == s].sort_values("pd")
            chosen.append(q.index[len(q) // 2])
            used[s] += 1
        if len(chosen) < 2:
            rest = g[~g.index.isin(chosen)].sort_values("pd")
            chosen += list(rest.index[np.linspace(0, len(rest) - 1, 2 - len(chosen)).round().astype(int)])
        picks.append(g.loc[chosen])
    sample = pd.concat(picks).reset_index(drop=True)
    sv = explainer.shap_values(sample[FEAT])
    sv = sv[1] if isinstance(sv, list) else sv
    base = float(np.ravel(explainer.expected_value)[-1])
    raw = booster.predict(sample[FEAT], raw_score=True)
    assert np.allclose(sv.sum(1) + base, raw, atol=1e-6), "SHAP additivity check failed"
    fraud_scores = mls.score_export(tf_exp, sample) if fraud is not None else [None] * len(sample)
    challenger_pd = mls.score_export(tc_exp, sample)

    borrowers, counter = [], {}
    for i, r in sample.iterrows():
        mk = MARKETS.get(r.country_id, {})
        code = mk.get("code", str(r.country_id)[:2].upper())
        counter[code] = counter.get(code, 0) + 1
        borrowers.append({
            "id": f"{code}-{counter[code]:03d}", "market": r.country_id,
            "currency": mk.get("currency", "LCU"), "channel": CHANNELS.get(r.country_id, "Digital"),
            "partner": mk.get("partner"), "loan_type": str(r.get("loan_type", "")),
            "requested_amount": float(r.Total_Amount), "capacity": float(r.capacity_used),
            "capacity_observed": bool(pd.notna(r.capacity)), "disbursement_month": r.disbursement_date.strftime("%Y-%m"),
            "observed_default": int(r.target),
            "features": {f: (None if pd.isna(r[f]) else float(r[f])) for f in FEAT},
            "pd": float(r.pd), "tier": r.tier, "segment": r.segment, "safe_limit": float(r.limit),
            "shap": [float(x) for x in sv[i]],
            "fraud_score": None if fraud_scores[i] is None else float(fraud_scores[i]),
            "challenger_pd": float(challenger_pd[i]),
        })
    print("[borrowers]", len(borrowers), {s: sum(b["segment"] == s for b in borrowers) for s in seg_names})

    gs = oot.sample(min(len(oot), 3000), random_state=SEED)
    gsv = explainer.shap_values(gs[FEAT]); gsv = gsv[1] if isinstance(gsv, list) else gsv
    imp = np.abs(gsv).mean(0); share = imp / imp.sum()
    driver_share = sorted([{"feature": f, "label": l, "share": float(share[i])}
                           for i, (f, l, *_) in enumerate(feat_meta)], key=lambda d: -d["share"])

    dev["capacity_used"] = dev["capacity"].fillna(dev["country_id"].map(POLICY["new_customer_capacity"]))
    dev["period"], oot["period"] = "dev", "oot"
    port = pd.concat([g.sample(min(len(g), n), random_state=SEED) for frame, n in ((dev, 140), (oot, 260))
                      for _, g in frame.groupby("country_id")])
    port["month_"] = port.disbursement_date.dt.strftime("%Y-%m")
    portfolio = {
        "columns": FEAT,
        "rows": [[c, round(float(cap), 2), round(float(req), 2), int(t), [None if pd.isna(v) else float(f"{v:.5g}") for v in r], m, per]
                 for c, cap, req, t, r, m, per in zip(port.country_id, port.capacity_used, port.Total_Amount, port.target,
                                                     port[FEAT].to_numpy(), port.month_, port.period)],
        "note": "Stratified sample (140 development + 260 out-of-time loans per market): [market, capacity, requested_amount, observed_default, features, month, period]",
    }

    over_cap = float((oot["Total_Amount"] > oot["limit"]).mean())
    model_card = {
        "lightgbm_version": lgb.__version__, "shap_version": shap.__version__,
        "sklearn_version": __import__("sklearn").__version__, "torch_version": __import__("torch").__version__,
        "objective": params["objective"], "num_leaves": params["num_leaves"],
        "learning_rate": params["learning_rate"], "min_child_samples": params["min_child_samples"],
        "n_trees": int(best), "n_features": len(FEAT), "telco_signals": has_telco, "dropped_features": dropped,
        "monotone": {f: m for f, _, m, _ in feat_meta if m != 0},
        "excluded_attributes": ["country_id", "customer_id", "lender_id", "loan_id"],
        "dev_rows": int(len(dev)), "oot_rows": int(len(oot)),
        "shap_additivity_max_error": float(np.max(np.abs(sv.sum(1) + base - raw))),
        "oot_share_requests_over_cap": over_cap, "oot_decline_rate": float((oot.tier == "E").mean()),
        "calibration_top_decile_gap": float(calib[-1]["predicted"] - calib[-1]["observed"]),
        "fraud_model": fraud is not None, "fraud_loans_excluded_from_credit": n_fraud_excluded,
    }
    markets_out = {m: {k: v for k, v in cfg.items()} for m, cfg in MARKETS.items() if m in set(df.country_id)}

    payload = {
        "model_card": model_card, "portfolio": portfolio,
        "meta": {
            "title": "Alternative-Data Credit & Responsible AI Workbench", "data_source": source,
            "is_synthetic": source.startswith("synthetic"),
            "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "n_loans": int(len(df)), "n_customers": int(df.customer_id.nunique()), "default_rate": float(df.target.mean()),
            "dev_window": [str(dev.disbursement_date.min().date()), str(dev.disbursement_date.max().date())],
            "oot_window": [str(oot.disbursement_date.min().date()), str(oot.disbursement_date.max().date())],
            "n_dev": int(len(dev)), "n_oot": int(len(oot)),
            "markets": [m for m in MARKETS if m in set(df.country_id)] + sorted(set(df.country_id) - set(MARKETS)),
            "inflation_source": "economic_indicators.csv" if (RAW / "economic_indicators.csv").exists()
                                else "approximate built-in annual CPI table (2021–24)",
        },
        "markets": markets_out, "pipeline_markets": PIPELINE_MARKETS,
        "features": [{"name": n, "label": l, "monotone": m, "description": d, "kind": "macro" if n == "macro_inflation" else "borrower"} for n, l, m, d in feat_meta],
        "metrics": metrics, "iv": iv_rows, "calibration": calib, "calibration_health": calibration_health_out,
        "vintage": vintage, "fairness": {"by_market": fairness, "parity": parity},
        "driver_share": driver_share,
        "segment_mix": [{"market": c, "segment": sname, "share": float((g.segment == sname).mean()),
                         "default_rate": float(g[g.segment == sname].target.mean()) if (g.segment == sname).any() else None}
                        for c, g in oot.groupby("country_id") for sname in seg_names],
        "channels": CHANNELS, "policy": POLICY, "inflation": inflation,
        "model": {"base_value": base, "trees": export_trees(booster), "feature_order": FEAT},
        "fraud": fraud, "borrowers": borrowers, "ml_stack": ml_stack,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, separators=(",", ":"), default=lambda o: None if o != o else o))
    print(f"[export] {OUT.relative_to(ROOT)}  ({OUT.stat().st_size / 1e6:.2f} MB, {len(borrowers)} borrowers)")


if __name__ == "__main__":
    main()
