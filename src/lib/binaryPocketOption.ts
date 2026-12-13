/**
 * Pocket Option execution adapter.
 *
 * Lets the shared binary strategy engine (the same 15+ strategies, risk guards, martingale,
 * news blackout and Telegram alerts that run on Deriv) trade through the local Pocket Option
 * bridge instead of the Deriv API. The bridge owns the WebSocket session; this module is just
 * typed HTTP.
 */
import type { DerivCandle } from "./derivClient";
import { callPocketOptionBridge } from "./pocketOptionBridge";

export interface PoBridgeOrder {
  orderId: string;
  asset: string;
  direction: "CALL" | "PUT";
  amount: number;
  durationSec: number;
  accountMode: string;
  status: "ACTIVE" | "WON" | "LOST" | "DRAW" | "EXPIRED_OFFLINE" | "SETTLE_UNKNOWN" | string;
  profit: number;
  openedAt: string;
  expiresAt: string;
  closedAt?: string;
}

export interface PoBalance {
  balance: number;
  currency: string;
  connected: boolean;
  uid: number | string;
  accountMode: string;
}

/** Asset list from the live session (PO enables/disables symbols per account). */
export async function getPocketOptionAssets(): Promise<Array<{ symbol: string; category?: string; isOtc?: boolean }>> {
  const res = await callPocketOptionBridge<{ assets?: Array<{ symbol: string; category?: string; isOtc?: boolean }> }>(
    "/assets",
    { method: "GET" }
  );
  return res.data?.assets || [];
}

/**
 * Candles from the live Pocket Option session. `granularitySec` mirrors Deriv's candle
 * granularity (60 = 1m, 120 = 2m, ...), so the strategy engine needs no changes.
 */
export async function fetchPocketOptionCandles(
  asset: string,
  granularitySec: number,
  count: number
): Promise<DerivCandle[]> {
  const capped = Math.min(Math.max(count, 10), 300);
  const res = await callPocketOptionBridge<{ candles?: DerivCandle[]; error?: string }>(
    `/candles?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(String(granularitySec))}&count=${capped}`,
    { method: "GET" }
  );
  if (!res.ok) {
    throw new Error(res.data?.error || `Pocket Option candle fetch failed (${res.status})`);
  }
  const candles = Array.isArray(res.data?.candles) ? res.data.candles : [];
  return candles.filter((c) => c && Number.isFinite(c.close) && c.close > 0);
}

export async function placePocketOptionTrade(params: {
  asset: string;
  amountUsd: number;
  direction: "CALL" | "PUT";
  durationSec: number;
}): Promise<{ ok: boolean; orderId?: string; error?: string; expiresAt?: string }> {
  const res = await callPocketOptionBridge<{
    orderId?: string;
    expiresAt?: string;
    error?: string;
    order?: PoBridgeOrder;
  }>("/trade", {
    method: "POST",
    body: JSON.stringify({
      asset: params.asset,
      amount: params.amountUsd,
      direction: params.direction,
      durationSec: Math.round(params.durationSec),
    }),
  });
  const orderId = res.data?.orderId ?? res.data?.order?.orderId;
  const expiresAt = res.data?.expiresAt ?? res.data?.order?.expiresAt;
  if (!res.ok || !orderId) {
    return { ok: false, error: res.data?.error || `Pocket Option order rejected (${res.status})` };
  }
  return { ok: true, orderId: String(orderId), expiresAt };
}

/** Full order book (open + settled) from the bridge session. */
export async function getPocketOptionOrders(): Promise<PoBridgeOrder[]> {
  const res = await callPocketOptionBridge<{ orders?: PoBridgeOrder[] }>("/orders", { method: "GET" });
  return Array.isArray(res.data?.orders) ? res.data.orders : [];
}

export interface PoPayoutItem {
  symbol: string;
  name?: string;
  category: string;
  isOtc: boolean;
  payoutPct: number;
  isOpen: boolean;
  livePayoutKnown?: boolean;
}

export async function getPocketOptionPayouts(): Promise<{
  connected: boolean;
  isWeekend: boolean;
  payouts: PoPayoutItem[];
}> {
  const res = await callPocketOptionBridge<{
    connected?: boolean;
    isWeekend?: boolean;
    payouts?: PoPayoutItem[];
  }>("/payouts", { method: "GET" });
  return {
    connected: Boolean(res.data?.connected),
    isWeekend: Boolean(res.data?.isWeekend),
    payouts: Array.isArray(res.data?.payouts) ? res.data.payouts : [],
  };
}

export async function fetchPocketOption1mHistory(
  asset: string,
  lookbackDays: number,
  maxPages = 45
): Promise<DerivCandle[]> {
  const res = await callPocketOptionBridge<{ candles?: DerivCandle[]; error?: string }>(
    `/history?asset=${encodeURIComponent(asset)}&lookbackDays=${Math.round(lookbackDays)}&maxPages=${Math.round(maxPages)}`,
    { method: "GET", signal: AbortSignal.timeout(45000) }
  );
  if (!res.ok) return [];
  const candles = Array.isArray(res.data?.candles) ? res.data.candles : [];
  return candles.filter((c) => c && Number.isFinite(c.close) && c.close > 0);
}

export async function getPocketOptionBalance(): Promise<PoBalance | null> {
  const res = await callPocketOptionBridge<PoBalance>("/health", { method: "GET" });
  if (!res.ok) return null;
  return {
    balance: Number(res.data?.balance ?? 0),
    currency: String(res.data?.currency || "USD"),
    connected: Boolean(res.data?.connected),
    uid: res.data?.uid ?? 0,
    accountMode: String(res.data?.accountMode || "DEMO"),
  };
}
