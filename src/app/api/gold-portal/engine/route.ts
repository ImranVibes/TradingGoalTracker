import { NextRequest, NextResponse } from "next/server";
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
  saveGoldPortalConfig,
} from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

// Short-lived HTF candle cache to keep 4.5s polling fast
const htfCache: Record<string, { candles: GoldCandle[]; fetchedAt: number }> = {};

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

export async function GET(req: NextRequest) {
  try {
    const config = await getGoldPortalConfig();
    const state = await getGoldEngineState();
    const tfParam = req.nextUrl.searchParams.get("timeframe");
    const timeframe = (tfParam || config.timeframe) as "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

    const accessToken = await getValidAccessToken();
    const active = await getActiveSelection();

    let snapshot = null;
    let candles: GoldCandle[] = [];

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
      } catch {
        // fallback below
      }
    }

    const [fallbackCandles, h1Candles, h4Candles, d1Candles] = await Promise.all([
      candles.length === 0 ? fetchFallbackGoldCandles(timeframe, 240) : Promise.resolve([]),
      getCachedHtfCandles("1h", 60 * 1000),
      getCachedHtfCandles("4h", 3 * 60 * 1000),
      getCachedHtfCandles("1d", 10 * 60 * 1000),
    ]);

    if (candles.length === 0) {
      candles = fallbackCandles;
    }

    const equity = snapshot?.equity || 100;
    const livePrice = snapshot?.spot?.mid || candles[candles.length - 1]?.close;
    const analysis = analyzeGoldSignals({
      candles,
      h1Candles,
      h4Candles,
      d1Candles,
      config: { ...config, timeframe },
      equity,
      currentPrice: livePrice,
    });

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

    // Auto-manage open positions & execute top non-conflicted signal if FULL_AUTO is enabled
    let autoActionMsg: string | null = null;
    if (config.mode === "FULL_AUTO" && accessToken && active && snapshot) {
      const now = Date.now();
      const session = getCurrentTradingSession().session;
      const sessionAllowed =
        (session === "ASIAN" && config.allowAsianSession) ||
        (session === "LONDON" && config.allowLondonSession) ||
        ((session === "NEW_YORK" || session === "NY_OVERLAP") && config.allowNySession) ||
        session === "OFF_HOURS";

      // 1. Dynamic SL/TP management (Never widens SL beyond original stop!)
      for (const pos of snapshot.positions) {
        if (!pos.stopLoss || !livePrice) continue;
        const origRiskDist = Math.abs(pos.entryPrice - pos.stopLoss);
        if (origRiskDist <= 0.2) continue;
        const favMove = pos.side === "BUY" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;

        if (config.autoBreakeven && favMove >= origRiskDist * 1.0) {
          const bePrice = Number((pos.side === "BUY" ? pos.entryPrice + 0.2 : pos.entryPrice - 0.2).toFixed(2));
          const improves = pos.side === "BUY" ? pos.stopLoss < pos.entryPrice : pos.stopLoss > pos.entryPrice;
          if (improves) {
            try {
              await amendCTraderPositionSLTP({
                ctidTraderAccountId: active.ctidTraderAccountId,
                isLive: active.isLive,
                accessToken,
                positionId: pos.positionId,
                stopLoss: bePrice,
                takeProfit: pos.takeProfit,
              });
              state.auditLog.unshift({
                id: `be_${pos.positionId}_${now}`,
                timestamp: now,
                type: "SLTP_MANAGE",
                message: `Moved #${pos.positionId} (${pos.side}) SL to Breakeven ($${bePrice}) at 1.0R.`,
              });
            } catch {}
          }
        }

        if (config.autoTrailingStop && favMove >= origRiskDist * 1.5) {
          const trailDist = Math.max(1.2, analysis.overview.atr * 1.3);
          const targetSl = Number((pos.side === "BUY" ? livePrice - trailDist : livePrice + trailDist).toFixed(2));
          // Strictly tighten SL only—never widen!
          const improves = pos.side === "BUY" ? targetSl > pos.stopLoss + 0.3 : targetSl < pos.stopLoss - 0.3;
          if (improves) {
            try {
              await amendCTraderPositionSLTP({
                ctidTraderAccountId: active.ctidTraderAccountId,
                isLive: active.isLive,
                accessToken,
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

      // 2. Auto-Entry on top ACTIVE (non-filtered) signal
      const topSignal = analysis.signals.find((s) => s.status === "ACTIVE");
      if (topSignal && topSignal.id !== state.lastSignalId) {
        const cooldownMs = config.cooldownMinutes * 60 * 1000;
        const spread = snapshot.spot?.spread ?? 0.3;
        const minLotRiskUsd = 0.01 * topSignal.slDistance * 100;
        const maxAllowedRiskUsd = equity * (config.riskPerTradePct / 100) * 1.5;

        let blockReason: string | null = null;
        if (!sessionAllowed) blockReason = `Session (${session}) disabled in settings`;
        else if (snapshot.positions.length >= config.maxOpenPositions)
          blockReason = `Max open positions (${config.maxOpenPositions}) reached`;
        else if (spread > config.maxSpreadUsd)
          blockReason = `Spread ($${spread.toFixed(2)}) > Max ($${config.maxSpreadUsd.toFixed(2)})`;
        else if (now - state.lastAutoOrderAt < cooldownMs)
          blockReason = `Cooldown active (${config.cooldownMinutes}m)`;
        else if (config.skipIfMinLotExceedsRisk && minLotRiskUsd > maxAllowedRiskUsd)
          blockReason = `0.01 lot risk ($${minLotRiskUsd.toFixed(2)}) exceeds max risk cap ($${maxAllowedRiskUsd.toFixed(2)})`;

        if (blockReason) {
          topSignal.status = "BLOCKED_RISK";
          topSignal.blockReason = blockReason;
          state.auditLog.unshift({
            id: `blk_${now}`,
            timestamp: now,
            type: "RISK_GUARD",
            message: `Blocked ${topSignal.side} (${topSignal.strategyLabel}): ${blockReason}`,
          });
        } else {
          try {
            await placeCTraderMarketOrder({
              ctidTraderAccountId: active.ctidTraderAccountId,
              isLive: active.isLive,
              accessToken,
              side: topSignal.side,
              lots: topSignal.suggestedLots,
              stopLossDistance: topSignal.slDistance,
              takeProfitDistance: topSignal.tpDistance,
              comment: `Auto:${topSignal.strategy}`,
            });
            topSignal.status = "EXECUTED";
            state.lastAutoOrderAt = now;
            state.lastSignalId = topSignal.id;
            autoActionMsg = `Auto-executed ${topSignal.side} ${topSignal.suggestedLots} lots @ ~$${topSignal.entryPrice}`;
            state.auditLog.unshift({
              id: `ord_${now}`,
              timestamp: now,
              type: "ORDER",
              message: `${autoActionMsg} (${topSignal.strategyLabel}, ${topSignal.confidence}%)`,
            });
          } catch (err: any) {
            state.auditLog.unshift({
              id: `err_${now}`,
              timestamp: now,
              type: "RISK_GUARD",
              message: `Auto-order failed: ${err?.message || "Unknown error"}`,
            });
          }
        }
      }
    }

    if (analysis.signals.length > 0) {
      const existingIds = new Set(state.signals.map((s) => s.id));
      const fresh = analysis.signals.filter((s) => !existingIds.has(s.id));
      if (fresh.length > 0) {
        state.signals = [...fresh, ...state.signals].slice(0, 40);
      }
    }
    await saveGoldEngineState(state);

    return NextResponse.json({
      success: true,
      config,
      candles,
      overview: analysis.overview,
      conflictSummary: analysis.conflictSummary,
      telemetry: {
        price: livePrice ? Number(livePrice.toFixed(2)) : 0,
        atr: analysis.overview.atr,
        rsi: analysis.overview.rsi,
        vwap: analysis.overview.vwap,
        session: analysis.overview.session,
        bias: analysis.overview.h1,
      },
      activeSignals: analysis.signals,
      signalHistory: state.signals,
      auditLog: state.auditLog,
      autoActionMsg,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Gold engine error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const updated = await saveGoldPortalConfig(body);
    const state = await getGoldEngineState();
    state.auditLog.unshift({
      id: `cfg_${Date.now()}`,
      timestamp: Date.now(),
      type: "INFO",
      message: `Updated Gold Portal config: Mode=${updated.mode}, Freq=${updated.frequency}, TF=${updated.timeframe}, Strategies=${updated.enabledStrategies.length}`,
    });
    await saveGoldEngineState(state);
    return NextResponse.json({ success: true, config: updated });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update Gold config" },
      { status: 500 }
    );
  }
}
