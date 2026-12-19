import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { isGoldAdminId } from "@/lib/goldTenant";
import {
  amendMt5GoldSLTP,
  closeMt5GoldPosition,
  connectMt5Account,
  encryptSecret,
  getGoldMt5Config,
  getMt5GoldCandlesFresh,
  getMt5GoldSnapshot,
  getMt5GoldTrades,
  placeMt5GoldMarketOrder,
  saveGoldMt5Config,
  StoredGoldMt5Config,
} from "@/lib/goldMt5";
import { decryptSecret } from "@/lib/goldBinance";
import { getGoldExnessConfig, saveGoldExnessConfig } from "@/lib/goldExness";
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
    if (!isGoldAdminId(userId)) {
      return NextResponse.json({
        success: true,
        connected: false,
        enabled: false,
        adminOnly: true,
      });
    }
    const cfg = await getGoldMt5Config(userId);
    if (!cfg || !cfg.login || !cfg.server) {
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
        getMt5GoldSnapshot(cfg),
        getMt5GoldTrades(cfg),
      ]);
    } catch (err: any) {
      error = err?.message || "Failed to reach MT5 bridge";
    }

    return NextResponse.json({
      success: true,
      connected: Boolean(snapshot),
      enabled: cfg.enabled,
      isDemo: cfg.isDemo,
      label: cfg.label,
      login: cfg.login,
      server: cfg.server,
      symbol: snapshot?.symbol || cfg.symbol || "XAUUSD",
      bridgeUrl: cfg.bridgeUrl || "",
      snapshot,
      trades,
      error,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "MT5 status error" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  let userId = "";
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    userId = auth.user.id;
    if (!isGoldAdminId(userId)) {
      return NextResponse.json(
        { success: false, error: "MetaTrader 5 is restricted to the Admin account." },
        { status: 403 }
      );
    }
    const body = await req.json();

    if (body.action === "connect") {
      const login = String(body.login || "").trim();
      const password = String(body.password || "").trim();
      const server = String(body.server || "").trim().replace(/^server(?=axi)/i, "");
      if (!login || !password || !server) {
        return NextResponse.json(
          { success: false, error: "MT5 Login ID, Password, and Broker Server are required" },
          { status: 400 }
        );
      }

      const isDemo =
        body.isDemo !== undefined
          ? Boolean(body.isDemo)
          : /demo|trial|contest/i.test(server);

      const candidate: StoredGoldMt5Config = {
        enabled: true,
        isDemo,
        label: String(body.label || `${server.split("-")[0] || "MT5"} (${isDemo ? "Demo" : "LIVE"})`).slice(0, 40),
        login,
        encryptedPassword: encryptSecret(password),
        server,
        symbol: body.symbol ? String(body.symbol).trim() : undefined,
        bridgeUrl: body.bridgeUrl ? String(body.bridgeUrl).trim() : undefined,
        bridgeToken: body.bridgeToken ? String(body.bridgeToken).trim() : undefined,
        maxMarginUsagePct: Number(body.maxMarginUsagePct ?? 35),
      };

      const conn = await connectMt5Account(candidate, password);
      if (!candidate.symbol && conn.symbol) {
        candidate.symbol = conn.symbol;
      }
      const snapshot = await getMt5GoldSnapshot(candidate);
      await saveGoldMt5Config(candidate, userId);

      return NextResponse.json({
        success: true,
        connected: true,
        enabled: true,
        isDemo: candidate.isDemo,
        label: candidate.label,
        login: candidate.login,
        server: candidate.server,
        symbol: snapshot.symbol,
        snapshot,
      });
    }

    if (body.action === "resume") {
      // One click gets a saved account trading again after a bridge or terminal restart:
      // the stored credentials are re-sent, no password re-entry and no new account added.
      const cfg = await getGoldMt5Config(userId);
      if (!cfg || !cfg.login || !cfg.server) {
        return NextResponse.json(
          { success: false, error: "No saved MT5 account to resume. Add an account first." },
          { status: 400 }
        );
      }
      const password = decryptSecret(cfg.encryptedPassword);
      if (!password) {
        return NextResponse.json(
          { success: false, error: "Stored password could not be read; re-enter the account details." },
          { status: 400 }
        );
      }
      await connectMt5Account(cfg, password);
      const exnCfg = await getGoldExnessConfig(userId).catch(() => null);
      if (exnCfg?.enabled) {
        exnCfg.enabled = false;
        await saveGoldExnessConfig(exnCfg, userId).catch(() => {});
      }
      cfg.enabled = true;
      await saveGoldMt5Config(cfg, userId);
      const snapshot = await getMt5GoldSnapshot(cfg);
      return NextResponse.json({
        success: true,
        connected: true,
        enabled: true,
        label: cfg.label,
        login: cfg.login,
        server: cfg.server,
        symbol: snapshot.symbol,
        snapshot,
      });
    }

    if (body.action === "disconnect") {
      await saveGoldMt5Config(null, userId);
      return NextResponse.json({ success: true, connected: false });
    }

    const cfg = await getGoldMt5Config(userId);
    if (!cfg || !cfg.login) {
      return NextResponse.json({ success: false, error: "MT5 account not connected" }, { status: 400 });
    }

    if (body.action === "toggle") {
      cfg.enabled = Boolean(body.enabled);
      if (cfg.enabled) {
        const exnCfg = await getGoldExnessConfig(userId).catch(() => null);
        if (exnCfg?.enabled) {
          exnCfg.enabled = false;
          await saveGoldExnessConfig(exnCfg, userId).catch(() => {});
        }
      }
      await saveGoldMt5Config(cfg, userId);
      return NextResponse.json({ success: true, enabled: cfg.enabled });
    }

    if (body.action === "order") {
      const side = body.side === "SELL" ? "SELL" : "BUY";
      const cid = String(body.cid || "mt5-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8));

      // A retried submit returns the original fill: never a second position.
      const cached = await getCachedGoldOrder(cid, userId);
      if (cached) return NextResponse.json(cached);

      const lockOwner = "order:" + cid;
      if (!(await acquireGoldLock(lockOwner, 25000, userId))) {
        return NextResponse.json(
          { success: false, error: "Another gold order is being submitted right now, retry in a moment" },
          { status: 409 }
        );
      }

      try {
        const settings = await getGoldRiskSettings(userId);
        const snap = await getMt5GoldSnapshot(cfg);
        const mid = snap.spot.mid || Number(body.entryPrice || 0);
        if (!(mid > 0)) {
          return NextResponse.json({ success: false, error: "No broker quote available" }, { status: 503 });
        }

        const slDist = body.slDistance ? Number(body.slDistance) : 0;
        const tpDist = body.tpDistance ? Number(body.tpDistance) : 0;
        const slPrice = body.slPrice
          ? Number(body.slPrice)
          : slDist > 0
            ? side === "BUY" ? mid - slDist : mid + slDist
            : 0;
        const tpPrice = body.tpPrice
          ? Number(body.tpPrice)
          : tpDist > 0
            ? side === "BUY" ? mid + tpDist : mid - tpDist
            : 0;
        const lots = Number(body.lots);
        if (!Number.isFinite(lots) || lots < 0.01 || lots > 50) {
          return NextResponse.json({ success: false, error: "Invalid lot size (0.01 - 50)" }, { status: 400 });
        }

        // Feed freshness, measured on the terminal clock that produced the last candle.
        let candleAge: number | null = null;
        let candleAgeSec: number | null = null;
        try {
          const fresh = await getMt5GoldCandlesFresh(cfg, "15m", 2);
          const last = fresh.candles[fresh.candles.length - 1];
          candleAge = candleAgeMinutes(last ? last.time : null, fresh.serverTimeMs);
          if (last && fresh.serverTimeMs) {
            candleAgeSec = Math.max(0, Math.round((fresh.serverTimeMs - last.time * 1000) / 1000));
          }
        } catch {
          candleAge = null;
        }

        const deals = (await getMt5GoldTrades(cfg, 2)) as unknown as Mt5Deal[];
        const dailyPnl = realizedPnlSince(deals, Date.now() - 24 * 60 * 60 * 1000);
        const lossStreak = consecutiveLosses(deals);
        const rejects = await goldRejectStreak();

        let newsLocked = false;
        let newsReason: string | null = null;
        try {
          const [calendar, restrictions] = await Promise.all([fetchEconomicCalendar(), getNewsRestrictions(userId)]);
          if (calendar.events.length > 0) {
            const lock = evaluateNewsLockout(calendar.events, restrictions);
            newsLocked = lock.isLocked;
            newsReason = lock.reason;
          } else if (restrictions.enabled && calendar.error) {
            newsLocked = true;
            newsReason = `Economic calendar unavailable (${calendar.error}) â€” fail-closed`;
          }
        } catch {
          newsLocked = false;
        }

        const verdict = evaluateGoldEntry(
          {
            side,
            lots,
            entryPrice: mid,
            stopLossPrice: slPrice,
            takeProfitPrice: tpPrice,
            spreadUsd: snap.spot.spread,
            leverage: snap.leverage,
            balance: snap.balance,
            equity: snap.equity,
            freeMargin: snap.freeMargin,
            marginUsed: snap.marginUsed,
            openPositions: (snap.positions || []).map((p) => ({
              side: p.side,
              lots: p.lots,
              entryPrice: p.entryPrice,
              currentPrice: p.currentPrice,
            })),
            dailyPnl,
            consecutiveLosses: lossStreak,
            recentRejects: rejects.count,
            lastRejectMs: rejects.lastMs,
            candleAgeMin: candleAge,
            feedSource: "MT5_BROKER",
            quoteAgeSec: candleAgeSec,
            newsLocked,
            newsReason,
          },
          settings
        );

        if (!verdict.allowed) {
          await appendGoldAudit({
            ts: Date.now(),
            cid,
            source: String(body.source || "manual"),
            type: "order",
            ok: false,
            lots,
            reasons: verdict.blockers,
          }, userId);
          return NextResponse.json(
            {
              success: false,
              error: verdict.blockers.join("; "),
              blockers: verdict.blockers,
              warnings: verdict.warnings,
              riskUsd: verdict.riskUsd,
              marginUsd: verdict.marginUsd,
              marginLevelAfter: verdict.marginLevelAfter,
            },
            { status: 422 }
          );
        }

        let res: Awaited<ReturnType<typeof placeMt5GoldMarketOrder>>;
        try {
          res = await placeMt5GoldMarketOrder(cfg, {
            side,
            lots,
            stopLossPrice: slPrice,
            takeProfitPrice: tpPrice,
            cid,
            comment: body.strategy ? "M:" + String(body.strategy).slice(0, 22) : "Manual Ticket",
          });
        } catch (err: any) {
          await appendGoldAudit({
            ts: Date.now(),
            cid,
            source: String(body.source || "manual"),
            type: "order",
            ok: false,
            lots,
            sl: slPrice,
            tp: tpPrice,
            error: String(err?.message || "order failed"),
          }, userId);
          throw err;
        }

        // A reported fill is verified against the broker: the position must be selectable again.
        let confirmed = res.confirmed !== false;
        let ticket = Number(res.ticket || 0);
        if (!confirmed) {
          await new Promise((r) => setTimeout(r, 1500));
          try {
            const after = await getMt5GoldSnapshot(cfg);
            const match = (after.positions || []).find(
              (p) => (!ticket || Number(p.positionId) === ticket) && p.symbol === (res.symbol || snap.symbol)
            );
            if (match) {
              confirmed = true;
              if (!ticket) ticket = Number(match.positionId);
            }
          } catch {
            confirmed = false;
          }
        }

        const result = {
          success: true,
          ticket,
          lots: res.lots ?? lots,
          price: res.price ?? mid,
          sl: res.sl ?? slPrice,
          tp: res.tp ?? tpPrice,
          confirmed,
          riskUsd: verdict.riskUsd,
          marginUsd: verdict.marginUsd,
          marginLevelAfter: verdict.marginLevelAfter,
        };
        await rememberGoldOrder(cid, result, userId);

        const engineState = await getGoldEngineState(userId);
        const now = Date.now();
        const journal = engineState.liveTradeJournal || [];
        journal.unshift({
          id: "mt5m_" + now,
          ticket,
          cid,
          side,
          entryTime: now,
          entryPrice: result.price,
          lots: result.lots,
          strategy: body.strategy || "Manual Ticket",
          entryReason: body.reason || "Manual MT5 Order",
          origSl: result.sl,
          origTp: result.tp,
          riskUsd: result.riskUsd,
          marketCondition: "Live Market",
          newsState: newsLocked ? "LOCKED" : "CLEAR",
          mfeR: 0,
          maeR: 0,
        });
        engineState.liveTradeJournal = journal.slice(0, 100);
        await saveGoldEngineState(engineState, userId);

        await appendGoldAudit({
          ts: now,
          cid,
          source: String(body.source || "manual"),
          type: "order",
          ok: true,
          ticket,
          lots: result.lots,
          price: result.price,
          sl: result.sl,
          tp: result.tp,
        }, userId);

        if (isGoldAdminId(userId)) void notifyGoldTradeOpened({
          accountMode: cfg.isDemo ? cfg.label + " (MT5 Demo)" : cfg.label + " (MT5 LIVE)",
          side,
          lots: result.lots,
          entryPrice: result.price,
          stopLoss: result.sl,
          takeProfit: result.tp,
          strategy: body.strategy || "Manual",
          balance: snap.balance,
          equity: snap.equity,
        });

        return NextResponse.json(result);
      } finally {
        await releaseGoldLock(lockOwner, userId);
      }
    }
    if (body.action === "close") {
      const ticket = Number(body.positionId || body.ticket);
      if (!ticket) {
        return NextResponse.json({ success: false, error: "Position ticket is required" }, { status: 400 });
      }
      await closeMt5GoldPosition(cfg, ticket, Number(body.closePct || 100));
      return NextResponse.json({ success: true });
    }

    if (body.action === "amend") {
      const ticket = Number(body.positionId || body.ticket);
      if (!ticket) {
        return NextResponse.json({ success: false, error: "Position ticket is required" }, { status: 400 });
      }
      await amendMt5GoldSLTP(
        cfg,
        ticket,
        body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
        body.takeProfit !== undefined ? Number(body.takeProfit) : undefined
      );
      return NextResponse.json({ success: true });
    }

    if (body.action === "update_live_note") {
      const dealId = String(body.dealId || "").trim();
      if (!dealId) return NextResponse.json({ success: false, error: "dealId is required" }, { status: 400 });
      const engineState = await getGoldEngineState(userId);
      engineState.liveTradeNotes = engineState.liveTradeNotes || {};
      engineState.liveTradeNotes[dealId] = String(body.userNotes || "").slice(0, 1000);
      await saveGoldEngineState(engineState, userId);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Unknown MT5 action" }, { status: 400 });
  } catch (err: any) {
    const errMsg = err?.message || "MT5 action failed";
    if (isGoldAdminId(userId)) void notifyGoldError({
      accountMode: "MT5 XAUUSD",
      action: "API Action",
      error: errMsg,
    });
    return NextResponse.json({ success: false, error: errMsg }, { status: 500 });
  }
}
