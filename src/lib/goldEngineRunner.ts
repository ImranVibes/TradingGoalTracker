import {
  fetchFallbackGoldCandles,
  type GoldCandle,
} from "@/lib/ctrader";
import {
  analyzeGoldSignals,
  computeAutoScaledLots,
  getCurrentTradingSession,
  getGoldEngineState,
  getGoldPortalConfig,
  saveGoldEngineState,
  updateGoldEngineState,
} from "@/lib/goldEngine";
import {
  evaluateNewsLockout,
  fetchEconomicCalendar,
  fetchMacroMarketSnapshot,
  getNewsRestrictions,
} from "@/lib/goldNews";
import {
  buildEntryForensicEnv,
  buildLiveTradeForensics,
  buildStrategyPerformanceSummary,
  closeLocalDemoPosition,
  computeDemoAccountMetrics,
  diagnoseFallbackLiveTrade,
  diagnoseTradeForensics,
  getLocalDemoAccount,
  openLocalDemoMarketOrder,
  processLocalDemoTick,
  saveLocalDemoAccount,
} from "@/lib/goldDemoAccount";
import { notifyGoldError, notifyGoldTradeClosed, notifyGoldTradeOpened } from "@/lib/goldTelegram";
import { processTelegramSignalTick } from "@/lib/goldSignalTelegram";
import {
  amendBinanceGoldSLTP,
  BinanceGoldSnapshot,
  closeBinanceGoldPosition,
  getBinanceDailyRiskStats,
  getBinanceGoldSnapshot,
  getBinanceGoldTrades,
  getGoldBinanceConfig,
  placeBinanceGoldMarketOrder,
} from "@/lib/goldBinance";
import {
  amendMt5GoldSLTP,
  closeMt5GoldPosition,
  ensureMt5Connected,
  getGoldMt5Config,
  getMt5GoldSnapshot,
  getMt5GoldTrades,
  Mt5GoldSnapshot,
  placeMt5GoldMarketOrder,
} from "@/lib/goldMt5";
import {
  amendExnessGoldSLTP,
  closeExnessGoldPosition,
  getExnessGoldSnapshot,
  getExnessGoldTrades,
  getGoldExnessConfig,
  placeExnessGoldMarketOrder,
} from "@/lib/goldExness";
import { fetchGoldFeed, fetchSharedGoldFeed, getLastGoldFallbackMeta, getLastGoldFeedMeta } from "@/lib/goldFeed";
import { GOLD_ADMIN_ID, listGoldUsers } from "@/lib/goldUsers";
import { isGoldAdminId } from "@/lib/goldTenant";
import { reconcileBrokerPositions } from "@/lib/goldReconcile";
import { evaluateGoldGuards, currentSessionBucket, DEFAULT_GOLD_GUARDS } from "@/lib/goldGuards";
import type { GoldSignal } from "@/lib/goldEngine";
import {
  computeFeeAwareScalpLevels,
  computeSmartMaxSlDist,
  DEFAULT_SCALP_SETTINGS,
  detectBrokerCommissionPer001Lot,
  evaluateScalpingStrategies,
  SCALP_STRATEGY_IDS,
  type TradingStyleMode,
} from "@/lib/goldScalping";
import {
  acquireGoldLock,
  appendGoldAudit,
  consecutiveLosses,
  realizedPnlSince,
  releaseGoldLock,
  type Mt5Deal,
} from "@/lib/goldRisk";
import {
  clampSlDistanceInsideLiquidation,
  detectBinancePartialTpTriggered,
  evaluateDirectionalExposure,
  evaluateLiveCircuitBreaker,
} from "@/lib/goldRiskGuards";
import { checkPostCloseReentry } from "@/lib/goldReentryGuard";
import { getGoldDailySeasonalityReport } from "@/lib/goldSeasonality";
import { computeElite13ClosedTrailSl, isEliteAlgo13IntradayStrategy } from "@/lib/goldStructureTp";
import {
  computeBalanceRecoveryMode,
  computeProgressiveTrailDistance,
  computeRollingStrategyThrottle,
  detectOppositeFlowEarlyExit,
  detectWickedOutReentry,
} from "@/lib/goldSmartAlgo";

const htfCache: Record<string, { candles: GoldCandle[]; fetchedAt: number }> = {};
let exnessSyncConsecutiveFailures = 0;

function signalMaxAgeMs(tf: string): number {
  const minutes =
    tf === "1m" ? 1 : tf === "5m" ? 5 : tf === "15m" ? 15 : tf === "30m" ? 30 : tf === "1h" ? 60 : tf === "4h" ? 240 : 1440;
  return Math.max(10 * 60 * 1000, minutes * 60 * 1000 * 2.5);
}


async function getCachedHtfCandles(tf: "1h" | "4h" | "1d", ttlMs: number): Promise<GoldCandle[]> {
  const entry = htfCache[tf];
  if (entry && Date.now() - entry.fetchedAt < ttlMs) {
    return entry.candles;
  }
  // HTF context must come from the same feed as the entry timeframe (broker first),
  // without overwriting lastFeedMeta for the primary trading timeframe.
  const feed = await fetchSharedGoldFeed(tf, 120);
  const candles = feed.candles;
  if (candles.length > 0) {
    htfCache[tf] = { candles, fetchedAt: Date.now() };
  }
  return candles;
}

function describeWorkerError(err: any): string {
  const message = err?.message || "Unknown worker error";
  const cause = err?.cause;
  const detail = cause?.code || cause?.errno || cause?.message || err?.code;
  if (detail && !String(message).includes(String(detail))) {
    return `${message} (${detail})`;
  }
  return message;
}

const g = globalThis as unknown as {
  __goldCycleInFlight?: Promise<any> | null;
  __goldCycleInFlightByUser?: Map<string, Promise<any>>;
  __goldBgWorkerStarted?: boolean;
  __goldLastCycleResult?: { result: any; finishedAt: number } | null;
  __goldLastCycleByUser?: Map<string, { result: any; finishedAt: number }>;
  __goldBgWorkerStats?: {
    running: boolean;
    startedAt: number;
    lastRunAt: number | null;
    cyclesCount: number;
    lastError: string | null;
  };
};

if (!g.__goldCycleInFlightByUser) g.__goldCycleInFlightByUser = new Map();
if (!g.__goldLastCycleByUser) g.__goldLastCycleByUser = new Map();

/** The most recent engine cycle result, cached for read-only polling (GET must never run a cycle). */
export function getLastGoldCycleResult(userId = GOLD_ADMIN_ID): { result: any; finishedAt: number } | null {
  return g.__goldLastCycleByUser?.get(userId) || (isGoldAdminId(userId) ? g.__goldLastCycleResult || null : null);
}

/** A failed stop amend or close must never vanish silently: a silent failure in trading costs money. */
function logBrokerFailure(action: string, err: any, ctx?: Record<string, unknown>): void {
  const msg = err?.message || String(err || "unknown error");
  console.error(`[GoldWorker] ${action} failed: ${msg}`, ctx && Object.keys(ctx).length > 0 ? JSON.stringify(ctx) : "");
}

export function getGoldBackgroundWorkerStatus() {
  return (
    g.__goldBgWorkerStats || {
      running: false,
      startedAt: 0,
      lastRunAt: null,
      cyclesCount: 0,
      lastError: null,
    }
  );
}

export function startGoldBackgroundWorker() {
  if (g.__goldBgWorkerStarted) return;
  g.__goldBgWorkerStarted = true;
  g.__goldBgWorkerStats = {
    running: true,
    startedAt: Date.now(),
    lastRunAt: null,
    cyclesCount: 0,
    lastError: null,
  };

  let tickInFlight = false;
  const runTick = async () => {
    if (tickInFlight || g.__goldCycleInFlight) {
      // Previous tick still running — skip without double-counting or duplicate alerts
      return;
    }
    tickInFlight = true;
    try {
      await runGoldEngineCycle(undefined, GOLD_ADMIN_ID);

      // Run active non-admin Gold users against the shared market feed (isolated per user)
      const allUsers = await listGoldUsers().catch(() => []);
      for (const u of allUsers) {
        if (u.id === GOLD_ADMIN_ID || u.status !== "ACTIVE") continue;
        try {
          const uCfg = await getGoldPortalConfig(u.id);
          if (uCfg.mode !== "OFF") {
            await runGoldEngineCycle(undefined, u.id);
          }
        } catch (uErr: any) {
          console.error(`[GoldWorker] User ${u.id} cycle failed:`, describeWorkerError(uErr));
        }
      }

      if (g.__goldBgWorkerStats) {
        g.__goldBgWorkerStats.lastRunAt = Date.now();
        g.__goldBgWorkerStats.cyclesCount += 1;
        g.__goldBgWorkerStats.lastError = null;
      }
    } catch (err: any) {
      const reason = describeWorkerError(err);
      console.error("[GoldWorker] Background cycle failed:", reason, err?.cause || "");
      if (g.__goldBgWorkerStats) {
        g.__goldBgWorkerStats.lastRunAt = Date.now();
        g.__goldBgWorkerStats.lastError = reason;
      }
      void notifyGoldError({
        accountMode: "24/7 Cloud Worker",
        action: "Background Cycle",
        error: reason,
      });
    } finally {
      tickInFlight = false;
    }
  };

  // Initial warm-up run after 4s, then every 15s 24/7
  setTimeout(() => void runTick(), 4000);
  const timer = setInterval(() => void runTick(), 15_000);
  if (typeof (timer as any).unref === "function") {
    (timer as any).unref();
  }
}

export async function runGoldEngineCycle(timeframeOverride?: string, userId = GOLD_ADMIN_ID) {
  const existingFlight = g.__goldCycleInFlightByUser!.get(userId);
  if (existingFlight) {
    return existingFlight;
  }
  const isAdminUser = isGoldAdminId(userId);
  const tgError = (p: Parameters<typeof notifyGoldError>[0]) => (isAdminUser ? notifyGoldError(p) : Promise.resolve(false));
  const tgOpened = (p: Parameters<typeof notifyGoldTradeOpened>[0]) => (isAdminUser ? notifyGoldTradeOpened(p) : Promise.resolve(false));
  const tgClosed = (p: Parameters<typeof notifyGoldTradeClosed>[0]) => (isAdminUser ? notifyGoldTradeClosed(p) : Promise.resolve(false));

  let cycleTimedOut = false;
  const cycleStartedAt = Date.now();
  let cachedLiveDeals: any[] | null = null;
  let cachedLiveDealsBroker: "exness" | "mt5" | null = null;
  const exec = (async () => {
    const config = await getGoldPortalConfig(userId);
    const state = await getGoldEngineState(userId);
    const timeframe = (timeframeOverride || config.timeframe) as
      | "1m"
      | "5m"
      | "15m"
      | "30m"
      | "1h"
      | "4h"
      | "1d";

    const [binanceCfg, exnessCfg, mt5Cfg] = await Promise.all([
      isAdminUser ? getGoldBinanceConfig() : Promise.resolve(null),
      getGoldExnessConfig(userId),
      isAdminUser ? getGoldMt5Config(userId) : Promise.resolve(null),
    ]);

    let binanceSnap: BinanceGoldSnapshot | null = null;
    let exnessSnap: Mt5GoldSnapshot | null = null;
    let mt5Snap: Mt5GoldSnapshot | null = null;
    let candles: GoldCandle[] = [];

    if (exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId) {
      const gSync = globalThis as unknown as { __exnessSyncFailCountByUser?: Map<string, number> };
      if (!gSync.__exnessSyncFailCountByUser) gSync.__exnessSyncFailCountByUser = new Map();
      try {
        exnessSnap = await getExnessGoldSnapshot(exnessCfg);
        gSync.__exnessSyncFailCountByUser.set(userId, 0);
      } catch (err: any) {
        const nextFails = (gSync.__exnessSyncFailCountByUser.get(userId) || 0) + 1;
        gSync.__exnessSyncFailCountByUser.set(userId, nextFails);
        const msg = err?.message || "Failed to fetch Exness snapshot";
        const isTransient = msg.includes("503") || msg.includes("429") || msg.includes("RATE_LIMIT");
        if (!isTransient || nextFails >= 3) {
          void tgError({
            accountMode: exnessCfg.isDemo ? `${exnessCfg.label} (Exness Demo)` : exnessCfg.label,
            action: "Account Sync (Exness API)",
            error: msg,
          });
        } else {
          logBrokerFailure("Account Sync (Exness API transient)", err);
        }
      }
    }

    if (mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server) {
      const gMt5 = globalThis as unknown as { __mt5SyncFailCountByUser?: Map<string, number> };
      if (!gMt5.__mt5SyncFailCountByUser) gMt5.__mt5SyncFailCountByUser = new Map();
      try {
        await ensureMt5Connected(mt5Cfg).catch((err) => logBrokerFailure("MT5 reconnect", err));
        mt5Snap = await getMt5GoldSnapshot(mt5Cfg);
        gMt5.__mt5SyncFailCountByUser.set(userId, 0);
      } catch (err: any) {
        const nextFails = (gMt5.__mt5SyncFailCountByUser.get(userId) || 0) + 1;
        gMt5.__mt5SyncFailCountByUser.set(userId, nextFails);
        const msg = err?.message || "Failed to fetch MT5 snapshot";
        const isTransient = msg.includes("503") || msg.includes("not connected") || msg.includes("timeout");
        if (!isTransient || nextFails >= 3) {
          void tgError({
            accountMode: mt5Cfg.isDemo ? `${mt5Cfg.label} (MT5 Demo)` : mt5Cfg.label,
            action: "Account Sync (MT5)",
            error: msg,
          });
        } else {
          logBrokerFailure("Account Sync (MT5 transient)", err);
        }
      }
    }

    // Do not fail over from an enabled Exness account to MT5 on a 1-cycle Exness blip
    const exnessPrimaryEnabled = Boolean(exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId);
    const activeBrokerSnap = exnessPrimaryEnabled ? exnessSnap : mt5Snap;

    // Broker is the source of truth: adopt orphans, drop ghosts while preserving metadata.
    if (activeBrokerSnap) {
      const brokerPositions = (activeBrokerSnap.positions || []).map((p: any) => ({
        positionId: p.positionId,
        symbol: String(p.symbol || ""),
        side: String(p.side || ""),
        lots: Number(p.lots || 0),
        entryPrice: Number(p.entryPrice || 0),
        stopLoss: p.stopLoss ?? null,
        takeProfit: p.takeProfit ?? null,
        unrealizedPnl: Number(p.unrealizedPnl || 0),
        openTime: p.openTime,
        strategy: p.strategy,
      }));
      const reconciled = reconcileBrokerPositions(state.lastLivePositions || [], brokerPositions);
      if (reconciled.changed) {
        const prefix = exnessPrimaryEnabled ? "exn" : "mt5";
        const prevMap = new Map((state.lastLivePositions || []).map((x) => [x.id, x]));
        state.lastLivePositions = brokerPositions.map((p) => {
          const id = `${prefix}_${p.positionId}`;
          const prev = prevMap.get(id);
          return {
            id,
            side: (p.side === "BUY" ? "BUY" : "SELL") as "BUY" | "SELL",
            entryPrice: p.entryPrice,
            stopLoss: p.stopLoss ?? prev?.stopLoss,
            takeProfit: p.takeProfit ?? prev?.takeProfit,
            strategy: prev?.strategy || p.strategy || "Adopted",
            entryTime: prev?.entryTime || p.openTime || Date.now(),
            mfeR: prev?.mfeR ?? 0,
            maeR: prev?.maeR ?? 0,
          };
        });
        for (const note of reconciled.notes) {
          state.auditLog.unshift({
            id: `recon_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            timestamp: Date.now(),
            type: "RISK_GUARD",
            message: note,
          });
        }
        await saveGoldEngineState(state, userId);
      }
    }

    if (!activeBrokerSnap && binanceCfg?.enabled && binanceCfg.apiKey) {
      try {
        binanceSnap = await getBinanceGoldSnapshot(binanceCfg);
      } catch (err: any) {
        void tgError({
          accountMode: binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label,
          action: "Account Sync (XAUUSDT)",
          error: err?.message || "Failed to fetch Binance snapshot",
        });
      }
    }

    let cycleFallbackSource: string | null = null;
    const [fallbackCandles, h1Candles, h4Candles, d1Candles, cal, macro, newsRestrictions, localDemo, seasonality] =
      await Promise.all([
        candles.length === 0
          ? fetchSharedGoldFeed(timeframe, 240).then((f) => {
              if (f.source === "YAHOO_GOLD" || f.source === "BINANCE_XAUUSDT") {
                cycleFallbackSource = f.source;
              }
              return f.candles;
            })
          : Promise.resolve([]),
        getCachedHtfCandles("1h", 60 * 1000),
        getCachedHtfCandles("4h", 3 * 60 * 1000),
        getCachedHtfCandles("1d", 10 * 60 * 1000),
        fetchEconomicCalendar(),
        fetchMacroMarketSnapshot(),
        getNewsRestrictions(userId),
        getLocalDemoAccount(userId),
        config.dayOfWeekBiasEnabled !== false ? getGoldDailySeasonalityReport().catch(() => null) : Promise.resolve(null),
      ]);

    if (candles.length === 0) {
      candles = fallbackCandles;
    }

    const brokerPrice = activeBrokerSnap?.spot?.mid || binanceSnap?.spot?.mid;
    if (!brokerPrice && candles.length === 0) {
      // Never tick demo SL/TP or auto-trade on a synthetic fallback price.
      console.warn("[GoldWorker] No gold price source available this cycle â€” skipping analysis and demo tick");
      void tgError({
        accountMode: "24/7 Cloud Worker",
        action: "Market Data",
        error: "No gold price feed available â€” cycle skipped (Binance XAUUSDT and all broker feeds are unreachable)",
      });
      return {
        success: false,
        error: "No gold price feed available (Binance XAUUSDT and all broker feeds are unreachable)",
        config,
      };
    }

    const livePrice = brokerPrice || candles[candles.length - 1]?.close || 2650;
    const isExnessLive = Boolean(exnessCfg?.enabled && exnessSnap);
    const isMt5Live = !isExnessLive && Boolean(mt5Cfg?.enabled && mt5Snap);
    const isSpotBrokerLive = isExnessLive || isMt5Live;
    const isBinanceLive = !isSpotBrokerLive && Boolean(binanceCfg?.enabled && binanceSnap);

    // Always process Local Demo ticks (SL / TP1 / TP2 / TP3 / Break-Even / Trailing)
    const demoPreMetrics = computeDemoAccountMetrics(localDemo, livePrice);
    const equity = isSpotBrokerLive
      ? activeBrokerSnap!.equity
      : isBinanceLive
      ? binanceSnap!.equity
      : demoPreMetrics.equity;

    const analysis = analyzeGoldSignals({
      candles,
      h1Candles,
      h4Candles,
      d1Candles,
      macro,
      weekdayStats: seasonality?.weekdays || null,
      config: { ...config, timeframe },
      equity,
      currentPrice: livePrice,
    });

    // Multi-Timeframe Autonomous Evaluation across all enabledTimeframes
    const enabledTfs =
      config.enabledTimeframes && config.enabledTimeframes.length > 0
        ? config.enabledTimeframes
        : [timeframe];
    const extraTfs = enabledTfs.filter((tf) => tf !== timeframe);
    let combinedSignals: GoldSignal[] = analysis.signals.map((s) => ({
      ...s,
      id: `${s.id}_${timeframe}`,
      style: "INTRADAY",
    }));
    if (extraTfs.length > 0) {
      const extraResults = await Promise.all(
        extraTfs.map(async (etf) => {
          try {
            const ec = (await fetchSharedGoldFeed(etf, 240)).candles;
            if (ec.length < 55) return [];
            const ea = analyzeGoldSignals({
              candles: ec,
              h1Candles,
              h4Candles,
              d1Candles,
              macro,
              weekdayStats: seasonality?.weekdays || null,
              config: { ...config, timeframe: etf },
              equity,
              currentPrice: livePrice,
            });
            return ea.signals.map((s) => ({
              ...s,
              id: `${s.id}_${etf}`,
              style: "INTRADAY" as "INTRADAY" | "SCALPING",
            }));
          } catch (err) {
            logBrokerFailure(`Extra-timeframe analysis (${etf})`, err);
            return [];
          }
        })
      );
      for (const arr of extraResults) combinedSignals.push(...arr);
      combinedSignals.sort((a, b) => b.confidence - a.confidence);
    }

    // Resolve Trading Style (INTRADAY | SCALPING | BOTH) with optional Auto Session Switch
    const scalpCfg = { ...DEFAULT_SCALP_SETTINGS, ...(config.scalpSettings || {}) };
    const effectiveStyle: TradingStyleMode = config.autoSessionSwitch
      ? analysis.overview.session === "ASIAN" || analysis.overview.adx < 18
        ? "SCALPING"
        : config.tradingStyle === "SCALPING"
          ? "SCALPING"
          : "BOTH"
      : config.tradingStyle || "INTRADAY";

    // Auto-detect broker commission per 0.01 lot from recent closed broker trades
    const detectedCommission = scalpCfg.commissionPer001Lot;
    const liveSpread = activeBrokerSnap?.spot?.spread ?? null;

    // Apply Max-SL Cap to ALL Intraday signals (protects both small and large accounts from runaway stops)
    const hardIntradayCap = Number(config.intradayMaxSlUsd ?? config.maxRiskPerTradeUsd ?? 8);
    if (hardIntradayCap > 0) {
      combinedSignals = combinedSignals.map((sig) => {
        if (sig.status !== "ACTIVE") return sig;
        if (sig.slDistance <= hardIntradayCap) return sig;
        const dir = sig.side === "BUY" ? 1 : -1;
        const scale = hardIntradayCap / sig.slDistance;
        const newSl = Number((sig.entryPrice - dir * hardIntradayCap).toFixed(2));
        const newTp1 = Number((sig.entryPrice + dir * Math.abs(sig.tp1 - sig.entryPrice) * scale).toFixed(2));
        const newTp2 = Number((sig.entryPrice + dir * Math.abs(sig.tp2 - sig.entryPrice) * scale).toFixed(2));
        const newTp3 = Number((sig.entryPrice + dir * Math.abs(sig.tp3 - sig.entryPrice) * scale).toFixed(2));
        return {
          ...sig,
          stopLoss: newSl,
          tp1: newTp1,
          tp2: newTp2,
          tp3: newTp3,
          takeProfit: newTp2,
          slDistance: Number(hardIntradayCap.toFixed(2)),
          tpDistance: Number(Math.abs(newTp2 - sig.entryPrice).toFixed(2)),
          estimatedRiskUsd: Number((hardIntradayCap * 100 * sig.suggestedLots).toFixed(2)),
        };
      });
    }

    // Evaluate Dedicated Gold Scalping Strategies when SCALPING or BOTH
    let latestScalpSignals: GoldSignal[] = [];
    if (effectiveStyle === "SCALPING" || effectiveStyle === "BOTH") {
      const m5ForTrendRaw = timeframe === "5m" ? candles : (await fetchSharedGoldFeed("5m", 100)).candles;
      const m5ForTrend = m5ForTrendRaw.length > 2 ? m5ForTrendRaw.slice(0, -1) : m5ForTrendRaw;
      const m15Raw = timeframe === "15m" ? candles : (await fetchSharedGoldFeed("15m", 120)).candles;
      const m15Closed = m15Raw.length > 2 ? m15Raw.slice(0, -1) : m15Raw;
      const h1Raw = (await fetchSharedGoldFeed("1h", 120)).candles;
      const h1Closed = h1Raw.length > 2 ? h1Raw.slice(0, -1) : h1Raw;
      const h4Raw = (await fetchSharedGoldFeed("4h", 100)).candles;
      const h4Closed = h4Raw.length > 2 ? h4Raw.slice(0, -1) : h4Raw;
      const scalpSignals: GoldSignal[] = [];
      for (const stf of scalpCfg.timeframes) {
        try {
          const scRaw = stf === timeframe ? candles : (await fetchSharedGoldFeed(stf, 120)).candles;
          // Exclude the forming, unclosed candle so scalping strategies never repaint mid-bar.
          const sc = scRaw.length > 1 ? scRaw.slice(0, -1) : scRaw;
          if (sc.length < 55) continue;
          const scalpAtrSlice = sc.slice(-15);
          let scalpTrSum = 0;
          for (let k = 1; k < scalpAtrSlice.length; k++) {
            const cCur = scalpAtrSlice[k];
            const cPrev = scalpAtrSlice[k - 1];
            scalpTrSum += Math.max(cCur.high - cCur.low, Math.abs(cCur.high - cPrev.close), Math.abs(cCur.low - cPrev.close));
          }
          const scalpAtr = scalpAtrSlice.length > 1 ? scalpTrSum / (scalpAtrSlice.length - 1) : analysis.overview.atr;
          const closedBarTime = sc[sc.length - 1]?.time || 0;
          const tfScalpOverrides = (config.strategiesByTimeframe?.[stf] || []).filter((id) =>
            id.startsWith("SCALP_")
          );
          const effectiveScalpCfg =
            tfScalpOverrides.length > 0
              ? { ...scalpCfg, enabledStrategies: tfScalpOverrides }
              : scalpCfg;
          const candidates = evaluateScalpingStrategies({
            candles: sc,
            m5Candles: m5ForTrend,
            m15Candles: m15Closed,
            h1Candles: h1Closed,
            h4Candles: h4Closed,
            atr: scalpAtr > 0 ? scalpAtr : analysis.overview.atr,
            adx: analysis.overview.adx,
            vwap: analysis.overview.vwap,
            session: analysis.overview.session === "NY_OVERLAP" ? "NY_OVERLAP" : analysis.overview.session === "LONDON" ? "LONDON" : analysis.overview.session === "NEW_YORK" ? "NEW_YORK" : "ASIAN",
            scalpSettings: effectiveScalpCfg,
            equityUsd: equity,
            spreadUsd: liveSpread,
          });
          for (const cand of candidates) {
            const lots = 0.01;
            const feeLevels = computeFeeAwareScalpLevels({
              side: cand.side,
              entryPrice: livePrice,
              lots,
              spreadUsd: liveSpread,
              commissionPer001Lot: detectedCommission,
              beExtraProfitUsd: scalpCfg.beExtraProfitUsd,
            });
            const dir = cand.side === "BUY" ? 1 : -1;
            const tp1Raw = Number((livePrice + dir * cand.tp1Dist).toFixed(2));
            const tp1 =
              cand.side === "BUY"
                ? Math.max(tp1Raw, feeLevels.minTp1Price)
                : Math.min(tp1Raw, feeLevels.minTp1Price);
            const tp2 = Number((livePrice + dir * Math.max(cand.tp2Dist, Math.abs(tp1 - livePrice) + 0.8)).toFixed(2));
            const tp3 = Number((livePrice + dir * Math.max(cand.tp3Dist, Math.abs(tp2 - livePrice) + 1.0)).toFixed(2));
            const sl = Number((livePrice - dir * cand.slDist).toFixed(2));
            scalpSignals.push({
              id: `${cand.strategyId}_${stf}_${closedBarTime}_${cand.side}`,
              strategy: cand.strategyId,
              strategyLabel: `${cand.strategyLabel} (Scalp)`,
              side: cand.side,
              timeframe: stf,
              confidence: cand.confidence,
              confirmation: "CONFIRMED",
              entryPrice: Number(livePrice.toFixed(2)),
              stopLoss: sl,
              takeProfit: tp2,
              tp1,
              tp2,
              tp3,
              slDistance: Number(cand.slDist.toFixed(2)),
              tpDistance: Number(Math.abs(tp2 - livePrice).toFixed(2)),
              rrRatio: Number((Math.abs(tp2 - livePrice) / Math.max(0.5, cand.slDist)).toFixed(2)),
              suggestedLots: lots,
              estimatedRiskUsd: Number((cand.slDist * 100 * lots).toFixed(2)),
              marketDirection: analysis.overview.h1,
              marketCondition: analysis.overview.condition,
              reason: `${cand.reason} (Fee-cleared BE+: $${feeLevels.netPositiveBePrice})`,
              timestamp: Date.now(),
              status: "ACTIVE",
              style: "SCALPING",
            });
          }
        } catch {}
      }
      latestScalpSignals = scalpSignals;
      if (effectiveStyle === "SCALPING") {
        // Keep MONITOR_ONLY pulse if no scalp fired, otherwise use scalpSignals
        combinedSignals =
          scalpSignals.length > 0
            ? scalpSignals
            : combinedSignals.filter((s) => s.status === "MONITOR_ONLY");
      } else if (effectiveStyle === "BOTH") {
        combinedSignals = [...scalpSignals, ...combinedSignals].sort(
          (a, b) => b.confidence - a.confidence
        );
      }
    }

    const rawNewsLockout = evaluateNewsLockout(cal.events, newsRestrictions);
    if (newsRestrictions.enabled && cal.error && cal.events.length === 0) {
      console.warn(`[GoldWorker] Economic calendar unavailable (${cal.error}) — failing open so live trading is not bricked`);
    }
    const newsLockout = rawNewsLockout;

    // Tick local demo open positions & pending orders
    const prevClosedCount = localDemo.closedTrades.length;
    const tickRes = processLocalDemoTick(localDemo, livePrice, analysis.overview.atr, {
      autoBreakeven: config.autoBreakeven,
      autoTrailingStop: config.autoTrailingStop,
      progressiveTrailing: config.progressiveTrailingEnabled !== false,
      partialTp1Pct: config.partialTpEnabled === false ? 0 : config.partialTp1Pct ?? 30,
      partialTp2Pct: config.partialTpEnabled === false ? 0 : config.partialTp2Pct ?? 30,
    });
    const newlyClosedCount = localDemo.closedTrades.length - prevClosedCount;
    if (newlyClosedCount > 0) {
      const mAfter = computeDemoAccountMetrics(localDemo, livePrice);
      for (const ct of localDemo.closedTrades.slice(0, newlyClosedCount)) {
        if (ct.netPnl < 0 && String(ct.exitReason || "").toLowerCase().includes("stop loss")) {
          state.lastStoppedOutContext = {
            side: ct.side,
            stopLoss: ct.exitPrice,
            entryPrice: ct.entryPrice,
            slDistance: Math.max(1.0, Math.abs(ct.entryPrice - ct.exitPrice)),
            tpDistance: Math.max(2.0, Math.abs(ct.entryPrice - ct.exitPrice) * 2.0),
            strategyLabel: ct.strategy || "Smart Re-Entry",
            stoppedAtMs: Date.now(),
            reentered: false,
          };
        }
        const roiPct = mAfter.balance > 0 ? (ct.netPnl / Math.max(1, mAfter.balance - ct.netPnl)) * 100 : 0;
        void tgClosed({
          accountMode: "Local Demo",
          side: ct.side,
          lots: ct.lots,
          entryPrice: ct.entryPrice,
          exitPrice: ct.exitPrice,
          netPnl: ct.netPnl,
          roiPct,
          balance: mAfter.balance,
          equity: mAfter.equity,
          strategy: ct.strategy,
          exitReason: ct.exitReason,
        });
      }
      // Remember the NEWEST closed position (TP or SL) for the re-entry guard.
      const newestClose = localDemo.closedTrades[0];
      if (newestClose) {
        state.lastClosedPosition = {
          side: newestClose.side,
          entryPrice: newestClose.entryPrice,
          exitPrice: newestClose.exitPrice,
          closedAt: Date.now(),
          reason: String(newestClose.exitReason || "").toLowerCase().includes("stop loss") ? "SL" : "TP",
          strategy: newestClose.strategy || "Unknown",
        };
      }
    }
    for (const ev of tickRes.events) {
      state.auditLog.unshift({
        id: `demo_${Date.now()}_${Math.random()}`,
        timestamp: Date.now(),
        type: "SLTP_MANAGE",
        message: `[Local Demo] ${ev}`,
      });
    }

    if (analysis.conflictSummary) {
      const lastAudit = state.auditLog[0];
      if (!lastAudit || lastAudit.message !== analysis.conflictSummary) {
        state.auditLog.unshift({
          id: `cfl_${Date.now()}`,
          timestamp: Date.now(),
          type: "CONFLICT",
          message: analysis.conflictSummary,
        });
      }
    }

    let secondaryTgAnalysis: ReturnType<typeof analyzeGoldSignals> | null =
      combinedSignals.length > analysis.signals.length
        ? { ...analysis, signals: combinedSignals }
        : null;
    if (!secondaryTgAnalysis) {
      const compTf = timeframe === "15m" ? "5m" : "15m";
      try {
        const compCandles = (await fetchGoldFeed(compTf, 240)).candles;
        if (compCandles.length >= 55) {
          secondaryTgAnalysis = analyzeGoldSignals({
            candles: compCandles,
            h1Candles,
            h4Candles,
            d1Candles,
            macro,
            weekdayStats: seasonality?.weekdays || null,
            config: { ...config, timeframe: compTf },
            equity,
            currentPrice: livePrice,
          });
        }
      } catch (err) {
        logBrokerFailure(`Secondary ${compTf} analysis`, err);
      }
    }

    if (isAdminUser && config.mode !== "OFF") {
      const preferredTgSignal = combinedSignals.find((s) => s.status === "ACTIVE") || null;
      await processTelegramSignalTick({
        livePrice,
        candles,
        analysis,
        secondaryAnalysis: secondaryTgAnalysis,
        scalpSignals: latestScalpSignals,
        newsLocked: Boolean(newsLockout.isLocked),
        botAutoBreakeven: config.autoBreakeven,
        botAutoTrailingStop: config.autoTrailingStop,
        preferredSignal: preferredTgSignal,
        botTradingStyle: effectiveStyle,
      }).catch((err) => {
        console.error("[goldSignalTelegram] tick error:", err?.message || err);
      });
    }

    let autoActionMsg: string | null = null;
    const now = Date.now();
    // Expire stale wicked-out reentry context cleanly after 20 minutes
    if (state.lastStoppedOutContext && now - state.lastStoppedOutContext.stoppedAtMs > 20 * 60_000) {
      state.lastStoppedOutContext = null;
    }

    // Live position protection (tracking, BE, trailing, opposite-flow exit) runs whenever positions exist,
    // even if mode is SEMI_AUTO / SIGNALS_ONLY / OFF, so pausing new entries never leaves trades unprotected.
    {
      // Track live Exness/MT5 & Binance position closes & MFE/MAE (for Forensics, Wicked-Out Re-Entry & Rolling Auto-Throttle)
      if (isSpotBrokerLive || isBinanceLive) {
        const prevLiveList = state.lastLivePositions || [];
        const journal = state.liveTradeJournal || [];
        const curLiveList =
          isSpotBrokerLive && activeBrokerSnap
            ? activeBrokerSnap.positions.map((p) => {
                const id = `${isExnessLive ? "exn" : "mt5"}_${p.positionId}`;
                const prev = prevLiveList.find((x) => x.id === id);
                const jEntry =
                  journal.find((j) => j.ticket && Number(j.ticket) === Number(p.positionId)) ||
                  journal.find(
                    (j) =>
                      j.side === p.side &&
                      Math.abs(j.entryPrice - p.entryPrice) <= 3.5 &&
                      now - j.entryTime < 7 * 24 * 3600_000
                  );
                const slRef = p.stopLoss || prev?.stopLoss || jEntry?.origSl;
                const slDist = slRef ? Math.abs(p.entryPrice - slRef) : 0;
                const rNow =
                  slDist > 0.1
                    ? (p.side === "BUY" ? livePrice - p.entryPrice : p.entryPrice - livePrice) / slDist
                    : 0;
                const mfeR = Number(Math.max(prev?.mfeR ?? jEntry?.mfeR ?? 0, rNow, 0).toFixed(2));
                const maeR = Number(Math.max(prev?.maeR ?? jEntry?.maeR ?? 0, -rNow, 0).toFixed(2));
                if (jEntry) {
                  jEntry.mfeR = mfeR;
                  jEntry.maeR = maeR;
                  if (p.stopLoss && !jEntry.origSl) jEntry.origSl = p.stopLoss;
                }
                return {
                  id,
                  side: p.side,
                  entryPrice: p.entryPrice,
                  stopLoss: p.stopLoss,
                  takeProfit: p.takeProfit,
                  strategy:
                    jEntry?.strategy ||
                    state.signals.find((s) => s.status === "EXECUTED" && s.side === p.side)?.strategyLabel ||
                    p.strategy,
                  entryTime: prev?.entryTime || jEntry?.entryTime || now,
                  mfeR,
                  maeR,
                };
              })
            : isBinanceLive && binanceSnap
            ? binanceSnap.positions.map((p) => {
                const id = `bn_${p.symbol}_${p.side}`;
                const prev = prevLiveList.find((x) => x.id === id);
                const jEntry = journal.find(
                  (j) => j.side === p.side && Math.abs(j.entryPrice - p.entryPrice) <= 3.5 && now - j.entryTime < 24 * 3600_000
                );
                const slRef = p.stopLoss || prev?.stopLoss || jEntry?.origSl;
                const slDist = slRef ? Math.abs(p.entryPrice - slRef) : 0;
                const rNow =
                  slDist > 0.1
                    ? (p.side === "BUY" ? livePrice - p.entryPrice : p.entryPrice - livePrice) / slDist
                    : 0;
                const mfeR = Number(Math.max(prev?.mfeR ?? jEntry?.mfeR ?? 0, rNow, 0).toFixed(2));
                const maeR = Number(Math.max(prev?.maeR ?? jEntry?.maeR ?? 0, -rNow, 0).toFixed(2));
                if (jEntry) {
                  jEntry.mfeR = mfeR;
                  jEntry.maeR = maeR;
                  if (p.stopLoss && !jEntry.origSl) jEntry.origSl = p.stopLoss;
                }
                return {
                  id,
                  side: p.side,
                  entryPrice: p.entryPrice,
                  stopLoss: p.stopLoss,
                  takeProfit: p.takeProfit,
                  strategy:
                    jEntry?.strategy ||
                    state.signals.find((s) => s.status === "EXECUTED" && s.side === p.side)?.strategyLabel ||
                    p.strategy,
                  entryTime: prev?.entryTime || jEntry?.entryTime || now,
                  mfeR,
                  maeR,
                };
              })
            : [];

        const curIds = new Set(curLiveList.map((p) => p.id));
        const closedPositions = prevLiveList.filter((p) => !curIds.has(p.id));
        // Read the broker's real closed-deal numbers instead of estimating from the live price:
        // the stop may have filled minutes before this poll, at a very different price.
        let brokerDeals: any[] | null = null;
        if (isSpotBrokerLive && closedPositions.length > 0) {
          brokerDeals = (
            isExnessLive && exnessCfg
              ? await getExnessGoldTrades(exnessCfg, 2).catch((err) => {
                  logBrokerFailure("[Broker] Closed-deal history for journal", err);
                  return [];
                })
              : mt5Cfg
              ? await getMt5GoldTrades(mt5Cfg, 2).catch((err) => {
                  logBrokerFailure("[Broker] Closed-deal history for journal", err);
                  return [];
                })
              : []
          ) as any[];
        }
        for (const prevPos of closedPositions) {
          const posIdNum = Number(String(prevPos.id).split("_").pop());
          const realDeal = (brokerDeals || []).find(
            (d) => Number(d?.positionId) === posIdNum && (!d?.side || d.side === prevPos.side)
          );
          const estPnl = (prevPos.side === "BUY" ? livePrice - prevPos.entryPrice : prevPos.entryPrice - livePrice) * 100 * 0.01;
          const netPnl =
            realDeal && realDeal.netPnl !== undefined && Number.isFinite(Number(realDeal.netPnl))
              ? Number(realDeal.netPnl)
              : Number(estPnl.toFixed(2));
          const exitPx = Number(realDeal?.exitPrice || 0) || Number(livePrice.toFixed(2));
          const liveTrades = state.liveStrategyTrades || [];
          liveTrades.unshift({ strategy: prevPos.strategy, netPnl });
          state.liveStrategyTrades = liveTrades.slice(0, 60);

            // Remember EVERY closed live position (TP or SL) so the same side is
            // not instantly re-entered around the level we just exited.
            state.lastClosedPosition = {
              side: prevPos.side,
              entryPrice: prevPos.entryPrice,
              exitPrice: exitPx,
              closedAt: now,
              reason: netPnl >= 0 ? "TP" : "SL",
              strategy: prevPos.strategy,
            };

            if (netPnl < 0 && prevPos.stopLoss) {
              const slDist = Math.max(1.0, Math.abs(prevPos.entryPrice - prevPos.stopLoss));
              state.lastStoppedOutContext = {
                side: prevPos.side,
                stopLoss: prevPos.stopLoss,
                entryPrice: prevPos.entryPrice,
                slDistance: slDist,
                tpDistance: Math.max(2.0, slDist * 2.0),
                strategyLabel: prevPos.strategy,
                stoppedAtMs: now,
                reentered: false,
              };
            }
          }
        state.lastLivePositions = curLiveList;
      }

      if (isBinanceLive && binanceSnap && binanceCfg) {
        if (binanceSnap.positions.length === 0) {
          state.binancePartialTracker = null;
        }
        for (const pos of binanceSnap.positions) {
          if (!pos.stopLoss || !livePrice) continue;
          // Auto-rescue SL if it is worse than (or within $1 of) Isolated Liquidation Price
          if (pos.liquidationPrice && pos.liquidationPrice > 0) {
            const liqBuffer = Math.max(1.5, Number((pos.entryPrice * 0.0008).toFixed(2)));
            const slPastLiq =
              pos.side === "BUY"
                ? pos.stopLoss <= pos.liquidationPrice + 0.8
                : pos.stopLoss >= pos.liquidationPrice - 0.8;
            if (slPastLiq) {
              const safeSl = Number(
                (pos.side === "BUY" ? pos.liquidationPrice + liqBuffer : pos.liquidationPrice - liqBuffer).toFixed(2)
              );
              const validVsMarket = pos.side === "BUY" ? safeSl < livePrice - 0.3 : safeSl > livePrice + 0.3;
              if (validVsMarket) {
                try {
                  await amendBinanceGoldSLTP(binanceCfg, pos.side, safeSl, pos.takeProfit);
                  pos.stopLoss = safeSl;
                  state.auditLog.unshift({
                    id: `bliq_${now}`,
                    timestamp: now,
                    type: "SLTP_MANAGE",
                    message: `[Binance] SL ($${pos.stopLoss}) was past Liq ($${pos.liquidationPrice}) -> Tightened SL safely to $${safeSl}.`,
                  });
                } catch (err) {
                  logBrokerFailure(`[Binance] Liquidation-rescue SL amend (${pos.side} #${pos.entryPrice})`, err);
                }
              }
            }
          }
          const origRiskDist = Math.abs(pos.entryPrice - pos.stopLoss);
          if (origRiskDist <= 0.2) continue;
          const favMove = pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;

          const tracker = state.binancePartialTracker;
          const partialHit =
            tracker &&
            tracker.side === pos.side &&
            Math.abs(tracker.entryPrice - pos.entryPrice) < 0.5 &&
            detectBinancePartialTpTriggered({
              prevQty: tracker.qty,
              currentQty: pos.lots,
              prevTpOrdersCount: tracker.tpOrdersCount,
              currentTpOrdersCount: binanceSnap.tpOrdersCount,
              entryPrice: pos.entryPrice,
              currentStopLoss: pos.stopLoss,
              side: pos.side,
            });

          if (config.autoBreakeven && (partialHit || favMove >= origRiskDist * 0.7)) {
            const beBuffer = Math.max(0.25, origRiskDist * 0.1);
            const bePrice = Number((pos.side === "BUY" ? pos.entryPrice + beBuffer : pos.entryPrice - beBuffer).toFixed(2));
            const improves = pos.side === "BUY" ? pos.stopLoss < pos.entryPrice : pos.stopLoss > pos.entryPrice;
            if (improves) {
              try {
                await amendBinanceGoldSLTP(binanceCfg, pos.side, bePrice, pos.takeProfit);
                state.auditLog.unshift({
                  id: `bbe_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: partialHit
                    ? `[Binance] TP1 Partial filled -> Immediately moved ${pos.side} SL to Breakeven+ ($${bePrice}).`
                    : `[Binance] Moved ${pos.side} SL to Breakeven+ ($${bePrice}) at 0.7R.`,
                });
              } catch (err) {
                logBrokerFailure(`[Binance] Breakeven SL amend (${pos.side})`, err, { entryPrice: pos.entryPrice });
              }
            }
          }

          state.binancePartialTracker = {
            side: pos.side,
            entryPrice: pos.entryPrice,
            qty: Math.max(tracker?.qty ?? 0, pos.lots),
            tpOrdersCount: Math.max(tracker?.tpOrdersCount ?? 0, binanceSnap.tpOrdersCount),
          };

          const bJournal = (state.liveTradeJournal || []).find(
            (j) => j.side === pos.side && Math.abs(j.entryPrice - pos.entryPrice) <= 3.5 && now - j.entryTime < 24 * 3600_000
          );
          const bOrigRisk = bJournal?.origSl ? Math.abs(pos.entryPrice - bJournal.origSl) : origRiskDist;
          const progTrail = config.progressiveTrailingEnabled !== false;
          let targetSl: number | null = null;
          let trailMsg = "";
          if (config.autoTrailingStop && favMove >= bOrigRisk * (progTrail ? 1.0 : 1.5)) {
            const rNow = favMove / bOrigRisk;
            const trailDist = computeProgressiveTrailDistance(rNow, analysis.overview.atr, progTrail);
            const candidate = Number((pos.side === "BUY" ? livePrice - trailDist : livePrice + trailDist).toFixed(2));
            if (pos.side === "BUY" ? candidate > pos.stopLoss + 0.3 : candidate < pos.stopLoss - 0.3) {
              targetSl = candidate;
              trailMsg = `[Binance] Progressive Trail (${rNow.toFixed(1)}R) moved ${pos.side} SL tighter to $${candidate}.`;
            }
          } else if (!config.autoTrailingStop && isEliteAlgo13IntradayStrategy(bJournal?.strategy)) {
            const candidate = computeElite13ClosedTrailSl({
              side: pos.side,
              entryPrice: pos.entryPrice,
              origSlDist: bOrigRisk,
              currentStopLoss: pos.stopLoss,
              closedRefPrice: livePrice,
            });
            if (candidate !== null) {
              targetSl = candidate;
              trailMsg = `[Binance] Elite13 Trail (1.5R) moved ${pos.side} SL tighter to $${candidate}.`;
            }
          }
          if (targetSl !== null) {
            try {
              await amendBinanceGoldSLTP(binanceCfg, pos.side, targetSl, pos.takeProfit);
              state.auditLog.unshift({
                id: `btr_${now}`,
                timestamp: now,
                type: "SLTP_MANAGE",
                message: trailMsg,
              });
            } catch (err) {
              logBrokerFailure(`[Binance] Trailing SL amend (${pos.side})`, err, { entryPrice: pos.entryPrice });
            }
          }

          if (config.oppositeFlowEarlyExitEnabled !== false) {
            const curR = (pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice) / origRiskDist;
            const early = detectOppositeFlowEarlyExit({ side: pos.side, candles, unrealizedR: curR });
            if (early.shouldExit) {
              try {
                await closeBinanceGoldPosition(binanceCfg, pos.side, pos.lots, 100);
                state.auditLog.unshift({
                  id: `boe_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: `[Binance] ${early.reason}`,
                });
              } catch (err) {
                logBrokerFailure(`[Binance] Opposite-flow early exit (${pos.side})`, err, { entryPrice: pos.entryPrice });
              }
            }
          }
        }
      }

      // Opposite-Flow Early Exit for Local Demo open positions
      if (!isBinanceLive && !isSpotBrokerLive && config.oppositeFlowEarlyExitEnabled !== false) {
        for (const dPos of [...localDemo.positions]) {
          const origSl = dPos.origStopLoss || dPos.stopLoss;
          if (!origSl) continue;
          const origRisk = Math.abs(dPos.entryPrice - origSl);
          if (origRisk <= 0.2) continue;
          const curR = (dPos.side === "BUY" ? livePrice - dPos.entryPrice : dPos.entryPrice - livePrice) / origRisk;
          const early = detectOppositeFlowEarlyExit({ side: dPos.side, candles, unrealizedR: curR });
          if (early.shouldExit) {
            closeLocalDemoPosition(localDemo, dPos.positionId, livePrice, 100, early.reason || "Opposite-Flow Early Exit");
            state.auditLog.unshift({
              id: `doe_${dPos.positionId}_${now}`,
              timestamp: now,
              type: "SLTP_MANAGE",
              message: `[Local Demo] ${early.reason} (#${dPos.positionId})`,
            });
          }
        }
      }

      // Exness / MT5 Position Management: Break-Even, Progressive Trailing Stop & Opposite-Flow Early Exit
      if (isSpotBrokerLive && activeBrokerSnap) {
        const brokerTag = isExnessLive ? "Exness" : "MT5";
        for (const pos of activeBrokerSnap.positions) {
          if (!pos.stopLoss || !livePrice) continue;
          const jEntry = (state.liveTradeJournal || []).find(
            (j) => j.side === pos.side && Math.abs(j.entryPrice - pos.entryPrice) <= 3.5 && now - j.entryTime < 24 * 3600_000
          );
          const origSlDist = jEntry?.origSl ? Math.abs(pos.entryPrice - jEntry.origSl) : Math.abs(pos.entryPrice - pos.stopLoss);
          const curR =
            origSlDist > 0.2
              ? (pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice) / origSlDist
              : 0;

          if (config.oppositeFlowEarlyExitEnabled !== false && curR <= -0.15) {
            const early = detectOppositeFlowEarlyExit({ side: pos.side, candles, unrealizedR: curR });
            if (early.shouldExit) {
              try {
                if (isExnessLive && exnessCfg) {
                  await closeExnessGoldPosition(exnessCfg, pos.positionId, 100);
                } else if (mt5Cfg) {
                  await closeMt5GoldPosition(mt5Cfg, pos.positionId, 100);
                }
                state.auditLog.unshift({
                  id: `oe_${pos.positionId}_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: `[${brokerTag}] ${early.reason} (#${pos.positionId})`,
                });
                continue;
              } catch (err) {
                logBrokerFailure(`[${brokerTag}] Opposite-flow early exit (#${pos.positionId})`, err);
              }
            }
          }

          let curSl = pos.stopLoss;
          const slIsLoss = pos.side === "BUY" ? curSl < pos.entryPrice : curSl > pos.entryPrice;
          const isScalpLive =
            /scalp/i.test(pos.strategy || (pos as { comment?: string }).comment || "") ||
            config.tradingStyle === "SCALPING";
          const liveBeTriggerR = isScalpLive ? 0.6 : 0.85;
          if (config.autoBreakeven && curR >= liveBeTriggerR && slIsLoss) {
            const beBuffer = Math.max(0.25, (activeBrokerSnap.spot?.spread ?? 0.25) * 1.2);
            const beSl = Number((pos.side === "BUY" ? pos.entryPrice + beBuffer : pos.entryPrice - beBuffer).toFixed(2));
            try {
              if (isExnessLive && exnessCfg) {
                await amendExnessGoldSLTP(exnessCfg, pos.positionId, beSl, pos.takeProfit);
              } else if (mt5Cfg) {
                await amendMt5GoldSLTP(mt5Cfg, pos.positionId, beSl, pos.takeProfit);
              }
              curSl = beSl;
              pos.stopLoss = beSl;
              state.auditLog.unshift({
                id: `be_${pos.positionId}_${now}`,
                timestamp: now,
                type: "SLTP_MANAGE",
                message: `[${brokerTag}] Moved SL -> BE+ $${beSl} (#${pos.positionId}, ${curR.toFixed(2)}R)`,
              });
            } catch (err) {
              logBrokerFailure(`[${brokerTag}] BE SL amend (#${pos.positionId})`, err, { newSl: beSl });
            }
          }
          const posStrategy =
            pos.strategy || jEntry?.strategy || (pos as { comment?: string }).comment || "";
          let trailCandidateSl: number | null = null;
          let trailMsg = "";
          if (config.autoTrailingStop && curR >= 1.5) {
            const trailDist = computeProgressiveTrailDistance(
              curR,
              analysis.overview.atr,
              config.progressiveTrailingEnabled !== false
            );
            const cand = Number((pos.side === "BUY" ? livePrice - trailDist : livePrice + trailDist).toFixed(2));
            if (pos.side === "BUY" ? cand > curSl + 0.25 : cand < curSl - 0.25) {
              trailCandidateSl = cand;
              trailMsg = `[${brokerTag}] Progressive Trail -> $${cand} (#${pos.positionId}, ${curR.toFixed(2)}R)`;
            }
          } else if (!config.autoTrailingStop && isEliteAlgo13IntradayStrategy(posStrategy)) {
            const cand = computeElite13ClosedTrailSl({
              side: pos.side,
              entryPrice: pos.entryPrice,
              origSlDist,
              currentStopLoss: curSl,
              closedRefPrice: livePrice,
            });
            if (cand !== null) {
              trailCandidateSl = cand;
              trailMsg = `[${brokerTag}] Elite13 Trail (1.5R) -> $${cand} (#${pos.positionId}, ${curR.toFixed(2)}R)`;
            }
          }
          if (trailCandidateSl !== null) {
            try {
              if (isExnessLive && exnessCfg) {
                await amendExnessGoldSLTP(exnessCfg, pos.positionId, trailCandidateSl, pos.takeProfit);
              } else if (mt5Cfg) {
                await amendMt5GoldSLTP(mt5Cfg, pos.positionId, trailCandidateSl, pos.takeProfit);
              }
              pos.stopLoss = trailCandidateSl;
              state.auditLog.unshift({
                id: `tr_${pos.positionId}_${now}`,
                timestamp: now,
                type: "SLTP_MANAGE",
                message: trailMsg,
              });
            } catch (err) {
              logBrokerFailure(`[${brokerTag}] Trail SL amend (#${pos.positionId})`, err, { newSl: trailCandidateSl });
            }
          }
        }
      }
    }

    if (config.mode === "FULL_AUTO") {
      const session = getCurrentTradingSession().session;
      const sessionAllowed =
        (session === "ASIAN" && config.allowAsianSession) ||
        (session === "LONDON" && config.allowLondonSession) ||
        ((session === "NEW_YORK" || session === "NY_OVERLAP") && config.allowNySession);

      // Smart Wicked-Out Re-Entry if SL was swept and next candle strongly reclaimed
      let isWickReentrySignal = false;
      let topSignal = combinedSignals.find((s) => s.status === "ACTIVE");
      const stoppedCtx = state.lastStoppedOutContext ?? null;
      if (!topSignal && config.smartWickReentryEnabled !== false && stoppedCtx) {
        const wickCheck = detectWickedOutReentry({
          stopped: stoppedCtx,
          candles,
          nowMs: now,
        });
        if (wickCheck.shouldReenter) {
          const sSide = stoppedCtx.side;
          const hardCap = Math.max(2.0, Number(config.intradayMaxSlUsd ?? config.maxRiskPerTradeUsd ?? 8.0));
          const slDist = Math.max(1.3, Math.min(hardCap, analysis.overview.atr * 2.0, stoppedCtx.slDistance));
          const tp1Dist = Number((slDist * 0.85).toFixed(2));
          const tp2Dist = Number((slDist * 2.0).toFixed(2));
          const tp3Dist = Number((slDist * 3.0).toFixed(2));
          isWickReentrySignal = true;
          topSignal = {
            id: `wick_reentry_${sSide}_${stoppedCtx.stoppedAtMs}`,
            strategy: "LIQUIDITY_FVG",
            strategyLabel: stoppedCtx.strategyLabel,
            side: sSide,
            timeframe,
            confidence: 82,
            confirmation: "CONFIRMED",
            entryPrice: Number(livePrice.toFixed(2)),
            stopLoss: Number((sSide === "BUY" ? livePrice - slDist : livePrice + slDist).toFixed(2)),
            takeProfit: Number((sSide === "BUY" ? livePrice + tp2Dist : livePrice - tp2Dist).toFixed(2)),
            tp1: Number((sSide === "BUY" ? livePrice + tp1Dist : livePrice - tp1Dist).toFixed(2)),
            tp2: Number((sSide === "BUY" ? livePrice + tp2Dist : livePrice - tp2Dist).toFixed(2)),
            tp3: Number((sSide === "BUY" ? livePrice + tp3Dist : livePrice - tp3Dist).toFixed(2)),
            slDistance: slDist,
            tpDistance: tp2Dist,
            rrRatio: 2.0,
            suggestedLots: 0.01,
            estimatedRiskUsd: Number((0.01 * slDist * 100).toFixed(2)),
            marketDirection: sSide === "BUY" ? "BULLISH" : "BEARISH",
            marketCondition: analysis.overview.condition,
            reason: wickCheck.reason || "Smart Wicked-Out Re-Entry",
            timestamp: now,
            status: "ACTIVE",
          };
          stoppedCtx.reentered = true;
        }
      }
      if (topSignal && topSignal.id !== state.lastSignalId) {
        const cooldownMs = config.cooldownMinutes * 60 * 1000;
        const spread = isSpotBrokerLive
          ? activeBrokerSnap?.spot?.spread ?? 0.25
          : isBinanceLive
          ? binanceSnap?.spot?.spread ?? 0.25
          : localDemo.settings.spreadUsd;
        const openCount = isSpotBrokerLive
          ? activeBrokerSnap!.positions.length
          : isBinanceLive
          ? binanceSnap!.positions.length
          : localDemo.positions.length;
        const minLotRiskUsd = isBinanceLive ? 0.002 * topSignal.slDistance : 0.01 * topSignal.slDistance * 100;
        const maxAllowedRiskUsd = equity * (config.riskPerTradePct / 100) * 1.5;

        // Post-News Volatility Cool-Down check
        const recentHighNews = cal.events.find(
          (ev) => (ev.impact === "HIGH" || ev.impact === "VERY_HIGH") && ev.minutesUntil < 0 && ev.minutesUntil >= -20
        );
        const lastClosed = candles.length >= 2 ? candles[candles.length - 2] : candles[candles.length - 1];
        const lastRange = lastClosed ? lastClosed.high - lastClosed.low : 0;
        const postNewsSpike =
          config.postNewsCooldownEnabled !== false &&
          Boolean(recentHighNews) &&
          lastRange > analysis.overview.atr * 2.2;

        const preForensic = buildEntryForensicEnv({
          candles,
          overview: analysis.overview,
          side: topSignal.side,
          confidence: topSignal.confidence,
          reason: topSignal.reason,
        });
        const hasRealTickVol = candles.slice(-15).some((c) => (c.volume || 0) > 1);
        const htfHardConflict =
          (topSignal.side === "BUY" &&
            analysis.overview.h1 === "BEARISH" &&
            analysis.overview.h4 === "BEARISH") ||
          (topSignal.side === "SELL" &&
            analysis.overview.h1 === "BULLISH" &&
            analysis.overview.h4 === "BULLISH");

        // Multi-hour Support / Resistance Zone guard (up to 180 closed bars):
        // Block fading/entering INTO S/R only in choppy/range markets (ADX < 23) when price hasn't broken out yet.
        // Never block confirmed breakouts (price beyond srHigh/srLow) or strong trend continuations (ADX >= 23).
        const srClosed = candles.slice(-181, -1);
        const srHigh = srClosed.length >= 20 ? Math.max(...srClosed.map((c) => c.high)) : 0;
        const srLow = srClosed.length >= 20 ? Math.min(...srClosed.map((c) => c.low)) : 0;
        const srSpan = srHigh - srLow;
        const srAtr = Math.max(0.8, analysis.overview.atr || 1.5);
        const srPad = Math.max(2.0, Math.min(srSpan * 0.16, srAtr * 1.5));
        const isRangeBoundForSr = (analysis.overview.adx || 0) < 23;
        const isBreakoutAboveRes = srHigh > 0 && livePrice > srHigh;
        const isBreakdownBelowSup = srLow > 0 && livePrice < srLow;
        const sellingIntoSupport =
          isRangeBoundForSr &&
          !isBreakdownBelowSup &&
          topSignal.side === "SELL" &&
          srSpan > srAtr * 2.0 &&
          livePrice <= srLow + srPad &&
          livePrice >= srLow;
        const buyingIntoResistance =
          isRangeBoundForSr &&
          !isBreakoutAboveRes &&
          topSignal.side === "BUY" &&
          srSpan > srAtr * 2.0 &&
          livePrice >= srHigh - srPad &&
          livePrice <= srHigh;

        // Anti-Chase Extension Guard: only block extreme vertical spikes (> 3.2x ATR away from EMA20)
        // and never block active breakouts beyond srHigh/srLow or strong aligned trends (ADX >= 30).
        const emaSlice = candles.slice(-60);
        let ema20Val = emaSlice.length > 0 ? emaSlice[0].close : livePrice;
        const emaK = 2 / 21;
        for (let ei = 1; ei < emaSlice.length; ei++) {
          ema20Val = emaSlice[ei].close * emaK + ema20Val * (1 - emaK);
        }
        const chaseThreshold = Math.max(srAtr * 3.2, 6.0);
        const strongTrendExempt = (analysis.overview.adx || 0) >= 30 && topSignal.confidence >= 78;
        const chasingDumpSell =
          !isBreakdownBelowSup &&
          !strongTrendExempt &&
          topSignal.side === "SELL" &&
          ema20Val - livePrice > chaseThreshold;
        const chasingPumpBuy =
          !isBreakoutAboveRes &&
          !strongTrendExempt &&
          topSignal.side === "BUY" &&
          livePrice - ema20Val > chaseThreshold;

        const isParityStrategy =
          topSignal.strategy === "ROUND_NUMBER_SWEEP" ||
          topSignal.strategy === "FISHER_M11_11M" ||
          topSignal.strategy === "ELITE_ALGO_13_INTRADAY" ||
          topSignal.strategy === "JANUARY_STRATEGY" ||
          topSignal.strategy === "SCALP_ELITE_ALGO_13" ||
          topSignal.strategy === "ONE_MIN_SHOT";
        // MT5 bar timestamps use broker server time (UTC+2/+3); align "now" to the candle clock
        // so the stale-signal guard is not bypassed by a 2-3h clock offset.
        const lastFeedCandleMs = candles.length > 0 ? (candles[candles.length - 1].time || 0) * 1000 : 0;
        const signalClockNow = lastFeedCandleMs > 0 ? Math.max(now, lastFeedCandleMs) : now;
        let blockReason: string | null = null;
        let reentryGuard: { blocked: boolean; reason: string } = { blocked: false, reason: "" };
        if (newsLockout.isLocked) blockReason = newsLockout.reason;
        else if (postNewsSpike)
          blockReason = `Post-news volatility cooling down (${recentHighNews!.title}: range $${lastRange.toFixed(1)} > 2.2x ATR)`;
        else if (!sessionAllowed) blockReason = `Session (${session}) disabled in settings`;
        else if (!isParityStrategy && sellingIntoSupport)
          blockReason = `Blocked SELL into major Support zone ($${srLow.toFixed(2)}–$${(srLow + srPad).toFixed(2)})`;
        else if (!isParityStrategy && buyingIntoResistance)
          blockReason = `Blocked BUY into major Resistance zone ($${(srHigh - srPad).toFixed(2)}–$${srHigh.toFixed(2)})`;
        else if (!isParityStrategy && chasingDumpSell)
          blockReason = `Over-extended $${(ema20Val - livePrice).toFixed(2)} below EMA20 — waiting for pull-up before SELL`;
        else if (!isParityStrategy && chasingPumpBuy)
          blockReason = `Over-extended $${(livePrice - ema20Val).toFixed(2)} above EMA20 — waiting for pullback before BUY`;
        else if (!isParityStrategy && !preForensic.trendAligned && preForensic.adx >= 22)
          blockReason = `Counter-Trend vs EMA200 blocked (ADX ${preForensic.adx.toFixed(1)})`;
        else if (!isParityStrategy && preForensic.adx < 20 && (session === "ASIAN" || topSignal.strategy === "MTF_DONCHIAN_VOL"))
          blockReason = `Choppy Market blocked (ADX ${preForensic.adx.toFixed(1)} < 20 in ${session})`;
        else if (!isParityStrategy && preForensic.orderflowPct < 35)
          blockReason = `Weak directional orderflow (${preForensic.orderflowPct}% < 35%)`;
        else if (!isParityStrategy && hasRealTickVol && config.frequency !== "AGGRESSIVE" && preForensic.volRatio < 1.05)
          blockReason = `Weak volume (${preForensic.volRatio}x < 1.05x avg)`;
        else if (!isParityStrategy && htfHardConflict)
          blockReason = `HTF conflict (1H=${analysis.overview.h1} & 4H=${analysis.overview.h4} oppose ${topSignal.side})`;
        else if (openCount >= config.maxOpenPositions)
          blockReason = `Max open positions (${config.maxOpenPositions}) reached`;
        else if (spread > config.maxSpreadUsd)
          blockReason = `Spread ($${spread.toFixed(2)}) > Max ($${config.maxSpreadUsd.toFixed(2)})`;
        else if (!isWickReentrySignal && now - state.lastAutoOrderAt < cooldownMs)
          blockReason = `Cooldown active (${config.cooldownMinutes}m)`;
        else if (
          !isWickReentrySignal &&
          state.lastClosedPosition?.closedAt &&
          now - state.lastClosedPosition.closedAt < cooldownMs
        )
          blockReason = `Post-close cooldown active (${config.cooldownMinutes}m)`;
        else if (!isParityStrategy && !isWickReentrySignal && (reentryGuard = checkPostCloseReentry(state.lastClosedPosition, topSignal.side, livePrice, analysis.overview.atr, now, config.cooldownMinutes)).blocked)
          blockReason = reentryGuard.reason;
        else if (
          !isWickReentrySignal &&
          topSignal.timestamp > 0 &&
          signalClockNow - topSignal.timestamp > signalMaxAgeMs(topSignal.timeframe)
        )
          blockReason = `Stale signal: ${topSignal.timeframe} setup is ${Math.round((signalClockNow - topSignal.timestamp) / 60000)}m old`;
        else if (config.skipIfMinLotExceedsRisk && minLotRiskUsd > maxAllowedRiskUsd)
          blockReason = `Min size risk ($${minLotRiskUsd.toFixed(2)}) exceeds max risk cap`;
        else if (
          isBinanceLive &&
          binanceSnap &&
          config.maxSpreadUsd > 0 &&
          binanceSnap.spot.spread > config.maxSpreadUsd
        ) {
          blockReason = `Binance spread ($${binanceSnap.spot.spread.toFixed(2)}) > max ($${config.maxSpreadUsd.toFixed(2)})`;
        } else {
          const openList = isSpotBrokerLive && activeBrokerSnap
            ? activeBrokerSnap.positions
            : isBinanceLive && binanceSnap
            ? binanceSnap.positions
            : localDemo.positions;
          const dirCheck = evaluateDirectionalExposure({
            openPositions: openList,
            newSide: topSignal.side,
            newPrice: livePrice,
            atr: analysis.overview.atr,
            maxOpenPositions: config.maxOpenPositions,
            blockOppositeSide: true,
            isBinanceSinglePositionPerSide: isBinanceLive,
          });
          if (dirCheck.blocked) {
            blockReason = dirCheck.reason || "Directional exposure cap reached";
          }
        }

        if (!blockReason && isSpotBrokerLive && activeBrokerSnap) {
          const activeCap = isExnessLive ? exnessCfg?.maxMarginUsagePct ?? 35 : mt5Cfg?.maxMarginUsagePct ?? 35;
          const brokerTag = isExnessLive ? "Exness" : "MT5";
          const marginUsagePct = activeBrokerSnap.equity > 0 ? (activeBrokerSnap.marginUsed / activeBrokerSnap.equity) * 100 : 0;
          if (activeCap > 0 && marginUsagePct >= activeCap) {
            blockReason = `${brokerTag} Margin usage (${marginUsagePct.toFixed(1)}%) >= cap (${activeCap}%)`;
          } else {
            let historyFetchFailed = false;
            const liveDeals = (
              isExnessLive && exnessCfg
                ? await getExnessGoldTrades(exnessCfg, 2).catch((e) => {
                    historyFetchFailed = true;
                    console.error("[GoldWorker] Exness history fetch failed:", e?.message || e);
                    return [];
                  })
                : mt5Cfg
                ? await getMt5GoldTrades(mt5Cfg, 2).catch((e) => {
                    historyFetchFailed = true;
                    console.error("[GoldWorker] MT5 history fetch failed:", e?.message || e);
                    return [];
                  })
                : []
            ) as unknown as Mt5Deal[];
            if (!historyFetchFailed) {
              cachedLiveDeals = liveDeals;
              cachedLiveDealsBroker = isExnessLive ? "exness" : mt5Cfg ? "mt5" : null;
            }
            if (historyFetchFailed) {
              blockReason = `${brokerTag} trade history unavailable — skipping new entry to protect daily-loss limit`;
            } else {
              // Enforce post-close cooldown directly against the broker's real latest closed deal time
              // so a restart or missed snapshot poll can never allow a 6-second re-entry after SL/TP.
              let latestBrokerCloseMs = 0;
              for (const d of liveDeals as any[]) {
                const rawTs = Number(d?.exitTime ?? d?.closedAt ?? d?.timestamp ?? d?.time ?? 0);
                if (!Number.isFinite(rawTs) || rawTs <= 0) continue;
                const ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
                if (ms > latestBrokerCloseMs) latestBrokerCloseMs = ms;
              }
              if (
                !isWickReentrySignal &&
                cooldownMs > 0 &&
                latestBrokerCloseMs > 0 &&
                now - latestBrokerCloseMs < cooldownMs
              ) {
                const remSec = Math.ceil((cooldownMs - (now - latestBrokerCloseMs)) / 1000);
                blockReason = `Broker post-close cooldown active (${remSec}s remaining)`;
              }
            }
            if (!blockReason) {
              const utcStartOfDay = new Date();
              utcStartOfDay.setUTCHours(0, 0, 0, 0);
              const liveDailyPnl = realizedPnlSince(liveDeals, utcStartOfDay.getTime()) + activeBrokerSnap.unrealizedPnl;
              const cb = evaluateLiveCircuitBreaker({
                equity: activeBrokerSnap.equity,
                balance: activeBrokerSnap.balance,
                dailyPnl: liveDailyPnl,
                consecutiveLosses: consecutiveLosses(liveDeals),
                maxDailyLossPct: config.maxDailyLossPct,
                maxDrawdownPct: localDemo.settings.maxDrawdownPct,
                maxConsecutiveLosses: 0, // live loss-streak block handled only by config.lossStreakPause* below
              });
              if (cb.blocked) blockReason = cb.reason || `${brokerTag} circuit breaker triggered`;
              else if (config.dailyProfitTargetEnabled && liveDailyPnl >= (config.dailyProfitTargetUsd ?? 70)) {
                blockReason = `Daily profit target ($${(config.dailyProfitTargetUsd ?? 70).toFixed(2)}) reached — profits locked until tomorrow`;
              } else if (config.lossStreakPauseEnabled !== false) {
                const pauseAfter = Math.max(1, config.lossStreakPauseAfter ?? 3);
                const pauseMs = Math.max(1, config.lossStreakPauseHours ?? 4) * 3600 * 1000;
                const streak = consecutiveLosses(liveDeals);
                if (streak >= pauseAfter) {
                  const newestTs = liveDeals.reduce((mx, d) => {
                    const t = Number(d.timeMs ?? (d as unknown as { timestamp?: number }).timestamp ?? 0);
                    return t > mx ? t : mx;
                  }, 0);
                  if (newestTs > 0 && now - newestTs < pauseMs) {
                    const remMins = Math.ceil((pauseMs - (now - newestTs)) / 60000);
                    const remH = Math.floor(remMins / 60);
                    const remM = remMins % 60;
                    blockReason = `Loss-streak cool-off (${streak} consecutive losses) — resumes in ${remH}h ${remM}m`;
                  }
                }
              }
            }
          }
        } else if (!blockReason && isBinanceLive && binanceSnap && binanceCfg) {
          if (
            (binanceCfg.maxMarginRatioPct ?? 0.3) > 0 &&
            binanceSnap.marginRatioPct >= (binanceCfg.maxMarginRatioPct ?? 0.3)
          ) {
            blockReason = `Binance Margin Ratio (${binanceSnap.marginRatioPct}%) >= cap (${binanceCfg.maxMarginRatioPct ?? 0.3}%)`;
          } else {
            const bnRisk = await getBinanceDailyRiskStats(binanceCfg);
            const cb = evaluateLiveCircuitBreaker({
              equity: binanceSnap.equity,
              balance: binanceSnap.balance,
              dailyPnl: bnRisk.dailyRealizedPnl + binanceSnap.unrealizedPnl,
              consecutiveLosses: bnRisk.consecutiveLosses,
              maxDailyLossPct: config.maxDailyLossPct,
              maxDrawdownPct: localDemo.settings.maxDrawdownPct,
              maxConsecutiveLosses: 0, // live loss-streak block handled only by config.lossStreakPause* below
            });
            if (cb.blocked) blockReason = cb.reason || "Live circuit breaker triggered";
          }
        } else if (!blockReason && !isSpotBrokerLive && !isBinanceLive) {
          if (
            config.maxDailyLossPct > 0 &&
            config.maxDailyLossPct < 100 &&
            demoPreMetrics.dailyPnl <= -(localDemo.balance * (config.maxDailyLossPct / 100))
          ) {
            blockReason = `Daily loss limit (${config.maxDailyLossPct}%) reached`;
          } else if (demoPreMetrics.drawdownPct >= localDemo.settings.maxDrawdownPct) {
            blockReason = `Max drawdown (${localDemo.settings.maxDrawdownPct}%) reached`;
          } else if (
            localDemo.settings.maxConsecutiveLosses > 0 &&
            demoPreMetrics.consecutiveLosses >= localDemo.settings.maxConsecutiveLosses
          ) {
            blockReason = `Max consecutive losses (${localDemo.settings.maxConsecutiveLosses}) reached`;
          } else if (demoPreMetrics.marginUsagePct >= localDemo.settings.maxMarginUsagePct) {
            blockReason = `Margin usage (${demoPreMetrics.marginUsagePct}%) exceeds cap`;
          } else if (config.dailyProfitTargetEnabled && demoPreMetrics.dailyPnl >= (config.dailyProfitTargetUsd ?? 70)) {
            blockReason = `Daily profit target ($${(config.dailyProfitTargetUsd ?? 70).toFixed(2)}) reached — profits locked until tomorrow`;
          } else if (config.lossStreakPauseEnabled !== false) {
            const pauseAfter = Math.max(1, config.lossStreakPauseAfter ?? 3);
            const pauseMs = Math.max(1, config.lossStreakPauseHours ?? 4) * 3600 * 1000;
            if (demoPreMetrics.consecutiveLosses >= pauseAfter) {
              const newestTs = (localDemo.closedTrades || []).reduce((mx, t) => {
                const ts = Number(t.exitTime ?? 0);
                return ts > mx ? ts : mx;
              }, 0);
              if (newestTs > 0 && now - newestTs < pauseMs) {
                const remMins = Math.ceil((pauseMs - (now - newestTs)) / 60000);
                const remH = Math.floor(remMins / 60);
                const remM = remMins % 60;
                blockReason = `Loss-streak cool-off (${demoPreMetrics.consecutiveLosses} consecutive losses) — resumes in ${remH}h ${remM}m`;
              }
            }
          }
        }

        // Rolling Performance Auto-Throttle check (uses live trade history in Live Mode, demo history in Demo)
        const throttle =
          config.rollingAutoThrottleEnabled !== false
            ? computeRollingStrategyThrottle({
                strategyLabel: topSignal.strategyLabel,
                strategyId: topSignal.strategy,
                closedTrades:
                  isSpotBrokerLive || isBinanceLive ? state.liveStrategyTrades || [] : localDemo.closedTrades,
              })
            : { sizeMultiplier: 1.0, paused: false, recentWinRate: 50, sampleCount: 0, statusLabel: "Off" };

        if (!blockReason && throttle.paused) {
          blockReason = `Strategy Auto-Throttled: ${throttle.statusLabel}`;
        }

        // Balance Sense / Loss-Recovery mode: require higher accuracy and higher TP R:R when in loss
        const recoveryBalance = isSpotBrokerLive && activeBrokerSnap
          ? activeBrokerSnap.balance
          : isBinanceLive && binanceSnap
          ? binanceSnap.balance
          : localDemo.balance;
        const recoveryDailyPnl = isSpotBrokerLive || isBinanceLive ? 0 : demoPreMetrics.dailyPnl;
        const recoveryStreak = isSpotBrokerLive || isBinanceLive ? 0 : demoPreMetrics.consecutiveLosses;
        const balanceRecovery = computeBalanceRecoveryMode({
          balance: recoveryBalance,
          peakEquity: isSpotBrokerLive || isBinanceLive ? recoveryBalance : localDemo.peakEquity,
          dailyPnl: recoveryDailyPnl,
          consecutiveLosses: recoveryStreak,
        });
        if (!blockReason && balanceRecovery.inRecovery) {
          const minConfRequired = 74 + balanceRecovery.minConfidenceBoost;
          if (topSignal.confidence < minConfRequired) {
            blockReason = `${balanceRecovery.reason} (signal ${topSignal.confidence}% < ${minConfRequired}%)`;
          } else if (balanceRecovery.tpRrMultiplier > 1.0) {
            const maxSensibleTp = Math.min(35.0, topSignal.slDistance * 3.5);
            const boostDist = Number(Math.min(maxSensibleTp, topSignal.tpDistance * balanceRecovery.tpRrMultiplier).toFixed(2));
            const dir = topSignal.side === "BUY" ? 1 : -1;
            topSignal.tpDistance = boostDist;
            topSignal.tp2 = Number((topSignal.entryPrice + dir * boostDist).toFixed(2));
            topSignal.takeProfit = topSignal.tp2;
          }
        }

        // Execution guards: spread, quote age, session, rollover, exposure and risk caps.
        // They only ever block NEW entries - exits are always allowed.
        if (!blockReason) {
          const feedMeta = getLastGoldFeedMeta();
          const guardSpreadUsd = isSpotBrokerLive
            ? activeBrokerSnap?.spot?.spread ?? null
            : isBinanceLive
            ? binanceSnap?.spot?.spread ?? null
            : localDemo.settings.spreadUsd;
          const guardPositions = isSpotBrokerLive
            ? activeBrokerSnap?.positions || []
            : isBinanceLive
            ? binanceSnap?.positions || []
            : localDemo.positions || [];
          const guardFeedSource = cycleFallbackSource
            ? (cycleFallbackSource as "YAHOO_GOLD" | "BINANCE_XAUUSDT")
            : isExnessLive
            ? "EXNESS_API"
            : isMt5Live
            ? "MT5_BROKER"
            : isBinanceLive
            ? "BINANCE_XAUUSDT"
            : feedMeta?.source || "BINANCE_XAUUSDT";
          const guardVerdict = evaluateGoldGuards(
            {
              now: new Date(),
              spreadUsd: guardSpreadUsd,
              quoteAgeSec:
                isSpotBrokerLive && (!activeBrokerSnap?.spot?.mid || activeBrokerSnap.spot.mid <= 0)
                  ? null
                  : guardSpreadUsd !== null
                  ? 0
                  : null,
              feedSource: guardFeedSource,
              openPositions: guardPositions.map((p: any) => ({
                lots: Number(p.lots || 0),
                entryPrice: Number(p.entryPrice || 0),
                side: String(p.side || ""),
              })),
              newLots: topSignal.suggestedLots,
              entryPrice: topSignal.entryPrice,
              stopLossPrice: topSignal.stopLoss,
              contractSizeOz: isBinanceLive ? 1 : 100,
            },
            {
              ...DEFAULT_GOLD_GUARDS,
              requireBrokerFeed: isSpotBrokerLive,
              maxSpreadUsd: config.maxSpreadUsd ?? DEFAULT_GOLD_GUARDS.maxSpreadUsd,
              maxOpenPositions: config.maxOpenPositions ?? DEFAULT_GOLD_GUARDS.maxOpenPositions,
              maxRiskPerTradeUsd: config.maxRiskPerTradeUsd ?? DEFAULT_GOLD_GUARDS.maxRiskPerTradeUsd,
              session: {
                ...DEFAULT_GOLD_GUARDS.session,
                allowAsian: config.allowAsianSession ?? DEFAULT_GOLD_GUARDS.session.allowAsian,
                allowLondon: config.allowLondonSession ?? DEFAULT_GOLD_GUARDS.session.allowLondon,
                allowNewYork: config.allowNySession ?? DEFAULT_GOLD_GUARDS.session.allowNewYork,
              },
            }
          );
          if (!guardVerdict.allowed) {
            blockReason = `Execution Guard: ${guardVerdict.blockers[0]}`;
            if (guardVerdict.blockers.length > 1) {
              blockReason += ` (+${guardVerdict.blockers.length - 1} more)`;
            }
          }
        }

        if (!blockReason) {
          const latestCfg = await getGoldPortalConfig(userId).catch(() => config);
          if (latestCfg.mode !== "FULL_AUTO") {
            blockReason = `Engine mode changed to ${latestCfg.mode} during cycle; order aborted`;
          }
        }

        if (!blockReason && cycleTimedOut) {
          blockReason = "Cycle timed out before entry — order skipped";
        }

        if (blockReason) {
          topSignal.status = "BLOCKED_RISK";
          topSignal.blockReason = blockReason;
          const msg = `Blocked ${topSignal.side} (${topSignal.strategyLabel}): ${blockReason}`;
          const prevAudit = state.auditLog[0];
          if (!prevAudit || prevAudit.message !== msg || now - prevAudit.timestamp > 5 * 60_000) {
            state.auditLog.unshift({
              id: `blk_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: msg,
            });
          }
        } else if (isSpotBrokerLive && activeBrokerSnap) {
          const activeLabel = isExnessLive ? exnessCfg?.label || "Exness" : mt5Cfg?.label || "MT5";
          const activeIsDemo = isExnessLive ? Boolean(exnessCfg?.isDemo) : Boolean(mt5Cfg?.isDemo);
          const brokerModeTag = isExnessLive
            ? activeIsDemo ? `${activeLabel} (Exness Demo)` : `${activeLabel} (Exness LIVE)`
            : activeIsDemo ? `${activeLabel} (MT5 Demo)` : `${activeLabel} (MT5 LIVE)`;
          try {
            const dynMult =
              (config.dynamicSizingEnabled === false
                ? 1.0
                : topSignal.confidence >= 85
                ? 1.4
                : topSignal.confidence >= 75
                ? 1.0
                : 0.65) * throttle.sizeMultiplier;
            const autoCapLots = config.autoEquityLotScalingEnabled
              ? Math.max(0.01, Math.min(1.0, Number(config.autoLotMaxLots) || 0.5))
              : config.maxLots;
            const baseScaledLots = config.autoEquityLotScalingEnabled
              ? computeAutoScaledLots(activeBrokerSnap.equity, config)
              : topSignal.suggestedLots;
            const rawSlDist = Math.abs((topSignal.entryPrice || livePrice) - (topSignal.stopLoss || 0));
            const maxRiskUsd = Number(config.maxRiskPerTradeUsd || 0);
            const riskCapLots =
              !config.autoEquityLotScalingEnabled && maxRiskUsd > 0 && rawSlDist > 0
                ? Math.max(0.01, Math.floor((maxRiskUsd / (rawSlDist * 100)) * 100) / 100)
                : autoCapLots;
            const mt5Lots = Math.max(
              0.01,
              Math.min(
                autoCapLots,
                riskCapLots,
                Number((baseScaledLots * (config.autoEquityLotScalingEnabled ? 1.0 : dynMult)).toFixed(2))
              )
            );
            const estMarginUsd = (livePrice * mt5Lots * 100) / Math.max(1, activeBrokerSnap.leverage || 200);
            if (activeBrokerSnap.freeMargin <= 0 || activeBrokerSnap.freeMargin < estMarginUsd * 1.05) {
              throw new Error(
                `INSUFFICIENT_MARGIN: Free margin $${activeBrokerSnap.freeMargin.toFixed(2)} is below ~$${estMarginUsd.toFixed(2)} required for ${mt5Lots} lots`
              );
            }
            const cid = `auto-${topSignal.id}-${now}`;
            const hardSlCapLive = Math.max(2.0, Number(config.intradayMaxSlUsd ?? config.maxRiskPerTradeUsd ?? 8.0));
            const liveSlDist = Math.abs(livePrice - (topSignal.stopLoss || livePrice));
            const safeOrderSl =
              topSignal.stopLoss && liveSlDist > hardSlCapLive
                ? Number((topSignal.side === "BUY" ? livePrice - hardSlCapLive : livePrice + hardSlCapLive).toFixed(2))
                : topSignal.stopLoss;
            const lockOwner = `auto:${cid}`;
            if (!(await acquireGoldLock(lockOwner, 25000, userId))) {
              throw new Error("Another gold order is in flight; entry skipped");
            }
            let execRes: Awaited<ReturnType<typeof placeMt5GoldMarketOrder>>;
            try {
              execRes =
                isExnessLive && exnessCfg
                  ? await placeExnessGoldMarketOrder(exnessCfg, {
                      side: topSignal.side,
                      lots: mt5Lots,
                      stopLossPrice: safeOrderSl,
                      takeProfitPrice: topSignal.tp2,
                      cid,
                      comment: `Auto:${topSignal.strategy}`,
                    })
                  : await placeMt5GoldMarketOrder(mt5Cfg!, {
                      side: topSignal.side,
                      lots: mt5Lots,
                      stopLossPrice: safeOrderSl,
                      takeProfitPrice: topSignal.tp2,
                      cid,
                      comment: `Auto:${topSignal.strategy}`,
                    });
            } finally {
              await releaseGoldLock(lockOwner, userId);
            }
            // The fill must be selectable again at the broker before it is called executed.
            // Retry up to 3 times (1.5s apart) because BridgeEA flushes snapshot.json asynchronously.
            if (execRes.confirmed === false) {
              let found: any = null;
              for (let attempt = 0; attempt < 3; attempt++) {
                await new Promise((r) => setTimeout(r, 1500));
                const recheck =
                  isExnessLive && exnessCfg
                    ? await getExnessGoldSnapshot(exnessCfg).catch(() => null)
                    : await getMt5GoldSnapshot(mt5Cfg!).catch(() => null);
                found = (recheck?.positions || []).find(
                  (p: any) =>
                    Number(p.positionId) === Number(execRes.ticket) ||
                    Number(p.ticket) === Number(execRes.ticket)
                );
                if (found) break;
              }
              if (!found) {
                await appendGoldAudit({
                  ts: now,
                  cid,
                  type: "order",
                  ok: false,
                  lots: mt5Lots,
                  sl: topSignal.stopLoss,
                  tp: topSignal.tp2,
                  error: "Fill not confirmed by the broker",
                });
                throw new Error("Order reported success but no position is open at the broker");
              }
            }
            await appendGoldAudit({
              ts: now,
              cid,
              type: "order",
              ok: true,
              ticket: Number(execRes.ticket),
              lots: execRes.lots,
              price: execRes.price,
              sl: topSignal.stopLoss,
              tp: topSignal.tp2,
            });
            topSignal.status = "EXECUTED";
            state.lastAutoOrderAt = now;
            state.lastSignalId = topSignal.id;
            const liveEntryEnv = buildEntryForensicEnv({
              candles,
              overview: analysis.overview,
              side: topSignal.side,
              confidence: topSignal.confidence,
              reason: topSignal.reason,
            });
            const liveJournal = state.liveTradeJournal || [];
            liveJournal.unshift({
              id: `${isExnessLive ? "exnj" : "mt5j"}_${now}`,
              ticket: Number(execRes.ticket) || undefined,
              cid,
              side: topSignal.side,
              entryTime: now,
              entryPrice: execRes.price || livePrice,
              lots: execRes.lots,
              strategy: topSignal.strategyLabel,
              entryReason: topSignal.reason,
              origSl: topSignal.stopLoss,
              origTp: topSignal.tp2,
              marketCondition: analysis.overview.conditionLabel,
              newsState: newsLockout.isLocked ? "Restricted" : "Clear",
              entryEnv: liveEntryEnv,
              mfeR: 0,
              maeR: 0,
            });
            state.liveTradeJournal = liveJournal.slice(0, 100);
            // Persist order metadata immediately so a crash/timeout later in the cycle cannot lose it.
            await updateGoldEngineState((cur) => {
              const seenJ = new Set<string>();
              const mergedJ = [...(state.liveTradeJournal || []), ...(cur.liveTradeJournal || [])].filter((j: any) => {
                const k = String(j?.ticket || j?.id || "");
                if (!k || seenJ.has(k)) return false;
                seenJ.add(k);
                return true;
              });
              return {
                ...cur,
                lastAutoOrderAt: Math.max(cur.lastAutoOrderAt || 0, now),
                lastSignalId: topSignal.id,
                liveTradeJournal: mergedJ.slice(0, 100),
              };
            }, userId).catch((err) => console.error("[GoldWorker] Immediate order-state save failed:", err?.message || err));
            autoActionMsg = `Auto-executed (${activeLabel}) ${topSignal.side} ${execRes.lots} lots @ $${execRes.price || livePrice}`;
            state.auditLog.unshift({
              id: `mord_${now}`,
              timestamp: now,
              type: "ORDER",
              message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
            });
            void tgOpened({
              accountMode: brokerModeTag,
              side: topSignal.side,
              lots: execRes.lots,
              entryPrice: execRes.price || livePrice,
              stopLoss: topSignal.stopLoss,
              takeProfit: topSignal.tp2,
              strategy: topSignal.strategyLabel,
              balance: activeBrokerSnap.balance,
              equity: activeBrokerSnap.equity,
              riskUsd: Number((execRes.lots * topSignal.slDistance * 100).toFixed(2)),
              riskPct: config.riskPerTradePct,
            });
          } catch (err: any) {
            const errMsg = err?.message || "Unknown error";
            const isMarginErr = errMsg.includes("5006") || errMsg.includes("INSUFFICIENT_MARGIN");
            if (isMarginErr) {
              await appendGoldAudit({
                ts: now,
                type: "order",
                ok: false,
                error: errMsg,
              });
            }
            state.auditLog.unshift({
              id: `merr_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: `${isExnessLive ? "Exness" : "MT5"} auto-order failed: ${errMsg}`,
            });
            const gMargin = globalThis as unknown as { __lastMarginAlertAtByUser?: Map<string, number> };
            if (!gMargin.__lastMarginAlertAtByUser) gMargin.__lastMarginAlertAtByUser = new Map();
            const lastMarginAt = gMargin.__lastMarginAlertAtByUser.get(userId) || 0;
            const shouldNotify =
              !isMarginErr || !lastMarginAt || now - lastMarginAt > 15 * 60_000;
            if (shouldNotify) {
              if (isMarginErr) gMargin.__lastMarginAlertAtByUser.set(userId, now);
              void tgError({
                accountMode: brokerModeTag,
                action: `Auto-Order ${topSignal.side} ${activeBrokerSnap.symbol}`,
                error: errMsg,
                details: `Strategy: ${topSignal.strategyLabel} (${topSignal.confidence}%) | Equity: $${activeBrokerSnap.equity}`,
              });
            }
          }
        } else if (isBinanceLive && binanceCfg && binanceSnap) {
          try {
            const dynMult =
              (config.dynamicSizingEnabled === false
                ? 1.0
                : topSignal.confidence >= 85
                ? 1.4
                : topSignal.confidence >= 75
                ? 1.0
                : 0.65) * throttle.sizeMultiplier;
            const liqClamp = clampSlDistanceInsideLiquidation({
              entryPrice: livePrice,
              slDistance: topSignal.slDistance,
              leverage: binanceCfg.leverage,
              marginType: binanceCfg.marginType,
            });
            const safeSlDist = liqClamp.slDistance;
            const safeStopLoss = Number(
              (topSignal.side === "BUY" ? livePrice - safeSlDist : livePrice + safeSlDist).toFixed(2)
            );
            const riskUsd = Math.max(0.15, equity * (config.riskPerTradePct / 100) * dynMult);
            const rawOz = Number((riskUsd / Math.max(0.5, safeSlDist)).toFixed(3));
            const qtyOz = Math.max(0.002, Math.min(Math.max(0.002, config.maxLots), rawOz));
            const binanceCid = `auto-bn-${topSignal.id}-${now}`;
            const binanceLockOwner = `auto:${binanceCid}`;
            if (!(await acquireGoldLock(binanceLockOwner))) {
              throw new Error("Another gold order is in flight; Binance entry skipped");
            }
            let quantity = 0;
            try {
              const placed = await placeBinanceGoldMarketOrder(binanceCfg, {
                side: topSignal.side,
                qtyOz,
                midPrice: livePrice,
                maxSpreadUsd: config.maxSpreadUsd,
                stopLossPrice: safeStopLoss,
                takeProfitPrice: topSignal.tp2,
                tp1Price: topSignal.tp1,
                tp3Price: topSignal.tp3,
                partialTpEnabled: config.partialTpEnabled !== false,
                partialTp1Pct: config.partialTp1Pct,
                partialTp2Pct: config.partialTp2Pct,
              });
              quantity = placed.quantity;
            } finally {
              await releaseGoldLock(binanceLockOwner);
            }
            topSignal.status = "EXECUTED";
            state.lastAutoOrderAt = now;
            state.lastSignalId = topSignal.id;
            const liveEntryEnv = buildEntryForensicEnv({
              candles,
              overview: analysis.overview,
              side: topSignal.side,
              confidence: topSignal.confidence,
              reason: topSignal.reason,
            });
            const liveJournal = state.liveTradeJournal || [];
            liveJournal.unshift({
              id: `bnj_${now}`,
              side: topSignal.side,
              entryTime: now,
              entryPrice: livePrice,
              lots: quantity,
              strategy: topSignal.strategyLabel,
              entryReason: topSignal.reason,
              origSl: safeStopLoss,
              origTp: topSignal.tp2,
              marketCondition: analysis.overview.conditionLabel,
              newsState: newsLockout.isLocked ? "Restricted" : "Clear",
              entryEnv: liveEntryEnv,
              mfeR: 0,
              maeR: 0,
            });
            state.liveTradeJournal = liveJournal.slice(0, 100);
            // Persist order metadata immediately so a crash/timeout later in the cycle cannot lose it.
            await updateGoldEngineState((cur) => {
              const seenJ = new Set<string>();
              const mergedJ = [...(state.liveTradeJournal || []), ...(cur.liveTradeJournal || [])].filter((j: any) => {
                const k = String(j?.ticket || j?.id || "");
                if (!k || seenJ.has(k)) return false;
                seenJ.add(k);
                return true;
              });
              return {
                ...cur,
                lastAutoOrderAt: Math.max(cur.lastAutoOrderAt || 0, now),
                lastSignalId: topSignal.id,
                liveTradeJournal: mergedJ.slice(0, 100),
              };
            }, userId).catch((err) => console.error("[GoldWorker] Immediate order-state save failed:", err?.message || err));
            autoActionMsg = `Auto-executed (${binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label}) ${topSignal.side} ${quantity} oz @ ~$${livePrice.toFixed(2)}`;
            state.auditLog.unshift({
              id: `bord_${now}`,
              timestamp: now,
              type: "ORDER",
              message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
            });
            void tgOpened({
              accountMode: binanceCfg.isDemo ? "Binance Demo (Auto)" : `${binanceCfg.label} (LIVE Auto)`,
              side: topSignal.side,
              lots: quantity,
              entryPrice: livePrice,
              stopLoss: topSignal.stopLoss,
              takeProfit: topSignal.tp2,
              strategy: topSignal.strategyLabel,
              balance: binanceSnap.balance,
              equity: binanceSnap.equity,
              riskUsd,
              riskPct: config.riskPerTradePct,
            });
          } catch (err: any) {
            const errMsg = err?.message || "Unknown error";
            const isGtxUnfilled = errMsg.includes("GTX_UNFILLED");
            state.auditLog.unshift({
              id: `berr_${now}`,
              timestamp: now,
              type: isGtxUnfilled ? "INFO" : "RISK_GUARD",
              message: isGtxUnfilled ? errMsg.replace("GTX_UNFILLED: ", "") : `Binance auto-order failed: ${errMsg}`,
            });
            if (!isGtxUnfilled) {
              void tgError({
                accountMode: binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label,
                action: `Auto-Order ${topSignal.side} XAUUSDT`,
                error: errMsg,
                details: `Strategy: ${topSignal.strategyLabel} (${topSignal.confidence}%) | Equity: $${binanceSnap.equity}`,
              });
            }
          }
        } else {
          const anyBrokerEnabled = Boolean(
            (exnessCfg?.enabled && exnessCfg.apiKey) ||
              (mt5Cfg?.enabled && mt5Cfg.login) ||
              (binanceCfg?.enabled && binanceCfg.apiKey)
          );
          if (anyBrokerEnabled) {
            state.auditLog.unshift({
              id: `blk_nosnap_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: "Enabled live/demo broker snapshot unavailable â€” refusing silent Local Demo fallback",
            });
          } else {
            const dynMult =
              (config.dynamicSizingEnabled === false
                ? 1.0
                : topSignal.confidence >= 85
                ? 1.4
                : topSignal.confidence >= 75
                ? 1.0
                : 0.65) * throttle.sizeMultiplier;
            const autoDemoCapLots = config.autoEquityLotScalingEnabled
              ? Math.max(0.01, Math.min(1.0, Number(config.autoLotMaxLots) || 0.5))
              : config.maxLots;
            const baseScaledDemoLots = config.autoEquityLotScalingEnabled
              ? computeAutoScaledLots(demoPreMetrics.equity, config)
              : topSignal.suggestedLots;
          const adjLots = Math.max(
            0.01,
            Math.min(autoDemoCapLots, Number((baseScaledDemoLots * (config.autoEquityLotScalingEnabled ? 1.0 : dynMult)).toFixed(2)))
          );
          const entryEnv = buildEntryForensicEnv({
            candles,
            overview: analysis.overview,
            side: topSignal.side,
            confidence: topSignal.confidence,
            reason: topSignal.reason,
          });
          const demoLockOwner = `auto:demo-${topSignal.id}-${now}`;
          if (await acquireGoldLock(demoLockOwner, 25000, userId)) {
            try {
              openLocalDemoMarketOrder(localDemo, {
                side: topSignal.side,
                lots: adjLots,
                midPrice: livePrice,
                slDistance: topSignal.slDistance,
                tpDistance: topSignal.tpDistance,
                tp1: config.partialTpEnabled === false ? undefined : topSignal.tp1,
                tp2: topSignal.tp2,
                tp3: config.partialTpEnabled === false ? undefined : topSignal.tp3,
                strategy: topSignal.strategyLabel,
                marketCondition: analysis.overview.conditionLabel,
                newsState: newsLockout.isLocked ? "Restricted" : "Clear",
                reason: topSignal.reason,
                entryEnv,
              });
            } finally {
              await releaseGoldLock(demoLockOwner, userId);
            }
            topSignal.status = "EXECUTED";
          state.lastAutoOrderAt = now;
          state.lastSignalId = topSignal.id;
          autoActionMsg = `Auto-executed (Local Demo) ${topSignal.side} ${adjLots} lots @ ~$${livePrice.toFixed(2)}`;
          state.auditLog.unshift({
            id: `ord_${now}`,
            timestamp: now,
            type: "ORDER",
            message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
          });
          const mOpen = computeDemoAccountMetrics(localDemo, livePrice);
          void tgOpened({
            accountMode: "Local Demo (Auto)",
            side: topSignal.side,
            lots: adjLots,
            entryPrice: livePrice,
            stopLoss: topSignal.stopLoss,
            takeProfit: topSignal.tp2,
            tp1: topSignal.tp1,
            tp3: topSignal.tp3,
            strategy: topSignal.strategyLabel,
            balance: mOpen.balance,
            equity: mOpen.equity,
            riskUsd: Number((adjLots * topSignal.slDistance * 100).toFixed(2)),
            riskPct: config.riskPerTradePct,
          });
          } else {
            state.auditLog.unshift({
              id: `blk_lock_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: "Another gold order is in flight; Local Demo entry skipped",
            });
          }
          }
        }
      }
    }

    if (cycleTimedOut) {
      // Never let a timed-out cycle overwrite state saved by a newer cycle.
      return { success: false, error: "Engine cycle timed out and was cancelled before saving state", config };
    }

    if (combinedSignals.length > 0) {
      const existingIds = new Set(state.signals.map((s) => s.id));
      const fresh = combinedSignals.filter((s) => !existingIds.has(s.id));
      if (fresh.length > 0) {
        state.signals = [...fresh, ...state.signals].slice(0, 60);
      }
    }

    await Promise.all([
      updateGoldEngineState((cur) => {
        const seenAudit = new Set<string>();
        const mergedAudit = [...state.auditLog, ...(cur.auditLog || [])].filter((item) => {
          if (!item?.id || seenAudit.has(item.id)) return false;
          seenAudit.add(item.id);
          return true;
        });
        mergedAudit.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const seenJournal = new Set<string>();
        const mergedJournal = [...(state.liveTradeJournal || []), ...(cur.liveTradeJournal || [])].filter((j: any) => {
          const k = String(j?.ticket || j?.id || "");
          if (!k || seenJournal.has(k)) return false;
          seenJournal.add(k);
          return true;
        });
        return {
          ...cur,
          ...state,
          liveTradeJournal: mergedJournal.slice(0, 100),
          liveTradeNotes: { ...(cur.liveTradeNotes || {}), ...(state.liveTradeNotes || {}) },
          lastAutoOrderAt: Math.max(cur.lastAutoOrderAt || 0, state.lastAutoOrderAt || 0),
          auditLog: mergedAudit,
        };
      }, userId),
      saveLocalDemoAccount(localDemo, userId),
    ]);

    const demoMetrics = computeDemoAccountMetrics(localDemo, livePrice);
    const performance = buildStrategyPerformanceSummary(localDemo.closedTrades);
    const forensics = buildLiveTradeForensics(localDemo.closedTrades);

    const rawBinanceTrades =
      isBinanceLive && binanceCfg ? await getBinanceGoldTrades(binanceCfg).catch(() => []) : [];
    const rawExnessTrades =
      isExnessLive && exnessCfg
        ? cachedLiveDealsBroker === "exness" && cachedLiveDeals
          ? cachedLiveDeals
          : await getExnessGoldTrades(exnessCfg).catch(() => [])
        : [];
    const rawMt5Trades =
      isMt5Live && mt5Cfg
        ? cachedLiveDealsBroker === "mt5" && cachedLiveDeals
          ? cachedLiveDeals
          : await getMt5GoldTrades(mt5Cfg).catch(() => [])
        : [];
    const journalList = state.liveTradeJournal || [];
    const liveNotesMap = state.liveTradeNotes || {};

    const enrichLiveTrades = (rawTrades: any[], fallbackLabel: string, fallbackReason: string) =>
      rawTrades.map((bt) => {
        const matched =
          journalList.find(
            (j) =>
              j.side === bt.side &&
              Math.abs(j.entryTime - bt.entryTime) <= 10 * 60_000 &&
              Math.abs(j.entryPrice - bt.entryPrice) <= 8
          ) ||
          journalList.find(
            (j) => j.side === bt.side && Math.abs(j.entryTime - bt.entryTime) <= 20 * 60_000
          );

        if (matched) {
          const origRiskDist = matched.origSl ? Math.max(0.05, Math.abs(bt.entryPrice - matched.origSl)) : 0;
          const origRiskUsd = origRiskDist > 0 ? origRiskDist * bt.lots * 100 : 0;
          const rMultiple = origRiskUsd > 0 ? Number((bt.netPnl / origRiskUsd).toFixed(2)) : 0;
          const mfeR = Number((matched.mfeR ?? 0).toFixed(2));
          const maeR = Number((matched.maeR ?? 0).toFixed(2));
          const priceMove = Math.abs(bt.exitPrice - bt.entryPrice);
          let exitReason = bt.netPnl > 0 ? (priceMove <= 0.6 ? "Breakeven / Trailed SL" : "Trailed SL / Closed in Profit") : "Stop Loss / Reversal";
          if (matched.origSl && Math.abs(bt.exitPrice - matched.origSl) <= 1.2 && bt.netPnl <= 0) {
            exitReason = "Stop Loss Hit";
          } else if (matched.origTp && Math.abs(bt.exitPrice - matched.origTp) <= 1.5 && bt.netPnl > 0) {
            exitReason = "Take Profit Hit";
          } else if (bt.netPnl > 0 && matched.origTp && priceMove > 0.6) {
            exitReason = "Trailed SL (Locked Profit)";
          }
          const { forensicDiagnosis, lossCauses } = diagnoseTradeForensics({
            side: bt.side,
            netPnl: bt.netPnl,
            rMultiple,
            mfeR,
            maeR,
            strategy: matched.strategy,
            exitReason,
            newsState: matched.newsState,
            entryEnv: matched.entryEnv,
          });
          return {
            ...bt,
            strategy: matched.strategy,
            entryReason: matched.entryReason,
            exitReason,
            origSl: matched.origSl,
            origTp: matched.origTp,
            marketCondition: matched.marketCondition,
            newsState: matched.newsState,
            rMultiple,
            mfeR,
            maeR,
            entryEnv: matched.entryEnv,
            forensicDiagnosis,
            lossCauses,
            userNotes: liveNotesMap[String(bt.dealId)] ?? "",
          };
        }

        const fallback = diagnoseFallbackLiveTrade({
          side: bt.side,
          lots: bt.lots,
          entryPrice: bt.entryPrice,
          exitPrice: bt.exitPrice,
          commission: bt.commission,
          netPnl: bt.netPnl,
          entryTime: bt.entryTime,
          exitTime: bt.timestamp,
        });
        return {
          ...bt,
          strategy: fallbackLabel,
          entryReason: fallbackReason,
          exitReason: fallback.exitReason,
          marketCondition: "Live Market",
          newsState: "N/A",
          rMultiple: 0,
          mfeR: 0,
          maeR: 0,
          forensicDiagnosis: fallback.forensicDiagnosis,
          lossCauses: fallback.lossCauses,
          userNotes: liveNotesMap[String(bt.dealId)] ?? "",
        };
      });

    const binanceTrades = enrichLiveTrades(rawBinanceTrades, "Binance Live", "Executed on Binance Futures");
    const binanceForensics = buildLiveTradeForensics(binanceTrades as any);
    const exnessTrades = enrichLiveTrades(rawExnessTrades, exnessCfg?.label || "Exness", "Executed on Exness Trader API");
    const exnessForensics = buildLiveTradeForensics(exnessTrades as any);
    const mt5Trades = enrichLiveTrades(rawMt5Trades, mt5Cfg?.label || "MT5", "Executed on MetaTrader 5");
    const mt5Forensics = buildLiveTradeForensics(mt5Trades as any);

    return {
      success: true,
      config,
      candles,
      overview: analysis.overview,
      conflictSummary: analysis.conflictSummary,
      news: {
        macro,
        lockout: newsLockout,
        restrictions: newsRestrictions,
      },
      localDemo: {
        settings: localDemo.settings,
        metrics: demoMetrics,
        pendingOrders: localDemo.pendingOrders,
        closedTrades: localDemo.closedTrades,
        performance,
        forensics,
      },
      binance: {
        connected: isBinanceLive,
        hasCredentials: Boolean(binanceCfg?.apiKey),
        enabled: Boolean(binanceCfg?.enabled),
        isDemo: Boolean(binanceCfg?.isDemo),
        label: binanceCfg?.label || "Binance Sub-Account",
        leverage: binanceCfg?.leverage ?? 100,
        marginType: binanceCfg?.marginType || "ISOLATED",
        maxMarginRatioPct: binanceCfg?.maxMarginRatioPct ?? 0.3,
        snapshot: binanceSnap,
        trades: binanceTrades,
        forensics: binanceForensics,
      },
      exness: {
        connected: Boolean(exnessSnap),
        hasCredentials: Boolean(exnessCfg?.apiKey && exnessCfg?.accountId),
        enabled: Boolean(exnessCfg?.enabled),
        isDemo: Boolean(exnessCfg?.isDemo),
        label: exnessCfg?.label || "Exness API",
        accountId: exnessCfg?.accountId || "",
        gatewayUrl: exnessCfg?.gatewayUrl || "https://api.exness.com",
        accessPoint: exnessCfg?.accessPoint || "",
        symbol: exnessSnap?.symbol || exnessCfg?.symbol || "XAUUSD",
        leverage: exnessSnap?.leverage ?? 200,
        snapshot: exnessSnap,
        trades: exnessTrades,
        forensics: exnessForensics,
      },
      mt5: {
        connected: Boolean(mt5Snap),
        hasCredentials: Boolean(mt5Cfg?.login),
        enabled: Boolean(mt5Cfg?.enabled),
        isDemo: Boolean(mt5Cfg?.isDemo),
        label: mt5Cfg?.label || "MT5",
        login: mt5Cfg?.login || "",
        server: mt5Cfg?.server || "",
        symbol: mt5Snap?.symbol || mt5Cfg?.symbol || "XAUUSD",
        leverage: mt5Snap?.leverage ?? 100,
        snapshot: mt5Snap,
        trades: mt5Trades,
        forensics: mt5Forensics,
      },
      telemetry: {
        price: Number(livePrice.toFixed(2)),
        atr: analysis.overview.atr,
        rsi: analysis.overview.rsi,
        vwap: analysis.overview.vwap,
        session: analysis.overview.session,
        bias: analysis.overview.h1,
      },
      activeSignals: [...combinedSignals].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
      readiness: (analysis as any).readiness || null,
      tradeStatus: (() => {
        const feedMeta = getLastGoldFeedMeta();
        const reasons: string[] = [];
        const actionableCount = combinedSignals.filter((s) => s.status === "ACTIVE").length;
        const filteredCount = combinedSignals.filter((s) => s.status === "CONFLICT_FILTERED").length;
        const blockedCount = combinedSignals.filter((s) => s.status === "BLOCKED_RISK").length;
        const openPosCount = (activeBrokerSnap?.positions || []).length;

        if (newsLockout.isLocked) reasons.push(`News Lockout (${newsLockout.reason || "High-Impact Event"})`);
        if (config.mode !== "FULL_AUTO") reasons.push(`Bot Mode is ${config.mode} (not FULL_AUTO)`);
        if (openPosCount >= (config.maxOpenPositions || 1)) {
          reasons.push(`Open Position Cap reached (${openPosCount}/${config.maxOpenPositions || 1})`);
        }
        if (config.skipDeadChop && analysis.overview.adx < 16) {
          reasons.push(`Low ADX Chop (${analysis.overview.adx.toFixed(1)} < 16) â€” Chop filter active`);
        }
        if (filteredCount > 0 && actionableCount === 0) {
          reasons.push(`BUY & SELL conflicted on this bar (${filteredCount} conflict-filtered)`);
        }
        if (blockedCount > 0 && actionableCount === 0) {
          const blk = combinedSignals.find((s) => s.status === "BLOCKED_RISK")?.blockReason;
          if (blk) reasons.push(blk);
        }
        if (reasons.length === 0 && actionableCount === 0) {
          reasons.push(
            `Scanning ${(config.enabledTimeframes || [config.timeframe]).join("/")} (${config.enabledStrategies?.length || 0} strategies): waiting for clean setup`
          );
        }
        const status =
          actionableCount > 0
            ? "READY"
            : newsLockout.isLocked || blockedCount > 0
              ? "BLOCKED"
              : "WAITING_SETUP";
        const headline =
          actionableCount > 0
            ? `${actionableCount} Actionable Setup${actionableCount > 1 ? "s" : ""} Ready`
            : reasons[0];
        return {
          status,
          headline,
          reasons,
          feedSource: feedMeta?.source || "YAHOO_GOLD",
          session: analysis.overview.session,
          condition: analysis.overview.condition,
          atr: analysis.overview.atr,
          adx: analysis.overview.adx,
          spreadUsd: activeBrokerSnap?.spot?.spread ?? null,
        };
      })(),
      signalHistory: [...state.signals].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
      effectiveStyle,
      detectedCommission: detectBrokerCommissionPer001Lot(
        isExnessLive ? exnessTrades : isMt5Live ? mt5Trades : [],
        scalpCfg.commissionPer001Lot
      ),
      styleStats: (() => {
        const closed = isSpotBrokerLive
          ? (state.liveStrategyTrades || []).map((t) => ({ strategy: t.strategy || "", netPnl: t.netPnl }))
          : (localDemo.closedTrades || []).map((t) => ({ strategy: t.strategy || "", netPnl: t.netPnl }));
        const isScalpTrade = (name: string) =>
          /scalp/i.test(name) || SCALP_STRATEGY_IDS.some((id) => name.includes(id));
        const calc = (arr: typeof closed) => {
          const wins = arr.filter((t) => t.netPnl > 0).length;
          const losses = arr.filter((t) => t.netPnl < 0).length;
          const netPnl = Number(arr.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
          return {
            trades: arr.length,
            wins,
            losses,
            winRate: arr.length > 0 ? Number(((wins / arr.length) * 100).toFixed(1)) : 0,
            netPnl,
          };
        };
        return {
          scalp: calc(closed.filter((t) => isScalpTrade(t.strategy))),
          intraday: calc(closed.filter((t) => !isScalpTrade(t.strategy))),
        };
      })(),
      auditLog: state.auditLog,
      autoActionMsg,
      workerStatus: getGoldBackgroundWorkerStatus(),
    };
  })();

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let forceReleaseHandle: ReturnType<typeof setTimeout> | null = null;
  let runGuard: Promise<void>;
  const releaseCycleLock = () => {
    if (forceReleaseHandle) {
      clearTimeout(forceReleaseHandle);
      forceReleaseHandle = null;
    }
    if (g.__goldCycleInFlightByUser!.get(userId) === runGuard) g.__goldCycleInFlightByUser!.delete(userId);
    if (isAdminUser && g.__goldCycleInFlight === runGuard) g.__goldCycleInFlight = null;
  };
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      cycleTimedOut = true;
      reject(new Error("Gold engine cycle timed out after 45s"));
      // Hard ceiling: if the underlying work never settles, free the worker after 2 minutes total.
      forceReleaseHandle = setTimeout(releaseCycleLock, 75_000);
      if (typeof (forceReleaseHandle as any).unref === "function") (forceReleaseHandle as any).unref();
    }, 45_000);
  });
  // Prevent unhandled rejection if exec settles after timeout wins the race
  exec.catch(() => {});
  // Hold the in-flight lock until the real work ends (not just until the 45s wait ends),
  // so the next 15s tick can never start a second cycle beside a slow one.
  runGuard = exec
    .then(
      () => {},
      () => {}
    )
    .finally(releaseCycleLock);
  g.__goldCycleInFlightByUser!.set(userId, runGuard);
  if (isAdminUser) g.__goldCycleInFlight = runGuard;
  try {
    const result = await Promise.race([exec, timeoutPromise]);
    // Cache every finished cycle (success or skip) so read-only polling can serve the latest state.
    const wrapped = { result, finishedAt: Date.now() };
    g.__goldLastCycleByUser!.set(userId, wrapped);
    if (isAdminUser) g.__goldLastCycleResult = wrapped;
    return result;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}
