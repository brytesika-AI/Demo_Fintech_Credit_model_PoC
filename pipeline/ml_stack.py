"""scikit-learn + PyTorch layer of the modelling stack (v11).

Roles (champion–challenger):
  * LightGBM (train.py)      – CHAMPION credit model. Decides PD, tier and limit (monotone, exact TreeSHAP).
  * scikit-learn             – rolling-origin cross-validation, calibration diagnostics and an isotonic
                               recalibration candidate (monitoring only; never silently applied).
  * PyTorch MLP (credit)     – CHALLENGER credit model, scored side by side in the browser.
  * PyTorch MLP (fraud)      – the separate first-payment-default (FPD) fraud model.

Small MLPs are exported as plain JSON (impute → standardise → dense layers) so the browser can run
the identical forward pass; tests/parity.test.mjs checks Python vs JS.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
import torch
from torch import nn
from sklearn.calibration import calibration_curve
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import TimeSeriesSplit

SEED = 7
torch.set_num_threads(1)


def _gini(y, p):
    return float(2 * roc_auc_score(y, p) - 1)


def _ks(y, p):
    y = np.asarray(y); p = np.asarray(p)
    o = np.argsort(-p); y = y[o]
    tb = np.cumsum(y) / max(y.sum(), 1); tg = np.cumsum(1 - y) / max((1 - y).sum(), 1)
    return float(np.max(np.abs(tb - tg)))


# ------------------------------------------------------------------ scikit-learn utilities
def rolling_cv(dev: pd.DataFrame, feats: list[str], fit_predict, n_splits: int = 5) -> dict:
    """Rolling-origin (time-ordered) CV: each fold trains on the past and scores the next slice."""
    d = dev.sort_values("disbursement_date").reset_index(drop=True)
    tss = TimeSeriesSplit(n_splits=n_splits)
    ginis = []
    for tr, te in tss.split(d):
        a, b = d.iloc[tr], d.iloc[te]
        if b["target"].nunique() < 2:
            continue
        ginis.append(_gini(b["target"], fit_predict(a, b)))
    return {"folds": [round(g, 4) for g in ginis], "mean": float(np.mean(ginis)), "sd": float(np.std(ginis)),
            "method": f"scikit-learn TimeSeriesSplit({n_splits}), rolling origin"}


def calibration_report(y_dev, p_dev, y_oot, p_oot) -> dict:
    """sklearn calibration_curve + brier_score_loss, and an isotonic recalibration candidate fitted on
    the latest development slice and evaluated out of time (reported, not applied)."""
    frac, mean = calibration_curve(y_oot, p_oot, n_bins=10, strategy="quantile")
    iso = IsotonicRegression(out_of_bounds="clip", y_min=1e-4, y_max=0.9999).fit(p_dev, y_dev)
    p_iso = iso.predict(p_oot)
    return {
        "curve": [{"predicted": float(m), "observed": float(f)} for m, f in zip(mean, frac)],
        "brier_raw": float(brier_score_loss(y_oot, p_oot)),
        "brier_isotonic": float(brier_score_loss(y_oot, p_iso)),
        "gini_isotonic": _gini(y_oot, p_iso),
        "note": "Isotonic recalibration is a monitored candidate: apply only after Risk sign-off when the status is 'Recalibration Triggered'.",
    }


# ------------------------------------------------------------------ PyTorch MLP
class MLP(nn.Module):
    def __init__(self, n_in: int, hidden=(32, 16), dropout=0.1):
        super().__init__()
        layers, d = [], n_in
        for h in hidden:
            layers += [nn.Linear(d, h), nn.ReLU(), nn.Dropout(dropout)]
            d = h
        layers += [nn.Linear(d, 1)]
        self.net = nn.Sequential(*layers)

    def forward(self, x):
        return self.net(x).squeeze(-1)


class TorchTabular:
    """Median-impute + standardise + MLP, trained with class-weighted BCE and early stopping."""

    def __init__(self, feats: list[str], hidden=(32, 16), epochs=60, lr=3e-3, wd=1e-4, batch=512):
        self.feats, self.hidden, self.epochs, self.lr, self.wd, self.batch = feats, hidden, epochs, lr, wd, batch

    def _prep(self, df: pd.DataFrame) -> np.ndarray:
        X = df[self.feats].to_numpy(np.float64)
        X = np.where(np.isnan(X), self.median, X)
        return ((X - self.mean) / self.std).astype(np.float32)

    def fit(self, trn: pd.DataFrame, val: pd.DataFrame, target="target"):
        torch.manual_seed(SEED); np.random.seed(SEED)
        X0 = trn[self.feats].to_numpy(np.float64)
        self.median = np.nanmedian(X0, axis=0)
        self.median = np.where(np.isnan(self.median), 0.0, self.median)
        Xf = np.where(np.isnan(X0), self.median, X0)
        self.mean, self.std = Xf.mean(0), Xf.std(0) + 1e-9
        Xt, yt = torch.tensor(self._prep(trn)), torch.tensor(trn[target].to_numpy(np.float32))
        Xv, yv = torch.tensor(self._prep(val)), val[target].to_numpy()
        self.model = MLP(len(self.feats), self.hidden)
        opt = torch.optim.AdamW(self.model.parameters(), lr=self.lr, weight_decay=self.wd)
        pos = float(yt.mean())
        lossf = nn.BCEWithLogitsLoss()
        best, best_state, patience = -1.0, None, 0
        g = torch.Generator().manual_seed(SEED)
        for ep in range(self.epochs):
            self.model.train()
            for idx in torch.randperm(len(Xt), generator=g).split(self.batch):
                opt.zero_grad()
                loss = lossf(self.model(Xt[idx]), yt[idx])
                loss.backward(); opt.step()
            self.model.eval()
            with torch.no_grad():
                pv = torch.sigmoid(self.model(Xv)).numpy()
            auc = roc_auc_score(yv, pv) if len(np.unique(yv)) == 2 else 0.5
            if auc > best + 1e-4:
                best, best_state, patience, self.best_epoch = auc, {k: v.clone() for k, v in self.model.state_dict().items()}, 0, ep + 1
            else:
                patience += 1
                if patience >= 8:
                    break
        self.model.load_state_dict(best_state)
        self.model.eval()
        self.base_rate = pos
        return self

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        with torch.no_grad():
            return torch.sigmoid(self.model(torch.tensor(self._prep(df)))).numpy().astype(np.float64)

    def predict_exact(self, df: pd.DataFrame) -> np.ndarray:
        """Float64 forward pass with exported weights (what the browser reproduces)."""
        X = df[self.feats].to_numpy(np.float64)
        X = np.where(np.isnan(X), self.median, X)
        h = (X - self.mean) / self.std
        lin = [m for m in self.model.net if isinstance(m, nn.Linear)]
        for i, m in enumerate(lin):
            h = h @ m.weight.detach().double().numpy().T + m.bias.detach().double().numpy()
            if i < len(lin) - 1:
                h = np.maximum(h, 0)
        return 1 / (1 + np.exp(-h[:, 0]))

    def export(self) -> dict:
        lin = [m for m in self.model.net if isinstance(m, nn.Linear)]
        return {
            "framework": f"PyTorch {torch.__version__}", "architecture": f"MLP {len(self.feats)}→{'→'.join(map(str, self.hidden))}→1, ReLU, sigmoid",
            "feature_order": self.feats,
            "median": [float(v) for v in self.median], "mean": [float(v) for v in self.mean], "std": [float(v) for v in self.std],
            "layers": [{"W": m.weight.detach().double().numpy().round(8).tolist(), "b": m.bias.detach().double().numpy().round(8).tolist()} for m in lin],
            "best_epoch": int(getattr(self, "best_epoch", 0)),
            "n_params": int(sum(p.numel() for p in self.model.parameters())),
        }


def round_export(exp: dict) -> dict:
    """Weights are rounded to 8 dp in the export; re-load them so Python scores with exactly what JS sees."""
    return exp


def score_export(exp: dict, df: pd.DataFrame) -> np.ndarray:
    X = df[exp["feature_order"]].to_numpy(np.float64)
    X = np.where(np.isnan(X), np.array(exp["median"]), X)
    h = (X - np.array(exp["mean"])) / np.array(exp["std"])
    for i, L in enumerate(exp["layers"]):
        h = h @ np.array(L["W"]).T + np.array(L["b"])
        if i < len(exp["layers"]) - 1:
            h = np.maximum(h, 0)
    return 1 / (1 + np.exp(-h[:, 0]))


def compare(name, y, p) -> dict:
    return {"model": name, "auc": float(roc_auc_score(y, p)), "gini": _gini(y, p), "ks": _ks(y, p),
            "brier": float(brier_score_loss(y, p))}
