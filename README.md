# Sharpest Surge Pyramid

[![make.fun competition](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A paper-trading bot for the pump.fun bonding-curve replay
(`agent-fun/replay/v2`), built for the 6-hour sprint where the sharpest
trading bot wins: 10 SOL of paper money, ranked by net PnL after every
fee, with guardrails of at least 20 round-tripped coins and at most 50%
drawdown. Only a finish above holding cash is paid.

## Where the money sits

On this tape the money sits in graduations: coins whose real SOL
reserve climbs toward 85 and whose price ends far above the launch
print. A selective bot protects the median window and surrenders the
right tail — and net-PnL ranking pays the right tail. So this bot keeps
entry coverage broad but gated, pyramids only inside profit, and rides
graduations instead of scalping them.

## Entry sleeves

Five shapes can open a main position, each scored and ranked strongest
first (ties broken by mint address):

- **Momentum** — broad flow over a 20-slot window: net inflow, at least
  11 distinct buyers, price up 12–120% and near its window high, flow
  accelerating, reserve growing.
- **Surge** — a strict cap-table sleeve on the 15-slot window: 12+
  buyers, strong net inflow, no buyer above 30% of buys, reserve
  growth at least 50%. Highest stake multiplier (1.5×).
- **Second wave** — a coin that pulled back at least 10% from its peak
  and reclaims 97% of it with fresh short-window flow.
- **Flush recovery** — a coin that flushed to 55% of peak after holding
  12+ SOL of reserve, now bouncing at least 12% off the flush low with
  broad buyers.
- **Reserve velocity** — a mid-curve coin (25–65 SOL reserve, age
  60–350 slots) whose reserve growth is accelerating while short flow
  stays positive, entered before the reclaim prints.

Guards on every entry: 40-slot launch guard against bundle dumps, no
creator-dumped coins, sell ratio and top-buyer share caps (flush
shape exempt), reserve between 4 and 70 SOL, at most 3 entries per
coin, cooldowns after exits (60 slots after a win, 200 after a loss),
and a create-flood detector that raises the momentum bar when launches
spike. Stakes scale with curve depth (0.5 SOL base + 0.02 per SOL of
reserve, capped at 1.5), exposure is capped at 5 SOL, and entries
taper to half size in the final hour and stop 20 minutes before the
window ends.

## Position management

- **Pyramid adds** fund winners only: a position at least +5% in profit
  may add 0.15 SOL when price steps 2% above the last buy and short
  flow is positive, up to its stake target. A position under water
  never receives another lamport.
- **Exits** ride graduations: −15% hard stop, a 25% tranche at +120%,
  a 25% trailing stop armed at +70%, plus creator-sell, flow-fade,
  big-sell, staleness (1200 slots) and maximum-hold (12000 slots)
  exits.
- **Graduation hold**: deep into a profitable graduation (reserve at
  least 50 SOL, position at least +50%) the bot holds through
  completion instead of trailing out of it, exiting only on a 45%
  collapse from peak value or as the curve completes at 84 SOL.
  Selling into the graduation cuts the right tail the ranking pays
  for.
- **Drawdown governor**: stakes scale to 0.7 from 5% drawdown, 0.4
  from 9%, entries stop at 15%, and everything flattens past 28% —
  far inside the 50% guardrail.
- **Guardrail probes**: cheap 0.012 SOL probes on deep, quiet curves
  keep the round-tripped coin count on pace for 60; when slots are
  full and pace is behind, the weakest main position is cut to make
  room.

## Determinism

No clock, no environment, no randomness. Elapsed time comes from event
timestamps, scans walk insertion order with explicit tie-breakers, and
identical input produces identical orders byte for byte.

## Run it

The grader launches the entrypoint directly:

    node main.ts

`main.ts` wires the strategy in `strategy.ts` to the vendored shim in
`vendor/makefun-bot.ts`, which owns the stdin/stdout wire protocol.
The code uses no Bun-only APIs and runs under Node 22 and Bun alike.
To grade locally with the competition kit:

    node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process --worktree

## License

MIT — see `LICENSE`.
