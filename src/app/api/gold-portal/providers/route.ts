import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import { getGoldExnessConfig } from "@/lib/goldExness";
import { getGoldMt5Config } from "@/lib/goldMt5";

export const dynamic = "force-dynamic";

export interface GoldProviderInfo {
  id: string;
  name: string;
  status: "ACTIVE" | "AVAILABLE" | "NEEDS_KEY" | "PENDING_APPROVAL" | "NOT_RECOMMENDED";
  freeLimits: string;
  historicalDepth: string;
  realtimeSupport: string;
  note: string;
}

export async function GET(req: NextRequest) {
  const auth = await requireGoldAdmin(req);
  if (!auth.ok) return auth.response;
  const providers: GoldProviderInfo[] = [];

  const [binanceRes, yahooRes, exnessCfg, mt5Cfg] = await Promise.all([
    fetch("https://fapi.binance.com/fapi/v1/ticker/price?symbol=XAUUSDT", {
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch("https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=5d&interval=1d", {
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    })
      .then((r) => r.ok)
      .catch(() => false),
    getGoldExnessConfig().catch(() => null),
    getGoldMt5Config().catch(() => null),
  ]);

  const binancePrice = Number(binanceRes?.price);
  const binanceOk = Number.isFinite(binancePrice);

  // 1. Exness API (Primary Spot XAUUSD)
  providers.push({
    id: "exness_api",
    name: "Exness Web Trading API (XAUUSD)",
    status: exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId ? "ACTIVE" : exnessCfg?.apiKey ? "AVAILABLE" : "NEEDS_KEY",
    freeLimits: "Direct Exness account API (Ed25519 signed)",
    historicalDepth: "Live broker M1–D1 OHLC + spot Bid/Ask",
    realtimeSupport: exnessCfg?.enabled ? "Connected (Live Bid/Ask)" : "Configure in Exness Modal",
    note: "Primary live spot XAUUSD broker feed & order execution.",
  });

  // 2. MetaTrader 5 Bridge
  providers.push({
    id: "mt5_bridge",
    name: "MetaTrader 5 Bridge (XAUUSD)",
    status: mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server ? "ACTIVE" : mt5Cfg?.login ? "AVAILABLE" : "NEEDS_KEY",
    freeLimits: "Direct MT5 terminal bridge",
    historicalDepth: "Broker M1–D1 OHLC + spot Bid/Ask",
    realtimeSupport: mt5Cfg?.enabled ? "Connected (Live Bid/Ask)" : "Configure in MT5 Modal",
    note: "Secondary spot XAUUSD broker feed & order execution.",
  });

  // 3. Binance Futures XAUUSDT (+ PAXGUSDT backfill)
  providers.push({
    id: "binance_xauusdt",
    name: "Binance Futures (XAUUSDT)",
    status: binanceOk ? "ACTIVE" : "AVAILABLE",
    freeLimits: "Free, no API key required (1,500 bars/request)",
    historicalDepth: "1m to 1D back to Aug 2020 (XAUUSDT + PAXGUSDT)",
    realtimeSupport: binancePrice ? `Live ($${binancePrice.toFixed(2)})` : "Real-time 24/7",
    note: "Backup chart/backtest feed when broker feeds are unavailable.",
  });

  // 4. Yahoo Finance GC=F
  const yahooOk = Boolean(yahooRes);

  providers.push({
    id: "yahoo_gcf",
    name: "Yahoo Finance (GC=F Gold Futures)",
    status: yahooOk ? "AVAILABLE" : "NOT_RECOMMENDED",
    freeLimits: "Free, unofficial endpoint (rate-limited if polled fast)",
    historicalDepth: "5+ years Daily (1D), ~60 days 5m/15m",
    realtimeSupport: "10–15 min delayed / futures basis offset vs Spot XAUUSD",
    note: "Useful for multi-year Daily backtesting only; never mixed with live intraday spot without basis adjustment.",
  });

  // 4. Twelve Data
  const hasTwelveKey = Boolean(process.env.TWELVE_DATA_API_KEY);
  providers.push({
    id: "twelve_data",
    name: "Twelve Data (XAU/USD)",
    status: hasTwelveKey ? "ACTIVE" : "NEEDS_KEY",
    freeLimits: "800 API credits/day, 8 calls/minute (Free tier)",
    historicalDepth: "5,000 bars/request on 1m–1D (several years on 1H/1D)",
    realtimeSupport: "1-min updates on free tier; WebSocket requires paid plan",
    note: "Good backup for multi-year XAU/USD spot history if TWELVE_DATA_API_KEY is added.",
  });

  // 5. Alpha Vantage & FMP
  providers.push({
    id: "alpha_vantage",
    name: "Alpha Vantage",
    status: "NOT_RECOMMENDED",
    freeLimits: "25 requests/day (Free tier)",
    historicalDepth: "Daily/Intraday FX/Commodities",
    realtimeSupport: "Too restrictive for live 5m/15m polling (25/day cap)",
    note: "Not suitable for live Gold bot polling due to 25/day limit.",
  });

  providers.push({
    id: "fmp",
    name: "Financial Modeling Prep (FMP)",
    status: "NOT_RECOMMENDED",
    freeLimits: "250 requests/day (Free tier, commodities restricted)",
    historicalDepth: "Limited commodity intraday on free plan",
    realtimeSupport: "Paid tier required for reliable XAUUSD intraday",
    note: "Free tier focuses on US equities; XAUUSD intraday requires paid plan.",
  });

  return NextResponse.json({ success: true, providers });
}
