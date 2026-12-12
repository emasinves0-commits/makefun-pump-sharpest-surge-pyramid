# Sharpest Surge Pyramid

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A pump.fun 6-hour paper-sprint trading bot built for the make.fun replay
harness. It reads the live tape of every young bonding curve, scores the
shapes that historically precede a graduation run, and pyramids into the
winners instead of spraying size everywhere.

## How it trades

- **Entry sleeve.** Five shapes compete for a handful of main slots:
  momentum breakouts near the window high, buyer-surge bursts, shallow dips
  that reclaim, second waves after a pullback, high-velocity reserves, plus a
  flush-bounce shape for capitulated coins that snap back off their low.
  Candidates are scored on net flow, distinct buyers, and shape bonuses, and
  only the best few are bought.
- **Pyramid only in profit.** Adds happen only when a position is already up
  and the tape still pushes the price through the last buy. Once a position
  is up 1.5x with at least 40 SOL of live reserve behind it, the stake
  target is re-staged from the current reserve depth (capped at 5% of that
  reserve), so fast graduations get filled instead of frozen at entry size.
- **Cohort rotation.** When every main slot is taken and a fresh candidate
  scores strongly, the weakest flat position — old, underwater-ish, with a
  stalled reserve — is evicted to make room.
- **Graduation holds.** Positions riding a curve past 50 SOL of real reserve
  are held through noise and only cut on a deep drawdown from their peak or
  an 84 SOL reserve print.
- **Risk governor.** Portfolio drawdown scales every stake down (0.7x past
  5%, 0.4x past 9%, no new entries past 15%) and flattens the whole book past
  28%. Creator dumps, stop-losses, take-profit tranches, trailing stops, and
  stale-tape exits run before any new buying each batch.
- **Probe guardrail.** Tiny 0.012 SOL probes on deep, active curves keep the
  round-tripped coin count on pace for the competition guardrails, cutting
  the weakest main position first if the position cap is in the way.

## Running it

The bot speaks the agent-fun/replay/v2 protocol on stdin/stdout through the
vendored shim in `vendor/makefun-bot.ts`. With Node 22.18 or newer:

```
node main.ts
```

Grade it locally with the competition kit:

```
node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process
```

## Layout

- `main.ts` — entrypoint; wires the strategy into the vendor shim.
- `strategy.ts` — the full strategy: tape tracking, flow windows, the shape
  sleeve, exits, pyramiding with earned-size staging, cohort eviction, and
  the probe guardrail.
- `vendor/makefun-bot.ts` — the unmodified replay/v2 shim from the kit SDK.

The strategy is deterministic: no clock, no environment reads, no randomness
outside the harness seed, so both grading runs produce identical action logs.
