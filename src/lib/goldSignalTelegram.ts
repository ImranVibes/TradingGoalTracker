import { getSettingValue, setSettingValue } from "./db";
import { DEFAULT_BINARY_TELEGRAM_BOT_TOKEN } from "./binaryTelegram";
import type { analyzeGoldSignals, MarketCondition } from "./goldEngine";
import { formatTelegramSignalMessage } from "./goldSignalTelegramCore";
export { formatTelegramSignalMessage };

export const DEFAULT_GOLD_SIGNAL_CHANNEL_ID = "-1005820529343";
export const GOLD_TG_SIGNAL_CONFIG_KEY = "gold_tg_signal_config_v1";
export const GOLD_TG_SIGNAL_STATE_KEY = "gold_tg_signal_state_v1";

export interface GoldTelegramSignalConfig {
  channelId: string;
  autoSignalsEnabled: boolean;
  autoUpdatesEnabled: boolean;
  multiTimeframeScan: boolean;
  allowBuy: boolean;
  allowSell: boolean;
  entryZoneDistance: number; // e.g. 0.50 USD
  slMethod: "ATR_STRUCTURE" | "FIXED_PIPS";
  slAtrMultiplier: number;
  fixedSlPips: number;
  tpTargetsCount: 1 | 2 | 3;
  tp1Rr: number;
  tp2Rr: number;
  tp3Rr: number;
  maxSignalsPerDay: number;
  minMinutesBetweenSignals: number;
  allowDuringHighImpactNews: boolean;
  allowedMarketConditions: Array<"ALL" | MarketCondition>;
  signalExpiryMinutes: number;
  invalidationDistanceUsd: number;
  pipSize: number; // XAUUSD default: 0.1 ($0.10 = 1 pip)
  // Virtual Signal Trailing Stop & Breakeven (independent of broker SL)
  trailingEnabled: boolean;
  trailingStartPips: number;
  trailingDistancePips: number;
  trailingNotifyEnabled: boolean;
  breakevenEnabled: boolean;
  breakevenTriggerPips: number;
  profitLockEnabled: boolean;
  profitLockTriggerPips: number;
  profitLockOffsetPips: number;
  // Automated PNL Reports
  dailyReportEnabled: boolean;
  weeklyReportEnabled: boolean;
  monthlyReportEnabled: boolean;
}

export const DEFAULT_GOLD_TG_SIGNAL_CONFIG: GoldTelegramSignalConfig = {
  channelId: DEFAULT_GOLD_SIGNAL_CHANNEL_ID,
  autoSignalsEnabled: true,
  autoUpdatesEnabled: true,
  multiTimeframeScan: true,
  allowBuy: true,
  allowSell: true,
  entryZoneDistance: 0.5,
  slMethod: "ATR_STRUCTURE",
  slAtrMultiplier: 1.35,
  fixedSlPips: 40,
  tpTargetsCount: 3,
  tp1Rr: 1.0,
  tp2Rr: 1.8,
  tp3Rr: 2.5,
  maxSignalsPerDay: 12,
  minMinutesBetweenSignals: 15,
  allowDuringHighImpactNews: false,
  allowedMarketConditions: ["ALL"],
  signalExpiryMinutes: 60,
  invalidationDistanceUsd: 8.0,
  pipSize: 0.1,
  trailingEnabled: true,
  trailingStartPips: 25,
  trailingDistancePips: 15,
  trailingNotifyEnabled: true,
  breakevenEnabled: true,
  breakevenTriggerPips: 15,
  profitLockEnabled: true,
  profitLockTriggerPips: 35,
  profitLockOffsetPips: 12,
  dailyReportEnabled: true,
  weeklyReportEnabled: true,
  monthlyReportEnabled: true,
};

export type TelegramSignalStatus =
  | "PENDING_ENTRY"
  | "ACTIVE"
  | "TP1_HIT"
  | "TP2_HIT"
  | "TP3_HIT"
  | "SL_HIT"
  | "EXPIRED"
  | "CANCELLED";

export interface TelegramTrackedSignal {
  id: string;
  side: "BUY" | "SELL";
  entryLow: number;
  entryHigh: number;
  entryMid: number;
  filledPrice: number | null;
  filledAt: number | null;
  initialSl: number;
  currentSl: number;
  tp1: number;
  tp2: number | null;
  tp3: number | null;
  tpTargetsCount: 1 | 2 | 3;
  rrRatio: number;
  status: TelegramSignalStatus;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  breakevenMoved: boolean;
  profitLocked: boolean;
  trailingActive: boolean;
  bestPrice: number;
  createdAt: number;
  expiresAt: number;
  closedAt: number | null;
  closePrice: number | null;
  netPips: number;
  outcome: "WIN" | "LOSS" | "BREAKEVEN" | "NONE";
  telegramMessageId: number | null;
  conditionAtCreation: string;
}

export interface TelegramFailedMessage {
  id: string;
  channelId: string;
  text: string;
  editMessageId?: number | null;
  error: string;
  createdAt: number;
  attempts: number;
}

export interface GoldTelegramSignalState {
  activeSignals: TelegramTrackedSignal[];
  completedSignals: TelegramTrackedSignal[];
  failedDeliveries: TelegramFailedMessage[];
  lastPublishedAt: number;
  dailyDateKey: string;
  dailyPublishedCount: number;
  lastReportSent: {
    daily?: string;
    weekly?: string;
    monthly?: string;
  };
}

export const DEFAULT_GOLD_TG_SIGNAL_STATE: GoldTelegramSignalState = {
  activeSignals: [],
  completedSignals: [],
  failedDeliveries: [],
  lastPublishedAt: 0,
  dailyDateKey: "",
  dailyPublishedCount: 0,
  lastReportSent: {},
};

export interface SignalPnlReportStats {
  periodLabel: string;
  totalSignals: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  winningPips: number;
  losingPips: number;
  netPips: number;
  avgWinPips: number;
  avgLossPips: number;
}

function getBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || DEFAULT_BINARY_TELEGRAM_BOT_TOKEN || "").trim();
}

export function normalizeChannelId(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  return trimmed || DEFAULT_GOLD_SIGNAL_CHANNEL_ID;
}

export async function getGoldTelegramSignalConfig(): Promise<GoldTelegramSignalConfig> {
  const saved = await getSettingValue<Partial<GoldTelegramSignalConfig>>(GOLD_TG_SIGNAL_CONFIG_KEY);
  const merged: GoldTelegramSignalConfig = {
    ...DEFAULT_GOLD_TG_SIGNAL_CONFIG,
    ...(saved || {}),
    channelId: normalizeChannelId(saved?.channelId),
    allowedMarketConditions:
      Array.isArray(saved?.allowedMarketConditions) && saved.allowedMarketConditions.length > 0
        ? saved.allowedMarketConditions
        : ["ALL"],
  };
  merged.entryZoneDistance = Math.max(0.1, Number(merged.entryZoneDistance) || 0.5);
  merged.pipSize = Math.max(0.001, Number(merged.pipSize) || 0.1);
  merged.tpTargetsCount = merged.tpTargetsCount === 1 || merged.tpTargetsCount === 2 ? merged.tpTargetsCount : 3;
  return merged;
}

export async function saveGoldTelegramSignalConfig(
  patch: Partial<GoldTelegramSignalConfig>
): Promise<GoldTelegramSignalConfig> {
  const cur = await getGoldTelegramSignalConfig();
  const next: GoldTelegramSignalConfig = {
    ...cur,
    ...patch,
    channelId: normalizeChannelId(patch.channelId ?? cur.channelId),
  };
  await setSettingValue(GOLD_TG_SIGNAL_CONFIG_KEY, next);
  return next;
}

export async function getGoldTelegramSignalState(): Promise<GoldTelegramSignalState> {
  const saved = await getSettingValue<Partial<GoldTelegramSignalState>>(GOLD_TG_SIGNAL_STATE_KEY);
  return {
    ...DEFAULT_GOLD_TG_SIGNAL_STATE,
    ...(saved || {}),
    activeSignals: Array.isArray(saved?.activeSignals) ? saved.activeSignals : [],
    completedSignals: Array.isArray(saved?.completedSignals) ? saved.completedSignals : [],
    failedDeliveries: Array.isArray(saved?.failedDeliveries) ? saved.failedDeliveries : [],
    lastReportSent: { ...(saved?.lastReportSent || {}) },
  };
}

export async function saveGoldTelegramSignalState(state: GoldTelegramSignalState): Promise<void> {
  const trimmed: GoldTelegramSignalState = {
    ...state,
    activeSignals: state.activeSignals.slice(0, 50),
    completedSignals: state.completedSignals.slice(0, 500),
    failedDeliveries: state.failedDeliveries.slice(0, 50),
  };
  await setSettingValue(GOLD_TG_SIGNAL_STATE_KEY, trimmed);
}

// Signal formatter is imported from ./goldSignalTelegramCore to keep a single source of truth.

export function priceDeltaToPips(deltaPrice: number, pipSize = 0.1): number {
  const safePip = Math.max(0.001, pipSize);
  return Number((deltaPrice / safePip).toFixed(1));
}

export function pipsToPriceDelta(pips: number, pipSize = 0.1): number {
  const safePip = Math.max(0.001, pipSize);
  return Number((pips * safePip).toFixed(2));
}

export async function sendChannelTelegramRaw(params: {
  channelId: string;
  text: string;
  editMessageId?: number | null;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const token = getBotToken();
  const chatId = normalizeChannelId(params.channelId);
  if (!token) {
    return { ok: false, messageId: null, error: "TELEGRAM_BOT_TOKEN is not configured" };
  }

  const endpoint = params.editMessageId ? "editMessageText" : "sendMessage";
  const payload: Record<string, any> = {
    chat_id: chatId,
    text: params.text,
    disable_web_page_preview: true,
  };
  if (params.editMessageId) {
    payload.message_id = params.editMessageId;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        messageId: null,
        error: String(data?.description || `Telegram HTTP ${res.status}`),
      };
    }
    return {
      ok: true,
      messageId: Number(data?.result?.message_id || params.editMessageId || 0) || null,
    };
  } catch (err: any) {
    return { ok: false, messageId: null, error: err?.message || "Telegram network error" };
  }
}

async function deliverOrQueue(
  state: GoldTelegramSignalState,
  channelId: string,
  text: string,
  editMessageId?: number | null
): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const res = await sendChannelTelegramRaw({ channelId, text, editMessageId });
  if (!res.ok) {
    state.failedDeliveries.unshift({
      id: `tgf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      channelId,
      text,
      editMessageId: editMessageId ?? null,
      error: res.error || "Unknown Telegram error",
      createdAt: Date.now(),
      attempts: 1,
    });
    state.failedDeliveries = state.failedDeliveries.slice(0, 50);
  }
  return res;
}

export async function verifyTelegramChannelPermissions(channelId: string): Promise<{
  ok: boolean;
  chatTitle?: string;
  botStatus?: string;
  canPostMessages?: boolean;
  error?: string;
}> {
  const token = getBotToken();
  const chatId = normalizeChannelId(channelId);
  if (!token) return { ok: false, error: "TELEGRAM_BOT_TOKEN is not configured" };

  try {
    const meRes = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`, {
      cache: "no-store",
    });
    const meData = await meRes.json();
    if (!meRes.ok || !meData?.ok) {
      return { ok: false, error: meData?.description || "Bot token invalid" };
    }
    const botId = meData.result.id;

    const chatRes = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChat?chat_id=${encodeURIComponent(chatId)}`,
      { cache: "no-store" }
    );
    const chatData = await chatRes.json();
    if (!chatRes.ok || !chatData?.ok) {
      return { ok: false, error: chatData?.description || "Channel not reachable" };
    }

    const memberRes = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${botId}`,
      { cache: "no-store" }
    );
    const memberData = await memberRes.json();
    if (!memberRes.ok || !memberData?.ok) {
      return {
        ok: false,
        chatTitle: chatData.result?.title,
        error: memberData?.description || "Unable to verify bot membership",
      };
    }

    const status = String(memberData.result?.status || "");
    const canPost =
      status === "creator" ||
      (status === "administrator" && memberData.result?.can_post_messages !== false);

    return {
      ok: canPost,
      chatTitle: chatData.result?.title || chatId,
      botStatus: status,
      canPostMessages: canPost,
      error: canPost ? undefined : `Bot status is '${status}' without post permission`,
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Telegram connection check failed" };
  }
}

export async function retryFailedTelegramDelivery(failedId: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  const state = await getGoldTelegramSignalState();
  const idx = state.failedDeliveries.findIndex((f) => f.id === failedId);
  if (idx === -1) return { ok: false, error: "Failed message not found" };

  const item = state.failedDeliveries[idx];
  const res = await sendChannelTelegramRaw({
    channelId: item.channelId,
    text: item.text,
    editMessageId: item.editMessageId,
  });

  if (res.ok) {
    state.failedDeliveries.splice(idx, 1);
    await saveGoldTelegramSignalState(state);
    return { ok: true };
  }

  item.attempts += 1;
  item.error = res.error || "Retry failed";
  await saveGoldTelegramSignalState(state);
  return { ok: false, error: item.error };
}

/**
 * Pure PNL & pip calculator over completed signals (completely separate from broker account).
 */
export function computeSignalPnlStats(
  completedSignals: TelegramTrackedSignal[],
  periodLabel: string,
  fromMs?: number,
  toMs?: number
): SignalPnlReportStats {
  const filtered = completedSignals.filter((s) => {
    if (s.outcome === "NONE") return false;
    const t = s.closedAt || s.createdAt;
    if (fromMs !== undefined && t < fromMs) return false;
    if (toMs !== undefined && t > toMs) return false;
    return true;
  });

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let winningPips = 0;
  let losingPips = 0;

  for (const s of filtered) {
    if (s.outcome === "WIN" && s.netPips > 0) {
      wins += 1;
      winningPips += s.netPips;
    } else if (s.outcome === "LOSS" && s.netPips < 0) {
      losses += 1;
      losingPips += Math.abs(s.netPips);
    } else {
      breakevens += 1;
    }
  }

  const totalSignals = filtered.length;
  const netPips = Number((winningPips - losingPips).toFixed(1));
  const winRate = totalSignals > 0 ? Number(((wins / totalSignals) * 100).toFixed(2)) : 0;
  const avgWinPips = wins > 0 ? Number((winningPips / wins).toFixed(1)) : 0;
  const avgLossPips = losses > 0 ? Number((losingPips / losses).toFixed(1)) : 0;

  return {
    periodLabel,
    totalSignals,
    wins,
    losses,
    breakevens,
    winRate,
    winningPips: Number(winningPips.toFixed(1)),
    losingPips: Number(losingPips.toFixed(1)),
    netPips,
    avgWinPips,
    avgLossPips,
  };
}

export function formatTelegramPerformanceReport(
  title: string,
  stats: SignalPnlReportStats
): string {
  const winStr = `+${Math.round(stats.winningPips).toLocaleString("en-US")}`;
  const lossStr = `-${Math.round(stats.losingPips).toLocaleString("en-US")}`;
  const netSign = stats.netPips >= 0 ? "+" : "";
  const netStr = `${netSign}${Math.round(stats.netPips).toLocaleString("en-US")}`;

  return [
    `📊 ${title}`,
    "",
    `🟢 Winning Pips: ${winStr}`,
    `🔴 Losing Pips: ${lossStr}`,
    "",
    `💰 Net Profit: ${netStr} Pips`,
    "",
    `✅ Wins: ${stats.wins}`,
    `❌ Losses: ${stats.losses}`,
    `⚖️ Breakeven: ${stats.breakevens}`,
    "",
    `🎯 Win Rate: ${stats.winRate.toFixed(2)}%`,
  ].join("\n");
}

function finalizeCompletedSignal(
  sig: TelegramTrackedSignal,
  closePrice: number,
  status: TelegramSignalStatus,
  pipSize: number,
  now: number
) {
  const entry = sig.filledPrice ?? sig.entryMid;
  const rawDelta = sig.side === "BUY" ? closePrice - entry : entry - closePrice;
  const pips = priceDeltaToPips(rawDelta, pipSize);
  sig.status = status;
  sig.closePrice = Number(closePrice.toFixed(2));
  sig.closedAt = now;
  sig.netPips = pips;
  if (status === "EXPIRED" || status === "CANCELLED") {
    sig.outcome = "NONE";
  } else if (Math.abs(pips) <= 1.0) {
    sig.outcome = "BREAKEVEN";
  } else if (pips > 0) {
    sig.outcome = "WIN";
  } else {
    sig.outcome = "LOSS";
  }
}

/**
 * Pure virtual trailing stop & breakeven evaluator for a single ACTIVE signal.
 * BUY SL only moves UP; SELL SL only moves DOWN.
 */
export function evaluateVirtualSignalTrailing(
  sig: TelegramTrackedSignal,
  livePrice: number,
  cfg: GoldTelegramSignalConfig
): {
  newSl: number;
  prevSl: number;
  eventKind: "BREAKEVEN" | "PROFIT_LOCK" | "TRAILING" | null;
} {
  const entry = sig.filledPrice ?? sig.entryMid;
  const prevSl = sig.currentSl;
  let candidateSl = prevSl;
  let eventKind: "BREAKEVEN" | "PROFIT_LOCK" | "TRAILING" | null = null;

  const profitPrice = sig.side === "BUY" ? livePrice - entry : entry - livePrice;
  const profitPips = priceDeltaToPips(profitPrice, cfg.pipSize);

  // 1. Breakeven
  if (cfg.breakevenEnabled && !sig.breakevenMoved && profitPips >= cfg.breakevenTriggerPips) {
    candidateSl = entry;
    eventKind = "BREAKEVEN";
  }

  // 2. Profit Lock
  if (cfg.profitLockEnabled && !sig.profitLocked && profitPips >= cfg.profitLockTriggerPips) {
    const lockDelta = pipsToPriceDelta(cfg.profitLockOffsetPips, cfg.pipSize);
    const lockSl = sig.side === "BUY" ? entry + lockDelta : entry - lockDelta;
    if ((sig.side === "BUY" && lockSl > candidateSl) || (sig.side === "SELL" && lockSl < candidateSl)) {
      candidateSl = lockSl;
      eventKind = "PROFIT_LOCK";
    }
  }

  // 3. Trailing Stop
  if (cfg.trailingEnabled && profitPips >= cfg.trailingStartPips) {
    const trailDist = pipsToPriceDelta(cfg.trailingDistancePips, cfg.pipSize);
    const trailSl = sig.side === "BUY" ? livePrice - trailDist : livePrice + trailDist;
    if ((sig.side === "BUY" && trailSl > candidateSl) || (sig.side === "SELL" && trailSl < candidateSl)) {
      // Only emit update if moved by at least 1 pip
      if (Math.abs(trailSl - prevSl) >= cfg.pipSize) {
        candidateSl = trailSl;
        eventKind = "TRAILING";
      }
    }
  }

  candidateSl = Number(candidateSl.toFixed(2));
  // Strict monotonic guard
  if (sig.side === "BUY" && candidateSl <= prevSl) {
    return { newSl: prevSl, prevSl, eventKind: null };
  }
  if (sig.side === "SELL" && candidateSl >= prevSl) {
    return { newSl: prevSl, prevSl, eventKind: null };
  }

  return { newSl: candidateSl, prevSl, eventKind };
}

/**
 * Main lifecycle tick called by goldEngineRunner on every cycle.
 * 100% independent of broker balance, open positions, or trade execution.
 */
async function editSignalCardIfPresent(
  cfg: GoldTelegramSignalConfig,
  sig: TelegramTrackedSignal
): Promise<void> {
  if (!cfg.autoUpdatesEnabled || !sig.telegramMessageId) return;
  await sendChannelTelegramRaw({
    channelId: cfg.channelId,
    text: formatTelegramSignalMessage(sig),
    editMessageId: sig.telegramMessageId,
  }).catch(() => {});
}

export async function processTelegramSignalTick(params: {
  livePrice: number;
  analysis: ReturnType<typeof analyzeGoldSignals>;
  secondaryAnalysis?: ReturnType<typeof analyzeGoldSignals> | null;
  newsLocked: boolean;
  now?: number;
}): Promise<void> {
  const { livePrice, analysis, secondaryAnalysis, newsLocked } = params;
  const now = params.now ?? Date.now();
  if (!Number.isFinite(livePrice) || livePrice <= 0) return;

  const cfg = await getGoldTelegramSignalConfig();
  const state = await getGoldTelegramSignalState();
  let dirty = false;

  const stillActive: TelegramTrackedSignal[] = [];

  // 1. Track active & pending signals
  for (const sig of state.activeSignals) {
    if (sig.status === "PENDING_ENTRY") {
      // Check expiry
      if (now >= sig.expiresAt) {
        finalizeCompletedSignal(sig, livePrice, "EXPIRED", cfg.pipSize, now);
        state.completedSignals.unshift(sig);
        dirty = true;
        if (cfg.autoUpdatesEnabled) {
          await editSignalCardIfPresent(cfg, sig);
          await deliverOrQueue(
            state,
            cfg.channelId,
            `⏰ Signal Expired: ${sig.side} entry zone (${sig.entryLow.toFixed(2)}–${sig.entryHigh.toFixed(2)}) was not reached in time.`
          );
        }
        continue;
      }

      // Check invalidation (price hit SL before entry or ran far past entry zone)
      const hitSlBeforeEntry =
        (sig.side === "BUY" && livePrice <= sig.initialSl) ||
        (sig.side === "SELL" && livePrice >= sig.initialSl);
      const ranAwayBeforeEntry =
        (sig.side === "BUY" && livePrice >= sig.entryHigh + cfg.invalidationDistanceUsd) ||
        (sig.side === "SELL" && livePrice <= sig.entryLow - cfg.invalidationDistanceUsd);

      if (hitSlBeforeEntry || ranAwayBeforeEntry) {
        finalizeCompletedSignal(sig, livePrice, "CANCELLED", cfg.pipSize, now);
        state.completedSignals.unshift(sig);
        dirty = true;
        if (cfg.autoUpdatesEnabled) {
          await editSignalCardIfPresent(cfg, sig);
          const reason = hitSlBeforeEntry
            ? "price invalidated setup beyond Stop Loss before entry"
            : `price moved more than $${cfg.invalidationDistanceUsd.toFixed(2)} away from entry zone`;
          await deliverOrQueue(
            state,
            cfg.channelId,
            `🚫 Signal Cancelled: ${sig.side} setup invalidated (${reason}).`
          );
        }
        continue;
      }

      // Check entry zone fill
      const inZone = livePrice >= sig.entryLow && livePrice <= sig.entryHigh;
      if (inZone) {
        sig.status = "ACTIVE";
        sig.filledPrice = Number(livePrice.toFixed(2));
        sig.filledAt = now;
        sig.bestPrice = sig.filledPrice;
        dirty = true;
        if (cfg.autoUpdatesEnabled) {
          await deliverOrQueue(
            state,
            cfg.channelId,
            `✅ Entry Zone Reached: ${sig.side} activated @ ${sig.filledPrice.toFixed(2)}`
          );
        }
      }
      stillActive.push(sig);
      continue;
    }

    // ACTIVE / TP1_HIT / TP2_HIT tracking
    if (sig.side === "BUY") {
      sig.bestPrice = Math.max(sig.bestPrice || livePrice, livePrice);
    } else {
      sig.bestPrice = Math.min(sig.bestPrice || livePrice, livePrice);
    }

    // Check Stop Loss hit (virtual signal SL)
    const slHit =
      (sig.side === "BUY" && livePrice <= sig.currentSl) ||
      (sig.side === "SELL" && livePrice >= sig.currentSl);
    if (slHit) {
      finalizeCompletedSignal(sig, sig.currentSl, "SL_HIT", cfg.pipSize, now);
      state.completedSignals.unshift(sig);
      dirty = true;
      if (cfg.autoUpdatesEnabled) {
        await editSignalCardIfPresent(cfg, sig);
        const sign = sig.netPips >= 0 ? "+" : "";
        const emoji = sig.netPips > 1 ? "🔒" : Math.abs(sig.netPips) <= 1 ? "⚖️" : "🛑";
        const label =
          sig.netPips > 1
            ? "Profit-Locked Stop Hit"
            : Math.abs(sig.netPips) <= 1
              ? "Breakeven Stop Hit"
              : "Stop Loss Hit";
        await deliverOrQueue(
          state,
          cfg.channelId,
          `${emoji} ${label}: ${sig.side} closed @ ${sig.currentSl.toFixed(2)} (${sign}${sig.netPips.toFixed(1)} pips)`
        );
      }
      continue;
    }

    // Check TP1 / TP2 / TP3 hits
    const hitTp3 =
      sig.tpTargetsCount >= 3 &&
      sig.tp3 !== null &&
      !sig.tp3Hit &&
      ((sig.side === "BUY" && livePrice >= sig.tp3) || (sig.side === "SELL" && livePrice <= sig.tp3));
    const hitTp2 =
      sig.tpTargetsCount >= 2 &&
      sig.tp2 !== null &&
      !sig.tp2Hit &&
      ((sig.side === "BUY" && livePrice >= sig.tp2) || (sig.side === "SELL" && livePrice <= sig.tp2));
    const hitTp1 =
      !sig.tp1Hit &&
      ((sig.side === "BUY" && livePrice >= sig.tp1) || (sig.side === "SELL" && livePrice <= sig.tp1));

    if (hitTp1) {
      sig.tp1Hit = true;
      sig.status = "TP1_HIT";
      dirty = true;
      if (cfg.autoUpdatesEnabled) {
        await editSignalCardIfPresent(cfg, sig);
        const pips = priceDeltaToPips(Math.abs(sig.tp1 - (sig.filledPrice ?? sig.entryMid)), cfg.pipSize);
        await deliverOrQueue(
          state,
          cfg.channelId,
          `🎯 TP1 Reached @ ${sig.tp1.toFixed(2)} (+${pips.toFixed(1)} pips)`
        );
      }
    }
    if (hitTp2 && sig.tp2 !== null) {
      sig.tp2Hit = true;
      sig.status = "TP2_HIT";
      dirty = true;
      if (cfg.autoUpdatesEnabled) {
        await editSignalCardIfPresent(cfg, sig);
        const pips = priceDeltaToPips(Math.abs(sig.tp2 - (sig.filledPrice ?? sig.entryMid)), cfg.pipSize);
        await deliverOrQueue(
          state,
          cfg.channelId,
          `🎯 TP2 Reached @ ${sig.tp2.toFixed(2)} (+${pips.toFixed(1)} pips)`
        );
      }
    }
    if (hitTp3 && sig.tp3 !== null) {
      sig.tp3Hit = true;
      finalizeCompletedSignal(sig, sig.tp3, "TP3_HIT", cfg.pipSize, now);
      state.completedSignals.unshift(sig);
      dirty = true;
      if (cfg.autoUpdatesEnabled) {
        await editSignalCardIfPresent(cfg, sig);
        await deliverOrQueue(
          state,
          cfg.channelId,
          `🏆 TP3 Reached @ ${sig.tp3.toFixed(2)} (+${sig.netPips.toFixed(1)} pips) — Full Target Complete!`
        );
      }
      continue;
    }

    // Complete signal if highest configured TP target was reached
    if (
      (sig.tpTargetsCount === 1 && sig.tp1Hit) ||
      (sig.tpTargetsCount === 2 && sig.tp2Hit)
    ) {
      const targetPrice = sig.tpTargetsCount === 1 ? sig.tp1 : (sig.tp2 ?? sig.tp1);
      finalizeCompletedSignal(
        sig,
        targetPrice,
        sig.tpTargetsCount === 1 ? "TP1_HIT" : "TP2_HIT",
        cfg.pipSize,
        now
      );
      state.completedSignals.unshift(sig);
      dirty = true;
      continue;
    }

    // Virtual Breakeven / Profit Lock / Trailing Stop
    const trail = evaluateVirtualSignalTrailing(sig, livePrice, cfg);
    if (trail.eventKind) {
      sig.currentSl = trail.newSl;
      if (trail.eventKind === "BREAKEVEN") sig.breakevenMoved = true;
      if (trail.eventKind === "PROFIT_LOCK") {
        sig.breakevenMoved = true;
        sig.profitLocked = true;
      }
      if (trail.eventKind === "TRAILING") {
        sig.breakevenMoved = true;
        sig.trailingActive = true;
      }
      dirty = true;

      if (cfg.autoUpdatesEnabled && cfg.trailingNotifyEnabled) {
        await editSignalCardIfPresent(cfg, sig);
        const prefix =
          trail.eventKind === "BREAKEVEN"
            ? "⚖️ Breakeven Reached"
            : trail.eventKind === "PROFIT_LOCK"
              ? "🔒 Profit Locked"
              : "🔄 Trailing Stop Activated";
        await deliverOrQueue(
          state,
          cfg.channelId,
          `${prefix}: ${sig.side} SL moved ${trail.prevSl.toFixed(2)} → ${trail.newSl.toFixed(2)}`
        );
      }
    }

    stillActive.push(sig);
  }
  state.activeSignals = stillActive;

  // 2. Publish new signal if enabled and strategy conditions are satisfied
  const todayKey = new Date(now).toISOString().slice(0, 10);
  if (state.dailyDateKey !== todayKey) {
    state.dailyDateKey = todayKey;
    state.dailyPublishedCount = 0;
    dirty = true;
  }

  if (cfg.autoSignalsEnabled) {
    const condAllowed =
      cfg.allowedMarketConditions.includes("ALL") ||
      cfg.allowedMarketConditions.includes(analysis.overview.condition);
    const cooldownOk = now - state.lastPublishedAt >= cfg.minMinutesBetweenSignals * 60_000;
    const dailyCapOk = state.dailyPublishedCount < cfg.maxSignalsPerDay;
    const newsOk = cfg.allowDuringHighImpactNews || !newsLocked;

    if (condAllowed && cooldownOk && dailyCapOk && newsOk) {
      const pickActive = (src?: ReturnType<typeof analyzeGoldSignals> | null) =>
        src?.signals.find((s) => {
          if (s.id.startsWith("MONITOR_") || s.status !== "ACTIVE") return false;
          if (s.side === "BUY" && !cfg.allowBuy) return false;
          if (s.side === "SELL" && !cfg.allowSell) return false;
          return true;
        });
      const candidate =
        pickActive(analysis) ||
        (cfg.multiTimeframeScan ? pickActive(secondaryAnalysis) : undefined);

      if (candidate) {
        // Prevent duplicate signals for same side while one is already active/pending
        const duplicate = state.activeSignals.some((a) => a.side === candidate.side);
        if (!duplicate) {
          const halfZone = cfg.entryZoneDistance / 2;
          const entryMid = Number(livePrice.toFixed(2));
          const entryLow = Number((entryMid - halfZone).toFixed(2));
          const entryHigh = Number((entryMid + halfZone).toFixed(2));

          const atr = Math.max(0.5, analysis.overview.atr || 2.5);
          const useSignalLevels = cfg.slMethod === "ATR_STRUCTURE" && candidate.stopLoss > 0;
          const slDist =
            cfg.slMethod === "FIXED_PIPS"
              ? Math.max(cfg.pipSize * 5, pipsToPriceDelta(cfg.fixedSlPips, cfg.pipSize))
              : useSignalLevels
                ? Math.max(0.5, Math.abs(entryMid - candidate.stopLoss))
                : Math.max(1.2, Number((atr * cfg.slAtrMultiplier).toFixed(2)));

          const initialSl = useSignalLevels
            ? Number(candidate.stopLoss.toFixed(2))
            : Number((candidate.side === "BUY" ? entryMid - slDist : entryMid + slDist).toFixed(2));
          const tp1 =
            useSignalLevels && candidate.tp1 > 0
              ? Number(candidate.tp1.toFixed(2))
              : Number(
                  (candidate.side === "BUY"
                    ? entryMid + slDist * cfg.tp1Rr
                    : entryMid - slDist * cfg.tp1Rr
                  ).toFixed(2)
                );
          const tp2 =
            cfg.tpTargetsCount >= 2
              ? useSignalLevels && candidate.tp2 > 0
                ? Number(candidate.tp2.toFixed(2))
                : Number(
                    (candidate.side === "BUY"
                      ? entryMid + slDist * cfg.tp2Rr
                      : entryMid - slDist * cfg.tp2Rr
                    ).toFixed(2)
                  )
              : null;
          const tp3 =
            cfg.tpTargetsCount >= 3
              ? useSignalLevels && candidate.tp3 > 0
                ? Number(candidate.tp3.toFixed(2))
                : Number(
                    (candidate.side === "BUY"
                      ? entryMid + slDist * cfg.tp3Rr
                      : entryMid - slDist * cfg.tp3Rr
                    ).toFixed(2)
                  )
              : null;

          const rrRatio =
            useSignalLevels && candidate.rrRatio > 0
              ? Number(candidate.rrRatio.toFixed(1))
              : cfg.tpTargetsCount === 3
                ? cfg.tp3Rr
                : cfg.tpTargetsCount === 2
                  ? cfg.tp2Rr
                  : cfg.tp1Rr;

          const newSig: TelegramTrackedSignal = {
            id: `tgs_${now}_${Math.random().toString(36).slice(2, 6)}`,
            side: candidate.side,
            entryLow,
            entryHigh,
            entryMid,
            filledPrice: entryMid,
            filledAt: now,
            initialSl,
            currentSl: initialSl,
            tp1,
            tp2,
            tp3,
            tpTargetsCount: cfg.tpTargetsCount,
            rrRatio,
            status: "ACTIVE",
            tp1Hit: false,
            tp2Hit: false,
            tp3Hit: false,
            breakevenMoved: false,
            profitLocked: false,
            trailingActive: false,
            bestPrice: entryMid,
            createdAt: now,
            expiresAt: now + cfg.signalExpiryMinutes * 60_000,
            closedAt: null,
            closePrice: null,
            netPips: 0,
            outcome: "NONE",
            telegramMessageId: null,
            conditionAtCreation: analysis.overview.condition,
          };

          const msgText = formatTelegramSignalMessage(newSig);
          const sent = await deliverOrQueue(state, cfg.channelId, msgText);
          newSig.telegramMessageId = sent.messageId;
          state.activeSignals.unshift(newSig);
          state.lastPublishedAt = now;
          state.dailyPublishedCount += 1;
          dirty = true;
        }
      }
    }
  }

  // 3. Scheduled Daily / Weekly / Monthly PNL Reports (UTC close windows)
  const utcNow = new Date(now);
  const utcHr = utcNow.getUTCHours();
  const utcMin = utcNow.getUTCMinutes();
  const utcDay = utcNow.getUTCDay(); // 0=Sun, 5=Fri
  const utcDate = utcNow.getUTCDate();

  if (cfg.dailyReportEnabled && utcHr === 21 && utcMin <= 15 && state.lastReportSent.daily !== todayKey) {
    const dayStart = Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), utcDate, 0, 0, 0);
    const stats = computeSignalPnlStats(state.completedSignals, `Daily (${todayKey})`, dayStart, now);
    if (stats.totalSignals > 0) {
      await deliverOrQueue(state, cfg.channelId, formatTelegramPerformanceReport("DAILY PERFORMANCE REPORT", stats));
      state.lastReportSent.daily = todayKey;
      dirty = true;
    }
  }

  if (cfg.weeklyReportEnabled && utcDay === 5 && utcHr === 21 && utcMin <= 15 && state.lastReportSent.weekly !== todayKey) {
    const weekStart = now - 7 * 24 * 60 * 60 * 1000;
    const stats = computeSignalPnlStats(state.completedSignals, "Weekly (Last 7 Days)", weekStart, now);
    if (stats.totalSignals > 0) {
      await deliverOrQueue(state, cfg.channelId, formatTelegramPerformanceReport("WEEKLY PERFORMANCE REPORT", stats));
      state.lastReportSent.weekly = todayKey;
      dirty = true;
    }
  }

  const monthKey = todayKey.slice(0, 7);
  if (cfg.monthlyReportEnabled && utcDate === 1 && utcHr === 0 && utcMin <= 15 && state.lastReportSent.monthly !== monthKey) {
    const prevMonthStart = Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth() - 1, 1);
    const prevMonthEnd = Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), 1) - 1;
    const stats = computeSignalPnlStats(state.completedSignals, "Monthly", prevMonthStart, prevMonthEnd);
    if (stats.totalSignals > 0) {
      await deliverOrQueue(state, cfg.channelId, formatTelegramPerformanceReport("MONTHLY PERFORMANCE REPORT", stats));
      state.lastReportSent.monthly = monthKey;
      dirty = true;
    }
  }

  if (dirty) {
    await saveGoldTelegramSignalState(state);
  }
}
