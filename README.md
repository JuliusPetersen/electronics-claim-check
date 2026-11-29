# Electronics price claim check

A supplier asks for more money on an electronic module and points to memory chips. This tool splits the claim by what the module is made of and checks each line against public price data. A memory price increase can justify an increase on the memory share of the module, but not on the whole invoice.

Live page: https://electronics-claim-check.bot-pulse.workers.dev (not published yet)

## What it does
- You enter the unit price, the increase asked, when the price was last agreed and the cost share of each line (memory, other ICs, diodes and transistors, passives, bare board, connectors, copper, plastics).
- Each line moves with its own series since that month. The page shows how many points public prices support, how much of the claim still needs evidence (per unit and per year), and an index clause with one line per cost block.
- Everything is computed in the browser from `public/data.json`. Nothing you type leaves the page.

## What the data shows (as of the Eurostat release of November 2026)
- From June 2025 to August 2026, EU import values of memory chips rose 119% per piece. The German producer price index for electronic components (NACE 26.11) rose 12%. A clause on the broad index therefore pays 10.8 points less than the memory line alone justifies for a module where memory is 10% of the price.
- Memory's 12-month move to September 2026 was +145%. The largest 12-month move between 2018 and mid-2025 was +34%. A ±15% collar would never have triggered on the broad component index, but memory left that band in 35% of all 12-month windows since 2018.
- No forecast I tested beat the simple assumption that prices stay where they are, 12 months ahead. Across six series the average miss was 9.5% for no change, 10.1% for momentum and 11.0% for gradient boosting with quantile loss. Only 50 to 64% of actual moves fell inside the 80% bands. So the page recommends an index line with a quarterly review for memory, boards and copper rather than a fixed 2027 price.

## How the idea changed
- The first plan was a generic claim checker against one producer price index. The prior-art search found pricegap, an open-source tool from November 2026 that does exactly that, and consulting tools such as Inverto's Price Development Challenger that split costs inside client work. So I narrowed the project to what none of them show in the open: memory-specific public data, how far the broad index misses, and a back-test of collars and forecasts.
- The first version of the series dropped months where some customs codes were missing. That silently set the price change of those months to zero. Now those months stay in the chain and are flagged in `data/processed/quality.json`.
- I expected the forecast to give a usable 2027 band. It did not, and that finding became the recommendation.

## Not validated yet
- A unit value is not a price. Value per piece also rises when buyers move to larger memory chips. For large DRAM, EU import value rose 239% per piece and 110% per kilogram between April to June 2025 and June to August 2026. The direction is clear, the size is uncertain.
- No buyer or supplier has used it on a real claim. The example shares on the page are made up to show how it works.
- German producer prices for loaded electronic boards rose 57% from June 2025 to August 2026, against about 10% in the EU. I have not found the cause.

## Data and method
- Eurostat Comext DS-045409: monthly imports of all 27 EU countries for 23 CN8 codes, 2017 to September 2026, about 440,000 data points. Unit value per piece for memory, per kilogram for bare boards, copper cathodes and polyamides. Category changes are value-weighted chains over the codes traded in both months. Single-month jumps above 60% are dropped as recording noise, and the page uses a three-month average.
- Eurostat producer prices (sts_inppd_m) and import prices (sts_inpi_m) for Germany, 2021 = 100.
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
