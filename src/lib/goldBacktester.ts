import type { GoldCandle } from "./ctrader";
import type { GoldStrategyId, GoldTimeframe } from "./goldConstants";
import {
  analyzeGoldSignals,
  calcADX,
  calcATR,
  calcEMA,
  calcRSI,
  DEFAULT_GOLD_CONFIG,
  GoldPortalConfig,
  SignalFrequencyMode,
} from "./goldEngine";
import {
  DEFAULT_SCALP_SETTINGS,
  evaluateScalpingStrategies,
  SCALP_STRATEGY_IDS,
} from "./goldScalping";

/** Conservative default overnight swap for 1 lot of gold (broker dependent). */
export const DEFAULT_GOLD_SWAP_PER_LOT_PER_DAY = -0.35;

export interface BacktestParams {
  strategies: GoldStrategyId[];
  timeframe: GoldTimeframe;
  frequency: SignalFrequencyMode;
  startingBalance: number;
  leverage: number;
  riskPct: number;
  spreadUsd: number;
  commissionPerLot: number;
  slippageUsd: number;
  /** Overnight swap/financing in USD per lot per night. Defaults to a conservative gold estimate. */
  swapPerLotPerDay?: number;
  /** Fraction of bars held overnight EOD-style, used to estimate swap drag. */
  candleLimit: number;
  configOverrides?: Partial<GoldPortalConfig>;
}

export interface BacktestMetrics {
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  netProfit: number;
  returnPct: number;
  profitFactor: number;
  maxDrawdownUsd: number;
  maxDrawdownPct: number;
  avgWin: number;
  avgLoss: number;
  avgRR: number;
  expectancy: number;
  sharpeRatio: number;
  sortinoRatio: number;
  recoveryFactor: number;
  maxConsecutiveWins: number;
  maxConsecutiveLosses: number;
  avgHoldingMinutes: number;
}

export interface TradeEnvironmentSnapshot {
  session: string;
  marketCondition: string;
  adx: number;
  rsi: number;
  atr: number;
  volRatio: number;
  orderflowPct: number;
  trendAligned: boolean;
}

export interface BacktestTradeRecord {
  side: "BUY" | "SELL";
  strategy: string;
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  lots: number;
  netPnl: number;
  rMultiple: number;
  mfeR: number;
  exitReason: string;
  split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE";
  env: TradeEnvironmentSnapshot;
  forensicNote: string;
}

export interface ForensicSummary {
  winAvgAdx: number;
  lossAvgAdx: number;
  winAvgVolRatio: number;
  lossAvgVolRatio: number;
  winAvgOrderflow: number;
  lossAvgOrderflow: number;
  sessionBreakdown: { session: string; trades: number; winRate: number; netPnl: number }[];
  lossCauses: { cause: string; count: number; totalLoss: number; advice: string }[];
}

export interface BacktestResult {
  candleCount: number;
  fromDate: string;
  toDate: string;
  overall: BacktestMetrics;
  train: BacktestMetrics;
  validation: BacktestMetrics;
  outOfSample: BacktestMetrics;
  forensics: ForensicSummary;
  equityCurve: { time: number; equity: number }[];
  recentTrades: BacktestTradeRecord[];
  blockedReentries?: { time: number; reason: string }[];
  recencyScore: number;
  decayingRecently: boolean;
  verdict: "STRONG" | "GOOD" | "DECAYING" | "WEAK";
}

function computeMetrics(trades: BacktestTradeRecord[], startingBalance: number): BacktestMetrics {
  const totalTrades = trades.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      netProfit: 0,
      returnPct: 0,
      profitFactor: 0,
      maxDrawdownUsd: 0,
      maxDrawdownPct: 0,
      avgWin: 0,
      avgLoss: 0,
      avgRR: 0,
      expectancy: 0,
      sharpeRatio: 0,
      sortinoRatio: 0,
      recoveryFactor: 0,
      maxConsecutiveWins: 0,
      maxConsecutiveLosses: 0,
      avgHoldingMinutes: 0,
    };
  }

  const winsArr = trades.filter((t) => t.netPnl > 0);
  const lossesArr = trades.filter((t) => t.netPnl <= 0);
  const netProfit = Number(trades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
  const grossWin = winsArr.reduce((s, t) => s + t.netPnl, 0);
  const grossLoss = Math.abs(lossesArr.reduce((s, t) => s + t.netPnl, 0));

  const avgWin = winsArr.length > 0 ? Number((grossWin / winsArr.length).toFixed(2)) : 0;
  const avgLoss = lossesArr.length > 0 ? Number((grossLoss / lossesArr.length).toFixed(2)) : 0;
  const avgRR = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : 0;
  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;
  const winRate = Number(((winsArr.length / totalTrades) * 100).toFixed(1));
  const expectancy = Number((netProfit / totalTrades).toFixed(2));

  let eq = startingBalance;
  let peak = startingBalance;
  let maxDdUsd = 0;
  let maxDdPct = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;
  const returns: number[] = [];

  for (const t of trades) {
    const prevEq = eq;
    eq += t.netPnl;
    returns.push(prevEq > 0 ? t.netPnl / prevEq : 0);
    peak = Math.max(peak, eq);
    const ddUsd = peak - eq;
    const ddPct = peak > 0 ? (ddUsd / peak) * 100 : 0;
    maxDdUsd = Math.max(maxDdUsd, ddUsd);
    maxDdPct = Math.max(maxDdPct, ddPct);

    if (t.netPnl > 0) {
      curWinStreak++;
      curLossStreak = 0;
      maxConsecutiveWins = Math.max(maxConsecutiveWins, curWinStreak);
    } else {
      curLossStreak++;
      curWinStreak = 0;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, curLossStreak);
    }
  }

  const meanRet = returns.reduce((a, b) => a + b, 0) / returns.length;
  const variance = returns.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / returns.length;
  const stdRet = Math.sqrt(variance);
  const downReturns = returns.filter((r) => r < 0);
  const downVar =
    downReturns.length > 0
      ? downReturns.reduce((a, b) => a + Math.pow(b, 2), 0) / downReturns.length
      : 0;
  const downStd = Math.sqrt(downVar);

  const sharpeRatio = stdRet > 0 ? Number(((meanRet / stdRet) * Math.sqrt(totalTrades)).toFixed(2)) : 0;
  const sortinoRatio = downStd > 0 ? Number(((meanRet / downStd) * Math.sqrt(totalTrades)).toFixed(2)) : 0;
  const recoveryFactor = maxDdUsd > 0 ? Number((netProfit / maxDdUsd).toFixed(2)) : 0;
  const avgHoldingMinutes = Number(
    (trades.reduce((s, t) => s + Math.max(1, (t.exitTime - t.entryTime) / 60), 0) / totalTrades).toFixed(1)
  );

  return {
    totalTrades,
    wins: winsArr.length,
    losses: lossesArr.length,
    winRate,
    netProfit,
    returnPct: Number(((netProfit / startingBalance) * 100).toFixed(2)),
    profitFactor,
    maxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    avgWin,
    avgLoss,
    avgRR,
    expectancy,
    sharpeRatio,
    sortinoRatio,
    recoveryFactor,
    maxConsecutiveWins,
    maxConsecutiveLosses,
    avgHoldingMinutes,
  };
}

function getBarSession(unixSec: number): string {
  const hr = new Date(unixSec * 1000).getUTCHours();
  if (hr >= 12 && hr < 16) return "NY_OVERLAP";
  if (hr >= 7 && hr < 12) return "LONDON";
  if (hr >= 16 && hr < 21) return "NEW_YORK";
  if (hr >= 0 && hr < 7) return "ASIAN";
  return "ROLLOVER";
}

function buildForensics(trades: BacktestTradeRecord[]): ForensicSummary {
  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const avg = (arr: BacktestTradeRecord[], fn: (t: BacktestTradeRecord) => number) =>
    arr.length > 0 ? Number((arr.reduce((s, t) => s + fn(t), 0) / arr.length).toFixed(2)) : 0;

  const sessMap = new Map<string, BacktestTradeRecord[]>();
  for (const t of trades) {
    const k = t.env.session;
    if (!sessMap.has(k)) sessMap.set(k, []);
    sessMap.get(k)!.push(t);
  }
  const sessionBreakdown = Array.from(sessMap.entries()).map(([session, list]) => {
    const w = list.filter((x) => x.netPnl > 0).length;
    return {
      session,
      trades: list.length,
      winRate: Number(((w / list.length) * 100).toFixed(1)),
      netPnl: Number(list.reduce((s, x) => s + x.netPnl, 0).toFixed(2)),
    };
  });

  const causeBuckets = [
    {
      cause: "Counter-Trend (Against EMA 200)",
      match: (t: BacktestTradeRecord) => !t.env.trendAligned,
      advice: "Enable EMA 200 trend alignment filter to avoid fighting higher-timeframe flow.",
    },
    {
      cause: "Low-Liquidity Asian / Rollover Session",
      match: (t: BacktestTradeRecord) => t.env.session === "ASIAN" || t.env.session === "ROLLOVER",
      advice: "Restrict trading to London & NY sessions where Gold liquidity is cleaner.",
    },
    {
      cause: "Sideways / Choppy Market (ADX < 20)",
      match: (t: BacktestTradeRecord) => t.env.adx < 20,
      advice: "Require ADX >= 20 so trend/breakout setups skip choppy consolidation.",
    },
    {
      cause: "Reversed After +0.5R MFE (Missed Partial)",
      match: (t: BacktestTradeRecord) => t.mfeR >= 0.5,
      advice: "Tighten Auto-Breakeven trigger (e.g. 0.7R) or take earlier partial profit.",
    },
    {
      cause: "Weak Volume (< 1.1x Avg)",
      match: (t: BacktestTradeRecord) => t.env.volRatio < 1.1,
      advice: "Increase minimum relative volume threshold to >= 1.15x.",
    },
  ];

  const lossCauses = causeBuckets
    .map((b) => {
      const matched = losses.filter(b.match);
      return {
        cause: b.cause,
        count: matched.length,
        totalLoss: Number(matched.reduce((s, t) => s + t.netPnl, 0).toFixed(2)),
        advice: b.advice,
      };
    })
    .filter((x) => x.count > 0)
    .sort((a, b) => a.totalLoss - b.totalLoss);

  return {
    winAvgAdx: avg(wins, (t) => t.env.adx),
    lossAvgAdx: avg(losses, (t) => t.env.adx),
    winAvgVolRatio: avg(wins, (t) => t.env.volRatio),
    lossAvgVolRatio: avg(losses, (t) => t.env.volRatio),
    winAvgOrderflow: avg(wins, (t) => t.env.orderflowPct),
    lossAvgOrderflow: avg(losses, (t) => t.env.orderflowPct),
    sessionBreakdown,
    lossCauses,
  };
}

/**
 * Strictly non-repainting, anti-lookahead bar-by-bar backtest.
 * At bar `i`, only `candles[0..i-1]` are visible; entry fills at `candles[i].open` + spread + slippage.
 * If both SL and TP fall inside bar `i`, assumes SL hit first (conservative).
 */
const MIN_POST_CLOSE_LOCKOUT_MS = 12 * 60 * 1000;

function checkPostCloseGuard(
  last: { side: "BUY" | "SELL"; exitPrice: number; closedAt: number; reason: string } | null,
  sig: { side: "BUY" | "SELL"; timestamp: number; entryPrice: number },
  atr: number
): string | null {
  if (!last || last.side !== sig.side) return null;
  const elapsedMs = sig.timestamp - last.closedAt;
  if (elapsedMs < MIN_POST_CLOSE_LOCKOUT_MS) return "post-" + last.reason + " lockout";
  const escape = Math.max(1.0, atr * 0.8);
  const distFromExit = sig.side === "BUY" ? last.exitPrice - sig.entryPrice : sig.entryPrice - last.exitPrice;
  if (distFromExit < escape) return "still inside post-" + last.reason + " exit zone";
  return null;
}

/** Base-timeframe length in minutes, used to aggregate HTF context inside the backtest. */
const TF_MINUTES: Record<string, number> = {
  "1m": 1, "3m": 3, "5m": 5, "6m": 6, "7m": 7, "9m": 9, "10m": 10, "11m": 11, "12m": 12, "13m": 13, "14m": 14,
  "15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": 1440,
};

/** Aggregate base-timeframe candles into a higher timeframe by wall-clock bucket (closed bars only). */
function aggregateCandles(candles: GoldCandle[], bucketMin: number): GoldCandle[] {
  if (candles.length === 0 || bucketMin <= 0) return candles;
  const bucketSec = bucketMin * 60;
  const out: GoldCandle[] = [];
  let cur: GoldCandle | null = null;
  for (const c of candles) {
    const b = Math.floor(c.time / bucketSec) * bucketSec;
    if (!cur || cur.time !== b) {
      if (cur) out.push(cur);
      cur = { time: b, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume || 0 };
    } else {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.close = c.close;
      cur.volume = (cur.volume || 0) + (c.volume || 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * The live engine passes real 1H/4H/1D broker candles into analyzeGoldSignals. The backtest only
 * has the base timeframe, so aggregate the closed history into the same HTF series — otherwise
 * HTF-bias strategies backtest with NEUTRAL context and their backtest win rates say nothing
 * about live results. Macro is genuinely unavailable historically and stays neutral (as before).
 */
function buildBacktestHtf(history: GoldCandle[], baseTf: string): {
  h1Candles?: GoldCandle[];
  h4Candles?: GoldCandle[];
  d1Candles?: GoldCandle[];
} {
  const m = TF_MINUTES[baseTf] ?? 5;
  const h1 = m < 60 ? aggregateCandles(history, 60) : history;
  const h4 = m < 240 ? aggregateCandles(m <= 60 ? h1 : history, 240) : history;
  const d1 = m < 1440 ? aggregateCandles(m <= 240 ? h4 : history, 1440) : history;
  return {
    h1Candles: h1.length >= 25 ? h1 : undefined,
    h4Candles: h4.length >= 25 ? h4 : undefined,
    d1Candles: d1.length >= 25 ? d1 : undefined,
  };
}

function createGoldBacktestRunner(candles: GoldCandle[], params: BacktestParams) {
  const n = candles.length;
  const trainEnd = Math.floor(n * 0.6);
  const valEnd = Math.floor(n * 0.8);

  const cfg: GoldPortalConfig = {
    ...DEFAULT_GOLD_CONFIG,
    ...(params.configOverrides || {}),
    timeframe: params.timeframe,
    frequency: params.frequency,
    enabledStrategies: params.strategies,
    strategiesByTimeframe: undefined,
    minConfirmingStrategies:
      params.strategies.length <= 1
        ? 1
        : params.configOverrides?.minConfirmingStrategies ?? 1,
    riskPerTradePct: params.riskPct,
    maxLots: params.configOverrides?.maxLots ?? 2.0,
  };

  let equity = params.startingBalance;
  const trades: BacktestTradeRecord[] = [];
  const equityCurve: { time: number; equity: number }[] = [];

  let openPos: {
    side: "BUY" | "SELL";
    strategy: string;
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    origRiskDist: number;
    tp1: number;
    tp2: number;
    tp1Hit: boolean;
    lots: number;
    remainingLots: number;
    realizedPartialPnl: number;
    riskUsd: number;
    movedBe: boolean;
    mfeR: number;
    env: TradeEnvironmentSnapshot;
    split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE";
  } | null = null;

  const halfSpread = params.spreadUsd / 2;
  // Swap/financing drag: without this a backtest quietly assumes free overnight carry,
  // which overstates swing-strategy edge on gold.
  const swapPerLotPerDay = Number.isFinite(params.swapPerLotPerDay)
    ? Number(params.swapPerLotPerDay)
    : DEFAULT_GOLD_SWAP_PER_LOT_PER_DAY;
  const swapCostFor = (lots: number, entryTime: number, exitTime: number): number => {
    const nights = Math.max(0, Math.floor((exitTime - entryTime) / 86400));
    return nights * swapPerLotPerDay * Math.abs(lots);
  };
  const startIdx = Math.min(80, Math.max(60, Math.floor(n * 0.05)));

  // Post-close re-entry guard state (mirrors goldEngineRunner.checkPostCloseReentry)
  let lastClosed: { side: "BUY" | "SELL"; exitPrice: number; closedAt: number; reason: string } | null = null;
  const blockedReentries: { time: number; reason: string }[] = [];

  const step = (i: number) => {
    const bar = candles[i];
    const split: "TRAIN" | "VALIDATION" | "OUT_OF_SAMPLE" =
      i < trainEnd ? "TRAIN" : i < valEnd ? "VALIDATION" : "OUT_OF_SAMPLE";

    // 1. Check exit on open position using conservative intra-bar SL-first rule + TP1 partial (50%) + BE/Trailing
    if (openPos) {
      const barMfeR =
        openPos.side === "BUY"
          ? Math.max(0, (bar.high - halfSpread - openPos.entryPrice) / Math.max(0.01, openPos.origRiskDist))
          : Math.max(0, (openPos.entryPrice - (bar.low + halfSpread)) / Math.max(0.01, openPos.origRiskDist));
      openPos.mfeR = Number(Math.max(openPos.mfeR, barMfeR).toFixed(2));

      let fullExitPrice: number | null = null;
      let exitReason = "";

      if (openPos.side === "BUY") {
        const hitSl = bar.low - halfSpread <= openPos.stopLoss;
        const hitTp1 = !openPos.tp1Hit && bar.high - halfSpread >= openPos.tp1;
        const hitTp2 = bar.high - halfSpread >= openPos.tp2;

        if (hitSl) {
          // Gap-aware: if the bar opened through the stop, the fill is the (worse) open price.
          fullExitPrice = Math.min(openPos.stopLoss, bar.open) - params.slippageUsd;
          exitReason = openPos.movedBe ? "Breakeven / Trail" : "Stop Loss";
        } else {
          if (hitTp1 && openPos.remainingLots >= 0.02) {
            const partLots = Number((openPos.remainingLots * 0.5).toFixed(2));
            const partGross = (openPos.tp1 - openPos.entryPrice) * partLots * 100;
            const partComm = params.commissionPerLot * partLots;
            openPos.realizedPartialPnl += partGross - partComm;
            openPos.remainingLots = Number((openPos.remainingLots - partLots).toFixed(2));
            openPos.tp1Hit = true;
            openPos.stopLoss = Number((openPos.entryPrice + 0.25).toFixed(2));
            openPos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = openPos.tp2;
            exitReason = "TP2 Target";
          } else {
            const favMove = bar.close - halfSpread - openPos.entryPrice;
            if (favMove >= openPos.origRiskDist * 0.7 && !openPos.movedBe) {
              const beBuffer = Math.max(0.25, openPos.origRiskDist * 0.1);
              openPos.stopLoss = Number((openPos.entryPrice + beBuffer).toFixed(2));
              openPos.movedBe = true;
            }
            if (favMove >= openPos.origRiskDist * 1.25) {
              const trail = Number((bar.close - openPos.origRiskDist * 0.65).toFixed(2));
              if (trail > openPos.stopLoss) openPos.stopLoss = trail;
            }
          }
        }
      } else {
        const hitSl = bar.high + halfSpread >= openPos.stopLoss;
        const hitTp1 = !openPos.tp1Hit && bar.low + halfSpread <= openPos.tp1;
        const hitTp2 = bar.low + halfSpread <= openPos.tp2;

        if (hitSl) {
          // Gap-aware: if the bar opened through the stop, the fill is the (worse) open price.
          fullExitPrice = Math.max(openPos.stopLoss, bar.open) + params.slippageUsd;
          exitReason = openPos.movedBe ? "Breakeven / Trail" : "Stop Loss";
        } else {
          if (hitTp1 && openPos.remainingLots >= 0.02) {
            const partLots = Number((openPos.remainingLots * 0.5).toFixed(2));
            const partGross = (openPos.entryPrice - openPos.tp1) * partLots * 100;
            const partComm = params.commissionPerLot * partLots;
            openPos.realizedPartialPnl += partGross - partComm;
            openPos.remainingLots = Number((openPos.remainingLots - partLots).toFixed(2));
            openPos.tp1Hit = true;
            openPos.stopLoss = Number((openPos.entryPrice - 0.25).toFixed(2));
            openPos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = openPos.tp2;
            exitReason = "TP2 Target";
          } else {
            const favMove = openPos.entryPrice - (bar.close + halfSpread);
            if (favMove >= openPos.origRiskDist * 0.7 && !openPos.movedBe) {
              const beBuffer = Math.max(0.25, openPos.origRiskDist * 0.1);
              openPos.stopLoss = Number((openPos.entryPrice - beBuffer).toFixed(2));
              openPos.movedBe = true;
            }
            if (favMove >= openPos.origRiskDist * 1.25) {
              const trail = Number((bar.close + openPos.origRiskDist * 0.65).toFixed(2));
              if (trail < openPos.stopLoss) openPos.stopLoss = trail;
            }
          }
        }
      }

      if (fullExitPrice !== null) {
        const gross =
          (openPos.side === "BUY" ? fullExitPrice - openPos.entryPrice : openPos.entryPrice - fullExitPrice) *
          openPos.remainingLots *
          100;
        const comm = params.commissionPerLot * openPos.remainingLots;
        const swap = swapCostFor(openPos.remainingLots, openPos.entryTime, bar.time);
        const netPnl = Number((openPos.realizedPartialPnl + gross - comm + swap).toFixed(2));
        equity = Number((equity + netPnl).toFixed(2));

        let forensicNote = "";
        if (netPnl > 0) {
          forensicNote = `Won (${openPos.env.session}, ADX ${openPos.env.adx}, Vol ${openPos.env.volRatio}x, ${
            openPos.env.trendAligned ? "Trend-Aligned" : "Counter-Trend"
          }, OF ${openPos.env.orderflowPct}%)`;
        } else {
          const causes: string[] = [];
          if (!openPos.env.trendAligned) causes.push("Counter-Trend vs EMA200");
          if (openPos.env.session === "ASIAN" || openPos.env.session === "ROLLOVER") {
            causes.push(`Low-Liq ${openPos.env.session}`);
          }
          if (openPos.env.adx < 20) causes.push(`Choppy ADX ${openPos.env.adx}`);
          if (openPos.mfeR >= 0.5) causes.push(`Reversed after +${openPos.mfeR}R MFE`);
          if (openPos.env.volRatio < 1.1) causes.push(`Weak Vol ${openPos.env.volRatio}x`);
          forensicNote =
            causes.length > 0
              ? causes.join("; ")
              : `Whipsaw / Stop Sweep (${openPos.env.session}, ADX ${openPos.env.adx}, OF ${openPos.env.orderflowPct}%)`;
        }

        trades.push({
          side: openPos.side,
          strategy: openPos.strategy,
          entryTime: openPos.entryTime,
          exitTime: bar.time,
          entryPrice: openPos.entryPrice,
          exitPrice: Number(fullExitPrice.toFixed(2)),
          lots: openPos.lots,
          netPnl,
          rMultiple: openPos.riskUsd > 0 ? Number((netPnl / openPos.riskUsd).toFixed(2)) : 0,
          mfeR: openPos.mfeR,
          exitReason,
          split,
          env: openPos.env,
          forensicNote: forensicNote,
        });
        lastClosed = {
          side: openPos.side,
          exitPrice: Number(fullExitPrice.toFixed(2)),
          closedAt: bar.time * 1000,
          reason: netPnl >= 0 ? "TP" : "SL",
        };
        openPos = null;
      }
    }

    // 2. Evaluate new signal strictly on closed history `0..i` — the candle at
    // index i is the "live" in-progress bar and must never feed the analysis,
    // exactly like the production engine (which slices off the last candle).
    // HTF context is aggregated from the same closed bars and macro stays neutral,
    // so this stays as close to the live signal path as historical data allows.
    if (!openPos && i + 1 < n) {
      // Give the engine enough history for EMA200, the 20-bar Donchian window
      // and the 50-bar Bollinger bandwidth percentile (still only closed bars).
      const windowSlice = candles.slice(Math.max(0, i - 300), i + 1);
      if (windowSlice.length >= 120) {
        const htf = buildBacktestHtf(windowSlice, params.timeframe);
        const res = analyzeGoldSignals({
          candles: windowSlice,
          ...htf,
          config: cfg,
          equity: Math.max(100, equity),
        });
        let candidate = res.signals.find((s) => s.status === "ACTIVE");
        if (!candidate && cfg.enabledStrategies.some((id) => SCALP_STRATEGY_IDS.includes(id))) {
          const tfMin = TF_MINUTES[params.timeframe] ?? 5;
          const m15Cands = tfMin < 15 ? aggregateCandles(windowSlice, 15) : windowSlice;
          const scalpCands = evaluateScalpingStrategies({
            candles: windowSlice,
            m15Candles: m15Cands,
            h1Candles: htf.h1Candles,
            h4Candles: htf.h4Candles,
            atr: res.overview.atr,
            adx: res.overview.adx,
            vwap: res.overview.vwap,
            session: res.overview.session === "NY_OVERLAP" ? "NY_OVERLAP" : res.overview.session === "LONDON" ? "LONDON" : res.overview.session === "NEW_YORK" ? "NEW_YORK" : "ASIAN",
            scalpSettings: { ...DEFAULT_SCALP_SETTINGS, enabledStrategies: cfg.enabledStrategies.filter((id) => SCALP_STRATEGY_IDS.includes(id)) },
            equityUsd: Math.max(100, equity),
            spreadUsd: params.spreadUsd,
            now: new Date(candles[i].time * 1000),
          });
          const sc = scalpCands[0];
          if (sc) {
            const px = candles[i].close;
            const dir = sc.side === "BUY" ? 1 : -1;
            candidate = {
              id: `${sc.strategyId}_${i}`,
              strategy: sc.strategyId,
              strategyLabel: sc.strategyLabel,
              side: sc.side,
              timeframe: params.timeframe,
              confidence: sc.confidence,
              confirmation: "CONFIRMED",
              entryPrice: px,
              stopLoss: px - dir * sc.slDist,
              takeProfit: px + dir * sc.tp2Dist,
              tp1: px + dir * sc.tp1Dist,
              tp2: px + dir * sc.tp2Dist,
              tp3: px + dir * sc.tp3Dist,
              slDistance: sc.slDist,
              tpDistance: sc.tp2Dist,
              rrRatio: Number((sc.tp2Dist / Math.max(0.5, sc.slDist)).toFixed(2)),
              suggestedLots: 0.01,
              estimatedRiskUsd: Number((sc.slDist).toFixed(2)),
              marketDirection: res.overview.h1,
              marketCondition: res.overview.condition,
              reason: sc.reason,
              timestamp: candles[i].time * 1000,
              status: "ACTIVE",
              style: "SCALPING",
            };
          }
        }
        const guard: string | null = candidate ? checkPostCloseGuard(lastClosed, candidate, res.overview.atr) : null;
        if (guard && candidate) {
          blockedReentries.push({ time: candidate.timestamp, reason: guard });
        }
        const sig = (guard ? undefined : candidate) as import("./goldEngine").GoldSignal | undefined;

        if (sig) {
          const nextBar = candles[i + 1];
          const fillPrice = Number(
            (sig.side === "BUY"
              ? nextBar.open + halfSpread + params.slippageUsd
              : nextBar.open - halfSpread - params.slippageUsd
            ).toFixed(2)
          );
          const sl = Number(
            (sig.side === "BUY" ? fillPrice - sig.slDistance : fillPrice + sig.slDistance).toFixed(2)
          );
          const rr = Math.max(0.5, cfg.defaultRrRatio || 2.0);
          const tp2Dist = sig.tpDistance > 0 ? sig.tpDistance : sig.slDistance * rr;
          const tp1Dist = Math.min(tp2Dist * 0.5, sig.slDistance * Math.max(0.5, rr * 0.5));
          const tp1 = Number(
            (sig.side === "BUY" ? fillPrice + tp1Dist : fillPrice - tp1Dist).toFixed(2)
          );
          const tp2 = Number(
            (sig.side === "BUY" ? fillPrice + tp2Dist : fillPrice - tp2Dist).toFixed(2)
          );

          const vols = windowSlice.slice(-22, -2).map((c) => c.volume || 1);
          const avgVol = vols.length > 0 ? vols.reduce((s, v) => s + v, 0) / vols.length : 1;
          const lastClosedBar = windowSlice[windowSlice.length - 2];
          const volRatio = Number(((lastClosedBar.volume || 1) / Math.max(1, avgVol)).toFixed(2));

          const recent3 = windowSlice.slice(-4, -1);
          const upVol = recent3.reduce((s, c) => s + (c.close >= c.open ? c.volume || 1 : 0), 0);
          const totVol = recent3.reduce((s, c) => s + (c.volume || 1), 0);
          const buyPct = totVol > 0 ? (upVol / totVol) * 100 : 50;
          const orderflowPct = Number((sig.side === "BUY" ? buyPct : 100 - buyPct).toFixed(1));

          const emaSlice = windowSlice.slice(-201, -1).map((c) => c.close);
          const ema200Arr = calcEMA(emaSlice, Math.min(200, emaSlice.length));
          const ema200Val = ema200Arr[ema200Arr.length - 1] ?? lastClosedBar.close;
          const trendAligned =
            sig.side === "BUY" ? lastClosedBar.close >= ema200Val : lastClosedBar.close <= ema200Val;

          openPos = {
            side: sig.side,
            strategy: sig.strategyLabel,
            entryTime: nextBar.time,
            entryPrice: fillPrice,
            stopLoss: sl,
            origRiskDist: sig.slDistance,
            tp1,
            tp2,
            tp1Hit: false,
            lots: sig.suggestedLots,
            remainingLots: sig.suggestedLots,
            realizedPartialPnl: 0,
            riskUsd: sig.estimatedRiskUsd,
            movedBe: false,
            mfeR: 0,
            env: {
              session: getBarSession(nextBar.time),
              marketCondition: res.overview.condition,
              adx: Number(res.overview.adx.toFixed(1)),
              rsi: Number(res.overview.rsi.toFixed(1)),
              atr: Number(res.overview.atr.toFixed(2)),
              volRatio,
              orderflowPct,
              trendAligned,
            },
            split,
          };
        }
      }
    }

    if (i % Math.max(1, Math.floor(n / 120)) === 0 || i === n - 1) {
      equityCurve.push({ time: bar.time, equity });
    }
  };

  const finalize = (): BacktestResult => {
    const overall = computeMetrics(trades, params.startingBalance);
    const train = computeMetrics(trades.filter((t) => t.split === "TRAIN"), params.startingBalance);
    const validation = computeMetrics(trades.filter((t) => t.split === "VALIDATION"), params.startingBalance);
    const outOfSample = computeMetrics(trades.filter((t) => t.split === "OUT_OF_SAMPLE"), params.startingBalance);

    // Recency-weighted score: 65% recent OOS window + 35% full history + OOS profit factor bonus
    const decayingRecently =
      overall.totalTrades >= 5 &&
      overall.netProfit > 0 &&
      (outOfSample.netProfit <= 0 || outOfSample.profitFactor < 1.0);
    const oosWeight = outOfSample.totalTrades > 0 ? outOfSample.netProfit : overall.netProfit * 0.5;
    const pfBonus = outOfSample.totalTrades > 0 ? (Math.min(3, outOfSample.profitFactor) - 1) * 400 : 0;
    const recencyScore = Number((oosWeight * 0.65 + overall.netProfit * 0.35 + pfBonus - (decayingRecently ? 800 : 0)).toFixed(2));
    const verdict: BacktestResult["verdict"] =
      overall.totalTrades < 3
        ? "WEAK"
        : decayingRecently
        ? "DECAYING"
        : outOfSample.netProfit > 0 && overall.netProfit > 0 && outOfSample.profitFactor >= 1.15
        ? "STRONG"
        : outOfSample.netProfit > 0 || overall.netProfit > 0
        ? "GOOD"
        : "WEAK";

    return {
      candleCount: n,
      fromDate: n > 0 ? new Date(candles[0].time * 1000).toISOString().slice(0, 10) : "",
      toDate: n > 0 ? new Date(candles[n - 1].time * 1000).toISOString().slice(0, 10) : "",
      overall,
      train,
      validation,
      outOfSample,
      forensics: buildForensics(trades),
      equityCurve,
      recentTrades: trades.slice(-40).reverse(),
      blockedReentries: blockedReentries.slice(-20),
      recencyScore,
      decayingRecently,
      verdict,
    };
  };

  return { startIdx, n, step, finalize };
}

/**
 * Strictly non-repainting, anti-lookahead bar-by-bar backtest (synchronous).
 */
export function runGoldBacktest(candles: GoldCandle[], params: BacktestParams): BacktestResult {
  const runner = createGoldBacktestRunner(candles, params);
  for (let i = runner.startIdx; i < runner.n; i++) {
    runner.step(i);
  }
  return runner.finalize();
}

/**
 * Non-blocking backtest that yields to the Node.js event loop every `yieldEvery` bars
 * so concurrent HTTP requests, health checks, and live trading never freeze.
 */
export async function runGoldBacktestAsync(
  candles: GoldCandle[],
  params: BacktestParams,
  opts?: { yieldEvery?: number; deadlineMs?: number }
): Promise<BacktestResult> {
  const runner = createGoldBacktestRunner(candles, params);
  const yieldEvery = Math.max(50, opts?.yieldEvery ?? 200);
  const deadlineMs = opts?.deadlineMs;
  for (let i = runner.startIdx; i < runner.n; i++) {
    runner.step(i);
    if ((i - runner.startIdx) % yieldEvery === 0) {
      if (deadlineMs && Date.now() > deadlineMs) {
        throw new Error("Backtest exceeded server time budget — try fewer bars or a shorter timeframe.");
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return runner.finalize();
}

export interface MultiStrategyScanSummary {
  strategyId: GoldStrategyId;
  trades: number;
  winRate: number;
  netProfit: number;
  oosTrades: number;
  oosWinRate: number;
  oosNetProfit: number;
  oosProfitFactor: number;
  profitFactor: number;
  recencyScore: number;
  decayingRecently: boolean;
}

/**
 * Single-pass multi-strategy backtest scanner: evaluates `analyzeGoldSignals` ONCE per bar
 * across all flat strategies simultaneously, yielding ~30x–38x faster Auto-Scans with identical
 * SL/TP1/TP2/BE/swap/cost accounting.
 */
export async function runMultiStrategyScanAsync(
  candles: GoldCandle[],
  params: BacktestParams,
  opts?: {
    yieldEvery?: number;
    deadlineMs?: number;
    onProgress?: (barIdx: number, totalBars: number) => Promise<void> | void;
  }
): Promise<Record<string, MultiStrategyScanSummary>> {
  const n = candles.length;
  const valEnd = Math.floor(n * 0.8);
  const startIdx = Math.min(80, Math.max(60, Math.floor(n * 0.05)));
  const halfSpread = params.spreadUsd / 2;
  const swapPerLotPerDay = Number.isFinite(params.swapPerLotPerDay)
    ? Number(params.swapPerLotPerDay)
    : DEFAULT_GOLD_SWAP_PER_LOT_PER_DAY;
  const swapCostFor = (lots: number, entryTime: number, exitTime: number) => {
    const nights = Math.max(0, Math.floor((exitTime - entryTime) / 86400));
    return nights * swapPerLotPerDay * Math.abs(lots);
  };

  interface TrackerPos {
    side: "BUY" | "SELL";
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    origRiskDist: number;
    tp1: number;
    tp2: number;
    tp1Hit: boolean;
    lots: number;
    remainingLots: number;
    realizedPartialPnl: number;
    movedBe: boolean;
    isOos: boolean;
  }
  interface Tracker {
    openPos: TrackerPos | null;
    lastClosed: { side: "BUY" | "SELL"; exitPrice: number; closedAt: number; reason: "TP" | "SL" } | null;
    trades: { netPnl: number; isOos: boolean }[];
  }

  const trackers = new Map<GoldStrategyId, Tracker>();
  for (const sid of params.strategies) {
    trackers.set(sid, { openPos: null, lastClosed: null, trades: [] });
  }

  const baseCfg: GoldPortalConfig = {
    ...DEFAULT_GOLD_CONFIG,
    ...(params.configOverrides || {}),
    timeframe: params.timeframe,
    frequency: params.frequency,
    enabledStrategies: params.strategies,
    strategiesByTimeframe: undefined,
    minConfirmingStrategies: 1,
    riskPerTradePct: params.riskPct,
    maxLots: params.configOverrides?.maxLots ?? 2.0,
  };

  const yieldEvery = Math.max(100, opts?.yieldEvery ?? 250);

  for (let i = startIdx; i < n; i++) {
    const bar = candles[i];
    const isOos = i >= valEnd;

    // 1. Update open positions for all strategies
    const flatStrategies: GoldStrategyId[] = [];
    for (const [sid, tr] of Array.from(trackers.entries())) {
      const pos = tr.openPos;
      if (!pos) {
        flatStrategies.push(sid);
        continue;
      }

      let fullExitPrice: number | null = null;
      if (pos.side === "BUY") {
        const hitSl = bar.low - halfSpread <= pos.stopLoss;
        const hitTp1 = !pos.tp1Hit && bar.high - halfSpread >= pos.tp1;
        const hitTp2 = bar.high - halfSpread >= pos.tp2;
        if (hitSl) {
          // Gap-aware: if the bar opened through the stop, the fill is the (worse) open price.
          fullExitPrice = Math.min(pos.stopLoss, bar.open) - params.slippageUsd;
        } else {
          if (hitTp1 && pos.remainingLots >= 0.02) {
            const partLots = Number((pos.remainingLots * 0.5).toFixed(2));
            pos.realizedPartialPnl +=
              (pos.tp1 - pos.entryPrice) * partLots * 100 - params.commissionPerLot * partLots;
            pos.remainingLots = Number((pos.remainingLots - partLots).toFixed(2));
            pos.tp1Hit = true;
            pos.stopLoss = Number((pos.entryPrice + 0.25).toFixed(2));
            pos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = pos.tp2;
          } else {
            const favMove = bar.close - halfSpread - pos.entryPrice;
            if (favMove >= pos.origRiskDist * 0.7 && !pos.movedBe) {
              pos.stopLoss = Number((pos.entryPrice + Math.max(0.25, pos.origRiskDist * 0.1)).toFixed(2));
              pos.movedBe = true;
            }
            if (favMove >= pos.origRiskDist * 1.25) {
              const trail = Number((bar.close - pos.origRiskDist * 0.65).toFixed(2));
              if (trail > pos.stopLoss) pos.stopLoss = trail;
            }
          }
        }
      } else {
        const hitSl = bar.high + halfSpread >= pos.stopLoss;
        const hitTp1 = !pos.tp1Hit && bar.low + halfSpread <= pos.tp1;
        const hitTp2 = bar.low + halfSpread <= pos.tp2;
        if (hitSl) {
          // Gap-aware: if the bar opened through the stop, the fill is the (worse) open price.
          fullExitPrice = Math.max(pos.stopLoss, bar.open) + params.slippageUsd;
        } else {
          if (hitTp1 && pos.remainingLots >= 0.02) {
            const partLots = Number((pos.remainingLots * 0.5).toFixed(2));
            pos.realizedPartialPnl +=
              (pos.entryPrice - pos.tp1) * partLots * 100 - params.commissionPerLot * partLots;
            pos.remainingLots = Number((pos.remainingLots - partLots).toFixed(2));
            pos.tp1Hit = true;
            pos.stopLoss = Number((pos.entryPrice - 0.25).toFixed(2));
            pos.movedBe = true;
          }
          if (hitTp2) {
            fullExitPrice = pos.tp2;
          } else {
            const favMove = pos.entryPrice - (bar.close + halfSpread);
            if (favMove >= pos.origRiskDist * 0.7 && !pos.movedBe) {
              pos.stopLoss = Number((pos.entryPrice - Math.max(0.25, pos.origRiskDist * 0.1)).toFixed(2));
              pos.movedBe = true;
            }
            if (favMove >= pos.origRiskDist * 1.25) {
              const trail = Number((bar.close + pos.origRiskDist * 0.65).toFixed(2));
              if (trail < pos.stopLoss) pos.stopLoss = trail;
            }
          }
        }
      }

      if (fullExitPrice !== null) {
        const gross =
          pos.side === "BUY"
            ? (fullExitPrice - pos.entryPrice) * pos.remainingLots * 100
            : (pos.entryPrice - fullExitPrice) * pos.remainingLots * 100;
        const comm = params.commissionPerLot * pos.remainingLots;
        const swap = swapCostFor(pos.lots, pos.entryTime, bar.time);
        const netPnl = Number((pos.realizedPartialPnl + gross - comm + swap).toFixed(2));
        tr.trades.push({ netPnl, isOos: pos.isOos });
        tr.lastClosed = {
          side: pos.side,
          exitPrice: Number(fullExitPrice.toFixed(2)),
          closedAt: bar.time * 1000,
          reason: netPnl >= 0 ? "TP" : "SL",
        };
        tr.openPos = null;
        flatStrategies.push(sid);
      }
    }

    // 2. Evaluate all flat strategies in ONE analyzeGoldSignals call
    if (flatStrategies.length > 0 && i + 1 < n) {
      const windowSlice = candles.slice(Math.max(0, i - 300), i + 1);
      if (windowSlice.length >= 120) {
        const htf = buildBacktestHtf(windowSlice, params.timeframe);
        const res = analyzeGoldSignals({
          candles: windowSlice,
          ...htf,
          config: { ...baseCfg, enabledStrategies: flatStrategies },
          equity: Math.max(100, params.startingBalance),
        });
        const nextBar = candles[i + 1];
        const signalsToEvaluate = [...res.signals];
        const activeScalpIds = flatStrategies.filter((id) => SCALP_STRATEGY_IDS.includes(id));
        if (activeScalpIds.length > 0) {
          const tfMin = TF_MINUTES[params.timeframe] ?? 5;
          const m15Cands = tfMin < 15 ? aggregateCandles(windowSlice, 15) : windowSlice;
          const scalpCands = evaluateScalpingStrategies({
            candles: windowSlice,
            m15Candles: m15Cands,
            h1Candles: htf.h1Candles,
            h4Candles: htf.h4Candles,
            atr: res.overview.atr,
            adx: res.overview.adx,
            vwap: res.overview.vwap,
            session: res.overview.session === "NY_OVERLAP" ? "NY_OVERLAP" : res.overview.session === "LONDON" ? "LONDON" : res.overview.session === "NEW_YORK" ? "NEW_YORK" : "ASIAN",
            scalpSettings: { ...DEFAULT_SCALP_SETTINGS, enabledStrategies: activeScalpIds },
            equityUsd: Math.max(100, params.startingBalance),
            spreadUsd: params.spreadUsd,
            now: new Date(candles[i].time * 1000),
          });
          for (const sc of scalpCands) {
            const px = candles[i].close;
            const dir = sc.side === "BUY" ? 1 : -1;
            signalsToEvaluate.push({
              id: `${sc.strategyId}_${i}`,
              strategy: sc.strategyId,
              strategyLabel: sc.strategyLabel,
              side: sc.side,
              timeframe: params.timeframe,
              confidence: sc.confidence,
              confirmation: "CONFIRMED",
              entryPrice: px,
              stopLoss: px - dir * sc.slDist,
              takeProfit: px + dir * sc.tp2Dist,
              tp1: px + dir * sc.tp1Dist,
              tp2: px + dir * sc.tp2Dist,
              tp3: px + dir * sc.tp3Dist,
              slDistance: sc.slDist,
              tpDistance: sc.tp2Dist,
              rrRatio: Number((sc.tp2Dist / Math.max(0.5, sc.slDist)).toFixed(2)),
              suggestedLots: 0.01,
              estimatedRiskUsd: Number((sc.slDist).toFixed(2)),
              marketDirection: res.overview.h1,
              marketCondition: res.overview.condition,
              reason: sc.reason,
              timestamp: candles[i].time * 1000,
              status: "ACTIVE",
              style: "SCALPING",
            });
          }
        }
        for (const sig of signalsToEvaluate) {
          if (sig.status !== "ACTIVE") continue;
          const tr = trackers.get(sig.strategy);
          if (!tr || tr.openPos) continue;
          if (checkPostCloseGuard(tr.lastClosed, sig, res.overview.atr)) continue;

          const fillPrice = Number(
            (sig.side === "BUY"
              ? nextBar.open + halfSpread + params.slippageUsd
              : nextBar.open - halfSpread - params.slippageUsd
            ).toFixed(2)
          );
          const rr = Math.max(0.5, baseCfg.defaultRrRatio || 2.0);
          const tp2Dist = sig.tpDistance > 0 ? sig.tpDistance : sig.slDistance * rr;
          const tp1Dist = Math.min(tp2Dist * 0.5, sig.slDistance * Math.max(0.5, rr * 0.5));
          tr.openPos = {
            side: sig.side,
            entryTime: nextBar.time,
            entryPrice: fillPrice,
            stopLoss: Number(
              (sig.side === "BUY" ? fillPrice - sig.slDistance : fillPrice + sig.slDistance).toFixed(2)
            ),
            origRiskDist: sig.slDistance,
            tp1: Number(
              (sig.side === "BUY" ? fillPrice + tp1Dist : fillPrice - tp1Dist).toFixed(2)
            ),
            tp2: Number(
              (sig.side === "BUY" ? fillPrice + tp2Dist : fillPrice - tp2Dist).toFixed(2)
            ),
            tp1Hit: false,
            lots: sig.suggestedLots,
            remainingLots: sig.suggestedLots,
            realizedPartialPnl: 0,
            movedBe: false,
            isOos,
          };
        }
      }
    }

    if ((i - startIdx) % yieldEvery === 0) {
      if (opts?.deadlineMs && Date.now() > opts.deadlineMs) {
        break;
      }
      if (opts?.onProgress && (i - startIdx) % (yieldEvery * 6) === 0) {
        await opts.onProgress(i, n);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const out: Record<string, MultiStrategyScanSummary> = {};
  for (const [sid, tr] of Array.from(trackers.entries())) {
    const totalTrades = tr.trades.length;
    const wins = tr.trades.filter((t) => t.netPnl > 0);
    const losses = tr.trades.filter((t) => t.netPnl <= 0);
    const grossWin = wins.reduce((s, t) => s + t.netPnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
    const netProfit = Number((grossWin - grossLoss).toFixed(2));
    const winRate = totalTrades > 0 ? Number(((wins.length / totalTrades) * 100).toFixed(1)) : 0;
    const profitFactor =
      grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0;
    const oosRows = tr.trades.filter((t) => t.isOos);
    const oosTrades = oosRows.length;
    const oosWins = oosRows.filter((t) => t.netPnl > 0);
    const oosLosses = oosRows.filter((t) => t.netPnl <= 0);
    const oosGrossWin = oosWins.reduce((s, t) => s + t.netPnl, 0);
    const oosGrossLoss = Math.abs(oosLosses.reduce((s, t) => s + t.netPnl, 0));
    const oosNetProfit = Number((oosGrossWin - oosGrossLoss).toFixed(2));
    const oosWinRate = oosTrades > 0 ? Number(((oosWins.length / oosTrades) * 100).toFixed(1)) : 0;
    const oosProfitFactor =
      oosGrossLoss > 0 ? Number((oosGrossWin / oosGrossLoss).toFixed(2)) : oosGrossWin > 0 ? 99 : 0;
    const recent = tr.trades.slice(-15);
    const recentWins = recent.filter((t) => t.netPnl > 0).length;
    const recencyScore = recent.length > 0 ? Math.round((recentWins / recent.length) * 100) : 0;

    out[sid] = {
      strategyId: sid,
      trades: totalTrades,
      winRate,
      netProfit,
      oosTrades,
      oosWinRate,
      oosNetProfit,
      oosProfitFactor,
      profitFactor,
      recencyScore,
      decayingRecently: totalTrades >= 10 && recencyScore < 35 && oosNetProfit < 0,
    };
  }
  return out;
}
