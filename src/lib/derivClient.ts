import WebSocket from "ws";

export const DEFAULT_DERIV_APP_ID = "1089";
export const DERIV_WS_BASE = "wss://ws.derivws.com/websockets/v3";

export interface DerivMarketSymbol {
  symbol: string;
  label: string;
  category: "Synthetic" | "Forex" | "Crypto" | "Commodities";
  description: string;
  defaultPayoutPct: number;
}

export const DERIV_SYMBOLS: DerivMarketSymbol[] = [
  {
    symbol: "R_100",
    label: "Volatility 100 Index",
    category: "Synthetic",
    description: "24/7 high-volatility synthetic index (100% simulated volatility)",
    defaultPayoutPct: 95,
  },
  {
    symbol: "R_75",
    label: "Volatility 75 Index",
    category: "Synthetic",
    description: "24/7 popular synthetic index with smooth 1m-5m swings",
    defaultPayoutPct: 95,
  },
  {
    symbol: "R_50",
    label: "Volatility 50 Index",
    category: "Synthetic",
    description: "24/7 balanced synthetic index",
    defaultPayoutPct: 95,
  },
  {
    symbol: "1HZ100V",
    label: "Volatility 100 (1s) Index",
    category: "Synthetic",
    description: "Fast 1-second tick synthetic index for 1m-3m binary",
    defaultPayoutPct: 95,
  },
  {
    symbol: "frxEURUSD",
    label: "EUR / USD",
    category: "Forex",
    description: "Major forex pair (market hours Mon-Fri)",
    defaultPayoutPct: 86,
  },
  {
    symbol: "frxXAUUSD",
    label: "Gold / USD",
    category: "Commodities",
    description: "Spot Gold binary contracts (market hours Mon-Fri)",
    defaultPayoutPct: 85,
  },
  {
    symbol: "cryBTCUSD",
    label: "Bitcoin / USD",
    category: "Crypto",
    description: "24/7 Crypto binary contracts",
    defaultPayoutPct: 85,
  },
];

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

function sanitizeAppId(appId?: string): string {
  const cleaned = (appId || "").trim().replace(/[^0-9]/g, "");
  return cleaned.length > 0 ? cleaned : DEFAULT_DERIV_APP_ID;
}

async function derivRpc<T = any>(
  appId: string | undefined,
  requests: Array<Record<string, any>>,
  timeoutMs = 12000
): Promise<T[]> {
  const safeAppId = sanitizeAppId(appId);
  const url = `${DERIV_WS_BASE}?app_id=${encodeURIComponent(safeAppId)}`;

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const results: T[] = new Array(requests.length);
    let currentIndex = 0;
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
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
      ws.send(JSON.stringify({ ...requests[0], req_id: 1 }));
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
          ws.send(JSON.stringify({ ...requests[currentIndex], req_id: currentIndex + 1 }));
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
      if (!settled) {
        finish(new Error("Deriv WebSocket closed unexpectedly"));
      }
    });
  });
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
  count = 120
): Promise<DerivCandle[]> {
  const safeCount = Math.min(Math.max(count, 20), 500);
  const [res] = await derivRpc<any>(appId, [
    {
      ticks_history: symbol,
      adjust_start_time: 1,
      count: safeCount,
      end: "latest",
      granularity: granularitySec,
      style: "candles",
    },
  ]);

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

export async function getDerivProposal(
  appId: string | undefined,
  apiToken: string,
  params: {
    symbol: string;
    direction: "CALL" | "PUT";
    stakeUsd: number;
    durationMinutes: number;
    currency?: string;
  }
): Promise<{ proposalId: string; askPrice: number; payout: number; payoutPct: number }> {
  const token = (apiToken || "").trim();
  const requests: Array<Record<string, any>> = [];
  if (token) {
    requests.push({ authorize: token });
  }
  requests.push({
    proposal: 1,
    amount: Number(params.stakeUsd.toFixed(2)),
    basis: "stake",
    contract_type: params.direction,
    currency: params.currency || "USD",
    duration: Math.min(Math.max(Math.round(params.durationMinutes), 1), 5),
    duration_unit: "m",
    symbol: params.symbol,
  });

  const responses = await derivRpc<any>(appId, requests);
  const propRes = responses[responses.length - 1];
  const p = propRes?.proposal;
  if (!p?.id) {
    throw new Error("Failed to get Deriv contract proposal");
  }
  const askPrice = Number(p.ask_price ?? params.stakeUsd);
  const payout = Number(p.payout ?? askPrice * 1.85);
  const payoutPct = askPrice > 0 ? ((payout - askPrice) / askPrice) * 100 : 85;
  return {
    proposalId: String(p.id),
    askPrice,
    payout,
    payoutPct: Number(payoutPct.toFixed(2)),
  };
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

  const duration = Math.min(Math.max(Math.round(params.durationMinutes), 1), 5);
  const amount = Number(params.stakeUsd.toFixed(2));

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

  // Buy using the proposal ID
  const [, buyRes] = await derivRpc<any>(appId, [
    { authorize: token },
    {
      buy: proposal.id,
      price: Number(proposal.ask_price ?? amount) * 1.05, // small slippage buffer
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
