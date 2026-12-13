import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import {
  acquireGoldLock,
  getCachedGoldOrder,
  getGoldRiskSettings,
  releaseGoldLock,
  rememberGoldOrder,
} from "@/lib/goldRisk";
import { evaluateGoldEntry } from "@/lib/goldRisk";
import {
  amendBinanceGoldSLTP,
  cancelAllBinanceGoldOrders,
  closeBinanceGoldPosition,
  encryptSecret,
  getBinanceGoldSnapshot,
  getBinanceGoldTrades,
  getGoldBinanceConfig,
  placeBinanceGoldMarketOrder,
  saveGoldBinanceConfig,
  setBinanceGoldLeverage,
  setBinanceGoldMarginType,
  StoredGoldBinanceConfig,
} from "@/lib/goldBinance";
import { notifyGoldError, notifyGoldTradeOpened, sendGoldTelegramMessage } from "@/lib/goldTelegram";
import { getGoldEngineState, saveGoldEngineState } from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

function maskKey(k: string): string {
  if (!k || k.length < 10) return "****";
  return `${k.slice(0, 6)}...${k.slice(-4)}`;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const cfg = await getGoldBinanceConfig();
    if (!cfg || !cfg.apiKey) {
      return NextResponse.json({
        success: true,
        connected: false,
        enabled: false,
      });
    }

    let snapshot = null;
    let trades: any[] = [];
    let error: string | null = null;
    try {
      [snapshot, trades] = await Promise.all([
        getBinanceGoldSnapshot(cfg),
        getBinanceGoldTrades(cfg),
      ]);
    } catch (err: any) {
      error = err?.message || "Failed to fetch Binance account";
    }

    return NextResponse.json({
      success: true,
      connected: Boolean(snapshot),
      enabled: cfg.enabled,
      isDemo: cfg.isDemo,
      label: cfg.label,
      symbol: cfg.symbol,
      leverage: cfg.leverage,
      marginType: cfg.marginType || "ISOLATED",
      maxMarginRatioPct: cfg.maxMarginRatioPct ?? 0.3,
      apiKeyPreview: maskKey(cfg.apiKey),
      snapshot,
      trades,
      error,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Binance status error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();

    if (body.action === "connect") {
      const apiKey = String(body.apiKey || "").trim();
      const apiSecret = String(body.apiSecret || "").trim();
      if (!apiKey || !apiSecret) {
        return NextResponse.json(
          { success: false, error: "API Key and API Secret are required" },
          { status: 400 }
        );
      }

      const candidate: StoredGoldBinanceConfig = {
        enabled: true,
        isDemo: Boolean(body.isDemo),
        label: String(body.label || (body.isDemo ? "Binance Demo" : "Binance Sub-Account")).slice(0, 40),
        symbol: "XAUUSDT",
        leverage: Math.max(1, Math.min(100, Number(body.leverage || 100))),
        marginType: body.marginType === "CROSSED" ? "CROSSED" : "ISOLATED",
        maxMarginRatioPct: Math.max(0.1, Math.min(50, Number(body.maxMarginRatioPct ?? 0.3))),
        apiKey,
        encryptedSecret: encryptSecret(apiSecret),
      };

      await setBinanceGoldMarginType(candidate, candidate.marginType!).catch(() => {});
      await setBinanceGoldLeverage(candidate, candidate.leverage).catch(() => {});
      const snapshot = await getBinanceGoldSnapshot(candidate);
      await saveGoldBinanceConfig(candidate);

      return NextResponse.json({
        success: true,
        connected: true,
        enabled: true,
        isDemo: candidate.isDemo,
        label: candidate.label,
        leverage: candidate.leverage,
        marginType: candidate.marginType,
        maxMarginRatioPct: candidate.maxMarginRatioPct,
        apiKeyPreview: maskKey(candidate.apiKey),
        snapshot,
      });
    }

    if (body.action === "disconnect") {
      await saveGoldBinanceConfig(null);
      return NextResponse.json({ success: true, connected: false });
    }

    const cfg = await getGoldBinanceConfig();
    if (!cfg || !cfg.apiKey) {
      return NextResponse.json({ success: false, error: "Binance account not connected" }, { status: 400 });
    }

    if (body.action === "toggle") {
      cfg.enabled = Boolean(body.enabled);
      await saveGoldBinanceConfig(cfg);
      return NextResponse.json({ success: true, enabled: cfg.enabled });
    }

    if (body.action === "update_settings") {
      if (body.leverage !== undefined) {
        cfg.leverage = Math.max(1, Math.min(100, Number(body.leverage)));
        await setBinanceGoldLeverage(cfg, cfg.leverage);
      }
      if (body.marginType === "ISOLATED" || body.marginType === "CROSSED") {
        const nextMargin: "ISOLATED" | "CROSSED" = body.marginType;
        cfg.marginType = nextMargin;
        await setBinanceGoldMarginType(cfg, nextMargin);
      }
      if (body.maxMarginRatioPct !== undefined) {
        cfg.maxMarginRatioPct = Math.max(0.1, Math.min(50, Number(body.maxMarginRatioPct)));
      }
      if (body.label !== undefined) {
        cfg.label = String(body.label).slice(0, 40);
      }
      await saveGoldBinanceConfig(cfg);
      return NextResponse.json({
        success: true,
        leverage: cfg.leverage,
        marginType: cfg.marginType,
        maxMarginRatioPct: cfg.maxMarginRatioPct,
        label: cfg.label,
      });
    }

    if (body.action === "cancel_orders") {
      await cancelAllBinanceGoldOrders(cfg);
      return NextResponse.json({ success: true });
    }

    if (body.action === "preflight") {
      const snap = await getBinanceGoldSnapshot(cfg);
      const mid = snap.spot.mid || 3600;
      const minQty = Math.ceil((5.25 / mid) / 0.001) * 0.001;
      const minNotional = Number((minQty * mid).toFixed(2));
      const minMarginReq = Number((minNotional / Math.max(1, cfg.leverage)).toFixed(2));
      const marginRatioOk = snap.marginRatioPct < (cfg.maxMarginRatioPct ?? 15);
      const canPlaceOrder = snap.freeMargin >= minMarginReq && marginRatioOk;

      const report = [
        canPlaceOrder
          ? `✅ <b>BINANCE XAUUSDT PREFLIGHT PASSED</b>`
          : `⚠️ <b>BINANCE XAUUSDT PREFLIGHT WARNING</b>`,
        `🏦 <b>Account:</b> ${cfg.label} (${cfg.isDemo ? "DEMO" : "LIVE"})`,
        `💰 <b>Balance:</b> $${snap.balance.toFixed(2)} | <b>Avail Margin:</b> $${snap.freeMargin.toFixed(2)}`,
        `⚙️ <b>Config:</b> ${cfg.leverage}x ${cfg.marginType || "ISOLATED"} | <b>Margin Ratio:</b> ${snap.marginRatioPct}% / ${cfg.maxMarginRatioPct ?? 15}%`,
        `📊 <b>Min Valid Order:</b> ${minQty.toFixed(3)} XAU (~$${minNotional} notional, needs <b>$${minMarginReq}</b> margin)`,
        canPlaceOrder
          ? `🚀 <b>Ready:</b> Live orders & Telegram error alerts are operational.`
          : `❌ <b>Blocked:</b> ${snap.freeMargin < minMarginReq ? "Insufficient available margin" : "Margin ratio exceeds cap"}.`,
      ].join("\n");

      const tgSent = await sendGoldTelegramMessage(report);
      return NextResponse.json({
        success: true,
        canPlaceOrder,
        tgSent,
        minQty: Number(minQty.toFixed(3)),
        minNotional,
        minMarginReq,
        snapshot: snap,
      });
    }

    if (body.action === "order") {
      const cid = typeof body.cid === "string" && body.cid.trim() ? body.cid.trim() : undefined;
      if (cid) {
        const cached = await getCachedGoldOrder(cid);
        if (cached) return NextResponse.json(cached);
      }

      const side = body.side === "SELL" ? "SELL" : "BUY";
      const snap = await getBinanceGoldSnapshot(cfg);
      const mid = snap.spot.mid || Number(body.entryPrice || 3600);
      const slDist = body.slDistance ? Number(body.slDistance) : undefined;
      const tpDist = body.tpDistance ? Number(body.tpDistance) : undefined;
      if (slDist !== undefined && (!Number.isFinite(slDist) || slDist <= 0)) {
        return NextResponse.json({ success: false, error: "Invalid slDistance" }, { status: 400 });
      }
      if (tpDist !== undefined && (!Number.isFinite(tpDist) || tpDist <= 0)) {
        return NextResponse.json({ success: false, error: "Invalid tpDistance" }, { status: 400 });
      }
      const slPrice = slDist ? (side === "BUY" ? mid - slDist : mid + slDist) : undefined;
      const tpPrice = tpDist ? (side === "BUY" ? mid + tpDist : mid - tpDist) : undefined;

      const usdAmount = body.usdAmount ? Number(body.usdAmount) : undefined;
      const qtyOz = body.qtyOz
        ? Number(body.qtyOz)
        : !usdAmount
        ? Math.max(0.001, Number(((snap.equity * 0.02) / Math.max(1, slDist || 5)).toFixed(3)))
        : undefined;
      const estLots = qtyOz ?? (usdAmount && mid > 0 ? usdAmount / mid : 0);
      if (!Number.isFinite(estLots) || estLots <= 0) {
        return NextResponse.json({ success: false, error: "Invalid Binance order size" }, { status: 400 });
      }

      const riskSettings = await getGoldRiskSettings();
      const verdict = evaluateGoldEntry(
        {
          side,
          lots: estLots,
          entryPrice: mid,
          stopLossPrice: slPrice ?? 0,
          takeProfitPrice: tpPrice ?? 0,
          equity: snap.equity,
          balance: snap.balance,
          freeMargin: snap.freeMargin,
          marginUsed: snap.marginUsed,
          leverage: cfg.leverage || 20,
          spreadUsd: snap.spot.spread,
          quoteAgeSec: 0,
          candleAgeMin: 0,
          feedSource: "BINANCE_XAUUSDT",
          openPositions: snap.positions.map((p) => ({
            positionId: p.positionId,
            lots: p.lots,
            entryPrice: p.entryPrice,
            currentPrice: p.markPrice,
            side: p.side,
            stopLoss: p.stopLoss,
            takeProfit: p.takeProfit,
          })),
          dailyPnl: 0,
          consecutiveLosses: 0,
          recentRejects: 0,
          lastRejectMs: null,
          newsLocked: false,
          newsReason: null,
        },
        { ...riskSettings, contractSizeOz: 1, requireBrokerFeed: false }
      );
      if (!verdict.allowed) {
        return NextResponse.json(
          { success: false, error: verdict.blockers[0] || "Blocked by risk guard", blockers: verdict.blockers },
          { status: 400 }
        );
      }

      const lockOwner = `manual:bn:${cid || Date.now()}`;
      if (!(await acquireGoldLock(lockOwner))) {
        return NextResponse.json({ success: false, error: "Another gold order is in flight; please retry" }, { status: 409 });
      }
      let quantity = 0;
      try {
        const placed = await placeBinanceGoldMarketOrder(cfg, {
          side,
          qtyOz,
          usdAmount,
          midPrice: mid,
          stopLossPrice: slPrice,
          takeProfitPrice: tpPrice,
        });
        quantity = placed.quantity;
      } finally {
        await releaseGoldLock(lockOwner);
      }

      const engineState = await getGoldEngineState();
      const now = Date.now();
      const journal = engineState.liveTradeJournal || [];
      journal.unshift({
        id: `bnm_${now}`,
        side,
        entryTime: now,
        entryPrice: mid,
        lots: quantity,
        strategy: body.strategy || "Manual Ticket",
        entryReason: body.reason || "Manual Binance Order",
        origSl: slPrice,
        origTp: tpPrice,
        marketCondition: "Live Market",
        newsState: "N/A",
        mfeR: 0,
        maeR: 0,
      });
      engineState.liveTradeJournal = journal.slice(0, 100);
      await saveGoldEngineState(engineState);

      void notifyGoldTradeOpened({
        accountMode: cfg.isDemo ? "Binance Demo" : `${cfg.label} (LIVE)`,
        side,
        lots: quantity,
        entryPrice: mid,
        stopLoss: slPrice,
        takeProfit: tpPrice,
        strategy: body.strategy || "Manual",
        balance: snap.balance,
        equity: snap.equity,
      });

      const resp = { success: true, quantity };
      if (cid) await rememberGoldOrder(cid, resp).catch(() => {});
      return NextResponse.json(resp);
    }

    if (body.action === "update_live_note") {
      const dealId = String(body.dealId || "").trim();
      if (!dealId) {
        return NextResponse.json({ success: false, error: "dealId is required" }, { status: 400 });
      }
      const engineState = await getGoldEngineState();
      engineState.liveTradeNotes = engineState.liveTradeNotes || {};
      engineState.liveTradeNotes[dealId] = String(body.userNotes || "").slice(0, 1000);
      await saveGoldEngineState(engineState);
      return NextResponse.json({ success: true });
    }

    if (body.action === "close") {
      const snap = await getBinanceGoldSnapshot(cfg);
      const pos = snap.positions[0];
      if (!pos) return NextResponse.json({ success: false, error: "No open Binance XAUUSDT position" }, { status: 404 });
      await closeBinanceGoldPosition(cfg, pos.side, pos.qty, Number(body.closePct || 100));
      return NextResponse.json({ success: true });
    }

    if (body.action === "amend") {
      const snap = await getBinanceGoldSnapshot(cfg);
      const pos = snap.positions[0];
      if (!pos) return NextResponse.json({ success: false, error: "No open Binance XAUUSDT position" }, { status: 404 });
      await amendBinanceGoldSLTP(
        cfg,
        pos.side,
        body.stopLoss !== undefined ? Number(body.stopLoss) : pos.stopLoss,
        body.takeProfit !== undefined ? Number(body.takeProfit) : pos.takeProfit
      );
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Unknown Binance action" }, { status: 400 });
  } catch (err: any) {
    const errMsg = err?.message || "Binance action failed";
    void notifyGoldError({
      accountMode: "Binance XAUUSDT",
      action: "API Action",
      error: errMsg,
    });
    return NextResponse.json({ success: false, error: errMsg }, { status: 500 });
  }
}
