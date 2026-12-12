import { NextRequest, NextResponse } from "next/server";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivActiveSymbols, type DerivMarketSymbol } from "@/lib/derivClient";
import { getPocketOptionAssets } from "@/lib/binaryPocketOption";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const PO_FALLBACK_FOREX: Array<{ symbol: string; category: string; isOtc: boolean }> = [
  { symbol: "EURUSD", category: "FOREX", isOtc: false },
  { symbol: "GBPUSD", category: "FOREX", isOtc: false },
  { symbol: "USDJPY", category: "FOREX", isOtc: false },
  { symbol: "EURJPY", category: "FOREX", isOtc: false },
  { symbol: "AUDUSD", category: "FOREX", isOtc: false },
  { symbol: "USDCAD", category: "FOREX", isOtc: false },
  { symbol: "USDCHF", category: "FOREX", isOtc: false },
  { symbol: "NZDUSD", category: "FOREX", isOtc: false },
  { symbol: "EURGBP", category: "FOREX", isOtc: false },
  { symbol: "GBPJPY", category: "FOREX", isOtc: false },
  { symbol: "EURUSD_otc", category: "OTC", isOtc: true },
  { symbol: "GBPUSD_otc", category: "OTC", isOtc: true },
  { symbol: "USDJPY_otc", category: "OTC", isOtc: true },
  { symbol: "EURJPY_otc", category: "OTC", isOtc: true },
  { symbol: "AUDUSD_otc", category: "OTC", isOtc: true },
  { symbol: "USDCAD_otc", category: "OTC", isOtc: true },
  { symbol: "XAUUSD", category: "COMMODITY", isOtc: false },
  { symbol: "XAUUSD_otc", category: "OTC", isOtc: true },
];

function mapPoAssetToSymbol(a: { symbol: string; category?: string; isOtc?: boolean }): DerivMarketSymbol {
  const cat = (a.category || "FOREX").toUpperCase();
  const market =
    cat === "OTC"
      ? "otc"
      : cat === "CRYPTO"
      ? "cryptocurrency"
      : cat === "COMMODITY"
      ? "commodities"
      : cat === "STOCK"
      ? "stocks"
      : cat === "INDEX"
      ? "indices"
      : "forex";
  const uiCategory: DerivMarketSymbol["category"] =
    cat === "CRYPTO"
      ? "Crypto"
      : cat === "COMMODITY"
      ? "Commodities"
      : cat === "FOREX" || cat === "OTC"
      ? "Forex"
      : "Synthetic";
  return {
    symbol: a.symbol,
    label: a.isOtc ? `${a.symbol.replace(/_otc$/i, "")} (OTC)` : a.symbol,
    market,
    submarket: a.isOtc ? "otc_pairs" : market,
    category: uiCategory,
    isOpen: true,
    defaultPayoutPct: 85,
    pip: a.symbol.includes("JPY") ? 0.001 : 0.00001,
  };
}

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const provider = req.nextUrl.searchParams.get("provider");
    const config = await getBinaryBotConfig();

    if (provider === "pocket_option" || config.accountMode === "POCKET_OPTION") {
      const poAssets = await getPocketOptionAssets().catch(() => []);
      const list = poAssets.length > 0 ? poAssets : PO_FALLBACK_FOREX;
      const symbols: DerivMarketSymbol[] = list.map(mapPoAssetToSymbol);
      return NextResponse.json({ success: true, symbols, provider: "POCKET_OPTION" });
    }

    const symbols = await fetchDerivActiveSymbols(config.derivAppId, refresh);
    return NextResponse.json({ success: true, symbols, provider: "DERIV" });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load symbols" },
      { status: 500 }
    );
  }
  });
}
