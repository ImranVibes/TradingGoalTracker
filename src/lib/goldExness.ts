import type { KeyObject } from "node:crypto";
import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey, isGoldAdminId } from "./goldTenant";
import { decryptSecret, encryptSecret } from "./goldBinance";
import type { GoldCandle } from "./ctrader";
import type { Mt5GoldPosition, Mt5GoldSnapshot } from "./goldMt5";
import {
  buildExnessSignedHeaders,
  loadExnessSigningKey,
  normalizeExnessAccountId,
  normalizeHttpsOrigin,
  sanitizeIdempotencyKey,
} from "./goldExnessAuth";

export {
  buildExnessSignedHeaders,
  loadExnessSigningKey,
  normalizeExnessAccountId,
  normalizeHttpsOrigin,
  sanitizeIdempotencyKey,
};

const EXNESS_CONFIG_KEY = "gold_portal_exness_config";
const ACCESS_POINT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

import { GOLD_ADMIN_ID } from "./goldUsers";

export interface StoredGoldExnessConfig {
  userId?: string;
  enabled: boolean;
  isDemo: boolean;
  label: string;
  apiKey: string;
  encryptedSecretKey: string;
  accountId: string;
  gatewayUrl: string;
  accessPoint?: string;
  accessPointFetchedAt?: number;
  symbol?: string;
  maxMarginUsagePct?: number;
}

const TIMEFRAME_MAP: Record<string, string> = {
  "1m": "M1",
  "3m": "M3",
  "5m": "M5",
  "10m": "M10",
  "15m": "M15",
  "30m": "M30",
  "1h": "H1",
  "2h": "H2",
  "4h": "H4",
  "1d": "D1",
  "1w": "W1",
  M1: "M1",
  M5: "M5",
  M15: "M15",
  M30: "M30",
  H1: "H1",
  H4: "H4",
  D1: "D1",
};

export async function getGoldExnessConfig(userId?: string): Promise<StoredGoldExnessConfig | null> {
  const ownerId = (userId || GOLD_ADMIN_ID).trim();
  const key = goldScopedKey(EXNESS_CONFIG_KEY, ownerId);
  const raw = await getSettingValue(key);
  if (!raw) {
    if (!isGoldAdminId(ownerId)) return null;
    const envKey = (process.env.EXN_API_KEY || "").trim();
    const envSecret = (process.env.EXN_PRIVATE_KEY || "").trim();
    const envAccount = (process.env.EXN_ACCOUNT_ID || "").trim();
    const envGateway = (process.env.EXN_DISCOVERY_BASE_URL || "https://api.exness.com").trim();
    if (!envKey || !envSecret || !envAccount) return null;
    try {
      const accountId = normalizeExnessAccountId(envAccount);
      const gatewayUrl = normalizeHttpsOrigin(envGateway);
      loadExnessSigningKey(envSecret);
      const seeded: StoredGoldExnessConfig = {
        userId: ownerId,
        enabled: true,
        isDemo: String(process.env.EXN_IS_DEMO || "true").toLowerCase() !== "false",
        label: (process.env.EXN_LABEL || `Exness #${accountId}`).slice(0, 40),
        apiKey: envKey,
        encryptedSecretKey: encryptSecret(envSecret),
        accountId,
        gatewayUrl,
        symbol: (process.env.EXN_SYMBOL || "XAUUSD").trim(),
        maxMarginUsagePct: Number(process.env.EXN_MAX_MARGIN_PCT || 35),
      };
      await setSettingValue(key, JSON.stringify(seeded));
      return seeded;
    } catch {
      return null;
    }
  }
  try {
    const parsed = JSON.parse(raw) as StoredGoldExnessConfig;
    parsed.userId = ownerId;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveGoldExnessConfig(cfg: StoredGoldExnessConfig | null, userId?: string): Promise<void> {
  const ownerId = (userId || cfg?.userId || "").trim() || undefined;
  const key = goldScopedKey(EXNESS_CONFIG_KEY, ownerId);
  if (!cfg) {
    await setSettingValue(key, "");
    return;
  }
  await setSettingValue(key, JSON.stringify(ownerId ? { ...cfg, userId: ownerId } : cfg));
}

let serverClockOffsetMs = 0;

async function exnessSignedFetch<T = any>(params: {
  baseUrl: string;
  apiKey: string;
  privateKey: KeyObject;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  pathWithQuery: string;
  body?: Record<string, any>;
  idempotencyKey?: string;
  timeoutMs?: number;
}): Promise<{ status: number; data: T }> {
  const rawBody = params.body !== undefined ? JSON.stringify(params.body) : undefined;
  const headers = buildExnessSignedHeaders({
    apiKey: params.apiKey,
    privateKey: params.privateKey,
    method: params.method,
    pathWithQuery: params.pathWithQuery,
    rawBody,
    idempotencyKey: params.idempotencyKey,
    timestampMs: Date.now() + serverClockOffsetMs,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 15000);
  let res: Response;
  try {
    res = await fetch(`${params.baseUrl}${params.pathWithQuery}`, {
      method: params.method,
      headers,
      body: rawBody,
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
  } catch (err: any) {
    const reason = err?.name === "AbortError" ? "request timed out" : err?.message || "network error";
    throw new Error(`Exness API unreachable at ${params.baseUrl} (${reason})`);
  } finally {
    clearTimeout(timer);
  }

  const serverDateHdr = res.headers.get("date");
  if (serverDateHdr) {
    const serverMs = Date.parse(serverDateHdr);
    if (Number.isFinite(serverMs)) {
      const drift = serverMs - Date.now();
      // Only apply offset if clock skew is >= 750ms (within 300s sanity bound)
      if (Math.abs(drift) >= 750 && Math.abs(drift) <= 300_000) {
        serverClockOffsetMs = drift;
      } else if (Math.abs(drift) < 500) {
        serverClockOffsetMs = 0;
      }
    }
  }

  const text = await res.text();
  let parsed: any = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text.slice(0, 240) };
  }

  if (!res.ok) {
    const code = parsed?.error_message || parsed?.code || `HTTP_${res.status}`;
    const detail = parsed?.detail || parsed?.message || parsed?.raw || "";
    const err = new Error(detail ? `Exness ${code}: ${detail}` : `Exness API error: ${code} (HTTP ${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = String(code);
    throw err;
  }

  return { status: res.status, data: parsed as T };
}

// In-memory access point cache, single-flight lock, and 429 cooldown keyed by `${gatewayUrl}|${accountId}`
const apCache = new Map<string, { accessPoint: string; fetchedAt: number }>();
const apInFlight = new Map<string, Promise<string>>();
const apRateLimitUntil = new Map<string, number>();

export async function discoverExnessAccessPoint(
  cfg: StoredGoldExnessConfig,
  plainSecret?: string,
  forceRefresh = false
): Promise<string> {
  const cacheKey = `${cfg.userId || "admin"}|${cfg.gatewayUrl}|${cfg.accountId}`;
  const cachedMem = apCache.get(cacheKey);
  const cachedStored =
    cfg.accessPoint && cfg.accessPointFetchedAt
      ? { accessPoint: cfg.accessPoint, fetchedAt: cfg.accessPointFetchedAt }
      : null;

  if (!forceRefresh) {
    if (cachedMem && Date.now() - cachedMem.fetchedAt < ACCESS_POINT_TTL_MS) {
      return cachedMem.accessPoint;
    }
    if (cachedStored && Date.now() - cachedStored.fetchedAt < ACCESS_POINT_TTL_MS) {
      apCache.set(cacheKey, cachedStored);
      return cachedStored.accessPoint;
    }
  }

  const rlUntil = apRateLimitUntil.get(cacheKey) || 0;
  if (Date.now() < rlUntil) {
    if (cachedMem) return cachedMem.accessPoint;
    if (cachedStored) return cachedStored.accessPoint;
    const waitSec = Math.ceil((rlUntil - Date.now()) / 1000);
    throw new Error(`Exness API error: AUTH_RATE_LIMIT cooldown (${waitSec}s remaining)`);
  }

  const existing = apInFlight.get(cacheKey);
  if (existing) return existing;

  const work = (async () => {
    const secret = plainSecret ?? decryptSecret(cfg.encryptedSecretKey);
    const privateKey = loadExnessSigningKey(secret);
    const gateway = normalizeHttpsOrigin(cfg.gatewayUrl);
    const queryPath = `/v1/trading/access-point?account_id=${cfg.accountId}`;
    let data: { access_point?: string; account_id?: string };
    try {
      ({ data } = await exnessSignedFetch<{ access_point?: string; account_id?: string }>({
        baseUrl: gateway,
        apiKey: cfg.apiKey,
        privateKey,
        method: "GET",
        pathWithQuery: queryPath,
      }));
    } catch (err: any) {
      if (err?.status === 429 || String(err?.code || "").includes("RATE_LIMIT")) {
        apRateLimitUntil.set(cacheKey, Date.now() + 60_000);
        if (cachedMem) return cachedMem.accessPoint;
        if (cachedStored) return cachedStored.accessPoint;
        throw err;
      }
      if (err?.status !== 401) throw err;
      ({ data } = await exnessSignedFetch<{ access_point?: string; account_id?: string }>({
        baseUrl: gateway,
        apiKey: cfg.apiKey,
        privateKey,
        method: "GET",
        pathWithQuery: queryPath,
      }));
    }

    if (!data?.access_point || typeof data.access_point !== "string") {
      throw new Error("Exness Access Point discovery returned no access_point");
    }
    const accessPoint = normalizeHttpsOrigin(data.access_point);
    const now = Date.now();
    apCache.set(cacheKey, { accessPoint, fetchedAt: now });
    cfg.accessPoint = accessPoint;
    cfg.accessPointFetchedAt = now;
    if (cfg.userId) {
      await saveGoldExnessConfig(cfg, cfg.userId).catch(() => {});
    }
    return accessPoint;
  })();

  apInFlight.set(cacheKey, work);
  try {
    return await work;
  } finally {
    apInFlight.delete(cacheKey);
  }
}

async function exnessAccountFetch<T = any>(
  cfg: StoredGoldExnessConfig,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  pathWithQuery: string,
  body?: Record<string, any>,
  idempotencyKey?: string,
  plainSecret?: string
): Promise<{ status: number; data: T; accessPoint: string }> {
  const secret = plainSecret ?? decryptSecret(cfg.encryptedSecretKey);
  const privateKey = loadExnessSigningKey(secret);
  let accessPoint = await discoverExnessAccessPoint(cfg, secret, false);

  const maxAttempts = method === "GET" ? 3 : method === "PATCH" || method === "DELETE" ? 2 : 1;
  let lastErr: any;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await exnessSignedFetch<T>({
        baseUrl: accessPoint,
        apiKey: cfg.apiKey,
        privateKey,
        method,
        pathWithQuery,
        body,
        idempotencyKey,
      });
      return { ...res, accessPoint };
    } catch (err: any) {
      lastErr = err;
      const status = err?.status;
      const isNetworkOrTimeout = status === undefined;
      const retryable =
        status === 401 ||
        status === 429 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        (method === "GET" && isNetworkOrTimeout);
      if (!retryable || attempt >= maxAttempts) {
        throw err;
      }
      if (status === 429) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      } else if (status === 401) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        accessPoint = await discoverExnessAccessPoint(cfg, secret, true);
      } else {
        // 502/503/504 or transient GET network/timeout: back off WITHOUT re-hitting /access-point
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  throw lastErr;
}

// Cache account settings (currency, leverage) for 10 minutes
const accountMetaCache = new Map<string, { currency: string; leverage: number; accountName: string; fetchedAt: number }>();

export async function getExnessAccountDetails(cfg: StoredGoldExnessConfig, plainSecret?: string) {
  const { data } = await exnessAccountFetch<{
    account_id: string;
    account_name?: string;
    settings?: {
      currency?: string;
      leverage?: string;
      margin_call_level?: string;
      stopout_level?: string;
      trade_mode?: string;
      account_status?: string;
      execution_mode?: string;
    };
  }>(cfg, "GET", `/v1/configuration/accounts/${cfg.accountId}/account`, undefined, undefined, plainSecret);

  const currency = data?.settings?.currency || "USD";
  const levRaw = String(data?.settings?.leverage || "200");
  const levMatch = levRaw.match(/(\d+)/g);
  const leverage = levMatch ? Number(levMatch[levMatch.length - 1]) || 200 : 200;
  const accountName = data?.account_name || `Exness #${cfg.accountId}`;

  accountMetaCache.set(`${cfg.userId || "admin"}|${cfg.accountId}`, {
    currency,
    leverage,
    accountName,
    fetchedAt: Date.now(),
  });

  return { ...data, currency, leverage, accountName };
}

export async function resolveExnessGoldSymbol(cfg: StoredGoldExnessConfig, plainSecret?: string): Promise<string> {
  if (cfg.symbol?.trim()) return cfg.symbol.trim();
  try {
    const { data } = await exnessAccountFetch<{ instruments?: string[] }>(
      cfg,
      "GET",
      `/v1/configuration/accounts/${cfg.accountId}/instruments`,
      undefined,
      undefined,
      plainSecret
    );
    const list = data?.instruments || [];
    const exact = list.find((s) => s === "XAUUSD") || list.find((s) => /^XAUUSD/i.test(s)) || list.find((s) => /XAU/i.test(s));
    if (exact) return exact;
  } catch {}
  return "XAUUSD";
}

export async function connectExnessAccount(cfg: StoredGoldExnessConfig, plainSecret?: string) {
  const accessPoint = await discoverExnessAccessPoint(cfg, plainSecret, true);
  const details = await getExnessAccountDetails(cfg, plainSecret);
  const symbol = await resolveExnessGoldSymbol(cfg, plainSecret);
  if (!cfg.symbol) cfg.symbol = symbol;
  const snap = await getExnessGoldSnapshot(cfg, plainSecret);
  return {
    success: true,
    accountId: cfg.accountId,
    accountName: details.accountName,
    accessPoint,
    currency: details.currency,
    leverage: details.leverage,
    tradeMode: details.settings?.trade_mode || "full",
    accountStatus: details.settings?.account_status || "active",
    balance: snap.balance,
    equity: snap.equity,
    symbol,
  };
}

export async function getExnessGoldSnapshot(
  cfg: StoredGoldExnessConfig,
  plainSecret?: string
): Promise<Mt5GoldSnapshot> {
  const symbol = cfg.symbol?.trim() || "XAUUSD";
  let meta = accountMetaCache.get(`${cfg.userId || "admin"}|${cfg.accountId}`);
  if (!meta || Date.now() - meta.fetchedAt > 10 * 60_000) {
    await getExnessAccountDetails(cfg, plainSecret).catch(() => {});
    meta = accountMetaCache.get(`${cfg.userId || "admin"}|${cfg.accountId}`);
  }

  const [{ data: snap }, quote] = await Promise.all([
    exnessAccountFetch<{
      orders?: Array<{
        order_id: string;
        position_id?: string;
        order_type: string;
        state: string;
        direction?: string;
        instrument?: string;
        price?: string;
        stop_loss_price?: string | null;
        take_profit_price?: string | null;
      }>;
      positions?: Array<{
        position_id: string;
        direction: "buy" | "sell";
        instrument: string;
        initial_volume?: string;
        volume: string;
        open_price?: string;
        state: "open" | "closed";
        create_time: string;
        commission?: string;
        swap?: string;
      }>;
      account_state: {
        balance: string;
        equity: string;
        used_margin: string;
      };
    }>(cfg, "GET", `/v1/trading/accounts/${cfg.accountId}/snapshot`, undefined, undefined, plainSecret),
    getExnessGoldLatestQuote(cfg, symbol, plainSecret).catch(() => null),
  ]);

  const balance = Number(snap.account_state?.balance || 0);
  const equity = Number(snap.account_state?.equity || balance);
  const marginUsed = Number(snap.account_state?.used_margin || 0);
  const freeMargin = Math.max(0, equity - marginUsed);
  const marginLevel = marginUsed > 0 ? (100 * equity) / marginUsed : 0;
  const unrealizedPnl = Number((equity - balance).toFixed(2));

  // Map active SL/TP orders by position_id
  const sltpByPos = new Map<string, { sl?: number; tp?: number }>();
  for (const ord of snap.orders || []) {
    if (ord.order_type === "sltp" && ord.position_id && (ord.state === "placed" || ord.state === "pending_new")) {
      sltpByPos.set(String(ord.position_id), {
        sl: ord.stop_loss_price ? Number(ord.stop_loss_price) : undefined,
        tp: ord.take_profit_price ? Number(ord.take_profit_price) : undefined,
      });
    }
  }

  const openPositions = (snap.positions || []).filter((p) => p.state === "open");
  const positions: Mt5GoldPosition[] = openPositions.map((p) => {
    const sltp = sltpByPos.get(String(p.position_id));
    const entryPrice = Number(p.open_price || 0);
    const lots = Number(p.volume || 0);
    const side: "BUY" | "SELL" = p.direction === "buy" ? "BUY" : "SELL";
    const currentPrice =
      quote && p.instrument === symbol
        ? side === "BUY"
          ? quote.bid
          : quote.ask
        : entryPrice;
    // XAUUSD standard contract size = 100 oz per lot
    const approxPnl =
      entryPrice > 0 && currentPrice > 0
        ? Number(((side === "BUY" ? currentPrice - entryPrice : entryPrice - currentPrice) * lots * 100).toFixed(2))
        : 0;
    return {
      positionId: Number(p.position_id),
      symbol: p.instrument,
      side,
      lots,
      entryPrice,
      currentPrice,
      stopLoss: sltp?.sl,
      takeProfit: sltp?.tp,
      unrealizedPnl: approxPnl,
      swap: Number(p.swap || 0),
      openTime: Date.parse(p.create_time) || Date.now(),
      strategy: "ExnessAPI",
    };
  });

  const spot = quote || { bid: 0, ask: 0, mid: 0, spread: 0 };

  return {
    balance,
    equity,
    unrealizedPnl,
    marginUsed,
    freeMargin,
    marginLevel,
    leverage: meta?.leverage || 200,
    currency: meta?.currency || "USD",
    server: cfg.accessPoint || cfg.gatewayUrl,
    login: Number(cfg.accountId),
    symbol,
    positions,
    spot,
    timeMs: Date.now(),
  };
}

async function getExnessGoldLatestQuote(
  cfg: StoredGoldExnessConfig,
  symbol: string,
  plainSecret?: string
): Promise<{ bid: number; ask: number; mid: number; spread: number } | null> {
  const fromIso = new Date().toISOString();
  const qs = `?instrument=${encodeURIComponent(symbol)}&timeframe=M1&from=${encodeURIComponent(fromIso)}&count=-2&price_type=both`;
  const { data } = await exnessAccountFetch<{
    candles?: Array<{
      time: string;
      bid?: { close: number };
      ask?: { close: number };
      close?: number;
    }>;
  }>(cfg, "GET", `/v1/market-data/accounts/${cfg.accountId}/candles${qs}`, undefined, undefined, plainSecret);

  const list = data?.candles || [];
  if (list.length === 0) return null;
  const last = list[list.length - 1];
  const lastTimeMs = Date.parse(last.time || "");
  if (!Number.isFinite(lastTimeMs) || Date.now() - lastTimeMs > 15 * 60 * 1000) {
    // Reject stale Friday/closed-market candles so they are never treated as live quotes on Monday open
    return null;
  }
  const bid = Number(last.bid?.close ?? last.close ?? 0);
  const ask = Number(last.ask?.close ?? bid);
  if (!Number.isFinite(bid) || bid <= 0) return null;
  const validAsk = Number.isFinite(ask) && ask > 0 ? ask : bid;
  return {
    bid,
    ask: validAsk,
    mid: Number(((bid + validAsk) / 2).toFixed(3)),
    spread: Number(Math.max(0, validAsk - bid).toFixed(3)),
  };
}

export async function getExnessGoldCandles(
  cfg: StoredGoldExnessConfig,
  timeframe: string,
  count = 500
): Promise<GoldCandle[]> {
  const { candles } = await getExnessGoldCandlesFresh(cfg, timeframe, count);
  return candles;
}

/**
 * Fetches more than the 1000-candle API page limit by paging backwards with `endTimeSec`.
 * Used by custom resampled timeframes (e.g. 13m Donchian needs 211+ 1m bars).
 */
export async function getExnessGoldCandlesPaged(
  cfg: StoredGoldExnessConfig,
  timeframe: string,
  count = 1000
): Promise<GoldCandle[]> {
  const want = Math.max(1, Math.round(count));
  if (want <= 1000) return getExnessGoldCandles(cfg, timeframe, want);
  const byTime = new Map<number, GoldCandle>();
  let endSec: number | undefined = undefined;
  for (let page = 0; page < 8 && byTime.size < want; page++) {
    const { candles } = await getExnessGoldCandlesFresh(cfg, timeframe, 1000, endSec);
    if (candles.length === 0) break;
    for (const c of candles) byTime.set(c.time, c);
    const oldest = candles[0].time;
    if (endSec !== undefined && oldest >= endSec) break;
    endSec = oldest;
    if (candles.length < 1000) break;
  }
  return Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-want);
}

export async function getExnessGoldCandlesFresh(
  cfg: StoredGoldExnessConfig,
  timeframe: string,
  count = 500,
  endTimeSec?: number
): Promise<{ candles: GoldCandle[]; serverTimeMs: number | null }> {
  const symbol = cfg.symbol?.trim() || "XAUUSD";
  const tf = TIMEFRAME_MAP[timeframe] || "M5";
  const clampedCount = Math.min(1000, Math.max(1, Math.round(count)));
  const fromIso =
    endTimeSec && Number.isFinite(endTimeSec) && endTimeSec > 0
      ? new Date(endTimeSec * 1000).toISOString()
      : new Date().toISOString();
  const qs = `?instrument=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(tf)}&from=${encodeURIComponent(fromIso)}&count=-${clampedCount}&price_type=bid`;

  const { data } = await exnessAccountFetch<{
    candles?: Array<{
      time: string;
      open: number;
      high: number;
      low: number;
      close: number;
      volume?: number;
    }>;
  }>(cfg, "GET", `/v1/market-data/accounts/${cfg.accountId}/candles${qs}`);

  const candles: GoldCandle[] = (data?.candles || [])
    .map((c) => {
      const timeSec = Math.floor(Date.parse(c.time) / 1000);
      return {
        time: timeSec,
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume || 0),
      };
    })
    .filter((c) => Number.isFinite(c.time) && c.time > 0 && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time - b.time);

  const last = candles[candles.length - 1];
  return {
    candles,
    serverTimeMs: last ? Date.now() : null,
  };
}

async function waitForExnessOperation(
  cfg: StoredGoldExnessConfig,
  operationId: string,
  timeoutMs = 8000
): Promise<{ status: string; error_code?: string; error_message?: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await exnessAccountFetch<{
      operation_id: string;
      status: "pending" | "confirmed" | "rejected" | "failed";
      error_code?: string;
      error_message?: string;
    }>(cfg, "GET", `/v1/trading/accounts/${cfg.accountId}/operations/${operationId}`);

    if (data.status === "confirmed") return data;
    if (data.status === "rejected" || data.status === "failed") {
      throw new Error(`Exness order ${data.status}: ${data.error_code || ""} ${data.error_message || ""}`.trim());
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return { status: "pending" };
}

export async function placeExnessGoldMarketOrder(
  cfg: StoredGoldExnessConfig,
  params: {
    side: "BUY" | "SELL";
    lots: number;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    comment?: string;
    cid?: string;
  }
) {
  if (!Number.isFinite(params.lots) || params.lots < 0.01) {
    throw new Error(`Invalid Exness lot size: ${params.lots}`);
  }
  const symbol = cfg.symbol?.trim() || "XAUUSD";
  const quote = await getExnessGoldLatestQuote(cfg, symbol).catch(() => null);
  const clampLevels = (minBufferUsd: number) => {
    let sl = params.stopLossPrice && Number.isFinite(params.stopLossPrice) ? params.stopLossPrice : undefined;
    let tp = params.takeProfitPrice && Number.isFinite(params.takeProfitPrice) ? params.takeProfitPrice : undefined;
    let lots = Math.max(0.01, Number(params.lots.toFixed(2)));
    if (quote) {
      const refPrice = params.side === "BUY" ? quote.ask : quote.bid;
      const origSlDist = sl !== undefined ? Math.abs(refPrice - sl) : 0;
      const minDist = Math.max(minBufferUsd, quote.spread * 3 + 0.8);
      if (params.side === "BUY") {
        if (sl !== undefined) sl = Number(Math.min(sl, quote.bid - minDist).toFixed(2));
        if (tp !== undefined) tp = Number(Math.max(tp, quote.ask + minDist).toFixed(2));
      } else {
        if (sl !== undefined) sl = Number(Math.max(sl, quote.ask + minDist).toFixed(2));
        if (tp !== undefined) tp = Number(Math.min(tp, quote.bid - minDist).toFixed(2));
      }
      if (sl !== undefined && origSlDist > 0) {
        const newSlDist = Math.abs(refPrice - sl);
        if (newSlDist > origSlDist * 1.02) {
          lots = Math.max(0.01, Math.floor(((lots * origSlDist) / newSlDist) * 100) / 100);
        }
      }
    }
    return { sl, tp, lots };
  };

  const buildBody = (lots: number, sl?: number, tp?: number) => {
    const b: Record<string, any> = {
      instrument: symbol,
      side: params.side === "BUY" ? "buy" : "sell",
      volume: lots.toFixed(2),
      comment: (params.comment || "GoldPortal").slice(0, 64),
    };
    if (sl !== undefined && Number.isFinite(sl)) b.stop_loss_price = sl.toFixed(2);
    if (tp !== undefined && Number.isFinite(tp)) b.take_profit_price = tp.toFixed(2);
    return b;
  };

  let activeLevels = clampLevels(1.5);
  let body = buildBody(activeLevels.lots, activeLevels.sl, activeLevels.tp);

  let ack: { operation_id?: string; client_request_id?: string; status: string } | undefined;
  try {
    ({ data: ack } = await exnessAccountFetch<{
      operation_id?: string;
      client_request_id?: string;
      status: string;
    }>(
      cfg,
      "POST",
      `/v1/trading/accounts/${cfg.accountId}/positions`,
      body,
      params.cid || `open-${Date.now()}`
    ));
  } catch (err: any) {
    if (String(err?.message || "").includes("5005") || String(err?.message || "").includes("INVALID_PRICE_LEVELS")) {
      activeLevels = clampLevels(2.8);
      body = buildBody(activeLevels.lots, activeLevels.sl, activeLevels.tp);
      ({ data: ack } = await exnessAccountFetch<{
        operation_id?: string;
        client_request_id?: string;
        status: string;
      }>(
        cfg,
        "POST",
        `/v1/trading/accounts/${cfg.accountId}/positions`,
        body,
        `open-retry-${Date.now()}`
      ));
    } else {
      throw err;
    }
  }

  let confirmed = false;
  if (ack?.operation_id) {
    const opRes = await waitForExnessOperation(cfg, ack.operation_id);
    confirmed = opRes.status === "confirmed";
  }

  let snap: Awaited<ReturnType<typeof getExnessGoldSnapshot>> | null = null;
  let latestPos: any = undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    snap = await getExnessGoldSnapshot(cfg).catch(() => null);
    const matching = (snap?.positions || [])
      .filter((p) => p.symbol === symbol && p.side === params.side)
      .sort((a, b) => b.openTime - a.openTime);
    latestPos = matching[0];
    if (latestPos) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  const opNum = Number(ack?.operation_id || 0);

  return {
    success: true,
    ticket: latestPos?.positionId || (Number.isFinite(opNum) ? opNum : 0),
    deal: Number.isFinite(opNum) ? opNum : 0,
    lots: latestPos?.lots || activeLevels.lots,
    price: latestPos?.entryPrice || snap?.spot?.mid || 0,
    symbol,
    sl: activeLevels.sl,
    tp: activeLevels.tp,
    confirmed: Boolean(latestPos) || confirmed,
  };
}

export async function amendExnessGoldSLTP(
  cfg: StoredGoldExnessConfig,
  positionId: number,
  stopLoss?: number,
  takeProfit?: number
) {
  const { data: snap } = await exnessAccountFetch<{
    orders?: Array<{
      order_id: string;
      position_id?: string;
      order_type: string;
      state: string;
    }>;
  }>(cfg, "GET", `/v1/trading/accounts/${cfg.accountId}/snapshot`);

  const existingSltp = (snap.orders || []).find(
    (o) =>
      o.order_type === "sltp" &&
      String(o.position_id) === String(positionId) &&
      (o.state === "placed" || o.state === "pending_new")
  );

  if (existingSltp) {
    const patchBody: Record<string, any> = {};
    if (stopLoss && Number.isFinite(stopLoss)) patchBody.stop_loss_price = stopLoss.toFixed(2);
    if (takeProfit && Number.isFinite(takeProfit)) patchBody.take_profit_price = takeProfit.toFixed(2);
    try {
      const { data: ack } = await exnessAccountFetch<{ operation_id?: string }>(
        cfg,
        "PATCH",
        `/v1/trading/accounts/${cfg.accountId}/orders/${existingSltp.order_id}`,
        patchBody,
        `amend-${positionId}-${Date.now()}`
      );
      if (ack?.operation_id) await waitForExnessOperation(cfg, ack.operation_id);
      return { success: true, orderId: existingSltp.order_id };
    } catch {
      // Order may have transitioned state mid-flight; fall through to POST /orders
    }
  }

  const newBody: Record<string, any> = {
    position_id: String(positionId),
    type: "sltp",
  };
  if (stopLoss && Number.isFinite(stopLoss)) newBody.stop_loss_price = stopLoss.toFixed(2);
  if (takeProfit && Number.isFinite(takeProfit)) newBody.take_profit_price = takeProfit.toFixed(2);

  const { data: ack } = await exnessAccountFetch<{ operation_id?: string }>(
    cfg,
    "POST",
    `/v1/trading/accounts/${cfg.accountId}/orders`,
    newBody,
    `sltp-${positionId}-${Date.now()}`
  );
  if (ack?.operation_id) await waitForExnessOperation(cfg, ack.operation_id);
  return { success: true };
}

export async function closeExnessGoldPosition(
  cfg: StoredGoldExnessConfig,
  positionId: number,
  pct = 100
) {
  if (!Number.isFinite(positionId) || positionId <= 0) {
    throw new Error(`Invalid Exness positionId: ${positionId}`);
  }
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
    throw new Error(`Invalid Exness close percentage: ${pct}`);
  }
  let volumeParam = "";
  if (pct < 100) {
    const snap = await getExnessGoldSnapshot(cfg);
    const pos = snap.positions.find((p) => Number(p.positionId) === Number(positionId));
    if (pos && pos.lots > 0.01) {
      const closeLots = Math.max(0.01, Number(((pos.lots * pct) / 100).toFixed(2)));
      if (closeLots < pos.lots) {
        volumeParam = `?volume=${encodeURIComponent(closeLots.toFixed(2))}`;
      }
    }
  }

  const { data: ack } = await exnessAccountFetch<{ operation_id?: string }>(
    cfg,
    "DELETE",
    `/v1/trading/accounts/${cfg.accountId}/positions/${positionId}${volumeParam}`,
    undefined,
    `close-${positionId}-${Date.now()}`
  );
  if (ack?.operation_id) {
    await waitForExnessOperation(cfg, ack.operation_id);
  }
  return { success: true, positionId, pct };
}

export async function getExnessGoldTrades(cfg: StoredGoldExnessConfig, days = 14) {
  try {
    const toDate = new Date();
    const fromDate = new Date(toDate.getTime() - days * 24 * 60 * 60 * 1000);
    const qs = `?from=${encodeURIComponent(fromDate.toISOString())}&to=${encodeURIComponent(toDate.toISOString())}&limit=200`;
    const { data } = await exnessAccountFetch<{
      items?: Array<{
        event_time?: string;
        deal: {
          deal_id: string;
          order_id?: string;
          position_id?: string;
          type: string;
          direction?: string;
          instrument?: string;
          volume?: string;
          price?: string;
          profit?: { amount?: string; currency?: string };
          create_time: string;
          commission?: string;
        };
      }>;
    }>(cfg, "GET", `/v1/history/accounts/${cfg.accountId}/deals${qs}`);

    const items = data?.items || [];
    const openByPosition = new Map<
      string,
      { price: number; time: number; side: "BUY" | "SELL" }
    >();
    for (const item of items) {
      const d = item.deal;
      if (d?.type === "open" && d.position_id) {
        const openPrice = Number(d.price || 0);
        const openTime = Date.parse(d.create_time || item.event_time || "") || 0;
        openByPosition.set(String(d.position_id), {
          price: Number.isFinite(openPrice) ? openPrice : 0,
          time: openTime,
          side: d.direction === "buy" ? "BUY" : "SELL",
        });
      }
    }

    return items
      .filter((item) => item.deal?.type === "close")
      .map((item) => {
        const d = item.deal;
        const closeTime = Date.parse(d.create_time || item.event_time || "") || Date.now();
        const exitPrice = Number(d.price || 0);
        const lots = Number(d.volume || 0);
        const grossProfit = Number(d.profit?.amount || 0);
        const commission = Math.abs(Number(d.commission || 0));
        const netPnl = grossProfit - commission;
        const openInfo = d.position_id ? openByPosition.get(String(d.position_id)) : undefined;
        // On a close deal, Exness `direction` is the closing leg (opposite of the original position),
        // so prefer the matched open deal's side and fall back to inverting the close direction.
        const side: "BUY" | "SELL" =
          openInfo?.side ?? (d.direction === "buy" ? "SELL" : "BUY");
        const entryPrice = openInfo && openInfo.price > 0 ? openInfo.price : exitPrice;
        const entryTime = openInfo && openInfo.time > 0 ? openInfo.time : closeTime;

        return {
          dealId: `ex_${d.deal_id}`,
          ticket: Number(d.deal_id) || 0,
          positionId: Number(d.position_id || 0),
          symbol: d.instrument || cfg.symbol || "XAUUSD",
          side,
          lots,
          volume: lots,
          entryPrice,
          exitPrice,
          executionPrice: exitPrice,
          price: exitPrice,
          profit: grossProfit,
          netPnl,
          commission,
          swap: 0,
          entryTime,
          timestamp: closeTime,
          time: closeTime,
          type: d.type,
        };
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  } catch (err: any) {
    // A silent empty history would zero the daily-loss circuit breaker — log it.
    console.error("[Exness] Trade history fetch failed:", err?.message || err);
    return [];
  }
}

export { encryptSecret };
