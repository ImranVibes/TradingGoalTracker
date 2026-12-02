export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "SESSION_TRADING"
  | "ASIAN_LONDON_BREAKOUT"
  | "EMA_CROSS_200"
  | "ICT_OTE_KILLZONE"
  | "CVD_DIVERGENCE"
  | "TREND_PULLBACK"
  | "MACD_IMPULSE"
  | "VOLUME_PROFILE";

export const ALL_GOLD_STRATEGIES: {
  id: GoldStrategyId;
  name: string;
  category: "Trend" | "Breakout" | "Liquidity" | "ICT / SMC" | "Orderflow";
  desc: string;
}[] = [
  {
    id: "LIQUIDITY_FVG",
    name: "Liquidity Sweep + FVG",
    category: "Liquidity",
    desc: "High-conviction sweep rejection + Fair Value Gap displacement + orderflow confirmation",
  },
  {
    id: "ICT_OTE_KILLZONE",
    name: "ICT Killzone + OTE / Discount",
    category: "ICT / SMC",
    desc: "Trades London/NY Killzone MSS & FVG/OB retracements inside Premium/Discount OTE (0.618-0.786)",
  },
  {
    id: "SESSION_TRADING",
    name: "Session Open Expansion",
    category: "Breakout",
    desc: "Trades London & NY open breakouts from the Asian range with orderflow confirmation",
  },
  {
    id: "ASIAN_LONDON_BREAKOUT",
    name: "Asia 00-07 London Breakout",
    category: "Breakout",
    desc: "Marks 00:00-07:00 UTC Asian range and trades clean London breakouts (skips wide ranges)",
  },
  {
    id: "EMA_CROSS_200",
    name: "EMA 50/100 + 200 Trend Cross",
    category: "Trend",
    desc: "Institutional EMA 50/100 crossover aligned with EMA 200 (5m/1H/4H optimized)",
  },
  {
    id: "CVD_DIVERGENCE",
    name: "CVD + Price Divergence",
    category: "Orderflow",
    desc: "Detects Price vs Cumulative Volume Delta exhaustion + Bollinger + EMA200 + Orderflow confirmation (15m/1H/4H optimized)",
  },
  {
    id: "TREND_PULLBACK",
    name: "24h Trend Pullback (EMA21/VWAP)",
    category: "Trend",
    desc: "24-hour trend continuation pullback to EMA21/VWAP aligned with EMA200, ADX, and orderflow across all sessions",
  },
  {
    id: "MACD_IMPULSE",
    name: "MACD + EMA 50/200 Impulse",
    category: "Trend",
    desc: "MACD histogram zero-line flip aligned with EMA 50 & EMA 200, ADX >= 20, and >= 1.1x volume surge (5m & 15m profitable)",
  },
  {
    id: "VOLUME_PROFILE",
    name: "Volume Profile (POC / VAH / VAL)",
    category: "Orderflow",
    desc: "Previous-day Fixed Range Volume Profile (60 rows, 70% VA): trades POC Bounce, Value Area Reversal, and VA Breakout + BOS",
  },
];

export type GoldTimeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

export function getEffectiveStrategiesForTimeframe(
  config: {
    enabledStrategies: GoldStrategyId[];
    strategiesByTimeframe?: Partial<Record<GoldTimeframe, GoldStrategyId[]>>;
  },
  tf: GoldTimeframe
): GoldStrategyId[] {
  const custom = config.strategiesByTimeframe?.[tf];
  if (Array.isArray(custom)) {
    return custom;
  }
  return config.enabledStrategies;
}
