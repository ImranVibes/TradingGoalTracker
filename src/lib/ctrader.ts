import WebSocket from "ws";
import crypto from "crypto";
import { getSettingValue, setSettingValue } from "./db";

// cTrader Open API Payload Types (ProtoOAPayloadType)
export const PT = {
  ERROR_RES: 50,
  HEARTBEAT_EVENT: 51,
  APP_AUTH_REQ: 2100,
  APP_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
  NEW_ORDER_REQ: 2106,
  CANCEL_ORDER_REQ: 2108,
  AMEND_SLTP_REQ: 2110,
  CLOSE_POSITION_REQ: 2111,
  SYMBOLS_LIST_REQ: 2114,
  SYMBOLS_LIST_RES: 2115,
  SYMBOL_BY_ID_REQ: 2116,
  SYMBOL_BY_ID_RES: 2117,
  TRADER_REQ: 2121,
  TRADER_RES: 2122,
  RECONCILE_REQ: 2124,
  RECONCILE_RES: 2125,
  EXECUTION_EVENT: 2126,
  SUBSCRIBE_SPOTS_REQ: 2127,
  SUBSCRIBE_SPOTS_RES: 2128,
  SPOT_EVENT: 2131,
  DEAL_LIST_REQ: 2133,
  DEAL_LIST_RES: 2134,
  GET_TRENDBARS_REQ: 2137,
  GET_TRENDBARS_RES: 2138,
  ERROR_OA_RES: 2142,
  ACCOUNT_LIST_REQ: 2149,
  ACCOUNT_LIST_RES: 2150,
} as const;

export const TRENDBAR_PERIOD: Record<string, number> = {
  "1m": 1,
  "2m": 2,
  "3m": 3,
  "4m": 4,
  "5m": 5,
  "10m": 6,
  "15m": 7,
  "30m": 8,
  "1h": 9,
  "4h": 10,
  "12h": 11,
  "1d": 12,
};

export interface CTraderTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
  tokenType?: string;
}

export interface CTraderAccountInfo {
  ctidTraderAccountId: number;
  isLive: boolean;
  traderLogin?: number;
  brokerName?: string;
  depositCurrency?: string;
  balance?: number;
  leverageInCents?: number;
  accountStatus?: string;
}

export interface CTraderActiveSelection {
  ctidTraderAccountId: number;
  isLive: boolean;
  traderLogin?: number;
  brokerName?: string;
}

export interface GoldSymbolMeta {
  symbolId: number;
  symbolName: string;
  digits: number;
  pipPosition: number;
  lotSize: number; // in cents of base unit (e.g. 10000 for 100 oz * 100) or base units
  minVolume: number;
  maxVolume: number;
  stepVolume: number;
}

export interface CTraderPosition {
  positionId: number;
  symbolId: number;
  symbolName: string;
  side: "BUY" | "SELL";
  volumeRaw: number;
  lots: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  swap: number;
  commission: number;
  unrealizedPnl: number;
  openTimestamp: number;
  comment?: string;
}

export interface CTraderDeal {
  dealId: number;
  orderId: number;
  positionId: number;
  side: "BUY" | "SELL";
  lots: number;
  executionPrice: number;
  grossProfit: number;
  commission: number;
  swap: number;
  netPnl: number;
  timestamp: number;
  isClosing: boolean;
}

export interface GoldSpotQuote {
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  updatedAt: number;
  source: "ctrader" | "fallback";
}

export interface GoldCandle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const TOKEN_SETTING_KEY = "ctrader_oauth_tokens";
const ACTIVE_ACCOUNT_KEY = "ctrader_active_account";

export function getCTraderCredentials() {
  const clientId = (process.env.CTRADER_CLIENT_ID || "").trim();
  const clientSecret = (process.env.CTRADER_CLIENT_SECRET || "").trim();
  if (!clientId || !clientSecret) {
    throw new Error("cTrader API credentials (CTRADER_CLIENT_ID / CTRADER_CLIENT_SECRET) are not configured on the server.");
  }
  return { clientId, clientSecret };
}

export function getCTraderAuthUrl(redirectUri: string, state = "gold_portal"): string {
  const { clientId } = getCTraderCredentials();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "trading",
    product: "web",
    state,
  });
  return `https://connect.spotware.com/apps/auth?${params.toString()}`;
}

export async function exchangeCTraderCode(code: string, redirectUri: string): Promise<CTraderTokens> {
  const { clientId, clientSecret } = getCTraderCredentials();
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const res = await fetch(`https://connect.spotware.com/apps/token?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  const data = await res.json();
  if (!res.ok || data.errorCode || !data.accessToken) {
    throw new Error(data.description || data.error_description || data.errorCode || "Failed to exchange cTrader OAuth code");
  }

  const tokens: CTraderTokens = {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn || 2628000) * 1000,
    tokenType: data.tokenType || "bearer",
  };
  await setSettingValue(TOKEN_SETTING_KEY, tokens);
  return tokens;
}

export async function refreshCTraderToken(refreshToken: string): Promise<CTraderTokens> {
  const { clientId, clientSecret } = getCTraderCredentials();
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });

  const res = await fetch(`https://connect.spotware.com/apps/token?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });

  const data = await res.json();
  if (!res.ok || data.errorCode || !data.accessToken) {
    throw new Error(data.description || data.errorCode || "Failed to refresh cTrader token");
  }

  const tokens: CTraderTokens = {
    accessToken: data.accessToken,
    refreshToken: data.refreshToken || refreshToken,
    expiresAt: Date.now() + Number(data.expiresIn || 2628000) * 1000,
    tokenType: data.tokenType || "bearer",
  };
  await setSettingValue(TOKEN_SETTING_KEY, tokens);
  return tokens;
}

export async function getStoredTokens(): Promise<CTraderTokens | null> {
  return getSettingValue<CTraderTokens>(TOKEN_SETTING_KEY);
}

export async function clearStoredCTraderSession(): Promise<void> {
  await setSettingValue(TOKEN_SETTING_KEY, null);
  await setSettingValue(ACTIVE_ACCOUNT_KEY, null);
}

export async function getValidAccessToken(): Promise<string | null> {
  const tokens = await getStoredTokens();
  if (!tokens?.accessToken) return null;
  if (Date.now() > tokens.expiresAt - 5 * 60 * 1000 && tokens.refreshToken) {
    try {
      const refreshed = await refreshCTraderToken(tokens.refreshToken);
      return refreshed.accessToken;
    } catch {
      return tokens.accessToken;
    }
  }
  return tokens.accessToken;
}

export async function getActiveSelection(): Promise<CTraderActiveSelection | null> {
  return getSettingValue<CTraderActiveSelection>(ACTIVE_ACCOUNT_KEY);
}

export async function setActiveSelection(sel: CTraderActiveSelection | null): Promise<void> {
  await setSettingValue(ACTIVE_ACCOUNT_KEY, sel);
}

// ============================================================================
// Persistent WebSocket JSON Client Pool (port 5036)
// ============================================================================
interface PendingReq {
  resolve: (msg: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class CTraderWsSession {
  public readonly isLive: boolean;
  private ws: WebSocket | null = null;
  private connecting: Promise<void> | null = null;
  private appAuthed = false;
  private authedAccounts = new Set<number>();
  private pending = new Map<string, PendingReq>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private symbolCache = new Map<number, GoldSymbolMeta>();
  private spotCache = new Map<number, { bid: number; ask: number; updatedAt: number }>();
  private subscribedSpots = new Set<string>();

  constructor(isLive: boolean) {
    this.isLive = isLive;
  }

  private get wsUrl(): string {
    return this.isLive ? "wss://live.ctraderapi.com:5036" : "wss://demo.ctraderapi.com:5036";
  }

  private async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.appAuthed) {
      return;
    }
    if (this.connecting) {
      return this.connecting;
    }

    this.connecting = (async () => {
      try {
        await this.openSocket();
        await this.authenticateApp();
      } finally {
        this.connecting = null;
      }
    })();

    return this.connecting;
  }

  private openSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws) {
        try {
          this.ws.terminate();
        } catch {}
        this.ws = null;
      }
      this.appAuthed = false;
      this.authedAccounts.clear();
      this.subscribedSpots.clear();

      const ws = new WebSocket(this.wsUrl);
      const timeout = setTimeout(() => {
        ws.terminate();
        reject(new Error(`Timeout connecting to ${this.wsUrl}`));
      }, 12000);

      ws.on("open", () => {
        clearTimeout(timeout);
        this.ws = ws;
        this.startHeartbeat();
        resolve();
      });

      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          this.handleMessage(msg);
        } catch {
          // ignore malformed frames
        }
      });

      ws.on("error", (err) => {
        clearTimeout(timeout);
        reject(err instanceof Error ? err : new Error("WebSocket error"));
      });

      ws.on("close", () => {
        this.stopHeartbeat();
        this.appAuthed = false;
        this.authedAccounts.clear();
        this.subscribedSpots.clear();
        this.ws = null;
        this.pending.forEach((req) => {
          clearTimeout(req.timer);
          req.reject(new Error("cTrader WebSocket connection closed"));
        });
        this.pending.clear();
      });
    });
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(
          JSON.stringify({
            clientMsgId: `hb_${Date.now()}`,
            payloadType: PT.HEARTBEAT_EVENT,
            payload: {},
          })
        );
      }
    }, 20000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private handleMessage(msg: any) {
    if (msg.payloadType === PT.HEARTBEAT_EVENT) return;

    // Live spot price stream update
    if (msg.payloadType === PT.SPOT_EVENT && msg.payload) {
      const symbolId = Number(msg.payload.symbolId);
      const prev = this.spotCache.get(symbolId) || { bid: 0, ask: 0, updatedAt: 0 };
      const bid = msg.payload.bid !== undefined ? Number(msg.payload.bid) / 100000 : prev.bid;
      const ask = msg.payload.ask !== undefined ? Number(msg.payload.ask) / 100000 : prev.ask;
      if (bid > 0 || ask > 0) {
        this.spotCache.set(symbolId, {
          bid: bid || ask,
          ask: ask || bid,
          updatedAt: Date.now(),
        });
      }
      return;
    }

    const msgId = msg.clientMsgId;
    if (msgId && this.pending.has(msgId)) {
      const req = this.pending.get(msgId)!;
      clearTimeout(req.timer);
      this.pending.delete(msgId);

      if (msg.payloadType === PT.ERROR_OA_RES || msg.payloadType === PT.ERROR_RES) {
        const desc = msg.payload?.description || msg.payload?.errorCode || "cTrader API error";
        req.reject(new Error(desc));
      } else {
        req.resolve(msg);
      }
    }
  }

  private sendRaw<T = any>(payloadType: number, payload: Record<string, any>, timeoutMs = 12000): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new Error("cTrader WebSocket is not open"));
      }
      const clientMsgId = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pending.delete(clientMsgId);
        reject(new Error(`cTrader request timeout (payloadType=${payloadType})`));
      }, timeoutMs);

      this.pending.set(clientMsgId, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ clientMsgId, payloadType, payload }));
    });
  }

  private async authenticateApp(): Promise<void> {
    if (this.appAuthed) return;
    const { clientId, clientSecret } = getCTraderCredentials();
    await this.sendRaw(PT.APP_AUTH_REQ, { clientId, clientSecret });
    this.appAuthed = true;
  }

  public async rpc<T = any>(payloadType: number, payload: Record<string, any>, timeoutMs = 12000): Promise<T> {
    await this.ensureConnected();
    return this.sendRaw<T>(payloadType, payload, timeoutMs);
  }

  public async ensureAccountAuth(ctidTraderAccountId: number, accessToken: string): Promise<void> {
    await this.ensureConnected();
    if (this.authedAccounts.has(ctidTraderAccountId)) return;
    await this.sendRaw(PT.ACCOUNT_AUTH_REQ, {
      ctidTraderAccountId,
      accessToken,
    });
    this.authedAccounts.add(ctidTraderAccountId);
  }

  public async getGoldSymbolMeta(ctidTraderAccountId: number, accessToken: string): Promise<GoldSymbolMeta> {
    if (this.symbolCache.has(ctidTraderAccountId)) {
      return this.symbolCache.get(ctidTraderAccountId)!;
    }
    await this.ensureAccountAuth(ctidTraderAccountId, accessToken);
    const listRes = await this.rpc(PT.SYMBOLS_LIST_REQ, {
      ctidTraderAccountId,
      includeArchivedSymbols: false,
    });
    const symbols: any[] = listRes.payload?.symbol || [];
    const goldEntry =
      symbols.find((s) => String(s.symbolName).toUpperCase() === "XAUUSD") ||
      symbols.find((s) => String(s.symbolName).toUpperCase().startsWith("XAUUSD")) ||
      symbols.find((s) => String(s.symbolName).toUpperCase().includes("XAU"));

    if (!goldEntry) {
      throw new Error("XAUUSD symbol not found on this FP Markets cTrader account");
    }

    const detailRes = await this.rpc(PT.SYMBOL_BY_ID_REQ, {
      ctidTraderAccountId,
      symbolId: [Number(goldEntry.symbolId)],
    });
    const full = detailRes.payload?.symbol?.[0] || {};
    const meta: GoldSymbolMeta = {
      symbolId: Number(goldEntry.symbolId),
      symbolName: String(goldEntry.symbolName || "XAUUSD"),
      digits: Number(full.digits ?? 2),
      pipPosition: Number(full.pipPosition ?? 1),
      lotSize: Number(full.lotSize ?? 10000), // cTrader API uses 100 * 100 = 10000 for 1.00 lot of XAUUSD (100 oz)
      minVolume: Number(full.minVolume ?? 100),
      maxVolume: Number(full.maxVolume ?? 1000000),
      stepVolume: Number(full.stepVolume ?? 100),
    };
    this.symbolCache.set(ctidTraderAccountId, meta);
    return meta;
  }

  public async ensureSpotSubscribed(ctidTraderAccountId: number, accessToken: string, symbolId: number): Promise<void> {
    const key = `${ctidTraderAccountId}:${symbolId}`;
    if (this.subscribedSpots.has(key)) return;
    await this.ensureAccountAuth(ctidTraderAccountId, accessToken);
    await this.rpc(PT.SUBSCRIBE_SPOTS_REQ, {
      ctidTraderAccountId,
      symbolId: [symbolId],
      subscribeToSpotTimestamp: true,
    });
    this.subscribedSpots.add(key);
  }

  public getCachedSpot(symbolId: number): { bid: number; ask: number; updatedAt: number } | null {
    return this.spotCache.get(symbolId) || null;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __ctraderPool: { demo: CTraderWsSession; live: CTraderWsSession } | undefined;
}

export function getCTraderSession(isLive: boolean): CTraderWsSession {
  if (!globalThis.__ctraderPool) {
    globalThis.__ctraderPool = {
      demo: new CTraderWsSession(false),
      live: new CTraderWsSession(true),
    };
  }
  return isLive ? globalThis.__ctraderPool.live : globalThis.__ctraderPool.demo;
}

// ============================================================================
// High-level Portal Operations
// ============================================================================

export async function fetchAllLinkedAccounts(accessToken: string): Promise<CTraderAccountInfo[]> {
  // Account list by access token works on either demo or live endpoint and returns both!
  const session = getCTraderSession(false);
  const res = await session.rpc(PT.ACCOUNT_LIST_REQ, { accessToken });
  const rawList: any[] = res.payload?.ctidTraderAccount || [];
  return rawList.map((a) => ({
    ctidTraderAccountId: Number(a.ctidTraderAccountId),
    isLive: Boolean(a.isLive),
    traderLogin: a.traderLogin ? Number(a.traderLogin) : undefined,
    brokerName: a.brokerTitleShort || "FP Markets",
    depositCurrency: a.depositCurrency || "USD",
    balance: a.balance !== undefined ? Number(a.balance) / 100 : undefined,
    leverageInCents: a.leverageInCents ? Number(a.leverageInCents) : undefined,
    accountStatus: a.accountStatus || "ACTIVE",
  }));
}

export async function fetchAccountSnapshot(ctidTraderAccountId: number, isLive: boolean, accessToken: string) {
  const session = getCTraderSession(isLive);
  await session.ensureAccountAuth(ctidTraderAccountId, accessToken);

  const [traderRes, reconcileRes, symbolMeta] = await Promise.all([
    session.rpc(PT.TRADER_REQ, { ctidTraderAccountId }),
    session.rpc(PT.RECONCILE_REQ, { ctidTraderAccountId }),
    session.getGoldSymbolMeta(ctidTraderAccountId, accessToken),
  ]);

  await session.ensureSpotSubscribed(ctidTraderAccountId, accessToken, symbolMeta.symbolId);
  const spot = session.getCachedSpot(symbolMeta.symbolId);

  const trader = traderRes.payload?.trader || {};
  const moneyDivisor = Math.pow(10, Number(trader.moneyDigits ?? 2));
  const balance = Number(trader.balance || 0) / moneyDivisor;
  const leverage = Number(trader.leverageInCents || 10000) / 100;

  const rawPositions: any[] = reconcileRes.payload?.position || [];
  const positions: CTraderPosition[] = rawPositions.map((p) => {
    const tradeData = p.tradeData || {};
    const volRaw = Number(tradeData.volume || 0);
    const lots = Number((volRaw / symbolMeta.lotSize).toFixed(2));
    const side: "BUY" | "SELL" = Number(tradeData.tradeSide) === 2 || tradeData.tradeSide === "SELL" ? "SELL" : "BUY";
    const entryPrice = Number(p.price || 0);
    const currentRef = spot ? (side === "BUY" ? spot.bid : spot.ask) : entryPrice;
    const contractOz = lots * 100;
    const rawFloating =
      currentRef > 0 && entryPrice > 0
        ? (side === "BUY" ? currentRef - entryPrice : entryPrice - currentRef) * contractOz
        : 0;
    const swap = Number(p.swap || 0) / moneyDivisor;
    const commission = Number(p.commission || 0) / moneyDivisor;

    return {
      positionId: Number(p.positionId),
      symbolId: Number(tradeData.symbolId || symbolMeta.symbolId),
      symbolName: Number(tradeData.symbolId) === symbolMeta.symbolId ? symbolMeta.symbolName : `SYM#${tradeData.symbolId}`,
      side,
      volumeRaw: volRaw,
      lots,
      entryPrice,
      stopLoss: p.stopLoss ? Number(p.stopLoss) : undefined,
      takeProfit: p.takeProfit ? Number(p.takeProfit) : undefined,
      swap,
      commission,
      unrealizedPnl: Number((rawFloating + swap + commission).toFixed(2)),
      openTimestamp: Number(tradeData.openTimestamp || Date.now()),
      comment: tradeData.comment || undefined,
    };
  });

  const unrealizedTotal = positions.reduce((sum, p) => sum + p.unrealizedPnl, 0);
  const equity = Number((balance + unrealizedTotal).toFixed(2));
  const usedMargin = Number(
    positions
      .reduce((sum, p) => sum + (p.lots * 100 * p.entryPrice) / Math.max(1, leverage), 0)
      .toFixed(2)
  );
  const freeMargin = Number(Math.max(0, equity - usedMargin).toFixed(2));

  return {
    ctidTraderAccountId,
    isLive,
    traderLogin: Number(trader.traderLogin || ctidTraderAccountId),
    balance: Number(balance.toFixed(2)),
    equity,
    usedMargin,
    freeMargin,
    leverage,
    symbolMeta,
    spot: spot
      ? {
          bid: spot.bid,
          ask: spot.ask,
          mid: Number(((spot.bid + spot.ask) / 2).toFixed(2)),
          spread: Number((spot.ask - spot.bid).toFixed(2)),
          updatedAt: spot.updatedAt,
          source: "ctrader" as const,
        }
      : null,
    positions,
    pendingOrders: reconcileRes.payload?.order || [],
  };
}

export async function fetchCTraderGoldCandles(
  ctidTraderAccountId: number,
  isLive: boolean,
  accessToken: string,
  timeframe: string,
  count = 200
): Promise<GoldCandle[]> {
  const session = getCTraderSession(isLive);
  const symbolMeta = await session.getGoldSymbolMeta(ctidTraderAccountId, accessToken);
  const period = TRENDBAR_PERIOD[timeframe] || TRENDBAR_PERIOD["5m"];

  const minutesPerBar =
    timeframe === "1m" ? 1 : timeframe === "5m" ? 5 : timeframe === "15m" ? 15 : timeframe === "30m" ? 30 : 60;
  const toTimestamp = Date.now();
  const fromTimestamp = toTimestamp - count * minutesPerBar * 60 * 1000;

  const res = await session.rpc(PT.GET_TRENDBARS_REQ, {
    ctidTraderAccountId,
    fromTimestamp,
    toTimestamp,
    period,
    symbolId: symbolMeta.symbolId,
    count,
  });

  const bars: any[] = res.payload?.trendbar || [];
  return bars
    .map((b) => {
      const low = Number(b.low || 0) / 100000;
      const open = low + Number(b.deltaOpen || 0) / 100000;
      const high = low + Number(b.deltaHigh || 0) / 100000;
      const close = low + Number(b.deltaClose || 0) / 100000;
      const time = Number(b.utcTimestampInMinutes || 0) * 60;
      return {
        time,
        open: Number(open.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        close: Number(close.toFixed(2)),
        volume: Number(b.volume || 0),
      };
    })
    .filter((c) => c.time > 0 && c.close > 0)
    .sort((a, b) => a.time - b.time);
}

export async function fetchRecentDeals(
  ctidTraderAccountId: number,
  isLive: boolean,
  accessToken: string,
  hoursBack = 48
): Promise<CTraderDeal[]> {
  const session = getCTraderSession(isLive);
  const symbolMeta = await session.getGoldSymbolMeta(ctidTraderAccountId, accessToken);
  const toTimestamp = Date.now();
  const fromTimestamp = toTimestamp - hoursBack * 60 * 60 * 1000;

  const res = await session.rpc(PT.DEAL_LIST_REQ, {
    ctidTraderAccountId,
    fromTimestamp,
    toTimestamp,
    maxRows: 50,
  });

  const rawDeals: any[] = res.payload?.deal || [];
  return rawDeals
    .filter((d) => Number(d.symbolId) === symbolMeta.symbolId)
    .map((d) => {
      const closeDetail = d.closePositionDetail;
      const divisor = Math.pow(10, Number(closeDetail?.moneyDigits ?? d.moneyDigits ?? 2));
      const grossProfit = closeDetail ? Number(closeDetail.grossProfit || 0) / divisor : 0;
      const commission = Number((closeDetail?.commission ?? d.commission) || 0) / divisor;
      const swap = closeDetail ? Number(closeDetail.swap || 0) / divisor : 0;
      const lots = Number((Number(d.filledVolume || d.volume || 0) / symbolMeta.lotSize).toFixed(2));
      const side: "BUY" | "SELL" = Number(d.tradeSide) === 2 || d.tradeSide === "SELL" ? "SELL" : "BUY";
      return {
        dealId: Number(d.dealId),
        orderId: Number(d.orderId),
        positionId: Number(d.positionId),
        side,
        lots,
        executionPrice: Number(d.executionPrice || 0),
        grossProfit: Number(grossProfit.toFixed(2)),
        commission: Number(commission.toFixed(2)),
        swap: Number(swap.toFixed(2)),
        netPnl: Number((grossProfit + commission + swap).toFixed(2)),
        timestamp: Number(d.executionTimestamp || 0),
        isClosing: Boolean(closeDetail),
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp);
}

export async function placeCTraderMarketOrder(params: {
  ctidTraderAccountId: number;
  isLive: boolean;
  accessToken: string;
  side: "BUY" | "SELL";
  lots: number;
  stopLossDistance?: number; // in USD price distance (e.g. 4.50)
  takeProfitDistance?: number; // in USD price distance (e.g. 9.00)
  comment?: string;
}) {
  const session = getCTraderSession(params.isLive);
  const meta = await session.getGoldSymbolMeta(params.ctidTraderAccountId, params.accessToken);

  const rawVol = Math.round(params.lots * meta.lotSize);
  const clampedVol = Math.max(meta.minVolume, Math.min(meta.maxVolume, Math.round(rawVol / meta.stepVolume) * meta.stepVolume));

  const payload: Record<string, any> = {
    ctidTraderAccountId: params.ctidTraderAccountId,
    symbolId: meta.symbolId,
    orderType: 1, // MARKET
    tradeSide: params.side === "BUY" ? 1 : 2,
    volume: clampedVol,
    comment: (params.comment || "GoldPortal").slice(0, 64),
  };

  if (params.stopLossDistance && params.stopLossDistance > 0) {
    payload.relativeStopLoss = Math.round(params.stopLossDistance * 100000);
  }
  if (params.takeProfitDistance && params.takeProfitDistance > 0) {
    payload.relativeTakeProfit = Math.round(params.takeProfitDistance * 100000);
  }

  return session.rpc(PT.NEW_ORDER_REQ, payload);
}

export async function amendCTraderPositionSLTP(params: {
  ctidTraderAccountId: number;
  isLive: boolean;
  accessToken: string;
  positionId: number;
  stopLoss?: number;
  takeProfit?: number;
}) {
  const session = getCTraderSession(params.isLive);
  await session.ensureAccountAuth(params.ctidTraderAccountId, params.accessToken);
  const payload: Record<string, any> = {
    ctidTraderAccountId: params.ctidTraderAccountId,
    positionId: params.positionId,
  };
  if (params.stopLoss !== undefined && params.stopLoss > 0) {
    payload.stopLoss = Number(params.stopLoss.toFixed(2));
  }
  if (params.takeProfit !== undefined && params.takeProfit > 0) {
    payload.takeProfit = Number(params.takeProfit.toFixed(2));
  }
  return session.rpc(PT.AMEND_SLTP_REQ, payload);
}

export async function closeCTraderPosition(params: {
  ctidTraderAccountId: number;
  isLive: boolean;
  accessToken: string;
  positionId: number;
  volumeRaw: number;
}) {
  const session = getCTraderSession(params.isLive);
  await session.ensureAccountAuth(params.ctidTraderAccountId, params.accessToken);
  return session.rpc(PT.CLOSE_POSITION_REQ, {
    ctidTraderAccountId: params.ctidTraderAccountId,
    positionId: params.positionId,
    volume: params.volumeRaw,
  });
}

const YF_INTERVAL_MAP: Record<string, { interval: string; range: string }> = {
  "1m": { interval: "1m", range: "1d" },
  "3m": { interval: "2m", range: "5d" },
  "5m": { interval: "5m", range: "5d" },
  "15m": { interval: "15m", range: "1mo" },
  "30m": { interval: "30m", range: "1mo" },
  "1h": { interval: "1h", range: "3mo" },
  "4h": { interval: "1h", range: "6mo" },
  "1d": { interval: "1d", range: "2y" },
};

async function fetchYahooGoldCandles(timeframe: string, limit = 200): Promise<GoldCandle[]> {
  const cfg = YF_INTERVAL_MAP[timeframe] || YF_INTERVAL_MAP["5m"];
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=${encodeURIComponent(cfg.interval)}&range=${encodeURIComponent(cfg.range)}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const json: any = await res.json().catch(() => null);
    const result = json?.chart?.result?.[0];
    const timestamps: number[] = result?.timestamp || [];
    const q = result?.indicators?.quote?.[0];
    if (!Array.isArray(timestamps) || !q) return [];
    const out: GoldCandle[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const t = Number(timestamps[i]);
      const o = Number(q.open?.[i]);
      const h = Number(q.high?.[i]);
      const l = Number(q.low?.[i]);
      const c = Number(q.close?.[i]);
      const v = Number(q.volume?.[i] || 0);
      if (Number.isFinite(t) && t > 0 && Number.isFinite(c) && c > 0 && Number.isFinite(o) && o > 0) {
        out.push({
          time: t,
          open: o,
          high: Math.max(h || c, o, c),
          low: Math.min(l || c, o, c),
          close: c,
          volume: Number.isFinite(v) ? v : 0,
        });
      }
    }
    return out.slice(-limit);
  } catch {
    return [];
  }
}

// Public fallback Gold feed (Yahoo Finance Gold XAUUSD primary, Binance emergency backup only)
export async function fetchFallbackGoldCandles(timeframe: string, limit = 200): Promise<GoldCandle[]> {
  const yfCandles = await fetchYahooGoldCandles(timeframe, limit);
  if (yfCandles.length > 20) {
    return yfCandles;
  }

  const binanceInterval = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1d"].includes(timeframe) ? timeframe : "5m";
  const url = `https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT&interval=${binanceInterval}&limit=${limit}`;

  // The 24/7 background worker calls this every cycle. A transient network/DNS
  // hiccup must never reject the promise and abort the whole trading cycle.
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) {
        console.warn(`[GoldFeed] Emergency fallback ${timeframe} returned HTTP ${res.status}`);
        return [];
      }
      const data: any[] = await res.json();
      if (!Array.isArray(data)) {
        return [];
      }
      return data.map((k) => ({
        time: Math.floor(Number(k[0]) / 1000),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]),
      }));
    } catch (err: any) {
      const cause = err?.cause?.code || err?.cause?.message || err?.name || err?.message || "unknown error";
      if (attempt === 2) {
        console.error(
          `[GoldFeed] Fallback ${timeframe} fetch failed after retry (${cause}) — cycle will continue without fresh candles`
        );
        return [];
      }
      console.warn(`[GoldFeed] Fallback ${timeframe} fetch failed (${cause}), retrying…`);
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
  }
  return [];
}
