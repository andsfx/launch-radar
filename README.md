# Launch Radar

A pre-token value board for DeFi protocols: what a protocol's future token would be
worth if its record stayed as it is, what farming it nets per hour after the drop,
the fees and the wait, and the exact steps to farm it.

![](https://make.fun/badge/token-radar-01.svg)
![](https://make.fun/badge/token-radar-01/andsfx/launch-radar/rank.svg)
![](https://make.fun/badge/token-radar-01/andsfx/launch-radar/reward.svg)

Entered in [token-radar-01 on make.fun](https://make.fun/c/token-radar-01).

## How it works

`main.ts` reads the sealed snapshot at `/input/snapshot.json`, fits one value curve
on the live comparable tokens inside it (log size curve, category premiums, damped
growth, age curve), scores every pre-token protocol, and writes:

- `/output/board.json` - the ranked board (200 rows: the 40 watchlist protocols plus
  160 early radar finds below the floor)
- `/output/data.js` - the dashboard's data, including out-of-sample evidence computed
  at build time (leave-one-out and walk-forward value miss, Brier score on launch
  odds, range honesty, bootstrap sign holds)
- `/output/dashboard/` and `/output/screenshots/` - the static dashboard and its views
- `/output/dossier.json` - the judge's dossier via `buildDossier` from
  `vendor/makefun-board.ts`

## The model (radar-2)

1. Fit `log(mcap) ~ a + b*log(tvl) + category + age` on live comps (ridge, pure JS).
2. Score pre-token protocols: size curve x category premium x damped 7-day growth x
   age curve.
3. Launch odds from the live base rate plus a category prior, checked with a Brier
   score on the comps.
4. P25-P75 value ranges from 200 fixed-seed bootstrap refits.
5. Net EV per protocol: implied value times the drop share, minus fees, minus the
   T-bill opportunity cost over the hold; FARM at $25/h net or better.
6. Every row carries 6-9 concrete farming steps with a cost and a time each.

## The dashboard

Dark editorial board with four tabs: BOARD (sortable, filterable table with P25-P75
range bars and verdict badges), LIVE TRADES (the comps the curve was fit on),
METHODOLOGY (the evidence and the formulas), and SANDBOX (reprice the whole board
with your own capital and pool share). Every row opens a detail view with the full
build-up, comparable trades, a drop-share x deposit sensitivity matrix, and a
numbered farm plan.

## Reproduce

```
node main.ts --input /input/snapshot.json
```

Deterministic: two runs produce byte-identical outputs. No network, no dependencies.
