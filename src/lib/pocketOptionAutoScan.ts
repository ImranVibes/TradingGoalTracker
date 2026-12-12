import fs from "fs";
import path from "path";
import { fetchDerivCandles, type DerivCandle } from "./derivClient";
import {
  fetchPocketOption1mHistory,
  getPocketOptionPayouts,
  type PoPayoutItem,
} from "./binaryPocketOption";
import { runBinaryBacktest } from "./binaryBacktester";
import {
  ALL_BINARY_STRATEGIES,
  gradeStrategy,
  timeframeToMinutes,
  type BinaryStrategyId,
  type BinaryTimeframe,
  type StrategyGrade,
} from "./binaryStrategy";
import { getBinaryBotConfig, saveBinaryBotConfig, type SymbolBinaryConfig } from "./binaryEngineRunner";
import { getSettingValue, setSettingValue } from "./db";
import { tenantKey } from "./tenant";

export interface PoAutoScanCell {
  symbol: string;
  payoutPct: number;
  timeframe: BinaryTimeframe;
  strategyId: BinaryStrategyId;
  strategyName: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  expectancyUsd: number;
  maxDrawdownUsd: number;
  grade: StrategyGrade;
  profitable: boolean;
}

export interface PoAutoScanPairSummary {
  symbol: string;
  payoutPct: number;
  candles1mCount: number;
  source: "PO" | "DERIV_FOREX" | "PO+DERIV";
  bestTimeframe: BinaryTimeframe | null;
  bestStrategyId: BinaryStrategyId | null;
  bestWinRatePct: number;
  bestNetPnlUsd: number;
  profitableCombos: number;
  totalCombos: number;
}

export interface PoAutoScanProgress {
  phase: "PAYOUTS" | "DOWNLOADING" | "RESAMPLING" | "BACKTESTING" | "DONE";
  percent: number;
  message: string;
  currentPair?: string;
  pairIndex?: number;
  totalPairs?: number;
  currentTimeframe?: BinaryTimeframe;
  tfIndex?: number;
  totalTfs?: number;
  chartsDone?: number;
  totalCharts?: number;
  candlesDownloaded?: number;
}

export interface PoAutoScanReport {
  scannedAt: number;
  isWeekend: boolean;
  weekendBlocked: boolean;
  minPayoutPct: number;
  includeOtc: boolean;
  lookbackDays: number;
  timeframes: BinaryTimeframe[];
  minWinRatePct: number;
  minTrades: number;
  totalPairs: number;
  totalCharts: number;
  totalRuns: number;
  profitableCombosCount: number;
  pairsScanned: PoAutoScanPairSummary[];
  cells: PoAutoScanCell[];
}

export function isForexWeekendUtc(now = new Date()): boolean {
  const wd = now.getUTCDay(); // 0 = Sun, 5 = Fri, 6 = Sat
  const hr = now.getUTCHours();
  return wd === 6 || (wd === 5 && hr >= 21) || (wd === 0 && hr < 21);
}

/** Deterministically resample 1m candles into any N-minute timeframe (2m..15m). */
export function resampleCandlesFrom1m(candles1m: DerivCandle[], targetMinutes: number): DerivCandle[] {
  if (targetMinutes <= 1) return candles1m;
  const bucketSec = targetMinutes * 60;
  const sorted = [...candles1m].sort((a, b) => a.time - b.time);
  const out: DerivCandle[] = [];
  let currentBucket = -1;
  let bar: DerivCandle | null = null;

  for (const c of sorted) {
    const b = Math.floor(c.time / bucketSec) * bucketSec;
    if (b !== currentBucket) {
      if (bar) out.push(bar);
      currentBucket = b;
      bar = {
        time: b,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      };
    } else if (bar) {
      if (c.high > bar.high) bar.high = c.high;
      if (c.low < bar.low) bar.low = c.low;
      bar.close = c.close;
    }
  }
  if (bar) out.push(bar);
  return out;
}

function toDerivForexSymbol(poSymbol: string): string | null {
  const clean = poSymbol.replace(/_otc$/i, "").toUpperCase();
  if (/^[A-Z]{6}$/.test(clean)) return `frx${clean}`;
  return null;
}

const ALL_FOREX_FALLBACK = [
  "EURUSD", "GBPUSD", "USDJPY", "EURJPY", "AUDUSD",
  "USDCAD", "USDCHF", "NZDUSD", "EURGBP", "GBPJPY",
  "EURAUD", "EURCAD", "EURCHF", "EURNZD", "GBPAUD",
  "GBPCAD", "GBPCHF", "GBPNZD", "AUDCAD", "AUDCHF",
  "AUDJPY", "AUDNZD", "CADCHF", "CADJPY", "CHFJPY",
  "NZDCAD", "NZDCHF", "NZDJPY",
];

function getHistCacheDir(): string {
  const primary = path.join(process.cwd(), "data", "hist_cache");
  try {
    if (!fs.existsSync(primary)) fs.mkdirSync(primary, { recursive: true });
    return primary;
  } catch {
    const tmp = path.join("/tmp", "tgt-hist-cache");
    if (!fs.existsSync(tmp)) fs.mkdirSync(tmp, { recursive: true });
    return tmp;
  }
}

async function getCachedOrFetchForexCandles(
  appId: string,
  derivSym: string,
  granularitySec: number,
  lookbackDays: number
): Promise<DerivCandle[]> {
  const cacheFile = path.join(getHistCacheDir(), `${derivSym}_${granularitySec}_${lookbackDays}.json`);
  try {
    if (fs.existsSync(cacheFile)) {
      const stat = fs.statSync(cacheFile);
      // Reuse static historical cache for 24 hours so repeat/single-strategy scans are instant
      if (Date.now() - stat.mtimeMs < 24 * 60 * 60 * 1000) {
        const parsed = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
        if (Array.isArray(parsed) && parsed.length >= 60) return parsed;
      }
    }
  } catch {}

  let candles = await fetchDerivCandles(appId, derivSym, granularitySec, 5000).catch(() => []);
  // For multi-year (1y-20y), also try Yahoo Finance hourly/daily fallback if we need deeper span
  if (lookbackDays >= 365 && granularitySec >= 900 && candles.length < 5000) {
    try {
      const yfSym = `${derivSym.replace(/^frx/, "")}=X`;
      const yfInterval = lookbackDays > 730 ? "1d" : "1h";
      const yfRange = lookbackDays >= 3650 ? "max" : `${Math.min(20, Math.ceil(lookbackDays / 365))}y`;
      const res = await fetch(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yfSym)}?interval=${yfInterval}&range=${yfRange}`,
        { signal: AbortSignal.timeout(8000), cache: "no-store" }
      );
      if (res.ok) {
        const json = await res.json();
        const r = json?.chart?.result?.[0];
        const ts: number[] = r?.timestamp || [];
        const q = r?.indicators?.quote?.[0] || {};
        const yfCandles: DerivCandle[] = [];
        for (let i = 0; i < ts.length; i++) {
          const o = Number(q.open?.[i]);
          const h = Number(q.high?.[i]);
          const l = Number(q.low?.[i]);
          const c = Number(q.close?.[i]);
          if (Number.isFinite(o) && Number.isFinite(c) && c > 0) {
            yfCandles.push({ time: ts[i], open: o, high: h || o, low: l || o, close: c });
          }
        }
        if (yfCandles.length > candles.length) {
          candles = yfCandles;
        }
      }
    } catch {}
  }

  if (candles.length >= 60) {
    try {
      fs.writeFileSync(cacheFile, JSON.stringify(candles), "utf-8");
    } catch {}
  }
  return candles;
}

export async function runPocketOptionAutoScan(
  params: {
    minPayoutPct: number;
    includeOtc: boolean;
    timeframes: BinaryTimeframe[];
    lookbackDays: number;
    stakeUsd: number;
    minConfidence: number;
    minWinRatePct: number;
    minTrades: number;
    maxPairs?: number;
    onlyStrategyId?: BinaryStrategyId;
  },
  onProgress?: (ev: PoAutoScanProgress) => void
): Promise<PoAutoScanReport> {
  onProgress?.({
    phase: "PAYOUTS",
    percent: 3,
    message: `Checking live Pocket Option payouts (min ${params.minPayoutPct}%)...`,
  });
  const poData = await getPocketOptionPayouts();
  const weekend = poData.isWeekend || isForexWeekendUtc();

  // Auto-Scan scans ALL available Forex pairs regardless of current live payout %.
  // Live payout % filtering (e.g. >= 80%) is enforced during live trading, not historical scanning.
  const payoutBySym = new Map<string, PoPayoutItem>();
  for (const p of poData.payouts) {
    if (!params.includeOtc && p.isOtc) continue;
    if (p.category !== "FOREX" && !(params.includeOtc && p.category === "OTC")) continue;
    payoutBySym.set(p.symbol, p);
  }
  if (!params.includeOtc) {
    for (const sym of ALL_FOREX_FALLBACK) {
      if (!payoutBySym.has(sym)) {
        payoutBySym.set(sym, {
          symbol: sym,
          category: "FOREX",
          isOtc: false,
          payoutPct: params.minPayoutPct,
          isOpen: !weekend,
          livePayoutKnown: false,
        });
      }
    }
  }

  const qualifying: PoPayoutItem[] = Array.from(payoutBySym.values())
    .sort((a, b) => b.payoutPct - a.payoutPct)
    .slice(0, params.maxPairs ?? 40);

  const botConfig = await getBinaryBotConfig();
  const allStratIds = params.onlyStrategyId
    ? [params.onlyStrategyId]
    : ALL_BINARY_STRATEGIES.map((s) => s.id);
  const cells: PoAutoScanCell[] = [];
  const pairsScanned: PoAutoScanPairSummary[] = [];
  const totalPairs = qualifying.length;
  const totalTfs = params.timeframes.length;
  const totalCharts = Math.max(1, totalPairs * totalTfs);
  let chartsDone = 0;

  onProgress?.({
    phase: "PAYOUTS",
    percent: 8,
    message: weekend
      ? `Weekend mode: scanning ${totalPairs} Forex pairs on historical data (${totalCharts} charts)...`
      : `Found ${totalPairs} qualifying pair(s) — preparing ${totalCharts} chart(s) across ${totalTfs} timeframe(s)...`,
    totalPairs,
    totalTfs,
    chartsDone: 0,
    totalCharts,
  });

  for (let pairIdx = 0; pairIdx < qualifying.length; pairIdx++) {
    const item = qualifying[pairIdx];
    const effectivePayout = item.payoutPct > 0 ? item.payoutPct : params.minPayoutPct;
    const basePct = 10 + Math.round((pairIdx / Math.max(1, totalPairs)) * 85);

    onProgress?.({
      phase: "DOWNLOADING",
      percent: basePct,
      message: `Downloading 1m chart bars for ${item.symbol} (Pair ${pairIdx + 1}/${totalPairs})...`,
      currentPair: item.symbol,
      pairIndex: pairIdx + 1,
      totalPairs,
      chartsDone,
      totalCharts,
    });

    let candles1m = await fetchPocketOption1mHistory(item.symbol, Math.min(params.lookbackDays, 30), 40).catch(() => []);
    let source: PoAutoScanPairSummary["source"] = "PO";

    // For real Forex pairs (or weekends / multi-year lookbacks), fetch cached/deep historical candles
    if (!item.isOtc && (candles1m.length < 600 || weekend || params.lookbackDays > 7)) {
      const derivSym = toDerivForexSymbol(item.symbol);
      if (derivSym) {
        const derivCandles = await getCachedOrFetchForexCandles(botConfig.derivAppId, derivSym, 60, params.lookbackDays);
        if (derivCandles.length > candles1m.length) {
          candles1m = derivCandles;
          source = "DERIV_FOREX";
        }
      }
    }

    onProgress?.({
      phase: "DOWNLOADING",
      percent: basePct + 2,
      message: `Downloaded ${candles1m.length.toLocaleString()} 1m bars for ${item.symbol} (${source})`,
      currentPair: item.symbol,
      pairIndex: pairIdx + 1,
      totalPairs,
      chartsDone,
      totalCharts,
      candlesDownloaded: candles1m.length,
    });

    if (candles1m.length < 60) {
      chartsDone += totalTfs;
      pairsScanned.push({
        symbol: item.symbol,
        payoutPct: effectivePayout,
        candles1mCount: candles1m.length,
        source,
        bestTimeframe: null,
        bestStrategyId: null,
        bestWinRatePct: 0,
        bestNetPnlUsd: 0,
        profitableCombos: 0,
        totalCombos: 0,
      });
      continue;
    }

    let pairBestTf: BinaryTimeframe | null = null;
    let pairBestStrat: BinaryStrategyId | null = null;
    let pairBestWr = 0;
    let pairBestPnl = -Infinity;
    let pairProfitable = 0;
    let pairTotal = 0;

    for (let tfIdx = 0; tfIdx < params.timeframes.length; tfIdx++) {
      const tf = params.timeframes[tfIdx];
      chartsDone += 1;
      const pct = Math.min(98, 10 + Math.round((chartsDone / totalCharts) * 88));

      onProgress?.({
        phase: "RESAMPLING",
        percent: pct,
        message: `Building ${tf} ${item.symbol} chart (Chart ${chartsDone}/${totalCharts})...`,
        currentPair: item.symbol,
        pairIndex: pairIdx + 1,
        totalPairs,
        currentTimeframe: tf,
        tfIndex: tfIdx + 1,
        totalTfs,
        chartsDone,
        totalCharts,
        candlesDownloaded: candles1m.length,
      });

      const mins = timeframeToMinutes(tf);
      let tfCandles = resampleCandlesFrom1m(candles1m, mins);
      // For multi-month / 1y-20y lookbacks on higher TFs (5m-15m), fetch native granularity from cache/Deriv/Yahoo
      if (!item.isOtc && params.lookbackDays >= 30 && mins >= 5) {
        const derivSym = toDerivForexSymbol(item.symbol);
        if (derivSym) {
          const deepCandles = await getCachedOrFetchForexCandles(botConfig.derivAppId, derivSym, mins * 60, params.lookbackDays);
          if (deepCandles.length > tfCandles.length) {
            tfCandles = deepCandles;
          }
        }
      }
      if (tfCandles.length < 45) continue;

      // Yield to event loop so UI/SSE stays responsive and never lags
      await new Promise((r) => setTimeout(r, 0));

      onProgress?.({
        phase: "BACKTESTING",
        percent: pct,
        message: `Scanning all ${allStratIds.length} strategies on ${tf} ${item.symbol} (${tfCandles.length} bars, Chart ${chartsDone}/${totalCharts})...`,
        currentPair: item.symbol,
        pairIndex: pairIdx + 1,
        totalPairs,
        currentTimeframe: tf,
        tfIndex: tfIdx + 1,
        totalTfs,
        chartsDone,
        totalCharts,
        candlesDownloaded: tfCandles.length,
      });

      const bt = runBinaryBacktest({
        candles: tfCandles,
        symbol: item.symbol,
        timeframe: tf,
        expiryCandles: 1,
        payoutPct: effectivePayout,
        startingBalance: 1000,
        stakeMode: "FIXED",
        fixedStakeUsd: params.stakeUsd,
        riskPct: 2,
        martingaleEnabled: false,
        martingaleMultiplier: 2.1,
        martingaleMaxSteps: 3,
        maxSingleStakeUsd: 25,
        executionMode: "OR_MODE",
        minConfidence: params.minConfidence,
        enabledStrategies: allStratIds,
      });

      for (const st of bt.strategyStats) {
        if (st.trades === 0) continue;
        const profitable =
          st.trades >= params.minTrades &&
          st.netPnlUsd > 0 &&
          st.winRatePct >= params.minWinRatePct;

        const stratMeta = ALL_BINARY_STRATEGIES.find((s) => s.id === st.strategyId);
        cells.push({
          symbol: item.symbol,
          payoutPct: effectivePayout,
          timeframe: tf,
          strategyId: st.strategyId,
          strategyName: stratMeta?.name || st.strategyId,
          trades: st.trades,
          wins: st.wins,
          losses: st.losses,
          winRatePct: Number(st.winRatePct.toFixed(1)),
          netPnlUsd: Number(st.netPnlUsd.toFixed(2)),
          expectancyUsd: Number((st.netPnlUsd / st.trades).toFixed(3)),
          maxDrawdownUsd: Number(bt.maxDrawdownPct.toFixed(2)),
          grade: gradeStrategy(st.winRatePct, st.trades),
          profitable,
        });

        pairTotal += 1;
        if (profitable) pairProfitable += 1;
        if (st.netPnlUsd > pairBestPnl) {
          pairBestPnl = st.netPnlUsd;
          pairBestTf = tf;
          pairBestStrat = st.strategyId;
          pairBestWr = st.winRatePct;
        }
      }
    }

    pairsScanned.push({
      symbol: item.symbol,
      payoutPct: effectivePayout,
      candles1mCount: candles1m.length,
      source,
      bestTimeframe: pairBestTf,
      bestStrategyId: pairBestStrat,
      bestWinRatePct: Number(pairBestWr.toFixed(1)),
      bestNetPnlUsd: Number((pairBestPnl === -Infinity ? 0 : pairBestPnl).toFixed(2)),
      profitableCombos: pairProfitable,
      totalCombos: pairTotal,
    });
  }

  const report: PoAutoScanReport = {
    scannedAt: Date.now(),
    isWeekend: weekend,
    weekendBlocked: false,
    minPayoutPct: params.minPayoutPct,
    includeOtc: params.includeOtc,
    lookbackDays: params.lookbackDays,
    timeframes: params.timeframes,
    minWinRatePct: params.minWinRatePct,
    minTrades: params.minTrades,
    totalPairs: pairsScanned.length,
    totalCharts: pairsScanned.filter((p) => p.candles1mCount >= 60).length * params.timeframes.length,
    totalRuns: cells.length,
    profitableCombosCount: cells.filter((c) => c.profitable).length,
    pairsScanned,
    cells,
  };

  await setSettingValue(tenantKey("po_auto_scan_report"), report);
  onProgress?.({
    phase: "DONE",
    percent: 100,
    message: `Scan complete: ${report.totalCharts} charts, ${report.totalRuns} strategy tests, ${report.profitableCombosCount} profitable combos.`,
    totalPairs,
    totalTfs,
    chartsDone: totalCharts,
    totalCharts,
  });
  return report;
}

export async function getLastPoAutoScanReport(): Promise<PoAutoScanReport | null> {
  return getSettingValue<PoAutoScanReport>(tenantKey("po_auto_scan_report"));
}

export async function applyAutoScanSelections(
  selections: Array<{ symbol: string; timeframe: BinaryTimeframe; strategyId: BinaryStrategyId }>,
  includeOtc: boolean
) {
  const bySymbol = new Map<string, Map<BinaryTimeframe, Set<BinaryStrategyId>>>();
  const allTfs = new Set<BinaryTimeframe>();

  for (const s of selections) {
    allTfs.add(s.timeframe);
    if (!bySymbol.has(s.symbol)) bySymbol.set(s.symbol, new Map());
    const tfMap = bySymbol.get(s.symbol)!;
    if (!tfMap.has(s.timeframe)) tfMap.set(s.timeframe, new Set());
    tfMap.get(s.timeframe)!.add(s.strategyId);
  }

  const symbolConfigs: SymbolBinaryConfig[] = [];
  bySymbol.forEach((tfMap, symbol) => {
    const timeframes = Array.from(tfMap.keys());
    const enabledSet = new Set<BinaryStrategyId>();
    const strategiesByTimeframe: Partial<Record<BinaryTimeframe, BinaryStrategyId[]>> = {};
    tfMap.forEach((strats, tf) => {
      const arr = Array.from(strats);
      strategiesByTimeframe[tf] = arr;
      arr.forEach((id) => enabledSet.add(id));
    });
    symbolConfigs.push({
      symbol,
      label: symbol.endsWith("_otc") ? `${symbol.replace(/_otc$/i, "")} (OTC)` : symbol,
      timeframes,
      enabledStrategies: Array.from(enabledSet),
      strategiesByTimeframe,
    });
  });

  if (symbolConfigs.length === 0) {
    throw new Error("No profitable (pair, timeframe, strategy) combinations selected.");
  }

  const first = symbolConfigs[0];
  return saveBinaryBotConfig({
    accountMode: "POCKET_OPTION",
    symbolConfigs,
    activeSymbol: first.symbol,
    activeTimeframe: first.timeframes[0] || "1m",
    allowedTimeframes: Array.from(allTfs),
    tradeMarketScope: includeOtc ? "ALL" : "FOREX",
  });
}
