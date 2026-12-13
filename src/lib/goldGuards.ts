/**
 * Execution guards for the gold bot. Every one of these can veto an entry, and every veto returns
 * a human-readable reason so the UI can explain "why it did not trade".
 */

export interface GoldSessionWindow {
  allowAsian: boolean;
  allowLondon: boolean;
  allowNewYork: boolean;
  /** Skip N minutes either side of the broker daily rollover (server time 00:00). */
  rolloverBufferMins: number;
}

export interface GoldExecutionGuards {
  /** Refuse entries when bid/ask spread exceeds this many USD. */
  maxSpreadUsd: number;
  /** Refuse entries when the quote is older than this. */
  maxQuoteAgeSec: number;
  /** Max notional exposure in USD across all gold positions. */
  maxExposureUsd: number;
  /** Max simultaneous gold positions. */
  maxOpenPositions: number;
  /** Max USD risk (entry-to-stop) for a single trade. */
  maxRiskPerTradeUsd: number;
  session: GoldSessionWindow;
  /** Never take a new entry on the exchange-proxy feed while a broker account is configured. */
  requireBrokerFeed: boolean;
}

export const DEFAULT_GOLD_GUARDS: GoldExecutionGuards = {
  maxSpreadUsd: 0.9,
  maxQuoteAgeSec: 30,
  maxExposureUsd: 10000,
  maxOpenPositions: 1,
  maxRiskPerTradeUsd: 20,
  // Single source of truth for session defaults: DEFAULT_GOLD_RISK in goldRisk.ts derives its
  // session from this object, so the two guard files can never drift apart again.
  session: {
    allowAsian: true,
    allowLondon: true,
    allowNewYork: true,
    rolloverBufferMins: 5,
  },
  requireBrokerFeed: true,
};

export interface GoldGuardInput {
  now: Date;
  spreadUsd: number | null;
  quoteAgeSec: number | null;
  feedSource: "EXNESS_API" | "MT5_BROKER" | "YAHOO_GOLD" | "BINANCE_XAUUSDT";
  openPositions: Array<{ lots: number; entryPrice: number; currentPrice?: number; side: string }>;
  newLots: number;
  entryPrice: number;
  stopLossPrice: number;
  contractSizeOz?: number;
}

export interface GoldGuardVerdict {
  allowed: boolean;
  blockers: string[];
  warnings: string[];
  exposureUsd: number;
  riskUsd: number;
}

const SESSION_UTC_HOURS = {
  asian: [0, 7],
  london: [7, 16],
  newYork: [13, 21],
};

export function currentSessionBucket(now: Date): "ASIAN" | "LONDON" | "NEW_YORK" | "OFF_HOURS" {
  const h = now.getUTCHours();
  if (h >= SESSION_UTC_HOURS.newYork[0] && h < SESSION_UTC_HOURS.newYork[1]) return "NEW_YORK";
  if (h >= SESSION_UTC_HOURS.london[0] && h < SESSION_UTC_HOURS.london[1]) return "LONDON";
  if (h >= SESSION_UTC_HOURS.asian[0] && h < SESSION_UTC_HOURS.asian[1]) return "ASIAN";
  return "OFF_HOURS";
}

/** True when the broker is in its daily rollover window (spreads blow out). */
export function inRolloverWindow(now: Date, bufferMins: number): boolean {
  const minutesOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
  // Check both 00:00 UTC and 21:00 / 22:00 UTC (00:00 broker server time in UTC+2/+3).
  const nearUtcMidnight = minutesOfDay <= bufferMins || minutesOfDay >= 24 * 60 - bufferMins;
  const nearUtcPlus3Midnight = Math.abs(minutesOfDay - 21 * 60) <= bufferMins;
  const nearUtcPlus2Midnight = Math.abs(minutesOfDay - 22 * 60) <= bufferMins;
  // Also guard the first 15m of Sunday 22:00 UTC weekly open spread spike
  const sundayOpen = now.getUTCDay() === 0 && now.getUTCHours() === 22 && now.getUTCMinutes() < Math.max(15, bufferMins);
  return nearUtcMidnight || nearUtcPlus3Midnight || nearUtcPlus2Midnight || sundayOpen;
}

export function evaluateGoldGuards(input: GoldGuardInput, guards: GoldExecutionGuards): GoldGuardVerdict {
  const contractSizeOz = input.contractSizeOz && input.contractSizeOz > 0 ? input.contractSizeOz : 100;
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!Number.isFinite(input.newLots) || input.newLots <= 0) {
    blockers.push("Invalid lot size (must be finite and > 0)");
  }
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
    blockers.push("Invalid entry price (must be finite and > 0)");
  }
  if (!Number.isFinite(input.stopLossPrice) || input.stopLossPrice <= 0) {
    blockers.push("Invalid stop-loss price (must be finite and > 0)");
  }

  if (guards.requireBrokerFeed && input.feedSource !== "EXNESS_API" && input.feedSource !== "MT5_BROKER") {
    blockers.push(
      input.feedSource === "YAHOO_GOLD"
        ? "Chart is on Yahoo Gold fallback, not your broker XAUUSD"
        : "Chart is on the exchange proxy (XAUUSDT), not your broker XAUUSD"
    );
  }

  if (guards.maxSpreadUsd > 0) {
    if (input.spreadUsd === null && guards.requireBrokerFeed) {
      blockers.push("Broker spread unavailable (fail-closed)");
    } else if (input.spreadUsd !== null && (!Number.isFinite(input.spreadUsd) || input.spreadUsd > guards.maxSpreadUsd)) {
      blockers.push(`Spread $${Number(input.spreadUsd).toFixed(2)} exceeds the $${guards.maxSpreadUsd.toFixed(2)} cap`);
    }
  }

  if (guards.maxQuoteAgeSec > 0) {
    if (input.quoteAgeSec === null && guards.requireBrokerFeed) {
      blockers.push("Broker quote age unavailable (fail-closed)");
    } else if (input.quoteAgeSec !== null && (!Number.isFinite(input.quoteAgeSec) || input.quoteAgeSec > guards.maxQuoteAgeSec)) {
      blockers.push(`Quote is ${Math.round(Number(input.quoteAgeSec))}s old (max ${guards.maxQuoteAgeSec}s)`);
    }
  }

  if (inRolloverWindow(input.now, guards.session.rolloverBufferMins)) {
    blockers.push(`Broker rollover window (±${guards.session.rolloverBufferMins}m)`);
  }

  const bucket = currentSessionBucket(input.now);
  const allowedSession =
    bucket === "OFF_HOURS"
      ? true
      : bucket === "ASIAN"
        ? guards.session.allowAsian
        : bucket === "LONDON"
          ? guards.session.allowLondon
          : guards.session.allowNewYork;
  if (!allowedSession) blockers.push(`${bucket} session is disabled`);

  if (input.openPositions.length >= guards.maxOpenPositions) {
    blockers.push(`Already holding ${input.openPositions.length}/${guards.maxOpenPositions} gold position(s)`);
  }

  const exposureUsd = input.openPositions.reduce(
    (sum, p) => sum + Math.abs(p.lots) * contractSizeOz * p.entryPrice,
    0
  );
  const newExposure = Math.abs(input.newLots) * contractSizeOz * input.entryPrice;
  if (guards.maxExposureUsd > 0 && exposureUsd + newExposure > guards.maxExposureUsd) {
    blockers.push(
      `Exposure $${(exposureUsd + newExposure).toFixed(0)} would exceed the $${guards.maxExposureUsd.toFixed(0)} cap`
    );
  }

  const stopDistance = Math.abs(input.entryPrice - input.stopLossPrice);
  const riskUsd = Math.abs(input.newLots) * contractSizeOz * stopDistance;
  if (guards.maxRiskPerTradeUsd > 0 && riskUsd > guards.maxRiskPerTradeUsd) {
    blockers.push(`Trade risks $${riskUsd.toFixed(2)}, above the $${guards.maxRiskPerTradeUsd.toFixed(2)} cap`);
  }
  if (stopDistance <= 0) {
    blockers.push("No stop-loss on the signal; refusing to enter unprotected");
  }

  if (riskUsd > 0 && riskUsd < 0.05) {
    warnings.push("Risk per trade is tiny; broker minimum lot may dominate the outcome");
  }

  return { allowed: blockers.length === 0, blockers, warnings, exposureUsd, riskUsd };
}

/** Should this close be allowed? Never block exits - a guard that traps you is worse than none. */
export function canExitPosition(): boolean {
  return true;
}