"""Download the public price data behind the claim check.

Sources (all free, no key):
- Eurostat Comext DS-045409: monthly imports by CN8 product, value in EUR and
  supplementary quantity (pieces for chips), for every EU reporter and, for
  Germany, by partner country.
- Eurostat sts_inppd_m: producer prices, domestic market, by NACE.
- Eurostat sts_inpi_m: import prices by CPA (Germany, all and non-EU origin).
- ECB: EUR/USD reference rate, monthly average.


Every response is cached in .cache/ so a rerun costs nothing.
Run: python3 -I analysis/fetch_data.py
"""
import json
import pathlib
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
RAW = ROOT / "data" / "raw"
CACHE.mkdir(exist_ok=True)
RAW.mkdir(parents=True, exist_ok=True)

COMEXT = "https://ec.europa.eu/eurostat/api/comext/dissemination/statistics/1.0/data/DS-045409"
STS = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
START = "2017-01"

# CN8 codes for the bill-of-material categories of an electronic module.
PRODUCTS = {
    # memory
    "85423239": "memory", "85423231": "memory", "85423261": "memory",
    "85423269": "memory", "85423290": "memory", "85423245": "memory",
    "85423275": "memory", "85423219": "memory",
    # processors, controllers, other logic and analog ICs
    "85423190": "logic", "85423111": "logic", "85423990": "logic",
    "85423390": "logic",
    # discretes
    "85412900": "discretes", "85411000": "discretes",
    # passives
    "85322400": "passives", "85332100": "passives",
    # bare printed circuit boards
    "85340011": "pcb", "85340019": "pcb", "85340090": "pcb",
    # connectors
    "85366930": "connectors", "85366990": "connectors",
    # copper and resin as raw materials
    "74031100": "copper", "39081000": "resin",
}
EU27 = ("AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT "
        "RO SE SI SK").split()
NACE = ["C2611", "C2612", "C261", "C2444", "C2016", "C2732", "C2733", "C26"]
CPA = ["CPA_C2611", "CPA_C2612", "CPA_C261", "CPA_C2444", "CPA_C2016",
       "CPA_C2732", "CPA_C2733", "CPA_C26"]


def get(url, name):
    path = CACHE / name
    if path.exists():
        return path.read_bytes()
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "claim-check-research"})
            with urllib.request.urlopen(req, timeout=120) as r:
                body = r.read()
            path.write_bytes(body)
            time.sleep(0.3)
            return body
        except Exception as e:  # network hiccup: wait and retry
            print("retry", name, e)
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"failed: {url}")


def flatten(js):
    """Turn a JSON-stat 2.0 response into a list of dict rows."""
    ids, size = js["id"], js["size"]
    cats = []
    for d in ids:
        idx = js["dimension"][d]["category"]["index"]
        cats.append([k for k, _ in sorted(idx.items(), key=lambda kv: kv[1])])
    strides = []
    acc = 1
    for s in reversed(size):
        strides.insert(0, acc)
        acc *= s
    rows = []
    for k, v in js.get("value", {}).items():
        k = int(k)
        row = {}
        for dim, stride, values in zip(ids, strides, cats):
            row[dim] = values[(k // stride) % len(values)]
        row["value"] = v
        rows.append(row)
    return rows


def comext():
    from concurrent.futures import ThreadPoolExecutor
    params = [("flow", "1"), ("freq", "M"), ("indicators", "VALUE_IN_EUROS"),
              ("indicators", "SUPPLEMENTARY_QUANTITY"), ("indicators", "QUANTITY_IN_100KG"),
              ("sinceTimePeriod", START)]
    jobs = []
    for code in PRODUCTS:
        for rep in EU27:  # every EU reporter, imports from the whole world
            q = urllib.parse.urlencode(params + [("reporter", rep), ("partner", "WORLD"), ("product", code)])
            jobs.append((f"{COMEXT}?{q}", f"cx2_{code}_{rep}_WORLD.json", False))
        # EU as a whole, imports from outside the EU (no double counting of intra-EU re-shipments)
        q = urllib.parse.urlencode(params + [("reporter", "EU27_2020"), ("partner", "EXT_EU27_2020"), ("product", code)])
        jobs.append((f"{COMEXT}?{q}", f"cx2_{code}_EU27_EXT.json", False))
        q = urllib.parse.urlencode(params + [("reporter", "DE"), ("product", code)])  # Germany by partner
        jobs.append((f"{COMEXT}?{q}", f"cx2_{code}_DE_partners.json", True))

    def run(job):
        url, name, partners = job
        rows = flatten(json.loads(get(url, name)))
        return [r for r in rows if r["partner"] != "WORLD"] if partners else rows

    out = []
    with ThreadPoolExecutor(max_workers=10) as pool:
        for i, rows in enumerate(pool.map(run, jobs)):
            out += rows
            if i % 50 == 0:
                print(i, "of", len(jobs), len(out), flush=True)
    return out


def sts():
    out = []
    for nace in NACE:
        q = urllib.parse.urlencode({"geo": "DE", "nace_r2": nace, "unit": "I21", "sinceTimePeriod": START})
        js = json.loads(get(f"{STS}sts_inppd_m?{q}", f"ppi_{nace}.json"))
        out += [dict(r, series="producer_DE", code=nace) for r in flatten(js)]
    # EU-wide producer prices for loaded boards, to compare with Germany
    q = urllib.parse.urlencode({"geo": "EU27_2020", "nace_r2": "C2612", "unit": "I21", "sinceTimePeriod": START})
    js = json.loads(get(f"{STS}sts_inppd_m?{q}", "ppi_EU_C2612.json"))
    out += [dict(r, series="producer_EU", code="C2612") for r in flatten(js)]
    for cpa in CPA:
        q = urllib.parse.urlencode({"geo": "DE", "cpa2_1": cpa, "unit": "I21", "sinceTimePeriod": START})
        js = json.loads(get(f"{STS}sts_inpi_m?{q}", f"imp_{cpa}.json"))
        out += [dict(r, series="import_DE_" + r["indic_bt"], code=cpa) for r in flatten(js)]
    return out


def ecb_usd():
    url = ("https://data-api.ecb.europa.eu/service/data/EXR/M.USD.EUR.SP00.A"
           f"?startPeriod={START}&format=csvdata")
    return get(url, "ecb_usd.csv").decode()


def worldbank_copper():
    url = "https://thedocs.worldbank.org/en/doc/18675f1d1639c7a34d463f59263ba0a2-0050012025/related/CMO-Historical-Data-Monthly.xlsx"
    return get(url, "worldbank_pinksheet.xlsx")


if __name__ == "__main__":
    rows = comext()
    (RAW / "comext.json").write_text(json.dumps(rows))
    print("comext rows", len(rows))
    prices = sts()
    (RAW / "eurostat_price_indices.json").write_text(json.dumps(prices))
    print("index rows", len(prices))
    (RAW / "ecb_usd.csv").write_text(ecb_usd())
    try:
        (RAW / "worldbank_pinksheet.xlsx").write_bytes(worldbank_copper())
    except RuntimeError as e:
        print("copper download failed, fetch manually:", e)
