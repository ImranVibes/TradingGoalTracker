/**
 * Unified Gold Market Analyst reasoning engine.
 *
 * Combines structure/SMC, liquidity, real order flow (or clearly downweighted OHLC proxy),
 * waves, volume profile, DOM/depth, MTF alignment, session context and macro/news risk
 * into one weighted read with a 9-state bias ladder, market condition, institutional
 * briefing, bullish/bearish scenario plans and an explicit "Why NOT to Trade" guard list.
 */

import type { GoldCandle } from "./ctrader";
import type { GoldSessionRead, GoldSuperAnalysis, GoldWaveRead, OrderFlowRead } from "./goldProAnalysis";
import type { OrderFlowProvenance, DeltaRead, FootprintRead, OrderFlowWaveRead, DepthRead, LargeTradeRead } from "./goldOrderFlowEngine";
import type { LiquidityMap, MtfMatrixRead, SmcRead } from "./goldLiquiditySMC";
import type { ExtendedVolumeProfile } from "./goldVolumeProfile";
import type { GoldMacroRead } from "./goldProAnalysis";
import { computeEmaLine } from "./goldIndicators";

export type AnalystBias =
  | "EXTREME_BULLISH"
  | "STRONG_BULLISH"
  | "BULLISH"
  | "SLIGHTLY_BULLISH"
  | "NEUTRAL_CHOP"
  | "SLIGHTLY_BEARISH"
  | "BEARISH"
  | "STRONG_BEARISH"
  | "EXTREME_BEARISH";

export type MarketCondition =
  | "STRONG_TREND_UP"
  | "TREND_UP_PULLBACK"
  | "ACCUMULATION_RANGE"
  | "BALANCED_RANGE"
  | "DISTRIBUTION_RANGE"
  | "TREND_DOWN_PULLBACK"
  | "STRONG_TREND_DOWN"
  | "LIQUIDITY_SWEEP_REVERSAL"
  | "BREAKOUT_EXPANSION"
  | "EXHAUSTION_TOPPING"
  | "EXHAUSTION_BOTTOMING"
  | "NEWS_VOLATILITY_FREEZE";

export type DataQuality = "LIVE_TAPE" | "PARTIAL" | "OHLC_PROXY";

export interface AnalystSubScore {
  key: string;
  label: string;
  /** 0–100 (50 = neutral). */
  score: number;
  weight: number;
  effectiveWeight: number;
  reasons: string[];
}

export interface ScenarioChecklistItem {
  label: string;
  passed: boolean;
}

export interface ScenarioPlan {
  side: "BULLISH" | "BEARISH";
  title: string;
  triggerConditions: string[];
  confirmationChecklist: ScenarioChecklistItem[];
  entryZone: { from: number; to: number };
  targets: { tp1: number; tp2: number; tp3: number };
  invalidation: number;
  narrative: string;
}

export interface TradeGuardFlag {
  code: string;
  severity: "HIGH" | "MEDIUM" | "LOW";
  title: string;
  detail: string;
}

export interface HorizonRead {
  micro: number;
  mid: number;
  macro: number;
  alignment: "ALIGNED" | "DIVERGENT" | "MIXED";
  note: string;
}

export interface AnalystEventLite {
  title: string;
  country?: string;
  impact?: string;
  timestampMs?: number;
  minutesUntil?: number;
}

export interface AnalystInputs {
  lastPrice: number;
  timeframe: string;
  candles?: GoldCandle[];
  atr?: number | null;
  superAnalysis?: GoldSuperAnalysis | null;
  orderFlowProxy?: OrderFlowRead | null;
  mtf?: MtfMatrixRead | null;
  liquidity?: LiquidityMap | null;
  smc?: SmcRead | null;
  dailyProfile?: ExtendedVolumeProfile | null;
  weeklyProfile?: ExtendedVolumeProfile | null;
  sessionProfile?: ExtendedVolumeProfile | null;
  fixedRangeProfile?: ExtendedVolumeProfile | null;
  delta?: DeltaRead | null;
  footprint?: FootprintRead | null;
  wave?: OrderFlowWaveRead | null;
  candleWave?: GoldWaveRead | null;
  depth?: DepthRead | null;
  largeTrades?: LargeTradeRead | null;
  icebergs?: Array<{ price: number; side: "BID" | "ASK" }> | null;
  session?: GoldSessionRead | null;
  macro?: {
    read?: GoldMacroRead | null;
    events?: AnalystEventLite[];
    nowMs?: number;
  } | null;
  provenance: {
    tape: OrderFlowProvenance;
    wsConnected: boolean;
    basisUsd: number | null;
    axiomBid?: number | null;
    axiomAsk?: number | null;
  };
}

export interface AnalystVerdict {
  ready: boolean;
  bias: AnalystBias;
  biasLabel: string;
  biasScore: number;
  condition: MarketCondition;
  conditionLabel: string;
  confidence: number;
  dataQuality: DataQuality;
  subScores: AnalystSubScore[];
  horizon: HorizonRead;
  briefing: string;
  bullishScenario: ScenarioPlan;
  bearishScenario: ScenarioPlan;
  whyNotToTrade: TradeGuardFlag[];
  keyLevels: {
    nearestBsL: number | null;
    nearestSsL: number | null;
    poc: number | null;
    vah: number | null;
    val: number | null;
    rangeHigh: number | null;
    rangeLow: number | null;
    equilibrium: number | null;
  };
  provenance: AnalystInputs["provenance"];
  generatedAt: number;
}

const BIAS_LABEL: Record<AnalystBias, string> = {
  EXTREME_BULLISH: "Extreme Bullish",
  STRONG_BULLISH: "Strong Bullish",
  BULLISH: "Bullish",
  SLIGHTLY_BULLISH: "Slightly Bullish",
  NEUTRAL_CHOP: "Neutral / Chop",
  SLIGHTLY_BEARISH: "Slightly Bearish",
  BEARISH: "Bearish",
  STRONG_BEARISH: "Strong Bearish",
  EXTREME_BEARISH: "Extreme Bearish",
};

const CONDITION_LABEL: Record<MarketCondition, string> = {
  STRONG_TREND_UP: "Strong trend up",
  TREND_UP_PULLBACK: "Trend up pullback",
  ACCUMULATION_RANGE: "Accumulation range",
  BALANCED_RANGE: "Balanced range",
  DISTRIBUTION_RANGE: "Distribution range",
  TREND_DOWN_PULLBACK: "Trend down pullback",
  STRONG_TREND_DOWN: "Strong trend down",
  LIQUIDITY_SWEEP_REVERSAL: "Liquidity sweep reversal",
  BREAKOUT_EXPANSION: "Breakout expansion",
  EXHAUSTION_TOPPING: "Exhaustion topping",
  EXHAUSTION_BOTTOMING: "Exhaustion bottoming",
  NEWS_VOLATILITY_FREEZE: "News volatility freeze",
};

/** Exact 9-state bias ladder requested by the analyst spec. */
export function biasFromScore(score: number): AnalystBias {
  const s = Math.max(0, Math.min(100, score));
  if (s >= 85) return "EXTREME_BULLISH";
  if (s >= 72) return "STRONG_BULLISH";
  if (s >= 61) return "BULLISH";
  if (s >= 54) return "SLIGHTLY_BULLISH";
  if (s >= 46) return "NEUTRAL_CHOP";
  if (s >= 40) return "SLIGHTLY_BEARISH";
  if (s >= 29) return "BEARISH";
  if (s >= 16) return "STRONG_BEARISH";
  return "EXTREME_BEARISH";
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function dirOfBias(bias: string): -1 | 0 | 1 {
  if (bias.includes("BULL")) return 1;
  if (bias.includes("BEAR")) return -1;
  return 0;
}

function last<T>(arr: T[] | null | undefined): T | undefined {
  return arr && arr.length ? arr[arr.length - 1] : undefined;
}

function makeSubScore(key: string, label: string, score: number, weight: number, reasons: string[], qualityFactor = 1): AnalystSubScore {
  const s = clamp(score, 0, 100);
  return {
    key,
    label,
    score: Math.round(s),
    weight,
    effectiveWeight: Number((weight * qualityFactor).toFixed(2)),
    reasons: reasons.slice(0, 6),
  };
}

// ---------------------------------------------------------------------------
// Sub-score builders
// ---------------------------------------------------------------------------

function structureScore(smc: SmcRead | null | undefined, price: number): AnalystSubScore {
  const reasons: string[] = [];
  if (!smc || !smc.available) {
    return makeSubScore("structure", "Structure / SMC", 50, 18, ["No SMC structure available yet."]);
  }
  let score = 50;
  const trendDir = smc.trend === "BULLISH" ? 1 : smc.trend === "BEARISH" ? -1 : 0;
  score += trendDir * 8;
  if (trendDir !== 0) reasons.push(`SMC structure trend is ${smc.trend.toLowerCase()}.`);
  const recent = smc.events.slice(-3);
  for (const ev of recent) {
    const d = ev.direction === "BULLISH" ? 1 : -1;
    const pts = ev.kind === "MSS" ? 12 : ev.kind === "CHOCH" ? 10 : 7;
    score += d * (ev.displacement ? pts : pts * 0.6);
    reasons.push(`${ev.kind} ${ev.direction.toLowerCase()}${ev.displacement ? " with displacement" : ""}.`);
  }
  const freshBull = smc.zones.filter((z) => z.status === "FRESH" && z.direction === "BULLISH").length;
  const freshBear = smc.zones.filter((z) => z.status === "FRESH" && z.direction === "BEARISH").length;
  score += clamp(freshBull * 3, 0, 10) - clamp(freshBear * 3, 0, 10);
  if (freshBull || freshBear) {
    reasons.push(`Fresh zones: ${freshBull} bullish / ${freshBear} bearish still unmitigated.`);
  }
  if (smc.dealingRange) {
    const zone = smc.dealingRange.currentZone;
    if (zone === "DISCOUNT") {
      score += 7;
      reasons.push(`Price in discount ($${smc.dealingRange.equilibrium.toFixed(2)} equilibrium).`);
    } else if (zone === "PREMIUM") {
      score -= 7;
      reasons.push(`Price in premium ($${smc.dealingRange.equilibrium.toFixed(2)} equilibrium).`);
    }
  }
  const activeBullObNear = smc.zones.find(
    (z) => z.direction === "BULLISH" && (z.kind === "OB" || z.kind === "BREAKER") && z.status !== "INVALIDATED" && price >= z.bottom - smc.atr && price <= z.top + smc.atr
  );
  const activeBearObNear = smc.zones.find(
    (z) => z.direction === "BEARISH" && (z.kind === "OB" || z.kind === "BREAKER") && z.status !== "INVALIDATED" && price >= z.bottom - smc.atr && price <= z.top + smc.atr
  );
  if (activeBullObNear) {
    score += 5;
    reasons.push(`Price is testing a bullish ${activeBullObNear.kind} $${activeBullObNear.bottom.toFixed(2)}–$${activeBullObNear.top.toFixed(2)}.`);
  }
  if (activeBearObNear) {
    score -= 5;
    reasons.push(`Price is testing a bearish ${activeBearObNear.kind} $${activeBearObNear.bottom.toFixed(2)}–$${activeBearObNear.top.toFixed(2)}.`);
  }
  return makeSubScore("structure", "Structure / SMC", score, 18, reasons.length ? reasons : ["Structure is balanced."]);
}

function liquidityScore(liq: LiquidityMap | null | undefined, price: number, atr: number): AnalystSubScore {
  const reasons: string[] = [];
  if (!liq || !liq.available) {
    return makeSubScore("liquidity", "Liquidity", 50, 12, ["No liquidity map available yet."]);
  }
  let score = 50;
  const recentSweeps = liq.sweeps.slice(-10);
  for (const s of recentSweeps.slice(-4)) {
    if (s.side === "LOW" && s.reclaimed) {
      score += 6;
      reasons.push(`SSL sweep at $${s.price.toFixed(2)} reclaimed (bullish).`);
    } else if (s.side === "HIGH" && s.reclaimed) {
      score -= 6;
      reasons.push(`BSL sweep at $${s.price.toFixed(2)} reclaimed (bearish).`);
    } else if (s.side === "HIGH" && !s.reclaimed) {
      score += 3;
      reasons.push(`BSL at $${s.price.toFixed(2)} consumed — breakouts above are supported.`);
    } else if (s.side === "LOW" && !s.reclaimed) {
      score -= 3;
      reasons.push(`SSL at $${s.price.toFixed(2)} consumed — breakdown below is supported.`);
    }
  }
  const recentSfps = liq.sfps.slice(-3);
  for (const sfp of recentSfps) {
    score += sfp.bias === "BULLISH" ? 5 : -5;
    reasons.push(`${sfp.bias} SFP at $${sfp.price.toFixed(2)}.`);
  }
  const bsl = liq.nearestBsLPool;
  const ssl = liq.nearestSsLPool;
  if (bsl && Math.abs(bsl.price - price) <= atr * 2.5) {
    score += 4;
    reasons.push(`Untouched BSL magnet at $${bsl.price.toFixed(2)} (${bsl.source}) sits ${((bsl.price - price) / Math.max(0.01, atr)).toFixed(1)} ATR above.`);
  }
  if (ssl && Math.abs(price - ssl.price) <= atr * 2.5) {
    score -= 4;
    reasons.push(`Untouched SSL magnet at $${ssl.price.toFixed(2)} (${ssl.source}) sits ${((price - ssl.price) / Math.max(0.01, atr)).toFixed(1)} ATR below.`);
  }
  const bullishVoid = liq.voids.slice(-6).find((v) => !v.filled && v.low > price);
  const bearishVoid = liq.voids.slice(-6).find((v) => !v.filled && v.high < price);
  if (bullishVoid) {
    score += 3;
    reasons.push(`Unfilled liquidity void $${bullishVoid.low.toFixed(2)}–$${bullishVoid.high.toFixed(2)} above.`);
  }
  if (bearishVoid) {
    score -= 3;
    reasons.push(`Unfilled liquidity void $${bearishVoid.low.toFixed(2)}–$${bearishVoid.high.toFixed(2)} below.`);
  }
  const untouchedBs = liq.pools.filter((p) => p.side === "BSL" && p.status === "UNTOUCHED").length;
  const untouchedSs = liq.pools.filter((p) => p.side === "SSL" && p.status === "UNTOUCHED").length;
  if (untouchedBs || untouchedSs) reasons.push(`${untouchedBs} untouched BSL pools / ${untouchedSs} untouched SSL pools remain.`);
  return makeSubScore("liquidity", "Liquidity", score, 12, reasons.length ? reasons : ["Liquidity pools are balanced."]);
}

function orderFlowScore(
  delta: DeltaRead | null | undefined,
  proxy: OrderFlowRead | null | undefined,
  footprint: FootprintRead | null | undefined,
  wave: OrderFlowWaveRead | null | undefined
): AnalystSubScore {
  const weight = 16;
  if (delta && delta.available) {
    let score = 50;
    const reasons: string[] = [];
    score += clamp((delta.buyPressurePct - 50) * 0.55, -14, 14);
    reasons.push(`Real tape buying pressure ${delta.buyPressurePct.toFixed(1)}% (delta ${delta.deltaPct >= 0 ? "+" : ""}${delta.deltaPct.toFixed(1)}%).`);
    if (delta.cvdTrend === "RISING") score += 6;
    else if (delta.cvdTrend === "FALLING") score -= 6;
    reasons.push(`CVD ${delta.cvdTrend.toLowerCase()} (slope ${delta.cvdSlope >= 0 ? "+" : ""}${delta.cvdSlope.toFixed(3)}/bar).`);
    if (delta.absorption.side === "BUYERS_ABSORBING_SELLS") {
      score += clamp(delta.absorption.strength * 0.12, 4, 10);
      reasons.push(delta.absorption.note);
    } else if (delta.absorption.side === "SELLERS_ABSORBING_BUYS") {
      score -= clamp(delta.absorption.strength * 0.12, 4, 10);
      reasons.push(delta.absorption.note);
    }
    if (delta.divergence.detected && delta.divergence.kind) {
      const strengthPts = delta.divergence.strength === "STRONG" ? 9 : delta.divergence.strength === "MODERATE" ? 6 : 3;
      score += (delta.divergence.kind === "BULLISH" ? 1 : -1) * strengthPts;
      reasons.push(delta.divergence.note);
    }
    if (wave && wave.available) {
      const wDir = wave.direction === "BULLISH" ? 1 : -1;
      const phaseFactor =
        wave.phase === "IMPULSE" ? 1 : wave.phase === "PULLBACK" ? 0.4 : wave.phase === "FORMING" ? 0.5 : wave.phase === "DECELERATING" ? 0.25 : -0.2;
      score += wDir * phaseFactor * (wave.strength / 100) * 10;
      reasons.push(`Order-flow wave is ${wave.direction.toLowerCase()} / ${wave.phaseLabel.toLowerCase()} (strength ${wave.strength}/100).`);
    }
    if (footprint && footprint.available && footprint.latest) {
      const f = footprint.latest;
      if (f.maxStackedBuy >= 3) {
        score += 4;
        reasons.push(`${f.maxStackedBuy} stacked buy imbalances on the latest footprint bar.`);
      }
      if (f.maxStackedSell >= 3) {
        score -= 4;
        reasons.push(`${f.maxStackedSell} stacked sell imbalances on the latest footprint bar.`);
      }
      if (f.buyingExhaustion) {
        score -= 4;
        reasons.push("Buying exhaustion on footprint — aggressive buyers absorbed.");
      }
      if (f.sellingExhaustion) {
        score += 4;
        reasons.push("Selling exhaustion on footprint — aggressive sellers absorbed.");
      }
    }
    return makeSubScore("orderFlow", "Order Flow / CVD", score, weight, reasons, 1);
  }
  if (proxy && proxy.volumeAvailable) {
    const score = 50 + clamp(proxy.score * 0.35, -25, 25);
    return makeSubScore(
      "orderFlow",
      "Order Flow (OHLC proxy)",
      score,
      weight,
      [
        `OHLC proxy only (no real tape): ${proxy.label.toLowerCase()}, score ${proxy.score}.`,
        ...proxy.reasons.slice(0, 2),
      ],
      0.25
    );
  }
  return makeSubScore("orderFlow", "Order Flow / CVD", 50, weight, ["No real tape or volume proxy — order flow excluded from conviction."], 0.1);
}

function waveScore(wave: OrderFlowWaveRead | null | undefined, candleWave: GoldWaveRead | null | undefined): AnalystSubScore {
  if (wave && wave.available) {
    const d = wave.direction === "BULLISH" ? 1 : -1;
    const phaseFactor =
      wave.phase === "IMPULSE" ? 1 : wave.phase === "PULLBACK" ? 0.45 : wave.phase === "FORMING" ? 0.5 : wave.phase === "DECELERATING" ? 0.2 : -0.15;
    const score = 50 + d * (wave.strength / 100) * phaseFactor * 42;
    const reasons = [
      `Tape wave ${wave.direction.toLowerCase()} · ${wave.phaseLabel} · strength ${wave.strength}/100.`,
      `Duration ${wave.durationMinutes}m, delta intensity ${wave.intensityPerSec}/s, acceleration ${wave.acceleration}.`,
      ...wave.exhaustionTriggers,
    ];
    return makeSubScore("wave", "Wave Health & Phase", score, 10, reasons);
  }
  if (candleWave) {
    const d = candleWave.kind === "BULLISH" ? 1 : -1;
    const factor = candleWave.phase === "RUNNING" ? 0.9 : candleWave.phase === "COMING" ? 0.6 : 0.25;
    const score = 50 + d * (candleWave.strengthScore / 100) * factor * 38;
    return makeSubScore(
      "wave",
      "Wave Health (OHLC proxy)",
      score,
      10,
      [`Candle wave ${candleWave.phaseLabel} · strength ${candleWave.strengthScore}/100.`, ...candleWave.reasons.slice(0, 2)],
      0.4
    );
  }
  return makeSubScore("wave", "Wave Health & Phase", 50, 10, ["No wave read available yet."]);
}

function profileScore(profile: ExtendedVolumeProfile | null | undefined, price: number, atr: number, label: string, weight: number): AnalystSubScore {
  if (!profile) return makeSubScore("volumeProfile", "Volume Profile", 50, weight, [`${label} profile not available yet.`]);
  let score = 50;
  const reasons: string[] = [];
  const band = Math.max(0.3, atr * 0.25);
  if (price > profile.vah + band) {
    score += 10;
    reasons.push(`Price is accepted above ${label} VAH $${profile.vah.toFixed(2)} (bullish acceptance).`);
  } else if (price < profile.val - band) {
    score -= 10;
    reasons.push(`Price is accepted below ${label} VAL $${profile.val.toFixed(2)} (bearish acceptance).`);
  } else if (price > profile.poc) {
    score += 4;
    reasons.push(`Price is above ${label} POC $${profile.poc.toFixed(2)} inside value.`);
  } else if (price < profile.poc) {
    score -= 4;
    reasons.push(`Price is below ${label} POC $${profile.poc.toFixed(2)} inside value.`);
  } else {
    reasons.push(`Price is at ${label} POC $${profile.poc.toFixed(2)}.`);
  }
  if (profile.valueMigration === "ACCEPTING_HIGHER") {
    score += 6;
    reasons.push(`${label} value area migrated higher vs prior period.`);
  } else if (profile.valueMigration === "ACCEPTING_LOWER") {
    score -= 6;
    reasons.push(`${label} value area migrated lower vs prior period.`);
  }
  const nearHvn = profile.hvn.find((h) => Math.abs(h.price - price) <= band);
  if (nearHvn) reasons.push(`Price sits on a ${label} HVN at $${nearHvn.price.toFixed(2)} — magnet / chop risk.`);
  reasons.push(`${label}: ${profile.balanceState.toLowerCase()} (${profile.hvn.length} HVN / ${profile.lvn.length} LVN).`);
  return makeSubScore("volumeProfile", "Volume Profile", score, weight, reasons);
}

function depthScore(depth: DepthRead | null | undefined): AnalystSubScore {
  const weight = 10;
  if (!depth || !depth.available) {
    return makeSubScore("depth", "DOM / Depth Imbalance", 50, weight, ["No real depth snapshot — DOM is NOT estimated from candles."], 0.05);
  }
  let score = 50;
  const reasons: string[] = [];
  score += clamp(depth.imbalanceTop10Pct * 0.25, -14, 14);
  reasons.push(`Top-10 depth imbalance ${depth.imbalanceTop10Pct >= 0 ? "+" : ""}${depth.imbalanceTop10Pct.toFixed(1)}% (top-25 ${depth.imbalanceTop25Pct >= 0 ? "+" : ""}${depth.imbalanceTop25Pct.toFixed(1)}%).`);
  const bidWalls = depth.walls.filter((w) => w.side === "BID").reduce((s, w) => s + w.qty, 0);
  const askWalls = depth.walls.filter((w) => w.side === "ASK").reduce((s, w) => s + w.qty, 0);
  if (bidWalls + askWalls > 0) {
    const wallSkew = ((bidWalls - askWalls) / (bidWalls + askWalls)) * 100;
    score += clamp(wallSkew * 0.12, -8, 8);
    reasons.push(`${depth.walls.filter((w) => w.side === "BID").length} bid walls vs ${depth.walls.filter((w) => w.side === "ASK").length} ask walls.`);
  }
  const pullSkew = depth.pulling.bidPulledQty - depth.pulling.askPulledQty;
  if (Math.abs(pullSkew) > 0.05) {
    score += pullSkew > 0 ? -4 : 4;
    reasons.push(
      `Pulled liquidity: bid ${depth.pulling.bidPulledQty.toFixed(2)} vs ask ${depth.pulling.askPulledQty.toFixed(2)}.`
    );
  }
  if (depth.spoofAlerts.length) {
    reasons.push(`${depth.spoofAlerts.length} SPOOF-LIKE PULL alert(s) — depth signal is less reliable.`);
  }
  return makeSubScore("depth", "DOM / Depth Imbalance", score, weight, reasons, depth.spoofAlerts.length ? 0.6 : 1);
}

function mtfScore(mtf: MtfMatrixRead | null | undefined): AnalystSubScore {
  if (!mtf || !mtf.available) {
    return makeSubScore("mtf", "MTF Alignment (1m–1d)", 50, 16, ["No MTF matrix available yet."], 0.5);
  }
  let score = 50;
  const reasons: string[] = [mtf.narrative];
  if (mtf.alignment === "ALIGNED_BULLISH") score = 78;
  else if (mtf.alignment === "ALIGNED_BEARISH") score = 22;
  else {
    const htf = mtf.htfBias === "BULLISH" ? 1 : mtf.htfBias === "BEARISH" ? -1 : 0;
    const mid = mtf.intermediateBias === "BULLISH" ? 1 : mtf.intermediateBias === "BEARISH" ? -1 : 0;
    const ltf = mtf.ltfTrigger === "BULLISH" ? 1 : mtf.ltfTrigger === "BEARISH" ? -1 : 0;
    score += htf * 16 + mid * 8 + ltf * 4;
    if (mtf.alignment === "CONFLICT") score = clamp(score, 30, 70);
  }
  for (const c of mtf.conflicts) reasons.push(c);
  return makeSubScore("mtf", "MTF Alignment (1m–1d)", score, 16, reasons);
}

function sessionScore(session: GoldSessionRead | null | undefined): AnalystSubScore {
  if (!session) return makeSubScore("session", "Session / Volatility", 50, 5, ["No session read available."]);
  let score = 50;
  const reasons: string[] = [`${session.sessionLabel} · ${session.killzone ? session.killzoneName : "outside killzone"} · volatility ${session.volatility.state}.`];
  if (session.killzone) score += 6;
  if (session.volatility.state === "HIGH") score -= 3;
  if (session.volatility.state === "LOW") score -= 2;
  if (session.session === "OFF_HOURS") score -= 5;
  return makeSubScore("session", "Session / Volatility", score, 5, reasons);
}

function macroScore(
  macro: AnalystInputs["macro"]
): { sub: AnalystSubScore; newsFreeze: boolean; newsNote: string; nextEvent: AnalystEventLite | null } {
  const read = macro?.read || null;
  const nowMs = macro?.nowMs ?? Date.now();
  const events = macro?.events || [];
  const verboseEvents = events
    .map((e) => ({
      ...e,
      minutesUntil: Number.isFinite(Number(e.minutesUntil)) ? Number(e.minutesUntil) : Math.round((Number(e.timestampMs ?? 0) - nowMs) / 60000),
    }));
  const focused = verboseEvents
    .filter((e) => {
      const impact = String(e.impact || "").toUpperCase();
      const country = String(e.country || "").toUpperCase();
      return (impact === "HIGH" || impact === "VERY_HIGH") && (country === "USD" || country === "ALL");
    })
    .sort((a, b) => Math.abs(a.minutesUntil) - Math.abs(b.minutesUntil));
  const nextEvent = focused.find((e) => e.minutesUntil >= 0) || focused[0] || null;
  const newsFreeze = Boolean(nextEvent && nextEvent.minutesUntil <= 20 && nextEvent.minutesUntil >= -5);
  const newsNote = nextEvent
    ? `${nextEvent.title} in ${nextEvent.minutesUntil >= 0 ? `${nextEvent.minutesUntil}m` : `${Math.abs(nextEvent.minutesUntil)}m ago`}.`
    : "No high-impact USD event in the near window.";

  if (!read || !read.available) {
    return {
      sub: makeSubScore("macro", "Macro & News Risk", 50, 6, [newsNote, "Macro feed is not available yet."], 0.5),
      newsFreeze,
      newsNote,
      nextEvent,
    };
  }
  const score = 50 + clamp(read.score * 0.3, -20, 20);
  const reasons = [newsNote, ...read.notes.slice(0, 4)];
  return {
    sub: makeSubScore("macro", "Macro & News Risk", score, 6, reasons),
    newsFreeze,
    newsNote,
    nextEvent,
  };
}

// ---------------------------------------------------------------------------
// Horizon scores (micro / mid / macro)
// ---------------------------------------------------------------------------

function computeHorizon(input: AnalystInputs, biasScore: number, subScores: AnalystSubScore[]): HorizonRead {
  const candles = (input.candles || []).filter((c) => c && Number.isFinite(c.close));
  const price = input.lastPrice;
  const atr = Math.max(0.01, Number(input.atr) || price * 0.002);

  // Micro: last 5–15 bars price/volume action, latest footprint, recent sweep, tape delta.
  let micro = 50;
  if (candles.length >= 6) {
    const recent = candles.slice(-10);
    const first = recent[0].close;
    const change = (price - first) / atr;
    micro += clamp(change * 8, -20, 20);
    const upVol = recent.reduce((s, c) => s + (c.close >= c.open ? c.volume || 0 : 0), 0);
    const dnVol = recent.reduce((s, c) => s + (c.close < c.open ? c.volume || 0 : 0), 0);
    if (upVol + dnVol > 0) micro += clamp(((upVol - dnVol) / (upVol + dnVol)) * 14, -10, 10);
  }
  if (input.delta?.available) {
    const recentBars = input.delta.bars.slice(-5);
    const d = recentBars.reduce((s, b) => s + b.delta, 0);
    const v = Math.max(1e-9, recentBars.reduce((s, b) => s + b.volume, 0));
    micro += clamp((d / v) * 22, -14, 14);
    if (input.delta.absorption.side === "BUYERS_ABSORBING_SELLS") micro += 6;
    if (input.delta.absorption.side === "SELLERS_ABSORBING_BUYS") micro -= 6;
  }
  if (input.liquidity?.available) {
    const sweeps = input.liquidity.sweeps.slice(-3);
    for (const s of sweeps) {
      if (s.reclaimed) micro += s.side === "LOW" ? 8 : -8;
    }
  }
  micro = clamp(micro, 0, 100);

  // Mid: structure trend, wave, order flow, profile location.
  let mid = 50;
  if (input.smc?.available) {
    mid += input.smc.trend === "BULLISH" ? 12 : input.smc.trend === "BEARISH" ? -12 : 0;
    const lastEv = input.smc.events[input.smc.events.length - 1];
    if (lastEv) mid += (lastEv.direction === "BULLISH" ? 1 : -1) * (lastEv.kind === "BOS" ? 6 : 9);
  }
  const flowSub = subScores.find((s) => s.key === "orderFlow");
  if (flowSub) mid += clamp((flowSub.score - 50) * 0.6, -20, 20);
  if (input.dailyProfile) {
    if (price > input.dailyProfile.vah) mid += 8;
    else if (price < input.dailyProfile.val) mid -= 8;
  }
  if (input.wave?.available) {
    mid += (input.wave.direction === "BULLISH" ? 1 : -1) * (input.wave.phase === "EXHAUSTED" ? -5 : input.wave.strength * 0.12);
  }
  mid = clamp(mid, 0, 100);

  // Macro: HTF bias, daily/weekly profile, macro read, EMA200 slope.
  let macro = 50;
  if (input.mtf?.available) {
    const htf = input.mtf.htfBias === "BULLISH" ? 1 : input.mtf.htfBias === "BEARISH" ? -1 : 0;
    macro += htf * 16;
  }
  if (input.weeklyProfile) {
    if (price > input.weeklyProfile.vah) macro += 9;
    else if (price < input.weeklyProfile.val) macro -= 9;
    if (input.weeklyProfile.valueMigration === "ACCEPTING_HIGHER") macro += 4;
    else if (input.weeklyProfile.valueMigration === "ACCEPTING_LOWER") macro -= 4;
  }
  const macroRead = input.macro?.read;
  if (macroRead?.available) macro += clamp(macroRead.score * 0.18, -10, 10);
  if (candles.length >= 200) {
    const ema200 = computeEmaLine(candles.slice(-260), 200);
    const prevE = ema200[Math.max(0, ema200.length - 21)]?.value ?? last(ema200)?.value ?? price;
    const curE = last(ema200)?.value ?? price;
    const slope = (curE - prevE) / atr;
    macro += clamp(slope * 6, -8, 8);
  }
  macro = clamp(macro, 0, 100);

  const dirs = [micro, mid, macro].map((v) => (v >= 56 ? 1 : v <= 44 ? -1 : 0));
  const high = Math.max(micro, mid, macro);
  const low = Math.min(micro, mid, macro);
  let alignment: HorizonRead["alignment"] = "MIXED";
  if (high - low <= 14) alignment = "ALIGNED";
  else if ((micro > 56 && macro < 44) || (micro < 44 && macro > 56)) alignment = "DIVERGENT";
  const note =
    alignment === "ALIGNED"
      ? "Micro, mid and macro horizons point the same way."
      : alignment === "DIVERGENT"
        ? "Micro and macro horizons disagree — short-term move is fighting the larger context."
        : `Horizons are mixed (micro ${Math.round(micro)}, mid ${Math.round(mid)}, macro ${Math.round(macro)}).`;
  return { micro: Math.round(micro), mid: Math.round(mid), macro: Math.round(macro), alignment, note };
}

// ---------------------------------------------------------------------------
// Condition + scenarios + guards
// ---------------------------------------------------------------------------

function detectCondition(input: AnalystInputs, biasScore: number, horizon: HorizonRead, newsFreeze: boolean): MarketCondition {
  const price = input.lastPrice;
  const atr = Math.max(0.01, Number(input.atr) || price * 0.002);
  if (newsFreeze) return "NEWS_VOLATILITY_FREEZE";

  const recentSweeps = (input.liquidity?.sweeps || []).slice(-4);
  const reclaimedLow = recentSweeps.some((s) => s.side === "LOW" && s.reclaimed);
  const reclaimedHigh = recentSweeps.some((s) => s.side === "HIGH" && s.reclaimed);
  if (reclaimedLow && biasScore >= 52) return "LIQUIDITY_SWEEP_REVERSAL";
  if (reclaimedHigh && biasScore <= 48) return "LIQUIDITY_SWEEP_REVERSAL";

  const wave = input.wave;
  if (wave?.available) {
    if (wave.phase === "EXHAUSTED" || wave.phase === "REVERSAL_RISK") {
      if (biasScore <= 45 || wave.direction === "BULLISH" && wave.strength < 35) return "EXHAUSTION_TOPPING";
      if (biasScore >= 55 || wave.direction === "BEARISH" && wave.strength < 35) return "EXHAUSTION_BOTTOMING";
    }
  }
  if (input.delta?.available && input.delta.divergence.detected && input.delta.divergence.strength === "STRONG") {
    if (input.delta.divergence.kind === "BEARISH" && biasScore >= 54) return "EXHAUSTION_TOPPING";
    if (input.delta.divergence.kind === "BULLISH" && biasScore <= 46) return "EXHAUSTION_BOTTOMING";
  }

  const aligned = input.mtf?.alignment === "ALIGNED_BULLISH" || input.mtf?.alignment === "ALIGNED_BEARISH";
  const strong = aligned && Math.abs(biasScore - 50) >= 20;
  if (strong) {
    if (input.mtf?.alignment === "ALIGNED_BULLISH") {
      const brokeAbove = input.dailyProfile ? price > input.dailyProfile.vah : false;
      return brokeAbove ? "BREAKOUT_EXPANSION" : "STRONG_TREND_UP";
    }
    const brokeBelow = input.dailyProfile ? price < input.dailyProfile.val : false;
    return brokeBelow ? "BREAKOUT_EXPANSION" : "STRONG_TREND_DOWN";
  }
  if (input.mtf?.available && input.mtf.alignment === "CONFLICT") {
    if (input.mtf.htfBias === "BULLISH" && input.mtf.ltfTrigger === "BEARISH") return "TREND_UP_PULLBACK";
    if (input.mtf.htfBias === "BEARISH" && input.mtf.ltfTrigger === "BULLISH") return "TREND_DOWN_PULLBACK";
  }
  if (input.mtf?.htfBias === "BULLISH" && horizon.micro < 45) return "TREND_UP_PULLBACK";
  if (input.mtf?.htfBias === "BEARISH" && horizon.micro > 55) return "TREND_DOWN_PULLBACK";

  const profile = input.dailyProfile || input.sessionProfile;
  if (profile && profile.balanceState === "BALANCED") return "BALANCED_RANGE";
  const deltaBias = input.delta?.available ? input.delta.deltaPct : 0;
  if (deltaBias > 6) return "ACCUMULATION_RANGE";
  if (deltaBias < -6) return "DISTRIBUTION_RANGE";
  if (profile && price > profile.vah + atr * 0.3) return "BREAKOUT_EXPANSION";
  return Math.abs(biasScore - 50) < 8 ? "BALANCED_RANGE" : biasScore > 50 ? "ACCUMULATION_RANGE" : "DISTRIBUTION_RANGE";
}

function buildScenario(
  side: "BULLISH" | "BEARISH",
  input: AnalystInputs,
  condition: MarketCondition,
  subMap: Record<string, AnalystSubScore>
): ScenarioPlan {
  const price = input.lastPrice;
  const atr = Math.max(0.05, Number(input.atr) || price * 0.002);
  const dir = side === "BULLISH" ? 1 : -1;
  const frontRun = Math.min(1.2, Math.max(0.25, atr * 0.2));

  // Entry zone: slight pullback into value / OB.
  const entryFrom = round2(price - dir * atr * (condition === "BREAKOUT_EXPANSION" ? 0.1 : 0.45));
  const entryTo = round2(price + dir * atr * 0.15);

  // Structural targets: front-run real liquidity pools, profile HVN, then ATR fallback.
  const barriers: number[] = [];
  if (input.liquidity?.available) {
    const pools = input.liquidity.pools.filter(
      (p) => (dir === 1 ? p.side === "BSL" : p.side === "SSL") && p.status === "UNTOUCHED" && (dir === 1 ? p.price > price + atr * 0.2 : p.price < price - atr * 0.2)
    );
    for (const p of pools) barriers.push(round2(p.price - dir * frontRun));
    if (dir === 1) {
      if (input.liquidity.pwh && input.liquidity.pwh > price) barriers.push(round2(input.liquidity.pwh - frontRun));
      if (input.liquidity.pdh && input.liquidity.pdh > price) barriers.push(round2(input.liquidity.pdh - frontRun));
    } else {
      if (input.liquidity.pwl && input.liquidity.pwl < price) barriers.push(round2(input.liquidity.pwl + frontRun));
      if (input.liquidity.pdl && input.liquidity.pdl < price) barriers.push(round2(input.liquidity.pdl + frontRun));
    }
  }
  const profile = input.dailyProfile || input.sessionProfile;
  if (profile) {
    for (const h of profile.hvn) {
      if (dir === 1 && h.price > price + atr * 0.4) barriers.push(round2(h.price - frontRun));
      if (dir === -1 && h.price < price - atr * 0.4) barriers.push(round2(h.price + frontRun));
    }
    if (dir === 1 && profile.vah > price) barriers.push(round2(profile.vah - frontRun * 0.5));
    if (dir === -1 && profile.val < price) barriers.push(round2(profile.val + frontRun * 0.5));
  }
  const validBarriers = barriers
    .filter((b) => (dir === 1 ? b > price + atr * 0.25 : b < price - atr * 0.25))
    .sort((a, b) => (dir === 1 ? a - b : b - a));
  // Take 3 distinct barriers; fill with ATR multiples when fewer exist.
  const targets: number[] = [];
  for (const b of validBarriers) {
    if (targets.length >= 3) break;
    if (targets.every((t) => Math.abs(t - b) >= atr * 0.35)) targets.push(b);
  }
  const fallbackMultiples = [1.1, 2.0, 3.2];
  for (const m of fallbackMultiples) {
    if (targets.length >= 3) break;
    const candidate = round2(price + dir * atr * m);
    if (targets.every((t) => Math.abs(t - candidate) >= atr * 0.3)) targets.push(candidate);
  }
  targets.sort((a, b) => (dir === 1 ? a - b : b - a));

  // Invalidation: beyond nearest opposing pool / dealing range edge / 1.3 ATR.
  let invalidation = price - dir * atr * 1.3;
  if (dir === 1) {
    const ssl = input.liquidity?.nearestSsLPool;
    if (ssl && ssl.price < price && price - ssl.price < atr * 2.2) invalidation = ssl.price - Math.max(0.35, atr * 0.25);
    const rangeLow = input.smc?.dealingRange?.low;
    if (rangeLow && rangeLow < price && price - rangeLow < atr * 2.5) invalidation = Math.min(invalidation, rangeLow - atr * 0.2);
  } else {
    const bsl = input.liquidity?.nearestBsLPool;
    if (bsl && bsl.price > price && bsl.price - price < atr * 2.2) invalidation = bsl.price + Math.max(0.35, atr * 0.25);
    const rangeHigh = input.smc?.dealingRange?.high;
    if (rangeHigh && rangeHigh > price && rangeHigh - price < atr * 2.5) invalidation = Math.max(invalidation, rangeHigh + atr * 0.2);
  }
  invalidation = round2(invalidation);

  const triggerConditions =
    side === "BULLISH"
      ? [
          `Price holds above $${round2(entryFrom)} and reclaims $${round2(price + atr * 0.15)} on a closed 1m/5m bar.`,
          input.liquidity?.nearestSsLPool
            ? `SSL at $${input.liquidity.nearestSsLPool.price.toFixed(2)} is swept and reclaimed (or stays untouched below).`
            : "No fresh SSL sweep below is left un-reclaimed.",
          "1m/5m BOS or MSS with displacement confirms the turn.",
          `Targets: TP1 $${targets[0]?.toFixed(2)} → TP2 $${targets[1]?.toFixed(2)} → TP3 $${targets[2]?.toFixed(2)}. Stop below $${invalidation.toFixed(2)}.`,
        ]
      : [
          `Price holds below $${round2(entryTo)} and loses $${round2(price - atr * 0.15)} on a closed 1m/5m bar.`,
          input.liquidity?.nearestBsLPool
            ? `BSL at $${input.liquidity.nearestBsLPool.price.toFixed(2)} is swept and rejected (or stays untouched above).`
            : "No fresh BSL sweep above is left un-reclaimed.",
          "1m/5m BOS or MSS to the downside with displacement confirms the move.",
          `Targets: TP1 $${targets[0]?.toFixed(2)} → TP2 $${targets[1]?.toFixed(2)} → TP3 $${targets[2]?.toFixed(2)}. Stop above $${invalidation.toFixed(2)}.`,
        ];

  const flow = subMap.orderFlow;
  const structure = subMap.structure;
  const mtf = subMap.mtf;
  const confirmationChecklist: ScenarioChecklistItem[] =
    side === "BULLISH"
      ? [
          { label: "Structure/SMC supports upside", passed: structure ? structure.score >= 54 : false },
          { label: "Order flow/CVD supports or absorbs selling", passed: flow ? flow.score >= 50 : false },
          { label: "HTF not strongly bearish", passed: !input.mtf || input.mtf.htfBias !== "BEARISH" },
          { label: "Target not blocked by untouched SSL immediately ahead", passed: !input.liquidity?.nearestSsLPool || price - input.liquidity.nearestSsLPool.price > atr * 0.6 },
          { label: "No high-impact news freeze", passed: condition !== "NEWS_VOLATILITY_FREEZE" },
          { label: "No spoof-like wall pull active", passed: !input.depth?.spoofAlerts?.length },
        ]
      : [
          { label: "Structure/SMC supports downside", passed: structure ? structure.score <= 46 : false },
          { label: "Order flow/CVD supports or absorbs buying", passed: flow ? flow.score <= 50 : false },
          { label: "HTF not strongly bullish", passed: !input.mtf || input.mtf.htfBias !== "BULLISH" },
          { label: "Target not blocked by untouched BSL immediately ahead", passed: !input.liquidity?.nearestBsLPool || input.liquidity.nearestBsLPool.price - price > atr * 0.6 },
          { label: "No high-impact news freeze", passed: condition !== "NEWS_VOLATILITY_FREEZE" },
          { label: "No spoof-like wall pull active", passed: !input.depth?.spoofAlerts?.length },
        ];

  const narrative =
    side === "BULLISH"
      ? `Bullish scenario activates on a hold above $${entryFrom.toFixed(2)} with a 1m/5m reclaim. First targets are front-run ahead of real buy-side liquidity and HVN barriers; invalidated below $${invalidation.toFixed(2)}.`
      : `Bearish scenario activates on a hold below $${entryTo.toFixed(2)} with a 1m/5m breakdown. First targets are front-run ahead of real sell-side liquidity and HVN barriers; invalidated above $${invalidation.toFixed(2)}.`;

  return {
    side,
    title: side === "BULLISH" ? "Bullish Scenario" : "Bearish Scenario",
    triggerConditions,
    confirmationChecklist,
    entryZone: { from: entryFrom, to: entryTo },
    targets: {
      tp1: targets[0] ?? round2(price + dir * atr * 1.1),
      tp2: targets[1] ?? round2(price + dir * atr * 2.0),
      tp3: targets[2] ?? round2(price + dir * atr * 3.2),
    },
    invalidation,
    narrative,
  };
}

function buildGuardFlags(
  input: AnalystInputs,
  biasScore: number,
  confidence: number,
  dataQuality: DataQuality,
  newsFreeze: boolean,
  newsNote: string,
  condition: MarketCondition
): TradeGuardFlag[] {
  const flags: TradeGuardFlag[] = [];
  const price = input.lastPrice;
  const atr = Math.max(0.05, Number(input.atr) || price * 0.002);

  if (newsFreeze) {
    flags.push({
      code: "NEWS_FREEZE",
      severity: "HIGH",
      title: "High-impact news imminent",
      detail: `${newsNote} Spreads and slippage can spike. Wait until the release settles.`,
    });
  }
  if (input.mtf?.alignment === "CONFLICT") {
    flags.push({
      code: "MTF_CONFLICT",
      severity: "MEDIUM",
      title: "Extreme MTF conflict",
      detail: input.mtf.conflicts[0] || "Higher and lower timeframes disagree. Wait for alignment.",
    });
  }
  if (input.depth?.spoofAlerts?.length) {
    const s = input.depth.spoofAlerts[0];
    flags.push({
      code: "SPOOF_WALL",
      severity: "MEDIUM",
      title: "Spoof-like wall pull detected",
      detail: s.note,
    });
  }
  if (dataQuality !== "LIVE_TAPE" || !input.provenance.wsConnected) {
    flags.push({
      code: "FEED_QUALITY",
      severity: dataQuality === "OHLC_PROXY" ? "HIGH" : "MEDIUM",
      title: dataQuality === "OHLC_PROXY" ? "OHLC proxy only — no real tape" : "Partial real tape",
      detail:
        dataQuality === "OHLC_PROXY"
          ? "Binance order-flow/depth is offline or empty. DOM, CVD and footprint cards are not fabricated; order flow is excluded from conviction."
          : "Either the tape or the depth stream is not live. Tape-backed metrics carry less weight.",
    });
  }
  if (input.provenance.basisUsd !== null && Number.isFinite(Number(input.provenance.basisUsd))) {
    const basis = Number(input.provenance.basisUsd);
    const limit = Math.max(1.0, atr * 0.9);
    if (Math.abs(basis) > limit) {
      flags.push({
        code: "BASIS_DIVERGENCE",
        severity: Math.abs(basis) > limit * 2 ? "HIGH" : "MEDIUM",
        title: "Wide Binance ↔ Axi/MT5 basis",
        detail: `Basis is ${basis >= 0 ? "+" : ""}$${basis.toFixed(2)} (limit ±$${limit.toFixed(2)}). Do not copy Binance prices into Axi/MT5 SL/TP; use execution prices only.`,
      });
    }
  }
  // Selling straight into untouched SSL below / buying into untouched BSL above.
  if (biasScore <= 46 && input.liquidity?.nearestSsLPool) {
    const ssl = input.liquidity.nearestSsLPool;
    if (ssl.price < price && price - ssl.price <= atr * 1.0) {
      flags.push({
        code: "INTO_LIQUIDITY",
        severity: "MEDIUM",
        title: "Short into untouched SSL",
        detail: `Nearest untouched SSL at $${ssl.price.toFixed(2)} is only $${(price - ssl.price).toFixed(2)} below. A sweep and reclaim can reverse the move quickly.`,
      });
    }
  }
  if (biasScore >= 54 && input.liquidity?.nearestBsLPool) {
    const bsl = input.liquidity.nearestBsLPool;
    if (bsl.price > price && bsl.price - price <= atr * 1.0) {
      flags.push({
        code: "INTO_LIQUIDITY",
        severity: "MEDIUM",
        title: "Long into untouched BSL",
        detail: `Nearest untouched BSL at $${bsl.price.toFixed(2)} is only $${(bsl.price - price).toFixed(2)} above. A sweep and rejection can reverse the move quickly.`,
      });
    }
  }
  if (condition === "EXHAUSTION_TOPPING" || condition === "EXHAUSTION_BOTTOMING") {
    flags.push({
      code: "EXHAUSTION",
      severity: "MEDIUM",
      title: condition === "EXHAUSTION_TOPPING" ? "Exhaustion topping" : "Exhaustion bottoming",
      detail:
        condition === "EXHAUSTION_TOPPING"
          ? "Upside momentum is exhausting. Chasing longs here has poor reward-to-risk."
          : "Downside momentum is exhausting. Chasing shorts here has poor reward-to-risk.",
    });
  }
  if (confidence < 40) {
    flags.push({
      code: "LOW_CONFIDENCE",
      severity: "MEDIUM",
      title: "Low confidence",
      detail: `Weighted confidence is ${confidence}%. Signals do not agree enough for a high-probability trade.`,
    });
  }
  if (condition === "BALANCED_RANGE") {
    flags.push({
      code: "BALANCED_RANGE",
      severity: "LOW",
      title: "Balanced range / chop",
      detail: "Price is inside value with no clear acceptance. Breakout traders get chopped; wait for the range edge.",
    });
  }
  return flags;
}

function buildBriefing(input: AnalystInputs, bias: AnalystBias, biasLabel: string, score: number, condition: MarketCondition, subMap: Record<string, AnalystSubScore>, guards: TradeGuardFlag[]): string {
  const price = input.lastPrice;
  const sentences: string[] = [];
  const structure = subMap.structure;
  const flow = subMap.orderFlow;
  const liquidity = subMap.liquidity;
  const depth = subMap.depth;
  const mtf = subMap.mtf;
  const parts: string[] = [];

  parts.push(`Verdict ${biasLabel} (${score}/100), condition ${CONDITION_LABEL[condition].toLowerCase()}.`);
  const ssl = input.liquidity?.nearestSsLPool;
  const bsl = input.liquidity?.nearestBsLPool;
  if (input.liquidity?.available) {
    const lastSweep = input.liquidity.sweeps[input.liquidity.sweeps.length - 1];
    if (lastSweep) {
      parts.push(
        `${lastSweep.side === "LOW" ? "Sell-side" : "Buy-side"} liquidity at $${lastSweep.price.toFixed(2)} was ${lastSweep.reclaimed ? "swept and reclaimed" : "swept and consumed"}.`
      );
    } else if (ssl || bsl) {
      parts.push(`Liquidity map: nearest untouched SSL $${ssl ? ssl.price.toFixed(2) : "--"}, nearest untouched BSL $${bsl ? bsl.price.toFixed(2) : "--"}.`);
    }
  }
  if (input.delta?.available) {
    parts.push(
      `Real tape: ${input.delta.buyPressurePct.toFixed(1)}% aggressive buying, delta ${input.delta.deltaPct >= 0 ? "+" : ""}${input.delta.deltaPct.toFixed(1)}%, CVD ${input.delta.cvdTrend.toLowerCase()}.`
    );
    if (input.delta.absorption.side !== "NONE") parts.push(input.delta.absorption.note);
    if (input.delta.divergence.detected) parts.push(input.delta.divergence.note);
  } else if (flow) {
    parts.push(`Order flow is OHLC-proxy only (${flow.reasons[0] || "no real tape"}).`);
  }
  if (input.depth?.available) {
    parts.push(
      `Depth: top-10 imbalance ${input.depth.imbalanceTop10Pct >= 0 ? "+" : ""}${input.depth.imbalanceTop10Pct.toFixed(1)}%; bid/ask pulled ${input.depth.pulling.bidPulledQty.toFixed(2)}/${input.depth.pulling.askPulledQty.toFixed(2)}.`
    );
  }
  if (input.wave?.available) {
    parts.push(`Tape wave ${input.wave.direction.toLowerCase()} · ${input.wave.phaseLabel.toLowerCase()} · strength ${input.wave.strength}/100.`);
  }
  if (input.smc?.available) {
    const ev = input.smc.events[input.smc.events.length - 1];
    if (ev) parts.push(`${ev.note}`);
    if (input.smc.dealingRange) parts.push(input.smc.dealingRange.note);
  }
  if (structure) sentences.push(`Structure score ${structure.score}/100.`);
  if (mtf) sentences.push(mtf.reasons[0]);
  if (liquidity) sentences.push(liquidity.reasons[0]);
  if (depth?.reasons[0]) sentences.push(depth.reasons[0]);
  if (guards.length) parts.push(`Guard: ${guards[0].title} — ${guards[0].detail}`);

  return `${parts.join(" ")} ${sentences.join(" ")}`.replace(/\s+/g, " ").trim();
}

export function buildAnalystVerdict(input: AnalystInputs): AnalystVerdict {
  const price = Number(input.lastPrice) || 0;
  const atrRaw = Number(input.atr);
  const atr = atrRaw > 0 ? atrRaw : Math.max(0.2, price * 0.002);
  const priceCandles = input.candles || [];

  const structure = structureScore(input.smc, price);
  const liquidity = liquidityScore(input.liquidity, price, atr);
  const orderFlow = orderFlowScore(input.delta, input.orderFlowProxy, input.footprint, input.wave);
  const wave = waveScore(input.wave, input.candleWave);
  const profile = profileScore(input.dailyProfile || input.sessionProfile, price, atr, input.dailyProfile ? "Daily" : "Session", 10);
  const depth = depthScore(input.depth);
  const mtf = mtfScore(input.mtf);
  const session = sessionScore(input.session);
  const macroResult = macroScore(input.macro);
  const macro = macroResult.sub;

  const subScores: AnalystSubScore[] = [structure, liquidity, orderFlow, wave, profile, depth, mtf, session, macro];
  const subMap: Record<string, AnalystSubScore> = {};
  for (const s of subScores) subMap[s.key] = s;

  const totalEffectiveWeight = subScores.reduce((s, x) => s + x.effectiveWeight, 0);
  const rawScore =
    totalEffectiveWeight > 0
      ? subScores.reduce((s, x) => s + x.score * x.effectiveWeight, 0) / totalEffectiveWeight
      : 50;
  const biasScore = Math.round(clamp(rawScore, 0, 100));
  const bias = biasFromScore(biasScore);
  const biasLabel = BIAS_LABEL[bias];

  // Data quality.
  const tapeAvailable = Boolean(input.delta?.available);
  const depthAvailable = Boolean(input.depth?.available);
  const dataQuality: DataQuality =
    tapeAvailable && depthAvailable && input.provenance.wsConnected
      ? "LIVE_TAPE"
      : !tapeAvailable && !depthAvailable
        ? "OHLC_PROXY"
        : "PARTIAL";

  const horizon = computeHorizon(input, biasScore, subScores);
  const condition = detectCondition(input, biasScore, horizon, macroResult.newsFreeze);

  // Confidence: agreement across effective sub-scores + data quality + alignment - guard penalties.
  const active = subScores.filter((s) => s.effectiveWeight >= 1);
  const mean = active.length ? active.reduce((s, x) => s + x.score * x.effectiveWeight, 0) / Math.max(1e-9, active.reduce((s, x) => s + x.effectiveWeight, 0)) : 50;
  const variance = active.length
    ? active.reduce((s, x) => s + x.effectiveWeight * Math.pow(x.score - mean, 2), 0) / Math.max(1e-9, active.reduce((s, x) => s + x.effectiveWeight, 0))
    : 400;
  const stdev = Math.sqrt(variance);
  const qualityFactor = dataQuality === "LIVE_TAPE" ? 1.0 : dataQuality === "PARTIAL" ? 0.84 : 0.6;
  let confidence = 100 - clamp(stdev * 1.7, 0, 55);
  confidence *= qualityFactor;
  if (input.mtf?.alignment === "ALIGNED_BULLISH" || input.mtf?.alignment === "ALIGNED_BEARISH") confidence *= 1.08;
  if (input.mtf?.alignment === "CONFLICT") confidence *= 0.85;
  if (input.mtf?.alignment === "MIXED") confidence *= 0.95;
  if (horizon.alignment === "ALIGNED") confidence *= 1.05;
  if (horizon.alignment === "DIVERGENT") confidence *= 0.9;
  if (Math.abs(biasScore - 50) < 6) confidence *= 0.85;
  confidence = Math.round(clamp(confidence, 5, 96));

  const guardsPre = buildGuardFlags(input, biasScore, confidence, dataQuality, macroResult.newsFreeze, macroResult.newsNote, condition);
  const hardPenalty = guardsPre.filter((g) => g.severity === "HIGH").length * 10 + guardsPre.filter((g) => g.severity === "MEDIUM").length * 4;
  confidence = Math.round(clamp(confidence - hardPenalty, 5, 96));
  const whyNotToTrade = buildGuardFlags(input, biasScore, confidence, dataQuality, macroResult.newsFreeze, macroResult.newsNote, condition);

  const bullishScenario = buildScenario("BULLISH", input, condition, subMap);
  const bearishScenario = buildScenario("BEARISH", input, condition, subMap);

  const profileRef = input.dailyProfile || input.sessionProfile || null;
  const keyLevels = {
    nearestBsL: input.liquidity?.nearestBsLPool?.price ?? null,
    nearestSsL: input.liquidity?.nearestSsLPool?.price ?? null,
    poc: profileRef?.poc ?? null,
    vah: profileRef?.vah ?? null,
    val: profileRef?.val ?? null,
    rangeHigh: input.smc?.dealingRange?.high ?? null,
    rangeLow: input.smc?.dealingRange?.low ?? null,
    equilibrium: input.smc?.dealingRange?.equilibrium ?? null,
  };

  const briefing = buildBriefing(input, bias, biasLabel, biasScore, condition, subMap, whyNotToTrade);

  return {
    ready: price > 0 && priceCandles.length > 0,
    bias,
    biasLabel,
    biasScore,
    condition,
    conditionLabel: CONDITION_LABEL[condition],
    confidence,
    dataQuality,
    subScores,
    horizon,
    briefing,
    bullishScenario,
    bearishScenario,
    whyNotToTrade,
    keyLevels,
    provenance: input.provenance,
    generatedAt: Date.now(),
  };
}
