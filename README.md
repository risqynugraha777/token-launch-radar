# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/risqynugraha777/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/risqynugraha777/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot (758 protocols, as of 2026-11-14). It ranks 200 pre-token protocols by implied launch value — the full 40-protocol watchlist above the $50M TVL floor plus 160 early candidates below it — and sets the 24 already-trading protocols aside with their real market caps.

The model (radar-2) does not use a flat multiple. It fits a size curve, log(market cap) = intercept + slope x log(TVL), by least squares over the 128 snapshot protocols that already trade a token (fitted slope 0.6343: value grows slower than TVL), then adjusts each category by its own peers' median residual, shrunk toward the curve when peers are few, with peer-group fallbacks for thin categories. Growth (7d TVL change) and maturity (age with no token) multipliers apply on top. Every row also carries a value range: the interquartile spread of its peer family's residuals around the curve, plus a 7-step farm plan whose final step is a budget check that totals the plan's own gas estimate. No protocol name is special-cased; one fitted function scores every row, and the dashboard recomputes each row from its own figures and checks it against board.json.

The dashboard in `dashboard/` is fully static (no network): the ranked board with search, category filter and sorting, a per-protocol detail view with the model's inputs, the peer-family range and the farm plan, and a live-token view.

## Run it

```sh
node main.ts --input <snapshot.json|directory> --output out
```

Needs Node.js 22.18 or later. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory. Deterministic: the same snapshot always produces the same board.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
