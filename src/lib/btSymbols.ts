export interface BtSymbolDef {
  symbol: string;
  label: string;
  category: "Metals" | "Forex" | "Crypto" | "Indices";
  provider: "yahoo" | "binance";
  providerTicker: string;
  permanent?: boolean;
}

export const BT_SYMBOL_CATALOG: BtSymbolDef[] = [
  // Metals
  { symbol: "XAUUSD", label: "Gold / USD", category: "Metals", provider: "yahoo", providerTicker: "GC%3DF", permanent: true },
  { symbol: "XAGUSD", label: "Silver / USD", category: "Metals", provider: "yahoo", providerTicker: "SI%3DF" },
  // Forex
  { symbol: "EURUSD", label: "EUR / USD", category: "Forex", provider: "yahoo", providerTicker: "EURUSD%3DX" },
  { symbol: "GBPUSD", label: "GBP / USD", category: "Forex", provider: "yahoo", providerTicker: "GBPUSD%3DX" },
  { symbol: "USDJPY", label: "USD / JPY", category: "Forex", provider: "yahoo", providerTicker: "JPY%3DX" },
  { symbol: "USDCAD", label: "USD / CAD", category: "Forex", provider: "yahoo", providerTicker: "CAD%3DX" },
  { symbol: "AUDUSD", label: "AUD / USD", category: "Forex", provider: "yahoo", providerTicker: "AUDUSD%3DX" },
  { symbol: "USDCHF", label: "USD / CHF", category: "Forex", provider: "yahoo", providerTicker: "CHF%3DX" },
  { symbol: "NZDUSD", label: "NZD / USD", category: "Forex", provider: "yahoo", providerTicker: "NZDUSD%3DX" },
  { symbol: "GBPJPY", label: "GBP / JPY", category: "Forex", provider: "yahoo", providerTicker: "GBPJPY%3DX" },
  { symbol: "EURJPY", label: "EUR / JPY", category: "Forex", provider: "yahoo", providerTicker: "EURJPY%3DX" },
  // Crypto (Binance Spot — 1 full year+)
  { symbol: "BTCUSDT", label: "Bitcoin / USDT", category: "Crypto", provider: "binance", providerTicker: "BTCUSDT" },
  { symbol: "ETHUSDT", label: "Ethereum / USDT", category: "Crypto", provider: "binance", providerTicker: "ETHUSDT" },
  { symbol: "SOLUSDT", label: "Solana / USDT", category: "Crypto", provider: "binance", providerTicker: "SOLUSDT" },
  { symbol: "BNBUSDT", label: "BNB / USDT", category: "Crypto", provider: "binance", providerTicker: "BNBUSDT" },
  { symbol: "XRPUSDT", label: "XRP / USDT", category: "Crypto", provider: "binance", providerTicker: "XRPUSDT" },
  { symbol: "DOGEUSDT", label: "DOGE / USDT", category: "Crypto", provider: "binance", providerTicker: "DOGEUSDT" },
  // Indices & Macro
  { symbol: "NAS100", label: "Nasdaq 100", category: "Indices", provider: "yahoo", providerTicker: "NQ%3DF" },
  { symbol: "SPX500", label: "S&P 500", category: "Indices", provider: "yahoo", providerTicker: "ES%3DF" },
  { symbol: "DXY", label: "US Dollar Index", category: "Indices", provider: "yahoo", providerTicker: "DX-Y.NYB" },
];

export function resolveSymbolDef(rawSymbol: string): BtSymbolDef {
  const sym = rawSymbol.replace(/[^A-Za-z0-9._-]/g, "").toUpperCase() || "XAUUSD";
  const found = BT_SYMBOL_CATALOG.find((x) => x.symbol === sym);
  if (found) return found;
  if (sym.endsWith("USDT") || sym.endsWith("USDC")) {
    return { symbol: sym, label: sym, category: "Crypto", provider: "binance", providerTicker: sym };
  }
  if (/^[A-Z]{6}$/.test(sym)) {
    return { symbol: sym, label: sym, category: "Forex", provider: "yahoo", providerTicker: `${sym}%3DX` };
  }
  return { symbol: sym, label: sym, category: "Indices", provider: "yahoo", providerTicker: encodeURIComponent(sym) };
}
