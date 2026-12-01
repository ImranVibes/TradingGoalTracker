import { NextRequest, NextResponse } from "next/server";
import { fetchFallbackGoldCandles } from "@/lib/ctrader";
import {
  buildStrategyPerformanceSummary,
  closeLocalDemoPosition,
  computeDemoAccountMetrics,
  DEFAULT_LOCAL_DEMO_SETTINGS,
  getLocalDemoAccount,
  openLocalDemoMarketOrder,
  saveLocalDemoAccount,
} from "@/lib/goldDemoAccount";
import { notifyGoldTradeClosed, notifyGoldTradeOpened } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

async function getLatestGoldPrice(): Promise<number> {
  const candles = await fetchFallbackGoldCandles("1m", 3);
  return candles[candles.length - 1]?.close || 2650;
}

export async function GET() {
  try {
    const state = await getLocalDemoAccount();
    const midPrice = await getLatestGoldPrice();
    const metrics = computeDemoAccountMetrics(state, midPrice);
    const performance = buildStrategyPerformanceSummary(state.closedTrades);

    return NextResponse.json({
      success: true,
      settings: state.settings,
      metrics,
      pendingOrders: state.pendingOrders,
      closedTrades: state.closedTrades,
      performance,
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
    const body = await req.json();
    const state = await getLocalDemoAccount();
    const midPrice = await getLatestGoldPrice();

    if (body.action === "update_settings") {
      state.settings = { ...state.settings, ...(body.settings || {}) };
      await saveLocalDemoAccount(state);
      return NextResponse.json({ success: true, settings: state.settings });
    }

    if (body.action === "reset") {
      const startBal = Number(body.startingBalance || state.settings.startingBalance || DEFAULT_LOCAL_DEMO_SETTINGS.startingBalance);
      state.settings.startingBalance = startBal;
      state.balance = startBal;
      state.peakEquity = startBal;
      state.positions = [];
      state.pendingOrders = [];
      state.closedTrades = [];
      await saveLocalDemoAccount(state);
      return NextResponse.json({ success: true, reset: true });
    }

    if (body.action === "market") {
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
        marketCondition: body.marketCondition || "Manual",
        reason: body.comment || "Manual Demo Ticket",
      });
      await saveLocalDemoAccount(state);
      const m = computeDemoAccountMetrics(state, midPrice);
      const riskUsd =
        position.stopLoss !== undefined
          ? Math.abs(position.entryPrice - position.stopLoss) * position.lots * 100
          : undefined;
      const riskPct = riskUsd !== undefined && m.equity > 0 ? (riskUsd / m.equity) * 100 : undefined;
      void notifyGoldTradeOpened({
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
      await saveLocalDemoAccount(state);
      return NextResponse.json({ success: true, pendingOrders: state.pendingOrders });
    }

    if (body.action === "cancel_pending") {
      state.pendingOrders = state.pendingOrders.filter((o) => o.orderId !== Number(body.orderId));
      await saveLocalDemoAccount(state);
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
      await saveLocalDemoAccount(state);
      if (closedTrade) {
        const m = computeDemoAccountMetrics(state, midPrice);
        const roiPct = m.balance > 0 ? (closedTrade.netPnl / Math.max(1, m.balance - closedTrade.netPnl)) * 100 : 0;
        void notifyGoldTradeClosed({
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
      if (body.takeProfit !== undefined) pos.takeProfit = Number(body.takeProfit);
      await saveLocalDemoAccount(state);
      return NextResponse.json({ success: true, position: pos });
    }

    if (body.action === "close_all") {
      const ids = state.positions.map((p) => p.positionId);
      for (const pid of ids) {
        closeLocalDemoPosition(state, pid, midPrice, 100, "Emergency Kill Switch");
      }
      state.pendingOrders = [];
      await saveLocalDemoAccount(state);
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
