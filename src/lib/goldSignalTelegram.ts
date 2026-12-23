import { acquireDistributedLock, getSettingValue, releaseDistributedLock, setSettingValue } from "./db";
import { DEFAULT_BINARY_TELEGRAM_BOT_TOKEN } from "./binaryTelegram";
import type { analyzeGoldSignals, GoldSignal, MarketCondition } from "./goldEngine";
import {
  checkNextMilestonePct,
  computeOrderedTpLevels,
  computeSignalPnlStats as computeCoreSignalPnlStats,
  computeVirtualSignalPnlUsd,
  computeWeightedSignalPips,
  evaluateVirtualSignalTrailing,
  formatTelegramPerformanceReport as formatCorePerformanceReport,
  formatSignalUsd,
  formatTelegramSignalMessage,
  formatTodaySummaryBlock,
  type TelegramShadowSignal,
} from "./goldSignalTelegramCore";
import {
  renderSignalEntryChartPng,
  renderSignalResultChartPng,
  renderSummaryWrapCardPng,
  type ChartCardCandle,
} from "./goldSignalChartCard";
export { evaluateVirtualSignalTrailing, formatTelegramSignalMessage, formatTodaySummaryBlock };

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
  // Virtual Signal Account Balance & Growth
  initialBalanceUsd: number;
  sizingMode: "RISK_PCT" | "FIXED_LOT";
  riskPctPerSignal: number;
  fixedLotSize: number;
  showBalanceInCloseUpdates: boolean;
  showBalanceInReports: boolean;
  // Chart Screenshots
  sendChartOnEntry: boolean;
  sendChartOnClose: boolean;
  // Pro Automation (Default OFF — user enables when ready)
  partialTpAccountingEnabled: boolean;
  autoPinActiveSignal: boolean;
  milestoneAlertsEnabled: boolean;
  autoWrapCardEnabled: boolean;
  tradingStyle: "INTRADAY" | "SCALPING" | "BOTH";
  matchLivePanelEnabled?: boolean;
  headsUpAlertsEnabled?: boolean;
  tgSettingsVersion?: number;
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
  tpTargetsCount: 1,
  tp1Rr: 1.5,
  tp2Rr: 2.0,
  tp3Rr: 2.0,
  maxSignalsPerDay: 12,
  minMinutesBetweenSignals: 15,
  allowDuringHighImpactNews: false,
  allowedMarketConditions: ["ALL"],
  signalExpiryMinutes: 60,
  invalidationDistanceUsd: 8.0,
  pipSize: 0.1,
  trailingEnabled: false,
  trailingStartPips: 25,
  trailingDistancePips: 15,
  trailingNotifyEnabled: false,
  breakevenEnabled: false,
  breakevenTriggerPips: 15,
  profitLockEnabled: false,
  profitLockTriggerPips: 35,
  profitLockOffsetPips: 12,
  dailyReportEnabled: true,
  weeklyReportEnabled: true,
  monthlyReportEnabled: true,
  initialBalanceUsd: 1000,
  sizingMode: "RISK_PCT",
  riskPctPerSignal: 1.0,
  fixedLotSize: 0.01,
  showBalanceInCloseUpdates: true,
  showBalanceInReports: true,
  sendChartOnEntry: true,
  sendChartOnClose: true,
  partialTpAccountingEnabled: true,
  autoPinActiveSignal: false,
  milestoneAlertsEnabled: false,
  autoWrapCardEnabled: false,
  tradingStyle: "INTRADAY",
  matchLivePanelEnabled: false,
  headsUpAlertsEnabled: true,
  tgSettingsVersion: 7,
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
  netUsd?: number;
  outcome: "WIN" | "LOSS" | "BREAKEVEN" | "NONE";
  shadowOutcome?: "WIN" | "LOSS" | "BREAKEVEN" | "PENDING";
  shadowNetPips?: number;
  telegramMessageId: number | null;
  conditionAtCreation: string;
}

export interface TelegramFailedMessage {
  id: string;
  channelId: string;
  text: string;
  editMessageId?: number | null;
  replyToMessageId?: number | null;
  error: string;
  createdAt: number;
  attempts: number;
}

export interface GoldTelegramSignalState {
  activeSignals: TelegramTrackedSignal[];
  completedSignals: TelegramTrackedSignal[];
  shadowSignals: TelegramShadowSignal[];
  failedDeliveries: TelegramFailedMessage[];
  lastPublishedAt: number;
  dailyDateKey: string;
  dailyPublishedCount: number;
  lastReportSent: {
    daily?: string;
    weekly?: string;
    monthly?: string;
  };
  currentBalanceUsd: number;
  peakBalanceUsd: number;
  lastMilestonePct: number;
  lastHeadsUpKey?: string;
  lastHeadsUpAt?: number;
  lastLossAt?: number;
}

export const DEFAULT_GOLD_TG_SIGNAL_STATE: GoldTelegramSignalState = {
  activeSignals: [],
  completedSignals: [],
  shadowSignals: [],
  failedDeliveries: [],
  lastPublishedAt: 0,
  dailyDateKey: "",
  dailyPublishedCount: 0,
  lastReportSent: {},
  currentBalanceUsd: 1000,
  peakBalanceUsd: 1000,
  lastMilestonePct: 0,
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
  // One-time v7 migration (Telegram channel ONLY): 1:1.5 single TP (capped max 1:2) for higher visible win rate.
  if (saved && (saved.tgSettingsVersion ?? 1) < 7) {
    merged.trailingEnabled = false;
    merged.trailingNotifyEnabled = false;
    merged.breakevenEnabled = false;
    merged.profitLockEnabled = false;
    merged.partialTpAccountingEnabled = true;
    merged.tpTargetsCount = 1;
    merged.tp1Rr = 1.5;
    merged.tp2Rr = 2.0;
    merged.tp3Rr = 2.0;
    merged.matchLivePanelEnabled = false;
    merged.headsUpAlertsEnabled = true;
    merged.tgSettingsVersion = 7;
    await setSettingValue(GOLD_TG_SIGNAL_CONFIG_KEY, merged);
  }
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
  const [saved, cfg] = await Promise.all([
    getSettingValue<Partial<GoldTelegramSignalState>>(GOLD_TG_SIGNAL_STATE_KEY),
    getGoldTelegramSignalConfig(),
  ]);
  const curBal =
    typeof saved?.currentBalanceUsd === "number" && Number.isFinite(saved.currentBalanceUsd)
      ? saved.currentBalanceUsd
      : cfg.initialBalanceUsd;
  const peakBal =
    typeof saved?.peakBalanceUsd === "number" && Number.isFinite(saved.peakBalanceUsd)
      ? saved.peakBalanceUsd
      : Math.max(curBal, cfg.initialBalanceUsd);
  return {
    ...DEFAULT_GOLD_TG_SIGNAL_STATE,
    ...(saved || {}),
    activeSignals: Array.isArray(saved?.activeSignals) ? saved.activeSignals : [],
    completedSignals: Array.isArray(saved?.completedSignals) ? saved.completedSignals : [],
    shadowSignals: Array.isArray(saved?.shadowSignals) ? saved.shadowSignals : [],
    failedDeliveries: Array.isArray(saved?.failedDeliveries) ? saved.failedDeliveries : [],
    lastReportSent: { ...(saved?.lastReportSent || {}) },
    currentBalanceUsd: Number(curBal.toFixed(2)),
    peakBalanceUsd: Number(peakBal.toFixed(2)),
    lastMilestonePct: Number(saved?.lastMilestonePct || 0),
  };
}

export async function saveGoldTelegramSignalState(state: GoldTelegramSignalState): Promise<void> {
  const trimmed: GoldTelegramSignalState = {
    ...state,
    activeSignals: state.activeSignals.slice(0, 50),
    completedSignals: state.completedSignals.slice(0, 500),
    shadowSignals: state.shadowSignals.slice(0, 50),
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

/**
 * Some stored or relayed messages arrive with literal \uXXXX escapes instead of
 * real characters (for example \uD83D\uDCCA instead of the chart emoji).
 * Decode those escapes so Telegram shows the emoji, not the escape text.
 */
export function decodeEscapedUnicode(text: string): string {
  if (!text || !text.includes("\\u")) return text;
  return text
    .replace(/\\\\u([0-9a-fA-F]{4})/g, "\\u$1")
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

async function fetchTelegramWithRetry(
  url: string,
  buildInit: () => RequestInit,
  maxAttempts = 3
): Promise<{ res: Response | null; data: any; error?: string }> {
  let lastErr = "Telegram network error";
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const init = buildInit();
      const res = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        return { res, data };
      }
      const retryAfterSec = Number(data?.parameters?.retry_after || 0);
      const isRetryable = res.status === 429 || res.status >= 500;
      lastErr = String(data?.description || `Telegram HTTP ${res.status}`);
      if (isRetryable && attempt < maxAttempts) {
        const delayMs = retryAfterSec > 0 ? Math.min(10_000, retryAfterSec * 1000) : 500 * attempt * attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return { res, data, error: lastErr };
    } catch (err: any) {
      lastErr = err?.message || "Telegram network error";
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt * attempt));
        continue;
      }
    }
  }
  return { res: null, data: {}, error: lastErr };
}

export async function sendChannelTelegramRaw(params: {
  channelId: string;
  text: string;
  editMessageId?: number | null;
  replyToMessageId?: number | null;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const token = getBotToken();
  const chatId = normalizeChannelId(params.channelId);
  if (!token) {
    return { ok: false, messageId: null, error: "TELEGRAM_BOT_TOKEN is not configured" };
  }

  const endpoint = params.editMessageId ? "editMessageText" : "sendMessage";
  const payload: Record<string, any> = {
    chat_id: chatId,
    text: decodeEscapedUnicode(params.text),
    disable_web_page_preview: true,
  };
  if (params.editMessageId) {
    payload.message_id = params.editMessageId;
  } else if (params.replyToMessageId) {
    payload.reply_to_message_id = params.replyToMessageId;
    payload.allow_sending_without_reply = true;
  }

  const { res, data, error } = await fetchTelegramWithRetry(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/${endpoint}`,
    () => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
  );
  if (!res || !res.ok || !data?.ok) {
    return {
      ok: false,
      messageId: null,
      error: error || String(data?.description || `Telegram HTTP ${res?.status || 0}`),
    };
  }
  return {
    ok: true,
    messageId: Number(data?.result?.message_id || params.editMessageId || 0) || null,
  };
}

export async function sendChannelTelegramPhoto(params: {
  channelId: string;
  pngBuffer: Buffer;
  caption?: string;
  filename?: string;
  replyToMessageId?: number | null;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const token = getBotToken();
  const chatId = normalizeChannelId(params.channelId);
  if (!token) {
    return { ok: false, messageId: null, error: "TELEGRAM_BOT_TOKEN is not configured" };
  }
  const { res, data, error } = await fetchTelegramWithRetry(
    `https://api.telegram.org/bot${encodeURIComponent(token)}/sendPhoto`,
    () => {
      const form = new FormData();
      form.append("chat_id", chatId);
      if (params.caption)
        form.append("caption", Array.from(decodeEscapedUnicode(params.caption)).slice(0, 1024).join(""));
      if (params.replyToMessageId) {
        form.append("reply_to_message_id", String(params.replyToMessageId));
        form.append("allow_sending_without_reply", "true");
      }
      const blob = new Blob([new Uint8Array(params.pngBuffer)], { type: "image/png" });
      form.append("photo", blob, params.filename || "xauusd-chart.png");
      return {
        method: "POST",
        body: form,
      };
    }
  );
  if (!res || !res.ok || !data?.ok) {
    return {
      ok: false,
      messageId: null,
      error: error || String(data?.description || `Telegram HTTP ${res?.status || 0}`),
    };
  }
  return {
    ok: true,
    messageId: Number(data?.result?.message_id || 0) || null,
  };
}

export async function pinChannelTelegramMessage(channelId: string, messageId: number | null): Promise<void> {
  const token = getBotToken();
  if (!token || !messageId) return;
  await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/pinChatMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: normalizeChannelId(channelId), message_id: messageId, disable_notification: true }),
    cache: "no-store",
  }).catch(() => {});
}

export async function unpinChannelTelegramMessage(channelId: string, messageId: number | null): Promise<void> {
  const token = getBotToken();
  if (!token || !messageId) return;
  await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/unpinChatMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: normalizeChannelId(channelId), message_id: messageId }),
    cache: "no-store",
  }).catch(() => {});
}

async function deliverOrQueue(
  state: GoldTelegramSignalState,
  channelId: string,
  text: string,
  editMessageId?: number | null,
  replyToMessageId?: number | null
): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const res = await sendChannelTelegramRaw({ channelId, text, editMessageId, replyToMessageId });
  if (!res.ok) {
    state.failedDeliveries.unshift({
      id: `tgf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      channelId,
      text,
      editMessageId: editMessageId ?? null,
      replyToMessageId: replyToMessageId ?? null,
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
    const me = await fetchTelegramWithRetry(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`,
      () => ({ method: "GET" })
    );
    const meData = me.data;
    if (!me.res || !me.res.ok || !meData?.ok) {
      return { ok: false, error: me.error || meData?.description || "Bot token invalid" };
    }
    const botId = meData.result.id;

    const chat = await fetchTelegramWithRetry(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChat?chat_id=${encodeURIComponent(chatId)}`,
      () => ({ method: "GET" })
    );
    const chatData = chat.data;
    if (!chat.res || !chat.res.ok || !chatData?.ok) {
      return { ok: false, error: chat.error || chatData?.description || "Channel not reachable" };
    }

    const member = await fetchTelegramWithRetry(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${botId}`,
      () => ({ method: "GET" })
    );
    const memberData = member.data;
    if (!member.res || !member.res.ok || !memberData?.ok) {
      return {
        ok: false,
        chatTitle: chatData.result?.title,
        error: member.error || memberData?.description || "Unable to verify bot membership",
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
    replyToMessageId: item.replyToMessageId,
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
) {
  return computeCoreSignalPnlStats(completedSignals as any, periodLabel, fromMs, toMs);
}

export function formatTelegramPerformanceReport(
  title: string,
  stats: any,
  balanceInfo?: { initialBalanceUsd: number; currentBalanceUsd: number; showBalance?: boolean }
): string {
  return formatCorePerformanceReport(title, stats, balanceInfo);
}

function formatCloseBalanceLine(
  sig: TelegramTrackedSignal,
  cfg: GoldTelegramSignalConfig,
  state: GoldTelegramSignalState
): string {
  if (!cfg.showBalanceInCloseUpdates || cfg.initialBalanceUsd <= 0) return "";
  const usd = sig.netUsd ?? 0;
  const usdSign = usd >= 0 ? "+" : "-";
  const growthPct = ((state.currentBalanceUsd - cfg.initialBalanceUsd) / cfg.initialBalanceUsd) * 100;
  const gSign = growthPct >= 0 ? "+" : "";
  return [
    "",
    `💼 Trade PnL: ${usdSign}${formatSignalUsd(usd)}`,
    `🏁 Initial Balance: ${formatSignalUsd(cfg.initialBalanceUsd)}`,
    `🏦 Signal Balance: ${formatSignalUsd(state.currentBalanceUsd)} (${gSign}${growthPct.toFixed(2)}%)`,
  ].join("\n");
}

async function handleClosedSignalExtras(params: {
  cfg: GoldTelegramSignalConfig;
  state: GoldTelegramSignalState;
  sig: TelegramTrackedSignal;
  closePrice: number;
  reasonLabel: string;
  caption: string;
  candles?: ChartCardCandle[];
  milestoneCrossed: number | null;
}): Promise<void> {
  const { cfg, state, sig, closePrice, reasonLabel, caption, candles, milestoneCrossed } = params;
  if (cfg.autoPinActiveSignal && sig.telegramMessageId) {
    await unpinChannelTelegramMessage(cfg.channelId, sig.telegramMessageId);
  }
  if (cfg.autoUpdatesEnabled) {
    if (cfg.sendChartOnClose && candles && candles.length > 0) {
      try {
        const png = renderSignalResultChartPng({
          signal: sig as any,
          candles,
          exitPrice: closePrice,
          netPips: sig.netPips,
          netUsd: cfg.showBalanceInCloseUpdates ? sig.netUsd : undefined,
          reasonLabel,
        });
        const photoRes = await sendChannelTelegramPhoto({
          channelId: cfg.channelId,
          pngBuffer: png,
          caption,
          filename: `xauusd-close-${sig.id}.png`,
          replyToMessageId: sig.telegramMessageId,
        });
        if (!photoRes.ok) {
          await deliverOrQueue(state, cfg.channelId, caption, null, sig.telegramMessageId);
        }
      } catch {
        await deliverOrQueue(state, cfg.channelId, caption, null, sig.telegramMessageId);
      }
    } else {
      await deliverOrQueue(state, cfg.channelId, caption, null, sig.telegramMessageId);
    }
  }
  if (cfg.milestoneAlertsEnabled && milestoneCrossed !== null) {
    const netUsd = state.currentBalanceUsd - cfg.initialBalanceUsd;
    await deliverOrQueue(
      state,
      cfg.channelId,
      `🚀 SIGNAL ACCOUNT MILESTONE: +${milestoneCrossed}% REACHED!\n💼 Initial: $${cfg.initialBalanceUsd.toFixed(2)} → Current: $${state.currentBalanceUsd.toFixed(2)} (+$${netUsd.toFixed(2)})`
    );
  }
}

function finalizeCompletedSignal(
  sig: TelegramTrackedSignal,
  closePrice: number,
  status: TelegramSignalStatus,
  cfg: GoldTelegramSignalConfig,
  state: GoldTelegramSignalState,
  now: number
): number | null {
  const pips = computeWeightedSignalPips(sig, closePrice, cfg.pipSize, cfg.partialTpAccountingEnabled);
  sig.status = status;
  sig.closePrice = Number(closePrice.toFixed(2));
  sig.closedAt = now;
  sig.netPips = pips;
  if (status === "EXPIRED" || status === "CANCELLED") {
    sig.outcome = "NONE";
    sig.netUsd = 0;
    return null;
  } else if (Math.abs(pips) <= 1.0) {
    sig.outcome = "BREAKEVEN";
  } else if (pips > 0) {
    sig.outcome = "WIN";
  } else {
    sig.outcome = "LOSS";
  }

  const pnlUsd = computeVirtualSignalPnlUsd(sig, pips, state.currentBalanceUsd, cfg);
  sig.netUsd = pnlUsd;
  state.currentBalanceUsd = Number(Math.max(0, state.currentBalanceUsd + pnlUsd).toFixed(2));
  state.peakBalanceUsd = Number(Math.max(state.peakBalanceUsd, state.currentBalanceUsd).toFixed(2));

  const crossed = checkNextMilestonePct(
    cfg.initialBalanceUsd,
    state.currentBalanceUsd,
    state.lastMilestonePct
  );
  if (crossed !== null) {
    state.lastMilestonePct = crossed;
  }
  return crossed;
}

// Virtual trailing stop & today's summary are imported from ./goldSignalTelegramCore.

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
  candles?: ChartCardCandle[];
  analysis: ReturnType<typeof analyzeGoldSignals>;
  secondaryAnalysis?: ReturnType<typeof analyzeGoldSignals> | null;
  scalpSignals?: GoldSignal[];
  newsLocked: boolean;
  botAutoBreakeven?: boolean;
  botAutoTrailingStop?: boolean;
  preferredSignal?: GoldSignal | null;
  botTradingStyle?: "INTRADAY" | "SCALPING" | "BOTH";
  now?: number;
}): Promise<void> {
  const {
    livePrice,
    candles,
    analysis,
    secondaryAnalysis,
    scalpSignals = [],
    newsLocked,
    botAutoBreakeven,
    botAutoTrailingStop,
    preferredSignal,
    botTradingStyle,
  } = params;
  const now = params.now ?? Date.now();
  if (!Number.isFinite(livePrice) || livePrice <= 0) return;

  const lockOwner = `tg_tick_${now}_${Math.random().toString(36).slice(2, 7)}`;
  if (!(await acquireDistributedLock("gold_tg_signal_tick_lock_v1", lockOwner, 90_000))) {
    return;
  }
  try {
    const cfg = await getGoldTelegramSignalConfig();
  const state = await getGoldTelegramSignalState();
  let dirty = false;

  // 0. Resolve any background shadow signals (Raw No-Trail vs. With-Trailing comparison)
  if (state.shadowSignals.length > 0) {
    const stillShadow: TelegramShadowSignal[] = [];
    for (const sh of state.shadowSignals) {
      const hitInitialSl =
        (sh.side === "BUY" && livePrice <= sh.initialSl) ||
        (sh.side === "SELL" && livePrice >= sh.initialSl);
      const hitFinalTp =
        (sh.side === "BUY" && livePrice >= sh.finalTp) ||
        (sh.side === "SELL" && livePrice <= sh.finalTp);

      if (hitInitialSl || hitFinalTp || now >= sh.expiresAt) {
        const resolvePrice = hitInitialSl ? sh.initialSl : hitFinalTp ? sh.finalTp : livePrice;
        const rawDelta = sh.side === "BUY" ? resolvePrice - sh.entryPrice : sh.entryPrice - resolvePrice;
        const rawPips = priceDeltaToPips(rawDelta, sh.pipSize);
        const match = state.completedSignals.find((c) => c.id === sh.id);
        if (match) {
          match.shadowNetPips = rawPips;
          match.shadowOutcome = Math.abs(rawPips) <= 1.0 ? "BREAKEVEN" : rawPips > 0 ? "WIN" : "LOSS";
        }
        dirty = true;
      } else {
        stillShadow.push(sh);
      }
    }
    state.shadowSignals = stillShadow;
  }

  const stillActive: TelegramTrackedSignal[] = [];

  // 1. Track active & pending signals
  for (const sig of state.activeSignals) {
    if (sig.status === "PENDING_ENTRY") {
      // Check expiry
      if (now >= sig.expiresAt) {
        finalizeCompletedSignal(sig, livePrice, "EXPIRED", cfg, state, now);
        state.completedSignals.unshift(sig);
        dirty = true;
        if (cfg.autoPinActiveSignal && sig.telegramMessageId) {
          await unpinChannelTelegramMessage(cfg.channelId, sig.telegramMessageId);
        }
        if (cfg.autoUpdatesEnabled) {
          await editSignalCardIfPresent(cfg, sig);
          await deliverOrQueue(
            state,
            cfg.channelId,
            `⏰ Signal Expired: ${sig.side} entry zone (${sig.entryLow.toFixed(2)}–${sig.entryHigh.toFixed(2)}) was not reached in time.`,
            null,
            sig.telegramMessageId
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
        finalizeCompletedSignal(sig, livePrice, "CANCELLED", cfg, state, now);
        state.completedSignals.unshift(sig);
        dirty = true;
        if (cfg.autoPinActiveSignal && sig.telegramMessageId) {
          await unpinChannelTelegramMessage(cfg.channelId, sig.telegramMessageId);
        }
        if (cfg.autoUpdatesEnabled) {
          await editSignalCardIfPresent(cfg, sig);
          const reason = hitSlBeforeEntry
            ? "price invalidated setup beyond Stop Loss before entry"
            : `price moved more than $${cfg.invalidationDistanceUsd.toFixed(2)} away from entry zone`;
          await deliverOrQueue(
            state,
            cfg.channelId,
            `🚫 Signal Cancelled: ${sig.side} setup invalidated (${reason}).`,
            null,
            sig.telegramMessageId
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
            `✅ Entry Zone Reached: ${sig.side} activated @ ${sig.filledPrice.toFixed(2)}`,
            null,
            sig.telegramMessageId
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
      const slWasMoved = Math.abs(sig.currentSl - sig.initialSl) >= 0.01;
      const milestone = finalizeCompletedSignal(sig, sig.currentSl, "SL_HIT", cfg, state, now);
      if (slWasMoved) {
        sig.shadowOutcome = "PENDING";
        const finalTp =
          sig.tpTargetsCount === 3 && sig.tp3 !== null
            ? sig.tp3
            : sig.tpTargetsCount >= 2 && sig.tp2 !== null
              ? sig.tp2
              : sig.tp1;
        state.shadowSignals.unshift({
          id: sig.id,
          side: sig.side,
          entryPrice: sig.filledPrice ?? sig.entryMid,
          initialSl: sig.initialSl,
          finalTp,
          pipSize: cfg.pipSize,
          expiresAt: now + 48 * 3600_000,
        });
      } else {
        sig.shadowOutcome = sig.outcome === "NONE" ? undefined : sig.outcome;
        sig.shadowNetPips = sig.netPips;
      }
      state.completedSignals.unshift(sig);
      if (sig.outcome === "LOSS") {
        state.lastLossAt = now;
      }
      dirty = true;
      await editSignalCardIfPresent(cfg, sig);
      const sign = sig.netPips >= 0 ? "+" : "";
      const emoji = sig.netPips > 1 ? "🔒" : Math.abs(sig.netPips) <= 1 ? "⚖️" : "🛑";
      const label =
        sig.netPips > 1
          ? "Profit-Locked Stop Hit"
          : Math.abs(sig.netPips) <= 1
            ? "Breakeven Stop Hit"
            : "Stop Loss Hit";
      const reasonShort = sig.netPips > 1 ? "PROFIT LOCK" : Math.abs(sig.netPips) <= 1 ? "BREAKEVEN" : "SL HIT";
      const tpSecuredParts: string[] = [];
      const entryPx = sig.filledPrice ?? sig.entryMid;
      if (sig.tp1Hit) {
        const tp1P = priceDeltaToPips(Math.abs(sig.tp1 - entryPx), cfg.pipSize);
        tpSecuredParts.push(`TP1 +${tp1P.toFixed(1)} pips`);
      }
      if (sig.tp2Hit && sig.tp2 !== null) {
        const tp2P = priceDeltaToPips(Math.abs(sig.tp2 - entryPx), cfg.pipSize);
        tpSecuredParts.push(`TP2 +${tp2P.toFixed(1)} pips`);
      }
      const partialNote =
        tpSecuredParts.length > 0
          ? `\n🎯 Secured before close: ${tpSecuredParts.join(" · ")} (counted in weighted net)`
          : "";
      const caption = `${emoji} ${label}: ${sig.side} closed @ ${sig.currentSl.toFixed(2)}\n📊 Weighted Net: ${sign}${sig.netPips.toFixed(1)} pips${partialNote}${formatCloseBalanceLine(sig, cfg, state)}\n\n${formatTodaySummaryBlock(state.completedSignals, now)}`;
      await handleClosedSignalExtras({
        cfg,
        state,
        sig,
        closePrice: sig.currentSl,
        reasonLabel: reasonShort,
        caption,
        candles,
        milestoneCrossed: milestone,
      });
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
      if (cfg.autoUpdatesEnabled && sig.tpTargetsCount > 1) {
        await editSignalCardIfPresent(cfg, sig);
        const pips = priceDeltaToPips(Math.abs(sig.tp1 - (sig.filledPrice ?? sig.entryMid)), cfg.pipSize);
        await deliverOrQueue(
          state,
          cfg.channelId,
          `🎯 TP1 Successfully Reached @ ${sig.tp1.toFixed(2)} (+${pips.toFixed(1)} pips)`,
          null,
          sig.telegramMessageId
        );
      }
    }
    if (hitTp2 && sig.tp2 !== null) {
      sig.tp2Hit = true;
      sig.status = "TP2_HIT";
      dirty = true;
      if (cfg.autoUpdatesEnabled && sig.tpTargetsCount > 2) {
        await editSignalCardIfPresent(cfg, sig);
        const pips = priceDeltaToPips(Math.abs(sig.tp2 - (sig.filledPrice ?? sig.entryMid)), cfg.pipSize);
        await deliverOrQueue(
          state,
          cfg.channelId,
          `🎯 TP2 Successfully Reached @ ${sig.tp2.toFixed(2)} (+${pips.toFixed(1)} pips)`,
          null,
          sig.telegramMessageId
        );
      }
    }
    if (hitTp3 && sig.tp3 !== null) {
      sig.tp3Hit = true;
      const milestone = finalizeCompletedSignal(sig, sig.tp3, "TP3_HIT", cfg, state, now);
      state.completedSignals.unshift(sig);
      if (sig.outcome === "LOSS") {
        state.lastLossAt = now;
      }
      dirty = true;
      await editSignalCardIfPresent(cfg, sig);
      const caption = `🏆 TP Successfully Reached @ ${sig.tp3.toFixed(2)} (+${sig.netPips.toFixed(1)} pips)${formatCloseBalanceLine(sig, cfg, state)}\n\n${formatTodaySummaryBlock(state.completedSignals, now)}`;
      await handleClosedSignalExtras({
        cfg,
        state,
        sig,
        closePrice: sig.tp3,
        reasonLabel: "TP HIT",
        caption,
        candles,
        milestoneCrossed: milestone,
      });
      continue;
    }

    // Complete signal if highest configured TP target was reached
    if (
      (sig.tpTargetsCount === 1 && sig.tp1Hit) ||
      (sig.tpTargetsCount === 2 && sig.tp2Hit)
    ) {
      const targetPrice = sig.tpTargetsCount === 1 ? sig.tp1 : (sig.tp2 ?? sig.tp1);
      const hitStatus = sig.tpTargetsCount === 1 ? "TP1_HIT" : "TP2_HIT";
      const milestone = finalizeCompletedSignal(
        sig,
        targetPrice,
        hitStatus,
        cfg,
        state,
        now
      );
      state.completedSignals.unshift(sig);
      if (sig.outcome === "LOSS") {
        state.lastLossAt = now;
      }
      dirty = true;
      await editSignalCardIfPresent(cfg, sig);
      const caption = `🏆 TP Successfully Reached @ ${targetPrice.toFixed(2)} (+${sig.netPips.toFixed(1)} pips)${formatCloseBalanceLine(sig, cfg, state)}\n\n${formatTodaySummaryBlock(state.completedSignals, now)}`;
      await handleClosedSignalExtras({
        cfg,
        state,
        sig,
        closePrice: targetPrice,
        reasonLabel: "TP HIT",
        caption,
        candles,
        milestoneCrossed: milestone,
      });
      continue;
    }

    // Virtual Breakeven / Profit Lock / Structure-Based Trailing Stop (aligned 1:1 with real bot 1.0R / 1.5R)
    const trail = evaluateVirtualSignalTrailing(sig, livePrice, cfg, {
      candles,
      atr: analysis.overview.atr,
      botAutoBreakeven,
      botAutoTrailingStop,
    });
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
          `${prefix}: ${sig.side} SL moved ${trail.prevSl.toFixed(2)} → ${trail.newSl.toFixed(2)}`,
          null,
          sig.telegramMessageId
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
    const dtNow = new Date(now);
    // DST-aware XAU/USD market hours in America/New_York: closed Friday 17:00 ET -> Sunday 17:00 ET
    const nyParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      hour: "2-digit",
      hour12: false,
    }).formatToParts(dtNow);
    const nyDay = nyParts.find((p) => p.type === "weekday")?.value || "";
    const nyHour = Number(nyParts.find((p) => p.type === "hour")?.value ?? 0);
    const weekendClosed =
      nyDay === "Sat" || (nyDay === "Fri" && nyHour >= 17) || (nyDay === "Sun" && nyHour < 17);
    const condAllowed =
      cfg.allowedMarketConditions.includes("ALL") ||
      cfg.allowedMarketConditions.includes(analysis.overview.condition);
    const cooldownOk = now - state.lastPublishedAt >= cfg.minMinutesBetweenSignals * 60_000;
    const lastCompletedAt = Number(state.completedSignals?.[0]?.closedAt || 0);
    const postCloseOk = now - lastCompletedAt >= 15 * 60_000;
    const postLossOk = now - (state.lastLossAt || 0) >= 20 * 60_000;
    const dailyCapOk = state.dailyPublishedCount < cfg.maxSignalsPerDay;
    const newsOk = cfg.allowDuringHighImpactNews || !newsLocked;

    if (!weekendClosed && condAllowed && cooldownOk && postCloseOk && postLossOk && dailyCapOk && newsOk) {
      const pickFromList = (list?: GoldSignal[]) =>
        list?.find((s) => {
          if (s.id.startsWith("MONITOR_") || s.status !== "ACTIVE") return false;
          if (s.side === "BUY" && !cfg.allowBuy) return false;
          if (s.side === "SELL" && !cfg.allowSell) return false;
          return true;
        });
      const tgStyle = botTradingStyle || cfg.tradingStyle || "INTRADAY";
      const preferredOk =
        preferredSignal &&
        !preferredSignal.id.startsWith("MONITOR_") &&
        preferredSignal.status === "ACTIVE" &&
        ((preferredSignal.side === "BUY" && cfg.allowBuy) ||
          (preferredSignal.side === "SELL" && cfg.allowSell))
          ? preferredSignal
          : undefined;
      const intradayCandidate =
        tgStyle === "SCALPING"
          ? undefined
          : pickFromList(analysis.signals) ||
            (cfg.multiTimeframeScan ? pickFromList(secondaryAnalysis?.signals) : undefined);
      const scalpCandidate = tgStyle === "INTRADAY" ? undefined : pickFromList(scalpSignals);
      const candidate =
        preferredOk ||
        (tgStyle === "SCALPING"
          ? scalpCandidate
          : tgStyle === "BOTH"
            ? scalpCandidate || intradayCandidate
            : intradayCandidate);

      if (candidate) {
        // Block new entries while ANY signal is active (prevents opposite-side double-SL whipsaws in chop).
        const duplicate = state.activeSignals.length > 0;
        if (!duplicate) {
          const halfZone = cfg.entryZoneDistance / 2;
          const entryMid = Number(livePrice.toFixed(2));
          const entryLow = Number((entryMid - halfZone).toFixed(2));
          const entryHigh = Number((entryMid + halfZone).toFixed(2));

          const atr = Math.max(0.5, analysis.overview.atr || 2.5);
          const validCandidateSl =
            candidate.stopLoss > 0 &&
            (candidate.side === "BUY" ? candidate.stopLoss < entryMid - 0.5 : candidate.stopLoss > entryMid + 0.5);
          const useSignalLevels =
            Boolean(cfg.matchLivePanelEnabled) || (cfg.slMethod === "ATR_STRUCTURE" && validCandidateSl);
          const rawSlDist =
            cfg.slMethod === "FIXED_PIPS" && !cfg.matchLivePanelEnabled
              ? Math.max(cfg.pipSize * 5, pipsToPriceDelta(cfg.fixedSlPips, cfg.pipSize))
              : useSignalLevels && validCandidateSl
                ? Math.max(0.5, Math.abs(entryMid - candidate.stopLoss))
                : Math.max(1.2, Number((atr * cfg.slAtrMultiplier).toFixed(2)));
          const slDist = cfg.matchLivePanelEnabled ? Math.min(8.0, rawSlDist) : Math.min(8.5, rawSlDist);

          const initialSl = useSignalLevels && validCandidateSl
            ? Number((candidate.side === "BUY" ? entryMid - slDist : entryMid + slDist).toFixed(2))
            : Number((candidate.side === "BUY" ? entryMid - slDist : entryMid + slDist).toFixed(2));
          const matchExactTp =
            Boolean(cfg.matchLivePanelEnabled) &&
            cfg.tpTargetsCount === 1 &&
            Number.isFinite(candidate.tpDistance) &&
            candidate.tpDistance > 0;
          const { tp1, tp2, tp3, rrRatio } = matchExactTp
            ? {
                tp1: Number(
                  (
                    candidate.side === "BUY"
                      ? entryMid + Math.min(25, slDist * (candidate.rrRatio || 2.0))
                      : entryMid - Math.min(25, slDist * (candidate.rrRatio || 2.0))
                  ).toFixed(2)
                ),
                tp2: null,
                tp3: null,
                rrRatio: Number((candidate.rrRatio || 2.0).toFixed(1)),
              }
            : computeOrderedTpLevels({
                side: candidate.side,
                entryMid,
                slDist,
                entryZoneDistance: cfg.entryZoneDistance,
                pipSize: cfg.pipSize,
                tpTargetsCount: cfg.tpTargetsCount,
                tp1Rr: cfg.tp1Rr,
                tp2Rr: cfg.tp2Rr,
                tp3Rr: cfg.tp3Rr,
                candidateTp1: candidate.tp1,
                candidateTp2: candidate.tp2,
                candidateTp3: candidate.tp3,
                useCandidateLevels: useSignalLevels && cfg.tpTargetsCount > 1,
                minTp1Pips: 10,
              });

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
          let sent: { ok: boolean; messageId: number | null; error?: string };
          if (cfg.sendChartOnEntry && candles && candles.length > 0) {
            try {
              const png = renderSignalEntryChartPng({ signal: newSig as any, candles });
              sent = await sendChannelTelegramPhoto({
                channelId: cfg.channelId,
                pngBuffer: png,
                caption: msgText,
                filename: `xauusd-entry-${newSig.id}.png`,
              });
              if (!sent.ok) {
                sent = await deliverOrQueue(state, cfg.channelId, msgText);
              }
            } catch {
              sent = await deliverOrQueue(state, cfg.channelId, msgText);
            }
          } else {
            sent = await deliverOrQueue(state, cfg.channelId, msgText);
          }
          newSig.telegramMessageId = sent.messageId;
          if (cfg.autoPinActiveSignal && sent.messageId) {
            await pinChannelTelegramMessage(cfg.channelId, sent.messageId);
          }
          state.activeSignals.unshift(newSig);
          state.lastPublishedAt = now;
          state.dailyPublishedCount += 1;
          dirty = true;
        }
      }
    }

    // 2b. Heads-Up alert (~1-2 min before a setup confirms) when enabled
    if (
      cfg.headsUpAlertsEnabled !== false &&
      !weekendClosed &&
      newsOk &&
      dailyCapOk &&
      candles &&
      candles.length >= 2 &&
      now - Number(state.completedSignals?.[0]?.closedAt || 0) >= 10 * 60_000 &&
      now - (state.lastHeadsUpAt || 0) >= 30 * 60_000 &&
      state.activeSignals.length === 0
    ) {
      const forming = candles[candles.length - 1];
      const nearest25 = Math.round(livePrice / 25) * 25;
      const distToRound = Math.abs(livePrice - nearest25);
      let headsUpSide: "BUY" | "SELL" | null = null;
      let headsUpNote = "";

      // Forming $25 sweep & reclaim check
      if (distToRound <= 2.0) {
        if (forming.low < nearest25 && livePrice >= nearest25 - 0.3 && cfg.allowBuy) {
          headsUpSide = "BUY";
          headsUpNote = `Sweep forming below $${nearest25.toFixed(0)}`;
        } else if (forming.high > nearest25 && livePrice <= nearest25 + 0.3 && cfg.allowSell) {
          headsUpSide = "SELL";
          headsUpNote = `Sweep forming above $${nearest25.toFixed(0)}`;
        }
      }

      // Fallback: near-threshold MONITOR_ONLY candidate from live analysis
      if (!headsUpSide) {
        const nearSig = analysis.signals.find(
          (s) =>
            !s.id.startsWith("MONITOR_") &&
            s.status === "MONITOR_ONLY" &&
            s.confidence >= 68 &&
            ((s.side === "BUY" && cfg.allowBuy) || (s.side === "SELL" && cfg.allowSell))
        );
        if (nearSig) {
          headsUpSide = nearSig.side;
          headsUpNote = `${nearSig.strategyLabel} building (${nearSig.confidence}%)`;
        }
      }

      if (headsUpSide) {
        const bucket = Math.floor(now / (15 * 60_000));
        const key = `${headsUpSide}_${nearest25}_${bucket}`;
        if (key !== state.lastHeadsUpKey) {
          const icon = headsUpSide === "BUY" ? "🟢" : "🔴";
          await deliverOrQueue(
            state,
            cfg.channelId,
            [
              `⏳ HEADS UP • XAU/USD`,
              `${icon} Possible ${headsUpSide} forming (~1–2 min)`,
              `📌 ${headsUpNote}`,
              `Get your chart ready — wait for confirmed signal.`,
            ].join("\n")
          );
          state.lastHeadsUpKey = key;
          state.lastHeadsUpAt = now;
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

  const balInfo = {
    initialBalanceUsd: cfg.initialBalanceUsd,
    currentBalanceUsd: state.currentBalanceUsd,
    showBalance: cfg.showBalanceInReports,
  };

  if (cfg.dailyReportEnabled && utcHr === 21 && utcMin <= 15 && state.lastReportSent.daily !== todayKey) {
    const dayStart = Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), utcDate, 0, 0, 0);
    const stats = computeSignalPnlStats(state.completedSignals, `Daily (${todayKey})`, dayStart, now);
    if (stats.totalSignals > 0) {
      const reportText = formatTelegramPerformanceReport("DAILY PERFORMANCE REPORT", stats, balInfo);
      if (cfg.autoWrapCardEnabled) {
        try {
          const wrapPng = renderSummaryWrapCardPng({
            title: "DAILY PERFORMANCE WRAP",
            stats: stats as any,
            initialBalanceUsd: cfg.showBalanceInReports ? cfg.initialBalanceUsd : undefined,
            currentBalanceUsd: cfg.showBalanceInReports ? state.currentBalanceUsd : undefined,
          });
          const pRes = await sendChannelTelegramPhoto({ channelId: cfg.channelId, pngBuffer: wrapPng, caption: reportText, filename: "daily-wrap.png" });
          if (!pRes.ok) await deliverOrQueue(state, cfg.channelId, reportText);
        } catch {
          await deliverOrQueue(state, cfg.channelId, reportText);
        }
      } else {
        await deliverOrQueue(state, cfg.channelId, reportText);
      }
      state.lastReportSent.daily = todayKey;
      dirty = true;
    }
  }

  if (cfg.weeklyReportEnabled && utcDay === 5 && utcHr === 21 && utcMin <= 15 && state.lastReportSent.weekly !== todayKey) {
    const weekStart = now - 7 * 24 * 60 * 60 * 1000;
    const stats = computeSignalPnlStats(state.completedSignals, "Weekly (Last 7 Days)", weekStart, now);
    if (stats.totalSignals > 0) {
      const reportText = formatTelegramPerformanceReport("WEEKLY PERFORMANCE REPORT", stats, balInfo);
      if (cfg.autoWrapCardEnabled) {
        try {
          const wrapPng = renderSummaryWrapCardPng({
            title: "WEEKLY PERFORMANCE WRAP",
            stats: stats as any,
            initialBalanceUsd: cfg.showBalanceInReports ? cfg.initialBalanceUsd : undefined,
            currentBalanceUsd: cfg.showBalanceInReports ? state.currentBalanceUsd : undefined,
          });
          const pRes = await sendChannelTelegramPhoto({ channelId: cfg.channelId, pngBuffer: wrapPng, caption: reportText, filename: "weekly-wrap.png" });
          if (!pRes.ok) await deliverOrQueue(state, cfg.channelId, reportText);
        } catch {
          await deliverOrQueue(state, cfg.channelId, reportText);
        }
      } else {
        await deliverOrQueue(state, cfg.channelId, reportText);
      }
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
      await deliverOrQueue(state, cfg.channelId, formatTelegramPerformanceReport("MONTHLY PERFORMANCE REPORT", stats, balInfo));
      state.lastReportSent.monthly = monthKey;
      dirty = true;
    }
  }

  if (dirty) {
    await saveGoldTelegramSignalState(state);
  }
  } finally {
    await releaseDistributedLock("gold_tg_signal_tick_lock_v1", lockOwner).catch(() => {});
  }
}
