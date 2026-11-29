"""Turn the raw downloads into monthly price series per bill-of-material category.

Method
- Comext gives value (EUR) and quantity per CN8 product and month. Unit value =
  value / pieces where Eurostat records pieces (chips, capacitors, connectors),
  else value / kg (PCBs, copper, resin).
- A category series is chained: each month's change is the value-weighted mean of
  the log change in unit value of the products in that category that were traded
  in both months. Product changes beyond +-60% in one month are dropped as
  recording noise (logged in the quality report).
- Months where a category's traded value is unusually low are kept and flagged.
- Two versions: Germany's and the EU's imports from outside the EU. Months after the
  last one in which all 27 member states reported are cut off.
- Official Eurostat indices (producer prices DE, import prices DE) are kept as
  they are, rebased to 2021 = 100.

Output: data/processed/series.csv (long format) and data/processed/quality.json
Run: .venv/bin/python analysis/build_series.py
"""
import json
import pathlib

import duckdb
import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "processed"
OUT.mkdir(parents=True, exist_ok=True)

import sys
sys.path.insert(0, str(ROOT / "analysis"))
from fetch_data import PRODUCTS  # noqa: E402

MAX_STEP = np.log(1.6)  # one-month unit value moves beyond +-60% are treated as noise
LOW_COVERAGE = 0.6  # months below 60% of a category's usual traded value are flagged, not dropped:
# dropping a month would silently set its price change to zero in the chain


def load_comext():
    rows = json.loads((RAW / "comext.json").read_text())
    df = pd.DataFrame(rows)
    con = duckdb.connect()
    con.register("raw", df)
    # pivot the three indicators; SQL kept plain so it runs on Databricks SQL too
    wide = con.execute("""
        SELECT reporter, partner, product, time AS month,
               SUM(CASE WHEN indicators = 'VALUE_IN_EUROS' THEN value END) AS value_eur,
               SUM(CASE WHEN indicators = 'SUPPLEMENTARY_QUANTITY' THEN value END) AS pieces,
               SUM(CASE WHEN indicators = 'QUANTITY_IN_100KG' THEN value * 100 END) AS kg
        FROM raw
        GROUP BY ALL
    """).df()
    wide["category"] = wide["product"].map(PRODUCTS)
    return con, wide


def last_complete_month(wide):
    """Latest month in which all 27 member states have reported (a later month is partial)."""
    n = wide[(wide.partner == "WORLD") & (wide.reporter != "EU27_2020")].groupby("month").reporter.nunique()
    return n[n == n.max()].index.max()


def unit_values(wide, scope):
    # both scopes use imports from outside the EU: the EU aggregate would otherwise count
    # goods twice when they are imported into one member state and shipped on to another
    if scope == "DE":
        d = wide[(wide.reporter == "DE") & (wide.partner == "EXT_EU27_2020")].copy()
    else:
        d = wide[(wide.reporter == "EU27_2020") & (wide.partner == "EXT_EU27_2020")].copy()
    d = d[d.month <= last_complete_month(wide)]
    # choose the quantity base per product once: pieces if recorded for most months
    base = {}
    for p, g in d.groupby("product"):
        share_pieces = (g.pieces.fillna(0) > 0).mean()
        base[p] = "pieces" if share_pieces > 0.9 else "kg"
    d["qty"] = [r.pieces if base[r["product"]] == "pieces" else r.kg for _, r in d.iterrows()]
    d = d[(d.value_eur > 0) & (d.qty > 0)].copy()
    d["uv"] = d.value_eur / d.qty
    d["base"] = d["product"].map(base)
    return d.sort_values(["product", "month"]), base


def chain(d):
    """Chained, value-weighted category index from product unit values."""
    d = d.copy()
    d["month_dt"] = pd.to_datetime(d.month)
    d = d.sort_values(["product", "month_dt"])
    d["prev_month"] = d.groupby("product").month_dt.shift(1)
    d["prev_uv"] = d.groupby("product").uv.shift(1)
    d["prev_value"] = d.groupby("product").value_eur.shift(1)
    consecutive = d.prev_month == d.month_dt - pd.offsets.MonthBegin(1)
    d = d[consecutive].copy()
    d["dlog"] = np.log(d.uv / d.prev_uv)
    dropped = d[d.dlog.abs() > MAX_STEP]
    d = d[d.dlog.abs() <= MAX_STEP]
    d["w"] = (d.value_eur + d.prev_value) / 2
    out = []
    for cat, g in d.groupby("category"):
        usual = g.groupby("month_dt").w.sum().median()
        for m, gm in g.groupby("month_dt"):
            cover = gm.w.sum() / usual
            out.append({"category": cat, "month": m, "dlog": np.average(gm.dlog, weights=gm.w),
                        "coverage": cover, "n_products": len(gm)})
    s = pd.DataFrame(out).sort_values(["category", "month"])
    s["level"] = s.groupby("category").dlog.cumsum()
    return s, dropped


def rebase(df, col="value", key="series"):
    """Rebase every series to its 2021 average = 100."""
    df = df.copy()
    base = df[df.month.dt.year == 2021].groupby(key)[col].mean()
    df[col] = df[col] / df[key].map(base) * 100
    return df


def official():
    rows = json.loads((RAW / "eurostat_price_indices.json").read_text())
    df = pd.DataFrame(rows)
    df = df[df.time.str.match(r"^\d{4}-\d{2}$")]
    df["month"] = pd.to_datetime(df.time)
    df["series"] = df.series + ":" + df.code
    return df[["series", "month", "value"]]


def main():
    con, wide = load_comext()
    quality = {"rows_raw": int(len(wide)), "latest_month_downloaded": sorted(wide.month.unique())[-1],
               "last_complete_month": last_complete_month(wide)}
    frames = []
    for scope in ("DE", "EU"):
        d, base = unit_values(wide, scope)
        s, dropped = chain(d)
        quality[f"{scope}_quantity_base"] = base
        quality[f"{scope}_dropped_steps"] = int(len(dropped))
        quality[f"{scope}_kept_steps"] = int(len(d))
        quality[f"{scope}_low_coverage_months"] = {c: [m.strftime("%Y-%m") for m in g.month]
                                                   for c, g in s[s.coverage < LOW_COVERAGE].groupby("category")}
        s["series"] = f"uv_{scope}:" + s.category
        s["value"] = np.exp(s.level)
        frames.append(s[["series", "month", "value", "coverage", "n_products"]])
    uv = rebase(pd.concat(frames))
    off = rebase(official())
    series = pd.concat([uv, off], ignore_index=True)
    series["month"] = series.month.dt.strftime("%Y-%m")
    series.to_csv(OUT / "series.csv", index=False)
    (OUT / "quality.json").write_text(json.dumps(quality, indent=2, default=str))
    print(series.groupby("series").month.agg(["min", "max", "count"]))
    print(json.dumps({k: v for k, v in quality.items() if "base" not in k}, indent=2, default=str))


if __name__ == "__main__":
    main()
