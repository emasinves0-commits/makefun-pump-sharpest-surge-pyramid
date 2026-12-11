# Sharpest Surge Pyramid

A deterministic paper-trading bot for the make.fun Pump.fun 6h Paper
Sprint: 10 SOL of paper money on a 6-hour pump.fun bonding-curve
replay, ranked by net PnL after every fee.

[![make.fun competition](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/emasinves0-commits/makefun-pump-sharpest-surge-pyramid/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Competition: https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3

## Strategy

Most of the money on a pump.fun tape sits in graduations — coins whose
real SOL reserve climbs to about 85 and whose price ends near 14.7x
the launch print. The leaders of previous editions of this template
reached +15 to +19 SOL by trading 86–196 coins with several hundred
fills: broad entry coverage, pyramids that grow only inside profit,
and exits that ride the graduation. This bot is built to that shape.

Nothing is bought in a coin's first 25 slots: launches that young are
mostly bundle flow that dumps on the next buyer. After the guard, a
coin is bought only on broad, accelerating buy flow — several distinct
buyers, no single wallet dominating, net SOL flowing in, the creator
not selling. Entries start at 2.5 SOL of real reserve with a small
0.2 SOL initial stake, because the first version's fills arrived
after much of the move had already happened. Six entry shapes are taken: fresh momentum near the
window high; the cap-table surge (twelve or more distinct buyers, at
least 1.8 SOL of short-window net inflow, reserve up by half — taken
at a boosted stake); reserve-velocity recovery (a mid-curve coin at
25–65 SOL of reserve, age 60–350 slots, whose reserve growth is
accelerating on positive flow); a dip that holds above its window low
on returning flow; the second wave (a run that pulled back at least
10%, then reclaimed its high); and the flush recovery (a run that
reached at least 12 SOL of real reserve, collapsed to 55% of its high
price, then bounced 12% off the flush low on broad buying — the
bundle has left and the cap table is surging back).

Positions pyramid only inside profit: adds require the position to be
at least 5% ahead and a fresh 2% price step, at a flat size — winners
get funded, losers are never averaged down. Deep in a graduation
(position at least +50%, real reserve at least 40 SOL) the stake
target is re-earned from the coin's current reserve depth, capped
per mint at 5% of real reserve so the exit stays liquid: size is
granted by reserve milestones, never upfront. When every main slot
is taken and a strong fresh candidate appears, the weakest flat
position whose reserve stopped climbing is evicted so capital
rotates to the stronger cohort. Exits ride graduations: a
−15% hard stop, a 25% tranche at +90%, a 25% trailing stop armed at
+70%, and creator-sell, flow-fade, big-sell, staleness and
maximum-hold exits. Deep into a profitable graduation (reserve at
least 50 SOL, position at least +50%) the bot holds through the
completion instead of trailing out of it, exiting only on a 45%
collapse from peak value or as the curve completes. A drawdown
governor halves stakes from 5% drawdown and stops entries at 15%,
well inside the 50% guardrail. Cheap probes on deep, quiet curves
keep the round-tripped coin count well ahead of the 20-coin bar, and
winning exits may re-enter after 60 slots.

The bot is a pure function of the replay batches: no clock, no
randomness, no network. Two runs over the same data emit
byte-identical orders.

## Layout

- `main.ts` — entrypoint the grader runs (`node /bot/main.ts`)
- `strategy.ts` — the trading strategy and its parameters
- `vendor/makefun-bot.ts` — the kit's replay protocol shim, vendored as-is
