import WebSocket from "ws";

export const DEFAULT_DERIV_APP_ID = "1089";
export const DERIV_WS_BASE = "wss://ws.derivws.com/websockets/v3";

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

// Alias for backward compatibility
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
  entrySpot?: number;
  longcode?: string;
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

function sanitizeAppId(appId?: string): string {
  const cleaned = (appId || "").trim().replace(/[^0-9]/g, "");
  return cleaned.length > 0 ? cleaned : DEFAULT_DERIV_APP_ID;
}

async function derivRpc<T = any>(
  appId: string | undefined,
  requests: Array<Record<string, any>>,
  timeoutMs = 15000
): Promise<T[]> {
  const safeAppId = sanitizeAppId(appId);
  const url = `${DERIV_WS_BASE}?app_id=${encodeURIComponent(safeAppId)}`;
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const results: T[] = new Array(requests.length);
    let currentIndex = 0;
    let settled = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (heartbeat) clearInterval(heartbeat);
        try {
          ws.close();
        } catch {}
        reject(new Error("Deriv WebSocket request timed out"));
      }
    }, timeoutMs);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (heartbeat) clearInterval(heartbeat);
      try {
        ws.close();
      } catch {}
      if (err) reject(err);
      else resolve(results);
    };

    ws.on("open", () => {
      lastMeasuredLatencyMs = Math.max(1, Date.now() - startedAt);
      heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ ping: 1 }));
          } catch {}
        }
      }, 25000);

      if (requests.length === 0) {
        finish();
        return;
      }
      ws.send(JSON.stringify({ ...requests[0], req_id: 1 }));
    });

    ws.on("message", (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.msg_type === "ping") return;
        if (data.error) {
          finish(new Error(data.error.message || `Deriv API error: ${data.error.code || "unknown"}`));
          return;
        }
        results[currentIndex] = data as T;
        currentIndex += 1;
        if (currentIndex < requests.length) {
          ws.send(JSON.stringify({ ...requests[currentIndex], req_id: currentIndex + 1 }));
        } else {
          lastMeasuredLatencyMs = Math.max(1, Date.now() - startedAt);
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
      if (!settled) {
        finish(new Error("Deriv WebSocket closed unexpectedly"));
      }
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
  appId?: string,
  forceRefresh = false
): Promise<DerivMarketSymbol[]> {
  if (!forceRefresh && symbolsCache.items.length > 0 && Date.now() - symbolsCache.fetchedAt < 10 * 60 * 1000) {
    return symbolsCache.items;
  }

  try {
    const [res] = await derivRpc<any>(appId, [
      { active_symbols: "brief", product_type: "basic" },
    ], 12000);

    const raw = res?.active_symbols;
    if (!Array.isArray(raw) || raw.length === 0) {
      return FALLBACK_DERIV_SYMBOLS;
    }

    const mapped: DerivMarketSymbol[] = raw
      .filter((s: any) => s.symbol && s.display_name)
      .map((s: any) => ({
        symbol: String(s.symbol),
        label: String(s.display_name),
        category: mapCategory(String(s.market || "")),
        market: String(s.market || "synthetic_index"),
        submarket: s.submarket ? String(s.submarket) : undefined,
        pip: s.pip ? Number(s.pip) : undefined,
        isOpen: s.exchange_is_open !== 0,
        defaultPayoutPct: defaultPayoutForMarket(String(s.market || "")),
      }));

    // Sort open markets first, synthetics & majors prioritized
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

export async function verifyDerivCredentials(
  appId: string | undefined,
  apiToken: string
): Promise<DerivAccountInfo> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required");
  }
  const [authRes] = await derivRpc<any>(appId, [{ authorize: token }]);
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

export async function fetchDerivCandles(
  appId: string | undefined,
  symbol: string,
  granularitySec = 60,
  count = 150
): Promise<DerivCandle[]> {
  const safeCount = Math.min(Math.max(count, 20), 5000);
  const [res] = await derivRpc<any>(
    appId,
    [
      {
        ticks_history: symbol,
        adjust_start_time: 1,
        count: safeCount,
        end: "latest",
        granularity: granularitySec,
        style: "candles",
      },
    ],
    safeCount > 1000 ? 25000 : 12000
  );

  const rawCandles = res?.candles;
  if (!Array.isArray(rawCandles)) {
    return [];
  }
  return rawCandles
    .map((c: any) => ({
      time: Number(c.epoch),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
    }))
    .filter((c: DerivCandle) => Number.isFinite(c.time) && Number.isFinite(c.close));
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
  }
): Promise<{ account: DerivAccountInfo; buy: DerivBuyResult }> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required to place trades");
  }

  const duration = Math.min(Math.max(Math.round(params.durationMinutes), 1), 300);
  const amount = Math.max(0.35, Number(params.stakeUsd.toFixed(2)));

  const [authRes, propRes] = await derivRpc<any>(appId, [
    { authorize: token },
    {
      proposal: 1,
      amount,
      basis: "stake",
      contract_type: params.direction,
      currency: params.currency || "USD",
      duration,
      duration_unit: "m",
      symbol: params.symbol,
    },
  ]);

  const auth = authRes?.authorize;
  const proposal = propRes?.proposal;
  if (!auth?.loginid || !proposal?.id) {
    throw new Error("Failed to authorize or price Deriv contract");
  }

  const [, buyRes] = await derivRpc<any>(appId, [
    { authorize: token },
    {
      buy: proposal.id,
      price: Number(proposal.ask_price ?? amount) * 1.05,
    },
  ]);

  const b = buyRes?.buy;
  if (!b?.contract_id) {
    throw new Error("Deriv buy order did not return a contract_id");
  }

  return {
    account: {
      loginid: String(auth.loginid),
      balance: Number(b.balance_after ?? auth.balance ?? 0),
      currency: String(auth.currency || "USD"),
      isVirtual: Boolean(auth.is_virtual),
      fullname: auth.fullname ? String(auth.fullname) : undefined,
    },
    buy: {
      contractId: Number(b.contract_id),
      transactionId: Number(b.transaction_id ?? 0),
      buyPrice: Number(b.buy_price ?? amount),
      payout: Number(b.payout ?? amount * 1.85),
      startTime: Number(b.start_time ?? Math.floor(Date.now() / 1000)) * 1000,
      expiryTime: (Number(b.start_time ?? Math.floor(Date.now() / 1000)) + duration * 60) * 1000,
      entrySpot: proposal.spot ? Number(proposal.spot) : undefined,
      longcode: b.longcode ? String(b.longcode) : undefined,
    },
  };
}

export async function fetchDerivContractStatus(
  appId: string | undefined,
  apiToken: string,
  contractId: number
): Promise<DerivContractStatus> {
  const token = (apiToken || "").trim();
  if (!token) {
    throw new Error("Deriv API token is required");
  }

  const [, pocRes] = await derivRpc<any>(appId, [
    { authorize: token },
    {
      proposal_open_contract: 1,
      contract_id: contractId,
    },
  ]);

  const c = pocRes?.proposal_open_contract;
  if (!c) {
    throw new Error(`Contract ${contractId} not found`);
  }

  const isSold = Boolean(c.is_sold);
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
