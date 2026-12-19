import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { isGoldAdminId } from "@/lib/goldTenant";
import {
  amendExnessGoldSLTP,
  closeExnessGoldPosition,
  connectExnessAccount,
  encryptSecret,
  getExnessGoldCandlesFresh,
  getExnessGoldSnapshot,
  getExnessGoldTrades,
  getGoldExnessConfig,
  loadExnessSigningKey,
  normalizeExnessAccountId,
  normalizeHttpsOrigin,
  placeExnessGoldMarketOrder,
  saveGoldExnessConfig,
  StoredGoldExnessConfig,
} from "@/lib/goldExness";
import { decryptSecret } from "@/lib/goldBinance";
import { getGoldEngineState, saveGoldEngineState } from "@/lib/goldEngine";
import {
  acquireGoldLock,
  appendGoldAudit,
  candleAgeMinutes,
  consecutiveLosses,
  evaluateGoldEntry,
  getCachedGoldOrder,
  getGoldRiskSettings,
  goldRejectStreak,
  realizedPnlSince,
  releaseGoldLock,
  rememberGoldOrder,
  type Mt5Deal,
} from "@/lib/goldRisk";
import { evaluateNewsLockout, fetchEconomicCalendar, getNewsRestrictions } from "@/lib/goldNews";
import { notifyGoldError, notifyGoldTradeOpened } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const userId = auth.user.id;
    const cfg = await getGoldExnessConfig(userId);
    if (!cfg || !cfg.apiKey || !cfg.accountId) {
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
        getExnessGoldSnapshot(cfg),
        getExnessGoldTrades(cfg),
      ]);
    } catch (err: any) {
      error = err?.message || "Failed to reach Exness API";
    }

    return NextResponse.json({
      success: true,
      connected: Boolean(snapshot),
      enabled: cfg.enabled,
      isDemo: cfg.isDemo,
      label: cfg.label,
      accountId: cfg.accountId,
      gatewayUrl: cfg.gatewayUrl,
      accessPoint: cfg.accessPoint || "",
      symbol: snapshot?.symbol || cfg.symbol || "XAUUSD",
      apiKeyPreview: cfg.apiKey ? `${cfg.apiKey.slice(0, 10)}...${cfg.apiKey.slice(-4)}` : "",
      snapshot,
      trades,
      error,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Exness API status error" },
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

    if (body.action === "connect") {
      const apiKey = String(body.apiKey || "").trim();
      const rawSecret = String(body.secretKey || "").trim();
      const rawAccountId = String(body.accountId || "").trim();
      const rawGateway = String(body.gatewayUrl || "https://api.exness.com").trim();

      if (!apiKey || !rawSecret || !rawAccountId) {
        return NextResponse.json(
          { success: false, error: "Exness API Key, Secret Key, and Account ID are required" },
          { status: 400 }
        );
      }

      const accountId = normalizeExnessAccountId(rawAccountId);
      const gatewayUrl = normalizeHttpsOrigin(rawGateway);
      loadExnessSigningKey(rawSecret);

      const isDemo = body.isDemo !== undefined ? Boolean(body.isDemo) : true;
      const cfg: StoredGoldExnessConfig = {
        enabled: true,
        isDemo,
        label: String(body.label || `Exness #${accountId}`).trim().slice(0, 40),
        apiKey,
        encryptedSecretKey: encryptSecret(rawSecret),
        accountId,
        gatewayUrl,
        symbol: String(body.symbol || "XAUUSD").trim() || "XAUUSD",
        maxMarginUsagePct: Number(body.maxMarginUsagePct) || 35,
      };

      const res = await connectExnessAccount(cfg, rawSecret);
      await saveGoldExnessConfig(cfg, userId);
      const snapshot = await getExnessGoldSnapshot(cfg, rawSecret).catch(() => null);

      return NextResponse.json({
        success: true,
        connection: res,
        snapshot,
      });
    }

    const cfg = await getGoldExnessConfig(userId);
    if (!cfg || !cfg.apiKey || !cfg.accountId) {
      return NextResponse.json(
        { success: false, error: "Exness API account not connected yet" },
        { status: 400 }
      );
    }

    if (body.action === "toggle") {
      cfg.enabled = Boolean(body.enabled);
      await saveGoldExnessConfig(cfg, userId);
      if (cfg.enabled) {
        const { getGoldMt5Config, saveGoldMt5Config } = await import("@/lib/goldMt5");
        const { isGoldAdminId } = await import("@/lib/goldTenant");
        if (isGoldAdminId(userId)) {
          const mt5Cfg = await getGoldMt5Config(userId).catch(() => null);
          if (mt5Cfg?.enabled) {
            mt5Cfg.enabled = false;
            await saveGoldMt5Config(mt5Cfg, userId).catch(() => {});
          }
        }
      }
      return NextResponse.json({ success: true, enabled: cfg.enabled });
    }

    if (body.action === "disconnect") {
      await saveGoldExnessConfig(null, userId);
      return NextResponse.json({ success: true, disconnected: true });
    }

    if (body.action === "order") {
      const side = body.side === "SELL" ? "SELL" : "BUY";
      const lots = Number(body.lots);
      const slDist = body.slDistance ? Number(body.slDistance) : 0;
      const tpDist = body.tpDistance ? Number(body.tpDistance) : 0;
      const cid = typeof body.cid === "string" && body.cid.trim() ? body.cid.trim() : undefined;

      if (!Number.isFinite(lots) || lots < 0.01 || lots > 50) {
        return NextResponse.json({ success: false, error: "Invalid lot size (0.01 - 50)" }, { status: 400 });
      }
      if (cid) {
        const cached = await getCachedGoldOrder(cid, userId);
        if (cached) {
          return NextResponse.json({ ...cached, success: true, result: cached, deduplicated: true });
        }
      }

      const [risk, snapshot, history, newsCfg, calendar, candleInfo] = await Promise.all([
        getGoldRiskSettings(userId),
        getExnessGoldSnapshot(cfg),
        getExnessGoldTrades(cfg, 7),
        getNewsRestrictions(userId),
        fetchEconomicCalendar().catch(() => ({ events: [], error: null })),
        getExnessGoldCandlesFresh(cfg, "1m", 2).catch(() => ({ candles: [], serverTimeMs: null })),
      ]);

      const mid = snapshot.spot.mid || Number(body.entryPrice || 0);
      const sl = body.stopLossPrice
        ? Number(body.stopLossPrice)
        : body.slPrice
        ? Number(body.slPrice)
        : slDist > 0 && mid > 0
        ? Number((side === "BUY" ? mid - slDist : mid + slDist).toFixed(2))
        : undefined;
      const tp = body.takeProfitPrice
        ? Number(body.takeProfitPrice)
        : body.tpPrice
        ? Number(body.tpPrice)
        : tpDist > 0 && mid > 0
        ? Number((side === "BUY" ? mid + tpDist : mid - tpDist).toFixed(2))
        : undefined;

      const newsLock =
        calendar.events.length > 0
          ? evaluateNewsLockout(calendar.events, newsCfg)
          : newsCfg.enabled && calendar.error
          ? { isLocked: true, reason: `Economic calendar unavailable (${calendar.error}) â€” fail-closed` }
          : { isLocked: false, reason: null };
      const lastBarMs =
        candleInfo.candles.length > 0
          ? candleInfo.candles[candleInfo.candles.length - 1].time * 1000
          : null;
      const ageMin = candleAgeMinutes(
        lastBarMs,
        candleInfo.serverTimeMs ?? snapshot.timeMs ?? Date.now()
      );
      const dayStart = new Date();
      dayStart.setUTCHours(0, 0, 0, 0);
      const deals = history as unknown as Mt5Deal[];
      const rejects = await goldRejectStreak();
      const verdict = evaluateGoldEntry(
        {
          side,
          lots,
          entryPrice: mid,
          stopLossPrice: sl ?? 0,
          takeProfitPrice: tp ?? 0,
          spreadUsd: snapshot.spot.spread,
          leverage: snapshot.leverage,
          balance: snapshot.balance,
          equity: snapshot.equity,
          freeMargin: snapshot.freeMargin,
          marginUsed: snapshot.marginUsed,
          openPositions: (snapshot.positions || []).map((p) => ({
            side: p.side,
            lots: p.lots,
            entryPrice: p.entryPrice,
            currentPrice: p.currentPrice,
          })),
          dailyPnl: realizedPnlSince(deals, dayStart.getTime()) + snapshot.unrealizedPnl,
          consecutiveLosses: consecutiveLosses(deals),
          recentRejects: rejects.count,
          lastRejectMs: rejects.lastMs,
          candleAgeMin: ageMin,
          feedSource: "EXNESS_API",
          quoteAgeSec:
            lastBarMs && (candleInfo.serverTimeMs ?? snapshot.timeMs)
              ? Math.max(0, Math.round(((candleInfo.serverTimeMs ?? snapshot.timeMs ?? 0) - lastBarMs) / 1000))
              : null,
          newsLocked: newsLock.isLocked,
          newsReason: newsLock.reason,
        },
        risk
      );

      if (!verdict.allowed) {
        await appendGoldAudit({
          ts: Date.now(),
          cid,
          source: String(body.source || "manual"),
          type: "order",
          ok: false,
          lots,
          sl,
          tp,
          reasons: verdict.blockers,
        }, userId);
        return NextResponse.json(
          {
            success: false,
            error: verdict.blockers.join("; "),
            blockers: verdict.blockers,
            warnings: verdict.warnings,
          },
          { status: 422 }
        );
      }

      const lockOwner = cid ? `order:${cid}` : `order:${Date.now()}`;
      if (!(await acquireGoldLock(lockOwner, 25000, userId))) {
        return NextResponse.json(
          { success: false, error: "Another gold order is already in flight; try again in a moment." },
          { status: 409 }
        );
      }

      let result: Awaited<ReturnType<typeof placeExnessGoldMarketOrder>>;
      try {
        result = await placeExnessGoldMarketOrder(cfg, {
          side,
          lots,
          stopLossPrice: sl ?? 0,
          takeProfitPrice: tp ?? 0,
          comment: String(body.comment || "GoldPortal"),
          cid,
        });
      } catch (err: any) {
        await appendGoldAudit({
          ts: Date.now(),
          cid,
          source: String(body.source || "manual"),
          type: "order",
          ok: false,
          lots,
          sl,
          tp,
          error: err?.message || "Order rejected",
        }, userId);
        if (isGoldAdminId(userId)) void notifyGoldError({
          accountMode: cfg.isDemo ? `${cfg.label} (Exness Demo)` : `${cfg.label} (Exness Live)`,
          action: `Manual ${side} ${lots} lots`,
          error: err?.message || "Order rejected",
        }).catch(() => {});
        throw err;
      } finally {
        await releaseGoldLock(lockOwner, userId);
      }

      await appendGoldAudit({
        ts: Date.now(),
        cid,
        source: String(body.source || "manual"),
        type: "order",
        ok: true,
        ticket: Number(result.ticket),
        lots: result.lots,
        price: result.price,
        sl,
        tp,
      }, userId);
      if (cid) await rememberGoldOrder(cid, result, userId);

      const state = await getGoldEngineState(userId);
      state.auditLog.unshift({
        id: `exn_${Date.now()}`,
        timestamp: Date.now(),
        type: "ORDER",
        message: `[Exness] ${side} ${result.lots} ${result.symbol} @ $${result.price} (ID #${result.ticket})`,
      });
      await saveGoldEngineState(state, userId);

      if (isGoldAdminId(userId)) void notifyGoldTradeOpened({
        side,
        lots: result.lots,
        entryPrice: result.price,
        stopLoss: sl,
        takeProfit: tp,
        strategy: String(body.comment || "Manual Order"),
        accountMode: cfg.isDemo ? `${cfg.label} (Exness Demo)` : `${cfg.label} (Exness Live)`,
        balance: snapshot.balance,
        equity: snapshot.equity,
      }).catch(() => {});

      return NextResponse.json({
        ...result,
        success: true,
        result,
      });
    }

    if (body.action === "amend") {
      const positionId = Number(body.positionId);
      const rawSl = body.stopLossPrice ?? body.stopLoss;
      const rawTp = body.takeProfitPrice ?? body.takeProfit;
      const sl = rawSl !== undefined && rawSl !== null && rawSl !== "" ? Number(rawSl) : undefined;
      const tp = rawTp !== undefined && rawTp !== null && rawTp !== "" ? Number(rawTp) : undefined;
      if (!positionId) {
        return NextResponse.json({ success: false, error: "positionId required" }, { status: 400 });
      }
      const res = await amendExnessGoldSLTP(cfg, positionId, sl, tp);
      return NextResponse.json({ success: true, result: res });
    }

    if (body.action === "close") {
      const positionId = Number(body.positionId);
      const pct = Math.min(100, Math.max(1, Number(body.closePct || 100)));
      if (!positionId) {
        return NextResponse.json({ success: false, error: "positionId required" }, { status: 400 });
      }
      const res = await closeExnessGoldPosition(cfg, positionId, pct);
      const state = await getGoldEngineState(userId);
      state.auditLog.unshift({
        id: `exncls_${Date.now()}`,
        timestamp: Date.now(),
        type: "ORDER",
        message: `[Exness] Closed ${pct}% of position #${positionId}`,
      });
      await saveGoldEngineState(state, userId);
      return NextResponse.json({ success: true, result: res });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Exness API operation failed" },
      { status: 500 }
    );
  }
}
