import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { getActiveSelection, getValidAccessToken } from "@/lib/ctrader";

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
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;
  const providers: GoldProviderInfo[] = [];

  // 1. Binance Futures XAUUSDT
  let binanceOk = false;
  let binancePrice: number | null = null;
  try {
    const r = await fetch("https://fapi.binance.com/fapi/v1/ticker/price?symbol=XAUUSDT", {
      cache: "no-store",
    });
    if (r.ok) {
      const d = await r.json();
      binancePrice = Number(d.price);
      binanceOk = Number.isFinite(binancePrice);
    }
  } catch {}

  providers.push({
    id: "binance_xauusdt",
    name: "Binance Futures (XAUUSDT)",
    status: binanceOk ? "ACTIVE" : "AVAILABLE",
    freeLimits: "Free, no API key required (1,500 bars/request)",
    historicalDepth: "1m to 1D back to Dec 11, 2025 (500k+ 1m bars)",
    realtimeSupport: binancePrice ? `Live ($${binancePrice.toFixed(2)})` : "Real-time 24/7",
    note: "Primary consistent feed for Engine Chart, indicators & intraday signals when cTrader is disconnected.",
  });

  // 2. FP Markets cTrader
  const accessToken = await getValidAccessToken();
  const active = await getActiveSelection();
  providers.push({
    id: "fpmarkets_ctrader",
    name: "FP Markets cTrader (XAUUSD)",
    status: accessToken && active ? "ACTIVE" : "PENDING_APPROVAL",
    freeLimits: "Free Spotware Open API (requires approved cTrader app)",
    historicalDepth: "Broker tick & trendbar history (M1–D1)",
    realtimeSupport: accessToken && active ? "Connected (Live Bid/Ask)" : "Waiting cTrader OAuth / Approval",
    note: "Used for real broker execution & live Bid/Ask spread once cTrader app is approved.",
  });

  // 3. Yahoo Finance GC=F
  let yahooOk = false;
  try {
    const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/GC=F?range=5d&interval=1d", {
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
    });
    yahooOk = r.ok;
  } catch {}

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
