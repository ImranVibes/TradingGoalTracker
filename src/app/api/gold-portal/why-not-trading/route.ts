import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { getGoldPortalConfig, getGoldEngineState } from "@/lib/goldEngine";
import { getGoldExnessConfig, getExnessGoldSnapshot } from "@/lib/goldExness";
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
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const [config, state, exnessCfg, mt5Cfg] = await Promise.all([
      getGoldPortalConfig(auth.user.id),
      getGoldEngineState(auth.user.id),
      getGoldExnessConfig(auth.user.id).catch(() => null),
      getGoldMt5Config(auth.user.id).catch(() => null),
    ]);
    const feedMeta = getLastGoldFeedMeta();

    let activeSnap: any = null;
    let activeBrokerName = "Local Demo";
    let brokerError: string | null = null;
    const useExness = Boolean(exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId);
    const useMt5 = !useExness && Boolean(mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server);

    if (useExness && exnessCfg) {
      activeBrokerName = `Exness (${exnessCfg.label || exnessCfg.accountId})`;
      try {
        activeSnap = await getExnessGoldSnapshot(exnessCfg);
      } catch (err: any) {
        brokerError = err?.message || "Exness snapshot failed";
      }
    } else if (useMt5 && mt5Cfg) {
      activeBrokerName = `MT5 (${mt5Cfg.label || mt5Cfg.login})`;
      try {
        activeSnap = await getMt5GoldSnapshot(mt5Cfg);
      } catch (err: any) {
        brokerError = err?.message || "MT5 snapshot failed";
      }
    }

    const openPositions = (activeSnap?.positions || []).map((p: any) => ({
      lots: Number(p.lots || 0),
      entryPrice: Number(p.entryPrice || 0),
      side: String(p.side || ""),
    }));

    const guards = {
      ...DEFAULT_GOLD_GUARDS,
      maxSpreadUsd: config.maxSpreadUsd ?? DEFAULT_GOLD_GUARDS.maxSpreadUsd,
      maxOpenPositions: config.maxOpenPositions ?? DEFAULT_GOLD_GUARDS.maxOpenPositions,
      requireBrokerFeed: useExness || useMt5,
      session: {
        ...DEFAULT_GOLD_GUARDS.session,
        allowAsian: config.allowAsianSession ?? DEFAULT_GOLD_GUARDS.session.allowAsian,
        allowLondon: config.allowLondonSession ?? DEFAULT_GOLD_GUARDS.session.allowLondon,
        allowNewYork: config.allowNySession ?? DEFAULT_GOLD_GUARDS.session.allowNewYork,
      },
    };

    const topSignal = (state.signals || []).find((s) => s.status === "ACTIVE") || state.signals?.[0] || null;
    const hasLiveQuote = Boolean(activeSnap?.spot?.mid > 0);
    const spreadVal = hasLiveQuote ? Number(activeSnap.spot.spread) : null;
    const feedSource = useExness
      ? "EXNESS_API"
      : useMt5
      ? "MT5_BROKER"
      : feedMeta?.source || "BINANCE_XAUUSDT";

    const verdict = topSignal
      ? evaluateGoldGuards(
          {
            now: new Date(),
            spreadUsd: spreadVal,
            quoteAgeSec: hasLiveQuote ? 0 : null,
            feedSource,
            openPositions,
            newLots: topSignal.suggestedLots,
            entryPrice: topSignal.entryPrice,
            stopLossPrice: topSignal.stopLoss,
          },
          guards
        )
      : null;

    const bucket = currentSessionBucket(new Date());
    const sessionEnabled =
      bucket === "OFF_HOURS"
        ? true
        : bucket === "ASIAN"
        ? guards.session.allowAsian
        : bucket === "LONDON"
        ? guards.session.allowLondon
        : guards.session.allowNewYork;
    const inRollover = inRolloverWindow(new Date(), guards.session.rolloverBufferMins);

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
        label: `${activeBrokerName} connection`,
        value: activeSnap ? `Connected (${activeSnap.server || activeBrokerName})` : brokerError || (useExness || useMt5 ? "Not connected" : "Local Demo"),
        passed: useExness || useMt5 ? Boolean(activeSnap) : true,
        hint: activeSnap || !(useExness || useMt5) ? undefined : "The broker is not reachable, so no live order can be placed.",
      },
      {
        id: "feed",
        label: "Price feed",
        value:
          feedSource === "EXNESS_API"
            ? "Exness API (XAUUSD)"
            : feedSource === "MT5_BROKER"
            ? "MT5 broker (XAUUSD)"
            : feedSource === "YAHOO_GOLD"
            ? "Yahoo Gold (GC=F)"
            : "Binance proxy (XAUUSDT)",
        passed: !(useExness || useMt5) || feedSource === "EXNESS_API" || feedSource === "MT5_BROKER",
        hint:
          feedSource === "EXNESS_API" || feedSource === "MT5_BROKER"
            ? undefined
            : "Signals are computed on a non-broker fallback feed.",
      },
      {
        id: "spread",
        label: "Spread",
        value: spreadVal != null ? `$${spreadVal.toFixed(2)}` : "n/a",
        passed: spreadVal == null ? !(useExness || useMt5) : spreadVal <= guards.maxSpreadUsd,
        hint: `Cap $${guards.maxSpreadUsd.toFixed(2)}`,
      },
      {
        id: "session",
        label: "Session",
        value: bucket,
        passed: sessionEnabled && !inRollover,
        hint: inRollover
          ? "Broker rollover: spreads widen, entries paused."
          : !sessionEnabled
          ? `${bucket} session is disabled in settings.`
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
      tradableNow: checks.every((c) => c.passed) && (verdict ? verdict.allowed : true),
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