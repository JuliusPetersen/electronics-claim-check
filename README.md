# Electronics price claim check

A supplier asks for more money on an electronic module and points to memory chips. This tool splits the claim by what the module is made of and checks each line against public price data. A memory price increase can justify an increase on the memory share of the module, but not on the whole invoice.

Live page: https://electronics-claim-check.bot-pulse.workers.dev (not published yet)

## What it does
- You enter the unit price, the increase asked, when the price was last agreed and the cost share of each line (memory, other ICs, diodes and transistors, passives, bare board, connectors, copper, plastics).
- Each line moves with its own series since that month. The page shows how many points public prices support, how much of the claim still needs evidence (per unit and per year), and an index clause with one line per cost block.
- Everything is computed in the browser from `public/data.json`. Nothing you type leaves the page.

## What the data shows (Eurostat releases of November 2026)
- Since mid-2025, EU memory imports from outside the EU roughly tripled in value per piece: +204% between the three-month averages to June 2025 and to August 2026. With looser noise filters the figure is 204 to 243%, for Germany alone 187%. The German producer price index for electronic components (NACE 26.11) rose 12% from June 2025 to August 2026, the German import price index for the same goods 16%.
- So the index a contract names decides who pays. For a module where memory is 10% of the price, a clause on the broad index pays 19.3 points less than the module's costs justify if everything else moves with that index. If labour, overhead and margin (35% of the price) stay flat, the gap is 15.2 points.
- Memory's 12-month move to August 2026 was +189%. The largest 12-month move between 2018 and mid-2025 was +40%. A ±15% collar would never have triggered on the broad component index, but memory left that band in 41% of all 12-month windows since 2018 and copper in 22%. The windows overlap, so that is about eight independent years.
- No forecast I tested beat the assumption that prices stay where they are, 12 months ahead. Across six series the average miss was 11.2% for no change, 11.9% for half of the last 12-month move and 14.8% for gradient boosting with quantile loss. With about five independent years per series that is no proof that no change is better, but there is no evidence the model is. So the tool recommends an index line with a quarterly review and a collar per line for memory and copper rather than a fixed 2027 price.

- Roland Berger's article of 30 Oct 2026 ranks the pressure points without numbers. In the data to August 2026, memory as the hotspot (+204%), copper as volatility (+33%) and resins as stable (plastics +12%) all hold. Its watch on polyamides does not show yet, because PA6/PA66 imports from outside the EU fell 11% per kg. The high end of chips and laminates cannot be seen in customs codes.

## How the idea changed
- The first plan was a generic claim checker against one producer price index. The prior-art search found pricegap, an open-source tool from November 2026 that does exactly that, and consulting tools such as Inverto's Price Development Challenger that split costs inside client work. So I narrowed the project to what none of them show in the open: memory-specific public data, how far the broad index misses, and a back-test of collars and forecasts.
- The first version of the series dropped months where some customs codes were missing. That silently set the price change of those months to zero. Now those months stay in the chain and are flagged in `data/processed/quality.json`.
- I expected the forecast to give a usable 2027 band. It did not, and that finding became the recommendation.
- A review of the method that I ran with Claude caught three data problems before publishing. September 2026 was in the series although only 9 of 27 countries had reported, so the tool showed a different memory number than the findings below it. The EU series summed all member states' imports and so counted goods twice that move on inside the EU. And the gap figure did not say what it assumed about labour and margin. The series now stop at the last complete month, use imports from outside the EU, and the page states both gap variants.

## Not validated yet
- A unit value is not a price. It also moves when the mix of chips changes. For large DRAM, imports from outside the EU rose 276% per piece and 564% per kilogram between April to June 2025 and June to August 2026. The direction is clear, the size depends on the unit and on the noise filter.
- A contract should not name a customs unit value, which comes about six weeks late and is revised. It is the fact base for the negotiation. The clause then names a published price index.
- No buyer or supplier has used it on a real claim. The example shares on the page are made up to show how it works.
- German producer prices for loaded electronic boards (NACE 26.12) rose 57% from June 2025 to August 2026, the EU index 10% (Eurostat sts_inppd_m). I have not found the cause.
- The back-test uses final revised data, not the data as first published, and the noise filter and code list were chosen on the full sample.

## Data and method
- Eurostat Comext DS-045409: monthly imports for 23 CN8 codes, 2017 to August 2026, for the EU from outside the EU, for each of the 27 member states and for Germany by partner country, about 450,000 data points. Unit value per piece where Eurostat records pieces, else per kilogram. Category changes are value-weighted chains over the codes traded in both months. Single-month jumps above 60% are dropped as recording noise, and the page uses a three-month average.
- Eurostat producer prices (sts_inppd_m) and import prices (sts_inpi_m) for Germany, 2021 = 100, plus EU producer prices for loaded boards.
- Why the memory figure moved from +119% to +204% between versions: summing all member states' imports from the world counts goods twice when they are re-shipped inside the EU, at different declared values. Imports from outside the EU into the EU as a whole avoid that.
- The transformation is plain SQL in DuckDB (`analysis/build_series.py`), kept to standard SQL so it can move to Databricks SQL. I have not run it there yet.
- Back-test: forecasts made every month from January 2021, 12 months ahead, trained only on data known at the time.

## Run it
```
python3 -m venv .venv && .venv/bin/pip install pandas numpy scikit-learn duckdb
python3 -I analysis/fetch_data.py        # downloads and caches the public data
.venv/bin/python analysis/build_series.py
.venv/bin/python analysis/analyse.py
.venv/bin/python analysis/export_page_data.py
node --test tests/                       # claim logic, bad input, page numbers match the findings
python3 -m http.server 8853 --directory public
```

## Sources
- Roland Berger, Defending product economics through the 2026-2028 electronics repricing cycle, 30 Oct 2026. The rule this page applies comes from there.
- Eurostat Comext and short-term business statistics, accessed 29 Nov 2026, reused under the Eurostat copyright notice.
- TrendForce press release, 30 Sep 2026, on 4Q26 DRAM and NAND contract prices.
- Prior art: pricegap (GitHub, Nov 2026), Inverto Price Development Challenger, Pactum.

Built by [Julius Petersen](https://www.linkedin.com/in/julius-petersen-is), MSc student at Nova SBE, Lisbon, with Claude Code. Independent work, not affiliated with or endorsed by Roland Berger or any company named here. Not procurement or legal advice.
