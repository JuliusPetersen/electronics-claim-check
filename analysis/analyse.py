"""Findings and back-tests behind the page.

1. Moves since a base month for each category and each official index.
2. Basis risk: how far a clause on the broad official index for electronic
   components misses a module whose memory share is m, if the rest of the module
   moves with that broad index. gap = m * (memory move - broad move).
3. Collar back-test: in every 12-month window since 2018, how often a category's
   move left a band of +-w.
4. Forecast back-test: 12-month-ahead move, gradient boosting (quantile loss)
   against a no-change forecast with historical bands, rolling origin, no look-ahead.

Output: data/processed/findings.json (read by the page and the tests)
Run: .venv/bin/python analysis/analyse.py
"""
import json
import pathlib

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "processed"

CATS = ["memory", "logic", "discretes", "passives", "pcb", "connectors", "copper", "resin"]
BROAD = "producer_DE:C2611"
# One series per bill-of-material line. Unit values are used only where the quantity
# unit fits the goods (memory per piece, bare PCBs per kg); per-kg values of chips,
# discretes and passives mix very different parts, so those lines use the official index.
PRIMARY = {
    "memory": "uv_EU:memory", "logic": "producer_DE:C2611", "discretes": "producer_DE:C2611",
    "passives": "producer_DE:C2611", "pcb": "uv_EU:pcb", "connectors": "producer_DE:C2733",
    "copper": "producer_DE:C2444", "resin": "producer_DE:C2016",
}
SERIES_FOR_TESTS = ["uv_EU:memory", "producer_DE:C2611", "uv_EU:pcb", "producer_DE:C2733",
                    "producer_DE:C2444", "producer_DE:C2016"]
BANDS = [0.05, 0.10, 0.15, 0.20, 0.30]
H = 12  # months ahead


def load():
    s = pd.read_csv(OUT / "series.csv")
    s["month"] = pd.to_datetime(s.month, format="%Y-%m")
    wide = s.pivot_table(index="month", columns="series", values="value")
    return s, wide.sort_index()


def smooth(wide, cols, k=3):
    """3-month centred-trailing mean for unit value series (noise), official left as is."""
    w = wide.copy()
    for c in cols:
        w[c] = w[c].rolling(k, min_periods=k).mean()
    return w


def moves(wide, base_months, last):
    out = {}
    for col in wide.columns:
        s = wide[col].dropna()
        if s.empty:
            continue
        end = s[s.index <= last]
        if end.empty:
            continue
        rec = {"last_month": end.index[-1].strftime("%Y-%m"), "last": round(float(end.iloc[-1]), 1)}
        for b in base_months:
            bt = pd.Timestamp(b)
            if bt in s.index:
                rec[f"since_{b}"] = round(float(end.iloc[-1] / s[bt] - 1) * 100, 1)
        out[col] = rec
    return out


def basis_risk(wide, mem_col, base, last, shares=(0.05, 0.10, 0.15, 0.20, 0.30, 0.40)):
    mem = wide[mem_col]
    broad = wide[BROAD]
    m_move = mem[last] / mem[base] - 1
    b_move = broad[last] / broad[base] - 1
    imp = wide["import_DE_PRC_IMP:CPA_C2611"]
    i_move = imp[last] / imp[base] - 1
    return {
        "import_index_move_pct": round(i_move * 100, 1),
        # if labour, overhead and margin (share o) stay flat instead of moving with the broad index
        "gap_points_10pct_memory_other_flat": {f"{int(o*100)}%": round((0.10 * (m_move - b_move) - o * b_move) * 100, 1)
                                               for o in (0.20, 0.35)},
        "gap_points_10pct_memory_vs_import_index": round(0.10 * (m_move - i_move) * 100, 1),
        "base": base.strftime("%Y-%m"), "last": last.strftime("%Y-%m"),
        "memory_move_pct": round(m_move * 100, 1), "broad_move_pct": round(b_move * 100, 1),
        "gap_points_by_memory_share": {f"{int(sh*100)}%": round(sh * (m_move - b_move) * 100, 1) for sh in shares},
    }


def rolling_gap(wide, mem_col, share=0.20):
    """12-month windows: module gap in points for a given memory share."""
    mem, broad = wide[mem_col], wide[BROAD]
    g = share * ((mem / mem.shift(H) - 1) - (broad / broad.shift(H) - 1)) * 100
    g = g.dropna()
    return {"share": share, "windows": int(len(g)), "mean_abs_points": round(float(g.abs().mean()), 1),
            "max_under": round(float(g.max()), 1), "max_under_end": g.idxmax().strftime("%Y-%m"),
            "max_over": round(float(g.min()), 1), "max_over_end": g.idxmin().strftime("%Y-%m"),
            "series": [{"month": m.strftime("%Y-%m"), "gap": round(float(v), 2)} for m, v in g.items()]}


def collar_backtest(wide, cols, last=None):
    res = {}
    for c in cols:
        s = wide[c].dropna()
        if last is not None:  # same end month for every series, so the bars compare the same 12 months
            s = s[s.index <= last]
        r = (s / s.shift(H) - 1).dropna()
        r = r[r.index >= "2018-01-01"]
        res[c] = {"windows": int(len(r)),
                  "p10": round(float(r.quantile(0.10)) * 100, 1), "p90": round(float(r.quantile(0.90)) * 100, 1),
                  "breach_share": {f"+-{int(b*100)}%": round(float((r.abs() > b).mean()), 3) for b in BANDS},
                  "last_12m": round(float(r.iloc[-1]) * 100, 1), "last_end": r.index[-1].strftime("%Y-%m"),
                  "max_before_2025_07": round(float(r[r.index < "2025-07-01"].max()) * 100, 1)}
    return res


def features(wide, cols):
    """Panel of (series, month) rows with lagged features known at that month."""
    rows = []
    lw = np.log(wide)
    for c in cols:
        s = lw[c]
        f = pd.DataFrame(index=wide.index)
        for k in (1, 3, 6, 12):
            f[f"own_{k}"] = s - s.shift(k)
        f["mem_3"] = lw[cols[0]] - lw[cols[0]].shift(3)
        f["mem_12"] = lw[cols[0]] - lw[cols[0]].shift(12)
        if "usd" in wide:
            f["usd_6"] = lw["usd"] - lw["usd"].shift(6)
        f["target"] = s.shift(-H) - s
        f["series"] = c
        f["cat"] = cols.index(c)
        rows.append(f)
    return pd.concat(rows).dropna(subset=["own_12"])


def forecast_backtest(wide, cols, start="2021-01-01"):
    panel = features(wide, cols)
    feat = [c for c in panel.columns if c not in ("target", "series")]
    origins = sorted(panel.index[(panel.index >= start)].unique())
    recs = []
    for t in origins:
        # training rows: target fully observed by month t (no look-ahead)
        train = panel[(panel.index <= t - pd.DateOffset(months=H))].dropna(subset=["target"])
        test = panel[panel.index == t].dropna(subset=["target"])
        if len(train) < 120 or test.empty:
            continue
        X, y = train[feat].fillna(0), train.target
        models = {q: GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=150, max_depth=2,
                                               learning_rate=0.05, subsample=0.8, random_state=0).fit(X, y)
                  for q in (0.1, 0.5, 0.9)}
        hist = train.groupby("series").target
        for _, row in test.iterrows():
            x = row[feat].astype(float).fillna(0).to_frame().T
            h = hist.get_group(row.series)
            recs.append({"month": t, "series": row.series, "actual": row.target,
                         "gbm_p50": models[0.5].predict(x)[0], "gbm_p10": models[0.1].predict(x)[0],
                         "gbm_p90": models[0.9].predict(x)[0],
                         "momentum_p50": 0.5 * row.own_12, "momentum_p10": 0.5 * row.own_12 + h.quantile(0.1),
                         "momentum_p90": 0.5 * row.own_12 + h.quantile(0.9),
                         "naive_p50": 0.0, "naive_p10": h.quantile(0.1), "naive_p90": h.quantile(0.9)})
    r = pd.DataFrame(recs)
    summary = {}
    for name, g in list(r.groupby("series")) + [("all", r)]:
        rec = {"n": int(len(g)), "independent_years_approx": round(g.month.nunique() / H, 1)}
        for m in ("gbm", "momentum", "naive"):
            # errors in percent of price: convert log changes back before taking the difference
            rec[f"{m}_mae_pct"] = round(float((np.expm1(g.actual) - np.expm1(g[f"{m}_p50"])).abs().mean()) * 100, 1)
            inside = (g.actual >= g[f"{m}_p10"]) & (g.actual <= g[f"{m}_p90"])
            rec[f"{m}_coverage_80"] = round(float(inside.mean()), 3)
            rec[f"{m}_band_width_pct"] = round(float((g[f"{m}_p90"] - g[f"{m}_p10"]).mean()) * 100, 1)
        summary[name] = rec
    return summary, r


def current_forecast(wide, cols):
    """Fit on all fully observed rows and forecast the next 12 months from the last month."""
    panel = features(wide, cols)
    feat = [c for c in panel.columns if c not in ("target", "series")]
    train = panel.dropna(subset=["target"])
    X, y = train[feat].fillna(0), train.target
    out = {}
    models = {q: GradientBoostingRegressor(loss="quantile", alpha=q, n_estimators=150, max_depth=2,
                                           learning_rate=0.05, subsample=0.8, random_state=0).fit(X, y)
              for q in (0.1, 0.5, 0.9)}
    for c in cols:
        last = panel[panel.series == c].dropna(subset=["own_12"]).iloc[[-1]]
        x = last[feat].fillna(0).astype(float)
        out[c] = {"from": last.index[0].strftime("%Y-%m"),
                  **{f"p{int(q*100)}_pct": round(float(np.expm1(models[q].predict(x)[0])) * 100, 1) for q in models}}
    return out


def filter_sensitivity(base="2025-06", last="2026-08"):
    """Memory move (EU, extra-EU imports) under different one-month noise cut-offs."""
    import build_series as b
    _, wide = b.load_comext()
    out = {}
    for label, cut in [("60%", 1.6), ("100%", 2.0), ("200%", 3.0), ("none", 1e9)]:
        b.MAX_STEP = np.log(cut)
        d, _ = b.unit_values(wide, "EU")
        s, _ = b.chain(d)
        lv = s[s.category == "memory"].set_index("month").level
        raw = np.exp(lv)
        sm = raw.rolling(3).mean()
        bt, lt = pd.Timestamp(base), pd.Timestamp(last)
        out[label] = {"three_month_mean_pct": round(float(sm[lt] / sm[bt] - 1) * 100, 1),
                      "month_to_month_pct": round(float(raw[lt] / raw[bt] - 1) * 100, 1)}
    b.MAX_STEP = np.log(1.6)
    return out


def usd_series():
    raw = (ROOT / "data" / "raw" / "ecb_usd.csv").read_text().splitlines()
    import csv
    rows = list(csv.DictReader(raw))
    s = pd.Series({pd.Timestamp(r["TIME_PERIOD"]): float(r["OBS_VALUE"]) for r in rows if r.get("OBS_VALUE")})
    return s.sort_index()


def main():
    s, wide = load()
    uv_cols = [c for c in wide.columns if c.startswith("uv_")]
    sm = smooth(wide, uv_cols)
    try:
        sm["usd"] = usd_series()
    except Exception as e:  # the forecast works without it
        print("no usd series:", e)
    last_uv = sm["uv_DE:memory"].dropna().index[-1]
    findings = {"last_uv_month": last_uv.strftime("%Y-%m")}
    findings["moves"] = moves(sm, ["2025-01", "2025-06", "2026-01"], last_uv)
    for scope in ("DE", "EU"):
        findings[f"basis_risk_{scope}"] = basis_risk(sm, f"uv_{scope}:memory", pd.Timestamp("2025-06-01"), last_uv)
        findings[f"rolling_gap_{scope}"] = rolling_gap(sm, f"uv_{scope}:memory")
    cols = SERIES_FOR_TESTS
    findings["collars"] = collar_backtest(sm, cols + ["uv_DE:memory", "producer_DE:C2612"], last_uv)
    eu = sm["producer_EU:C2612"]
    findings["loaded_boards_EU_move_pct"] = round(float(eu[last_uv] / eu[pd.Timestamp("2025-06-01")] - 1) * 100, 1)
    summary, rec = forecast_backtest(sm, cols)
    findings["forecast_backtest"] = summary
    findings["forecast_next12_not_trusted"] = current_forecast(sm, cols)
    findings["memory_filter_sensitivity"] = filter_sensitivity()
    rec.to_csv(OUT / "forecast_backtest.csv", index=False)
    (OUT / "findings.json").write_text(json.dumps(findings, indent=2))
    print(json.dumps({k: v for k, v in findings.items() if not k.startswith("rolling")}, indent=1)[:6000])


if __name__ == "__main__":
    main()
