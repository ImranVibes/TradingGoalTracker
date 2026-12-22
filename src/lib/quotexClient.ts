import { callQuotexBridge } from "./quotexBridge";

/** Typed HTTP client for the local Quotex bridge (pyquotex). */

export interface QxCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface QxOrder {
  orderId: string;
  asset: string;
  direction: "CALL" | "PUT";
  amount: number;
  durationSec: number;
  accountMode: string;
  payoutPct?: number;
  status: "ACTIVE" | "WON" | "LOST" | "DRAW" | "SETTLE_UNKNOWN" | string;
  profit: number;
  openedAt: string;
  expiresAt: string;
  closedAt?: string;
}

export interface QxLogEntry {
  ts: string;
  level: string;
  message: string;
}

export interface QxBridgeSnapshot {
  bridgeOnline?: boolean;
  connected?: boolean;
  connecting?: boolean;
  accountMode?: string;
  balance?: number;
  currency?: string;
  uptimeSec?: number;
  lastError?: string | null;
  reconnectAttempts?: number;
  orders?: QxOrder[];
  logs?: QxLogEntry[];
  error?: string;
}

export interface QxAssetItem {
  symbol: string;
  name: string;
  category: string;
  isOtc: boolean;
  payoutPct: number;
  isOpen: boolean;
  livePayoutKnown?: boolean;
}

export async function getQuotexHealth(): Promise<QxBridgeSnapshot> {
  const res = await callQuotexBridge<QxBridgeSnapshot>("/health", { method: "GET" });
  return res.data || {};
}

export async function getQuotexOrders(): Promise<QxOrder[]> {
  const res = await callQuotexBridge<{ orders?: QxOrder[] }>("/orders", { method: "GET" });
  return Array.isArray(res.data?.orders) ? res.data.orders : [];
}

export async function getQuotexPayouts(): Promise<{
  connected: boolean;
  isWeekend: boolean;
  payouts: QxAssetItem[];
}> {
  const res = await callQuotexBridge<{
    connected?: boolean;
    isWeekend?: boolean;
    payouts?: QxAssetItem[];
  }>("/payouts", { method: "GET" });
  return {
    connected: Boolean(res.data?.connected),
    isWeekend: Boolean(res.data?.isWeekend),
    payouts: Array.isArray(res.data?.payouts) ? res.data.payouts : [],
  };
}

export async function fetchQuotexBridgeCandles(
  asset: string,
  granularitySec: number,
  count: number
): Promise<QxCandle[]> {
  const capped = Math.min(2000, Math.max(10, Math.round(count)));
  const res = await callQuotexBridge<{ candles?: QxCandle[]; error?: string }>(
    `/candles?asset=${encodeURIComponent(asset)}&timeframe=${Math.round(granularitySec)}&count=${capped}`,
    { method: "GET" }
  );
  if (!res.ok) throw new Error(res.data?.error || `Quotex candle fetch failed (${res.status})`);
  return (res.data?.candles || []).filter((c) => c && Number.isFinite(c.close) && c.close > 0);
}

export async function fetchQuotex1mHistory(
  asset: string,
  lookbackDays: number
): Promise<QxCandle[]> {
  const days = Math.min(30, Math.max(1, Math.round(lookbackDays)));
  const res = await callQuotexBridge<{ candles?: QxCandle[]; error?: string }>(
    `/history?asset=${encodeURIComponent(asset)}&lookbackDays=${days}&period=60`,
    { method: "GET", signal: AbortSignal.timeout(100000) }
  );
  if (!res.ok) return [];
  return (res.data?.candles || []).filter((c) => c && Number.isFinite(c.close) && c.close > 0);
}

export async function placeQuotexTrade(params: {
  asset: string;
  amountUsd: number;
  direction: "CALL" | "PUT";
  durationSec: number;
}): Promise<{ ok: boolean; orderId?: string; expiresAt?: string; error?: string; balance?: number; order?: QxOrder }> {
  const res = await callQuotexBridge<{
    orderId?: string;
    expiresAt?: string;
    error?: string;
    balance?: number;
    order?: QxOrder;
  }>("/trade", {
    method: "POST",
    body: JSON.stringify({
      asset: params.asset,
      amount: params.amountUsd,
      direction: params.direction,
      durationSec: Math.round(params.durationSec),
    }),
    signal: AbortSignal.timeout(60000),
  });
  const orderId = res.data?.orderId ?? res.data?.order?.orderId;
  if (!res.ok || !orderId) {
    return { ok: false, error: res.data?.error || `Quotex order rejected (${res.status})` };
  }
  return {
    ok: true,
    orderId: String(orderId),
    expiresAt: res.data?.expiresAt,
    balance: res.data?.balance,
    order: res.data?.order,
  };
}
