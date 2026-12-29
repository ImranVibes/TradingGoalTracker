/**
 * Causal liquidity map, liquidity sweeps / SFPs / voids and SMC structure
 * (BOS / CHOCH / MSS / FVG / iFVG / OB / Breaker / Mitigation blocks / Premium-Discount).
 *
 * Strictly causal: every pool, gap, block and structure event is created only after
 * the bar that confirms it, and every mitigation/sweep is evaluated only on bars
 * AFTER creation. No future candle is ever read to create or update a zone.
 */

import type { GoldCandle } from "./ctrader";
import { computeAtrSeries } from "./goldIndicators";

export type LiquidityStatus = "UNTOUCHED" | "SWEPT" | "RECLAIMED" | "CONSUMED";
export type SmcMitigationStatus = "FRESH" | "PARTIALLY_MITIGATED" | "MITIGATED" | "INVALIDATED";

export interface LiquidityPool {
  id: string;
  side: "BSL" | "SSL";
  liquidity: "INTERNAL" | "EXTERNAL";
  source: "SWING" | "EQH" | "EQL" | "PDH" | "PDL" | "PWH" | "PWL" | "SESSION_H" | "SESSION_L";
  price: number;
  formedAt: number;
  formedIndex: number;
  touches: number;
  status: LiquidityStatus;
  sweptAt: number | null;
  reclaimedAt: number | null;
  strength: number;
  note: string;
}

export interface LiquiditySweep {
  id: string;
  side: "HIGH" | "LOW";
  source: LiquidityPool["source"] | "SWING";
  price: number;
  wickPrice: number;
  time: number;
  barIndex: number;
  reclaimed: boolean;
  note: string;
}

export interface SwingFailurePattern {
  id: string;
  bias: "BULLISH" | "BEARISH";
  price: number;
  wickPrice: number;
  time: number;
  barIndex: number;
  note: string;
}

export interface LiquidityVoid {
  id: string;
  low: number;
  high: number;
  time: number;
  formedIndex: number;
  filled: boolean;
  direction: "UP" | "DOWN";
}

export interface SessionHighLow {
  session: "ASIA" | "LONDON" | "NEW_YORK";
  high: number | null;
  low: number | null;
}

export interface LiquidityMap {
  available: boolean;
  lastPrice: number;
  atr: number;
  pools: LiquidityPool[];
  internal: LiquidityPool[];
  external: LiquidityPool[];
  eqh: number[];
  eql: number[];
  pdh: number | null;
  pdl: number | null;
  pwh: number | null;
  pwl: number | null;
  sessions: SessionHighLow[];
  sweeps: LiquiditySweep[];
  sfps: SwingFailurePattern[];
  voids: LiquidityVoid[];
  nearestBsLPool: LiquidityPool | null;
  nearestSsLPool: LiquidityPool | null;
  note: string;
}

export interface SmcStructureEvent {
  id: string;
  kind: "BOS" | "CHOCH" | "MSS";
  direction: "BULLISH" | "BEARISH";
  price: number;
  brokenSwingPrice: number;
  time: number;
  barIndex: number;
  displacement: boolean;
  note: string;
}

export interface SmcZone {
  id: string;
  kind: "FVG" | "IFVG" | "OB" | "BREAKER" | "MITIGATION_BLOCK";
  direction: "BULLISH" | "BEARISH";
  top: number;
  bottom: number;
  createdIndex: number;
  createdTime: number;
  confirmTime: number;
  mitigations: number;
  mitigationPct: number;
  status: SmcMitigationStatus;
  displacement: boolean;
  quality: number;
  breaker: boolean;
  note: string;
}

export interface DealingRange {
  from: number;
  to: number;
  low: number;
  high: number;
  equilibrium: number;
  currentZone: "PREMIUM" | "EQUILIBRIUM" | "DISCOUNT";
  note: string;
}

export interface SmcRead {
  available: boolean;
  lastPrice: number;
  atr: number;
  trend: "BULLISH" | "BEARISH" | "RANGING";
  events: SmcStructureEvent[];
  zones: SmcZone[];
  displacementBars: number[];
  inducementLevels: Array<{ price: number; side: "HIGH" | "LOW"; time: number; note: string }>;
  dealingRange: DealingRange | null;
  premiumZones: Array<{ top: number; bottom: number; label: string }>;
  equilibriumZone: { top: number; bottom: number } | null;
  discountZones: Array<{ top: number; bottom: number; label: string }>;
  narrative: string[];
}

export interface SmcOptions {
  atr?: number;
  swingWing?: number;
  maxZones?: number;
  fvgMinAtr?: number;
  displacementAtr?: number;
  causalCutoffIndex?: number;
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function causalAtr(candles: GoldCandle[], index: number): number {
  const slice = candles.slice(Math.max(0, index - 60), index + 1);
  if (slice.length < 2) return 0;
  const series = computeAtrSeries(slice, 14);
  const last = series[series.length - 1]?.value;
  if (last && Number.isFinite(last) && last > 0) return last;
  const ranges = slice.map((c) => c.high - c.low).filter((v) => Number.isFinite(v) && v > 0);
  if (!ranges.length) return 0;
  return ranges.reduce((s, v) => s + v, 0) / ranges.length;
}

export interface CausalSwing {
  index: number;
  confirmIndex: number;
  time: number;
  confirmTime: number;
  price: number;
  kind: "high" | "low";
}

/** Fractal swings that are only confirmed `wing` bars later (causal). */
export function findCausalSwingPoints(candles: GoldCandle[], wing = 2): CausalSwing[] {
  const out: CausalSwing[] = [];
  for (let i = wing; i < candles.length - wing; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= wing; j++) {
      if (candles[i - j].high >= c.high || candles[i + j].high > c.high) isHigh = false;
      if (candles[i - j].low <= c.low || candles[i + j].low < c.low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) {
      out.push({
        index: i,
        confirmIndex: i + wing,
        time: c.time,
        confirmTime: candles[i + wing].time,
        price: c.high,
        kind: "high",
      });
    }
    if (isLow) {
      out.push({
        index: i,
        confirmIndex: i + wing,
        time: c.time,
        confirmTime: candles[i + wing].time,
        price: c.low,
        kind: "low",
      });
    }
  }
  return out.sort((a, b) => a.index - b.index || (a.kind === "high" ? -1 : 1));
}

function getWeekKey(sec: number): string {
  const d = new Date(sec * 1000);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

function dayKey(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

/**
 * Evaluates a list of pools causally using only bars after each pool was formed.
 */
function evaluateLiquidityPools(
  pools: LiquidityPool[],
  candles: GoldCandle[]
): { pools: LiquidityPool[]; sweeps: LiquiditySweep[]; sfps: SwingFailurePattern[] } {
  const sweeps: LiquiditySweep[] = [];
  const sfps: SwingFailurePattern[] = [];
  const out = pools.map((p) => ({ ...p }));

  for (const pool of out) {
    let swept = false;
    let sweptAt: number | null = null;
    let reclaimedAt: number | null = null;
    for (let i = pool.formedIndex + 1; i < candles.length; i++) {
      const c = candles[i];
      if (pool.side === "BSL") {
        if (!swept && c.high > pool.price) {
          swept = true;
          sweptAt = c.time;
          const reclaimed = c.close < pool.price;
          sweeps.push({
            id: `sweep_${pool.id}_${i}`,
            side: "HIGH",
            source: pool.source,
            price: pool.price,
            wickPrice: c.high,
            time: c.time,
            barIndex: i,
            reclaimed,
            note: `Buy-side liquidity (${pool.source}) at $${pool.price.toFixed(2)} swept; ${reclaimed ? "price closed back below (reclaimed)" : "price held above (consumed)"}.`,
          });
          if (reclaimed) {
            sfps.push({
              id: `sfp_${pool.id}_${i}`,
              bias: "BEARISH",
              price: pool.price,
              wickPrice: c.high,
              time: c.time,
              barIndex: i,
              note: `Bearish SFP: high swept $${pool.price.toFixed(2)} and closed back below.`,
            });
          }
          if (reclaimed) {
            // Look for a later reclaim/confirmation close back below after the sweep bar.
            reclaimedAt = c.time;
            pool.status = "RECLAIMED";
          } else {
            pool.status = "CONSUMED";
          }
          pool.sweptAt = sweptAt;
        } else if (swept && c.close < pool.price && pool.status !== "RECLAIMED") {
          reclaimedAt = c.time;
          pool.status = "RECLAIMED";
        }
      } else {
        if (!swept && c.low < pool.price) {
          swept = true;
          sweptAt = c.time;
          const reclaimed = c.close > pool.price;
          sweeps.push({
            id: `sweep_${pool.id}_${i}`,
            side: "LOW",
            source: pool.source,
            price: pool.price,
            wickPrice: c.low,
            time: c.time,
            barIndex: i,
            reclaimed,
            note: `Sell-side liquidity (${pool.source}) at $${pool.price.toFixed(2)} swept; ${reclaimed ? "price closed back above (reclaimed)" : "price held below (consumed)"}.`,
          });
          if (reclaimed) {
            sfps.push({
              id: `sfp_${pool.id}_${i}`,
              bias: "BULLISH",
              price: pool.price,
              wickPrice: c.low,
              time: c.time,
              barIndex: i,
              note: `Bullish SFP: low swept $${pool.price.toFixed(2)} and closed back above.`,
            });
            reclaimedAt = c.time;
            pool.status = "RECLAIMED";
          } else {
            pool.status = "CONSUMED";
          }
          pool.sweptAt = sweptAt;
        } else if (swept && c.close > pool.price && pool.status !== "RECLAIMED") {
          reclaimedAt = c.time;
          pool.status = "RECLAIMED";
        }
      }
    }
    pool.reclaimedAt = reclaimedAt;
    if (!swept) {
      pool.status = "UNTOUCHED";
      pool.sweptAt = null;
    }
  }
  return { pools: out, sweeps, sfps };
}

export function analyzeLiquidity(candlesInput: GoldCandle[], opts: SmcOptions = {}): LiquidityMap {
  const candles = (candlesInput || [])
    .filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
    .slice()
    .sort((a, b) => a.time - b.time);
  const empty: LiquidityMap = {
    available: false,
    lastPrice: 0,
    atr: 0,
    pools: [],
    internal: [],
    external: [],
    eqh: [],
    eql: [],
    pdh: null,
    pdl: null,
    pwh: null,
    pwl: null,
    sessions: [],
    sweeps: [],
    sfps: [],
    voids: [],
    nearestBsLPool: null,
    nearestSsLPool: null,
    note: "Not enough candles for the liquidity map.",
  };
  if (candles.length < 12) return empty;
  const n = candles.length;
  const lastPrice = candles[n - 1].close;
  const atrRaw = opts.atr ?? causalAtr(candles, n - 1);
  const atr = Math.max(atrRaw > 0 ? atrRaw : lastPrice * 0.002, lastPrice * 0.0004);
  const wing = opts.swingWing ?? 2;
  const swings = findCausalSwingPoints(candles, wing);
  const pools: LiquidityPool[] = [];

  const keyOfDay = dayKey(candles[n - 1].time);
  const keyOfWeek = getWeekKey(candles[n - 1].time);

  // --- Swing pools (causal: created at confirmIndex). Recent swings only, keep chart clean.
  const recentSwings = swings.filter((s) => s.confirmIndex >= Math.max(0, n - 320));
  for (const s of recentSwings) {
    const side: "BSL" | "SSL" = s.kind === "high" ? "BSL" : "SSL";
    const distIdx = n - 1 - s.index;
    const external = distIdx >= 40;
    pools.push({
      id: `swing_${s.kind}_${s.index}_${s.price.toFixed(2)}`,
      side,
      liquidity: external ? "EXTERNAL" : "INTERNAL",
      source: "SWING",
      price: round2(s.price),
      formedAt: s.confirmTime,
      formedIndex: s.confirmIndex,
      touches: 1,
      status: "UNTOUCHED",
      sweptAt: null,
      reclaimedAt: null,
      strength: external ? 0.8 : 0.55,
      note: `${external ? "External" : "Internal"} ${s.kind === "high" ? "buy-side" : "sell-side"} swing liquidity at $${s.price.toFixed(2)} (confirmed ${new Date(s.confirmTime * 1000).toISOString().slice(11, 16)} UTC).`,
    });
  }

  // --- Equal highs / equal lows (ATR tolerance, formed when second swing confirms).
  const tol = Math.max(0.8, atr * 0.35);
  const highs = recentSwings.filter((s) => s.kind === "high");
  const lows = recentSwings.filter((s) => s.kind === "low");
  const eqh: number[] = [];
  const eql: number[] = [];
  const findEqual = (list: CausalSwing[], side: "BSL" | "SSL", source: "EQH" | "EQL", out: number[]) => {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (Math.abs(list[i].price - list[j].price) > tol) continue;
        if (list[j].index - list[i].index < 4) continue;
        const price = round2((list[i].price + list[j].price) / 2);
        if (out.some((p) => Math.abs(p - price) <= tol * 0.5)) continue;
        if (list[j].confirmIndex >= n) continue;
        out.push(price);
        pools.push({
          id: `${source}_${list[i].index}_${list[j].index}_${price}`,
          side,
          liquidity: "EXTERNAL",
          source,
          price,
          formedAt: list[j].confirmTime,
          formedIndex: list[j].confirmIndex,
          touches: 2,
          status: "UNTOUCHED",
          sweptAt: null,
          reclaimedAt: null,
          strength: 0.9,
          note: `${source === "EQH" ? "Equal highs (BSL)" : "Equal lows (SSL)"} cluster at $${price.toFixed(2)} from two confirmed swings.`,
        });
      }
    }
  };
  findEqual(highs, "BSL", "EQH", eqh);
  findEqual(lows, "SSL", "EQL", eql);

  // --- PDH / PDL (prior completed UTC day), PWH / PWL (prior completed week).
  let pdh: number | null = null;
  let pdl: number | null = null;
  let pwh: number | null = null;
  let pwl: number | null = null;
  const priorDayBars = candles.filter((c) => dayKey(c.time) < keyOfDay);
  if (priorDayBars.length) {
    const lastPriorDay = dayKey(priorDayBars[priorDayBars.length - 1].time);
    const bars = priorDayBars.filter((c) => dayKey(c.time) === lastPriorDay);
    const hi = Math.max(...bars.map((b) => b.high));
    const lo = Math.min(...bars.map((b) => b.low));
    pdh = round2(hi);
    pdl = round2(lo);
    const formedIdx = candles.findIndex((c) => dayKey(c.time) === keyOfDay);
    if (formedIdx > 0) {
      pools.push({
        id: `pdh_${lastPriorDay}`,
        side: "BSL",
        liquidity: "EXTERNAL",
        source: "PDH",
        price: pdh,
        formedAt: candles[formedIdx].time,
        formedIndex: formedIdx,
        touches: 1,
        status: "UNTOUCHED",
        sweptAt: null,
        reclaimedAt: null,
        strength: 0.95,
        note: `Previous day high $${pdh.toFixed(2)} (${lastPriorDay}).`,
      });
      pools.push({
        id: `pdl_${lastPriorDay}`,
        side: "SSL",
        liquidity: "EXTERNAL",
        source: "PDL",
        price: pdl,
        formedAt: candles[formedIdx].time,
        formedIndex: formedIdx,
        touches: 1,
        status: "UNTOUCHED",
        sweptAt: null,
        reclaimedAt: null,
        strength: 0.95,
        note: `Previous day low $${pdl.toFixed(2)} (${lastPriorDay}).`,
      });
    }
  }
  const priorWeekBars = candles.filter((c) => getWeekKey(c.time) < keyOfWeek);
  if (priorWeekBars.length) {
    const lastPriorWeek = getWeekKey(priorWeekBars[priorWeekBars.length - 1].time);
    const bars = priorWeekBars.filter((c) => getWeekKey(c.time) === lastPriorWeek);
    const hi = Math.max(...bars.map((b) => b.high));
    const lo = Math.min(...bars.map((b) => b.low));
    pwh = round2(hi);
    pwl = round2(lo);
    const formedIdx = candles.findIndex((c) => getWeekKey(c.time) === keyOfWeek);
    if (formedIdx > 0) {
      pools.push({
        id: `pwh_${lastPriorWeek}`,
        side: "BSL",
        liquidity: "EXTERNAL",
        source: "PWH",
        price: pwh,
        formedAt: candles[formedIdx].time,
        formedIndex: formedIdx,
        touches: 1,
        status: "UNTOUCHED",
        sweptAt: null,
        reclaimedAt: null,
        strength: 0.97,
        note: `Previous week high $${pwh.toFixed(2)}.`,
      });
      pools.push({
        id: `pwl_${lastPriorWeek}`,
        side: "SSL",
        liquidity: "EXTERNAL",
        source: "PWL",
        price: pwl,
        formedAt: candles[formedIdx].time,
        formedIndex: formedIdx,
        touches: 1,
        status: "UNTOUCHED",
        sweptAt: null,
        reclaimedAt: null,
        strength: 0.97,
        note: `Previous week low $${pwl.toFixed(2)}.`,
      });
    }
  }

  // --- Previous session highs/lows (Asia 00-07, London 07-12, NY 12-21 UTC) for yesterday.
  const sessions: SessionHighLow[] = [];
  if (priorDayBars.length) {
    const lastPriorDay = dayKey(priorDayBars[priorDayBars.length - 1].time);
    const bars = priorDayBars.filter((c) => dayKey(c.time) === lastPriorDay);
    const todayIdx = candles.findIndex((c) => dayKey(c.time) === keyOfDay);
    const defs: Array<{ name: "ASIA" | "LONDON" | "NEW_YORK"; from: number; to: number }> = [
      { name: "ASIA", from: 0, to: 7 },
      { name: "LONDON", from: 7, to: 12 },
      { name: "NEW_YORK", from: 12, to: 21 },
    ];
    for (const d of defs) {
      const sb = bars.filter((c) => {
        const h = new Date(c.time * 1000).getUTCHours();
        return h >= d.from && h < d.to;
      });
      if (sb.length) {
        const hi = round2(Math.max(...sb.map((b) => b.high)));
        const lo = round2(Math.min(...sb.map((b) => b.low)));
        sessions.push({ session: d.name, high: hi, low: lo });
        if (todayIdx > 0 && d.name !== "NEW_YORK") {
          pools.push({
            id: `sess_${d.name}_H_${lastPriorDay}`,
            side: "BSL",
            liquidity: "EXTERNAL",
            source: "SESSION_H",
            price: hi,
            formedAt: candles[todayIdx].time,
            formedIndex: todayIdx,
            touches: 1,
            status: "UNTOUCHED",
            sweptAt: null,
            reclaimedAt: null,
            strength: 0.85,
            note: `Previous ${d.name} session high $${hi.toFixed(2)}.`,
          });
          pools.push({
            id: `sess_${d.name}_L_${lastPriorDay}`,
            side: "SSL",
            liquidity: "EXTERNAL",
            source: "SESSION_L",
            price: lo,
            formedAt: candles[todayIdx].time,
            formedIndex: todayIdx,
            touches: 1,
            status: "UNTOUCHED",
            sweptAt: null,
            reclaimedAt: null,
            strength: 0.85,
            note: `Previous ${d.name} session low $${lo.toFixed(2)}.`,
          });
        }
      } else {
        sessions.push({ session: d.name, high: null, low: null });
      }
    }
  }

  // --- Liquidity voids: a wide gap between consecutive bar ranges (>= 1.5 ATR) that stays unfilled.
  const voids: LiquidityVoid[] = [];
  for (let i = 1; i < n; i++) {
    const prev = candles[i - 1];
    const cur = candles[i];
    let low = 0;
    let high = 0;
    let direction: "UP" | "DOWN" = "UP";
    if (cur.low > prev.high + atr * 0.6) {
      low = prev.high;
      high = cur.low;
      direction = "UP";
    } else if (cur.high < prev.low - atr * 0.6) {
      low = cur.high;
      high = prev.low;
      direction = "DOWN";
    } else {
      continue;
    }
    const gap = high - low;
    if (gap < atr * 1.2) continue;
    const filled = candles.slice(i + 1).some((b) => b.low <= low && b.high >= high);
    voids.push({
      id: `void_${i}_${low.toFixed(2)}`,
      low: round2(low),
      high: round2(high),
      time: cur.time,
      formedIndex: i,
      filled,
      direction,
    });
  }

  const evaluated = evaluateLiquidityPools(pools, candles);
  const finalPools = evaluated.pools;

  const nearestBsLPool =
    finalPools
      .filter((p) => p.side === "BSL" && p.status === "UNTOUCHED" && p.price > lastPrice)
      .sort((a, b) => a.price - b.price)[0] || null;
  const nearestSsLPool =
    finalPools
      .filter((p) => p.side === "SSL" && p.status === "UNTOUCHED" && p.price < lastPrice)
      .sort((a, b) => b.price - a.price)[0] || null;

  const internal = finalPools.filter((p) => p.liquidity === "INTERNAL");
  const external = finalPools.filter((p) => p.liquidity === "EXTERNAL");

  return {
    available: true,
    lastPrice: round2(lastPrice),
    atr: round2(atr),
    pools: finalPools,
    internal,
    external,
    eqh,
    eql,
    pdh,
    pdl,
    pwh,
    pwl,
    sessions,
    sweeps: evaluated.sweeps.slice(-60),
    sfps: evaluated.sfps.slice(-30),
    voids: voids.slice(-20),
    nearestBsLPool,
    nearestSsLPool,
    note: `Mapped ${finalPools.length} liquidity pools (${external.length} external, ${internal.length} internal), ${evaluated.sweeps.length} sweeps and ${evaluated.sfps.length} SFPs.`,
  };
}

/**
 * Causal SMC analysis. Each zone is created on the confirming bar and only later
 * bars can change its mitigation status.
 */
export function analyzeSmc(candlesInput: GoldCandle[], opts: SmcOptions = {}): SmcRead {
  const candles = (candlesInput || [])
    .filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close))
    .slice()
    .sort((a, b) => a.time - b.time);
  const empty: SmcRead = {
    available: false,
    lastPrice: 0,
    atr: 0,
    trend: "RANGING",
    events: [],
    zones: [],
    displacementBars: [],
    inducementLevels: [],
    dealingRange: null,
    premiumZones: [],
    equilibriumZone: null,
    discountZones: [],
    narrative: ["Not enough candles for SMC analysis."],
  };
  if (candles.length < 12) return empty;
  const n = candles.length;
  const lastBar = candles[n - 1];
  const lastPrice = lastBar.close;
  const atr = Math.max(
    (opts.atr ?? causalAtr(candles, n - 1)) || lastPrice * 0.002,
    lastPrice * 0.0004
  );
  const wing = opts.swingWing ?? 2;
  const displacementMultiplier = opts.displacementAtr ?? 1.3;
  const swings = findCausalSwingPoints(candles, wing);
  const swingByConfirm = new Map<number, CausalSwing[]>();
  for (const s of swings) {
    const arr = swingByConfirm.get(s.confirmIndex) || [];
    arr.push(s);
    swingByConfirm.set(s.confirmIndex, arr);
  }

  const displacementBars: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const body = Math.abs(c.close - c.open);
    if (body >= atr * displacementMultiplier) displacementBars.push(i);
  }
  const isDisplacement = (i: number) => displacementBars.includes(i);

  // --- Structure events (BOS / CHOCH / MSS) processed in causal order.
  const events: SmcStructureEvent[] = [];
  const confirmedHighs: CausalSwing[] = [];
  const confirmedLows: CausalSwing[] = [];
  let trend: "BULLISH" | "BEARISH" | "RANGING" = "RANGING";
  let lastBrokenHigh = -Infinity;
  let lastBrokenLow = Infinity;

  // Walk bar by bar so only swings confirmed by this bar can be broken by this bar.
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    const newlyConfirmed = swingByConfirm.get(i) || [];
    // Structure checks use swings confirmed before this bar (strictly causal).
    if (confirmedHighs.length) {
      for (let k = confirmedHighs.length - 1; k >= 0; k--) {
        const sh = confirmedHighs[k];
        if (c.close > sh.price && sh.price > lastBrokenHigh) {
          const prior = trend;
          let kind: SmcStructureEvent["kind"] = "BOS";
          if (prior === "BEARISH") kind = "CHOCH";
          else if (prior === "RANGING") kind = "BOS";
          const disp = isDisplacement(i);
          if (kind === "CHOCH" && disp && (confirmedLows.length === 0 || sh.price > Math.min(...confirmedLows.map((l) => l.price)))) {
            // CHOCH after displacement is treated as MSS when it breaks a lower-high sequence.
            const prevHigh = confirmedHighs[k];
            if (prevHigh && confirmedHighs.slice(0, k).some((h) => h.price > prevHigh.price)) kind = "MSS";
          }
          events.push({
            id: `struct_${kind}_${i}_${sh.price}`,
            kind,
            direction: "BULLISH",
            price: round2(c.close),
            brokenSwingPrice: round2(sh.price),
            time: c.time,
            barIndex: i,
            displacement: disp,
            note: `${kind} bullish: close $${c.close.toFixed(2)} broke swing high $${sh.price.toFixed(2)}${disp ? " with displacement" : ""}.`,
          });
          lastBrokenHigh = sh.price;
          trend = "BULLISH";
          break;
        }
      }
    }
    if (confirmedLows.length) {
      for (let k = confirmedLows.length - 1; k >= 0; k--) {
        const sl = confirmedLows[k];
        if (c.close < sl.price && sl.price < lastBrokenLow) {
          const prior = trend;
          let kind: SmcStructureEvent["kind"] = "BOS";
          if (prior === "BULLISH") kind = "CHOCH";
          else if (prior === "RANGING") kind = "BOS";
          const disp = isDisplacement(i);
          if (kind === "CHOCH" && disp) {
            const prevLow = confirmedLows[k];
            if (prevLow && confirmedLows.slice(0, k).some((l) => l.price < prevLow.price)) kind = "MSS";
          }
          events.push({
            id: `struct_${kind}_${i}_${sl.price}`,
            kind,
            direction: "BEARISH",
            price: round2(c.close),
            brokenSwingPrice: round2(sl.price),
            time: c.time,
            barIndex: i,
            displacement: disp,
            note: `${kind} bearish: close $${c.close.toFixed(2)} broke swing low $${sl.price.toFixed(2)}${disp ? " with displacement" : ""}.`,
          });
          lastBrokenLow = sl.price;
          trend = "BEARISH";
          break;
        }
      }
    }
    // Add swings that became confirmed at this bar AFTER structure checks.
    for (const s of newlyConfirmed) {
      if (s.kind === "high") {
        confirmedHighs.push(s);
        if (confirmedHighs.length > 30) confirmedHighs.shift();
      } else {
        confirmedLows.push(s);
        if (confirmedLows.length > 30) confirmedLows.shift();
      }
    }
  }

  // --- FVG / iFVG zones (causal: created at bar i using bars i-2 and i, confirmed at i).
  const zones: SmcZone[] = [];
  const fvgMin = (opts.fvgMinAtr ?? 0.12) * atr;
  for (let i = 2; i < n; i++) {
    const c1 = candles[i - 2];
    const c3 = candles[i];
    const createdTime = c3.time;
    const top = Math.max(c1.high, c1.low, c3.high, c3.low);
    const bottom = Math.min(c1.high, c1.low, c3.high, c3.low);
    let direction: "BULLISH" | "BEARISH" | null = null;
    let zTop = 0;
    let zBot = 0;
    if (c3.low > c1.high && c3.low - c1.high >= fvgMin) {
      direction = "BULLISH";
      zTop = c3.low;
      zBot = c1.high;
    } else if (c3.high < c1.low && c1.low - c3.high >= fvgMin) {
      direction = "BEARISH";
      zTop = c1.low;
      zBot = c3.high;
    }
    if (!direction) continue;
    let mitigationPct = 0;
    let mitigations = 0;
    let status: SmcMitigationStatus = "FRESH";
    let invalidated = false;
    let inversed = false;
    for (let j = i + 1; j < n; j++) {
      const b = candles[j];
      const overlapLow = Math.max(zBot, b.low);
      const overlapHigh = Math.min(zTop, b.high);
      if (overlapHigh > overlapLow) {
        mitigations++;
        const covered = Math.max(mitigationPct, ((overlapHigh - overlapLow) / (zTop - zBot)) * 100);
        mitigationPct = Math.min(100, covered);
      }
      if (direction === "BULLISH") {
        if (b.low <= zBot) {
          mitigationPct = 100;
          status = "MITIGATED";
        }
        if (b.close < zBot) {
          invalidated = true;
          status = "INVALIDATED";
          break;
        }
      } else {
        if (b.high >= zTop) {
          mitigationPct = 100;
          status = "MITIGATED";
        }
        if (b.close > zTop) {
          invalidated = true;
          status = "INVALIDATED";
          break;
        }
      }
    }
    if (status !== "INVALIDATED" && mitigationPct >= 100) status = "MITIGATED";
    else if (status !== "INVALIDATED" && mitigationPct > 0) status = "PARTIALLY_MITIGATED";
    // iFVG: a fully mitigated FVG that price later respects from the opposite side.
    if (status === "MITIGATED") {
      const mitigatedAt = candles.findIndex((b, idx) => {
        if (idx <= i) return false;
        return direction === "BULLISH" ? b.low <= zBot : b.high >= zTop;
      });
      if (mitigatedAt > i) {
        const after = candles.slice(mitigatedAt + 1);
        const flipped =
          direction === "BULLISH"
            ? after.some((b) => b.close < zBot)
            : after.some((b) => b.close > zTop);
        if (flipped) inversed = true;
      }
    }
    const isFvgDisplacement = isDisplacement(i) || Math.abs(c3.close - c3.open) >= atr * 0.9;
    zones.push({
      id: `fvg_${direction}_${i}_${zBot.toFixed(2)}`,
      kind: status === "MITIGATED" && inversed ? "IFVG" : "FVG",
      direction: inversed ? (direction === "BULLISH" ? "BEARISH" : "BULLISH") : direction,
      top: round2(zTop),
      bottom: round2(zBot),
      createdIndex: i,
      createdTime,
      confirmTime: createdTime,
      mitigations,
      mitigationPct: Number(mitigationPct.toFixed(0)),
      status,
      displacement: isFvgDisplacement,
      quality: Math.round(clamp(40 + (isFvgDisplacement ? 25 : 0) + Math.min(25, ((zTop - zBot) / Math.max(0.01, atr)) * 20) + (status === "FRESH" ? 10 : 0), 0, 100)),
      breaker: false,
      note: `${direction === "BULLISH" ? "Bullish" : "Bearish"} FVG $${zBot.toFixed(2)}–$${zTop.toFixed(2)} (${status.toLowerCase()}, ${mitigationPct.toFixed(0)}% mitigated).`,
    });
  }

  // --- Order blocks: last opposite candle before a displacement move.
  const obCandidates: Array<{ i: number; direction: "BULLISH" | "BEARISH" }> = [];
  for (const dIdx of displacementBars) {
    if (dIdx < 2) continue;
    const disp = candles[dIdx];
    const dir: "BULLISH" | "BEARISH" = disp.close > disp.open ? "BULLISH" : "BEARISH";
    for (let j = dIdx - 1; j >= Math.max(0, dIdx - 4); j--) {
      const c = candles[j];
      const opposite = dir === "BULLISH" ? c.close < c.open : c.close > c.open;
      if (opposite) {
        obCandidates.push({ i: j, direction: dir });
        break;
      }
    }
  }
  const seenOb = new Set<string>();
  for (const cand of obCandidates) {
    const c = candles[cand.i];
    const key = `${cand.direction}_${cand.i}`;
    if (seenOb.has(key)) continue;
    seenOb.add(key);
    const zTop = c.high;
    const zBot = c.low;
    if (zTop - zBot <= 0.01) continue;
    let mitigationPct = 0;
    let mitigations = 0;
    let status: SmcMitigationStatus = "FRESH";
    let invalidatedAtIndex: number | null = null;
    for (let j = cand.i + 1; j < n; j++) {
      const b = candles[j];
      const overlapLow = Math.max(zBot, b.low);
      const overlapHigh = Math.min(zTop, b.high);
      if (overlapHigh > overlapLow) {
        mitigations++;
        mitigationPct = Math.min(100, Math.max(mitigationPct, ((overlapHigh - overlapLow) / (zTop - zBot)) * 100));
      }
      if (cand.direction === "BULLISH") {
        if (b.close < zBot) {
          status = "INVALIDATED";
          invalidatedAtIndex = j;
          break;
        }
        if (b.low <= zBot + (zTop - zBot) * 0.1 && b.close > zTop) {
          mitigationPct = 100;
        }
      } else {
        if (b.close > zTop) {
          status = "INVALIDATED";
          invalidatedAtIndex = j;
          break;
        }
        if (b.high >= zTop - (zTop - zBot) * 0.1 && b.close < zBot) {
          mitigationPct = 100;
        }
      }
    }
    if (status !== "INVALIDATED") {
      if (mitigationPct >= 100) status = "MITIGATED";
      else if (mitigationPct > 5) status = "PARTIALLY_MITIGATED";
    }
    let breaker = false;
    if (status === "INVALIDATED" && invalidatedAtIndex !== null) {
      // Breaker: price returns to the invalidated block from the other side.
      const after = candles.slice(invalidatedAtIndex + 1);
      breaker = after.some((b) => b.low <= zTop && b.high >= zBot);
    }
    zones.push({
      id: `ob_${cand.direction}_${cand.i}`,
      kind: breaker ? "BREAKER" : "OB",
      direction: breaker
        ? cand.direction === "BULLISH"
          ? "BEARISH"
          : "BULLISH"
        : cand.direction,
      top: round2(zTop),
      bottom: round2(zBot),
      createdIndex: cand.i,
      createdTime: c.time,
      confirmTime: candles[Math.min(n - 1, cand.i + 1)].time,
      mitigations,
      mitigationPct: Number(mitigationPct.toFixed(0)),
      status,
      displacement: true,
      quality: Math.round(clamp(55 + (cand.direction === "BULLISH" ? (c.close - c.open < 0 ? 10 : 0) : 0) + (breaker ? 15 : 0) + (status === "FRESH" ? 15 : 0), 0, 100)),
      breaker,
      note: breaker
        ? `Breaker block $${zBot.toFixed(2)}–$${zTop.toFixed(2)} (original OB invalidated and retested).`
        : `${cand.direction === "BULLISH" ? "Bullish" : "Bearish"} order block $${zBot.toFixed(2)}–$${zTop.toFixed(2)} (${status.toLowerCase()}, ${mitigationPct.toFixed(0)}% mitigated).`,
    });
  }

  // --- Inducement: minor swing inside / just before the most recent fresh zone.
  const inducementLevels: SmcRead["inducementLevels"] = [];
  const recentFreshZones = zones
    .filter((z) => z.status === "FRESH" || z.status === "PARTIALLY_MITIGATED")
    .sort((a, b) => b.createdIndex - a.createdIndex)
    .slice(0, 6);
  for (const s of swings.slice(-40)) {
    for (const z of recentFreshZones) {
      if (s.confirmIndex > z.createdIndex) continue;
      if (s.price < z.bottom || s.price > z.top) continue;
      if (s.confirmIndex < z.createdIndex - 30) continue;
      const key = `${s.kind}_${s.price.toFixed(2)}`;
      if (inducementLevels.some((x) => `${x.side}_${x.price.toFixed(2)}` === key)) continue;
      inducementLevels.push({
        price: round2(s.price),
        side: s.kind === "high" ? "HIGH" : "LOW",
        time: s.confirmTime,
        note: `Minor ${s.kind} at $${s.price.toFixed(2)} sits inside/near a ${z.kind} zone — potential inducement before the real move.`,
      });
    }
  }

  // --- Dealing range from the last external swing high and low (causal: confirmed swings only).
  const highs = swings.filter((s) => s.kind === "high");
  const lows = swings.filter((s) => s.kind === "low");
  let dealingRange: DealingRange | null = null;
  let premiumZones: SmcRead["premiumZones"] = [];
  let equilibriumZone: SmcRead["equilibriumZone"] = null;
  let discountZones: SmcRead["discountZones"] = [];
  if (highs.length && lows.length) {
    const lastHigh = highs[highs.length - 1];
    const lastLow = lows[lows.length - 1];
    // Range from the last confirmed opposite swings: pick the more recent pair.
    const hi = Math.max(lastHigh.price, lastLow.price);
    const lo = Math.min(lastHigh.price, lastLow.price);
    const highAnchor = lastHigh.price >= lastLow.price ? lastHigh : lastLow;
    const lowAnchor = lastHigh.price >= lastLow.price ? lastLow : lastHigh;
    const top = round2(highAnchor.price);
    const bottom = round2(lowAnchor.price);
    const equilibrium = round2((top + bottom) / 2);
    if (top > bottom) {
      const currentZone: DealingRange["currentZone"] =
        lastPrice > equilibrium + (top - bottom) * 0.05
          ? "PREMIUM"
          : lastPrice < equilibrium - (top - bottom) * 0.05
            ? "DISCOUNT"
            : "EQUILIBRIUM";
      dealingRange = {
        from: highAnchor.time,
        to: lowAnchor.time,
        low: bottom,
        high: top,
        equilibrium,
        currentZone,
        note: `Active dealing range $${bottom.toFixed(2)}–$${top.toFixed(2)}, equilibrium $${equilibrium.toFixed(2)}. Price is in ${currentZone.toLowerCase()}.`,
      };
      const eqBand = (top - bottom) * 0.08;
      equilibriumZone = { top: round2(equilibrium + eqBand), bottom: round2(equilibrium - eqBand) };
      premiumZones = [
        { top, bottom: round2(top - (top - bottom) * 0.25), label: "Premium (upper 25%)" },
        { top: round2(top - (top - bottom) * 0.25), bottom: round2(equilibrium + eqBand), label: "Premium (mid)" },
      ];
      discountZones = [
        { top: round2(equilibrium - eqBand), bottom: round2(bottom + (top - bottom) * 0.25), label: "Discount (mid)" },
        { top: round2(bottom + (top - bottom) * 0.25), bottom, label: "Discount (lower 25%)" },
      ];
    }
  }

  // Keep the most relevant zones for the UI (quality + recency).
  const maxZones = opts.maxZones ?? 24;
  const filteredZones = zones
    .filter((z) => z.quality >= 45)
    .sort((a, b) => b.createdIndex - a.createdIndex)
    .slice(0, maxZones)
    .sort((a, b) => a.createdIndex - b.createdIndex);

  const narrative: string[] = [];
  if (dealingRange) narrative.push(dealingRange.note);
  const recentEvents = events.slice(-3);
  for (const ev of recentEvents) narrative.push(ev.note);
  const freshOb = filteredZones.filter((z) => z.kind === "OB" && z.status === "FRESH");
  const freshFvg = filteredZones.filter((z) => z.kind === "FVG" && z.status === "FRESH");
  if (freshOb.length) narrative.push(`${freshOb.length} fresh order block(s) still unmitigated.`);
  if (freshFvg.length) narrative.push(`${freshFvg.length} fresh fair value gap(s) still open.`);
  if (!narrative.length) narrative.push("No high-quality SMC structure event yet.");

  return {
    available: true,
    lastPrice: round2(lastPrice),
    atr: round2(atr),
    trend,
    events: events.slice(-40),
    zones: filteredZones,
    displacementBars: displacementBars.slice(-30),
    inducementLevels: inducementLevels.slice(-12),
    dealingRange,
    premiumZones,
    equilibriumZone,
    discountZones,
    narrative,
  };
}

// ---------------------------------------------------------------------------
// MTF matrix
// ---------------------------------------------------------------------------

export const ANALYST_MTF_ORDER = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
export type AnalystTimeframe = (typeof ANALYST_MTF_ORDER)[number];

export interface MtfTimeframeInput {
  timeframe: string;
  bias: string;
  direction: "UP" | "DOWN" | "SIDEWAYS";
  score: number;
  confidence?: number;
  nearestSupport?: number;
  nearestResistance?: number;
}

export interface MtfRow {
  timeframe: string;
  role: "LTF" | "INTERMEDIATE" | "HTF";
  bias: string;
  direction: "UP" | "DOWN" | "SIDEWAYS";
  score: number;
  confidence: number;
}

export interface MtfMatrixRead {
  available: boolean;
  rows: MtfRow[];
  htfBias: "BULLISH" | "BEARISH" | "NEUTRAL";
  intermediateBias: "BULLISH" | "BEARISH" | "NEUTRAL";
  ltfTrigger: "BULLISH" | "BEARISH" | "NEUTRAL";
  alignment: "ALIGNED_BULLISH" | "ALIGNED_BEARISH" | "CONFLICT" | "MIXED";
  conflicts: string[];
  narrative: string;
  activeHtfPoi: { timeframe: string; low: number; high: number; kind: string } | null;
}

function biasDir(bias: string): -1 | 0 | 1 {
  const b = bias.toUpperCase();
  if (b.includes("BULL")) return 1;
  if (b.includes("BEAR")) return -1;
  if (b.includes("UP")) return 1;
  if (b.includes("DOWN")) return -1;
  return 0;
}

function roleOf(tf: string): MtfRow["role"] {
  if (tf === "1m" || tf === "5m") return "LTF";
  if (tf === "15m" || tf === "30m" || tf === "1h") return "INTERMEDIATE";
  return "HTF";
}

export function buildMtfMatrix(
  reads: Array<MtfTimeframeInput | null | undefined>,
  activePoi?: { timeframe: string; low: number; high: number; kind: string } | null
): MtfMatrixRead {
  const rows: MtfRow[] = [];
  for (const tf of ANALYST_MTF_ORDER) {
    const r = reads.find((x) => x && x.timeframe === tf);
    if (!r) continue;
    rows.push({
      timeframe: tf,
      role: roleOf(tf),
      bias: r.bias,
      direction: r.direction,
      score: Math.round(clamp(r.score, -100, 100)),
      confidence: Math.round(clamp(r.confidence ?? Math.abs(r.score), 0, 100)),
    });
  }
  const base: MtfMatrixRead = {
    available: rows.length > 0,
    rows,
    htfBias: "NEUTRAL",
    intermediateBias: "NEUTRAL",
    ltfTrigger: "NEUTRAL",
    alignment: "MIXED",
    conflicts: [],
    narrative: "Not enough MTF data yet.",
    activeHtfPoi: activePoi || null,
  };
  if (!rows.length) return base;
  const avg = (list: MtfRow[]): number => {
    const scored = list.filter((r) => r.direction !== "SIDEWAYS" || biasDir(r.bias) !== 0);
    if (!scored.length) return 0;
    return scored.reduce((s, r) => s + biasDir(r.bias) * Math.max(1, Math.abs(r.score)), 0) / scored.length;
  };
  const htfRows = rows.filter((r) => r.role === "HTF");
  const midRows = rows.filter((r) => r.role === "INTERMEDIATE");
  const ltfRows = rows.filter((r) => r.role === "LTF");
  const toBias = (v: number): "BULLISH" | "BEARISH" | "NEUTRAL" => (v >= 8 ? "BULLISH" : v <= -8 ? "BEARISH" : "NEUTRAL");
  const htfBias = toBias(avg(htfRows));
  const intermediateBias = toBias(avg(midRows));
  const ltfTrigger = toBias(avg(ltfRows));
  const conflicts: string[] = [];
  const htfDir = htfBias === "BULLISH" ? 1 : htfBias === "BEARISH" ? -1 : 0;
  const midDir = intermediateBias === "BULLISH" ? 1 : intermediateBias === "BEARISH" ? -1 : 0;
  const ltfDir = ltfTrigger === "BULLISH" ? 1 : ltfTrigger === "BEARISH" ? -1 : 0;
  if (htfDir !== 0 && midDir !== 0 && htfDir !== midDir) {
    conflicts.push(`HTF is ${htfBias.toLowerCase()} but intermediate timeframes lean ${intermediateBias.toLowerCase()} (pullback/conflict).`);
  }
  if (htfDir !== 0 && ltfDir !== 0 && htfDir !== ltfDir) {
    conflicts.push(`LTF trigger is ${ltfTrigger.toLowerCase()} against the ${htfBias.toLowerCase()} HTF bias (counter-trend move).`);
  }
  if (htfDir !== 0 && midDir !== 0 && ltfDir !== 0 && htfDir !== midDir && midDir === -htfDir && ltfDir === htfDir) {
    conflicts.push("HTF bullish + mid pullback + LTF reversal confirmation pattern.");
  }
  let alignment: MtfMatrixRead["alignment"] = "MIXED";
  if (htfDir !== 0 && midDir === htfDir && ltfDir === htfDir) {
    alignment = htfDir === 1 ? "ALIGNED_BULLISH" : "ALIGNED_BEARISH";
  } else if (conflicts.length >= 1 && htfDir !== 0 && (midDir === -htfDir || ltfDir === -htfDir)) {
    alignment = "CONFLICT";
  }
  const narrativeParts = [
    `HTF (4h/1d): ${htfBias}`,
    `Intermediate (15m–1h): ${intermediateBias}`,
    `LTF (1m/5m): ${ltfTrigger}`,
  ];
  return {
    ...base,
    htfBias,
    intermediateBias,
    ltfTrigger,
    alignment,
    conflicts,
    narrative: `${narrativeParts.join(" · ")}${conflicts.length ? " — " + conflicts[0] : ""}`,
    activeHtfPoi: activePoi || null,
  };
}
