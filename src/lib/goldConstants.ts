export type GoldStrategyId =
  | "LIQUIDITY_FVG"
  | "VWAP_EMA_MOMENTUM"
  | "RSI_BB_MEAN_REVERT"
  | "SQUEEZE_BREAKOUT"
  | "TREND_FOLLOWING"
  | "BREAKOUT_RETEST"
  | "PDHL_REVERSAL"
  | "STRUCTURE_REVERSAL"
  | "TREND_PULLBACK"
  | "SESSION_TRADING"
  | "MOMENTUM_TRADING"
  | "EMA_CROSS_200"
  | "ASIAN_LONDON_BREAKOUT";

export const ALL_GOLD_STRATEGIES: {
  id: GoldStrategyId;
  name: string;
  category: "Trend" | "Breakout" | "Liquidity" | "Mean Reversion" | "Momentum";
  desc: string;
}[] = [
  {
    id: "LIQUIDITY_FVG",
    name: "Liquidity Sweep + FVG",
    category: "Liquidity",
    desc: "Detects swing liquidity sweeps followed by Fair Value Gap displacement",
  },
  {
    id: "VWAP_EMA_MOMENTUM",
    name: "VWAP + EMA Momentum",
    category: "Momentum",
    desc: "Rides EMA(9/21/50) alignment above/below session VWAP",
  },
  {
    id: "RSI_BB_MEAN_REVERT",
    name: "RSI + BB Snapback",
    category: "Mean Reversion",
    desc: "Fades overextended Gold spikes at Bollinger extremes (blocked in strong trends)",
  },
  {
    id: "SQUEEZE_BREAKOUT",
    name: "Volatility Squeeze Breakout",
    category: "Breakout",
    desc: "Enters high-volume breakouts after tight Bollinger compression",
  },
  {
    id: "TREND_FOLLOWING",
    name: "Trend Following (MTF)",
    category: "Trend",
    desc: "Follows EMA(21/50/200) + ADX trend aligned with 1H/4H/1D direction",
  },
  {
    id: "BREAKOUT_RETEST",
    name: "Breakout & Retest",
    category: "Breakout",
    desc: "Waits for clean level break, pullback retest, and rejection confirmation",
  },
  {
    id: "PDHL_REVERSAL",
    name: "Prev Day High/Low Reversal",
    category: "Liquidity",
    desc: "Trades sweeps & rejections at Previous Day High (PDH) or Low (PDL)",
  },
  {
    id: "STRUCTURE_REVERSAL",
    name: "Market Structure (CHoCH)",
    category: "Liquidity",
    desc: "Detects Change of Character breaks against prior swing sequence",
  },
  {
    id: "TREND_PULLBACK",
    name: "Trend Pullback (EMA21/VWAP)",
    category: "Trend",
    desc: "Buys/sells pullbacks into dynamic EMA 21 or VWAP during active trends",
  },
  {
    id: "SESSION_TRADING",
    name: "Session Open Expansion",
    category: "Breakout",
    desc: "Trades London & NY open breakouts from the Asian session range",
  },
  {
    id: "MOMENTUM_TRADING",
    name: "MACD + Volume Momentum",
    category: "Momentum",
    desc: "Captures strong impulse legs confirmed by MACD histogram & volume surge",
  },
  {
    id: "EMA_CROSS_200",
    name: "EMA 50/100 + 200 Trend Cross",
    category: "Trend",
    desc: "Classic institutional trend cross: EMA 50/100 crossover aligned with EMA 200",
  },
  {
    id: "ASIAN_LONDON_BREAKOUT",
    name: "Asia 00-07 London Breakout",
    category: "Breakout",
    desc: "Marks 00:00-07:00 UTC Asian range and trades confirmed London breakouts",
  },
];
