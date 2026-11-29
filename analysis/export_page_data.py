"""Write public/data.json: the monthly series the page uses and the findings.

The page computes every claim in the browser from these series; nothing is
precomputed per user input. Unit-value series are the 3-month means used in the
analysis.
Run: .venv/bin/python analysis/export_page_data.py
"""
import json
import pathlib
import sys

import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "analysis"))
from analyse import PRIMARY, load, smooth  # noqa: E402

# per bill-of-material line: the default series and the alternatives a user can pick
OPTIONS = {
    "memory": ["uv_EU:memory", "uv_DE:memory", "producer_DE:C2611", "import_DE_PRC_IMP:CPA_C2611"],
    "logic": ["producer_DE:C2611", "import_DE_PRC_IMP:CPA_C2611"],
    "discretes": ["producer_DE:C2611", "import_DE_PRC_IMP:CPA_C2611"],
    "passives": ["producer_DE:C2611", "import_DE_PRC_IMP:CPA_C2611"],
    "pcb": ["uv_EU:pcb", "uv_DE:pcb", "producer_DE:C2611"],
    "connectors": ["producer_DE:C2733", "import_DE_PRC_IMP:CPA_C2733"],
    "copper": ["producer_DE:C2444", "import_DE_PRC_IMP:CPA_C2444", "uv_EU:copper"],
    "resin": ["producer_DE:C2016", "import_DE_PRC_IMP:CPA_C2016", "uv_EU:resin"],
}
LABELS = {
    "uv_EU:memory": "Memory chips, EU imports from outside the EU, value per piece or kg (Comext, 8 CN codes)",
    "uv_DE:memory": "Memory chips, German imports from outside the EU, value per piece or kg (Comext)",
    "producer_DE:C2611": "Electronic components, German producer prices (Eurostat, NACE 26.11)",
    "import_DE_PRC_IMP:CPA_C2611": "Electronic components, German import prices (Eurostat, CPA 26.11)",
    "uv_EU:pcb": "Bare printed circuit boards, EU imports from outside the EU, value per kg (Comext 8534)",
    "uv_DE:pcb": "Bare printed circuit boards, German imports from outside the EU, value per kg (Comext 8534)",
    "producer_DE:C2733": "Wiring devices incl. connectors, German producer prices (NACE 27.33)",
    "import_DE_PRC_IMP:CPA_C2733": "Wiring devices incl. connectors, German import prices (CPA 27.33)",
    "producer_DE:C2444": "Copper, German producer prices (NACE 24.44)",
    "import_DE_PRC_IMP:CPA_C2444": "Copper, German import prices (CPA 24.44)",
    "uv_EU:copper": "Refined copper cathodes, EU imports from outside the EU, value per kg (Comext 7403 11)",
    "producer_DE:C2016": "Plastics in primary forms, German producer prices (NACE 20.16)",
    "import_DE_PRC_IMP:CPA_C2016": "Plastics in primary forms, German import prices (CPA 20.16)",
    "uv_EU:resin": "Polyamides PA6/PA66, EU imports from outside the EU, value per kg (Comext 3908 10)",
    "producer_DE:C2612": "Loaded electronic boards, German producer prices (NACE 26.12)",
}


def main():
    _, wide = load()
    sm = smooth(wide, [c for c in wide.columns if c.startswith("uv_")])
    sm = sm[sm.index >= "2019-01-01"]
    keep = sorted(set(sum(OPTIONS.values(), [])) | {"producer_DE:C2612"})
    series = {}
    for c in keep:
        s = sm[c].dropna()
        series[c] = {"label": LABELS[c], "start": s.index[0].strftime("%Y-%m"),
                     "values": {m.strftime("%Y-%m"): round(float(v), 2) for m, v in s.items()}}
    findings = json.loads((ROOT / "data" / "processed" / "findings.json").read_text())
    findings.pop("forecast_next12_not_trusted", None)  # the model lost to no change, so the page does not show it
    for k in list(findings):
        if k.startswith("rolling_gap"):
            findings[k].pop("series", None)
    out = {"generated": pd.Timestamp.now().strftime("%Y-%m-%d"), "primary": PRIMARY, "options": OPTIONS,
           "series": series, "findings": findings}
    (ROOT / "public").mkdir(exist_ok=True)
    (ROOT / "public" / "data.json").write_text(json.dumps(out, separators=(",", ":")))
    print("series", len(series), "bytes", (ROOT / "public" / "data.json").stat().st_size)


if __name__ == "__main__":
    main()
