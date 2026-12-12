if (typeof process !== "undefined" && process.env) {
  process.env.WS_NO_BUFFER_UTIL = "1";
  process.env.WS_NO_UTF_8_VALIDATE = "1";
}
import WebSocket from "ws";

export const DEFAULT_DERIV_APP_ID = "1089";
export const DERIV_OPTIONS_REST_BASE = "https://api.derivws.com/trading/v1/options";
export const DERIV_OPTIONS_PUBLIC_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
/**
 * Path prefix of Deriv's authenticated Options socket (the URL returned by the /otp endpoint).
 *
 * The legacy API (wss://ws.derivws.com/websockets/v3) is gone: that host now answers every
 * upgrade request with a Cloudflare 520 ("<none>"), so it can no longer be used as a fallback
 * or for legacy non-pat_ tokens.
 */
export const DERIV_OPTIONS_WS_PATH = "/trading/v1/options/ws/";

export interface DerivMarketSymbol {
  symbol: string;
  label: string;
  category: "Synthetic" | "Forex" | "Crypto" | "Commodities";
  market: string;
  submarket?: string;
  pip?: number;
  isOpen?: boolean;
  defaultPayoutPct: number;
}

export const FALLBACK_DERIV_SYMBOLS: DerivMarketSymbol[] = [
  { symbol: "R_100", label: "Volatility 100 Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "R_75", label: "Volatility 75 Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "R_50", label: "Volatility 50 Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "R_25", label: "Volatility 25 Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "R_10", label: "Volatility 10 Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "1HZ100V", label: "Volatility 100 (1s) Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "1HZ75V", label: "Volatility 75 (1s) Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "1HZ10V", label: "Volatility 10 (1s) Index", category: "Synthetic", market: "synthetic_index", defaultPayoutPct: 95, isOpen: true },
  { symbol: "frxEURUSD", label: "EUR / USD", category: "Forex", market: "forex", defaultPayoutPct: 86, isOpen: true },
  { symbol: "frxGBPUSD", label: "GBP / USD", category: "Forex", market: "forex", defaultPayoutPct: 86, isOpen: true },
  { symbol: "frxUSDJPY", label: "USD / JPY", category: "Forex", market: "forex", defaultPayoutPct: 86, isOpen: true },
  { symbol: "frxXAUUSD", label: "Gold / USD", category: "Commodities", market: "commodities", defaultPayoutPct: 85, isOpen: true },
  { symbol: "cryBTCUSD", label: "Bitcoin / USD", category: "Crypto", market: "cryptocurrency", defaultPayoutPct: 85, isOpen: true },
  { symbol: "cryETHUSD", label: "Ethereum / USD", category: "Crypto", market: "cryptocurrency", defaultPayoutPct: 85, isOpen: true },
];

/**
 * Build an Error that keeps Deriv's machine-readable error code, so callers can branch on
 * codes (InputValidationFailed, TradingDisabled, ContractBuyValidationError, ...) instead of
 * matching brittle human-readable message text.
 */
function derivError(err: any, fallback: string): Error {
  if (!err) return new Error(fallback);
  const base = err.message || err.error?.message || fallback;
  const code = err.code || err.error?.code;
  const e = new Error(base) as Error & { derivCode?: string; derivDetails?: unknown };
  if (code) e.derivCode = String(code);
  if (err.details) e.derivDetails = err.details;
  return e;
}

export const DERIV_SYMBOLS = FALLBACK_DERIV_SYMBOLS;

export interface DerivCandle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface DerivAccountInfo {
  loginid: string;
  balance: number;
  currency: string;
  isVirtual: boolean;
  fullname?: string;
  email?: string;
}

export interface DerivBuyResult {
  contractId: number;
  transactionId: number;
  buyPrice: number;
  payout: number;
  startTime: number;
  expiryTime: number;
  durationMinutes?: number;
  entrySpot?: number;
  longcode?: string;
}

// Cache per-symbol Rise/Fall support & minimum duration in minutes
const symbolMinDurationCache = new Map<string, number>();

/**
 * Rise/Fall availability by symbol.
 * - supported: true  -> CALL/PUT intraday contracts exist
 * - supported: false -> Deriv confirmed the symbol has no intraday CALL/PUT
 * - error            -> the lookup itself FAILED (network/API). This is NOT "not offered";
 *                       callers must not pause the symbol on it.
 */
export interface DerivRiseFallSupport {
  supported: boolean;
  minMinutes: number;
  maxMinutes: number;
  error?: string;
}

const symbolRiseFallSupportCache = new Map<
  string,
  { supported: boolean; minMinutes: number; maxMinutes: number; error?: string; cachedAt: number }
>();

/**
 * Symbols that are structurally never tradable as intraday Rise/Fall binaries.
 * Anything else is resolved live from Deriv's contracts_for.
 */
export function isStructurallyNonBinarySymbol(symbol: string): boolean {
  // Boom/Crash only offer Multipliers/Turbos. Range Break (RB*) also lists multipliers only.
  if (/^(BOOM|CRASH|RB\d+)/i.test(symbol)) return true;
  // Crypto pairs only offer Multipliers on Deriv.
  if (/^cry/i.test(symbol)) return true;
  return false;
}

export type DerivMarketClass = "forex" | "commodities" | "crypto" | "indices" | "synthetics";

/**
 * One classification used by scoping, session gating and stake floors. Deriv encodes
 * the market in the symbol prefix; world indices (WLD*, R_*) are OTC indices, not
 * commodities, and mis-bucketing them put them on the wrong side of the forex filter.
 */
export function classifyDerivSymbol(symbol: string): DerivMarketClass {
  const s = (symbol || "").trim();
  if (/^frx/i.test(s)) {
    return /^frx(XAU|XAG|XPT|XPD|BRO|WTI|XNG|OIL|COPPER)/i.test(s) ? "commodities" : "forex";
  }
  if (/^cry/i.test(s)) return "crypto";
  if (/^(WLD|R_|JD|stpRNG|RB|BOOM|CRASH)/i.test(s)) return "indices";
  return "synthetics";
}

/**
 * Deriv rejects orders under a per-market floor. Live checks on the Options API show that
 * forex, metals AND OTC indices require $0.50, while synthetic indices accept $0.35.
 * Sending $0.35 to an OTC index was rejected with "Please enter a stake amount that's at
 * least 0.50", which is the mid-cycle "cannot execute with that money" failure.
 */
export function getMinStakeUsdForSymbol(symbol: string): number {
  const s = (symbol || "").trim();
  // OTC indices and world indices book at $0.50 even though the market classifier groups
  // them with synthetics; volatility/jump/step indices accept $0.35.
  if (/^(frx|OTC_|WLD)/i.test(s)) return 0.5;
  return 0.35;
}

// Serialize OTP-authenticated Deriv orders across all Next.js route chunks via globalThis
const dg = globalThis as unknown as { __derivOrderQueue?: Promise<void> };
async function withDerivOrderLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = dg.__derivOrderQueue || Promise.resolve();
  let release!: () => void;
  dg.__derivOrderQueue = new Promise<void>((res) => {
    release = res;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

function parseDerivDurationToMinutes(raw: string | undefined, roundUp = true): number | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/^(\d+)([smhd])$/i);
  if (!m) return null;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === "s") return roundUp ? Math.max(1, Math.ceil(val / 60)) : Math.floor(val / 60);
  if (unit === "m") return val;
  if (unit === "h") return val * 60;
  if (unit === "d") return val * 1440;
  return null;
}

export function getCachedDerivRiseFallSupport(symbol: string): DerivRiseFallSupport | null {
  if (isStructurallyNonBinarySymbol(symbol)) {
    return { supported: false, minMinutes: 0, maxMinutes: 0 };
  }
  const cached = symbolRiseFallSupportCache.get(symbol);
  if (!cached) return null;
  // Only cache CONFIRMED answers for long; failures expire fast so we retry rather than
  // pin a symbol as "not offered" because one network call hiccuped.
  // A rate-limited lookup gets a longer breather: retrying it after 30s only re-hit the same
  // limit and logged the same warning on every scan. Other failures still expire fast.
  const rateLimited = !!cached.error && /rate limit/i.test(cached.error);
  const ttl = cached.supported ? 30 * 60_000 : rateLimited ? 120_000 : cached.error ? 30_000 : 5 * 60_000;
  if (Date.now() - cached.cachedAt < ttl) {
    return {
      supported: cached.supported,
      minMinutes: cached.minMinutes,
      maxMinutes: cached.maxMinutes,
      error: cached.error,
    };
  }
  return null;
}

export async function getDerivRiseFallSupport(
  symbol: string,
  forceRefresh = false
): Promise<DerivRiseFallSupport> {
  if (isStructurallyNonBinarySymbol(symbol)) {
    return { supported: false, minMinutes: 0, maxMinutes: 0 };
  }

  if (!forceRefresh) {
    const cached = getCachedDerivRiseFallSupport(symbol);
    if (cached) return cached;
  }

  let lastError = "";
  // 3 attempts with a short backoff: a socket that just reconnected needs a moment before the
  // first frame lands, and one retry was giving up too early ("could not read contract list").
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const data = await publicOptionsRpc<any>({ contracts_for: symbol }, 12000);
      const available: any[] = data?.contracts_for?.available || [];
      if (available.length === 0) {
        // Deriv answered but listed nothing for this symbol -> genuinely unavailable.
        const res = { supported: false, minMinutes: 0, maxMinutes: 0, cachedAt: Date.now() };
        symbolRiseFallSupportCache.set(symbol, res);
        return { supported: false, minMinutes: 0, maxMinutes: 0 };
      }
      // Only intraday Rise/Fall (CALL/PUT) contracts work for 1m-60m binary options;
      // daily-only (1d-365d) and tick contracts cannot be traded on minute timeframes.
      const callPut = available.filter(
        (c) =>
          (c.contract_type === "CALL" || c.contract_type === "PUT") &&
          c.contract_category === "callput" &&
          c.expiry_type !== "tick" &&
          c.expiry_type !== "daily"
      );
      if (callPut.length === 0) {
        const res = { supported: false, minMinutes: 0, maxMinutes: 0, cachedAt: Date.now() };
        symbolRiseFallSupportCache.set(symbol, res);
        return { supported: false, minMinutes: 0, maxMinutes: 0 };
      }
      const mins = callPut
        .map((c) => parseDerivDurationToMinutes(c.min_contract_duration, true))
        .filter((n): n is number => n !== null && n > 0);
      const maxs = callPut
        .map((c) => parseDerivDurationToMinutes(c.max_contract_duration, false))
        .filter((n): n is number => n !== null && n > 0);
      const minMinutes = mins.length > 0 ? Math.min(...mins) : 1;
      const maxMinutes = maxs.length > 0 ? Math.max(...maxs) : 1440;
      symbolMinDurationCache.set(symbol, minMinutes);
      const res = { supported: true, minMinutes, maxMinutes, cachedAt: Date.now() };
      symbolRiseFallSupportCache.set(symbol, res);
      return { supported: true, minMinutes, maxMinutes };
    } catch (err: any) {
      lastError = err?.message || "contracts_for lookup failed";
      // A rate-limited lookup must not be retried in a tight loop — that is what turns one
      // throttled frame into a burst that keeps the whole session throttled.
      if (/rate limit/i.test(lastError)) break;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }

  // The lookup FAILED (timeout / socket error). That is not evidence the symbol is untradable.
  // Report it as an error so callers retry next cycle instead of pausing the symbol for hours.
  symbolRiseFallSupportCache.set(symbol, {
    supported: false,
    minMinutes: 0,
    maxMinutes: 0,
    error: lastError,
    cachedAt: Date.now(),
  });
  return { supported: false, minMinutes: 0, maxMinutes: 0, error: lastError };
}

export interface DerivTradingWindow {
  symbol: string;
  /** UTC day numbers, 0 = Sunday. Empty means every day. */
  tradingDays: number[];
  openMinutes: number;
  closeMinutes: number;
  events: Array<{ descrip?: string; dates?: string }>;
  fetchedAt: number;
}

const DERIV_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseHmsToMinutes(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3]) / 60 : 0);
}

const tradingTimesCache: {
  dateKey: string;
  map: Map<string, DerivTradingWindow>;
  inflight: Promise<Map<string, DerivTradingWindow>> | null;
} = { dateKey: "", map: new Map(), inflight: null };

/**
 * Deriv's real market hours for every symbol, fetched once per UTC day. This is what stops the
 * bot from scanning a market that is closed (OTC indices trade 07:00-20:00 GMT, forex closes at
 * the weekend) and from buying a 15m contract that would expire after the close.
 */
export async function getDerivTradingTimes(
  dateKey = new Date().toISOString().slice(0, 10)
): Promise<Map<string, DerivTradingWindow>> {
  if (tradingTimesCache.dateKey === dateKey && tradingTimesCache.map.size > 0) {
    return tradingTimesCache.map;
  }
  if (tradingTimesCache.inflight) return tradingTimesCache.inflight;

  const load = (async () => {
    const map = new Map<string, DerivTradingWindow>();
    try {
      const data = await publicOptionsRpc<any>({ trading_times: dateKey }, 15000);
      const markets = data?.trading_times?.markets || [];
      for (const market of markets) {
        for (const submarket of market.submarkets || []) {
          for (const s of submarket.symbols || []) {
            const sym = String(s?.underlying_symbol || "").trim();
            if (!sym) continue;
            const openMinutes = parseHmsToMinutes((s?.times?.open || [])[0]);
            const closeMinutes = parseHmsToMinutes((s?.times?.close || [])[0]);
            if (openMinutes === null || closeMinutes === null) continue;
            const days = (s?.trading_days || [])
              .map((d: string) => DERIV_DAY_NAMES.indexOf(String(d).slice(0, 3)))
              .filter((d: number) => d >= 0);
            map.set(sym, {
              symbol: sym,
              tradingDays: days,
              openMinutes,
              closeMinutes,
              events: Array.isArray(s?.events) ? s.events : [],
              fetchedAt: Date.now(),
            });
          }
        }
      }
    } catch {
      // Unknown hours must not block trading: callers treat a missing window as 24/7.
    }
    tradingTimesCache.dateKey = dateKey;
    tradingTimesCache.map = map;
    return map;
  })();

  tradingTimesCache.inflight = load;
  try {
    return await load;
  } finally {
    tradingTimesCache.inflight = null;
  }
}

export async function getDerivTradingWindow(symbol: string): Promise<DerivTradingWindow | null> {
  const map = await getDerivTradingTimes();
  return map.get(symbol) || null;
}

/**
 * A Rise/Fall contract may not open in the first 10 minutes of market trading and must expire
 * before Deriv closes the market. Without this the bot sent orders that Deriv rejected with
 * "Trading is not offered for this duration" and then parked the symbol for hours.
 */
export function isWithinDerivTradingWindow(
  win: DerivTradingWindow | null | undefined,
  now = new Date(),
  durationMinutes = 0
): { ok: boolean; reason?: string } {
  if (!win) return { ok: true };
  if (win.tradingDays.length > 0 && !win.tradingDays.includes(now.getUTCDay())) {
    return { ok: false, reason: "Deriv market is closed today" };
  }
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes() + now.getUTCSeconds() / 60;
  const overnight = win.closeMinutes <= win.openMinutes;
  const close = overnight ? win.closeMinutes + 1440 : win.closeMinutes;
  const adjNow = overnight && nowMin < win.openMinutes ? nowMin + 1440 : nowMin;
  if (adjNow < win.openMinutes + 10) {
    return { ok: false, reason: "Deriv does not offer contracts in the first 10 minutes after open" };
  }
  const needed = Math.max(1, Math.ceil(durationMinutes));
  if (adjNow + needed > close) {
    return {
      ok: false,
      reason: `only ${Math.max(0, Math.floor(close - adjNow))} min left before Deriv closes this market`,
    };
  }
  return { ok: true };
}

export interface DerivContractStatus {
  contractId: number;
  isSold: boolean;
  status: "open" | "won" | "lost" | "sold";
  buyPrice: number;
  payout: number;
  sellPrice: number;
  profit: number;
  entrySpot: number;
  currentSpot: number;
  exitSpot?: number;
  dateStart: number;
  dateExpiry: number;
}

const symbolsCache: { items: DerivMarketSymbol[]; fetchedAt: number } = {
  items: [],
  fetchedAt: 0,
};

let lastMeasuredLatencyMs = 0;
export function getLastDerivLatencyMs(): number {
  return lastMeasuredLatencyMs;
}

// ============================================================================
// Persistent Pooled Public WebSocket (wss://api.derivws.com/trading/v1/options/ws/public)
// Avoids Cloudflare 520 rate-limits by multiplexing all chart/symbol requests over ONE socket.
// ============================================================================
interface PendingReq {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  sentAt: number;
}

const poolState: {
  ws: WebSocket | null;
  connecting: Promise<WebSocket> | null;
  nextReqId: number;
  pending: Map<number, PendingReq>;
  heartbeat: ReturnType<typeof setInterval> | null;
  lastPongAt: number;
  connectedAt: number;
  reconnects: number;
  lastError: string;
} = {
  ws: null,
  connecting: null,
  nextReqId: 1,
  pending: new Map(),
  heartbeat: null,
  lastPongAt: 0,
  connectedAt: 0,
  reconnects: 0,
  lastError: "",
};

/** Live health of the shared Deriv market socket, surfaced in the dashboard. */
export function getDerivSocketHealth(): {
  connected: boolean;
  latencyMs: number;
  pendingRequests: number;
  reconnects: number;
  lastError: string;
  connectedForSec: number;
} {
  const connected = Boolean(poolState.ws && poolState.ws.readyState === WebSocket.OPEN);
  return {
    connected,
    latencyMs: lastMeasuredLatencyMs,
    pendingRequests: poolState.pending.size,
    reconnects: poolState.reconnects,
    lastError: poolState.lastError,
    connectedForSec: connected && poolState.connectedAt ? Math.round((Date.now() - poolState.connectedAt) / 1000) : 0,
  };
}

/** Ask the socket for a pong; resolves false when the session is gone. */
async function probePublicSocket(ws: WebSocket, timeoutMs = 4000): Promise<boolean> {
  const before = poolState.lastPongAt;
  try {
    ws.send(JSON.stringify({ ping: 1 }));
  } catch {
    return false;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (poolState.lastPongAt > before) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

function cleanupPublicPool(reason: string) {
  if (poolState.ws) poolState.lastError = reason;
  if (poolState.heartbeat) {
    clearInterval(poolState.heartbeat);
    poolState.heartbeat = null;
  }
  poolState.pending.forEach((p) => {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  });
  poolState.pending.clear();
  if (poolState.ws) {
    try {
      poolState.ws.close();
    } catch {}
    poolState.ws = null;
  }
  poolState.connecting = null;
  poolState.lastPongAt = 0;
}

// The server drops public sessions that go quiet, and a stale socket still reports OPEN locally,
// so every chart request failed with "public WebSocket closed" until something forced a rebuild.
const PUBLIC_IDLE_PROBE_MS = 20000;

async function getPublicOptionsSocket(): Promise<WebSocket> {
  if (poolState.ws && poolState.ws.readyState === WebSocket.OPEN) {
    if (Date.now() - poolState.lastPongAt < PUBLIC_IDLE_PROBE_MS) {
      return poolState.ws;
    }
    if (await probePublicSocket(poolState.ws)) {
      poolState.lastPongAt = Date.now();
      return poolState.ws;
    }
    // Dead session: drop it and reconnect instead of reusing a socket the server already forgot.
    cleanupPublicPool("Deriv public WebSocket went stale");
  }
  // A previous connect attempt can leave a promise that already settled (rejected by a close
  // event); awaiting it again would fail immediately and forever. Only reuse a live attempt.
  if (poolState.connecting) {
    return poolState.connecting;
  }

  poolState.connecting = new Promise<WebSocket>((resolve, reject) => {
    const startedAt = Date.now();
    const ws = new WebSocket(DERIV_OPTIONS_PUBLIC_WS, { perMessageDeflate: false });

    const connTimer = setTimeout(() => {
      try {
        ws.close();
      } catch {}
      poolState.connecting = null;
      reject(new Error("Deriv public WebSocket connection timed out"));
    }, 12000);

    ws.on("open", () => {
      clearTimeout(connTimer);
      lastMeasuredLatencyMs = Math.max(1, Date.now() - startedAt);
      poolState.ws = ws;
      poolState.connecting = null;
      poolState.connectedAt = Date.now();
      poolState.reconnects += 1;
      poolState.lastError = "";

      if (poolState.heartbeat) clearInterval(poolState.heartbeat);
      poolState.heartbeat = setInterval(() => {
        const ws = poolState.ws;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        // A TCP connection can stay "OPEN" long after Deriv stopped answering it. Pinging
        // without checking for a reply was why the dashboard showed a healthy 300ms socket
        // while every chart request timed out: requests queued, nothing came back, and the
        // bot looked alive but could not trade. Any frame counts as proof of life.
        const silentForMs = Date.now() - (poolState.lastPongAt || poolState.connectedAt || 0);
        if (silentForMs > 45_000) {
          cleanupPublicPool(`Deriv public WebSocket silent for ${Math.round(silentForMs / 1000)}s`);
          return;
        }
        try {
          ws.send(JSON.stringify({ ping: 1 }));
        } catch {
          cleanupPublicPool("Deriv public WebSocket send failed");
        }
      }, 15000);

      resolve(ws);
    });

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        // Any frame proves the session is alive; without this the idle probe would kill it.
        poolState.lastPongAt = Date.now();
        if (data.msg_type === "ping" && !data.req_id) return;
        const reqId = Number(data.req_id);
        if (!reqId) return;
        const p = poolState.pending.get(reqId);
        if (!p) return;

        clearTimeout(p.timer);
        poolState.pending.delete(reqId);
        lastMeasuredLatencyMs = Math.max(1, Date.now() - p.sentAt);

        if (data.error) {
          p.reject(derivError(data.error, `Deriv API error: ${data.error.code || "unknown"}`));
        } else {
          p.resolve(data);
        }
      } catch {}
    });

    // Only the socket currently held by the pool may tear it down: a replaced socket fires its
    // close event later, and tearing the pool down then would kill the healthy replacement.
    ws.on("error", (err) => {
      clearTimeout(connTimer);
      const msg = err?.message || "Deriv public WebSocket error";
      if (poolState.ws === ws) cleanupPublicPool(msg);
      reject(new Error(msg));
    });

    ws.on("close", () => {
      clearTimeout(connTimer);
      if (poolState.ws === ws) cleanupPublicPool("Deriv public WebSocket closed");
    });
  });

  return poolState.connecting;
}

const DERIV_METHOD_KEYS = [
  "proposal",
  "buy",
  "ticks_history",
  "ticks",
  "active_symbols",
  "proposal_open_contract",
  "portfolio",
  "balance",
  "contracts_for",
  "sell",
  "cancel",
  "statement",
  "transaction",
];

/**
 * Deriv's Options WebSocket has no "method" field: it resolves the call from a method key in the
 * body ({"proposal": 1, ...}) and otherwise answers {"code":"UnknownMethod",
 * "message":"no recognized method in request"}.
 *
 * Two rules matter more than they look:
 *  - Never append "proposal" to a payload that already names another method. Sending
 *    {"contracts_for": "frxEURCHF", ...} together with proposal:1 makes the server answer
 *    "request matches more than one method" and then CLOSE the socket (code 1008). That single
 *    mistake used to kill the shared chart socket every time the bot checked a contract list.
 *  - This API only accepts "underlying_symbol". A leftover "symbol" field is rejected with
 *    InputValidationFailed, so it is renamed for every shape (flat or legacy-nested).
 */
function normalizeUnderlyingSymbol(body: Record<string, any>): Record<string, any> {
  if (body.symbol !== undefined && body.underlying_symbol === undefined) {
    body.underlying_symbol = body.symbol;
    delete body.symbol;
  }
  return body;
}

export function withDerivMethod(payload: Record<string, any>): Record<string, any> {
  for (const key of DERIV_METHOD_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    const value = payload[key];
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      // Already a method request; only the symbol field name may need fixing.
      return normalizeUnderlyingSymbol({ ...payload });
    }
    // Legacy shape {"proposal": {...fields}} -> {"proposal": 1, ...fields}
    const { [key]: _method, ...rest } = payload;
    return normalizeUnderlyingSymbol({ ...rest, ...value, [key]: 1 });
  }
  // A bare payload was historically treated as a proposal request.
  return normalizeUnderlyingSymbol({ ...payload, proposal: 1 });
}

// Cap concurrent frames per public socket. The runner asks for ~50 charts per scan; letting all
// of them hit one socket at once produced intermittent "socket closed" failures under load.
const PUBLIC_MAX_INFLIGHT = 6;
const publicGate: { inflight: number; waiters: Array<() => void> } = { inflight: 0, waiters: [] };

async function acquirePublicSlot(): Promise<void> {
  if (publicGate.inflight < PUBLIC_MAX_INFLIGHT) {
    publicGate.inflight += 1;
    return;
  }
  // The releasing request hands its slot straight to the next waiter (inflight stays constant).
  await new Promise<void>((resolve) => publicGate.waiters.push(resolve));
}

function releasePublicSlot(): void {
  const next = publicGate.waiters.shift();
  if (next) next();
  else publicGate.inflight = Math.max(0, publicGate.inflight - 1);
}

function isTransientSocketError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  return (
    msg.includes("closed") ||
    msg.includes("not open") ||
    msg.includes("stale") ||
    msg.includes("timed out") ||
    msg.includes("socket")
  );
}

/** One raw round-trip on the pooled public socket. */
function publicOptionsRpcOnce<T>(payload: Record<string, any>, timeoutMs: number): Promise<T> {
  return new Promise<T>(async (resolve, reject) => {
    let ws: WebSocket;
    try {
      ws = await getPublicOptionsSocket();
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }
    const reqId = poolState.nextReqId++;
    if (poolState.nextReqId > 1_000_000) poolState.nextReqId = 1;

    const timer = setTimeout(() => {
      poolState.pending.delete(reqId);
      // A timeout on a socket that is not answering means the session is dead, not slow.
      // Forgetting it here makes the single retry reconnect instead of replaying onto a
      // wedged socket and failing again.
      if (
        ws.readyState !== WebSocket.OPEN ||
        Date.now() - (poolState.lastPongAt || poolState.connectedAt || 0) > 20_000
      ) {
        cleanupPublicPool("Deriv public WebSocket stopped answering");
      }
      reject(new Error("Deriv request timed out"));
    }, timeoutMs);

    const onSendFailure = (err: any) => {
      clearTimeout(timer);
      poolState.pending.delete(reqId);
      // One dead frame must not fail the whole scan: forget the socket so the next caller
      // reconnects, and report a readable error the runner can retry on.
      if (ws.readyState !== WebSocket.OPEN) cleanupPublicPool("Deriv public WebSocket closed");
      reject(new Error(err?.message || "Deriv public WebSocket closed"));
    };

    poolState.pending.set(reqId, {
      resolve,
      reject,
      timer,
      sentAt: Date.now(),
    });

    if (ws.readyState !== WebSocket.OPEN) {
      onSendFailure(new Error("Deriv public WebSocket closed"));
      return;
    }

    try {
      ws.send(JSON.stringify({ ...withDerivMethod(payload), req_id: reqId }));
    } catch (err: any) {
      onSendFailure(err);
    }
  });
}

async function publicOptionsRpc<T = any>(
  payload: Record<string, any>,
  timeoutMs = 15000,
  priority = false
): Promise<T> {
  // The chart the user is looking at must not wait behind the scanner's ~30 chart frames:
  // that queue is what made a pair switch take a minute and sometimes time out to an empty
  // chart. A single priority frame is negligible load on the same socket.
  if (!priority) await acquirePublicSlot();
  try {
    return await publicOptionsRpcOnce<T>(payload, timeoutMs);
  } catch (err) {
    // A dropped socket is not an answer. Rebuild it and replay the request exactly once —
    // chart and contract-list queries are read-only, so replaying cannot duplicate anything.
    if (!isTransientSocketError(err)) throw err;
    await new Promise((r) => setTimeout(r, 150));
    return publicOptionsRpcOnce<T>(payload, timeoutMs);
  } finally {
    if (!priority) releasePublicSlot();
  }
}

// ============================================================================
// Authenticated REST-to-OTP & WS RPC (supports modern pat_ tokens + legacy)
// ============================================================================
function sanitizeAppId(appId?: string): string {
  const cleaned = (appId || "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned.length > 0 ? cleaned : DEFAULT_DERIV_APP_ID;
}

async function getDerivOtpWsUrl(
  appId: string | undefined,
  apiToken: string,
  accountTypeHint?: "demo" | "real",
  skipOtp = false
): Promise<{
  wsUrl: string;
  account: DerivAccountInfo;
  otpDebug: { keys: string[]; dataKeys: string[]; usedDirectUrl: boolean; otpLen: number };
}> {
  const safeAppId = sanitizeAppId(appId);
  const headers = {
    Authorization: `Bearer ${apiToken.trim()}`,
    "Deriv-App-ID": safeAppId,
    "Content-Type": "application/json",
  };

  const accRes = await fetch(`${DERIV_OPTIONS_REST_BASE}/accounts`, { headers });
  const accText = await accRes.text();

  if (!accRes.ok) {
    if (accText.includes("Invalid application")) {
      throw new Error(
        `App ID "${safeAppId}" is not registered for PAT tokens. Register a free PAT App ID at developers.deriv.com (Dashboard -> Create App -> PAT) and paste that App ID.`
      );
    }
    throw new Error(`Deriv auth failed (${accRes.status}): ${accText || accRes.statusText}`);
  }

  const accJson = JSON.parse(accText);
  const accounts: any[] = Array.isArray(accJson)
    ? accJson
    : Array.isArray(accJson?.data)
    ? accJson.data
    : Array.isArray(accJson?.accounts)
    ? accJson.accounts
    : [];

  if (accounts.length === 0) {
    throw new Error("No Deriv options accounts found for this PAT token");
  }

  const chosen =
    (accountTypeHint === "demo"
      ? accounts.find((a) => a.account_type === "demo" || a.is_virtual || String(a.account_id || a.id || "").startsWith("VRTC"))
      : accountTypeHint === "real"
      ? accounts.find((a) => a.account_type === "real" || (!a.is_virtual && !String(a.account_id || a.id || "").startsWith("VRTC")))
      : null) || accounts[0];

  const accountId = String(chosen.account_id || chosen.id || chosen.loginid || "");
  const isVirtual = Boolean(
    chosen.account_type === "demo" || chosen.is_virtual || accountId.startsWith("VRTC")
  );

  if (skipOtp) {
    return {
      wsUrl: "",
      account: {
        loginid: accountId,
        balance: Number(chosen.balance ?? 0),
        currency: String(chosen.currency || "USD"),
        isVirtual,
      },
      otpDebug: { keys: [], dataKeys: [], usedDirectUrl: false, otpLen: 0 },
    };
  }

  const otpRes = await fetch(`${DERIV_OPTIONS_REST_BASE}/accounts/${encodeURIComponent(accountId)}/otp`, {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
  const otpText = await otpRes.text();
  if (!otpRes.ok) {
    throw new Error(`Deriv OTP failed (${otpRes.status}): ${otpText || otpRes.statusText}`);
  }

  const otpJson = JSON.parse(otpText);
  const directWsUrl =
    otpJson?.websocket_url ||
    otpJson?.data?.websocket_url ||
    otpJson?.url ||
    otpJson?.data?.url ||
    otpJson?.ws_url ||
    otpJson?.data?.ws_url;
  const otp = otpJson?.otp || otpJson?.data?.otp || otpJson?.token || otpJson?.data?.token;
  if (!directWsUrl && !otp) {
    throw new Error(`Deriv OTP response missing websocket_url/otp: ${otpText.slice(0, 300)}`);
  }
  const wsUrl =
    directWsUrl ||
    `wss://api.derivws.com/trading/v1/options/ws/${isVirtual ? "demo" : "real"}?otp=${encodeURIComponent(String(otp))}`;

  return {
    wsUrl,
    account: {
      loginid: accountId,
      balance: Number(chosen.balance ?? 0),
      currency: String(chosen.currency || "USD"),
      isVirtual,
    },
    otpDebug: {
      keys: Object.keys(otpJson || {}),
      dataKeys: otpJson?.data && typeof otpJson.data === "object" ? Object.keys(otpJson.data) : [],
      usedDirectUrl: Boolean(directWsUrl),
      otpLen: String(otp || "").length,
    },
  };
}

async function derivAuthRpc<T = any>(
  appId: string | undefined,
  requests: Array<Record<string, any>>,
  timeoutMs = 15000,
  overrideWsUrl?: string
): Promise<T[]> {
  const safeAppId = sanitizeAppId(appId);
  if (!overrideWsUrl) {
    // The legacy socket is retired; every caller must pass an Options /otp URL.
    throw new Error("Deriv requires an authenticated Options socket URL (from /otp); the legacy endpoint is retired.");
  }
  const url = overrideWsUrl;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      perMessageDeflate: false,
      headers: { "Deriv-App-ID": safeAppId },
    });
    const results: T[] = new Array(requests.length);
    let currentIndex = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          ws.close();
        } catch {}
        reject(new Error("Deriv auth WebSocket timed out"));
      }
    }, timeoutMs);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {}
      if (err) reject(err);
      else resolve(results);
    };

    ws.on("open", () => {
      if (requests.length === 0) {
        finish();
        return;
      }
      ws.send(JSON.stringify({ ...withDerivMethod(requests[0]), req_id: 1 }));
    });

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.error) {
          finish(new Error(data.error.message || `Deriv API error: ${data.error.code || "unknown"}`));
          return;
        }
        results[currentIndex] = data as T;
        currentIndex += 1;
        if (currentIndex < requests.length) {
          ws.send(JSON.stringify({ ...withDerivMethod(requests[currentIndex]), req_id: currentIndex + 1 }));
        } else {
          finish();
        }
      } catch (e: any) {
        finish(new Error(e?.message || "Failed to parse Deriv response"));
      }
    });

    ws.on("error", (err) => {
      finish(new Error(err?.message || "Deriv WebSocket connection error"));
    });

    ws.on("close", () => {
      if (!settled) finish(new Error("Deriv WebSocket closed unexpectedly"));
    });
  });
}

function mapCategory(market: string): DerivMarketSymbol["category"] {
  const m = (market || "").toLowerCase();
  if (m === "forex") return "Forex";
  if (m === "cryptocurrency") return "Crypto";
  if (m === "commodities") return "Commodities";
  return "Synthetic";
}

function defaultPayoutForMarket(market: string): number {
  const m = (market || "").toLowerCase();
  if (m === "synthetic_index") return 95;
  if (m === "forex") return 86;
  return 85;
}

export async function fetchDerivActiveSymbols(
  _appId?: string,
  forceRefresh = false
): Promise<DerivMarketSymbol[]> {
  if (!forceRefresh && symbolsCache.items.length > 0 && Date.now() - symbolsCache.fetchedAt < 10 * 60 * 1000) {
    return symbolsCache.items;
  }

  try {
    const res = await publicOptionsRpc<any>({ active_symbols: "brief" }, 12000);
    const raw = res?.active_symbols;
    if (!Array.isArray(raw) || raw.length === 0) {
      return FALLBACK_DERIV_SYMBOLS;
    }

    const mapped: DerivMarketSymbol[] = raw
      .map((s: any) => {
        const sym = String(s.underlying_symbol || s.symbol || "");
        const label = String(s.underlying_symbol_name || s.display_name || sym);
        const market = String(s.market || "synthetic_index");
        return {
          symbol: sym,
          label,
          category: mapCategory(market),
          market,
          submarket: s.submarket ? String(s.submarket) : undefined,
          pip: s.pip_size ? Number(s.pip_size) : s.pip ? Number(s.pip) : undefined,
          isOpen: s.exchange_is_open !== 0 && s.is_trading_suspended !== 1,
          defaultPayoutPct: defaultPayoutForMarket(market),
        };
      })
      .filter((s) => s.symbol.length > 0);

    mapped.sort((a, b) => {
      if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
      return a.label.localeCompare(b.label);
    });

    symbolsCache.items = mapped;
    symbolsCache.fetchedAt = Date.now();
    return mapped;
  } catch {
    return symbolsCache.items.length > 0 ? symbolsCache.items : FALLBACK_DERIV_SYMBOLS;
  }
}

export async function fetchDerivCandles(
  _appId: string | undefined,
  symbol: string,
  granularitySec = 60,
  count = 150,
  opts: { priority?: boolean } = {}
): Promise<DerivCandle[]> {
  const safeCount = Math.min(Math.max(count, 20), 5000);
  let all: DerivCandle[] = [];
  let end: string | number = "latest";
  const maxChunks = Math.ceil(safeCount / 2000);

  for (let chunkIdx = 0; chunkIdx < maxChunks; chunkIdx++) {
    const remaining = safeCount - all.length;
    if (remaining <= 0) break;
    const reqCount = Math.min(remaining, 2000);
    const payload: Record<string, any> = {
      ticks_history: symbol,
      count: reqCount,
      end,
      granularity: granularitySec,
      style: "candles",
    };
    if (end === "latest") payload.adjust_start_time = 1;

    const res = await publicOptionsRpc<any>(
      payload,
      safeCount > 1000 ? 25000 : 12000,
      Boolean(opts.priority)
    );
    const rawCandles = res?.candles;
    if (!Array.isArray(rawCandles) || rawCandles.length === 0) break;

    const mapped: DerivCandle[] = rawCandles
      .map((c: any) => ({
        time: Number(c.epoch),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
      }))
      .filter((c: DerivCandle) => Number.isFinite(c.time) && Number.isFinite(c.close));

    if (mapped.length === 0) break;
    all = [...mapped, ...all];
    end = mapped[0].time - 1;
    if (mapped.length < reqCount) break;
  }

  return all.slice(-safeCount);
}

/**
 * Paginates backward through Deriv's public ticks_history feed in 5,000-bar chunks
 * up to `lookbackDays` (Deriv retains up to ~360 days of 1m bars).
 * Stops cleanly as soon as the target start date or retention boundary is reached.
 */
export async function fetchDeepDerivCandles(
  symbol: string,
  granularitySec: number,
  lookbackDays: number,
  onChunk?: (info: { loaded: number; chunk: number; oldestEpoch: number }) => void
): Promise<DerivCandle[]> {
  const safeDays = Math.min(Math.max(lookbackDays, 1), 365);
  const nowSec = Math.floor(Date.now() / 1000);
  const targetStartEpoch = nowSec - safeDays * 86400;
  const maxChunks = Math.min(
    85,
    Math.max(2, Math.ceil((safeDays * 1440 * 60) / (granularitySec * 5000)) + 4)
  );

  const seen = new Map<number, DerivCandle>();
  let end: string | number = "latest";
  let prevOldest = Infinity;

  for (let chunk = 1; chunk <= maxChunks; chunk++) {
    const payload: Record<string, any> = {
      ticks_history: symbol,
      count: 5000,
      end,
      granularity: granularitySec,
      style: "candles",
    };
    if (end === "latest") payload.adjust_start_time = 1;

    let res: any;
    try {
      res = await publicOptionsRpc<any>(payload, 20000, false);
    } catch {
      break;
    }
    const rawCandles = res?.candles;
    if (!Array.isArray(rawCandles) || rawCandles.length === 0) break;

    const firstEpoch = Number(rawCandles[0]?.epoch);
    // If Deriv ignored `end` (past its ~360d retention boundary) and returned latest candles, stop cleanly.
    if (typeof end === "number" && Number.isFinite(firstEpoch) && firstEpoch > end + granularitySec * 2) {
      break;
    }

    let chunkOldest = Infinity;
    for (const c of rawCandles) {
      const time = Number(c.epoch);
      const open = Number(c.open);
      const high = Number(c.high);
      const low = Number(c.low);
      const close = Number(c.close);
      if (Number.isFinite(time) && Number.isFinite(close) && close > 0) {
        if (time < chunkOldest) chunkOldest = time;
        if (!seen.has(time)) {
          seen.set(time, {
            time,
            open: Number.isFinite(open) ? open : close,
            high: Number.isFinite(high) ? high : close,
            low: Number.isFinite(low) ? low : close,
            close,
          });
        }
      }
    }

    onChunk?.({ loaded: seen.size, chunk, oldestEpoch: chunkOldest });

    if (!Number.isFinite(chunkOldest) || chunkOldest >= prevOldest) break;
    prevOldest = chunkOldest;

    if (chunkOldest <= targetStartEpoch) break;
    if (rawCandles.length < 100) break;

    end = chunkOldest - 1;
  }

  return Array.from(seen.values())
    .filter((c) => c.time >= targetStartEpoch)
    .sort((a, b) => a.time - b.time);
}

/**
 * Fetches the latest single tick price + epoch for a symbol using priority RPC.
 */
export async function fetchDerivLatestTick(
  symbol: string
): Promise<{ price: number; epoch: number } | null> {
  try {
    const res = await publicOptionsRpc<any>(
      {
        ticks_history: symbol,
        count: 1,
        end: "latest",
        style: "ticks",
      },
      4500,
      true
    );
    const prices = res?.history?.prices;
    const times = res?.history?.times;
    if (!Array.isArray(prices) || prices.length === 0) return null;
    const price = Number(prices[prices.length - 1]);
    const epoch = Number(times?.[times.length - 1] ?? Math.floor(Date.now() / 1000));
    if (!Number.isFinite(price) || price <= 0) return null;
    return { price, epoch };
  } catch {
    return null;
  }
}

const proposalPayoutCache = new Map<string, { payoutPct: number; expiresAt: number }>();

/**
 * Fetches live Rise/Fall proposal payout % from Deriv for (symbol, durationMinutes, stakeUsd).
 */
export async function fetchDerivProposalPayout(
  symbol: string,
  durationMinutes: number,
  stakeUsd = 1,
  currency = "USD"
): Promise<{ payoutPct: number; live: boolean } | null> {
  const safeDur = Math.max(1, Math.min(300, Math.round(durationMinutes || 1)));
  const safeStake = Math.max(0.35, Number(stakeUsd) || 1);
  const cacheKey = `${symbol}:${safeDur}:${currency}`;
  const cached = proposalPayoutCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { payoutPct: cached.payoutPct, live: true };
  }

  try {
    const res = await publicOptionsRpc<any>(
      {
        proposal: 1,
        amount: safeStake,
        basis: "stake",
        contract_type: "CALL",
        currency,
        duration: safeDur,
        duration_unit: "m",
        symbol,
      },
      4500,
      false
    );
    const prop = res?.proposal;
    const ask = Number(prop?.ask_price ?? safeStake);
    const payout = Number(prop?.payout ?? 0);
    if (ask > 0 && payout > ask) {
      const payoutPct = Number((((payout - ask) / ask) * 100).toFixed(1));
      proposalPayoutCache.set(cacheKey, {
        payoutPct,
        expiresAt: Date.now() + 20_000,
      });
      return { payoutPct, live: true };
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyDerivCredentials(
  appId: string | undefined,
  apiToken: string,
  accountTypeHint?: "demo" | "real"
): Promise<DerivAccountInfo> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required");
  }
  if (token.startsWith("pat_")) {
    // Look the account up through the PAT REST API, then prove the same token can actually
    // open an authorized trading socket. Previously this returned the REST record unchecked,
    // so an expired/limited PAT was happily saved as "Connected" and every order then failed.
    await getDerivOtpWsUrl(appId, token, accountTypeHint, true);
    const entry = await getAuthPoolEntry(appId, token, accountTypeHint);
    const acct = entry.account;
    if (!acct?.loginid) {
      throw new Error("Deriv authorized the PAT token but returned no trading account");
    }
    return acct;
  }
  const [authRes] = await derivAuthRpc<any>(appId, [{ authorize: token }]);
  const auth = authRes?.authorize;
  if (!auth?.loginid) {
    throw new Error("Deriv authorization returned empty account info");
  }
  return {
    loginid: String(auth.loginid),
    balance: Number(auth.balance ?? 0),
    currency: String(auth.currency || "USD"),
    isVirtual: Boolean(auth.is_virtual),
    fullname: auth.fullname ? String(auth.fullname) : undefined,
    email: auth.email ? String(auth.email) : undefined,
  };
}

interface AuthPoolEntry {
  ws: WebSocket | null;
  connecting: Promise<AuthPoolEntry> | null;
  nextReqId: number;
  pending: Map<number, PendingReq>;
  heartbeat: ReturnType<typeof setInterval> | null;
  account: DerivAccountInfo | null;
  isPat: boolean;
}

const ag = globalThis as unknown as { __derivAuthPools?: Map<string, AuthPoolEntry> };
function getAuthPools(): Map<string, AuthPoolEntry> {
  if (!ag.__derivAuthPools) ag.__derivAuthPools = new Map();
  return ag.__derivAuthPools;
}

function cleanupAuthPool(key: string, reason: string) {
  const entry = getAuthPools().get(key);
  if (!entry) return;
  if (entry.heartbeat) {
    clearInterval(entry.heartbeat);
    entry.heartbeat = null;
  }
  entry.pending.forEach((p) => {
    clearTimeout(p.timer);
    p.reject(new Error(reason));
  });
  entry.pending.clear();
  if (entry.ws) {
    try {
      entry.ws.close();
    } catch {}
    entry.ws = null;
  }
  entry.connecting = null;
}

/**
 * Cheap liveness probe for a pooled authenticated socket. Sends a ping and waits briefly for the
 * pong; anything but a live answer means the entry must be rebuilt from a fresh /otp URL.
 */
async function isPoolSocketAlive(entry: AuthPoolEntry, timeoutMs = 3000): Promise<boolean> {
  const ws = entry?.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.off?.("pong", onPong);
      resolve(ok);
    };
    const onPong = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    ws.once?.("pong", onPong);
    try {
      ws.ping();
    } catch {
      finish(false);
    }
  });
}

async function openAuthPoolSocketOnce(
  poolKey: string,
  appId: string | undefined,
  apiToken: string,
  accountTypeHint?: "demo" | "real",
  propagationDelayMs = 0
): Promise<AuthPoolEntry> {
  const safeAppId = sanitizeAppId(appId);
  const token = apiToken.trim();
  const isPat = token.startsWith("pat_");

  // Only the Options socket obtained from /otp is usable; the legacy endpoint is retired.
  if (!isPat) {
    throw new Error(
      "Deriv tokens of the legacy format are no longer supported: the old wss://ws.derivws.com/websockets/v3 " +
        "endpoint is retired (every connection is refused). Create an Options API token (pat_…) in the Deriv " +
        "developer portal and reconnect the account."
    );
  }

  const otpRes = await getDerivOtpWsUrl(appId, token, accountTypeHint);
  const wsUrl = otpRes.wsUrl;
  let otpAccount: DerivAccountInfo | null = otpRes.account;
  let otpDebugInfo: { keys: string[]; dataKeys: string[]; usedDirectUrl: boolean; otpLen: number } | null =
    otpRes.otpDebug;
  if (propagationDelayMs > 0) {
    await new Promise((r) => setTimeout(r, propagationDelayMs));
  }

  return new Promise<AuthPoolEntry>((resolve, reject) => {
    const entry: AuthPoolEntry = {
      ws: null,
      connecting: null,
      nextReqId: 10,
      pending: new Map(),
      heartbeat: null,
      account: otpAccount,
      isPat,
    };
    getAuthPools().set(poolKey, entry);

    const ws = new WebSocket(wsUrl, {
      perMessageDeflate: false,
      headers: { "Deriv-App-ID": safeAppId },
    });
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanupAuthPool(poolKey, "Deriv auth WebSocket connect timed out");
        reject(new Error("Deriv auth WebSocket connect timed out"));
      }
    }, 15000);

    const finishConnect = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        cleanupAuthPool(poolKey, err.message);
        reject(err);
      } else {
        entry.ws = ws;
        entry.heartbeat = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ ping: 1 }));
            } catch {}
          }
        }, 25000);
        resolve(entry);
      }
    };

    // The Options v1 socket authorizes from the OTP embedded in the URL. `authorize` is a legacy
    // v3 method: v1 answers it with UnknownMethod ("no recognized method in request"), which made
    // the connect fail and surfaced as that exact error on every order. Verify the session with a
    // real method instead — a balance reply proves the OTP is live, and AuthorizationRequired
    // makes the caller fetch a fresh OTP and retry.
    ws.on("open", () => {
      ws.send(JSON.stringify({ balance: 1, req_id: 1 }));
    });

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (!settled && data.req_id === 1) {
          if (data.error) {
            const code = String(data.error.code || "");
            const msg = String(data.error.message || "");
            finishConnect(new Error(msg || `Deriv session check failed (${code || "unknown"})`));
            return;
          }
          const bal = data.balance;
          if (bal) {
            entry.account = {
              loginid: String(bal.loginid || otpAccount?.loginid || ""),
              balance: Number(bal.balance ?? otpAccount?.balance ?? 0),
              currency: String(bal.currency || otpAccount?.currency || "USD"),
              isVirtual: Boolean(bal.is_virtual ?? otpAccount?.isVirtual),
              fullname: otpAccount?.fullname,
              email: otpAccount?.email,
            };
          }
          finishConnect();
          return;
        }
        const reqId = Number(data.req_id);
        if (!reqId) return;
        const p = entry.pending.get(reqId);
        if (!p) return;
        entry.pending.delete(reqId);
        clearTimeout(p.timer);
        if (data.error) {
          p.reject(derivError(data.error, `Deriv API error: ${data.error.code || "unknown"}`));
        } else {
          p.resolve(data);
        }
      } catch {}
    });

    ws.on("unexpected-response", (_req, res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8").slice(0, 600);
        const safeHost = (() => {
          try {
            const u = new URL(wsUrl);
            return `${u.host}${u.pathname}`;
          } catch {
            return "deriv-ws";
          }
        })();
        const dbgStr = otpDebugInfo
          ? ` otpKeys=[${otpDebugInfo.keys.join(",")}] dataKeys=[${otpDebugInfo.dataKeys.join(",")}] direct=${otpDebugInfo.usedDirectUrl} otpLen=${otpDebugInfo.otpLen}`
          : "";
        finishConnect(
          new Error(
            `WS HTTP ${res.statusCode} (${res.statusMessage || "Error"}) at ${safeHost} [acct=${otpAccount?.loginid || "legacy"}${dbgStr}]: ${rawBody || "(empty body)"}`
          )
        );
      });
    });

    ws.on("error", (err) => {
      const msg = err?.message || "Deriv auth WebSocket error";
      if (!settled) finishConnect(new Error(msg));
      else cleanupAuthPool(poolKey, msg);
    });

    ws.on("close", () => {
      const msg = "Deriv auth WebSocket closed";
      if (!settled) finishConnect(new Error(msg));
      else cleanupAuthPool(poolKey, msg);
    });
  });
}

async function getAuthPoolEntry(
  appId: string | undefined,
  apiToken: string,
  accountTypeHint?: "demo" | "real"
): Promise<AuthPoolEntry> {
  const safeAppId = sanitizeAppId(appId);
  const token = apiToken.trim();
  const poolKey = `${safeAppId}:${accountTypeHint || "default"}:${token.slice(-10)}`;
  const existing = getAuthPools().get(poolKey);
  if (existing?.ws && existing.ws.readyState === WebSocket.OPEN) {
    // The server can drop an OTP session while our socket object still reads OPEN, and the next
    // request then fails with 401 "Invalid or expired OTP". Probe before trusting a cached socket.
    if (await isPoolSocketAlive(existing)) {
      return existing;
    }
    existing.ws = null;
    existing.account = null;
  }
  if (existing?.connecting) {
    return existing.connecting;
  }

  const connectPromise = withDerivOrderLock(async () => {
    const again = getAuthPools().get(poolKey);
    if (again?.ws && again.ws.readyState === WebSocket.OPEN) {
      return again;
    }
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const propDelay = attempt === 0 ? 0 : attempt * 300;
        return await openAuthPoolSocketOnce(poolKey, appId, token, accountTypeHint, propDelay);
      } catch (err: any) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        const msg = lastErr.message.toLowerCase();
        if ((msg.includes("401") || msg.includes("otp") || msg.includes("unexpected server response")) && attempt < 3) {
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr || new Error("Failed to connect Deriv authenticated WebSocket");
  });

  const placeholder: AuthPoolEntry = existing || {
    ws: null,
    connecting: connectPromise,
    nextReqId: 10,
    pending: new Map(),
    heartbeat: null,
    account: null,
    isPat: token.startsWith("pat_"),
  };
  placeholder.connecting = connectPromise;
  getAuthPools().set(poolKey, placeholder);

  try {
    return await connectPromise;
  } catch (e) {
    placeholder.connecting = null;
    throw e;
  }
}

async function authOptionsRpcOnce<T>(
  appId: string | undefined,
  apiToken: string,
  payload: Record<string, any>,
  accountTypeHint: "demo" | "real" | undefined,
  timeoutMs: number
): Promise<{ data: T; account: DerivAccountInfo | null; isPat: boolean }> {
  const entry = await getAuthPoolEntry(appId, apiToken, accountTypeHint);
  if (!entry.ws || entry.ws.readyState !== WebSocket.OPEN) {
    throw new Error("Deriv authenticated WebSocket is not open");
  }
  const reqId = entry.nextReqId++;
  if (entry.nextReqId > 1_000_000) entry.nextReqId = 10;

  const data = await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      entry.pending.delete(reqId);
      reject(new Error("Deriv authenticated request timed out"));
    }, timeoutMs);
    entry.pending.set(reqId, {
      resolve,
      reject,
      timer,
      sentAt: Date.now(),
    });
    try {
      entry.ws!.send(JSON.stringify({ ...payload, req_id: reqId }));
    } catch (err: any) {
      entry.pending.delete(reqId);
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });

  return { data, account: entry.account, isPat: entry.isPat };
}

/** True when the failure is the pooled OTP session dying, not Deriv rejecting the request. */
export function isDerivSocketClosedError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "").toLowerCase();
  if (
    msg.includes("auth websocket closed") ||
    msg.includes("authenticated websocket is not open") ||
    msg.includes("authenticated request timed out")
  ) {
    return true;
  }
  // Deriv retires the single-use OTP URL quickly and answers a stale session with an auth
  // error instead of a socket close. Treating those as an order rejection used to park the
  // symbol (and could look like "OTP invalid" in the log); they are session failures that a
  // fresh /otp round-trip fixes.
  const otpFailure =
    (msg.includes("otp") && (msg.includes("invalid") || msg.includes("expired") || msg.includes("failed"))) ||
    msg.includes("authorizationrequired") ||
    msg.includes("authorization failed") ||
    msg.includes("invalidtoken") ||
    msg.includes("invalid token") ||
    msg.includes("token expired");
  return otpFailure;
}

async function authOptionsRpc<T = any>(
  appId: string | undefined,
  apiToken: string,
  payload: Record<string, any>,
  accountTypeHint?: "demo" | "real",
  timeoutMs = 15000,
  opts: { retryOnSocketClose?: boolean } = {}
): Promise<{ data: T; account: DerivAccountInfo | null; isPat: boolean }> {
  const retry = opts.retryOnSocketClose !== false;
  try {
    return await authOptionsRpcOnce<T>(appId, apiToken, payload, accountTypeHint, timeoutMs);
  } catch (err) {
    if (!retry || !isDerivSocketClosedError(err)) throw err;
    // A dead OTP session must not look like a rejected trade. Drop the pool and replay once on
    // a fresh /otp socket; these reads are idempotent.
    const safeAppId = sanitizeAppId(appId);
    cleanupAuthPool(
      `${safeAppId}:${accountTypeHint || "default"}:${apiToken.trim().slice(-10)}`,
      String((err as any)?.message || err)
    );
    await new Promise((r) => setTimeout(r, 250));
    return authOptionsRpcOnce<T>(appId, apiToken, payload, accountTypeHint, timeoutMs);
  }
}

/**
 * Last-resort reconciliation used when a purchase frame was sent but the socket died before the
 * confirmation arrived. Looks for a contract of the same symbol bought seconds ago so the caller
 * adopts it instead of firing a second order.
 */
async function findRecentOpenContract(
  appId: string | undefined,
  token: string,
  hint: "demo" | "real" | undefined,
  symbol: string,
  amount: number
): Promise<any | null> {
  try {
    const res = await authOptionsRpc<any>(appId, token, { portfolio: 1 }, hint, 10000);
    const list: any[] = res.data?.portfolio?.contracts || [];
    const nowSec = Math.floor(Date.now() / 1000);
    const match = list.find((c) => {
      const sym = String(c.underlying_symbol || c.symbol || c.underlying || "");
      const bought = Number(c.purchase_time || c.date_start || 0);
      const price = Number(c.buy_price || 0);
      return (
        sym === symbol &&
        bought > 0 &&
        nowSec - bought <= 180 &&
        (amount <= 0 || Math.abs(price - amount) <= Math.max(0.5, amount * 0.5))
      );
    });
    if (!match) return null;
    return {
      contract_id: Number(match.contract_id),
      transaction_id: Number(match.transaction_id ?? 0),
      buy_price: Number(match.buy_price ?? amount),
      payout: Number(match.payout ?? 0),
      start_time: Number(match.purchase_time ?? match.date_start ?? nowSec),
      longcode: match.longcode,
    };
  } catch {
    return null;
  }
}

export async function buyDerivContract(
  appId: string | undefined,
  apiToken: string,
  params: {
    symbol: string;
    direction: "CALL" | "PUT";
    stakeUsd: number;
    durationMinutes: number;
    currency?: string;
    accountTypeHint?: "demo" | "real";
    minPayoutPct?: number;
  }
): Promise<{ account: DerivAccountInfo; buy: DerivBuyResult }> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required to place trades");
  }

  const support = await getDerivRiseFallSupport(params.symbol);
  if (!support.supported) {
    if (support.error) {
      // Contract listing could not be fetched — a network/API problem, not a symbol problem.
      throw new Error(
        `DERIV_LOOKUP_FAILED: could not read contract list for ${params.symbol} (${support.error})`
      );
    }
    throw new Error(
      `UNSUPPORTED_SYMBOL: ${params.symbol} does not offer intraday Rise/Fall (CALL/PUT) contracts on Deriv`
    );
  }

  const requestedDuration = Math.min(Math.max(Math.round(params.durationMinutes), 1), 300);
  const cachedMinDuration = symbolMinDurationCache.get(params.symbol) ?? support.minMinutes ?? 1;
  let duration = Math.min(
    Math.max(requestedDuration, cachedMinDuration, support.minMinutes),
    Math.max(support.minMinutes, support.maxMinutes)
  );
  let amount = Math.max(getMinStakeUsdForSymbol(params.symbol), Number(params.stakeUsd.toFixed(2)));
  const safeAppId = sanitizeAppId(appId);
  const poolKey = `${safeAppId}:${params.accountTypeHint || "default"}:${token.slice(-10)}`;

  let auth: DerivAccountInfo | null = null;
  let proposal: any = null;
  let b: any = null;
  let lastError: Error | null = null;
  let buySent = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const entry = await getAuthPoolEntry(appId, token, params.accountTypeHint);
      auth = entry.account;
      const propReq: Record<string, any> = {
        proposal: 1,
        amount,
        basis: "stake",
        contract_type: params.direction,
        currency: params.currency || auth?.currency || "USD",
        duration,
        duration_unit: "m",
        // The Options v1 API (wss://api.derivws.com/trading/v1/options/...) accepts ONLY
        // "underlying_symbol"; sending "symbol" is rejected with InputValidationFailed
        // ("symbol: field is not allowed"). OTP sessions inherit that schema too.
        underlying_symbol: params.symbol,
      };
      const propRes = await authOptionsRpc<any>(appId, token, propReq, params.accountTypeHint, 15000);
      proposal = propRes.data?.proposal;
      if (!proposal?.id) {
        throw new Error("Failed to price Deriv contract");
      }
      const askPrice = Number(proposal.ask_price ?? amount);
      const propPayout = Number(proposal.payout ?? 0);
      const actualPayoutPct = askPrice > 0 && propPayout > 0 ? ((propPayout - askPrice) / askPrice) * 100 : 85;
      if (params.minPayoutPct && actualPayoutPct < params.minPayoutPct) {
        throw new Error(
          `LOW_PAYOUT: ${params.symbol} payout ${actualPayoutPct.toFixed(1)}% is below ${params.minPayoutPct}% minimum`
        );
      }
      buySent = true;
      const buyRes = await authOptionsRpc<any>(
        appId,
        token,
        {
          buy: proposal.id,
          // Deriv prices USD contracts to two decimals and rejects anything finer; the 5%
          // headroom is rounded UP so the frame still covers the quoted ask.
          price: Math.max(askPrice, Math.ceil(askPrice * 1.05 * 100) / 100),
        },
        params.accountTypeHint,
        15000,
        // Buying is NOT idempotent: never replay a purchase after the frame left the socket.
        { retryOnSocketClose: false }
      );
      b = buyRes.data?.buy;
      break;
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const msg = lastError.message.toLowerCase();
      const derivCode = String((lastError as any).derivCode || "");

      // Deriv quotes its real stake floor inside the rejection ("Please enter a stake amount
      // that's at least 0.50"). Raise the stake and retry instead of losing the whole signal.
      const floorMatch = msg.match(/at least\s+(\d+(?:\.\d+)?)/);
      if (floorMatch) {
        const floor = Number(floorMatch[1]);
        if (Number.isFinite(floor) && floor > amount) {
          amount = floor;
          buySent = false;
          continue;
        }
      }

      if (msg.includes("insufficient balance") || msg.includes("insufficient funds")) {
        throw new Error(
          `INSUFFICIENT_BALANCE: ${params.symbol} needs $${amount.toFixed(2)} but the account balance is lower — ${lastError.message}`
        );
      }

      if (msg.includes("duration")) {
        const refreshed = await getDerivRiseFallSupport(params.symbol, true);
        if (!refreshed.supported) {
          throw new Error(
            refreshed.error
              ? `DERIV_LOOKUP_FAILED: could not re-read contract list for ${params.symbol} (${refreshed.error})`
              : `UNSUPPORTED_SYMBOL: ${params.symbol} does not offer intraday Rise/Fall contracts on Deriv`
          );
        }
        const nextDur = Math.min(
          Math.max(duration, refreshed.minMinutes),
          Math.max(refreshed.minMinutes, refreshed.maxMinutes)
        );
        if (nextDur !== duration) {
          duration = nextDur;
          symbolMinDurationCache.set(params.symbol, refreshed.minMinutes);
          continue;
        }
        if (duration < 15 && refreshed.maxMinutes >= 15) {
          duration = 15;
          symbolMinDurationCache.set(params.symbol, 15);
          continue;
        }
      }

      // A quote can expire between proposal and buy. A validation error means nothing was
      // bought, so it is safe to ask Deriv for a fresh quote and try again.
      if (
        /offer (?:has )?expired|contract (?:is )?not available|quote (?:has )?expired/.test(msg) &&
        (!buySent || derivCode === "ContractBuyValidationError")
      ) {
        buySent = false;
        if (attempt < 2) continue;
      }

      // A dead OTP session is a transport problem, NOT a closed market. Conflating the two made
      // the bot park a healthy symbol for two hours every time Deriv recycled the socket.
      if (isDerivSocketClosedError(lastError)) {
        cleanupAuthPool(poolKey, lastError.message);
        if (buySent) {
          // The purchase frame may have been executed before the socket died. Adopt the contract
          // instead of re-buying it.
          const adopted = await findRecentOpenContract(appId, token, params.accountTypeHint, params.symbol, amount);
          if (adopted) {
            b = adopted;
            break;
          }
          throw new Error(
            `DERIV_SOCKET_CLOSED: ${params.symbol} — ${lastError.message}; order state unknown, not retried`
          );
        }
        if (attempt < 2) continue;
        throw new Error(`DERIV_SOCKET_CLOSED: ${params.symbol} — ${lastError.message}`);
      }

      // Only Deriv's own "market closed" answer parks the symbol.
      if (/market.*closed|closed.*market/i.test(msg)) {
        throw new Error(`MARKET_CLOSED: ${params.symbol} — ${lastError.message}`);
      }

      if (msg.includes("timed out")) {
        cleanupAuthPool(poolKey, lastError.message);
        if (attempt < 2) continue;
      }

      throw lastError;
    }
  }

  if (!b?.contract_id) {
    throw lastError || new Error("Deriv buy order did not return a contract_id");
  }

  return {
    account: {
      loginid: String(auth?.loginid || ""),
      balance: Number(b.balance_after ?? auth?.balance ?? 0),
      currency: String(auth?.currency || "USD"),
      isVirtual: Boolean(auth?.isVirtual),
      fullname: auth?.fullname ? String(auth.fullname) : undefined,
    },
    buy: {
      contractId: Number(b.contract_id),
      transactionId: Number(b.transaction_id ?? 0),
      buyPrice: Number(b.buy_price ?? amount),
      payout: Number(b.payout ?? amount * 1.85),
      startTime: Number(b.start_time ?? Math.floor(Date.now() / 1000)) * 1000,
      expiryTime: (Number(b.start_time ?? Math.floor(Date.now() / 1000)) + duration * 60) * 1000,
      durationMinutes: duration,
      entrySpot: proposal?.spot ? Number(proposal.spot) : undefined,
      longcode: b.longcode ? String(b.longcode) : undefined,
    },
  };
}

export async function fetchDerivContractStatus(
  appId: string | undefined,
  apiToken: string,
  contractId: number,
  accountTypeHint?: "demo" | "real"
): Promise<DerivContractStatus> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required");
  }

  const pocRes = await authOptionsRpc<any>(
    appId,
    token,
    { proposal_open_contract: 1, contract_id: contractId },
    accountTypeHint,
    15000
  );

  const c = pocRes.data?.proposal_open_contract;
  if (!c) {
    throw new Error(`Contract ${contractId} not found`);
  }

  const isSold = Boolean(
    c.is_sold ||
      c.is_expired ||
      c.status === "won" ||
      c.status === "lost" ||
      c.status === "sold"
  );
  const profit = Number(c.profit ?? 0);
  let status: DerivContractStatus["status"] = "open";
  if (isSold) {
    status = profit > 0 ? "won" : profit < 0 ? "lost" : "sold";
  }

  return {
    contractId: Number(c.contract_id ?? contractId),
    isSold,
    status,
    buyPrice: Number(c.buy_price ?? 0),
    payout: Number(c.payout ?? 0),
    sellPrice: Number(c.sell_price ?? 0),
    profit,
    entrySpot: Number(c.entry_spot ?? 0),
    currentSpot: Number(c.current_spot ?? c.entry_spot ?? 0),
    exitSpot: c.exit_tick ? Number(c.exit_tick) : undefined,
    dateStart: Number(c.date_start ?? 0) * 1000,
    dateExpiry: Number(c.date_expiry ?? 0) * 1000,
  };
}
