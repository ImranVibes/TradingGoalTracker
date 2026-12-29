/**
 * Gold real order-flow, footprint, CVD, absorption, iceberg, wave and DOM/depth detectors.
 *
 * All functions in this file are PURE and deterministic. They only use data passed in:
 * real Binance XAUUSDT aggTrade prints and depth snapshots, or OHLC candles when the tape
 * is not available. Nothing here fabricates DOM, iceberg or spoofing metrics from candles.
 */

export type OrderFlowProvenance = "REAL_TAPE" | "OHLC_PROXY";

export interface TapeTrade {
  price: number;
  qty: number;
  /** Event time in milliseconds. */
  ts: number;
  /** Binance aggTrade `m`: true => buyer is maker => the aggressor was a SELLER. */
  buyerMaker: boolean;
}

export interface DepthLevel {
  price: number;
  qty: number;
}

export interface DepthSnapshot {
  lastUpdateId?: number;
  eventTime: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface OrderFlowConfig {
  /** Bar size for delta/footprint aggregation. */
  barMs: number;
  /** Rolling CVD window in bars. */
  deltaLookbackBars: number;
  /** Swing lookback for CVD divergence (10–60 bars). */
  divergenceLookbackBars: number;
  /** Fixed footprint tick in USD; null => auto from ATR. */
  footprintTickUsd: number | null;
  /** Diagonal bid/ask imbalance ratio threshold. */
  imbalanceRatio: number;
  /** Consecutive imbalanced levels required for a stacked imbalance. */
  stackedMinLevels: number;
  /** Percentile that marks a LARGE print. */
  largeTradeP98: number;
  /** Percentile that marks a WHALE print. */
  largeTradeP99_5: number;
  /** Volume percentile needed for absorption. */
  absorptionVolumePercentile: number;
  /** Range percentile ceiling for absorption (small progress). */
  absorptionRangePercentile: number;
  /** Executed / visible resting ratio needed to flag a potential iceberg. */
  icebergExecToVisibleRatio: number;
  /** Disappeared-wall ratio needed for a spoof-like pull. */
  spoofMinCancelRatio: number;
  /** Time window for spoof-like pull detection. */
  spoofWindowMs: number;
  /** Percentile of resting levels that counts as a wall. */
  wallPercentile: number;
  /** Heatmap ring buffer cap. */
  heatmapMaxSnapshots: number;
  /** Cap on stored trades. */
  maxTrades: number;
}

export const DEFAULT_ORDER_FLOW_CONFIG: OrderFlowConfig = {
  barMs: 60_000,
  deltaLookbackBars: 20,
  divergenceLookbackBars: 30,
  footprintTickUsd: null,
  imbalanceRatio: 3,
  stackedMinLevels: 3,
  largeTradeP98: 0.98,
  largeTradeP99_5: 0.995,
  absorptionVolumePercentile: 0.8,
  absorptionRangePercentile: 0.25,
  icebergExecToVisibleRatio: 5,
  spoofMinCancelRatio: 0.7,
  spoofWindowMs: 10_000,
  wallPercentile: 0.95,
  heatmapMaxSnapshots: 300,
  maxTrades: 5000,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function validTrades(trades: TapeTrade[]): TapeTrade[] {
  return (trades || [])
    .filter(
      (t) =>
        t &&
        Number.isFinite(t.price) &&
        t.price > 0 &&
        Number.isFinite(t.qty) &&
        t.qty > 0 &&
        Number.isFinite(t.ts)
    )
    .slice()
    .sort((a, b) => a.ts - b.ts);
}

function percentile(sortedAsc: number[], p: number): number {
  if (!sortedAsc.length) return 0;
  const idx = clamp((sortedAsc.length - 1) * p, 0, sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedAsc[lo];
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 3) return 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += values[i];
    sxx += i * i;
    sxy += i * values[i];
  }
  const den = n * sxx - sx * sx;
  return den === 0 ? 0 : (n * sxy - sx * sy) / den;
}

function roundPriceToTick(price: number, tick: number): number {
  if (tick <= 0) return round2(price);
  return Number((Math.round(price / tick) * tick).toFixed(4));
}

export function resolveFootprintTick(atr: number | null | undefined): number {
  const a = Number.isFinite(Number(atr)) && Number(atr) > 0 ? Number(atr) : 2;
  const raw = a / 10;
  if (raw >= 1) return 1;
  if (raw >= 0.5) return 0.5;
  if (raw >= 0.25) return 0.25;
  return 0.1;
}

export function tradeSide(t: TapeTrade): "BUY" | "SELL" {
  return t.buyerMaker ? "SELL" : "BUY";
}

// ---------------------------------------------------------------------------
// 1. Delta / CVD engine
// ---------------------------------------------------------------------------

export interface DeltaBar {
  barStart: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  /** buyVolume - sellVolume */
  delta: number;
  /** delta / volume * 100 */
  deltaPct: number;
  /** Cumulative volume delta up to this bar. */
  cvd: number;
  trades: number;
}

export interface CvdDivergence {
  detected: boolean;
  kind: "BULLISH" | "BEARISH" | null;
  strength: "WEAK" | "MODERATE" | "STRONG" | null;
  lookbackBars: number;
  note: string;
}

export interface DeltaRead {
  available: boolean;
  provenance: OrderFlowProvenance;
  bars: DeltaBar[];
  totalBuyVolume: number;
  totalSellVolume: number;
  totalVolume: number;
  buyPressurePct: number;
  delta: number;
  deltaPct: number;
  cvd: number;
  cvdSlope: number;
  cvdMomentum: number;
  cvdTrend: "RISING" | "FALLING" | "FLAT";
  /** Volume share executed with low price progress (absorption proxy). */
  passiveSharePct: number;
  aggressiveSharePct: number;
  divergence: CvdDivergence;
  absorption: {
    side: "BUYERS_ABSORBING_SELLS" | "SELLERS_ABSORBING_BUYS" | "NONE";
    barStart: number | null;
    strength: number;
    note: string;
  };
  reasons: string[];
}

export function buildDeltaBars(
  trades: TapeTrade[],
  config: Partial<OrderFlowConfig> = {}
): DeltaBar[] {
  const barMs = config.barMs ?? DEFAULT_ORDER_FLOW_CONFIG.barMs;
  const clean = validTrades(trades);
  if (!clean.length) return [];
  const start = Math.floor(clean[0].ts / barMs) * barMs;
  const end = Math.floor(clean[clean.length - 1].ts / barMs) * barMs;
  const maxBars = 1440;
  const bucketStart = Math.max(start, end - (maxBars - 1) * barMs);
  const map = new Map<number, DeltaBar>();
  for (const t of clean) {
    if (t.ts < bucketStart) continue;
    const b = Math.floor(t.ts / barMs) * barMs;
    let bar = map.get(b);
    if (!bar) {
      bar = {
        barStart: b,
        open: t.price,
        high: t.price,
        low: t.price,
        close: t.price,
        volume: 0,
        buyVolume: 0,
        sellVolume: 0,
        delta: 0,
        deltaPct: 0,
        cvd: 0,
        trades: 0,
      };
      map.set(b, bar);
    }
    bar.high = Math.max(bar.high, t.price);
    bar.low = Math.min(bar.low, t.price);
    bar.close = t.price;
    bar.volume += t.qty;
    if (t.buyerMaker) bar.sellVolume += t.qty;
    else bar.buyVolume += t.qty;
    bar.trades++;
  }
  const bars = Array.from(map.values()).sort((a, b) => a.barStart - b.barStart);
  let cvd = 0;
  for (const b of bars) {
    b.delta = b.buyVolume - b.sellVolume;
    b.deltaPct = b.volume > 0 ? (b.delta / b.volume) * 100 : 0;
    cvd += b.delta;
    b.cvd = cvd;
  }
  return bars;
}

export function gradeDivergenceStrength(
  priceSwing: number,
  cvdSwing: number,
  avgTradeVolume: number,
  barsSpanned: number
): "WEAK" | "MODERATE" | "STRONG" {
  const cvdNorm = avgTradeVolume > 0 ? Math.abs(cvdSwing) / (avgTradeVolume * Math.max(1, barsSpanned)) : 0;
  const priceNorm = Math.abs(priceSwing);
  let score = 0;
  if (cvdNorm >= 0.9) score += 2;
  else if (cvdNorm >= 0.4) score += 1;
  if (priceNorm > 0) score += 1;
  if (barsSpanned >= 6) score += 1;
  if (score >= 3) return "STRONG";
  if (score >= 2) return "MODERATE";
  return "WEAK";
}

export function detectCvdDivergence(
  bars: DeltaBar[],
  lookbackBars: number,
  avgTradeVolume: number
): CvdDivergence {
  const lb = clamp(Math.round(lookbackBars), 10, 60);
  if (bars.length < 8) {
    return { detected: false, kind: null, strength: null, lookbackBars: lb, note: "Not enough tape bars for CVD divergence." };
  }
  const win = bars.slice(-lb);
  const mid = Math.floor(win.length / 2);
  const first = win.slice(0, mid);
  const second = win.slice(mid);
  if (first.length < 3 || second.length < 3) {
    return { detected: false, kind: null, strength: null, lookbackBars: lb, note: "Not enough tape bars for CVD divergence." };
  }
  const pFirstHigh = Math.max(...first.map((b) => b.high));
  const pSecondHigh = Math.max(...second.map((b) => b.high));
  const pFirstLow = Math.min(...first.map((b) => b.low));
  const pSecondLow = Math.min(...second.map((b) => b.low));
  const cFirstHigh = Math.max(...first.map((b) => b.cvd));
  const cSecondHigh = Math.max(...second.map((b) => b.cvd));
  const cFirstLow = Math.min(...first.map((b) => b.cvd));
  const cSecondLow = Math.min(...second.map((b) => b.cvd));

  // Bearish: price higher high, CVD lower high.
  const bearish = pSecondHigh > pFirstHigh && cSecondHigh < cFirstHigh;
  // Bullish: price lower low, CVD higher low.
  const bullish = pSecondLow < pFirstLow && cSecondLow > cFirstLow;

  if (!bearish && !bullish) {
    return { detected: false, kind: null, strength: null, lookbackBars: lb, note: "No CVD swing divergence in the lookback." };
  }
  const kind = bullish ? "BULLISH" : "BEARISH";
  const priceSwing = bullish ? pFirstLow - pSecondLow : pSecondHigh - pFirstHigh;
  const cvdSwing = bullish ? cSecondLow - cFirstLow : cFirstHigh - cSecondHigh;
  const strength = gradeDivergenceStrength(priceSwing, cvdSwing, avgTradeVolume, win.length);
  const note = bullish
    ? `Price made a lower low while CVD made a higher low (${strength.toLowerCase()}) — sellers are losing strength.`
    : `Price made a higher high while CVD made a lower high (${strength.toLowerCase()}) — buyers are losing strength.`;
  return { detected: true, kind, strength, lookbackBars: lb, note };
}

export function analyzeDelta(
  trades: TapeTrade[],
  config: Partial<OrderFlowConfig> = {},
  provenance: OrderFlowProvenance = "REAL_TAPE"
): DeltaRead {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...config };
  const clean = validTrades(trades);
  const bars = buildDeltaBars(clean, cfg);
  const base: DeltaRead = {
    available: false,
    provenance,
    bars,
    totalBuyVolume: 0,
    totalSellVolume: 0,
    totalVolume: 0,
    buyPressurePct: 50,
    delta: 0,
    deltaPct: 0,
    cvd: 0,
    cvdSlope: 0,
    cvdMomentum: 0,
    cvdTrend: "FLAT",
    passiveSharePct: 0,
    aggressiveSharePct: 0,
    divergence: { detected: false, kind: null, strength: null, lookbackBars: cfg.divergenceLookbackBars, note: "No real tape available." },
    absorption: { side: "NONE", barStart: null, strength: 0, note: "No real tape available." },
    reasons: [],
  };
  if (!clean.length || !bars.length) return base;

  const windowBars = bars.slice(-Math.max(3, cfg.deltaLookbackBars));
  const totalBuyVolume = windowBars.reduce((s, b) => s + b.buyVolume, 0);
  const totalSellVolume = windowBars.reduce((s, b) => s + b.sellVolume, 0);
  const totalVolume = totalBuyVolume + totalSellVolume;
  const delta = totalBuyVolume - totalSellVolume;
  const deltaPct = totalVolume > 0 ? (delta / totalVolume) * 100 : 0;
  const buyPressurePct = totalVolume > 0 ? (totalBuyVolume / totalVolume) * 100 : 50;

  let cvd = 0;
  for (const b of windowBars) cvd += b.delta;
  const cvdSlope = linearSlope(windowBars.map((b) => b.cvd));
  const half = Math.max(1, Math.floor(windowBars.length / 2));
  const olderCvdDelta = windowBars.slice(0, half).reduce((s, b) => s + b.delta, 0);
  const newerCvdDelta = windowBars.slice(half).reduce((s, b) => s + b.delta, 0);
  const cvdMomentum = totalVolume > 0 ? ((newerCvdDelta - olderCvdDelta) / totalVolume) * 100 : 0;
  const cvdTrend: DeltaRead["cvdTrend"] =
    cvdMomentum > 2 || (cvdSlope > 0 && deltaPct > 3)
      ? "RISING"
      : cvdMomentum < -2 || (cvdSlope < 0 && deltaPct < -3)
        ? "FALLING"
        : "FLAT";

  // Absorption + passive/aggressive split.
  const ranges = windowBars.map((b) => b.high - b.low);
  const volumes = windowBars.map((b) => b.volume);
  const avgRange = ranges.reduce((s, v) => s + v, 0) / Math.max(1, ranges.length);
  const sortedVol = [...volumes].sort((a, b) => a - b);
  const sortedRange = [...ranges].sort((a, b) => a - b);
  const volThreshold = percentile(sortedVol, cfg.absorptionVolumePercentile);
  const rangeThreshold = percentile(sortedRange, cfg.absorptionRangePercentile);
  const recentBars = windowBars.slice(-6);
  let absorbedVolume = 0;
  let absorptionSide: DeltaRead["absorption"]["side"] = "NONE";
  let absorptionBarStart: number | null = null;
  let absorptionStrength = 0;
  let absorptionNote = "No high-volume/low-progress absorption detected.";
  for (const b of recentBars) {
    const rng = b.high - b.low;
    if (b.volume >= volThreshold && rng <= Math.max(rangeThreshold, avgRange * 0.45)) {
      absorbedVolume += b.volume;
      const rngPos = rng > 0 ? (b.close - b.low) / rng : 0.5;
      // Heavy aggressive selling absorbed, close holds near the high.
      if (b.delta < 0 && rngPos >= 0.6) {
        absorptionSide = "BUYERS_ABSORBING_SELLS";
        absorptionBarStart = b.barStart;
        absorptionStrength = Math.round(clamp((b.volume / Math.max(1e-9, volThreshold)) * 40 + rngPos * 50, 0, 100));
        absorptionNote = `Sellers printed ${Math.round(Math.abs(b.delta) * 100) / 100} net aggressive volume but price held near the high — buyers are absorbing.`;
      } else if (b.delta > 0 && rngPos <= 0.4) {
        absorptionSide = "SELLERS_ABSORBING_BUYS";
        absorptionBarStart = b.barStart;
        absorptionStrength = Math.round(clamp((b.volume / Math.max(1e-9, volThreshold)) * 40 + (1 - rngPos) * 50, 0, 100));
        absorptionNote = `Buyers printed ${Math.round(b.delta * 100) / 100} net aggressive volume but price held near the low — sellers are absorbing.`;
      }
    }
  }
  const windowVolume = windowBars.reduce((s, b) => s + b.volume, 0);
  const passiveSharePct = windowVolume > 0 ? clamp((absorbedVolume / windowVolume) * 100, 0, 100) : 0;
  const aggressiveSharePct = 100 - passiveSharePct;

  const avgTradeVolume =
    clean.length > 0 ? clean.reduce((s, t) => s + t.qty, 0) / clean.length : 0;
  const divergence = detectCvdDivergence(bars, cfg.divergenceLookbackBars, avgTradeVolume);

  const reasons: string[] = [];
  reasons.push(
    `${buyPressurePct.toFixed(1)}% of tape volume was aggressive buying (delta ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}, ${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(1)}%).`
  );
  reasons.push(`CVD is ${cvdTrend.toLowerCase()} (slope ${cvdSlope >= 0 ? "+" : ""}${cvdSlope.toFixed(3)}/bar).`);
  if (absorptionSide !== "NONE") reasons.push(absorptionNote);
  if (divergence.detected) reasons.push(divergence.note);

  return {
    available: true,
    provenance,
    bars,
    totalBuyVolume: Number(totalBuyVolume.toFixed(4)),
    totalSellVolume: Number(totalSellVolume.toFixed(4)),
    totalVolume: Number(totalVolume.toFixed(4)),
    buyPressurePct: Number(buyPressurePct.toFixed(1)),
    delta: Number(delta.toFixed(4)),
    deltaPct: Number(deltaPct.toFixed(1)),
    cvd: Number(cvd.toFixed(4)),
    cvdSlope: Number(cvdSlope.toFixed(4)),
    cvdMomentum: Number(cvdMomentum.toFixed(2)),
    cvdTrend,
    passiveSharePct: Number(passiveSharePct.toFixed(1)),
    aggressiveSharePct: Number(aggressiveSharePct.toFixed(1)),
    divergence,
    absorption: { side: absorptionSide, barStart: absorptionBarStart, strength: absorptionStrength, note: absorptionNote },
    reasons,
  };
}

// ---------------------------------------------------------------------------
// 2. Footprint analyzer
// ---------------------------------------------------------------------------

export interface FootprintLevel {
  price: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  /** Aggressive buys at this level >= ratio * aggressive sells one level lower. */
  buyImbalance: boolean;
  /** Aggressive sells at this level >= ratio * aggressive buys one level higher. */
  sellImbalance: boolean;
  isPoc: boolean;
  isHvn: boolean;
}

export interface FootprintBar {
  barStart: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  delta: number;
  levels: FootprintLevel[];
  poc: number | null;
  hvnPrices: number[];
  buyImbalanceCount: number;
  sellImbalanceCount: number;
  maxStackedBuy: number;
  maxStackedSell: number;
  unfinishedHigh: boolean;
  unfinishedLow: boolean;
  buyingExhaustion: boolean;
  sellingExhaustion: boolean;
  narrative: string[];
}

export interface FootprintRead {
  available: boolean;
  provenance: OrderFlowProvenance;
  tickUsd: number;
  bars: FootprintBar[];
  latest: FootprintBar | null;
  maxStackedBuy: number;
  maxStackedSell: number;
  totalBuyImbalances: number;
  totalSellImbalances: number;
  narrative: string[];
}

export function buildFootprintBar(
  trades: TapeTrade[],
  barStart: number,
  tickUsd: number,
  cfg: { imbalanceRatio: number; stackedMinLevels: number }
): FootprintBar | null {
  if (!trades.length) return null;
  const map = new Map<number, { buyVolume: number; sellVolume: number }>();
  let high = -Infinity;
  let low = Infinity;
  let open = trades[0].price;
  let close = trades[0].price;
  let volume = 0;
  let delta = 0;
  for (const t of trades) {
    const key = Math.round(t.price / tickUsd);
    let cell = map.get(key);
    if (!cell) {
      cell = { buyVolume: 0, sellVolume: 0 };
      map.set(key, cell);
    }
    if (t.buyerMaker) cell.sellVolume += t.qty;
    else cell.buyVolume += t.qty;
    high = Math.max(high, t.price);
    low = Math.min(low, t.price);
    close = t.price;
    volume += t.qty;
    delta += t.buyerMaker ? -t.qty : t.qty;
  }
  const keys = Array.from(map.keys()).sort((a, b) => a - b);
  const rawLevels = keys.map((k) => ({
    key: k,
    price: roundPriceToTick(k * tickUsd, tickUsd),
    buyVolume: map.get(k)!.buyVolume,
    sellVolume: map.get(k)!.sellVolume,
  }));
  const maxTotal = Math.max(...rawLevels.map((l) => l.buyVolume + l.sellVolume), 0);
  const ratio = Math.max(1, cfg.imbalanceRatio);
  const levels: FootprintLevel[] = rawLevels.map((l, i) => {
    const lower = rawLevels[i - 1];
    const upper = rawLevels[i + 1];
    const buyImbalance = Boolean(lower && lower.sellVolume > 0 && l.buyVolume >= lower.sellVolume * ratio && l.buyVolume > 0);
    const sellImbalance = Boolean(upper && upper.buyVolume > 0 && l.sellVolume >= upper.buyVolume * ratio && l.sellVolume > 0);
    const total = l.buyVolume + l.sellVolume;
    return {
      price: l.price,
      buyVolume: Number(l.buyVolume.toFixed(4)),
      sellVolume: Number(l.sellVolume.toFixed(4)),
      totalVolume: Number(total.toFixed(4)),
      buyImbalance,
      sellImbalance,
      isPoc: false,
      isHvn: maxTotal > 0 && total >= maxTotal * 0.65,
    };
  });
  let poc: number | null = null;
  let pocVol = -1;
  for (const l of levels) {
    if (l.totalVolume > pocVol) {
      pocVol = l.totalVolume;
      poc = l.price;
      l.isPoc = true;
    }
  }
  // Stacked imbalances = consecutive imbalanced levels on the same diagonal.
  let maxStackedBuy = 0;
  let curBuy = 0;
  let maxStackedSell = 0;
  let curSell = 0;
  for (const l of levels) {
    if (l.buyImbalance) {
      curBuy++;
      maxStackedBuy = Math.max(maxStackedBuy, curBuy);
    } else curBuy = 0;
    if (l.sellImbalance) {
      curSell++;
      maxStackedSell = Math.max(maxStackedSell, curSell);
    } else curSell = 0;
  }
  const buyImbalanceCount = levels.filter((l) => l.buyImbalance).length;
  const sellImbalanceCount = levels.filter((l) => l.sellImbalance).length;

  const top = levels[levels.length - 1];
  const bottom = levels[0];
  const unfinishedHigh = Boolean(top && top.sellVolume > 0 && top.buyVolume >= top.sellVolume * 0.5);
  const unfinishedLow = Boolean(bottom && bottom.buyVolume > 0 && bottom.sellVolume >= bottom.buyVolume * 0.5);

  const ranges = Math.max(1e-9, high - low);
  const closeLoc = (close - low) / ranges;
  const buyingExhaustion = delta > 0 && levels.length >= 3 && closeLoc <= 0.35 && buyImbalanceCount >= 1;
  const sellingExhaustion = delta < 0 && levels.length >= 3 && closeLoc >= 0.65 && sellImbalanceCount >= 1;

  const narrative: string[] = [];
  narrative.push(
    `Bar delta ${delta >= 0 ? "+" : ""}${delta.toFixed(3)} across ${levels.length} price levels, POC $${poc?.toFixed(2) ?? "--"}.`
  );
  if (maxStackedBuy >= cfg.stackedMinLevels) {
    narrative.push(`${maxStackedBuy} stacked buy imbalances — aggressive buyers lifted offers level after level.`);
  }
  if (maxStackedSell >= cfg.stackedMinLevels) {
    narrative.push(`${maxStackedSell} stacked sell imbalances — aggressive sellers hit bids level after level.`);
  }
  if (buyingExhaustion) {
    narrative.push("Buyers were aggressive but price closed in the lower part of the bar — passive sellers are absorbing.");
  }
  if (sellingExhaustion) {
    narrative.push("Sellers were aggressive but price closed in the upper part of the bar — passive buyers are absorbing.");
  }
  if (unfinishedHigh) narrative.push("Unfinished auction at the bar high — opposing volume left behind at the top.");
  if (unfinishedLow) narrative.push("Unfinished auction at the bar low — opposing volume left behind at the bottom.");

  return {
    barStart,
    open: round2(open),
    high: round2(high),
    low: round2(low),
    close: round2(close),
    volume: Number(volume.toFixed(4)),
    delta: Number(delta.toFixed(4)),
    levels,
    poc,
    hvnPrices: levels.filter((l) => l.isHvn).map((l) => l.price),
    buyImbalanceCount,
    sellImbalanceCount,
    maxStackedBuy,
    maxStackedSell,
    unfinishedHigh,
    unfinishedLow,
    buyingExhaustion,
    sellingExhaustion,
    narrative,
  };
}

export function computeFootprint(
  trades: TapeTrade[],
  opts: { atr?: number | null; barMs?: number; tickUsd?: number; config?: Partial<OrderFlowConfig>; maxBars?: number } = {}
): FootprintRead {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...(opts.config || {}) };
  const clean = validTrades(trades);
  const tickUsd = opts.tickUsd ?? cfg.footprintTickUsd ?? resolveFootprintTick(opts.atr);
  const barMs = opts.barMs ?? cfg.barMs;
  if (!clean.length) {
    return {
      available: false,
      provenance: "REAL_TAPE",
      tickUsd,
      bars: [],
      latest: null,
      maxStackedBuy: 0,
      maxStackedSell: 0,
      totalBuyImbalances: 0,
      totalSellImbalances: 0,
      narrative: ["No real tape trades available."],
    };
  }
  const grouped = new Map<number, TapeTrade[]>();
  for (const t of clean) {
    const b = Math.floor(t.ts / barMs) * barMs;
    const arr = grouped.get(b) || [];
    arr.push(t);
    grouped.set(b, arr);
  }
  const barKeys = Array.from(grouped.keys())
    .sort((a, b) => a - b)
    .slice(-(opts.maxBars ?? 12));
  const bars: FootprintBar[] = [];
  for (const k of barKeys) {
    const bar = buildFootprintBar(grouped.get(k)!, k, tickUsd, {
      imbalanceRatio: cfg.imbalanceRatio,
      stackedMinLevels: cfg.stackedMinLevels,
    });
    if (bar) bars.push(bar);
  }
  const latest = bars.length ? bars[bars.length - 1] : null;
  const maxStackedBuy = bars.reduce((m, b) => Math.max(m, b.maxStackedBuy), 0);
  const maxStackedSell = bars.reduce((m, b) => Math.max(m, b.maxStackedSell), 0);
  const totalBuyImbalances = bars.reduce((s, b) => s + b.buyImbalanceCount, 0);
  const totalSellImbalances = bars.reduce((s, b) => s + b.sellImbalanceCount, 0);
  const narrative = latest ? [...latest.narrative] : [];
  return {
    available: true,
    provenance: "REAL_TAPE",
    tickUsd,
    bars,
    latest,
    maxStackedBuy,
    maxStackedSell,
    totalBuyImbalances,
    totalSellImbalances,
    narrative,
  };
}

// ---------------------------------------------------------------------------
// 3. Large trades & potential icebergs
// ---------------------------------------------------------------------------

export interface LargeTradeEvent {
  ts: number;
  price: number;
  qty: number;
  notional: number;
  side: "BUY" | "SELL";
  level: "LARGE" | "WHALE";
  percentile: number;
}

export interface LargeTradeRead {
  available: boolean;
  sampleSize: number;
  p98Notional: number;
  p99_5Notional: number;
  events: LargeTradeEvent[];
  buyNotional: number;
  sellNotional: number;
}

export function detectLargeTrades(
  trades: TapeTrade[],
  config: Partial<OrderFlowConfig> = {},
  maxEvents = 60
): LargeTradeRead {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...config };
  const clean = validTrades(trades);
  const notionals = clean.map((t) => t.price * t.qty).sort((a, b) => a - b);
  const base: LargeTradeRead = {
    available: false,
    sampleSize: clean.length,
    p98Notional: 0,
    p99_5Notional: 0,
    events: [],
    buyNotional: 0,
    sellNotional: 0,
  };
  if (clean.length < 10) return base;
  const p98 = percentile(notionals, cfg.largeTradeP98);
  const p995 = percentile(notionals, cfg.largeTradeP99_5);
  const events: LargeTradeEvent[] = [];
  let buyNotional = 0;
  let sellNotional = 0;
  for (const t of clean) {
    const notional = t.price * t.qty;
    if (notional < p98) continue;
    const side = tradeSide(t);
    if (side === "BUY") buyNotional += notional;
    else sellNotional += notional;
    events.push({
      ts: t.ts,
      price: t.price,
      qty: t.qty,
      notional: Number(notional.toFixed(2)),
      side,
      level: notional >= p995 ? "WHALE" : "LARGE",
      percentile: notional >= p995 ? cfg.largeTradeP99_5 : cfg.largeTradeP98,
    });
  }
  events.sort((a, b) => b.ts - a.ts);
  return {
    available: true,
    sampleSize: clean.length,
    p98Notional: Number(p98.toFixed(2)),
    p99_5Notional: Number(p995.toFixed(2)),
    events: events.slice(0, maxEvents),
    buyNotional: Number(buyNotional.toFixed(2)),
    sellNotional: Number(sellNotional.toFixed(2)),
  };
}

export interface IcebergEvent {
  price: number;
  side: "BID" | "ASK";
  executedQty: number;
  maxVisibleQty: number;
  ratio: number;
  fillCount: number;
  firstTs: number;
  lastTs: number;
  label: "POTENTIAL ICEBERG";
  note: string;
}

export function detectPotentialIcebergs(
  trades: TapeTrade[],
  snapshots: DepthSnapshot[],
  config: Partial<OrderFlowConfig> = {}
): IcebergEvent[] {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...config };
  const clean = validTrades(trades);
  const snaps = (snapshots || []).filter((s) => s && Number.isFinite(s.eventTime)).slice().sort((a, b) => a.eventTime - b.eventTime);
  if (!clean.length || snaps.length < 2) return [];
  const tick = 0.05;
  const firstSnapTs = snaps[0].eventTime;
  const lastSnapTs = snaps[snaps.length - 1].eventTime;
  const windowTrades = clean.filter((t) => t.ts >= firstSnapTs - 60000 && t.ts <= lastSnapTs + 60000);

  // Aggregate execution per rounded price and aggressor side.
  const exec = new Map<string, { qty: number; fills: number; firstTs: number; lastTs: number; priceSum: number }>();
  for (const t of windowTrades) {
    const price = roundPriceToTick(t.price, tick);
    const side: "BID" | "ASK" = t.buyerMaker ? "BID" : "ASK";
    const key = `${side}:${price}`;
    const cur = exec.get(key) || { qty: 0, fills: 0, firstTs: t.ts, lastTs: t.ts, priceSum: 0 };
    cur.qty += t.qty;
    cur.fills++;
    cur.firstTs = Math.min(cur.firstTs, t.ts);
    cur.lastTs = Math.max(cur.lastTs, t.ts);
    cur.priceSum += t.price;
    exec.set(key, cur);
  }

  const out: IcebergEvent[] = [];
  for (const [key, ex] of Array.from(exec.entries())) {
    const [side, priceStr] = key.split(":");
    const price = Number(priceStr);
    const fills = windowTrades.filter((t) => {
      const s: "BID" | "ASK" = t.buyerMaker ? "BID" : "ASK";
      return s === side && Math.abs(t.price - price) <= tick;
    });
    if (fills.length < 2) continue;
    let maxVisible = 0;
    for (const s of snaps) {
      const levels = side === "BID" ? s.bids : s.asks;
      for (const l of levels) {
        if (Math.abs(l.price - price) <= tick) maxVisible = Math.max(maxVisible, l.qty);
      }
    }
    if (maxVisible <= 0) continue;
    const ratio = ex.qty / maxVisible;
    if (ratio < cfg.icebergExecToVisibleRatio) continue;
    out.push({
      price,
      side: side as "BID" | "ASK",
      executedQty: Number(ex.qty.toFixed(4)),
      maxVisibleQty: Number(maxVisible.toFixed(4)),
      ratio: Number(ratio.toFixed(2)),
      fillCount: ex.fills,
      firstTs: ex.firstTs,
      lastTs: ex.lastTs,
      label: "POTENTIAL ICEBERG",
      note: `Executed ${ex.qty.toFixed(2)} at $${price.toFixed(2)} in ${ex.fills} fills while max visible ${side === "BID" ? "bid" : "ask"} size was ${maxVisible.toFixed(2)} (${ratio.toFixed(1)}x). This is a POTENTIAL ICEBERG signal, not proof.`,
    });
  }
  return out.sort((a, b) => b.executedQty - a.executedQty).slice(0, 12);
}

// ---------------------------------------------------------------------------
// 4. Order-flow wave detector
// ---------------------------------------------------------------------------

export type OrderFlowWavePhase =
  | "FORMING"
  | "IMPULSE"
  | "PULLBACK"
  | "DECELERATING"
  | "EXHAUSTED"
  | "REVERSAL_RISK";

export interface OrderFlowWaveRead {
  available: boolean;
  direction: "BULLISH" | "BEARISH";
  phase: OrderFlowWavePhase;
  phaseLabel: string;
  strength: number;
  intensityPerSec: number;
  durationBars: number;
  durationMinutes: number;
  buyParticipationPct: number;
  sellParticipationPct: number;
  acceleration: number;
  startPrice: number;
  lastPrice: number;
  changePct: number;
  exhaustionTriggers: string[];
  reasons: string[];
}

export function computeOrderFlowWave(
  trades: TapeTrade[],
  config: Partial<OrderFlowConfig> = {}
): OrderFlowWaveRead | null {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...config };
  const clean = validTrades(trades);
  const bars = buildDeltaBars(clean, cfg);
  const empty: OrderFlowWaveRead = {
    available: false,
    direction: "BULLISH",
    phase: "FORMING",
    phaseLabel: "Forming",
    strength: 0,
    intensityPerSec: 0,
    durationBars: 0,
    durationMinutes: 0,
    buyParticipationPct: 50,
    sellParticipationPct: 50,
    acceleration: 0,
    startPrice: 0,
    lastPrice: 0,
    changePct: 0,
    exhaustionTriggers: [],
    reasons: ["No real tape available for the wave detector."],
  };
  if (bars.length < 3) return { ...empty, available: bars.length > 0 };
  const win = bars.slice(-30);
  const first = win[0];
  const last = win[win.length - 1];
  const priceChange = last.close - first.close;
  const totalDelta = win.reduce((s, b) => s + b.delta, 0);
  const buyVol = win.reduce((s, b) => s + b.buyVolume, 0);
  const sellVol = win.reduce((s, b) => s + b.sellVolume, 0);
  const vol = buyVol + sellVol;
  const buyParticipationPct = vol > 0 ? (buyVol / vol) * 100 : 50;
  const sellParticipationPct = 100 - buyParticipationPct;
  const direction: "BULLISH" | "BEARISH" =
    priceChange + totalDelta * 0.02 >= 0 ? "BULLISH" : "BEARISH";
  const dir = direction === "BULLISH" ? 1 : -1;
  const changePct = first.close > 0 ? (priceChange / first.close) * 100 : 0;

  const signedDelta = totalDelta * dir;
  const consistency =
    win.length > 1
      ? win.slice(1).filter((b) => (b.close - win[win.indexOf(b) - 1]?.close || 0) * dir >= 0).length / (win.length - 1)
      : 0;
  const strength = Math.round(
    clamp(
      (signedDelta / Math.max(1e-9, vol)) * 120 +
        (dir * changePct) * 8 +
        consistency * 25,
      0,
      100
    )
  );

  const recentDelta = win.slice(-3).reduce((s, b) => s + b.delta, 0) * dir;
  const priorDelta =
    win.slice(Math.max(0, win.length - 8), Math.max(0, win.length - 3)).reduce((s, b) => s + b.delta, 0) * dir;
  const acceleration = Number(((recentDelta - priorDelta) / Math.max(1e-9, vol)).toFixed(3));

  const recentHigh = Math.max(...win.map((b) => b.high));
  const recentLow = Math.min(...win.map((b) => b.low));
  const prevHigh = win.length > 5 ? Math.max(...win.slice(0, -3).map((b) => b.high)) : recentHigh;
  const prevLow = win.length > 5 ? Math.min(...win.slice(0, -3).map((b) => b.low)) : recentLow;
  const exhaustionTriggers: string[] = [];
  if (Math.abs(changePct) > 0.6 && acceleration < -0.05) exhaustionTriggers.push("Delta acceleration turned negative");
  if (strength < 28) exhaustionTriggers.push("Wave strength is weak");
  const last3 = win.slice(-3);
  const closesAgainst =
    dir === 1
      ? last3.every((b, i) => i === 0 || b.close <= last3[i - 1].close)
      : last3.every((b, i) => i === 0 || b.close >= last3[i - 1].close);
  if (closesAgainst && strength < 50) exhaustionTriggers.push("Last 3 bars close against the wave direction");

  let phase: OrderFlowWavePhase;
  if (win.length < 5) phase = "FORMING";
  else if (
    dir === 1
      ? last.close < prevLow && recentDelta < 0
      : last.close > prevHigh && recentDelta < 0
  ) {
    phase = "REVERSAL_RISK";
  } else if (exhaustionTriggers.length >= 2) {
    phase = "EXHAUSTED";
  } else if (acceleration < -0.03 && strength < 55) {
    phase = "DECELERATING";
  } else {
    const pulledBack =
      dir === 1 ? last.close < recentHigh - (recentHigh - recentLow) * 0.35 : last.close > recentLow + (recentHigh - recentLow) * 0.35;
    const withDelta = (dir === 1 && recentDelta > 0) || (dir === -1 && recentDelta < 0);
    if (pulledBack && withDelta) phase = "PULLBACK";
    else if (strength >= 45) phase = "IMPULSE";
    else phase = "FORMING";
  }
  const phaseLabel: Record<OrderFlowWavePhase, string> = {
    FORMING: "Forming",
    IMPULSE: "Impulse",
    PULLBACK: "Pullback",
    DECELERATING: "Decelerating",
    EXHAUSTED: "Exhausted",
    REVERSAL_RISK: "Reversal risk",
  };
  const spanSec = Math.max(1, (last.barStart - first.barStart) / 1000 + cfg.barMs / 1000);
  const intensityPerSec = Number((totalDelta / spanSec).toFixed(5));
  const reasons: string[] = [];
  reasons.push(
    `${direction === "BULLISH" ? "Bullish" : "Bearish"} tape wave: ${win.length} bars, price ${changePct >= 0 ? "+" : ""}${changePct.toFixed(2)}%, delta ${totalDelta >= 0 ? "+" : ""}${totalDelta.toFixed(2)}.`
  );
  reasons.push(
    `Participation: ${buyParticipationPct.toFixed(1)}% aggressive buys / ${sellParticipationPct.toFixed(1)}% aggressive sells.`
  );
  reasons.push(`Acceleration ${acceleration >= 0 ? "+" : ""}${acceleration} vs prior bars.`);
  reasons.push(...exhaustionTriggers);

  return {
    available: true,
    direction,
    phase,
    phaseLabel: phaseLabel[phase],
    strength,
    intensityPerSec,
    durationBars: win.length,
    durationMinutes: Number(((win.length * cfg.barMs) / 60000).toFixed(1)),
    buyParticipationPct: Number(buyParticipationPct.toFixed(1)),
    sellParticipationPct: Number(sellParticipationPct.toFixed(1)),
    acceleration,
    startPrice: round2(first.close),
    lastPrice: round2(last.close),
    changePct: Number(changePct.toFixed(2)),
    exhaustionTriggers,
    reasons,
  };
}

// ---------------------------------------------------------------------------
// 5. DOM / depth, step-back separation, pulling/stacking, spoof-like pull
// ---------------------------------------------------------------------------

export interface StepBackSeparation {
  side: "BID" | "ASK";
  price: number;
  previousQty: number;
  currentQty: number;
  restingReduction: number;
  executedQty: number;
  cancelledQty: number;
  addedQty: number;
  cancelRatioPct: number;
  classification: "PULLED_CANCELLED" | "EXECUTED" | "STACKED" | "UNCHANGED";
}

/**
 * Separate a resting-size reduction into executed fills and cancelled/pulled liquidity.
 * cancelled = max(0, (previous - current) - executedDuringWindow).
 */
export function separateExecutedVsCancelled(
  previousQty: number,
  currentQty: number,
  executedQty: number
): {
  restingReduction: number;
  executedQty: number;
  cancelledQty: number;
  addedQty: number;
  cancelRatio: number;
  classification: "PULLED_CANCELLED" | "EXECUTED" | "STACKED" | "UNCHANGED";
} {
  const prev = Math.max(0, previousQty);
  const cur = Math.max(0, currentQty);
  const exec = Math.max(0, executedQty);
  const restingReduction = Math.max(0, prev - cur);
  const addedQty = Math.max(0, cur - prev);
  const cancelledQty = Math.max(0, restingReduction - exec);
  const cancelRatio = prev > 0 ? cancelledQty / prev : 0;
  let classification: "PULLED_CANCELLED" | "EXECUTED" | "STACKED" | "UNCHANGED" = "UNCHANGED";
  if (addedQty > 0) classification = "STACKED";
  else if (cancelledQty > exec && cancelledQty > 0) classification = "PULLED_CANCELLED";
  else if (exec > 0 && restingReduction > 0) classification = "EXECUTED";
  else if (restingReduction > 0) classification = "PULLED_CANCELLED";
  return {
    restingReduction,
    executedQty: exec,
    cancelledQty,
    addedQty,
    cancelRatio: Number(cancelRatio.toFixed(3)),
    classification,
  };
}

export interface WallLevel {
  side: "BID" | "ASK";
  price: number;
  qty: number;
  distanceUsd: number;
  distancePct: number;
  shareOfSidePct: number;
  /** Pulling / stacking vs previous snapshot (negative = pulled). */
  deltaFromPrev: number;
  changeKind: "STACKING" | "PULLING" | "UNCHANGED";
}

export interface SpoofLikePull {
  side: "BID" | "ASK";
  price: number;
  previousQty: number;
  currentQty: number;
  disappearedQty: number;
  executedQty: number;
  cancelledQty: number;
  cancelRatioPct: number;
  firstSeenTs: number;
  detectedTs: number;
  label: "SPOOF-LIKE PULL";
  note: string;
}

export interface DepthLadderRow {
  price: number;
  bidQty: number;
  askQty: number;
  totalQty: number;
  side: "BID" | "ASK" | "BOTH";
  changeKind: "STACKING" | "PULLING" | "UNCHANGED";
  pullPct: number;
}

export interface DepthRead {
  available: boolean;
  provenance: OrderFlowProvenance;
  eventTime: number;
  bestBid: number;
  bestAsk: number;
  mid: number;
  spreadUsd: number;
  spreadTicks: number;
  tickUsd: number;
  totalBidQty: number;
  totalAskQty: number;
  imbalanceTop5Pct: number;
  imbalanceTop10Pct: number;
  imbalanceTop25Pct: number;
  imbalanceTop50Pct: number;
  walls: WallLevel[];
  ladder: DepthLadderRow[];
  pulling: { bidPulledQty: number; askPulledQty: number; bidStackedQty: number; askStackedQty: number };
  stepBackFeed: StepBackSeparation[];
  spoofAlerts: SpoofLikePull[];
  note: string;
}

export function depthImbalancePct(bids: DepthLevel[], asks: DepthLevel[], levels: number): number {
  const b = bids.slice(0, levels).reduce((s, l) => s + l.qty, 0);
  const a = asks.slice(0, levels).reduce((s, l) => s + l.qty, 0);
  if (b + a <= 0) return 0;
  return Number((((b - a) / (b + a)) * 100).toFixed(1));
}

export function executedQtyAtPrice(
  trades: TapeTrade[],
  price: number,
  tolerance: number,
  fromTs: number,
  toTs: number,
  side?: "BID" | "ASK"
): number {
  let sum = 0;
  for (const t of trades) {
    if (t.ts < fromTs || t.ts > toTs) continue;
    if (Math.abs(t.price - price) > tolerance) continue;
    if (side) {
      const execSide: "BID" | "ASK" = t.buyerMaker ? "BID" : "ASK";
      if (execSide !== side) continue;
    }
    sum += t.qty;
  }
  return sum;
}

export function detectSpoofLikePull(
  snapshots: DepthSnapshot[],
  trades: TapeTrade[],
  opts: { wallQuantile?: number; spoofMinCancelRatio?: number; spoofWindowMs?: number; maxDistanceUsd?: number; tickUsd?: number } = {}
): SpoofLikePull[] {
  const snaps = (snapshots || []).filter((s) => s && Number.isFinite(s.eventTime)).slice().sort((a, b) => a.eventTime - b.eventTime);
  if (snaps.length < 2) return [];
  const tick = opts.tickUsd ?? 0.01;
  const wallQ = opts.wallQuantile ?? DEFAULT_ORDER_FLOW_CONFIG.wallPercentile;
  const minCancel = opts.spoofMinCancelRatio ?? DEFAULT_ORDER_FLOW_CONFIG.spoofMinCancelRatio;
  const windowMs = opts.spoofWindowMs ?? DEFAULT_ORDER_FLOW_CONFIG.spoofWindowMs;
  const maxDist = opts.maxDistanceUsd ?? 10;
  const clean = validTrades(trades);
  const out: SpoofLikePull[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < snaps.length - 1; i++) {
    const prev = snaps[i];
    for (let j = i + 1; j < snaps.length; j++) {
      const cur = snaps[j];
      if (cur.eventTime - prev.eventTime > windowMs) break;
      const prevMid =
        prev.bids.length && prev.asks.length
          ? (prev.bids[0].price + prev.asks[0].price) / 2
          : 0;
      if (prevMid <= 0) continue;
      for (const side of ["BID", "ASK"] as const) {
        const prevLevels = side === "BID" ? prev.bids : prev.asks;
        const curLevels = side === "BID" ? cur.bids : cur.asks;
        const curMap = new Map<number, number>();
        for (const l of curLevels) curMap.set(roundPriceToTick(l.price, tick), l.qty);
        const allQty = prevLevels.map((l) => l.qty).sort((a, b) => a - b);
        if (allQty.length < 5) continue;
        const wallThreshold = percentile(allQty, wallQ);
        for (const lvl of prevLevels) {
          if (lvl.qty < wallThreshold || lvl.qty <= 0) continue;
          const dist = Math.abs(lvl.price - prevMid);
          if (dist > maxDist) continue;
          const key = `${side}:${roundPriceToTick(lvl.price, tick)}`;
          if (seen.has(key)) continue;
          const curQty = curMap.get(roundPriceToTick(lvl.price, tick)) ?? 0;
          const disappeared = lvl.qty - curQty;
          if (disappeared <= 0) continue;
          const executed = executedQtyAtPrice(
            clean,
            lvl.price,
            Math.max(tick, 0.02),
            prev.eventTime,
            cur.eventTime,
            side
          );
          const sep = separateExecutedVsCancelled(lvl.qty, curQty, executed);
          if (sep.cancelledQty / lvl.qty < minCancel) continue;
          // Price must have moved toward the wall (up for an ask wall, down for a bid wall).
          const curMid = cur.bids.length && cur.asks.length ? (cur.bids[0].price + cur.asks[0].price) / 2 : prevMid;
          const movedToward = side === "ASK" ? curMid >= prevMid : curMid <= prevMid;
          if (!movedToward) continue;
          seen.add(key);
          out.push({
            side,
            price: roundPriceToTick(lvl.price, tick),
            previousQty: Number(lvl.qty.toFixed(4)),
            currentQty: Number(curQty.toFixed(4)),
            disappearedQty: Number(disappeared.toFixed(4)),
            executedQty: Number(executed.toFixed(4)),
            cancelledQty: Number(sep.cancelledQty.toFixed(4)),
            cancelRatioPct: Number((sep.cancelRatio * 100).toFixed(1)),
            firstSeenTs: prev.eventTime,
            detectedTs: cur.eventTime,
            label: "SPOOF-LIKE PULL",
            note: `${side === "BID" ? "Bid" : "Ask"} wall at $${lvl.price.toFixed(2)} dropped ${(sep.cancelRatio * 100).toFixed(0)}% without matching fills as price moved toward it.`,
          });
        }
      }
    }
  }
  return out.sort((a, b) => b.detectedTs - a.detectedTs).slice(0, 20);
}

export function analyzeDepth(
  current: DepthSnapshot | null,
  previousSnapshots: DepthSnapshot[],
  trades: TapeTrade[],
  opts: { atr?: number | null; config?: Partial<OrderFlowConfig>; tickUsd?: number } = {}
): DepthRead {
  const cfg = { ...DEFAULT_ORDER_FLOW_CONFIG, ...(opts.config || {}) };
  const empty: DepthRead = {
    available: false,
    provenance: "OHLC_PROXY",
    eventTime: 0,
    bestBid: 0,
    bestAsk: 0,
    mid: 0,
    spreadUsd: 0,
    spreadTicks: 0,
    tickUsd: 0.01,
    totalBidQty: 0,
    totalAskQty: 0,
    imbalanceTop5Pct: 0,
    imbalanceTop10Pct: 0,
    imbalanceTop25Pct: 0,
    imbalanceTop50Pct: 0,
    walls: [],
    ladder: [],
    pulling: { bidPulledQty: 0, askPulledQty: 0, bidStackedQty: 0, askStackedQty: 0 },
    stepBackFeed: [],
    spoofAlerts: [],
    note: "No real depth snapshot available — DOM metrics are not estimated.",
  };
  if (!current || !current.bids.length || !current.asks.length) return empty;
  const bids = current.bids.slice().sort((a, b) => b.price - a.price);
  const asks = current.asks.slice().sort((a, b) => a.price - b.price);
  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const mid = (bestBid + bestAsk) / 2;
  const tickUsd = opts.tickUsd ?? Math.max(0.01, Number((bestAsk - bestBid).toFixed(2)));
  const spreadUsd = Number((bestAsk - bestBid).toFixed(2));
  const spreadTicks = tickUsd > 0 ? Math.round((bestAsk - bestBid) / tickUsd) : 0;
  const totalBidQty = bids.reduce((s, l) => s + l.qty, 0);
  const totalAskQty = asks.reduce((s, l) => s + l.qty, 0);

  const snaps = (previousSnapshots || []).filter((s) => s && Number.isFinite(s.eventTime)).slice().sort((a, b) => a.eventTime - b.eventTime);
  const prev = snaps.length ? snaps[snaps.length - 1] : null;
  const prevBidMap = new Map<number, number>();
  const prevAskMap = new Map<number, number>();
  if (prev) {
    for (const l of prev.bids) prevBidMap.set(roundPriceToTick(l.price, 0.01), l.qty);
    for (const l of prev.asks) prevAskMap.set(roundPriceToTick(l.price, 0.01), l.qty);
  }
  const prevBy = (side: "BID" | "ASK", price: number): number =>
    (side === "BID" ? prevBidMap : prevAskMap).get(roundPriceToTick(price, 0.01)) ?? 0;

  const allQty = [...bids, ...asks].map((l) => l.qty).sort((a, b) => a - b);
  const wallThreshold = percentile(allQty, cfg.wallPercentile);
  const maxWallDist = Math.max(3, (opts.atr && Number.isFinite(opts.atr) ? opts.atr : 2) * 6);

  const buildWalls = (levels: DepthLevel[], side: "BID" | "ASK", sideTotal: number): WallLevel[] => {
    const out: WallLevel[] = [];
    for (const l of levels) {
      if (l.qty < wallThreshold || l.qty <= 0) continue;
      const distanceUsd = Math.abs(l.price - mid);
      if (distanceUsd > maxWallDist) continue;
      const prevQty = prevBy(side, l.price);
      const delta = l.qty - prevQty;
      out.push({
        side,
        price: Number(l.price.toFixed(2)),
        qty: Number(l.qty.toFixed(4)),
        distanceUsd: Number(distanceUsd.toFixed(2)),
        distancePct: Number(((distanceUsd / mid) * 100).toFixed(3)),
        shareOfSidePct: sideTotal > 0 ? Number(((l.qty / sideTotal) * 100).toFixed(1)) : 0,
        deltaFromPrev: Number(delta.toFixed(4)),
        changeKind: Math.abs(delta) < Math.max(0.5, l.qty * 0.15) ? "UNCHANGED" : delta > 0 ? "STACKING" : "PULLING",
      });
    }
    return out;
  };
  const walls = [...buildWalls(bids, "BID", totalBidQty), ...buildWalls(asks, "ASK", totalAskQty)].sort(
    (a, b) => b.qty - a.qty
  ).slice(0, 12);

  // Build ladder around the mid from top 25 levels each side.
  const ladderMap = new Map<number, DepthLadderRow>();
  const ladderLevels = 25;
  for (let i = 0; i < Math.min(ladderLevels, bids.length); i++) {
    const l = bids[i];
    const price = Number(l.price.toFixed(2));
    const prevQty = prevBy("BID", l.price);
    const row: DepthLadderRow = ladderMap.get(price) || {
      price,
      bidQty: 0,
      askQty: 0,
      totalQty: 0,
      side: "BID",
      changeKind: "UNCHANGED",
      pullPct: 0,
    };
    row.bidQty = Number(l.qty.toFixed(4));
    row.totalQty += l.qty;
    if (prev) {
      const delta = l.qty - prevQty;
      row.pullPct = prevQty > 0 ? Number(((delta / prevQty) * 100).toFixed(1)) : 0;
      row.changeKind = prevQty <= 0 ? "STACKING" : delta > Math.max(0.5, prevQty * 0.15) ? "STACKING" : delta < -Math.max(0.5, prevQty * 0.15) ? "PULLING" : "UNCHANGED";
    }
    ladderMap.set(price, row);
  }
  for (let i = 0; i < Math.min(ladderLevels, asks.length); i++) {
    const l = asks[i];
    const price = Number(l.price.toFixed(2));
    const prevQty = prevBy("ASK", l.price);
    const row: DepthLadderRow = ladderMap.get(price) || {
      price,
      bidQty: 0,
      askQty: 0,
      totalQty: 0,
      side: "ASK",
      changeKind: "UNCHANGED",
      pullPct: 0,
    };
    row.askQty = Number(l.qty.toFixed(4));
    row.totalQty += l.qty;
    if (prev) {
      const delta = l.qty - prevQty;
      row.pullPct = prevQty > 0 ? Number(((delta / prevQty) * 100).toFixed(1)) : 0;
      row.changeKind = prevQty <= 0 ? "STACKING" : delta > Math.max(0.5, prevQty * 0.15) ? "STACKING" : delta < -Math.max(0.5, prevQty * 0.15) ? "PULLING" : "UNCHANGED";
    }
    ladderMap.set(price, row);
  }
  const ladder = Array.from(ladderMap.values()).sort((a, b) => b.price - a.price);

  // Pulling / stacking + step-back feed with executed-vs-cancelled separation.
  let bidPulledQty = 0;
  let askPulledQty = 0;
  let bidStackedQty = 0;
  let askStackedQty = 0;
  const stepBackFeed: StepBackSeparation[] = [];
  if (prev) {
    for (const side of ["BID", "ASK"] as const) {
      const prevLevels = side === "BID" ? prev.bids : prev.asks;
      const curLevels = side === "BID" ? bids : asks;
      const curMap = new Map<number, number>();
      for (const l of curLevels) curMap.set(roundPriceToTick(l.price, 0.01), l.qty);
      const keys = new Set<number>();
      for (const l of prevLevels) keys.add(roundPriceToTick(l.price, 0.01));
      for (const l of curLevels) keys.add(roundPriceToTick(l.price, 0.01));
      for (const k of Array.from(keys)) {
        const prevQty = (side === "BID" ? prevBidMap : prevAskMap).get(k) ?? 0;
        const curQty = curMap.get(k) ?? 0;
        if (prevQty === curQty) continue;
        const executed = executedQtyAtPrice(trades, k, 0.02, prev.eventTime, current.eventTime, side);
        const sep = separateExecutedVsCancelled(prevQty, curQty, executed);
        if (sep.classification === "PULLED_CANCELLED") {
          if (side === "BID") bidPulledQty += sep.cancelledQty;
          else askPulledQty += sep.cancelledQty;
        } else if (sep.classification === "STACKED") {
          if (side === "BID") bidStackedQty += sep.addedQty;
          else askStackedQty += sep.addedQty;
        }
        if (Math.abs(prevQty - curQty) > 0.05 || executed > 0) {
          stepBackFeed.push({
            side,
            price: k,
            previousQty: Number(prevQty.toFixed(4)),
            currentQty: Number(curQty.toFixed(4)),
            restingReduction: Number(sep.restingReduction.toFixed(4)),
            executedQty: Number(executed.toFixed(4)),
            cancelledQty: Number(sep.cancelledQty.toFixed(4)),
            addedQty: Number(sep.addedQty.toFixed(4)),
            cancelRatioPct: Number((sep.cancelRatio * 100).toFixed(1)),
            classification: sep.classification,
          });
        }
      }
    }
    stepBackFeed.sort((a, b) => Math.max(b.cancelledQty, b.addedQty) - Math.max(a.cancelledQty, a.addedQty));
  }

  const spoofAlerts = detectSpoofLikePull(snaps.concat(current), trades, {
    wallQuantile: cfg.wallPercentile,
    spoofMinCancelRatio: cfg.spoofMinCancelRatio,
    spoofWindowMs: cfg.spoofWindowMs,
    maxDistanceUsd: maxWallDist,
    tickUsd: 0.01,
  });

  return {
    available: true,
    provenance: "REAL_TAPE",
    eventTime: current.eventTime,
    bestBid,
    bestAsk,
    mid: Number(mid.toFixed(2)),
    spreadUsd,
    spreadTicks,
    tickUsd,
    totalBidQty: Number(totalBidQty.toFixed(4)),
    totalAskQty: Number(totalAskQty.toFixed(4)),
    imbalanceTop5Pct: depthImbalancePct(bids, asks, 5),
    imbalanceTop10Pct: depthImbalancePct(bids, asks, 10),
    imbalanceTop25Pct: depthImbalancePct(bids, asks, 25),
    imbalanceTop50Pct: depthImbalancePct(bids, asks, 50),
    walls,
    ladder,
    pulling: {
      bidPulledQty: Number(bidPulledQty.toFixed(4)),
      askPulledQty: Number(askPulledQty.toFixed(4)),
      bidStackedQty: Number(bidStackedQty.toFixed(4)),
      askStackedQty: Number(askStackedQty.toFixed(4)),
    },
    stepBackFeed: stepBackFeed.slice(0, 24),
    spoofAlerts,
    note: spoofAlerts.length
      ? `${spoofAlerts.length} SPOOF-LIKE PULL alert(s) detected — treat these walls as unreliable.`
      : "Depth ladder live. Executed fills are separated from cancelled liquidity.",
  };
}

// ---------------------------------------------------------------------------
// Heatmap ring buffer + bounded trade store
// ---------------------------------------------------------------------------

export interface HeatmapSeriesPoint {
  ts: number;
  mid: number;
  bidQty: number;
  askQty: number;
  topBidLevels: Array<{ price: number; qty: number }>;
  topAskLevels: Array<{ price: number; qty: number }>;
}

export function pushHeatmapSnapshot(
  buffer: HeatmapSeriesPoint[],
  snapshot: DepthSnapshot,
  maxLen = DEFAULT_ORDER_FLOW_CONFIG.heatmapMaxSnapshots
): HeatmapSeriesPoint[] {
  if (!snapshot || !snapshot.bids.length || !snapshot.asks.length) return buffer;
  const bestBid = snapshot.bids[0].price;
  const bestAsk = snapshot.asks[0].price;
  const point: HeatmapSeriesPoint = {
    ts: snapshot.eventTime,
    mid: Number(((bestBid + bestAsk) / 2).toFixed(2)),
    bidQty: Number(snapshot.bids.slice(0, 25).reduce((s, l) => s + l.qty, 0).toFixed(3)),
    askQty: Number(snapshot.asks.slice(0, 25).reduce((s, l) => s + l.qty, 0).toFixed(3)),
    topBidLevels: snapshot.bids.slice(0, 12).map((l) => ({ price: l.price, qty: l.qty })),
    topAskLevels: snapshot.asks.slice(0, 12).map((l) => ({ price: l.price, qty: l.qty })),
  };
  const next = buffer.length >= maxLen ? buffer.slice(buffer.length - maxLen + 1) : buffer.slice();
  next.push(point);
  return next;
}

export function pushBoundedTrades(
  buffer: TapeTrade[],
  incoming: TapeTrade[],
  maxLen = DEFAULT_ORDER_FLOW_CONFIG.maxTrades
): TapeTrade[] {
  if (!incoming.length) return buffer;
  const combined = buffer.concat(incoming);
  return combined.length > maxLen ? combined.slice(combined.length - maxLen) : combined;
}
