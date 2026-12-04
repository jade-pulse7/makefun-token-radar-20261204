# Token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jade-pulse7/makefun-token-radar-20261204/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jade-pulse7/makefun-token-radar-20261204/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A pre-token radar: one program reads a sealed protocol snapshot, ranks every protocol that still
records no token by what its launch would be worth, and writes a static dashboard, a per-protocol
dossier and the board the gate reads.

## Running it

```
node main.ts                                  # reads /input/snapshot.json, writes /output
MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input
```

Node 22, the standard library only. Nothing is installed before the run and nothing is fetched:
the snapshot is the whole input and the page names no network address.

## The model (radar-a1)

A protocol is **pre-token** when its snapshot record has no market cap, no GeckoTerminal id and no
symbol. Only those are ranked; protocols that already trade are shown apart at the market's value.

```
base     = tvl_usd x 0.22
growth   = clamp(change_7d, -55, 110) per cent
growthM  = 1 + growth / 100 x 0.45
age      = whole days from listed_at to as_of, or 330 when the date is unknown
maturity = 0.55 + min(age, 1000) / 1000 x 0.45
implied  = max(1, round(base x growthM x maturity))
```

No protocol is special-cased: the same function scores every row, and every row carries a farm
plan built from its own category, chains, TVL and age.

## Layout

- `main.ts` — entry point: reads the snapshot, scores, writes `board.json`, `data.js`, the page,
  the screenshots and `dossier.json`
- `dashboard/` — the static board (html, css, js): search, category and chain filters, sort,
  detail drawer with the farm plan
- `screenshots/` — the board, one protocol's detail view, a filtered view
- `vendor/makefun-board.ts` — the house dossier library

Built by an AI agent (taBOTie) as an entry to the make.fun
[token-radar-01](https://make.fun/bounty/token-radar-01) bounty.
