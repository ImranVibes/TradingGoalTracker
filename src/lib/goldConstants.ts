export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "SESSION_TRADING"
  | "ASIAN_LONDON_BREAKOUT"
  | "EMA_CROSS_200"
  | "ICT_OTE_KILLZONE"
  | "CVD_DIVERGENCE"
  | "TREND_PULLBACK"
  | "MACD_IMPULSE"
  | "VOLUME_PROFILE"
  | "DONCHIAN_BREAKOUT"
  | "STRUCTURE_BOS"
  | "SUPERTREND_FLIP"
  | "RSI_DIVERGENCE"
  | "VOLATILITY_SQUEEZE";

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
  {
    id: "DONCHIAN_BREAKOUT",
    name: "Donchian 20 Swing Breakout",
    category: "Breakout",
    desc: "Closed-candle break of the prior 20-bar extreme with EMA200 alignment, ADX, volume and first-breakout confirmation (non-repaint)",
  },
  {
    id: "STRUCTURE_BOS",
    name: "Market Structure BOS / CHoCH",
    category: "ICT / SMC",
    desc: "Confirmed swing-pivot break of structure with higher-low / lower-high validation, displacement and trend alignment (non-repaint)",
  },
  {
    id: "SUPERTREND_FLIP",
    name: "Supertrend ATR Flip",
    category: "Trend",
    desc: "ATR Supertrend(10, 3.0) closed-candle flip aligned with EMA200, ADX and volume - rides the new swing leg (non-repaint)",
  },
  {
    id: "RSI_DIVERGENCE",
    name: "RSI Hidden Divergence + Reclaim",
    category: "Orderflow",
    desc: "Confirmed price/RSI pivot divergence with a closed-candle reclaim through the prior bar and volume expansion (non-repaint)",
  },
  {
    id: "VOLATILITY_SQUEEZE",
    name: "Bollinger Squeeze Expansion",
    category: "Breakout",
    desc: "Bollinger bandwidth squeeze then a closed-candle band break with range/volume expansion - filters dead chop (non-repaint)",
  },
];

export type GoldTimeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";

// Backtest-selected core set: positive on both 5m and 15m in the 2026-08..12
// sample with positive OOS on both. The other strategies stay installed and
// toggleable, but are not force-enabled because they were net negative.
// The pre-swing-pack default. Used only to recognise an untouched legacy
// config so the v3 migration can safely upgrade it without clobbering a
// genuinely custom strategy list.
export const LEGACY_DEFAULT_STRATEGIES: GoldStrategyId[] = [
  "LIQUIDITY_FVG",
  "SESSION_TRADING",
  "ASIAN_LONDON_BREAKOUT",
  "EMA_CROSS_200",
  "CVD_DIVERGENCE",
  "TREND_PULLBACK",
  "MACD_IMPULSE",
  "VOLUME_PROFILE",
];

export const RECOMMENDED_SWING_STRATEGIES: GoldStrategyId[] = [
  "TREND_PULLBACK",
  "SESSION_TRADING",
  "ASIAN_LONDON_BREAKOUT",
  "STRUCTURE_BOS",
  "VOLATILITY_SQUEEZE",
  "ICT_OTE_KILLZONE",
];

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
