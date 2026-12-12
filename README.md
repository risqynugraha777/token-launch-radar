# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/risqynugraha777/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/risqynugraha777/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over the sealed DefiLlama snapshot (758 protocols, as of 2026-11-14). Every protocol is accounted for in exactly one lane: **198 ranked** pre-token protocols, **416 token-live**, and **144 set aside** (bridges, liquid staking/restaking, restaked BTC, CEXs, versioned and wrapped/staked products of tokens that already trade — each with its reason). 198 + 416 + 144 = 758. The full 40-protocol watchlist sits inside the ranked lane.

The board ranks by **expected value = value if launched × launch odds**, and shows both terms.

- **Value if launched** is a Huber size curve, log(market cap) = intercept + slope × log(TVL), fitted to the 128 snapshot protocols that already trade (slope 0.62: value grows slower than TVL), with shrunken per-category residual adjustments, peer-group fallbacks, and growth/maturity multipliers. Held out two ways on the peers, curve refit each time: leave-one-out median miss ×3.00 (plain least squares ×3.05, which is why Huber is the curve) and walk-forward over listing dates ×2.63 over 48 later launches.
- **Launch odds** come from the peers' own record: of the 518 protocols with a known listing date that are token-live or in the ranked lane, 327 record a token. A logistic regression over size, age, growth, chain count and the category's token rate estimates the odds a ranked protocol joins them. Held out two ways with the whole pipeline refit per fold: 5-fold AUC 0.82 / Brier 0.164, 10-fold AUC 0.82 / Brier 0.164 (in-sample 0.86 / 0.146).
- Each row also carries a bootstrap rank range (200 resamples over the value peers, fixed seed, odds held), a peer-family value range, and an 8-step farm plan priced net per active hour under one stated scenario (position earns 0.002% of expected launch value, pays its gas and a 5% carry): FARM / MARGINAL / SKIP verdicts.

No protocol name is special-cased; one fitted function scores every row, and the dashboard recomputes each row's value and odds from its own figures and checks them against board.json.

The dashboard in `dashboard/` is fully static (no network): an evidence-first cover with the ledger and held-out skill, the ranked board with search, category filter and sorting, token-live and set-aside lanes, and a per-protocol detail view with the model inputs and farm plan.

## Run it

```sh
node main.ts --input <snapshot.json|directory> --output out
```

Needs Node.js 22.18 or later. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory. Deterministic: the same snapshot always produces the same board.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
