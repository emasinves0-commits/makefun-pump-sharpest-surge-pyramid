// Titik masuk entri Pump.fun 6h Paper Sprint "Sharpest Surge Pyramid".
//
// Grader menjalankan file ini dengan `node /bot/main.ts`. Shim vendored
// di vendor/makefun-bot.ts memegang protokol kabel: ia melakukan
// jabat tangan hello, lalu menyerahkan tiap batch event rantai untuk
// satu slot ke callback di bawah dan mengirim balik order apa pun yang
// keluar. Semua keputusan trading hidup di strategy.ts; file ini hanya
// menyambungkan instance strategi ke shim. Tidak ada API khusus Bun,
// jadi file yang sama berjalan di Node 22 maupun Bun.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

const pyramid = createStrategy(DEFAULT_PARAMS);

await runBot({
  onBatch: (state, batch) => pyramid.onBatch(state, batch),
});
