/** Binary-side view of the shared economic calendar. */
import {
  DEFAULT_NEWS_RESTRICTIONS,
  evaluateNewsLockout,
  type EconomicEventItem,
  type NewsLockoutStatus,
} from "./goldNews";
import type { BinaryNewsRestrictions } from "./binaryNewsConfig";

export interface BinaryNewsLockout {
  reason: string;
  windowMins: number;
  impact: string;
  title: string;
  country: string;
}

export function isForexOrMetalSymbol(symbol: string): boolean {
  return /^(frx|WLD)/i.test(symbol);
}

export function isExemptSymbol(symbol: string, exemptSymbols: string): boolean {
  if (!exemptSymbols || !exemptSymbols.trim()) return false;
  const upper = symbol.toUpperCase();
  return exemptSymbols
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .some((token) => upper.includes(token));
}

/**
 * Should this symbol be paused for news right now? Honours the per-impact windows (high 15m,
 * medium 10m by default), the forex-only mode, the exempt list, and never blocks on low impact
 * unless the operator explicitly opted in.
 */
export function evaluateBinaryNewsLockout(
  symbol: string,
  events: EconomicEventItem[],
  restrictions: BinaryNewsRestrictions
): BinaryNewsLockout | null {
  if (!restrictions?.enabled || !events || events.length === 0) return null;
  if (restrictions.forexSymbolsOnly && !isForexOrMetalSymbol(symbol)) return null;
  if (isExemptSymbol(symbol, restrictions.exemptSymbols)) return null;

  const fresh = events.map((e) => ({
    ...e,
    minutesUntil: Math.round((e.timestampMs - Date.now()) / 60000),
  }));

  // A negative window can never match |minutesUntil|, so low impact only blocks on opt-in.
  const status: NewsLockoutStatus = evaluateNewsLockout(fresh, {
    ...DEFAULT_NEWS_RESTRICTIONS,
    enabled: true,
    veryHighMins: restrictions.highMins,
    highMins: restrictions.highMins,
    mediumMins: restrictions.mediumMins,
    lowMins: restrictions.blockLowImpact ? restrictions.lowMins : -1,
    blockUsdOnly: restrictions.blockUsdOnly,
  });

  if (!status.isLocked || !status.activeEvent) return null;

  const impact = status.activeEvent.impact;
  const windowMins =
    impact === "MEDIUM"
      ? restrictions.mediumMins
      : impact === "LOW"
        ? restrictions.lowMins
        : restrictions.highMins;
  const reason =
    status.reason || "News Lockout (" + impact + "): " + status.activeEvent.title;

  return {
    reason,
    windowMins,
    impact,
    title: status.activeEvent.title,
    country: status.activeEvent.country,
  };
}

/** Human-readable one-liner for the activity log, or null when trading is allowed. */
export function binaryNewsBlackoutReason(
  symbol: string,
  events: EconomicEventItem[],
  restrictions: BinaryNewsRestrictions
): string | null {
  const lock = evaluateBinaryNewsLockout(symbol, events, restrictions);
  return lock ? lock.reason : null;
}