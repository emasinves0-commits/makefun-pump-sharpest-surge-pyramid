// Entrypoint for the Sharpest Surge Pyramid bot. The vendor shim owns the
// stdin/stdout wire protocol; this file only wires the strategy into it.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const strategy = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});
