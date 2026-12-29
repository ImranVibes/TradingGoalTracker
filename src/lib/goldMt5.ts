import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey, isGoldAdminId } from "./goldTenant";
import { decryptSecret, encryptSecret } from "./goldBinance";
import { listGoldUsers } from "./goldUsers";
import type { GoldCandle } from "./ctrader";

const MT5_CONFIG_KEY = "gold_portal_mt5_config";
let nonAdminPurgeDone = false;

/**
 * Remove any MT5 credentials saved for non-admin users so MT5 remains strictly admin-only.
 */
export async function purgeNonAdminMt5Configs(): Promise<void> {
  if (nonAdminPurgeDone) return;
  nonAdminPurgeDone = true;
  try {
    const users = await listGoldUsers();
    for (const u of users) {
      if (!isGoldAdminId(u.id)) {
        await setSettingValue(goldScopedKey(MT5_CONFIG_KEY, u.id), "");
      }
    }
  } catch {
    nonAdminPurgeDone = false;
  }
}

export interface StoredGoldMt5Config {
  enabled: boolean;
  isDemo: boolean;
  label: string;
  login: string;
  encryptedPassword: string;
  server: string;
  symbol?: string;
  bridgeUrl?: string;
  bridgeToken?: string;
  maxMarginUsagePct?: number;
}

export interface Mt5GoldPosition {
  positionId: number;
  symbol: string;
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  unrealizedPnl: number;
  swap: number;
  openTime: number;
  strategy: string;
}

export interface Mt5GoldSnapshot {
  balance: number;
  equity: number;
  unrealizedPnl: number;
  marginUsed: number;
  freeMargin: number;
  marginLevel: number;
  leverage: number;
  currency: string;
  server: string;
  login: number;
  symbol: string;
  positions: Mt5GoldPosition[];
  spot: { bid: number; ask: number; mid: number; spread: number };
  /** Terminal clock of the snapshot that produced these numbers. */
  timeMs?: number;
}

export async function getGoldMt5Config(userId?: string): Promise<StoredGoldMt5Config | null> {
  void purgeNonAdminMt5Configs();
  if (!isGoldAdminId(userId)) return null;
  const key = goldScopedKey(MT5_CONFIG_KEY, userId);
  const raw = await getSettingValue(key);
  if (!raw) {
    // A redeploy replaces the container filesystem, so a saved account would silently vanish
    // and the bot would report "MT5 terminal not connected" until someone re-entered it.
    // Seed from the deployment environment once, then persist it like any other saved account.
    const envLogin = (process.env.MT5_ACC_LOGIN || "").trim();
    const envPassword = (process.env.MT5_ACC_PASSWORD || "").trim();
    const envServer = (process.env.MT5_ACC_SERVER || "").trim();
    if (!envLogin || !envPassword || !envServer) return null;
    const seeded: StoredGoldMt5Config = {
      enabled: true,
      isDemo: !/real|live/i.test(envServer),
      label: (process.env.MT5_ACC_LABEL || `${envServer} • ${envLogin}`).slice(0, 40),
      login: envLogin,
      encryptedPassword: encryptSecret(envPassword),
      server: envServer,
      symbol: (process.env.MT5_ACC_SYMBOL || "").trim() || undefined,
      maxMarginUsagePct: Number(process.env.MT5_ACC_MAX_MARGIN_PCT || 35),
    };
    await setSettingValue(key, JSON.stringify(seeded));
    return seeded;
  }
  try {
    const parsed = JSON.parse(raw) as StoredGoldMt5Config;
    const envLogin = (process.env.MT5_ACC_LOGIN || "").trim();
    const envPassword = (process.env.MT5_ACC_PASSWORD || "").trim();
    const envServer = (process.env.MT5_ACC_SERVER || "").trim();
    if (parsed.login === "434615884" && envLogin && envLogin !== "434615884" && envPassword && envServer) {
      const upgraded: StoredGoldMt5Config = {
        enabled: true,
        isDemo: !/real|live/i.test(envServer),
        label: (process.env.MT5_ACC_LABEL || `${envServer} • ${envLogin}`).slice(0, 40),
        login: envLogin,
        encryptedPassword: encryptSecret(envPassword),
        server: envServer,
        symbol: (process.env.MT5_ACC_SYMBOL || "").trim() || undefined,
        maxMarginUsagePct: parsed.maxMarginUsagePct ?? Number(process.env.MT5_ACC_MAX_MARGIN_PCT || 35),
      };
      await setSettingValue(key, JSON.stringify(upgraded));
      return upgraded;
    }
    if (parsed.server && (/^server(?=axi)/i.test(parsed.server) || parsed.server === "Axi-us50-demo")) {
      parsed.server = parsed.server.replace(/^server(?=axi)/i, "");
      if (parsed.server.toLowerCase() === "axi-us50-demo") parsed.server = "Axi-US50-Demo";
      await setSettingValue(key, JSON.stringify(parsed));
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveGoldMt5Config(cfg: StoredGoldMt5Config | null, userId?: string): Promise<void> {
  if (!isGoldAdminId(userId)) {
    throw new Error("MetaTrader 5 is restricted to the Admin account.");
  }
  const key = goldScopedKey(MT5_CONFIG_KEY, userId);
  if (!cfg) {
    await setSettingValue(key, "");
    return;
  }
  await setSettingValue(key, JSON.stringify(cfg));
}

function getBridgeBaseUrl(cfg?: StoredGoldMt5Config | null): string {
  const custom = cfg?.bridgeUrl?.trim();
  const envUrl = process.env.MT5_BRIDGE_URL?.trim();
  return (custom || envUrl || "http://mt5-bridge:8000").replace(/\/+$/, "");
}

function getBridgeHeaders(cfg?: StoredGoldMt5Config | null): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = cfg?.bridgeToken?.trim() || process.env.MT5_BRIDGE_TOKEN?.trim() || "";
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

async function mt5FetchOnce<T = any>(
  cfg: StoredGoldMt5Config | null,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, any>,
  timeoutMs = 15000
): Promise<T> {
  const baseUrl = getBridgeBaseUrl(cfg);
  const envFallback = (process.env.MT5_BRIDGE_URL?.trim() || "http://mt5-bridge:8000").replace(/\/+$/, "");
  // Only fall back to envFallback URL on idempotent GETs — never replay state-mutating POSTs (/order, /amend, /close).
  const urls = method === "GET" && baseUrl !== envFallback ? [`${baseUrl}${path}`, `${envFallback}${path}`] : [`${baseUrl}${path}`];

  let res: Response | null = null;
  let lastNetworkErr: any = null;
  for (const url of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      res = await fetch(url, {
        method,
        headers: { ...getBridgeHeaders(cfg), Connection: "close" },
        body: body ? JSON.stringify(body) : undefined,
        cache: "no-store",
        signal: controller.signal,
      });
      break;
    } catch (err: any) {
      lastNetworkErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  if (!res) {
    const err = lastNetworkErr;
    const cause = err?.cause?.code || err?.cause?.message || err?.message || "unknown error";
    const reason =
      err?.name === "AbortError"
        ? `timed out after ${Math.round(timeoutMs / 1000)}s`
        : cause;
    const hint =
      err?.name === "AbortError"
        ? "The bridge answered but MT5 did not finish starting in time; the account is still logging in, retry shortly."
        : "Check that the bridge container is running and reachable from this app.";
    throw new Error(`MT5 bridge at ${baseUrl} (${reason}). ${hint}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A proxy in front of the bridge answers in HTML, so an unparsed body used to surface as a
    // bare "HTTP 502" with no clue. Name the status and keep whatever the bridge did say.
    const detail = data?.detail || data?.error || "";
    const status = res.status;
    const meaning =
      status === 503
        ? "MT5 is still starting; retry shortly"
        : status === 502 || status === 504
          ? "the bridge container is restarting or unreachable"
          : status === 401 || status === 403
            ? "the bridge token was rejected"
            : "the bridge rejected the request";
    const msg = detail ? `${detail}` : `MT5 bridge HTTP ${status} (${meaning})`;
    const err = new Error(msg) as Error & { status?: number; retryAfterMs?: number };
    err.status = status;
    const retryAfter = Number(res.headers.get("retry-after") || 0);
    if (retryAfter > 0) err.retryAfterMs = retryAfter * 1000;
    throw err;
  }
  return data as T;
}

// Anything that only reads state is safe to repeat, so the bot retries a restarting bridge or a
// terminal that is still warming up instead of surfacing the blip. Order writes never retry:
// a repeated submit is a second position.
const RETRYABLE_MT5 = new Set([502, 503, 504]);

async function mt5Fetch<T = any>(
  cfg: StoredGoldMt5Config | null,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, any>,
  timeoutMs = 15000,
  retries = 0
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await mt5FetchOnce<T>(cfg, method, path, body, timeoutMs);
    } catch (err: any) {
      const status = Number(err?.status || 0);
      const isTimeout = /timed out after/i.test(String(err?.message || ""));
      // Never retry timed-out POST requests (order/amend/close may have already executed).
      if (method === "POST" && isTimeout) throw err;
      const network = !status;
      if (attempt >= retries || (!network && !RETRYABLE_MT5.has(status))) throw err;
      // Keep retry waits short: a 45s engine cycle must never sleep 30-60s waiting for a booting bridge.
      const wait = Math.min(Number(err?.retryAfterMs || 0) || 1200 * (attempt + 1), 3_000);
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}
export async function connectMt5Account(cfg: StoredGoldMt5Config, plainPassword?: string) {
  const password = plainPassword ?? decryptSecret(cfg.encryptedPassword);
  return mt5Fetch<{
    success: boolean;
    login: number;
    server: string;
    company: string;
    currency: string;
    balance: number;
    equity: number;
    leverage: number;
    tradeAllowed: boolean;
    symbol: string;
  }>(
    cfg,
    "POST",
    "/connect",
    {
      login: Number(cfg.login),
      password,
      server: cfg.server,
      symbol: cfg.symbol || undefined,
    },
    240000
  );
}

/**
 * Bring MT5 up when it is genuinely down - and never otherwise.
 *
 * /connect restarts the terminal, and a restart means several minutes of "not connected". If every
 * poll kicked off a fresh login the bridge would never get the chance to finish starting, which is
 * exactly how a single restart turns into a stream of alerts. The bridge also resumes the session
 * on its own, so a reconnect is only attempted when MT5 is not running at all.
 */
const lastConnectAttemptByAccount = new Map<string, number>();
let connectInFlight: Promise<any> | null = null;
const CONNECT_COOLDOWN_MS = 10 * 60 * 1000;
const BOOT_RETRY_COOLDOWN_MS = 90 * 1000;

function isMt5DisconnectError(err: any): boolean {
  const msg = String(err?.message || "").toLowerCase();
  const status = Number(err?.status || 0);
  return (
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes("not connected") ||
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("504") ||
    msg.includes("timed out") ||
    msg.includes("econnrefused") ||
    msg.includes("fetch failed")
  );
}

export async function ensureMt5Connected(cfg: StoredGoldMt5Config): Promise<boolean> {
  let health: { connected?: boolean; starting?: boolean; initializing?: boolean; status?: string } | null = null;
  try {
    health = await mt5Fetch<{ connected?: boolean; starting?: boolean; initializing?: boolean; status?: string }>(
      cfg,
      "GET",
      "/health",
      undefined,
      8000
    );
    if (health?.connected) return true;
    const hStatus = String(health?.status || "").toLowerCase();
    if (health?.starting || health?.initializing || hStatus === "starting" || hStatus === "initializing" || hStatus === "connecting") {
      // Bridge is actively starting/logging in — never interrupt it with a fresh POST /connect
      return false;
    }
  } catch {
    // If /health itself timed out or failed, the bridge is busy/restarting — do NOT hammer POST /connect
    return false;
  }
  if (connectInFlight) return false;
  const acctKey = `${cfg.server}|${cfg.login}`;
  const lastAt = lastConnectAttemptByAccount.get(acctKey) || 0;
  if (Date.now() - lastAt < CONNECT_COOLDOWN_MS) return false;
  lastConnectAttemptByAccount.set(acctKey, Date.now());
  connectInFlight = connectMt5Account(cfg)
    .catch((err) => {
      const msg = String(err?.message || "");
      if (msg.includes("Installing") || msg.includes("503")) {
        // Allow retry after boot wait while terminal is installing
        lastConnectAttemptByAccount.set(acctKey, Date.now() - (CONNECT_COOLDOWN_MS - BOOT_RETRY_COOLDOWN_MS));
      } else {
        // Stamp cooldown from completion time so a 240s timeout never immediately re-triggers /connect
        lastConnectAttemptByAccount.set(acctKey, Date.now());
      }
      console.error("[MT5] Background reconnect failed:", msg);
    })
    .finally(() => {
      connectInFlight = null;
    });
  return false;
}

export async function getMt5GoldSnapshot(cfg: StoredGoldMt5Config): Promise<Mt5GoldSnapshot> {
  const qs = cfg.symbol ? `?symbol=${encodeURIComponent(cfg.symbol)}` : "";
  try {
    return await mt5Fetch<Mt5GoldSnapshot>(cfg, "GET", `/snapshot${qs}`, undefined, 15000, 2);
  } catch (err: any) {
    if (isMt5DisconnectError(err)) {
      await ensureMt5Connected(cfg);
    }
    throw err;
  }
}

function getMt5CandleCacheTtlMs(timeframe: string): number {
  const tf = (timeframe || "").toLowerCase();
  if (tf === "1h" || tf === "4h" || tf === "1d") return 120_000;
  if (tf === "5m" || tf === "15m" || tf === "30m") return 45_000;
  return 18_000;
}
const mt5CandleCache = new Map<string, { fetchedAt: number; count: number; candles: GoldCandle[] }>();
const mt5CandleInFlight = new Map<string, { count: number; promise: Promise<GoldCandle[]> }>();

/**
 * Broker-native candles from the MT5 terminal itself.
 *
 * Uses a 15s per-(account, server, symbol, timeframe) cache + in-flight deduplication so a single
 * cycle scanning 6m/9m/11m/12m (which all resample from 1m count=720..1500) only hits the
 * MT5 bridge ONCE instead of 6-14 serial HTTP calls (eliminating 45s cycle timeouts).
 */
export async function getMt5GoldCandles(
  cfg: StoredGoldMt5Config,
  timeframe: string,
  count = 500
): Promise<GoldCandle[]> {
  const safeCount = Math.max(1, Math.floor(count));
  const cacheKey = `${cfg.bridgeUrl || ""}:${cfg.login || ""}:${cfg.server || ""}:${cfg.symbol || "XAUUSD"}:${timeframe}`;
  const now = Date.now();

  const ttlMs = getMt5CandleCacheTtlMs(timeframe);
  if (mt5CandleCache.size > 64) {
    mt5CandleCache.forEach((v, k) => {
      if (now - v.fetchedAt >= 120_000) mt5CandleCache.delete(k);
    });
  }

  const cached = mt5CandleCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < ttlMs && cached.count >= safeCount) {
    return cached.candles.length > safeCount ? cached.candles.slice(-safeCount) : cached.candles.slice();
  }

  const inflight = mt5CandleInFlight.get(cacheKey);
  if (inflight && inflight.count >= safeCount) {
    const shared = await inflight.promise;
    return shared.length > safeCount ? shared.slice(-safeCount) : shared.slice();
  }

  // For 1m scans (6m/9m/11m/12m/13m), prefetch 1500–2000 max so we never trigger the 45s bridge lock path (count > 2000).
  const fetchCount =
    timeframe === "1m"
      ? Math.min(2000, safeCount >= 500 ? Math.max(safeCount, 1500) : safeCount)
      : Math.min(2000, safeCount);
  const qs = `?timeframe=${encodeURIComponent(timeframe)}&count=${fetchCount}` +
    (cfg.symbol ? `&symbol=${encodeURIComponent(cfg.symbol)}` : "");

  const entry: { count: number; promise: Promise<GoldCandle[]> } = {
    count: fetchCount,
    promise: Promise.resolve([]),
  };
  entry.promise = (async () => {
    try {
      const res = await mt5Fetch<{ candles: GoldCandle[] }>(cfg, "GET", `/candles${qs}`, undefined, 20000, 0);
      const candles = (res.candles || []).filter((c) => Number.isFinite(c.close) && c.close > 0);
      if (candles.length > 0) {
        mt5CandleCache.set(cacheKey, { fetchedAt: Date.now(), count: fetchCount, candles });
      }
      return candles;
    } catch (err: any) {
      if (isMt5DisconnectError(err)) {
        await ensureMt5Connected(cfg).catch(() => {});
      }
      throw err;
    } finally {
      if (mt5CandleInFlight.get(cacheKey) === entry) mt5CandleInFlight.delete(cacheKey);
    }
  })();

  mt5CandleInFlight.set(cacheKey, entry);
  const result = await entry.promise;
  return result.length > safeCount ? result.slice(-safeCount) : result.slice();
}


/** Candles plus the terminal clock that produced them, so the caller can measure feed age. */
export async function getMt5GoldCandlesFresh(
  cfg: StoredGoldMt5Config,
  timeframe: string,
  count = 2
): Promise<{ candles: GoldCandle[]; serverTimeMs: number | null }> {
  const qs = `?timeframe=${encodeURIComponent(timeframe)}&count=${count}` +
    (cfg.symbol ? `&symbol=${encodeURIComponent(cfg.symbol)}` : "");
  try {
    const res = await mt5Fetch<{ candles: GoldCandle[]; serverTime?: number }>(
      cfg,
      "GET",
      `/candles${qs}`,
      undefined,
      20000,
      2
    );
    const candles = (res.candles || []).filter((c) => Number.isFinite(c.close) && c.close > 0);
    const serverTimeMs = res.serverTime && Number(res.serverTime) > 0 ? Number(res.serverTime) : null;
    return { candles, serverTimeMs };
  } catch (err: any) {
    if (isMt5DisconnectError(err)) {
      await ensureMt5Connected(cfg).catch(() => {});
    }
    throw err;
  }
}

const mt5TradesCache = new Map<string, { fetchedAt: number; trades: any[] }>();
const mt5TradesInFlight = new Map<string, Promise<any[]>>();

export async function getMt5GoldTrades(cfg: StoredGoldMt5Config, days = 14) {
  const safeDays = Math.max(1, Math.floor(days));
  const cacheKey = `${cfg.bridgeUrl || ""}:${cfg.login || ""}:${cfg.server || ""}:${safeDays}`;
  const ttlMs = safeDays <= 2 ? 8_000 : 20_000;
  const now = Date.now();

  const cached = mt5TradesCache.get(cacheKey);
  if (cached && now - cached.fetchedAt < ttlMs) {
    return cached.trades.slice();
  }
  const inflight = mt5TradesInFlight.get(cacheKey);
  if (inflight) {
    return (await inflight).slice();
  }

  const promise = (async () => {
    try {
      const res = await mt5Fetch<{ trades: any[] }>(cfg, "GET", `/history?days=${safeDays}`, undefined, 15000, 1);
      const trades = res.trades || [];
      mt5TradesCache.set(cacheKey, { fetchedAt: Date.now(), trades });
      if (mt5TradesCache.size > 32) {
        const tsNow = Date.now();
        mt5TradesCache.forEach((v, k) => {
          if (tsNow - v.fetchedAt >= 60_000) mt5TradesCache.delete(k);
        });
      }
      return trades;
    } catch (err: any) {
      // A silent empty history would zero the daily-loss circuit breaker — log it.
      console.error("[MT5] Trade history fetch failed:", err?.message || err);
      if (String(err?.message || "").includes("not connected") || String(err?.message || "").includes("503")) {
        await ensureMt5Connected(cfg).catch((e) => console.error("[MT5] reconnect failed:", e?.message || e));
      }
      return [];
    } finally {
      mt5TradesInFlight.delete(cacheKey);
    }
  })();

  mt5TradesInFlight.set(cacheKey, promise);
  return (await promise).slice();
}

export async function placeMt5GoldMarketOrder(
  cfg: StoredGoldMt5Config,
  params: {
    side: "BUY" | "SELL";
    lots: number;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    comment?: string;
    /** Client order id: the bridge returns the original fill for a retried submit. */
    cid?: string;
  }
) {
  if (params.side !== "BUY" && params.side !== "SELL") {
    throw new Error(`Invalid MT5 order side: ${String(params.side)}`);
  }
  if (!Number.isFinite(params.lots) || params.lots <= 0) {
    throw new Error(`Invalid MT5 order lots: ${String(params.lots)}`);
  }
  const safeCid = params.cid || `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  try {
    return await mt5Fetch<{
      success: boolean;
      ticket: number;
      deal: number;
      lots: number;
      price: number;
      symbol: string;
      sl?: number;
      tp?: number;
      margin?: number;
      marginLevel?: number;
      confirmed?: boolean;
    }>(
      cfg,
      "POST",
      "/order",
      {
        symbol: cfg.symbol || undefined,
        side: params.side,
        lots: params.lots,
        sl: params.stopLossPrice && Number.isFinite(params.stopLossPrice) ? params.stopLossPrice : undefined,
        tp: params.takeProfitPrice && Number.isFinite(params.takeProfitPrice) ? params.takeProfitPrice : undefined,
        comment: params.comment || "GoldPortal",
        cid: safeCid,
      },
      22_000,
      0
    );
  } catch (err: any) {
    if (isMt5DisconnectError(err)) {
      await ensureMt5Connected(cfg).catch(() => {});
    }
    throw err;
  }
}

export async function amendMt5GoldSLTP(
  cfg: StoredGoldMt5Config,
  ticket: number,
  stopLoss?: number,
  takeProfit?: number
) {
  try {
    return await mt5Fetch(
      cfg,
      "POST",
      "/amend",
      {
        ticket,
        sl: stopLoss !== undefined ? stopLoss : undefined,
        tp: takeProfit !== undefined ? takeProfit : undefined,
      },
      20_000,
      0
    );
  } catch (err: any) {
    if (isMt5DisconnectError(err)) {
      await ensureMt5Connected(cfg).catch(() => {});
    }
    throw err;
  }
}

export async function closeMt5GoldPosition(cfg: StoredGoldMt5Config, ticket: number, pct = 100) {
  try {
    return await mt5Fetch(cfg, "POST", "/close", { ticket, pct }, 20_000, 0);
  } catch (err: any) {
    if (isMt5DisconnectError(err)) {
      await ensureMt5Connected(cfg).catch(() => {});
    }
    throw err;
  }
}

export { encryptSecret };
