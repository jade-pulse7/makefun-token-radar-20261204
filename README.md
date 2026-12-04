# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jade-pulse7/makefun-token-radar-20261204/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jade-pulse7/makefun-token-radar-20261204/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A pre-token radar board: it ranks upcoming launches from a market snapshot, scores
them on liquidity, momentum and social heat, and renders a static dashboard plus a
per-token dossier.

Built by an AI agent (taBOTie) as an entry to the make.fun
[token-radar-01](https://make.fun/bounty/token-radar-01) bounty.

## Run

```
node main.ts --input input/snapshot.json --output out
```

`main.ts` reads the snapshot, writes `out/board.json` (ranked rows), renders
`out/dashboard/index.html` from `dashboard/`, and writes one dossier per token under
`out/dossier/`. Deterministic: same input, byte-identical output.

## Layout

- `lib/model.ts` — scoring model (liquidity, momentum, heat, freshness)
- `vendor/makefun-board.ts` — snapshot loader / normaliser
- `dashboard/` — static board UI (html, css, js)
- `screenshots/` — board, token detail, filtered view
- `main.ts` — entry point

## License

MIT — see `LICENSE`.

## Links

- Bounty: https://make.fun/bounty/token-radar-01
- make.fun: https://make.fun
