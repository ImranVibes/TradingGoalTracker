import {
  amendCTraderPositionSLTP,
  fetchAccountSnapshot,
  fetchCTraderGoldCandles,
  fetchFallbackGoldCandles,
  getActiveSelection,
  getValidAccessToken,
  GoldCandle,
  placeCTraderMarketOrder,
} from "@/lib/ctrader";
import {
  analyzeGoldSignals,
  getCurrentTradingSession,
  getGoldEngineState,
  getGoldPortalConfig,
  saveGoldEngineState,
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
  computeDemoAccountMetrics,
  getLocalDemoAccount,
  openLocalDemoMarketOrder,
  processLocalDemoTick,
  saveLocalDemoAccount,
} from "@/lib/goldDemoAccount";
import { notifyGoldError, notifyGoldTradeClosed, notifyGoldTradeOpened } from "@/lib/goldTelegram";
import {
  amendBinanceGoldSLTP,
  BinanceGoldSnapshot,
  getBinanceDailyRiskStats,
  getBinanceGoldSnapshot,
  getGoldBinanceConfig,
  placeBinanceGoldMarketOrder,
} from "@/lib/goldBinance";
import {
  detectBinancePartialTpTriggered,
  evaluateDirectionalExposure,
  evaluateLiveCircuitBreaker,
} from "@/lib/goldRiskGuards";
import { getGoldDailySeasonalityReport } from "@/lib/goldSeasonality";

const htfCache: Record<string, { candles: GoldCandle[]; fetchedAt: number }> = {};
let binancePartialTracker: {
  side: "BUY" | "SELL";
  entryPrice: number;
  qty: number;
  tpOrdersCount: number;
} | null = null;

async function getCachedHtfCandles(tf: "1h" | "4h" | "1d", ttlMs: number): Promise<GoldCandle[]> {
  const entry = htfCache[tf];
  if (entry && Date.now() - entry.fetchedAt < ttlMs) {
    return entry.candles;
  }
  const candles = await fetchFallbackGoldCandles(tf, 120);
  if (candles.length > 0) {
    htfCache[tf] = { candles, fetchedAt: Date.now() };
  }
  return candles;
}

const g = globalThis as unknown as {
  __goldCycleInFlight?: Promise<any> | null;
  __goldBgWorkerStarted?: boolean;
  __goldBgWorkerStats?: {
    running: boolean;
    startedAt: number;
    lastRunAt: number | null;
    cyclesCount: number;
    lastError: string | null;
  };
};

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

  const runTick = async () => {
    try {
      await runGoldEngineCycle();
      if (g.__goldBgWorkerStats) {
        g.__goldBgWorkerStats.lastRunAt = Date.now();
        g.__goldBgWorkerStats.cyclesCount += 1;
        g.__goldBgWorkerStats.lastError = null;
      }
    } catch (err: any) {
      if (g.__goldBgWorkerStats) {
        g.__goldBgWorkerStats.lastRunAt = Date.now();
        g.__goldBgWorkerStats.lastError = err?.message || "Worker tick error";
      }
      void notifyGoldError({
        accountMode: "24/7 Cloud Worker",
        action: "Background Cycle",
        error: err?.message || "Unknown worker error",
      });
    }
  };

  // Initial warm-up run after 4s, then every 15s 24/7
  setTimeout(() => void runTick(), 4000);
  const timer = setInterval(() => void runTick(), 15_000);
  if (typeof (timer as any).unref === "function") {
    (timer as any).unref();
  }
}

export async function runGoldEngineCycle(timeframeOverride?: string) {
  if (g.__goldCycleInFlight) {
    return g.__goldCycleInFlight;
  }

  const exec = (async () => {
    const config = await getGoldPortalConfig();
    const state = await getGoldEngineState();
    const timeframe = (timeframeOverride || config.timeframe) as
      | "1m"
      | "5m"
      | "15m"
      | "30m"
      | "1h"
      | "4h"
      | "1d";

    const accessToken = await getValidAccessToken();
    const active = await getActiveSelection();
    const binanceCfg = await getGoldBinanceConfig();

    let snapshot = null;
    let binanceSnap: BinanceGoldSnapshot | null = null;
    let candles: GoldCandle[] = [];

    if (binanceCfg?.enabled && binanceCfg.apiKey) {
      try {
        binanceSnap = await getBinanceGoldSnapshot(binanceCfg);
      } catch (err: any) {
        void notifyGoldError({
          accountMode: binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label,
          action: "Account Sync (XAUUSDT)",
          error: err?.message || "Failed to fetch Binance snapshot",
        });
      }
    }

    if (accessToken && active) {
      try {
        snapshot = await fetchAccountSnapshot(active.ctidTraderAccountId, active.isLive, accessToken);
        candles = await fetchCTraderGoldCandles(
          active.ctidTraderAccountId,
          active.isLive,
          accessToken,
          timeframe,
          240
        );
      } catch {}
    }

    const [fallbackCandles, h1Candles, h4Candles, d1Candles, cal, macro, newsRestrictions, localDemo, seasonality] =
      await Promise.all([
        candles.length === 0 ? fetchFallbackGoldCandles(timeframe, 240) : Promise.resolve([]),
        getCachedHtfCandles("1h", 60 * 1000),
        getCachedHtfCandles("4h", 3 * 60 * 1000),
        getCachedHtfCandles("1d", 10 * 60 * 1000),
        fetchEconomicCalendar(),
        fetchMacroMarketSnapshot(),
        getNewsRestrictions(),
        getLocalDemoAccount(),
        config.dayOfWeekBiasEnabled !== false ? getGoldDailySeasonalityReport().catch(() => null) : Promise.resolve(null),
      ]);

    if (candles.length === 0) {
      candles = fallbackCandles;
    }

    const livePrice = binanceSnap?.spot?.mid || snapshot?.spot?.mid || candles[candles.length - 1]?.close || 2650;
    const isBinanceLive = Boolean(binanceCfg?.enabled && binanceSnap);
    const isCTraderLive = !isBinanceLive && Boolean(accessToken && active && snapshot);

    // Always process Local Demo ticks (SL / TP1 / TP2 / TP3 / Break-Even / Trailing)
    const demoPreMetrics = computeDemoAccountMetrics(localDemo, livePrice);
    const equity = isBinanceLive ? binanceSnap!.equity : isCTraderLive ? snapshot!.equity : demoPreMetrics.equity;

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
    let combinedSignals = analysis.signals.map((s) => ({ ...s, id: `${s.id}_${timeframe}` }));
    if (extraTfs.length > 0) {
      const extraResults = await Promise.all(
        extraTfs.map(async (etf) => {
          try {
            const ec = await fetchFallbackGoldCandles(etf, 240);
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
            return ea.signals.map((s) => ({ ...s, id: `${s.id}_${etf}` }));
          } catch {
            return [];
          }
        })
      );
      for (const arr of extraResults) combinedSignals.push(...arr);
      combinedSignals.sort((a, b) => b.confidence - a.confidence);
    }

    const newsLockout = evaluateNewsLockout(cal.events, newsRestrictions);

    // Tick local demo open positions & pending orders
    const prevClosedCount = localDemo.closedTrades.length;
    const tickRes = processLocalDemoTick(localDemo, livePrice, analysis.overview.atr, {
      autoBreakeven: config.autoBreakeven,
      autoTrailingStop: config.autoTrailingStop,
      partialTp1Pct: config.partialTpEnabled === false ? 0 : config.partialTp1Pct ?? 30,
      partialTp2Pct: config.partialTpEnabled === false ? 0 : config.partialTp2Pct ?? 30,
    });
    const newlyClosedCount = localDemo.closedTrades.length - prevClosedCount;
    if (newlyClosedCount > 0) {
      const mAfter = computeDemoAccountMetrics(localDemo, livePrice);
      for (const ct of localDemo.closedTrades.slice(0, newlyClosedCount)) {
        const roiPct = mAfter.balance > 0 ? (ct.netPnl / Math.max(1, mAfter.balance - ct.netPnl)) * 100 : 0;
        void notifyGoldTradeClosed({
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

    let autoActionMsg: string | null = null;
    if (config.mode === "FULL_AUTO") {
      const now = Date.now();
      const session = getCurrentTradingSession().session;
      const sessionAllowed =
        (session === "ASIAN" && config.allowAsianSession) ||
        (session === "LONDON" && config.allowLondonSession) ||
        ((session === "NEW_YORK" || session === "NY_OVERLAP") && config.allowNySession);

      if (isBinanceLive && binanceSnap && binanceCfg) {
        if (binanceSnap.positions.length === 0) {
          binancePartialTracker = null;
        }
        for (const pos of binanceSnap.positions) {
          if (!pos.stopLoss || !livePrice) continue;
          const origRiskDist = Math.abs(pos.entryPrice - pos.stopLoss);
          if (origRiskDist <= 0.2) continue;
          const favMove = pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;

          const partialHit =
            binancePartialTracker &&
            binancePartialTracker.side === pos.side &&
            Math.abs(binancePartialTracker.entryPrice - pos.entryPrice) < 0.5 &&
            detectBinancePartialTpTriggered({
              prevQty: binancePartialTracker.qty,
              currentQty: pos.lots,
              prevTpOrdersCount: binancePartialTracker.tpOrdersCount,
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
              } catch {}
            }
          }

          binancePartialTracker = {
            side: pos.side,
            entryPrice: pos.entryPrice,
            qty: Math.max(binancePartialTracker?.qty ?? 0, pos.lots),
            tpOrdersCount: Math.max(binancePartialTracker?.tpOrdersCount ?? 0, binanceSnap.tpOrdersCount),
          };

          if (config.autoTrailingStop && favMove >= origRiskDist * 1.5) {
            const trailDist = Math.max(1.2, analysis.overview.atr * 1.3);
            const targetSl = Number((pos.side === "BUY" ? livePrice - trailDist : livePrice + trailDist).toFixed(2));
            const improves = pos.side === "BUY" ? targetSl > pos.stopLoss + 0.3 : targetSl < pos.stopLoss - 0.3;
            if (improves) {
              try {
                await amendBinanceGoldSLTP(binanceCfg, pos.side, targetSl, pos.takeProfit);
                state.auditLog.unshift({
                  id: `btr_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: `[Binance] Trailed ${pos.side} SL tighter to $${targetSl}.`,
                });
              } catch {}
            }
          }
        }
      }

      if (isCTraderLive && snapshot) {
        for (const pos of snapshot.positions) {
          if (!pos.stopLoss || !livePrice) continue;
          const origRiskDist = Math.abs(pos.entryPrice - pos.stopLoss);
          if (origRiskDist <= 0.2) continue;
          const favMove = pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;

          if (config.autoBreakeven && favMove >= origRiskDist * 0.7) {
            const beBuffer = Math.max(0.2, origRiskDist * 0.1);
            const bePrice = Number((pos.side === "BUY" ? pos.entryPrice + beBuffer : pos.entryPrice - beBuffer).toFixed(2));
            const improves = pos.side === "BUY" ? pos.stopLoss < pos.entryPrice : pos.stopLoss > pos.entryPrice;
            if (improves) {
              try {
                await amendCTraderPositionSLTP({
                  ctidTraderAccountId: active!.ctidTraderAccountId,
                  isLive: active!.isLive,
                  accessToken: accessToken!,
                  positionId: pos.positionId,
                  stopLoss: bePrice,
                  takeProfit: pos.takeProfit,
                });
                state.auditLog.unshift({
                  id: `be_${pos.positionId}_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: `Moved #${pos.positionId} (${pos.side}) SL to Breakeven+ ($${bePrice}) at 0.7R.`,
                });
              } catch {}
            }
          }

          if (config.autoTrailingStop && favMove >= origRiskDist * 1.5) {
            const trailDist = Math.max(1.2, analysis.overview.atr * 1.3);
            const targetSl = Number((pos.side === "BUY" ? livePrice - trailDist : livePrice + trailDist).toFixed(2));
            const improves = pos.side === "BUY" ? targetSl > pos.stopLoss + 0.3 : targetSl < pos.stopLoss - 0.3;
            if (improves) {
              try {
                await amendCTraderPositionSLTP({
                  ctidTraderAccountId: active!.ctidTraderAccountId,
                  isLive: active!.isLive,
                  accessToken: accessToken!,
                  positionId: pos.positionId,
                  stopLoss: targetSl,
                  takeProfit: pos.takeProfit,
                });
                state.auditLog.unshift({
                  id: `tr_${pos.positionId}_${now}`,
                  timestamp: now,
                  type: "SLTP_MANAGE",
                  message: `Trailed #${pos.positionId} (${pos.side}) SL tighter to $${targetSl}.`,
                });
              } catch {}
            }
          }
        }
      }

      const topSignal = combinedSignals.find((s) => s.status === "ACTIVE");
      if (topSignal && topSignal.id !== state.lastSignalId) {
        const cooldownMs = config.cooldownMinutes * 60 * 1000;
        const spread = isBinanceLive
          ? binanceSnap?.spot?.spread ?? 0.25
          : isCTraderLive
          ? snapshot?.spot?.spread ?? 0.3
          : localDemo.settings.spreadUsd;
        const openCount = isBinanceLive
          ? binanceSnap!.positions.length
          : isCTraderLive
          ? snapshot!.positions.length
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

        let blockReason: string | null = null;
        if (newsLockout.isLocked) blockReason = newsLockout.reason;
        else if (postNewsSpike)
          blockReason = `Post-news volatility cooling down (${recentHighNews!.title}: range $${lastRange.toFixed(1)} > 2.2x ATR)`;
        else if (!sessionAllowed) blockReason = `Session (${session}) disabled in settings`;
        else if (openCount >= config.maxOpenPositions)
          blockReason = `Max open positions (${config.maxOpenPositions}) reached`;
        else if (spread > config.maxSpreadUsd)
          blockReason = `Spread ($${spread.toFixed(2)}) > Max ($${config.maxSpreadUsd.toFixed(2)})`;
        else if (now - state.lastAutoOrderAt < cooldownMs)
          blockReason = `Cooldown active (${config.cooldownMinutes}m)`;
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
          const openList = isBinanceLive && binanceSnap
            ? binanceSnap.positions
            : isCTraderLive && snapshot
            ? snapshot.positions
            : localDemo.positions;
          const dirCheck = evaluateDirectionalExposure({
            openPositions: openList,
            newSide: topSignal.side,
            newPrice: livePrice,
            atr: analysis.overview.atr,
            maxOpenPositions: config.maxOpenPositions,
          });
          if (dirCheck.blocked) {
            blockReason = dirCheck.reason || "Directional exposure cap reached";
          }
        }

        if (!blockReason && isBinanceLive && binanceSnap && binanceCfg) {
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
              maxConsecutiveLosses: localDemo.settings.maxConsecutiveLosses,
            });
            if (cb.blocked) blockReason = cb.reason || "Live circuit breaker triggered";
          }
        } else if (!blockReason && isCTraderLive && snapshot) {
          const cb = evaluateLiveCircuitBreaker({
            equity: snapshot.equity,
            balance: snapshot.balance,
            dailyPnl: snapshot.equity - snapshot.balance,
            consecutiveLosses: 0,
            maxDailyLossPct: config.maxDailyLossPct,
            maxDrawdownPct: localDemo.settings.maxDrawdownPct,
          });
          if (cb.blocked) blockReason = cb.reason || "cTrader circuit breaker triggered";
        } else if (!blockReason && !isCTraderLive && !isBinanceLive) {
          if (demoPreMetrics.dailyPnl <= -(localDemo.balance * (config.maxDailyLossPct / 100))) {
            blockReason = `Daily loss limit (${config.maxDailyLossPct}%) reached`;
          } else if (demoPreMetrics.drawdownPct >= localDemo.settings.maxDrawdownPct) {
            blockReason = `Max drawdown (${localDemo.settings.maxDrawdownPct}%) reached`;
          } else if (demoPreMetrics.consecutiveLosses >= localDemo.settings.maxConsecutiveLosses) {
            blockReason = `Max consecutive losses (${localDemo.settings.maxConsecutiveLosses}) reached`;
          } else if (demoPreMetrics.marginUsagePct >= localDemo.settings.maxMarginUsagePct) {
            blockReason = `Margin usage (${demoPreMetrics.marginUsagePct}%) exceeds cap`;
          }
        }

        if (blockReason) {
          topSignal.status = "BLOCKED_RISK";
          topSignal.blockReason = blockReason;
          state.auditLog.unshift({
            id: `blk_${now}`,
            timestamp: now,
            type: "RISK_GUARD",
            message: `Blocked ${topSignal.side} (${topSignal.strategyLabel}): ${blockReason}`,
          });
        } else if (isBinanceLive && binanceCfg && binanceSnap) {
          try {
            const dynMult =
              config.dynamicSizingEnabled === false
                ? 1.0
                : topSignal.confidence >= 85
                ? 1.4
                : topSignal.confidence >= 75
                ? 1.0
                : 0.65;
            const riskUsd = Math.max(0.15, equity * (config.riskPerTradePct / 100) * dynMult);
            const qtyOz = Math.max(0.002, Number((riskUsd / Math.max(0.5, topSignal.slDistance)).toFixed(3)));
            const { quantity } = await placeBinanceGoldMarketOrder(binanceCfg, {
              side: topSignal.side,
              qtyOz,
              midPrice: livePrice,
              maxSpreadUsd: config.maxSpreadUsd,
              stopLossPrice: topSignal.stopLoss,
              takeProfitPrice: topSignal.tp2,
              tp1Price: topSignal.tp1,
              tp3Price: topSignal.tp3,
              partialTpEnabled: config.partialTpEnabled !== false,
              partialTp1Pct: config.partialTp1Pct,
              partialTp2Pct: config.partialTp2Pct,
            });
            topSignal.status = "EXECUTED";
            state.lastAutoOrderAt = now;
            state.lastSignalId = topSignal.id;
            autoActionMsg = `Auto-executed (${binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label}) ${topSignal.side} ${quantity} oz @ ~$${livePrice.toFixed(2)}`;
            state.auditLog.unshift({
              id: `bord_${now}`,
              timestamp: now,
              type: "ORDER",
              message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
            });
            void notifyGoldTradeOpened({
              accountMode: binanceCfg.isDemo ? "Binance Demo (Auto)" : `${binanceCfg.label} (LIVE Auto)`,
              side: topSignal.side,
              lots: quantity,
              entryPrice: livePrice,
              stopLoss: topSignal.stopLoss,
              takeProfit: topSignal.tp2,
              tp1: topSignal.tp1,
              tp3: topSignal.tp3,
              strategy: topSignal.strategyLabel,
              balance: binanceSnap.balance,
              equity: binanceSnap.equity,
              riskUsd,
              riskPct: config.riskPerTradePct,
            });
          } catch (err: any) {
            const errMsg = err?.message || "Unknown error";
            state.auditLog.unshift({
              id: `berr_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: `Binance auto-order failed: ${errMsg}`,
            });
            void notifyGoldError({
              accountMode: binanceCfg.isDemo ? "Binance Demo" : binanceCfg.label,
              action: `Auto-Order ${topSignal.side} XAUUSDT`,
              error: errMsg,
              details: `Strategy: ${topSignal.strategyLabel} (${topSignal.confidence}%) | Equity: $${binanceSnap.equity}`,
            });
          }
        } else if (isCTraderLive) {
          try {
            await placeCTraderMarketOrder({
              ctidTraderAccountId: active!.ctidTraderAccountId,
              isLive: active!.isLive,
              accessToken: accessToken!,
              side: topSignal.side,
              lots: topSignal.suggestedLots,
              stopLossDistance: topSignal.slDistance,
              takeProfitDistance: topSignal.tpDistance,
              comment: `Auto:${topSignal.strategy}`,
            });
            topSignal.status = "EXECUTED";
            state.lastAutoOrderAt = now;
            state.lastSignalId = topSignal.id;
            autoActionMsg = `Auto-executed (cTrader) ${topSignal.side} ${topSignal.suggestedLots} lots @ ~$${topSignal.entryPrice}`;
            state.auditLog.unshift({
              id: `ord_${now}`,
              timestamp: now,
              type: "ORDER",
              message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
            });
            void notifyGoldTradeOpened({
              accountMode: active!.isLive ? "cTrader LIVE (Auto)" : "cTrader Demo (Auto)",
              side: topSignal.side,
              lots: topSignal.suggestedLots,
              entryPrice: topSignal.entryPrice,
              stopLoss: topSignal.stopLoss,
              takeProfit: topSignal.tp2,
              tp1: topSignal.tp1,
              tp3: topSignal.tp3,
              strategy: topSignal.strategyLabel,
              balance: snapshot!.balance,
              equity: snapshot!.equity,
              riskUsd: topSignal.estimatedRiskUsd,
              riskPct: config.riskPerTradePct,
            });
          } catch (err: any) {
            const errMsg = err?.message || "Unknown error";
            state.auditLog.unshift({
              id: `err_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: `cTrader auto-order failed: ${errMsg}`,
            });
            void notifyGoldError({
              accountMode: active!.isLive ? "cTrader LIVE" : "cTrader Demo",
              action: `Auto-Order ${topSignal.side} XAUUSD`,
              error: errMsg,
            });
          }
        } else {
          const dynMult =
            config.dynamicSizingEnabled === false
              ? 1.0
              : topSignal.confidence >= 85
              ? 1.4
              : topSignal.confidence >= 75
              ? 1.0
              : 0.65;
          const adjLots = Math.max(
            0.01,
            Math.min(config.maxLots, Number((topSignal.suggestedLots * dynMult).toFixed(2)))
          );
          const entryEnv = buildEntryForensicEnv({
            candles,
            overview: analysis.overview,
            side: topSignal.side,
            confidence: topSignal.confidence,
            reason: topSignal.reason,
          });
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
          topSignal.status = "EXECUTED";
          state.lastAutoOrderAt = now;
          state.lastSignalId = topSignal.id;
          autoActionMsg = `Auto-executed (Local Demo) ${topSignal.side} ${topSignal.suggestedLots} lots @ ~$${livePrice.toFixed(2)}`;
          state.auditLog.unshift({
            id: `ord_${now}`,
            timestamp: now,
            type: "ORDER",
            message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
          });
          const mOpen = computeDemoAccountMetrics(localDemo, livePrice);
          void notifyGoldTradeOpened({
            accountMode: "Local Demo (Auto)",
            side: topSignal.side,
            lots: topSignal.suggestedLots,
            entryPrice: livePrice,
            stopLoss: topSignal.stopLoss,
            takeProfit: topSignal.tp2,
            tp1: topSignal.tp1,
            tp3: topSignal.tp3,
            strategy: topSignal.strategyLabel,
            balance: mOpen.balance,
            equity: mOpen.equity,
            riskUsd: topSignal.estimatedRiskUsd,
            riskPct: config.riskPerTradePct,
          });
        }
      }
    }

    if (combinedSignals.length > 0) {
      const existingIds = new Set(state.signals.map((s) => s.id));
      const fresh = combinedSignals.filter((s) => !existingIds.has(s.id));
      if (fresh.length > 0) {
        state.signals = [...fresh, ...state.signals].slice(0, 60);
      }
    }

    await Promise.all([saveGoldEngineState(state), saveLocalDemoAccount(localDemo)]);

    const demoMetrics = computeDemoAccountMetrics(localDemo, livePrice);
    const performance = buildStrategyPerformanceSummary(localDemo.closedTrades);
    const forensics = buildLiveTradeForensics(localDemo.closedTrades);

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
      },
      telemetry: {
        price: Number(livePrice.toFixed(2)),
        atr: analysis.overview.atr,
        rsi: analysis.overview.rsi,
        vwap: analysis.overview.vwap,
        session: analysis.overview.session,
        bias: analysis.overview.h1,
      },
      activeSignals: combinedSignals,
      readiness: (analysis as any).readiness || null,
      signalHistory: state.signals,
      auditLog: state.auditLog,
      autoActionMsg,
      workerStatus: getGoldBackgroundWorkerStatus(),
    };
  })();

  g.__goldCycleInFlight = exec;
  try {
    return await exec;
  } finally {
    g.__goldCycleInFlight = null;
  }
}
