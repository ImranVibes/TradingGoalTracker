/**
 * Comprehensive list of Quotex-tradable forex pairs (majors, crosses, exotics)
 * plus common commodities/crypto. Used by the Quotex Desk pair selector so the
 * user can choose ALL pairs instead of a hard-coded 10.
 */

export interface QxPairMeta {
  symbol: string;
  label: string;
  category: "MAJOR" | "CROSS" | "EXOTIC" | "COMMODITY" | "CRYPTO";
  isOtc?: boolean;
}

export const QX_FOREX_PAIRS: QxPairMeta[] = [
  // Majors
  { symbol: "EURUSD", label: "EUR / USD", category: "MAJOR" },
  { symbol: "GBPUSD", label: "GBP / USD", category: "MAJOR" },
  { symbol: "USDJPY", label: "USD / JPY", category: "MAJOR" },
  { symbol: "USDCHF", label: "USD / CHF", category: "MAJOR" },
  { symbol: "USDCAD", label: "USD / CAD", category: "MAJOR" },
  { symbol: "AUDUSD", label: "AUD / USD", category: "MAJOR" },
  { symbol: "NZDUSD", label: "NZD / USD", category: "MAJOR" },
  // Crosses
  { symbol: "EURGBP", label: "EUR / GBP", category: "CROSS" },
  { symbol: "EURJPY", label: "EUR / JPY", category: "CROSS" },
  { symbol: "GBPJPY", label: "GBP / JPY", category: "CROSS" },
  { symbol: "EURCHF", label: "EUR / CHF", category: "CROSS" },
  { symbol: "EURAUD", label: "EUR / AUD", category: "CROSS" },
  { symbol: "EURCAD", label: "EUR / CAD", category: "CROSS" },
  { symbol: "EURNZD", label: "EUR / NZD", category: "CROSS" },
  { symbol: "GBPCHF", label: "GBP / CHF", category: "CROSS" },
  { symbol: "GBPAUD", label: "GBP / AUD", category: "CROSS" },
  { symbol: "GBPCAD", label: "GBP / CAD", category: "CROSS" },
  { symbol: "GBPNZD", label: "GBP / NZD", category: "CROSS" },
  { symbol: "AUDJPY", label: "AUD / JPY", category: "CROSS" },
  { symbol: "CADJPY", label: "CAD / JPY", category: "CROSS" },
  { symbol: "CHFJPY", label: "CHF / JPY", category: "CROSS" },
  { symbol: "NZDJPY", label: "NZD / JPY", category: "CROSS" },
  { symbol: "AUDCHF", label: "AUD / CHF", category: "CROSS" },
  { symbol: "AUDCAD", label: "AUD / CAD", category: "CROSS" },
  { symbol: "AUDNZD", label: "AUD / NZD", category: "CROSS" },
  { symbol: "CADCHF", label: "CAD / CHF", category: "CROSS" },
  { symbol: "NZDCHF", label: "NZD / CHF", category: "CROSS" },
  { symbol: "NZDCAD", label: "NZD / CAD", category: "CROSS" },
  // Exotics
  { symbol: "USDTRY", label: "USD / TRY", category: "EXOTIC" },
  { symbol: "USDMXN", label: "USD / MXN", category: "EXOTIC" },
  { symbol: "USDZAR", label: "USD / ZAR", category: "EXOTIC" },
  { symbol: "USDSGD", label: "USD / SGD", category: "EXOTIC" },
  { symbol: "USDHKD", label: "USD / HKD", category: "EXOTIC" },
  { symbol: "USDNOK", label: "USD / NOK", category: "EXOTIC" },
  { symbol: "USDSEK", label: "USD / SEK", category: "EXOTIC" },
  { symbol: "USDDKK", label: "USD / DKK", category: "EXOTIC" },
  { symbol: "USDPLN", label: "USD / PLN", category: "EXOTIC" },
  { symbol: "USDHUF", label: "USD / HUF", category: "EXOTIC" },
  { symbol: "USDCZK", label: "USD / CZK", category: "EXOTIC" },
  { symbol: "USDTHB", label: "USD / THB", category: "EXOTIC" },
  { symbol: "EURTRY", label: "EUR / TRY", category: "EXOTIC" },
  { symbol: "EURZAR", label: "EUR / ZAR", category: "EXOTIC" },
  { symbol: "EURMXN", label: "EUR / MXN", category: "EXOTIC" },
  { symbol: "GBPTRY", label: "GBP / TRY", category: "EXOTIC" },
  // Commodities
  { symbol: "XAUUSD", label: "Gold / USD", category: "COMMODITY" },
  { symbol: "XAGUSD", label: "Silver / USD", category: "COMMODITY" },
  { symbol: "XPTUSD", label: "Platinum / USD", category: "COMMODITY" },
  { symbol: "USOIL", label: "US Oil", category: "COMMODITY" },
  { symbol: "UKOIL", label: "UK Oil", category: "COMMODITY" },
  { symbol: "NGAS", label: "Natural Gas", category: "COMMODITY" },
  // Crypto
  { symbol: "BTCUSD", label: "BTC / USD", category: "CRYPTO" },
  { symbol: "ETHUSD", label: "ETH / USD", category: "CRYPTO" },
  { symbol: "LTCUSD", label: "LTC / USD", category: "CRYPTO" },
  { symbol: "XRPUSD", label: "XRP / USD", category: "CRYPTO" },
  { symbol: "SOLUSD", label: "SOL / USD", category: "CRYPTO" },
];

export const QX_ALL_PAIR_SYMBOLS: string[] = QX_FOREX_PAIRS.map((p) => p.symbol);

export function filterPairsByPayout(
  symbols: string[],
  payouts: Record<string, number>,
  minPayoutPct: number
): string[] {
  const min = Math.max(0, Number(minPayoutPct) || 0);
  return symbols.filter((s) => {
    const p = payouts[s];
    if (p === undefined || p === null) return true; // unknown -> keep, user can decide
    return Number(p) >= min;
  });
}

export function withOtcVariants(symbols: string[]): string[] {
  const out = new Set<string>();
  for (const s of symbols) {
    out.add(s);
    out.add(`${s}_otc`);
  }
  return Array.from(out);
}
