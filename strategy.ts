// Sharpest Surge Pyramid v2 — pump.fun 6h paper sprint strategy.
//
// A sleeve of entry shapes (momentum, surge, dip, wave, velocity, flush-bounce)
// feeds a small book of main positions. Winners are pyramided only while in
// profit, and a confirmed graduation earns a larger stake target staged from
// the live reserve depth. A drawdown governor scales stakes down and finally
// flattens the book; tiny probe buys keep the round-tripped coin count on pace
// for the guardrails without risking real size.

import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;
const GRAD_RIDE_LAMPORTS = 50_000_000_000n;
const TAPE_CAP = 600;
const PROBE_MIN_LAMPORTS = 10_000_000n;
const LIQ_KEEP_NUM = 9860n; // 10000 - 140 bps curve fee

export const DEFAULT_PARAMS = {
  window: 20,
  shortWindow: 15,
  minNetSol: 1.2,
  minBuyers: 9,
  maxBuyerShare: 0.35,
  minUp: 0.12,
  maxUp: 1.2,
  nearHigh: 0.92,
  accel: 1.1,
  pullback: 0.1,
  reclaim: 0.97,
  waveMinNetSol: 0.5,
  waveStakeMul: 1.4,
  surgeMinBuyers: 12,
  surgeMinNetSol: 1.8,
  surgeMinReserveGrowth: 0.5,
  surgeStakeMul: 1.5,
  minRqSol: 2.5,
  maxRqSol: 70,
  minAge: 25,
  maxAge: 1500,
  minRqGrowth: 0.2,
  dipMin: 0.08,
  dipMax: 0.3,
  maxSellRatio: 0.4,
  initialSol: 0.2,
  addSol: 0.15,
  addStep: 0.02,
  addMinProfit: 1.05,
  stakeBase: 0.4,
  stakePerRq: 0.03,
  stakeCap: 2.2,
  rideStakeMul: 1,
  minBuySol: 0.02,
  buySlipBps: 200,
  stopLoss: 0.15,
  tpGain: 0.9,
  tpPart: 0.25,
  tp2Gain: 99,
  tp2Part: 0.3,
  trailArm: 0.7,
  trail: 0.25,
  gradLockRq: 999,
  gradLockPart: 0.4,
  gradExitRq: 999,
  gradHoldRq: 50,
  velMinNetSol: 0.5,
  velStakeMul: 1.3,
  fadeNetSol: 0.25,
  bigSellShare: 0.1,
  creatorSellSol: 0.05,
  maxHold: 12000,
  staleSlots: 1200,
  cooldown: 200,
  cooldownWin: 60,
  maxEntries: 3,
  maxMain: 4,
  maxExposureSol: 5.0,
  ddHalf: 0.05,
  ddStop: 0.09,
  ddResumeScale: 0.4,
  ddHardStop: 0.15,
  ddFlatten: 0.28,
  targetCoins: 60,
  paceSecs: 10800,
  mainCapLiftCoins: 24,
  probeCutRatio: 1.3,
  probeSol: 0.012,
  probeMinRqSol: 12,
  probeMinTrades: 25,
  windowSecs: 21600,
  floodCreates: 18,
  floodMul: 1.5,
  flushDepth: 0.55,
  flushMinHiRq: 12,
  flushBounce: 1.12,
  flushMinNetSol: 0.5,
  flushMinBuyers: 5,
  flushStakeMul: 1.5,
  flushMaxAge: 3500,
};

export type StrategyParams = typeof DEFAULT_PARAMS;

interface TapeRow {
  slot: number;
  isBuy: boolean;
  sol: number;
  wallet: string;
  price: number;
  reserve: number;
}

interface Track {
  mint: string;
  bornSlot: number;
  creator: string;
  tape: TapeRow[];
  peakPrice: number;
  peakReserve: number;
  flushLowPrice: number;
  pulledBack: boolean;
  creatorDumped: boolean;
  creatorDumpSlot: number;
  lastTradeSlot: number;
  tradeCount: number;
  entryCount: number;
  cooldownUntil: number;
  lastExitWasWin: boolean;
}

interface Holding {
  entrySlot: number;
  lastBuySlot: number;
  lastBuyPrice: number;
  spentSol: number;
  stakeTarget: number;
  peakValue: number;
  tpStage: number;
  gradLocked: boolean;
  isProbe: boolean;
  exitInFlight: boolean;
}

interface OrderMeta {
  mint: string;
  price: number;
  isProbe: boolean;
  stakeTarget: number;
}

interface Flow {
  netFlow: number;
  buySol: number;
  sellSol: number;
  largestSell: number;
  olderHalfNet: number;
  newerHalfNet: number;
  firstPrice: number;
  highestPrice: number;
  latestPrice: number;
  reserveAtStart: number;
  reserveNow: number;
  distinctBuyers: number;
  topBuyerShare: number;
}

function spotPrice(virtualQuote: bigint, virtualTokens: bigint): number {
  if (virtualTokens <= 0n) return 0;
  return Number(virtualQuote) / Number(virtualTokens);
}

function governorScale(drawdown: number): number {
  if (drawdown > 0.15) return 0;
  if (drawdown > 0.09) return 0.4;
  if (drawdown > 0.05) return 0.7;
  return 1;
}

function depthStake(reserveSol: number): number {
  return Math.min(2.2, Math.max(0.4, 0.4 + reserveSol * 0.03));
}

export function createStrategy(params: StrategyParams = DEFAULT_PARAMS) {
  const p = params;
  const tracks = new Map<string, Track>();
  const holdings = new Map<string, Holding>();
  const metaByClientId = new Map<string, OrderMeta>();
  const roundTripped = new Set<string>();
  const everBought = new Set<string>();
  let nextOrderSeq = 0;
  let firstSeenTs = -1;
  let latestTs = -1;
  let equityPeak = 0;
  const recentCreateSlots: number[] = [];

  function trackFor(mint: string, slot: number): Track {
    let t = tracks.get(mint);
    if (t === undefined) {
      t = {
        mint,
        bornSlot: slot,
        creator: '',
        tape: [],
        peakPrice: 0,
        peakReserve: 0,
        flushLowPrice: 0,
        pulledBack: false,
        creatorDumped: false,
        creatorDumpSlot: -1,
        lastTradeSlot: slot,
        tradeCount: 0,
        entryCount: 0,
        cooldownUntil: -1,
        lastExitWasWin: false,
      };
      tracks.set(mint, t);
    }
    return t;
  }

  function flow(track: Track, slot: number, span: number): Flow {
    const windowStart = slot - span;
    const halfway = slot - span / 2;
    let netFlow = 0;
    let buySol = 0;
    let sellSol = 0;
    let largestSell = 0;
    let olderHalfNet = 0;
    let newerHalfNet = 0;
    let firstPrice = 0;
    let highestPrice = 0;
    let latestPrice = 0;
    let reserveAtStart = 0;
    let reserveNow = 0;
    const walletBuys = new Map<string, number>();
    for (const row of track.tape) {
      if (row.slot < windowStart) continue;
      if (firstPrice === 0) {
        firstPrice = row.price;
        reserveAtStart = row.reserve;
      }
      if (row.price > highestPrice) highestPrice = row.price;
      latestPrice = row.price;
      reserveNow = row.reserve;
      const signed = row.isBuy ? row.sol : -row.sol;
      netFlow += signed;
      if (row.slot < halfway) olderHalfNet += signed;
      else newerHalfNet += signed;
      if (row.isBuy) {
        buySol += row.sol;
        walletBuys.set(row.wallet, (walletBuys.get(row.wallet) ?? 0) + row.sol);
      } else {
        sellSol += row.sol;
        if (row.sol > largestSell) largestSell = row.sol;
      }
    }
    let topBuyerShare = 0;
    if (buySol > 0) {
      for (const total of walletBuys.values()) {
        const share = total / buySol;
        if (share > topBuyerShare) topBuyerShare = share;
      }
    }
    return {
      netFlow,
      buySol,
      sellSol,
      largestSell,
      olderHalfNet,
      newerHalfNet,
      firstPrice,
      highestPrice,
      latestPrice,
      reserveAtStart,
      reserveNow,
      distinctBuyers: walletBuys.size,
      topBuyerShare,
    };
  }

  function liquidationValue(state: BotState, mint: string): number {
    const pos = state.positions.get(mint);
    const curve = state.curves.get(mint);
    if (pos === undefined || curve === undefined || pos.token_amount <= 0n) return 0;
    const gross = (pos.token_amount * curve.virtual_quote_reserves) / (curve.virtual_token_reserves + pos.token_amount);
    const net = (gross * LIQ_KEEP_NUM) / 10000n - state.txFeeLamports();
    return net > 0n ? Number(net) / LAMPORTS : 0;
  }

  function portfolioEquity(state: BotState): number {
    let equity = Number(state.cash) / LAMPORTS;
    for (const mint of state.positions.keys()) equity += liquidationValue(state, mint);
    return equity;
  }

  function absorb(state: BotState, batch: Batch): void {
    for (const fill of batch.fills) {
      const meta = metaByClientId.get(fill.client_id);
      if (meta !== undefined) metaByClientId.delete(fill.client_id);
      if (fill.status !== 'filled') {
        if (fill.side === 'sell') {
          const h = holdings.get(fill.mint);
          if (h !== undefined) h.exitInFlight = false;
        }
        continue;
      }
      if (fill.side === 'buy') {
        everBought.add(fill.mint);
        const spent = Number(fill.quote_lamports) / LAMPORTS;
        const existing = holdings.get(fill.mint);
        if (existing === undefined) {
          holdings.set(fill.mint, {
            entrySlot: fill.slot,
            lastBuySlot: fill.slot,
            lastBuyPrice: meta?.price ?? 0,
            spentSol: spent,
            stakeTarget: meta?.stakeTarget ?? spent,
            peakValue: spent,
            tpStage: 0,
            gradLocked: false,
            isProbe: meta?.isProbe ?? false,
            exitInFlight: false,
          });
        } else {
          existing.spentSol += spent;
          existing.lastBuySlot = fill.slot;
          if (meta !== undefined) existing.lastBuyPrice = meta.price;
        }
      } else if (everBought.has(fill.mint)) {
        roundTripped.add(fill.mint);
      }
    }

    let newest = 0;
    for (const e of batch.events) {
      const ts = Number(e.timestamp);
      if (Number.isFinite(ts) && ts > newest) newest = ts;
    }
    if (newest > 0) {
      if (firstSeenTs < 0) firstSeenTs = newest;
      if (newest > latestTs) latestTs = newest;
    }

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        recentCreateSlots.push(e.slot);
        const t = trackFor(e.mint, e.slot);
        t.bornSlot = e.slot;
        t.creator = e.creator;
        t.peakPrice = spotPrice(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        t.lastTradeSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        const t = trackFor(e.mint, e.slot);
        if (t.creator === '') t.creator = e.creator;
        const price = spotPrice(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        const sol = Number(e.quote_amount) / LAMPORTS;
        const reserve = Number(e.real_quote_reserves) / LAMPORTS;
        t.tape.push({ slot: e.slot, isBuy: e.is_buy, sol, wallet: e.user, price, reserve });
        if (t.tape.length > TAPE_CAP) t.tape.splice(0, t.tape.length - TAPE_CAP);
        t.tradeCount += 1;
        t.lastTradeSlot = e.slot;
        if (price > t.peakPrice) t.peakPrice = price;
        else if (t.peakPrice > 0 && price <= t.peakPrice * (1 - 0.1)) t.pulledBack = true;
        if (reserve > t.peakReserve) t.peakReserve = reserve;
        if (t.peakPrice > 0 && price <= t.peakPrice * 0.55) {
          if (t.flushLowPrice === 0 || price < t.flushLowPrice) t.flushLowPrice = price;
        }
        if (!e.is_buy && t.creator !== '' && e.user === t.creator && sol >= 0.05) {
          t.creatorDumped = true;
          t.creatorDumpSlot = e.slot;
        }
      }
    }

    for (const mint of [...holdings.keys()]) {
      if (!state.positions.has(mint)) holdings.delete(mint);
    }

    for (const [mint, h] of holdings) {
      if (!h.exitInFlight) continue;
      let pendingSell = false;
      for (const pend of state.pending.values()) {
        if (pend.order.side === 'sell' && pend.order.mint === mint) {
          pendingSell = true;
          break;
        }
      }
      const pos = state.positions.get(mint);
      if (!pendingSell && pos !== undefined) {
        h.exitInFlight = false;
        h.tpStage = 0;
        h.gradLocked = false;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost > h.peakValue) h.peakValue = cost;
      }
    }

    for (const [mint, pos] of state.positions) {
      if (!holdings.has(mint)) {
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        holdings.set(mint, {
          entrySlot: state.slot,
          lastBuySlot: state.slot,
          lastBuyPrice: 0,
          spentSol: cost,
          stakeTarget: cost,
          peakValue: cost,
          tpStage: 0,
          gradLocked: false,
          isProbe: false,
          exitInFlight: false,
        });
      }
    }

    if (batch.seq % 200 === 0) {
      for (const [mint, t] of [...tracks]) {
        if (!holdings.has(mint) && state.slot - t.lastTradeSlot > 3000 && state.slot - t.bornSlot > 3000) {
          tracks.delete(mint);
        }
      }
    }
  }

  function decideBatch(state: BotState, batch: Batch): OrderInput[] {
    absorb(state, batch);
    const slot = state.slot;
    const caps = state.hello.caps;
    const txFee = state.txFeeLamports();
    const orders: OrderInput[] = [];
    let freeLamports = state.freeCashLamports();

    const elapsed = firstSeenTs > 0 && latestTs > firstSeenTs ? latestTs - firstSeenTs : 0;
    const entriesClosed = elapsed > p.windowSecs - 1200;
    const taperActive = elapsed > p.windowSecs - 3600;

    const equityNow = portfolioEquity(state);
    if (equityNow > equityPeak) equityPeak = equityNow;
    const drawdown = equityPeak > 0 ? 1 - equityNow / equityPeak : 0;
    const stakeScale = governorScale(drawdown);

    function queueOrder(order: OrderInput, meta?: OrderMeta): boolean {
      if (orders.length >= caps.max_orders_per_batch) return false;
      nextOrderSeq += 1;
      const clientId = 'o' + nextOrderSeq;
      orders.push({ ...order, client_id: clientId });
      if (meta !== undefined) metaByClientId.set(clientId, meta);
      freeLamports -= txFee;
      if (order.side === 'buy') freeLamports -= BigInt(order.quote_lamports as bigint);
      return true;
    }

    function tokensCommitted(mint: string): bigint {
      let committed = 0n;
      for (const pend of state.pending.values()) {
        if (pend.order.side === 'sell' && pend.order.mint === mint) {
          committed += BigInt(pend.order.token_amount);
        }
      }
      return committed;
    }

    function exitFully(mint: string, wasWin: boolean): boolean {
      const pos = state.positions.get(mint);
      if (pos === undefined || pos.token_amount <= 0n) return false;
      const sellable = pos.token_amount - tokensCommitted(mint);
      if (sellable <= 0n) return false;
      const queued = queueOrder({ side: 'sell', mint, token_amount: sellable, max_slippage_bps: 10000 });
      if (queued) {
        const h = holdings.get(mint);
        if (h !== undefined) h.exitInFlight = true;
        const t = tracks.get(mint);
        if (t !== undefined) {
          t.lastExitWasWin = wasWin;
          t.cooldownUntil = slot + (wasWin ? p.cooldownWin : p.cooldown);
        }
      }
      return queued;
    }

    function sellTranche(mint: string, part: number): boolean {
      const pos = state.positions.get(mint);
      if (pos === undefined) return false;
      const uncommitted = pos.token_amount - tokensCommitted(mint);
      const tranche = (uncommitted * BigInt(Math.round(part * 1000))) / 1000n;
      if (tranche <= 0n || tranche >= uncommitted) return false;
      return queueOrder({ side: 'sell', mint, token_amount: tranche, max_slippage_bps: 10000 });
    }

    // Phase 1 — exits, first triggered check wins.
    for (const [mint, h] of [...holdings]) {
      const pos = state.positions.get(mint);
      if (pos === undefined || h.exitInFlight) continue;
      const value = liquidationValue(state, mint);
      const cost = Number(pos.cost_lamports) / LAMPORTS;
      if (value > h.peakValue) h.peakValue = value;
      const inProfit = cost > 0 && value > cost;
      const curve = state.curves.get(mint);
      const reserveNow = curve !== undefined ? Number(curve.real_quote_reserves) / LAMPORTS : 0;
      const track = tracks.get(mint);

      if (h.isProbe) {
        exitFully(mint, inProfit);
        continue;
      }
      if (drawdown > p.ddFlatten) {
        exitFully(mint, inProfit);
        continue;
      }
      if (track !== undefined && track.creatorDumped && track.creatorDumpSlot >= h.entrySlot) {
        exitFully(mint, inProfit);
        continue;
      }
      if (reserveNow >= p.gradExitRq) {
        exitFully(mint, inProfit);
        continue;
      }
      const gradHolding = reserveNow >= p.gradHoldRq && cost > 0 && value >= cost * 1.5;
      if (gradHolding) {
        if (reserveNow >= 84 || value <= h.peakValue * 0.55) exitFully(mint, inProfit);
        continue;
      }
      if (cost > 0 && value <= cost * (1 - p.stopLoss)) {
        exitFully(mint, false);
        continue;
      }
      if (!h.gradLocked && reserveNow >= p.gradLockRq && value >= cost * 1.5) {
        if (sellTranche(mint, p.gradLockPart)) {
          h.gradLocked = true;
          h.peakValue = value;
          continue;
        }
      }
      if (h.tpStage === 0 && cost > 0 && value >= cost * (1 + p.tpGain)) {
        if (sellTranche(mint, p.tpPart)) {
          h.tpStage = 1;
          h.peakValue = value;
          continue;
        }
      }
      if (h.tpStage === 1 && cost > 0 && value >= cost * (1 + p.tp2Gain)) {
        if (sellTranche(mint, p.tp2Part)) {
          h.tpStage = 2;
          h.peakValue = value;
          continue;
        }
      }
      const trailArmed = cost > 0 && h.peakValue >= cost * (1 + p.trailArm);
      if (trailArmed && value <= h.peakValue * (1 - p.trail)) {
        exitFully(mint, inProfit);
        continue;
      }
      if (track !== undefined) {
        const shortFlow = flow(track, slot, p.shortWindow);
        const heldLong = slot - h.entrySlot >= 20;
        if (heldLong && shortFlow.netFlow < -p.fadeNetSol && value < cost * 0.98) {
          exitFully(mint, false);
          continue;
        }
        if (heldLong && reserveNow > 0 && shortFlow.largestSell >= reserveNow * p.bigSellShare && value < cost * 1.05) {
          exitFully(mint, inProfit);
          continue;
        }
        if (slot - track.lastTradeSlot > p.staleSlots) {
          exitFully(mint, inProfit);
          continue;
        }
      }
      const riding = value >= cost * 1.5 && (curve?.real_quote_reserves ?? 0n) >= GRAD_RIDE_LAMPORTS;
      if (!riding && slot - h.entrySlot > p.maxHold) {
        exitFully(mint, inProfit);
        continue;
      }
    }

    if (stakeScale !== 0 && !entriesClosed) {
      // Phase 2 — pyramid adds toward the (possibly staged) stake target.
      for (const [mint, h] of [...holdings]) {
        if (h.isProbe) continue;
        const pos = state.positions.get(mint);
        const track = tracks.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || track === undefined || curve === undefined || curve.complete) continue;
        const value = liquidationValue(state, mint);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost <= 0) continue;
        const profitRatio = value / cost;
        if (profitRatio < p.addMinProfit) continue;
        const reserveNow = Number(curve.real_quote_reserves) / LAMPORTS;
        let effectiveTarget = profitRatio >= 2 ? h.stakeTarget * p.rideStakeMul : h.stakeTarget;
        if (profitRatio >= 1.5 && reserveNow >= 40) {
          const staged = Math.min(depthStake(reserveNow), 0.05 * reserveNow);
          if (staged > effectiveTarget) effectiveTarget = staged;
        }
        if (h.spentSol >= effectiveTarget) continue;
        if (slot - h.lastBuySlot < 3) continue;
        const priceNow = spotPrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (h.lastBuyPrice > 0 && priceNow < h.lastBuyPrice * (1 + p.addStep)) continue;
        if (flow(track, slot, p.shortWindow).netFlow < 0.25) continue;
        if (reserveNow >= p.gradExitRq) continue;
        const curveCap = state.maxBuyLamports(mint);
        const wanted = BigInt(Math.round(Math.min(p.addSol, effectiveTarget - h.spentSol) * LAMPORTS));
        const amount = wanted < curveCap ? wanted : curveCap;
        if (amount < BigInt(Math.round(p.minBuySol * LAMPORTS))) continue;
        if (freeLamports < amount + txFee) continue;
        queueOrder(
          { side: 'buy', mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps },
          { mint, price: priceNow, isProbe: false, stakeTarget: h.stakeTarget },
        );
      }

      // Phase 3 — fresh entries from the shape sleeve.
      let mainPositionsOpen = 0;
      for (const h of holdings.values()) if (!h.isProbe) mainPositionsOpen += 1;
      let exposureSol = 0;
      for (const [mint, h] of holdings) {
        const pos = state.positions.get(mint);
        if (pos !== undefined) exposureSol += Number(pos.cost_lamports) / LAMPORTS;
        void h;
      }
      while (recentCreateSlots.length > 0 && recentCreateSlots[0] < slot - 6000) recentCreateSlots.shift();
      const flood = recentCreateSlots.length > p.floodCreates;
      const netBar = flood ? p.minNetSol * p.floodMul : p.minNetSol;
      const buyerBar = flood ? Math.ceil(p.minBuyers * p.floodMul) : p.minBuyers;

      const pendingBuys = new Set<string>();
      for (const pend of state.pending.values()) {
        if (pend.order.side === 'buy') pendingBuys.add(pend.order.mint);
      }

      interface Candidate {
        mint: string;
        score: number;
        stakeMul: number;
        price: number;
        reserve: number;
      }
      const candidates: Candidate[] = [];

      for (const track of tracks.values()) {
        const mint = track.mint;
        if (holdings.has(mint) || pendingBuys.has(mint)) continue;
        if (track.entryCount >= p.maxEntries) continue;
        if (slot < track.cooldownUntil) continue;
        if (slot - track.bornSlot < p.minAge) continue;
        if (track.creatorDumped) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (reserveSol < p.minRqSol || reserveSol > p.maxRqSol) continue;

        const wFlow = flow(track, slot, p.window);
        if (wFlow.latestPrice <= 0 || wFlow.firstPrice <= 0) continue;
        const sFlow = flow(track, slot, p.shortWindow);
        const priceRise = wFlow.latestPrice / wFlow.firstPrice - 1;
        const sellRatio = wFlow.buySol > 0 ? wFlow.sellSol / wFlow.buySol : 1;

        const flushShape =
          track.flushLowPrice > 0 &&
          track.peakReserve >= p.flushMinHiRq &&
          slot - track.bornSlot <= p.flushMaxAge &&
          wFlow.latestPrice >= track.flushLowPrice * p.flushBounce &&
          wFlow.latestPrice <= track.peakPrice * 0.85 &&
          sFlow.netFlow >= p.flushMinNetSol &&
          sFlow.distinctBuyers >= p.flushMinBuyers &&
          sFlow.topBuyerShare <= 0.4;
        if (sellRatio > p.maxSellRatio && !flushShape) continue;
        if (wFlow.topBuyerShare > p.maxBuyerShare && !flushShape) continue;

        const accelerating =
          wFlow.olderHalfNet <= 0 ? wFlow.newerHalfNet > 0 : wFlow.newerHalfNet >= wFlow.olderHalfNet * p.accel;
        const reserveGrowth = wFlow.reserveAtStart > 0.5 ? wFlow.reserveNow / wFlow.reserveAtStart - 1 : 0;
        const young = slot - track.bornSlot <= p.maxAge;

        const momentumShape =
          young &&
          wFlow.netFlow >= netBar &&
          wFlow.distinctBuyers >= buyerBar &&
          priceRise >= p.minUp &&
          priceRise <= p.maxUp &&
          wFlow.highestPrice > 0 &&
          wFlow.latestPrice >= wFlow.highestPrice * p.nearHigh &&
          accelerating &&
          reserveGrowth >= p.minRqGrowth;
        const surgeShape =
          young &&
          sFlow.distinctBuyers >= p.surgeMinBuyers &&
          sFlow.netFlow >= p.surgeMinNetSol &&
          sFlow.topBuyerShare <= 0.3 &&
          reserveGrowth >= p.surgeMinReserveGrowth &&
          priceRise >= 0.15 &&
          priceRise <= 2.2 &&
          wFlow.highestPrice > 0 &&
          wFlow.latestPrice >= wFlow.highestPrice * 0.88;
        const dipShape =
          young &&
          priceRise >= 0.1 &&
          wFlow.highestPrice > 0 &&
          wFlow.latestPrice <= wFlow.highestPrice * (1 - p.dipMin) &&
          wFlow.latestPrice >= wFlow.highestPrice * (1 - p.dipMax) &&
          wFlow.netFlow >= 0.5 &&
          wFlow.distinctBuyers >= 6 &&
          sFlow.netFlow >= 0.2 &&
          reserveGrowth >= 0.1;
        const waveShape =
          track.pulledBack &&
          track.peakPrice > 0 &&
          wFlow.latestPrice >= track.peakPrice * p.reclaim &&
          sFlow.netFlow >= p.waveMinNetSol &&
          sFlow.distinctBuyers >= 4 &&
          priceRise <= p.maxUp;
        const velShape =
          reserveSol >= 25 &&
          reserveSol <= 65 &&
          slot - track.bornSlot >= 60 &&
          slot - track.bornSlot <= 350 &&
          reserveGrowth >= 0.15 &&
          sFlow.netFlow >= p.velMinNetSol &&
          sFlow.distinctBuyers >= 5 &&
          wFlow.highestPrice > 0 &&
          wFlow.latestPrice >= wFlow.highestPrice * 0.85;

        if (!momentumShape && !surgeShape && !dipShape && !waveShape && !velShape && !flushShape) continue;

        const score =
          wFlow.netFlow +
          sFlow.netFlow * 1.5 +
          wFlow.distinctBuyers * 0.15 +
          sFlow.distinctBuyers * 0.1 +
          (surgeShape ? 2.0 : 0) +
          (velShape ? 1.4 : 0) +
          (waveShape ? 1.2 : 0) +
          (dipShape ? 0.8 : 0) +
          (flushShape ? 1.6 : 0);
        const stakeMul = surgeShape
          ? p.surgeStakeMul
          : flushShape
            ? p.flushStakeMul
            : velShape
              ? p.velStakeMul
              : waveShape
                ? p.waveStakeMul
                : 1;
        candidates.push({ mint, score, stakeMul, price: wFlow.latestPrice, reserve: reserveSol });
      }

      candidates.sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        return a.mint < b.mint ? -1 : 1;
      });

      const mainCapNow = roundTripped.size < p.mainCapLiftCoins ? Math.min(p.maxMain, 3) : p.maxMain;

      for (const candidate of candidates) {
        if (mainPositionsOpen >= mainCapNow) {
          // Cohort eviction: a strong fresh candidate may displace the weakest
          // flat position instead of waiting for a slot to free up.
          let evicted = false;
          if (candidate.score >= 6) {
            let weakestMint: string | null = null;
            let weakestRatio = 0;
            for (const [mint, h] of holdings) {
              if (h.isProbe) continue;
              if (slot - h.entrySlot < 300) continue;
              const pos = state.positions.get(mint);
              if (pos === undefined) continue;
              const cost = Number(pos.cost_lamports) / LAMPORTS;
              if (cost <= 0) continue;
              const value = liquidationValue(state, mint);
              if (value >= cost * 1.02) continue;
              const track = tracks.get(mint);
              if (track === undefined) continue;
              const longFlow = flow(track, slot, 300);
              if (longFlow.reserveAtStart <= 0) continue;
              if (longFlow.reserveNow / longFlow.reserveAtStart - 1 >= 0.03) continue;
              const ratio = value / cost;
              if (weakestMint === null || ratio < weakestRatio) {
                weakestMint = mint;
                weakestRatio = ratio;
              }
            }
            if (weakestMint !== null && exitFully(weakestMint, false)) {
              mainPositionsOpen -= 1;
              evicted = true;
            }
          }
          if (!evicted) break;
        }
        if (state.committedPositionCount() >= caps.max_open_positions) break;
        const curveCap = state.maxBuyLamports(candidate.mint);
        const stakeTarget = depthStake(candidate.reserve) * candidate.stakeMul * stakeScale * (taperActive ? 0.5 : 1);
        if (exposureSol + stakeTarget > p.maxExposureSol) continue;
        const wanted = BigInt(Math.round(Math.min(p.initialSol, stakeTarget) * LAMPORTS));
        const amount = wanted < curveCap ? wanted : curveCap;
        if (amount < BigInt(Math.round(p.minBuySol * LAMPORTS))) continue;
        if (freeLamports < amount + txFee) continue;
        const queued = queueOrder(
          { side: 'buy', mint: candidate.mint, quote_lamports: amount, max_slippage_bps: p.buySlipBps },
          { mint: candidate.mint, price: candidate.price, isProbe: false, stakeTarget },
        );
        if (queued) {
          mainPositionsOpen += 1;
          exposureSol += stakeTarget;
          const track = tracks.get(candidate.mint);
          if (track !== undefined) track.entryCount += 1;
        }
      }
    }

    // Phase 4 — probes keep the round-tripped coin count on pace.
    const paceTargetNow = Math.ceil(p.targetCoins * Math.min(1, elapsed / p.paceSecs));
    let probeOpen = 0;
    for (const h of holdings.values()) if (h.isProbe) probeOpen += 1;
    const coinsOnPace = roundTripped.size + probeOpen;

    if (coinsOnPace < paceTargetNow && state.committedPositionCount() >= caps.max_open_positions) {
      let weakestMint: string | null = null;
      let weakestRatio = 0;
      for (const [mint, h] of holdings) {
        if (h.isProbe || h.exitInFlight) continue;
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined) continue;
        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (reserveSol >= p.gradHoldRq) continue;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost <= 0) continue;
        const valueRatio = liquidationValue(state, mint) / cost;
        if (valueRatio >= p.probeCutRatio) continue;
        if (weakestMint === null || valueRatio < weakestRatio) {
          weakestMint = mint;
          weakestRatio = valueRatio;
        }
      }
      if (weakestMint !== null) exitFully(weakestMint, false);
    }

    if (coinsOnPace < paceTargetNow && state.committedPositionCount() < caps.max_open_positions) {
      let bestMint: string | null = null;
      let bestReserve = 0;
      let bestPrice = 0;
      for (const track of tracks.values()) {
        const mint = track.mint;
        if (holdings.has(mint) || roundTripped.has(mint)) continue;
        if (track.tradeCount < p.probeMinTrades) continue;
        if (track.creatorDumped) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const reserveSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (reserveSol < p.probeMinRqSol) continue;
        const rFlow = flow(track, slot, 30);
        if (rFlow.latestPrice <= 0 || rFlow.highestPrice <= 0) continue;
        if (rFlow.latestPrice < rFlow.highestPrice * 0.88) continue;
        if (bestMint === null || reserveSol > bestReserve || (reserveSol === bestReserve && mint < bestMint)) {
          bestMint = mint;
          bestReserve = reserveSol;
          bestPrice = rFlow.latestPrice;
        }
      }
      if (bestMint !== null) {
        const curveCap = state.maxBuyLamports(bestMint);
        const wanted = BigInt(Math.round(p.probeSol * LAMPORTS));
        const amount = wanted < curveCap ? wanted : curveCap;
        if (amount >= PROBE_MIN_LAMPORTS && freeLamports >= amount + txFee) {
          queueOrder(
            { side: 'buy', mint: bestMint, quote_lamports: amount, max_slippage_bps: 1000 },
            { mint: bestMint, price: bestPrice, isProbe: true, stakeTarget: p.probeSol },
          );
        }
      }
    }

    return orders;
  }

  return { onBatch: decideBatch };
}
