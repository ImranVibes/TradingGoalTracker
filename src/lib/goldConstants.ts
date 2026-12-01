export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "SESSION_TRADING"
  | "ASIAN_LONDON_BREAKOUT"
  | "EMA_CROSS_200";

export const ALL_GOLD_STRATEGIES: {
  id: GoldStrategyId;
  name: string;
  category: "Trend" | "Breakout" | "Liquidity";
  desc: string;
}[] = [
  {
    id: "LIQUIDITY_FVG",
    name: "Liquidity Sweep + FVG",
    category: "Liquidity",
    desc: "High-conviction sweep rejection + Fair Value Gap displacement + orderflow confirmation",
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
    desc: "Institutional EMA 50/100 crossover aligned with EMA 200 & ADX trend filter",
  },
];
