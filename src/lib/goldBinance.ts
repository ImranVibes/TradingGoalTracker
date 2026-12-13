import crypto from "crypto";
import { getSettingValue, setSettingValue } from "./db";
import { consolidateBinanceGoldPositions } from "./goldRiskGuards";

export const GOLD_BINANCE_KEY = "gold_binance_config_v1";

export interface StoredGoldBinanceConfig {
  enabled: boolean;
  isDemo: boolean;
  label: string;
  symbol: string;
  leverage: number;
  marginType?: "ISOLATED" | "CROSSED";
  maxMarginRatioPct?: number; // e.g. 0.3% of whole capital
  apiKey: string;
  encryptedSecret: string;
}

export interface BinanceGoldPosition {
  positionId: number;
  symbol: string;
  side: "BUY" | "SELL";
  qty: number;
  lots: number;
  entryPrice: number;
  markPrice: number;
  liquidationPrice?: number;
  marginType?: string;
  unrealizedPnl: number;
  stopLoss?: number;
  takeProfit?: number;
  strategy: string;
}

export interface BinanceGoldSnapshot {
  balance: number;
  equity: number;
  unrealizedPnl: number;
  marginUsed: number;
  maintMargin: number;
  marginRatioPct: number;
  marginUsagePct: number;
  freeMargin: number;
  openOrdersCount: number;
  tpOrdersCount: number;
  positions: BinanceGoldPosition[];
  spot: {
    bid: number;
    ask: number;
    mid: number;
    spread: number;
  };
}

function getEncKey(): Buffer {
  const raw = process.env.AUTH_SECRET || process.env.DATABASE_URL || "trading-goal-tracker-gold-binance-secret";
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(":");
  if (parts.length !== 3) return "";
  const [ivHex, tagHex, encHex] = parts;
  const decipher = crypto.createDecipheriv("aes-256-gcm", getEncKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const dec = Buffer.concat([decipher.update(Buffer.from(encHex, "hex")), decipher.final()]);
  return dec.toString("utf8");
}

export async function getGoldBinanceConfig(): Promise<StoredGoldBinanceConfig | null> {
  return getSettingValue<StoredGoldBinanceConfig>(GOLD_BINANCE_KEY);
}

export async function saveGoldBinanceConfig(cfg: StoredGoldBinanceConfig | null): Promise<void> {
  await setSettingValue(GOLD_BINANCE_KEY, cfg);
}

function getBaseUrl(isDemo: boolean): string {
  return isDemo ? "https://demo-fapi.binance.com" : "https://fapi.binance.com";
}

async function signedRequest(
  cfg: StoredGoldBinanceConfig,
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, string | number | boolean> = {}
) {
  const secret = decryptSecret(cfg.encryptedSecret);
  if (!cfg.apiKey || !secret) {
    throw new Error("Binance API key/secret missing");
  }
  const qsParams = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) qsParams.set(k, String(v));
  }
  qsParams.set("recvWindow", "10000");
  qsParams.set("timestamp", String(Date.now()));

  const query = qsParams.toString();
  const signature = crypto.createHmac("sha256", secret).update(query).digest("hex");
  const url = `${getBaseUrl(cfg.isDemo)}${path}?${query}&signature=${signature}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        "X-MBX-APIKEY": cfg.apiKey,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      if (!res.ok) {
        throw new Error(`Binance HTTP ${res.status}: ${text.slice(0, 120)}`);
      }
      throw new Error(`Binance returned non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(data?.msg ? `Binance (${data.code}): ${data.msg}` : `Binance HTTP ${res.status}`);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

const symbolMetaCache: Record<string, { stepSize: number; minQty: number; tickSize: number; minNotional: number; fetchedAt: number }> = {};

async function getSymbolPrecision(isDemo: boolean, symbol: string) {
  const key = `${isDemo ? "demo" : "live"}_${symbol}`;
  const cached = symbolMetaCache[key];
  if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) return cached;

  try {
    const res = await fetch(`${getBaseUrl(isDemo)}/fapi/v1/exchangeInfo`, { cache: "no-store" });
    if (res.ok) {
      const info = await res.json();
      const sym = (info.symbols || []).find((s: any) => s.symbol === symbol);
      if (sym) {
        const lotFilter = (sym.filters || []).find((f: any) => f.filterType === "LOT_SIZE");
        const priceFilter = (sym.filters || []).find((f: any) => f.filterType === "PRICE_FILTER");
        const notionalFilter = (sym.filters || []).find((f: any) => f.filterType === "MIN_NOTIONAL");
        const meta = {
          stepSize: Number(lotFilter?.stepSize || 0.001),
          minQty: Number(lotFilter?.minQty || 0.001),
          tickSize: Number(priceFilter?.tickSize || 0.01),
          minNotional: Number(notionalFilter?.notional || 5),
          fetchedAt: Date.now(),
        };
        symbolMetaCache[key] = meta;
        return meta;
      }
    }
  } catch {}
  return { stepSize: 0.001, minQty: 0.001, tickSize: 0.01, minNotional: 5, fetchedAt: Date.now() };
}

function stepDecimals(step: number): number {
  const s = step.toString();
  if (s.includes("e-")) {
    const exp = Number(s.split("e-")[1]);
    return Number.isFinite(exp) ? exp : 4;
  }
  const dot = s.indexOf(".");
  return dot >= 0 ? s.length - dot - 1 : 0;
}

function roundToStep(val: number, step: number): number {
  if (!Number.isFinite(val)) return 0;
  if (step <= 0) return Number(val.toFixed(4));
  const decimals = stepDecimals(step);
  const stepped = Math.floor(val / step + 1e-9) * step;
  return Number(stepped.toFixed(decimals));
}

function roundUpToStep(val: number, step: number): number {
  if (!Number.isFinite(val)) return 0;
  if (step <= 0) return Number(val.toFixed(4));
  const decimals = stepDecimals(step);
  const stepped = Math.ceil(val / step - 1e-9) * step;
  return Number(stepped.toFixed(decimals));
}

const hedgeModeCache: Record<string, { dualSide: boolean; fetchedAt: number }> = {};

export async function isBinanceHedgeMode(cfg: StoredGoldBinanceConfig): Promise<boolean> {
  const key = `${cfg.isDemo ? "demo" : "live"}:${cfg.apiKey.slice(0, 8)}`;
  const cached = hedgeModeCache[key];
  if (cached && Date.now() - cached.fetchedAt < 60_000) {
    return cached.dualSide;
  }
  try {
    const res = await signedRequest(cfg, "GET", "/fapi/v1/positionSide/dual");
    const dualSide = Boolean(res?.dualSidePosition);
    hedgeModeCache[key] = { dualSide, fetchedAt: Date.now() };
    return dualSide;
  } catch {
    return false;
  }
}

export async function setBinanceGoldLeverage(cfg: StoredGoldBinanceConfig, leverage: number): Promise<void> {
  await signedRequest(cfg, "POST", "/fapi/v1/leverage", {
    symbol: cfg.symbol || "XAUUSDT",
    leverage: Math.max(1, Math.min(100, Math.round(leverage))),
  });
}

export async function setBinanceGoldMarginType(
  cfg: StoredGoldBinanceConfig,
  marginType: "ISOLATED" | "CROSSED"
): Promise<void> {
  try {
    await signedRequest(cfg, "POST", "/fapi/v1/marginType", {
      symbol: cfg.symbol || "XAUUSDT",
      marginType,
    });
  } catch (err: any) {
    // Binance returns -4046 when already on that margin type
    if (!String(err?.message || "").includes("-4046")) throw err;
  }
}

export async function cancelAllBinanceGoldOrders(cfg: StoredGoldBinanceConfig): Promise<void> {
  const symbol = cfg.symbol || "XAUUSDT";
  await Promise.all([
    signedRequest(cfg, "DELETE", "/fapi/v1/allOpenOrders", { symbol }),
    signedRequest(cfg, "DELETE", "/fapi/v1/algoOpenOrders", { symbol }).catch(() => {}),
  ]);
}

export async function cancelSideBinanceGoldOrders(
  cfg: StoredGoldBinanceConfig,
  posSide: "BUY" | "SELL"
): Promise<void> {
  const symbol = cfg.symbol || "XAUUSDT";
  const hedgeMode = await isBinanceHedgeMode(cfg);
  if (!hedgeMode) {
    await cancelAllBinanceGoldOrders(cfg);
    return;
  }
  const targetPosSide = posSide === "BUY" ? "LONG" : "SHORT";
  const [openOrders, algoOrders] = await Promise.all([
    signedRequest(cfg, "GET", "/fapi/v1/openOrders", { symbol }).catch(() => []),
    signedRequest(cfg, "GET", "/fapi/v1/openAlgoOrders", { symbol }).catch(() => []),
  ]);
  const stdList = Array.isArray(openOrders) ? openOrders : [];
  for (const o of stdList) {
    if (String(o.positionSide || "").toUpperCase() === targetPosSide && o.orderId) {
      await signedRequest(cfg, "DELETE", "/fapi/v1/order", { symbol, orderId: o.orderId }).catch(() => {});
    }
  }
  const algoList = Array.isArray(algoOrders) ? algoOrders : (algoOrders as any)?.orders || [];
  for (const o of algoList) {
    if (String(o.positionSide || "").toUpperCase() === targetPosSide && o.algoId) {
      await signedRequest(cfg, "DELETE", "/fapi/v1/algoOrder", { symbol, algoId: o.algoId }).catch(() => {});
    }
  }
}

async function placeMakerTakeProfitOrder(
  cfg: StoredGoldBinanceConfig,
  params: {
    symbol: string;
    side: "BUY" | "SELL";
    price: number;
    quantity: number;
    posSideParam: Record<string, string>;
    reduceOnlyParam: Record<string, string>;
  }
) {
  try {
    return await signedRequest(cfg, "POST", "/fapi/v1/order", {
      symbol: params.symbol,
      side: params.side,
      type: "LIMIT",
      timeInForce: "GTX",
      price: params.price,
      quantity: params.quantity,
      ...params.posSideParam,
      ...params.reduceOnlyParam,
    });
  } catch {
    return await placeConditionalOrder(cfg, {
      symbol: params.symbol,
      side: params.side,
      type: "TAKE_PROFIT_MARKET",
      stopPrice: params.price,
      quantity: params.quantity,
      posSideParam: params.posSideParam,
      reduceOnlyParam: params.reduceOnlyParam,
    });
  }
}

async function placeConditionalOrder(
  cfg: StoredGoldBinanceConfig,
  params: {
    symbol: string;
    side: "BUY" | "SELL";
    type: "STOP_MARKET" | "TAKE_PROFIT_MARKET";
    stopPrice: number;
    quantity?: number;
    closePosition?: boolean;
    posSideParam: Record<string, string>;
    reduceOnlyParam?: Record<string, string>;
  }
) {
  const basePayload: Record<string, string | number | boolean> = {
    symbol: params.symbol,
    side: params.side,
    type: params.type,
    stopPrice: params.stopPrice,
    workingType: "MARK_PRICE",
    ...params.posSideParam,
  };
  if (params.closePosition) {
    basePayload.closePosition = "true";
  } else if (params.quantity) {
    basePayload.quantity = params.quantity;
    if (params.reduceOnlyParam) Object.assign(basePayload, params.reduceOnlyParam);
  }

  try {
    return await signedRequest(cfg, "POST", "/fapi/v1/order", basePayload);
  } catch (err: any) {
    const msg = String(err?.message || "");
    // Binance USD-M Futures migrated conditional orders to /fapi/v1/algoOrder (-4120)
    if (msg.includes("-4120") || msg.toLowerCase().includes("algo")) {
      const algoPayload: Record<string, string | number | boolean> = {
        algoType: "CONDITIONAL",
        symbol: params.symbol,
        side: params.side,
        type: params.type,
        triggerPrice: params.stopPrice,
        workingType: "MARK_PRICE",
        ...params.posSideParam,
      };
      if (params.closePosition) {
        algoPayload.closePosition = "true";
      } else if (params.quantity) {
        algoPayload.quantity = params.quantity;
        if (params.reduceOnlyParam) Object.assign(algoPayload, params.reduceOnlyParam);
      }
      return await signedRequest(cfg, "POST", "/fapi/v1/algoOrder", algoPayload);
    }
    throw err;
  }
}

export async function getBinanceGoldSnapshot(cfg: StoredGoldBinanceConfig): Promise<BinanceGoldSnapshot> {
  const symbol = cfg.symbol || "XAUUSDT";
  const [account, posRisk, openOrders, algoOrders, tickerRes] = await Promise.all([
    signedRequest(cfg, "GET", "/fapi/v2/account"),
    signedRequest(cfg, "GET", "/fapi/v2/positionRisk", { symbol }),
    signedRequest(cfg, "GET", "/fapi/v1/openOrders", { symbol }),
    signedRequest(cfg, "GET", "/fapi/v1/openAlgoOrders", { symbol }).catch(() => []),
    fetch(`${getBaseUrl(cfg.isDemo)}/fapi/v1/ticker/bookTicker?symbol=${symbol}`, { cache: "no-store" }),
  ]);

  const ticker = tickerRes.ok ? await tickerRes.json() : { bidPrice: "0", askPrice: "0" };
  const bid = Number(ticker.bidPrice || 0);
  const ask = Number(ticker.askPrice || 0);
  const mid = bid > 0 && ask > 0 ? Number(((bid + ask) / 2).toFixed(2)) : 0;
  const spread = bid > 0 && ask > 0 ? Number((ask - bid).toFixed(2)) : 0.2;

  const balance = Number(account.totalWalletBalance || 0);
  const unrealizedPnl = Number(account.totalUnrealizedProfit || 0);
  const equity = Number(account.totalMarginBalance || balance + unrealizedPnl);
  const marginUsed = Number(account.totalInitialMargin || 0);
  const maintMargin = Number(account.totalMaintMargin || 0);
  const marginRatioPct = equity > 0 ? Number(((maintMargin / equity) * 100).toFixed(2)) : 0;
  const marginUsagePct = equity > 0 ? Number(((marginUsed / equity) * 100).toFixed(2)) : 0;
  const freeMargin = Number(account.availableBalance || Math.max(0, equity - marginUsed));

  const allAlgo = Array.isArray(algoOrders) ? algoOrders : (algoOrders as any)?.orders || [];
  const normOrders = [
    ...(Array.isArray(openOrders) ? openOrders : []).map((o: any) => {
      const sp = Number(o.stopPrice || 0);
      const px = Number(o.price || 0);
      return {
        type: String(o.type || ""),
        side: String(o.side || ""),
        positionSide: String(o.positionSide || "BOTH").toUpperCase(),
        stopPrice: sp > 0 ? sp : px,
        reduceOnly: Boolean(o.reduceOnly || o.closePosition),
      };
    }),
    ...(Array.isArray(allAlgo) ? allAlgo : []).map((o: any) => {
      const tp = Number(o.triggerPrice || 0);
      const sp = Number(o.stopPrice || 0);
      const px = Number(o.price || 0);
      return {
        type: String(o.orderType || o.type || ""),
        side: String(o.side || ""),
        positionSide: String(o.positionSide || "BOTH").toUpperCase(),
        stopPrice: tp > 0 ? tp : sp > 0 ? sp : px,
        reduceOnly: Boolean(o.reduceOnly || o.closePosition),
      };
    }),
  ];

  const tpOrders = normOrders.filter(
    (o) =>
      o.type === "TAKE_PROFIT_MARKET" ||
      o.type === "TAKE_PROFIT" ||
      (o.type === "LIMIT" && (o.reduceOnly || o.positionSide !== "BOTH"))
  );

  const positions: BinanceGoldPosition[] = (posRisk || [])
    .filter((p: any) => Math.abs(Number(p.positionAmt || 0)) > 0)
    .map((p: any, idx: number) => {
      const amt = Number(p.positionAmt);
      const qty = Math.abs(amt);
      const side: "BUY" | "SELL" = amt > 0 ? "BUY" : "SELL";
      const posSideKey = String(p.positionSide || "BOTH").toUpperCase();
      const closeSide = side === "BUY" ? "SELL" : "BUY";
      const matchSide = (o: (typeof normOrders)[number]) =>
        posSideKey === "BOTH"
          ? o.side === closeSide
          : (o.positionSide === posSideKey || o.positionSide === "BOTH") && o.side === closeSide;
      const slForPos = normOrders.find(
        (o) => matchSide(o) && (o.type === "STOP_MARKET" || o.type === "STOP")
      );
      const matchingTps = tpOrders
        .filter((o) => matchSide(o) && o.stopPrice > 0)
        .sort((a, b) => a.stopPrice - b.stopPrice);
      const tpForPos =
        matchingTps.length > 0 ? matchingTps[Math.floor(matchingTps.length / 2)] : undefined;
      return {
        positionId: side === "BUY" ? 101 : 102,
        symbol: p.symbol,
        side,
        qty,
        lots: Number(qty.toFixed(3)),
        entryPrice: Number(Number(p.entryPrice || 0).toFixed(2)),
        markPrice: Number(Number(p.markPrice || mid).toFixed(2)),
        liquidationPrice: Number(Number(p.liquidationPrice || 0).toFixed(2)) || undefined,
        marginType: String(p.marginType || cfg.marginType || "ISOLATED").toUpperCase(),
        unrealizedPnl: Number(Number(p.unRealizedProfit || 0).toFixed(2)),
        stopLoss: slForPos ? Number(slForPos.stopPrice) : undefined,
        takeProfit: tpForPos ? Number(tpForPos.stopPrice) : undefined,
        strategy: cfg.label || "Binance Futures",
      };
    });

  return {
    balance: Number(balance.toFixed(2)),
    equity: Number(equity.toFixed(2)),
    unrealizedPnl: Number(unrealizedPnl.toFixed(2)),
    marginUsed: Number(marginUsed.toFixed(2)),
    maintMargin: Number(maintMargin.toFixed(2)),
    marginRatioPct,
    marginUsagePct,
    freeMargin: Number(freeMargin.toFixed(2)),
    openOrdersCount: normOrders.length,
    tpOrdersCount: tpOrders.length,
    positions,
    spot: { bid, ask, mid, spread },
  };
}

export async function getBinanceDailyRiskStats(
  cfg: StoredGoldBinanceConfig
): Promise<{ dailyRealizedPnl: number; consecutiveLosses: number }> {
  const symbol = cfg.symbol || "XAUUSDT";
  const now = new Date();
  const utcDayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0);
  try {
    const [pnlRows, commRows] = await Promise.all([
      signedRequest(cfg, "GET", "/fapi/v1/income", {
        symbol,
        incomeType: "REALIZED_PNL",
        startTime: utcDayStart,
        limit: 1000,
      }),
      signedRequest(cfg, "GET", "/fapi/v1/income", {
        symbol,
        incomeType: "COMMISSION",
        startTime: utcDayStart,
        limit: 1000,
      }).catch(() => []),
    ]);

    const pnlList = Array.isArray(pnlRows) ? pnlRows : [];
    const commList = Array.isArray(commRows) ? commRows : [];

    let dailyRealizedPnl = 0;
    for (const row of pnlList) dailyRealizedPnl += Number(row.income || 0);
    for (const row of commList) dailyRealizedPnl += Number(row.income || 0);

    // Group partial fills of the same close (within 2s) so one losing close counts as 1 loss, not N.
    const groupedTrades: number[] = [];
    let curBucketTime = -1;
    for (const row of pnlList) {
      const val = Number(row.income || 0);
      const t = Number(row.time || 0);
      if (groupedTrades.length > 0 && Math.abs(t - curBucketTime) <= 2000) {
        groupedTrades[groupedTrades.length - 1] += val;
      } else {
        groupedTrades.push(val);
        curBucketTime = t;
      }
    }

    let consecutiveLosses = 0;
    for (let i = groupedTrades.length - 1; i >= 0; i--) {
      const val = groupedTrades[i];
      if (val < 0) consecutiveLosses++;
      else if (val > 0) break;
    }
    return {
      dailyRealizedPnl: Number(dailyRealizedPnl.toFixed(2)),
      consecutiveLosses,
    };
  } catch (err: any) {
    console.error("[Binance] Daily risk stats fetch failed:", err?.message || err);
    return { dailyRealizedPnl: 0, consecutiveLosses: 0 };
  }
}

export async function placeBinanceGoldMarketOrder(
  cfg: StoredGoldBinanceConfig,
  params: {
    side: "BUY" | "SELL";
    qtyOz?: number;
    usdAmount?: number;
    midPrice?: number;
    maxSpreadUsd?: number;
    postOnly?: boolean;
    stopLossPrice?: number;
    takeProfitPrice?: number;
    tp1Price?: number;
    tp3Price?: number;
    partialTpEnabled?: boolean;
    partialTp1Pct?: number;
    partialTp2Pct?: number;
  }
) {
  const symbol = cfg.symbol || "XAUUSDT";
  const meta = await getSymbolPrecision(cfg.isDemo, symbol);
  let refPrice = params.midPrice || 0;
  let bestBid = 0;
  let bestAsk = 0;
  try {
    const tRes = await fetch(`${getBaseUrl(cfg.isDemo)}/fapi/v1/ticker/bookTicker?symbol=${symbol}`, { cache: "no-store" });
    if (tRes.ok) {
      const tk = await tRes.json();
      bestBid = Number(tk.bidPrice || 0);
      bestAsk = Number(tk.askPrice || 0);
      if (bestBid > 0 && bestAsk > 0) {
        const liveSpread = Number((bestAsk - bestBid).toFixed(2));
        if (params.maxSpreadUsd && params.maxSpreadUsd > 0 && liveSpread > params.maxSpreadUsd) {
          throw new Error(`Binance live spread ($${liveSpread.toFixed(2)}) exceeds max spread ($${params.maxSpreadUsd.toFixed(2)}).`);
        }
        if (refPrice <= 0) refPrice = (bestBid + bestAsk) / 2;
      }
    }
  } catch (err: any) {
    if (err?.message?.includes("exceeds max spread")) throw err;
  }
  const rawOz =
    params.usdAmount && params.usdAmount > 0 && refPrice > 0
      ? params.usdAmount / refPrice
      : params.qtyOz || meta.minQty;
  let quantity = Math.max(meta.minQty, roundToStep(rawOz, meta.stepSize));
  if (refPrice > 0 && quantity * refPrice < meta.minNotional * 1.05) {
    const decimals = Math.max(0, Math.round(-Math.log10(meta.stepSize)));
    const minNotionalQty = Math.ceil(((meta.minNotional * 1.05) / refPrice) / meta.stepSize) * meta.stepSize;
    quantity = Number(Math.max(meta.minQty, minNotionalQty).toFixed(decimals));
  }

  const hedgeMode = await isBinanceHedgeMode(cfg);
  const posSideParam: Record<string, string> = hedgeMode ? { positionSide: params.side === "BUY" ? "LONG" : "SHORT" } : {};
  const reduceOnlyParam: Record<string, string> = hedgeMode ? {} : { reduceOnly: "true" };

  let order: any;
  const usePostOnly = params.postOnly !== false && bestBid > 0 && bestAsk > 0;
  if (usePostOnly) {
    let filled = false;
    let execQty = 0;
    let lastMakerPrice = roundToStep(params.side === "BUY" ? bestBid : bestAsk, meta.tickSize);
    let saw5022 = false;

    // Try up to 2 Maker (GTX) quotes so fast-moving Gold entries still fill at Maker fee
    for (let quotePass = 0; quotePass < 2 && !filled; quotePass++) {
      if (quotePass > 0) {
        try {
          const tRes = await fetch(`${getBaseUrl(cfg.isDemo)}/fapi/v1/ticker/bookTicker?symbol=${symbol}`, { cache: "no-store" });
          if (tRes.ok) {
            const tk = await tRes.json();
            const b = Number(tk.bidPrice || 0);
            const a = Number(tk.askPrice || 0);
            if (b > 0 && a > 0) {
              bestBid = b;
              bestAsk = a;
            }
          }
        } catch {}
      }

      const spreadTicks = Math.round((bestAsk - bestBid) / meta.tickSize);
      // If a previous pass hit -5022 (price moved through spread), quote strictly at passive top-of-book
      const rawMaker =
        params.side === "BUY"
          ? !saw5022 && spreadTicks >= 2
            ? bestAsk - meta.tickSize
            : bestBid
          : !saw5022 && spreadTicks >= 2
          ? bestBid + meta.tickSize
          : bestAsk;
      lastMakerPrice =
        params.side === "BUY"
          ? roundToStep(rawMaker, meta.tickSize)
          : roundUpToStep(rawMaker, meta.tickSize);

      let limitOrder: any = null;
      try {
        limitOrder = await signedRequest(cfg, "POST", "/fapi/v1/order", {
          symbol,
          side: params.side,
          type: "LIMIT",
          timeInForce: "GTX",
          price: lastMakerPrice,
          quantity,
          ...posSideParam,
        });
      } catch (gtxErr: any) {
        // -5022: Post Only would immediately match -> retry passively on pass 2, or treat as clean GTX_UNFILLED
        if (String(gtxErr?.message || "").includes("-5022")) {
          saw5022 = true;
          if (quotePass === 0) continue;
          throw new Error(`GTX_UNFILLED: Post-Only Maker entry @ $${lastMakerPrice} rejected (-5022, fast market) — skipped cleanly ($0 fee).`);
        }
        throw gtxErr;
      }

      let latestOrderState: any = limitOrder;
      filled = String(limitOrder?.status || "").toUpperCase() === "FILLED";
      execQty = Number(limitOrder?.executedQty || 0);
      for (let attempt = 0; attempt < 3 && !filled; attempt++) {
        await new Promise((r) => setTimeout(r, 700));
        const check = await signedRequest(cfg, "GET", "/fapi/v1/order", {
          symbol,
          orderId: limitOrder.orderId,
        }).catch(() => null);
        if (check) {
          latestOrderState = check;
          execQty = Number(check.executedQty || execQty);
          if (String(check.status || "").toUpperCase() === "FILLED") {
            filled = true;
            order = check;
            break;
          }
        }
      }

      if (!filled && limitOrder?.orderId) {
        const cancelRes = await signedRequest(cfg, "DELETE", "/fapi/v1/order", {
          symbol,
          orderId: limitOrder.orderId,
        }).catch(() => null);
        if (cancelRes) {
          latestOrderState = cancelRes;
          execQty = Math.max(execQty, Number(cancelRes.executedQty || 0));
        }
        if (execQty > 0) {
          // Even partial dust (< minQty) is an open position and MUST get SL/TP protection.
          quantity = Number(execQty.toFixed(stepDecimals(meta.stepSize)));
          order = latestOrderState;
          filled = true;
        }
      }
    }

    if (!filled) {
      throw new Error(`GTX_UNFILLED: Post-Only Maker entry @ $${lastMakerPrice} did not fill — cancelled cleanly ($0 fee).`);
    }
  } else {
    order = await signedRequest(cfg, "POST", "/fapi/v1/order", {
      symbol,
      side: params.side,
      type: "MARKET",
      quantity,
      ...posSideParam,
    });
  }

  const closeSide = params.side === "BUY" ? "SELL" : "BUY";
  if (params.stopLossPrice && params.stopLossPrice > 0) {
    const sl = roundToStep(params.stopLossPrice, meta.tickSize);
    try {
      await placeConditionalOrder(cfg, {
        symbol,
        side: closeSide,
        type: "STOP_MARKET",
        stopPrice: sl,
        closePosition: true,
        posSideParam,
      });
    } catch (slErr: any) {
      // Safety net: NEVER leave a live position open without a Stop Loss
      await closeBinanceGoldPosition(cfg, params.side, quantity, 100).catch(() => {});
      throw new Error(`Stop-Loss placement failed (${slErr?.message || "unknown"}) — position closed immediately for safety.`);
    }
  }

  const tp1Pct = Math.max(10, Math.min(70, params.partialTp1Pct ?? 30));
  const tp2Pct = Math.max(10, Math.min(70, params.partialTp2Pct ?? 30));
  const q1 = roundToStep((quantity * tp1Pct) / 100, meta.stepSize);
  const q2 = roundToStep((quantity * tp2Pct) / 100, meta.stepSize);
  const q3 = roundToStep(quantity - q1 - q2, meta.stepSize);
  const canSplitTp =
    Boolean(params.partialTpEnabled) &&
    Boolean(params.tp1Price && params.tp3Price) &&
    refPrice > 0 &&
    q1 >= meta.minQty &&
    q2 >= meta.minQty &&
    q3 >= meta.minQty &&
    q1 * refPrice >= meta.minNotional &&
    q2 * refPrice >= meta.minNotional &&
    q3 * refPrice >= meta.minNotional;

  if (canSplitTp && params.tp1Price && params.takeProfitPrice && params.tp3Price) {
    await placeMakerTakeProfitOrder(cfg, {
      symbol,
      side: closeSide,
      price: roundToStep(params.tp1Price, meta.tickSize),
      quantity: q1,
      posSideParam,
      reduceOnlyParam,
    });
    await placeMakerTakeProfitOrder(cfg, {
      symbol,
      side: closeSide,
      price: roundToStep(params.takeProfitPrice, meta.tickSize),
      quantity: q2,
      posSideParam,
      reduceOnlyParam,
    });
    await placeMakerTakeProfitOrder(cfg, {
      symbol,
      side: closeSide,
      price: roundToStep(params.tp3Price, meta.tickSize),
      quantity: q3,
      posSideParam,
      reduceOnlyParam,
    });
  } else if (params.takeProfitPrice && params.takeProfitPrice > 0) {
    const tp = roundToStep(params.takeProfitPrice, meta.tickSize);
    await placeMakerTakeProfitOrder(cfg, {
      symbol,
      side: closeSide,
      price: tp,
      quantity,
      posSideParam,
      reduceOnlyParam,
    });
  }

  return { order, quantity };
}

export async function amendBinanceGoldSLTP(
  cfg: StoredGoldBinanceConfig,
  posSide: "BUY" | "SELL",
  stopLossPrice?: number,
  takeProfitPrice?: number
) {
  const symbol = cfg.symbol || "XAUUSDT";
  const meta = await getSymbolPrecision(cfg.isDemo, symbol);
  const hedgeMode = await isBinanceHedgeMode(cfg);
  const targetPosSide = posSide === "BUY" ? "LONG" : "SHORT";
  const posSideParam: Record<string, string> = hedgeMode ? { positionSide: targetPosSide } : {};
  const reduceOnlyParam: Record<string, string> = hedgeMode ? {} : { reduceOnly: "true" };
  const closeSide = posSide === "BUY" ? "SELL" : "BUY";

  // Snapshot existing orders first so we only cancel old SL/TP *after* new ones succeed (zero naked window)
  const [openOrders, algoOrders, snap] = await Promise.all([
    signedRequest(cfg, "GET", "/fapi/v1/openOrders", { symbol }).catch(() => []),
    signedRequest(cfg, "GET", "/fapi/v1/openAlgoOrders", { symbol }).catch(() => []),
    getBinanceGoldSnapshot(cfg).catch(() => null),
  ]);

  const matchesPos = (o: any) =>
    hedgeMode ? String(o.positionSide || "").toUpperCase() === targetPosSide : true;
  const stdList = (Array.isArray(openOrders) ? openOrders : []).filter(matchesPos);
  const algoList = (Array.isArray(algoOrders) ? algoOrders : (algoOrders as any)?.orders || []).filter(matchesPos);

  const isSlType = (t: string) => t === "STOP_MARKET" || t === "STOP";
  const isTpType = (t: string) =>
    t === "TAKE_PROFIT_MARKET" || t === "TAKE_PROFIT" || t === "LIMIT";

  if (stopLossPrice && stopLossPrice > 0) {
    await placeConditionalOrder(cfg, {
      symbol,
      side: closeSide,
      type: "STOP_MARKET",
      stopPrice: roundToStep(stopLossPrice, meta.tickSize),
      closePosition: true,
      posSideParam,
    });
    for (const o of stdList) {
      if (isSlType(String(o.type || "").toUpperCase()) && o.orderId) {
        await signedRequest(cfg, "DELETE", "/fapi/v1/order", { symbol, orderId: o.orderId }).catch(() => {});
      }
    }
    for (const o of algoList) {
      if (isSlType(String(o.orderType || o.type || "").toUpperCase()) && o.algoId) {
        await signedRequest(cfg, "DELETE", "/fapi/v1/algoOrder", { symbol, algoId: o.algoId }).catch(() => {});
      }
    }
  }

  if (takeProfitPrice && takeProfitPrice > 0) {
    const posQty = snap?.positions.find((p) => p.side === posSide)?.qty;
    if (posQty && posQty > 0) {
      await placeMakerTakeProfitOrder(cfg, {
        symbol,
        side: closeSide,
        price: roundToStep(takeProfitPrice, meta.tickSize),
        quantity: posQty,
        posSideParam,
        reduceOnlyParam,
      });
    } else {
      await placeConditionalOrder(cfg, {
        symbol,
        side: closeSide,
        type: "TAKE_PROFIT_MARKET",
        stopPrice: roundToStep(takeProfitPrice, meta.tickSize),
        closePosition: true,
        posSideParam,
      });
    }
    for (const o of stdList) {
      if (isTpType(String(o.type || "").toUpperCase()) && o.orderId) {
        await signedRequest(cfg, "DELETE", "/fapi/v1/order", { symbol, orderId: o.orderId }).catch(() => {});
      }
    }
    for (const o of algoList) {
      if (isTpType(String(o.orderType || o.type || "").toUpperCase()) && o.algoId) {
        await signedRequest(cfg, "DELETE", "/fapi/v1/algoOrder", { symbol, algoId: o.algoId }).catch(() => {});
      }
    }
  }
}

export async function closeBinanceGoldPosition(
  cfg: StoredGoldBinanceConfig,
  posSide: "BUY" | "SELL",
  qtyOz: number,
  closePct = 100
) {
  const symbol = cfg.symbol || "XAUUSDT";
  const meta = await getSymbolPrecision(cfg.isDemo, symbol);
  const hedgeMode = await isBinanceHedgeMode(cfg);
  const posSideParam: Record<string, string> = hedgeMode ? { positionSide: posSide === "BUY" ? "LONG" : "SHORT" } : {};
  const reduceOnlyParam: Record<string, string> = hedgeMode ? {} : { reduceOnly: "true" };
  const rawQty = closePct >= 99 ? qtyOz : (qtyOz * closePct) / 100;
  const quantity = Math.max(meta.minQty, roundToStep(rawQty, meta.stepSize));
  const closeSide = posSide === "BUY" ? "SELL" : "BUY";

  const order = await signedRequest(cfg, "POST", "/fapi/v1/order", {
    symbol,
    side: closeSide,
    type: "MARKET",
    quantity,
    ...posSideParam,
    ...reduceOnlyParam,
  });

  if (closePct >= 99) {
    await cancelSideBinanceGoldOrders(cfg, posSide).catch(() => {});
  }
  return order;
}

export async function getBinanceGoldTrades(cfg: StoredGoldBinanceConfig) {
  const symbol = cfg.symbol || "XAUUSDT";
  const rows = await signedRequest(cfg, "GET", "/fapi/v1/userTrades", { symbol, limit: 100 });
  return consolidateBinanceGoldPositions(rows || []);
}
