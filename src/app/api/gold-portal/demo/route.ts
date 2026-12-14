import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { isGoldAdminId } from "@/lib/goldTenant";
import { fetchFallbackGoldCandles } from "@/lib/ctrader";
import {
  buildEntryForensicEnv,
  buildLiveTradeForensics,
  buildStrategyPerformanceSummary,
  closeLocalDemoPosition,
  computeDemoAccountMetrics,
  DEFAULT_LOCAL_DEMO_SETTINGS,
  getLocalDemoAccount,
  openLocalDemoMarketOrder,
  saveLocalDemoAccount,
} from "@/lib/goldDemoAccount";
import { analyzeGoldSignals, getGoldPortalConfig } from "@/lib/goldEngine";
import { notifyGoldTradeClosed, notifyGoldTradeOpened } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

async function getLatestGoldPrice(): Promise<number> {
  const candles = await fetchFallbackGoldCandles("1m", 3);
  return candles[candles.length - 1]?.close || 2650;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const userId = auth.user.id;
    const state = await getLocalDemoAccount(userId);
    const midPrice = await getLatestGoldPrice();
    const metrics = computeDemoAccountMetrics(state, midPrice);
    const performance = buildStrategyPerformanceSummary(state.closedTrades);
    const forensics = buildLiveTradeForensics(state.closedTrades);

    return NextResponse.json({
      success: true,
      settings: state.settings,
      metrics,
      pendingOrders: state.pendingOrders,
      closedTrades: state.closedTrades,
      performance,
      forensics,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load local demo account" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const userId = auth.user.id;
    const body = await req.json();
    const state = await getLocalDemoAccount(userId);
    const midPrice = await getLatestGoldPrice();

    if (body.action === "update_settings") {
      state.settings = { ...state.settings, ...(body.settings || {}) };
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, settings: state.settings });
    }

    if (body.action === "reset_streak") {
      state.settings.streakResetAtMs = Date.now();
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, streakResetAtMs: state.settings.streakResetAtMs });
    }

    if (body.action === "reset") {
      const startBal = Number(body.startingBalance || state.settings.startingBalance || DEFAULT_LOCAL_DEMO_SETTINGS.startingBalance);
      state.settings.startingBalance = startBal;
      state.settings.streakResetAtMs = Date.now();
      state.balance = startBal;
      state.peakEquity = startBal;
      state.positions = [];
      state.pendingOrders = [];
      state.closedTrades = [];
      await saveLocalDemoAccount(state, userId);
      const { updateGoldEngineState } = await import("@/lib/goldEngine");
      await updateGoldEngineState((s) => ({
        ...s,
        lastSignalId: undefined,
        lastAutoOrderAt: 0,
      }), userId);
      return NextResponse.json({ success: true, reset: true });
    }

    if (body.action === "market") {
      let entryEnv = body.entryEnv;
      if (!entryEnv) {
        try {
          const [c5m, cfg] = await Promise.all([
            fetchFallbackGoldCandles("5m", 120),
            getGoldPortalConfig(userId),
          ]);
          if (c5m.length >= 30) {
            const mPre = computeDemoAccountMetrics(state, midPrice);
            const analysis = analyzeGoldSignals({
              candles: c5m,
              config: { ...cfg, timeframe: "5m" },
              equity: mPre.equity,
              currentPrice: midPrice,
            });
            entryEnv = buildEntryForensicEnv({
              candles: c5m,
              overview: analysis.overview,
              side: body.side === "SELL" ? "SELL" : "BUY",
              confidence: Number(body.confidence || 70),
              reason: body.comment || "",
            });
          }
        } catch {
          // Non-fatal: manual trade still executes if candle snapshot fails
        }
      }
      const { position } = openLocalDemoMarketOrder(state, {
        side: body.side,
        lots: Number(body.lots || 0.01),
        midPrice,
        slDistance: body.slDistance ? Number(body.slDistance) : undefined,
        tpDistance: body.tpDistance ? Number(body.tpDistance) : undefined,
        tp1: body.tp1 ? Number(body.tp1) : undefined,
        tp2: body.tp2 ? Number(body.tp2) : undefined,
        tp3: body.tp3 ? Number(body.tp3) : undefined,
        strategy: body.strategy || "Manual",
        marketCondition: entryEnv?.marketCondition || body.marketCondition || "Manual",
        reason: body.comment || "Manual Demo Ticket",
        entryEnv,
      });
      await saveLocalDemoAccount(state, userId);
      const m = computeDemoAccountMetrics(state, midPrice);
      const riskUsd =
        position.stopLoss !== undefined
          ? Math.abs(position.entryPrice - position.stopLoss) * position.lots * 100
          : undefined;
      const riskPct = riskUsd !== undefined && m.equity > 0 ? (riskUsd / m.equity) * 100 : undefined;
      if (isGoldAdminId(userId)) void notifyGoldTradeOpened({
        accountMode: "Local Demo",
        side: position.side,
        lots: position.lots,
        entryPrice: position.entryPrice,
        stopLoss: position.stopLoss,
        takeProfit: position.takeProfit,
        tp1: position.tp1,
        tp3: position.tp3,
        strategy: position.strategy,
        balance: m.balance,
        equity: m.equity,
        riskUsd,
        riskPct,
      });
      return NextResponse.json({ success: true, position });
    }

    if (body.action === "pending") {
      state.pendingOrders.push({
        orderId: state.nextId++,
        orderType: body.orderType === "STOP" ? "STOP" : "LIMIT",
        side: body.side === "SELL" ? "SELL" : "BUY",
        lots: Number(body.lots || 0.01),
        triggerPrice: Number(body.triggerPrice),
        stopLoss: body.stopLoss ? Number(body.stopLoss) : undefined,
        takeProfit: body.takeProfit ? Number(body.takeProfit) : undefined,
        createdAt: Date.now(),
        strategy: "Pending Order",
        reason: body.comment || "Pending Demo Order",
      });
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, pendingOrders: state.pendingOrders });
    }

    if (body.action === "cancel_pending") {
      state.pendingOrders = state.pendingOrders.filter((o) => o.orderId !== Number(body.orderId));
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true });
    }

    if (body.action === "close") {
      const pct = Number(body.closePct || 100);
      const { closedTrade } = closeLocalDemoPosition(
        state,
        Number(body.positionId),
        midPrice,
        pct,
        pct < 100 ? `Manual Partial Close (${pct}%)` : "Manual Close"
      );
      await saveLocalDemoAccount(state, userId);
      if (closedTrade) {
        const m = computeDemoAccountMetrics(state, midPrice);
        const roiPct = m.balance > 0 ? (closedTrade.netPnl / Math.max(1, m.balance - closedTrade.netPnl)) * 100 : 0;
        if (isGoldAdminId(userId)) void notifyGoldTradeClosed({
          accountMode: "Local Demo",
          side: closedTrade.side,
          lots: closedTrade.lots,
          entryPrice: closedTrade.entryPrice,
          exitPrice: closedTrade.exitPrice,
          netPnl: closedTrade.netPnl,
          roiPct,
          balance: m.balance,
          equity: m.equity,
          strategy: closedTrade.strategy,
          exitReason: closedTrade.exitReason,
        });
      }
      return NextResponse.json({ success: true, closedTrade });
    }

    if (body.action === "amend") {
      const pos = state.positions.find((p) => p.positionId === Number(body.positionId));
      if (!pos) return NextResponse.json({ success: false, error: "Position not found" }, { status: 404 });
      if (body.stopLoss !== undefined) pos.stopLoss = Number(body.stopLoss);
      if (body.takeProfit !== undefined) {
        const tpVal = Number(body.takeProfit);
        pos.takeProfit = tpVal;
        pos.tp2 = tpVal;
      }
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, position: pos });
    }

    if (body.action === "update_note") {
      const trade = state.closedTrades.find((t) => t.tradeId === Number(body.tradeId));
      if (!trade) return NextResponse.json({ success: false, error: "Trade not found" }, { status: 404 });
      trade.userNotes = String(body.userNotes || "").slice(0, 1000);
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, trade });
    }

    if (body.action === "close_all") {
      const ids = state.positions.map((p) => p.positionId);
      for (const pid of ids) {
        closeLocalDemoPosition(state, pid, midPrice, 100, "Emergency Kill Switch");
      }
      state.pendingOrders = [];
      await saveLocalDemoAccount(state, userId);
      return NextResponse.json({ success: true, closedCount: ids.length });
    }

    return NextResponse.json({ success: false, error: "Unknown demo action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Local demo action failed" },
      { status: 500 }
    );
  }
}
