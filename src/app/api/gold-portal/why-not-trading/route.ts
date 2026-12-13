import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { getGoldPortalConfig, getGoldEngineState } from "@/lib/goldEngine";
import { getGoldMt5Config, getMt5GoldSnapshot } from "@/lib/goldMt5";
import { getLastGoldFeedMeta } from "@/lib/goldFeed";
import {
  DEFAULT_GOLD_GUARDS,
  currentSessionBucket,
  evaluateGoldGuards,
  inRolloverWindow,
} from "@/lib/goldGuards";

export const dynamic = "force-dynamic";

/**
 * "Why did it not trade?" - every gate the bot has to pass, with its live value and verdict.
 * Previously this knowledge only existed as strings buried in the audit log.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;
    const config = await getGoldPortalConfig();
    const state = await getGoldEngineState();
    const mt5Cfg = await getGoldMt5Config().catch(() => null);
    const feedMeta = getLastGoldFeedMeta();

    let mt5Snap: any = null;
    let mt5Error: string | null = null;
    if (mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server) {
      try {
        mt5Snap = await getMt5GoldSnapshot(mt5Cfg);
      } catch (err: any) {
        mt5Error = err?.message || "MT5 snapshot failed";
      }
    }

    const openPositions = (mt5Snap?.positions || []).map((p: any) => ({
      lots: Number(p.lots || 0),
      entryPrice: Number(p.entryPrice || 0),
      side: String(p.side || ""),
    }));

    const guards = {
      ...DEFAULT_GOLD_GUARDS,
      maxSpreadUsd: config.maxSpreadUsd ?? DEFAULT_GOLD_GUARDS.maxSpreadUsd,
      maxOpenPositions: config.maxOpenPositions ?? DEFAULT_GOLD_GUARDS.maxOpenPositions,
      session: {
        ...DEFAULT_GOLD_GUARDS.session,
        allowAsian: config.allowAsianSession ?? DEFAULT_GOLD_GUARDS.session.allowAsian,
        allowLondon: config.allowLondonSession ?? DEFAULT_GOLD_GUARDS.session.allowLondon,
        allowNewYork: config.allowNySession ?? DEFAULT_GOLD_GUARDS.session.allowNewYork,
      },
    };

    const topSignal = (state.signals || []).find((s) => s.status === "ACTIVE") || state.signals?.[0] || null;

    const verdict = topSignal
      ? evaluateGoldGuards(
          {
            now: new Date(),
            spreadUsd: mt5Snap?.spot?.spread ?? null,
            quoteAgeSec: null,
            feedSource: feedMeta?.source || "BINANCE_XAUUSDT",
            openPositions,
            newLots: topSignal.suggestedLots,
            entryPrice: topSignal.entryPrice,
            stopLossPrice: topSignal.stopLoss,
          },
          guards
        )
      : null;

    const checks = [
      {
        id: "engine_mode",
        label: "Engine mode",
        value: config.mode,
        passed: config.mode === "FULL_AUTO",
        hint:
          config.mode === "OFF"
            ? "Engine is OFF. Turn it on to allow entries."
            : config.mode === "SEMI_AUTO"
            ? "Semi-auto: entries wait for your confirmation."
            : "Fully automatic entries are allowed.",
      },
      {
        id: "broker_connection",
        label: "MT5 broker connection",
        value: mt5Snap ? `Connected (${mt5Snap.server || "broker"})` : mt5Error || "Not connected",
        passed: Boolean(mt5Snap),
        hint: mt5Snap ? undefined : "The bridge/terminal is not reachable, so no order can be placed.",
      },
      {
        id: "feed",
        label: "Price feed",
        value:
          feedMeta?.source === "EXNESS_API"
            ? "Exness API (XAUUSD)"
            : feedMeta?.source === "MT5_BROKER"
            ? "MT5 broker (XAUUSD)"
            : feedMeta?.source === "BINANCE_XAUUSDT"
            ? "Binance proxy (XAUUSDT)"
            : "Unknown",
        passed: feedMeta?.source === "EXNESS_API" || feedMeta?.source === "MT5_BROKER",
        hint:
          feedMeta?.source === "EXNESS_API" || feedMeta?.source === "MT5_BROKER"
            ? undefined
            : "Signals are computed on an exchange proxy, not the instrument you trade.",
      },
      {
        id: "spread",
        label: "Spread",
        value: mt5Snap?.spot?.spread != null ? `$${Number(mt5Snap.spot.spread).toFixed(2)}` : "n/a",
        passed:
          mt5Snap?.spot?.spread == null ? true : Number(mt5Snap.spot.spread) <= guards.maxSpreadUsd,
        hint: `Cap $${guards.maxSpreadUsd.toFixed(2)}`,
      },
      {
        id: "session",
        label: "Session",
        value: currentSessionBucket(new Date()),
        passed: !inRolloverWindow(new Date(), guards.session.rolloverBufferMins),
        hint: inRolloverWindow(new Date(), guards.session.rolloverBufferMins)
          ? "Broker rollover: spreads widen, entries paused."
          : undefined,
      },
      {
        id: "exposure",
        label: "Open positions",
        value: `${openPositions.length} / ${guards.maxOpenPositions}`,
        passed: openPositions.length < guards.maxOpenPositions,
        hint: `Max exposure $${guards.maxExposureUsd.toFixed(0)}`,
      },
    ];

    return NextResponse.json({
      success: true,
      timestamp: Date.now(),
      tradableNow: checks.every((c) => c.passed) && Boolean(verdict?.allowed),
      checks,
      guards,
      verdict,
      topSignal: topSignal
        ? {
            side: topSignal.side,
            strategy: topSignal.strategyLabel,
            confidence: topSignal.confidence,
            status: topSignal.status,
            blockReason: topSignal.blockReason || null,
          }
        : null,
      recentBlocks: (state.auditLog || [])
        .filter((a) => a.type === "RISK_GUARD")
        .slice(0, 8)
        .map((a) => ({ timestamp: a.timestamp, message: a.message })),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Explain failed" }, { status: 500 });
  }
}