/**
 * The single gate every gold entry passes through, manual or automated.
 *
 * Guards answer one question: may this order exist at all? They cover the broker's own numbers
 * (spread, stops, margin, margin level), the session (rollover, weekend gap, news blackout), the
 * feed (candle freshness), the account (daily loss, loss streak, reject streak) and the trade
 * itself (stop required, reward:risk, risk in dollars). A refused entry returns the exact reasons
 * so the UI can explain why nothing happened.
 */

import { acquireDistributedLock, getSettingValue, releaseDistributedLock, setSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";
import { evaluateGoldGuards, DEFAULT_GOLD_GUARDS, type GoldExecutionGuards, type GoldGuardInput, type GoldSessionWindow } from "./goldGuards";
import { evaluateLiveCircuitBreaker } from "./goldRiskGuards";
import {
  candleAgeMinutes,
  consecutiveLosses,
  inWeekendGapWindow,
  realizedPnlSince,
  type Mt5Deal,
} from "./goldRiskMath";

export { candleAgeMinutes, consecutiveLosses, inWeekendGapWindow, realizedPnlSince };
export type { Mt5Deal };

export const GOLD_RISK_SETTINGS_KEY = "gold_risk_settings_v1";
export const GOLD_EXEC_LOCK_KEY = "gold_exec_lock_v1";
export const GOLD_ORDER_CACHE_KEY = "gold_order_cache_v1";
export const GOLD_AUDIT_KEY = "gold_audit_v1";
export const GOLD_CONTRACT_OZ = 100;

export interface GoldRiskSettings {
  maxSpreadUsd: number;
  maxQuoteAgeSec: number;
  maxCandleAgeMin: number;
  maxOpenPositions: number;
  maxExposureUsd: number;
  maxRiskPerTradeUsd: number;
  minRewardRisk: number;
  minFreeMarginPct: number;
  minMarginLevelPct: number;
  maxDailyLossPct: number;
  maxConsecutiveLosses: number;
  rejectStreakLimit: number;
  rejectCooldownMins: number;
  newsBlackoutEnabled: boolean;
  weekendGapBufferMins: number;
  requireStopLoss: boolean;
  requireTakeProfit: boolean;
  contractSizeOz: number;
  requireBrokerFeed: boolean;
  session: GoldSessionWindow;
}

export const DEFAULT_GOLD_RISK: GoldRiskSettings = {
  maxSpreadUsd: 0.9,
  maxQuoteAgeSec: 30,
  maxCandleAgeMin: 20,
  maxOpenPositions: 1,
  maxExposureUsd: 10000,
  maxRiskPerTradeUsd: 20,
  minRewardRisk: 1.2,
  minFreeMarginPct: 0,
  minMarginLevelPct: 100,
  maxDailyLossPct: 4,
  maxConsecutiveLosses: 4,
  rejectStreakLimit: 5,
  rejectCooldownMins: 30,
  newsBlackoutEnabled: true,
  weekendGapBufferMins: 60,
  requireStopLoss: true,
  requireTakeProfit: true,
  contractSizeOz: GOLD_CONTRACT_OZ,
  requireBrokerFeed: true,
  // Single source of truth: the session windows live in DEFAULT_GOLD_GUARDS (goldGuards.ts).
  session: { ...DEFAULT_GOLD_GUARDS.session },
};

const LEGACY_MIGRATION_FLAG = "__legacyDefaultsMigrated";

export async function getGoldRiskSettings(userId?: string): Promise<GoldRiskSettings> {
  const key = goldScopedKey(GOLD_RISK_SETTINGS_KEY, userId);
  const saved = await getSettingValue<Partial<GoldRiskSettings> & Record<string, unknown>>(key);
  if (!saved) return { ...DEFAULT_GOLD_RISK, session: { ...DEFAULT_GOLD_RISK.session } };

  // One-time auto-upgrade of legacy broken defaults that blocked even 0.01 lot Gold
  // ($3,700+ notional). It runs exactly once and is then persisted with a flag, so a
  // user's deliberately saved $500 exposure is respected on every later read.
  if (!saved[LEGACY_MIGRATION_FLAG]) {
    if (saved.maxExposureUsd === 500) saved.maxExposureUsd = DEFAULT_GOLD_RISK.maxExposureUsd;
    if (saved.minFreeMarginPct === 25) saved.minFreeMarginPct = DEFAULT_GOLD_RISK.minFreeMarginPct;
    if (saved.minMarginLevelPct === 300) saved.minMarginLevelPct = DEFAULT_GOLD_RISK.minMarginLevelPct;
    saved[LEGACY_MIGRATION_FLAG] = true;
    await setSettingValue(key, saved);
  }

  return {
    ...DEFAULT_GOLD_RISK,
    ...(saved as Partial<GoldRiskSettings>),
    session: { ...DEFAULT_GOLD_RISK.session, ...((saved.session as GoldSessionWindow) || {}) },
  };
}

export async function saveGoldRiskSettings(patch: Partial<GoldRiskSettings>, userId?: string): Promise<GoldRiskSettings> {
  const cur = await getGoldRiskSettings(userId);
  const next: GoldRiskSettings = {
    ...cur,
    ...patch,
    session: { ...cur.session, ...((patch.session as GoldSessionWindow) || {}) },
  };
  await setSettingValue(goldScopedKey(GOLD_RISK_SETTINGS_KEY, userId), next);
  return next;
}

export function riskGuardsFrom(settings: GoldRiskSettings): GoldExecutionGuards {
  return {
    maxSpreadUsd: settings.maxSpreadUsd,
    maxQuoteAgeSec: settings.maxQuoteAgeSec,
    maxExposureUsd: settings.maxExposureUsd,
    maxOpenPositions: settings.maxOpenPositions,
    maxRiskPerTradeUsd: settings.maxRiskPerTradeUsd,
    session: settings.session,
    requireBrokerFeed: settings.requireBrokerFeed,
  };
}
export interface GoldEntryRequest {
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  spreadUsd: number | null;
  leverage: number;
  balance: number;
  equity: number;
  freeMargin: number;
  marginUsed: number;
  openPositions: Array<{ side: "BUY" | "SELL"; lots: number; entryPrice: number; currentPrice?: number }>;
  dailyPnl: number;
  consecutiveLosses: number;
  recentRejects: number;
  lastRejectMs: number | null;
  candleAgeMin: number | null;
  newsLocked: boolean;
  newsReason: string | null;
  now?: Date;
  /** Which feed produced the entry price — a proxy feed (Binance XAUUSDT) must never auto-trade. */
  feedSource: string;
  /** Age in seconds of the quote/tick behind the entry price, when known. */
  quoteAgeSec: number | null;
}

export interface GoldEntryVerdict {
  allowed: boolean;
  blockers: string[];
  warnings: string[];
  riskUsd: number;
  rewardRisk: number;
  marginUsd: number;
  marginLevelAfter: number;
  exposureUsd: number;
  dailyPnl: number;
}

export function evaluateGoldEntry(req: GoldEntryRequest, settings: GoldRiskSettings): GoldEntryVerdict {
  const now = req.now || new Date();
  const contract = settings.contractSizeOz > 0 ? settings.contractSizeOz : GOLD_CONTRACT_OZ;
  const guards = riskGuardsFrom(settings);
  const blockers: string[] = [];
  const warnings: string[] = [];

  const base = evaluateGoldGuards(
    {
      now,
      spreadUsd: req.spreadUsd,
      quoteAgeSec: req.quoteAgeSec ?? null,
      feedSource: req.feedSource as GoldGuardInput["feedSource"],
      openPositions: req.openPositions.map((p) => ({ lots: p.lots, entryPrice: p.entryPrice, currentPrice: p.currentPrice, side: p.side })),
      newLots: req.lots,
      entryPrice: req.entryPrice,
      stopLossPrice: req.stopLossPrice,
      contractSizeOz: contract,
    },
    guards
  );
  blockers.push(...base.blockers);
  warnings.push(...base.warnings);

  const slDist = Math.abs(req.entryPrice - req.stopLossPrice);
  const tpDist = Math.abs(req.takeProfitPrice - req.entryPrice);
  const riskUsd = Math.round(slDist * req.lots * contract * 100) / 100;
  const rewardRisk = slDist > 0 ? Math.round((tpDist / slDist) * 100) / 100 : 0;

  if (settings.requireStopLoss && !(req.stopLossPrice > 0)) {
    blockers.push("A stop loss is required on every entry");
  }
  if (settings.requireTakeProfit && (!Number.isFinite(req.takeProfitPrice) || !(req.takeProfitPrice > 0))) {
    blockers.push("A take profit is required on every entry");
  }
  if (slDist <= 0) {
    blockers.push("Stop loss sits on the entry price");
  }
  if (req.side === "BUY") {
    if (req.stopLossPrice > 0 && req.stopLossPrice >= req.entryPrice) blockers.push("BUY stop loss must sit below the entry");
    if (req.takeProfitPrice > 0 && req.takeProfitPrice <= req.entryPrice) blockers.push("BUY take profit must sit above the entry");
  } else {
    if (req.stopLossPrice > 0 && req.stopLossPrice <= req.entryPrice) blockers.push("SELL stop loss must sit above the entry");
    if (req.takeProfitPrice > 0 && req.takeProfitPrice >= req.entryPrice) blockers.push("SELL take profit must sit below the entry");
  }
  if (settings.minRewardRisk > 0 && slDist > 0 && tpDist > 0 && rewardRisk < settings.minRewardRisk) {
    blockers.push(`Reward:risk ${rewardRisk.toFixed(2)} is below the ${settings.minRewardRisk.toFixed(2)} minimum`);
  }
  if (settings.maxRiskPerTradeUsd > 0 && riskUsd > settings.maxRiskPerTradeUsd) {
    blockers.push(`Risk $${riskUsd.toFixed(2)} exceeds the $${settings.maxRiskPerTradeUsd.toFixed(2)} per-trade cap`);
  }

  const leverage = Math.max(1, req.leverage || 1);
  const marginUsd = Math.round((req.lots * contract * req.entryPrice) / leverage * 100) / 100;
  const freeAfter = req.freeMargin - marginUsd;
  const equityAfter = Math.max(0.01, req.equity);
  const marginUsedAfter = req.marginUsed + marginUsd;
  const marginLevelAfter = marginUsedAfter > 0 ? Math.round((equityAfter / marginUsedAfter) * 1000) / 10 : 0;
  const freePct = equityAfter > 0 ? (freeAfter / equityAfter) * 100 : 0;
  if (marginUsd > 0 && freeAfter <= 0) {
    blockers.push(`Margin $${marginUsd.toFixed(2)} exceeds free margin $${Math.max(0, req.freeMargin).toFixed(2)}`);
  } else if (marginUsd > 0 && freePct < settings.minFreeMarginPct) {
    blockers.push(`Only ${freePct.toFixed(0)}% free margin would remain after entry (min ${settings.minFreeMarginPct}%)`);
  }
  if (settings.minMarginLevelPct > 0 && marginUsedAfter > 0 && marginLevelAfter < settings.minMarginLevelPct) {
    blockers.push(`Margin level would fall to ${marginLevelAfter.toFixed(0)}% (min ${settings.minMarginLevelPct}%)`);
  }

  const breaker = evaluateLiveCircuitBreaker({
    equity: req.equity,
    balance: req.balance,
    dailyPnl: req.dailyPnl,
    consecutiveLosses: req.consecutiveLosses,
    maxDailyLossPct: settings.maxDailyLossPct,
    maxDrawdownPct: 15,
    maxConsecutiveLosses: settings.maxConsecutiveLosses,
  });
  if (breaker.blocked && breaker.reason) blockers.push(breaker.reason);

  if (settings.rejectStreakLimit > 0 && req.recentRejects >= settings.rejectStreakLimit) {
    const cooling = req.lastRejectMs ? Date.now() - req.lastRejectMs < settings.rejectCooldownMins * 60000 : true;
    if (cooling) {
      blockers.push(`${req.recentRejects} broker rejects in a row: submissions paused for ${settings.rejectCooldownMins}m`);
    }
  }

  if (settings.maxCandleAgeMin > 0) {
    if (req.candleAgeMin === null && settings.requireBrokerFeed) {
      blockers.push("Broker candle timestamp unavailable (fail-closed)");
    } else if (req.candleAgeMin !== null && (!Number.isFinite(req.candleAgeMin) || req.candleAgeMin > settings.maxCandleAgeMin)) {
      blockers.push(`Last candle is ${req.candleAgeMin}m old (max ${settings.maxCandleAgeMin}m): feed looks frozen`);
    }
  }

  if (settings.newsBlackoutEnabled && req.newsLocked) {
    blockers.push(req.newsReason || "High-impact news blackout");
  }

  if (inWeekendGapWindow(now, settings.weekendGapBufferMins)) {
    blockers.push("Weekend close: no new gold entries (gap risk)");
  }

  return {
    allowed: blockers.length === 0,
    blockers,
    warnings,
    riskUsd,
    rewardRisk,
    marginUsd,
    marginLevelAfter,
    exposureUsd: base.exposureUsd,
    dailyPnl: req.dailyPnl,
  };
}
export interface GoldAuditEntry {
  ts: number;
  cid?: string;
  source?: string;
  type: "order" | "amend" | "close" | "guard" | "system";
  ok: boolean;
  ticket?: number;
  lots?: number;
  price?: number;
  sl?: number;
  tp?: number;
  reasons?: string[];
  error?: string;
}

export async function appendGoldAudit(entry: GoldAuditEntry, userId?: string): Promise<void> {
  try {
    const key = goldScopedKey(GOLD_AUDIT_KEY, userId);
    const rows = (await getSettingValue<GoldAuditEntry[]>(key)) || [];
    rows.unshift(entry);
    await setSettingValue(key, rows.slice(0, 500));
  } catch {
    // An audit write must never block a trade or a close.
  }
}

export async function getGoldAudit(limit = 100, userId?: string): Promise<GoldAuditEntry[]> {
  const rows = (await getSettingValue<GoldAuditEntry[]>(goldScopedKey(GOLD_AUDIT_KEY, userId))) || [];
  return rows.slice(0, Math.max(1, Math.min(limit, 500)));
}

/** Consecutive failed submissions since the last success (broker rejects, disabled algo trading). */
export async function goldRejectStreak(userId?: string): Promise<{ count: number; lastMs: number | null }> {
  const rows = await getGoldAudit(200, userId);
  let count = 0;
  let lastMs: number | null = null;
  for (const row of rows) {
    if (row.type !== "order") continue;
    if (row.ok) break;
    count += 1;
    if (lastMs === null) lastMs = row.ts;
  }
  return { count, lastMs };
}

interface GoldLock {
  owner: string;
  expires: number;
}

/** One order at a time per account: two tabs (or the runner plus the page) must not both fire. */
export async function acquireGoldLock(owner: string, ttlMs = 25000, userId?: string): Promise<boolean> {
  return acquireDistributedLock(goldScopedKey(GOLD_EXEC_LOCK_KEY, userId), owner, ttlMs);
}

export async function releaseGoldLock(owner: string, userId?: string): Promise<void> {
  await releaseDistributedLock(goldScopedKey(GOLD_EXEC_LOCK_KEY, userId), owner);
}

export interface GoldOrderResult {
  success: boolean;
  ticket?: number;
  lots?: number;
  price?: number;
  sl?: number;
  tp?: number;
  confirmed?: boolean;
  error?: string;
  replayed?: boolean;
}

export async function getCachedGoldOrder(cid: string, userId?: string): Promise<GoldOrderResult | null> {
  if (!cid) return null;
  const cache = (await getSettingValue<Record<string, { ts: number; result: GoldOrderResult }>>(goldScopedKey(GOLD_ORDER_CACHE_KEY, userId))) || {};
  const hit = cache[cid];
  if (!hit) return null;
  if (Date.now() - hit.ts > 6 * 60 * 60 * 1000) return null;
  return { ...hit.result, replayed: true };
}

/** Remember a fill (and only a fill) so a retried submit returns it instead of opening again. */
export async function rememberGoldOrder(cid: string, result: GoldOrderResult, userId?: string): Promise<void> {
  if (!cid || !result.success) return;
  try {
    const key = goldScopedKey(GOLD_ORDER_CACHE_KEY, userId);
    const cache = (await getSettingValue<Record<string, { ts: number; result: GoldOrderResult }>>(key)) || {};
    cache[cid] = { ts: Date.now(), result };
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const pruned = Object.fromEntries(
      Object.entries(cache)
        .filter(([, v]) => v.ts >= cutoff)
        .sort((a, b) => b[1].ts - a[1].ts)
        .slice(0, 60)
    );
    await setSettingValue(key, pruned);
  } catch {
    // Cache is a convenience; failing to write it must not fail the fill.
  }
}