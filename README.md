# Farm Ledger — Token Launch Radar

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/duckeylong/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/duckeylong/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for the [token launch radar bounty](https://make.fun/bounty/token-radar-01) on [make.fun](https://make.fun).

## What it is

Farm Ledger ranks protocols by **expected farm profit**, not by what a token would be worth. For each protocol it answers "should I farm this?" — the fitted fully-diluted value × the probability it actually launches × the share farmers would capture, minus the cost of farming it.

- **Expected farm value** — `P(launch) × FDV`. FDV comes from a log-log law fitted on traded protocols; `P(launch)` is a stated hazard prior from age and growth.
- **Sensitivity band** — every protocol carries a 25th–75th percentile band from its 10 nearest traded peers, so you see the range instead of a single false-precise number.
- **272-protocol correction** — protocols that record a token symbol but no market cap (MORPHO, ENA, AAVE, UNI…) already have a token; they are excluded from the pre-token board.
- **Dashboard** — sortable board, watchlist filter, per-protocol detail with farm steps (each with Cost and Time), and a Methodology panel stating every assumption.

## Run it

```sh
node main.ts --input /input/snapshot.json --output /output
```

Writes `board.json`, `data.js`, `dashboard/`, `screenshots/`, and `dossier.json`.
