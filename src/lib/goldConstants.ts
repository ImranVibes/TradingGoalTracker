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
  | "VOLATILITY_SQUEEZE"
  | "NY_OPENING_RANGE"
  | "KELTNER_BREAKOUT"
  | "ICHIMOKU_TREND"
  | "TRIPLE_SCREEN"
  | "RANGE_RETEST"
  | "VWAP_REVERSION"
  | "PIVOT_LEVEL_FADE"
  | "VOLUME_CLIMAX"
  | "ADX_DI_CROSS"
  | "ENGULFING_LEVEL"
  | "SR_BOUNCE_ZONE"
  | "ORDER_BLOCK_RETEST"
  | "WEEKLY_HL_SWEEP"
  | "DOUBLE_TOP_BOTTOM"
  | "TRENDLINE_BREAK_RETEST"
  | "PINBAR_AT_SR"
  | "INSIDE_BAR_BREAKOUT"
  | "ROUND_NUMBER_SWEEP"
  | "LONDON_FIX_REVERSAL"
  | "DXY_INVERSE_CONFLUENCE"
  | "KALMAN_OU_REGIME"
  | "SCORED_FVG_OB"
  | "MTF_DONCHIAN_VOL"
  | "SQUEEZE_KALMAN_BREAK"
  | "SCALP_COMPRESSION_BREAKOUT"
  | "SCALP_BB_RSI_SNAPBACK"
  | "SCALP_MTF_EMA_PULLBACK"
  | "SCALP_SESSION_ORB"
  | "SCALP_VWAP_SNAP"
  | "SCALP_FVG_TAP"
  | "SCALP_SWEEP_RECLAIM"
  | "SCALP_STOCH_PULLBACK"
  | "SCALP_KELTNER_SNAP"
  | "SCALP_ENGULF_FLOW"
  | "SCALP_M15_IB_BREAK"
  | "SCALP_H1_M15_CONFLUENCE"
  | "SCALP_H1_PB_ENGULF"
  | "SCALP_DOUBLE_IB_BREAK"
  | "SCALP_LONDON_FIX_REV"
  | "SCALP_VOL_THRUST_RETRACE"
  | "NR7_BREAKOUT"
  | "EMA9_20_CROSS"
  | "SCALP_SILVER_BULLET_NY"
  | "UT_BOT_EMA_ADX"
  | "MACD_PULLBACK_PRO"
  | "SWING_MIGRATION"
  | "OVERNIGHT_RANGE_BREAK"
  | "GOLDEN_SWAP"
  | "ZZ_VOLATILITY_CONFIRMED"
  | "DAILY_PA_EA"
  | "SCALP_ELITE_ALGO_13"
  | "ELITE_ALGO_13_INTRADAY"
  | "FISHER_M11_11M"
  | "ONE_MIN_SHOT"
  | "JANUARY_STRATEGY"
  // Not a real strategy: id for the 24/7 monitor pulse signal so it never borrows a real
  // strategy's name in the feed, stats or Telegram.
  | "LIVE_FLOW_MONITOR";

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
  { id: "NY_OPENING_RANGE", name: "NY Opening Range Breakout", category: "Breakout", desc: "13:00-13:30 UTC opening range, traded only after the range closes (non-repaint)" },
  { id: "KELTNER_BREAKOUT", name: "Keltner Channel Breakout", category: "Breakout", desc: "EMA20 +/- 2xATR channel break with EMA200 regime filter (non-repaint)" },
  { id: "ICHIMOKU_TREND", name: "Ichimoku Cloud + TK Cross", category: "Trend", desc: "Price outside the projected cloud with a fresh Tenkan/Kijun cross (non-repaint)" },
  { id: "TRIPLE_SCREEN", name: "Triple Screen Pullback", category: "Trend", desc: "EMA200 bias, RSI pullback reset, then a trigger close beyond the prior bar (non-repaint)" },
  { id: "RANGE_RETEST", name: "Break & Retest PDH/PDL", category: "Breakout", desc: "Prior-day high/low broken then defended on the retest (non-repaint)" },
  { id: "VWAP_REVERSION", name: "VWAP Deviation Reversion", category: "Liquidity", desc: "2.2+ ATR VWAP stretch faded only in a low-ADX range regime (non-repaint)" },
  { id: "PIVOT_LEVEL_FADE", name: "Floor Pivot S1/R1 Fade", category: "Liquidity", desc: "Classic floor pivot S1/R1 rejection from the previous UTC day (non-repaint)" },
  { id: "VOLUME_CLIMAX", name: "Volume Climax Exhaustion", category: "Orderflow", desc: "2.3x+ volume climax with a rejection wick and close back through the range (non-repaint)" },
  { id: "ADX_DI_CROSS", name: "ADX +DI/-DI Expansion", category: "Trend", desc: "Directional index cross while ADX expands above 20, aligned with EMA200 (non-repaint)" },
  { id: "ENGULFING_LEVEL", name: "Engulfing at Key Level", category: "Liquidity", desc: "Engulfing bar at a round number or prior-day extreme with orderflow confirmation (non-repaint)" },
  { id: "SR_BOUNCE_ZONE", name: "Multi-Touch S/R Bounce", category: "Liquidity", desc: "2+ touch horizontal Support/Resistance zone rejection with orderflow & close confirmation (non-repaint)" },
  { id: "ORDER_BLOCK_RETEST", name: "Supply/Demand Order Block", category: "ICT / SMC", desc: "Unmitigated institutional Order Block retest after >= 1.4x ATR displacement (non-repaint)" },
  { id: "WEEKLY_HL_SWEEP", name: "Weekly High/Low Sweep", category: "Liquidity", desc: "Fades stop-hunt wicks beyond the 7-day Weekly High/Low with close back inside (non-repaint)" },
  { id: "DOUBLE_TOP_BOTTOM", name: "Double Top / Bottom (M/W)", category: "ICT / SMC", desc: "Two-peak / two-trough reversal structure with confirmed neckline break (non-repaint)" },
  { id: "TRENDLINE_BREAK_RETEST", name: "Trendline Break & Retest", category: "Breakout", desc: "Dynamic swing-pivot trendline breakout with momentum & volume confirmation (non-repaint)" },
  { id: "PINBAR_AT_SR", name: "Pin Bar / Hammer at S/R", category: "Liquidity", desc: ">= 60% rejection wick Pin Bar / Shooting Star rejecting key swing S/R (non-repaint)" },
  { id: "INSIDE_BAR_BREAKOUT", name: "Inside Bar Compression Break", category: "Breakout", desc: "Tight inside-bar consolidation breakout with >= 1.2x volume expansion (non-repaint)" },
  { id: "ROUND_NUMBER_SWEEP", name: "Round Number ($25/$50) Sweep", category: "Liquidity", desc: "Liquidity sweep & reclaim around major $25/$50/$100 psychological Gold levels (non-repaint)" },
  { id: "LONDON_FIX_REVERSAL", name: "London Gold Fix Reversal", category: "Orderflow", desc: "LBMA Fix (10:30 & 15:00 UTC) liquidity spike reversal with orderflow confirmation (non-repaint)" },
  { id: "DXY_INVERSE_CONFLUENCE", name: "USD/Macro Inverse Confluence", category: "Trend", desc: "Trades Gold breakouts/pullbacks aligned with HTF macro & USD inverse bias (non-repaint)" },
  { id: "KALMAN_OU_REGIME", name: "Kalman + OU Regime Switch", category: "Trend", desc: "2-state Kalman trend continuation in high-vol trends & Ornstein-Uhlenbeck Z-score reversion in ranges (non-repaint)" },
  { id: "SCORED_FVG_OB", name: "Scored FVG + Order Block", category: "ICT / SMC", desc: "0-100 quality-scored 3-candle FVG + displacement + Order Block confluence retest (non-repaint)" },
  { id: "MTF_DONCHIAN_VOL", name: "MTF Donchian + Vol Gate", category: "Breakout", desc: "20-bar Donchian breakout aligned with EMA200 & HTF sentiment under volatility health gate (non-repaint)" },
  { id: "SQUEEZE_KALMAN_BREAK", name: "Kalman Squeeze Breakout", category: "Breakout", desc: "Compressed ATR + flat Kalman drift followed by 15-bar expansion breakout (non-repaint)" },
  { id: "SCALP_COMPRESSION_BREAKOUT", name: "Scalp: Compression Breakout", category: "Breakout", desc: "5–10m tight BB squeeze breakout on 1.45x+ volume spike for 15–45 pip bursts (fee-aware)" },
  { id: "SCALP_BB_RSI_SNAPBACK", name: "Scalp: BB + RSI(7) Snapback", category: "Liquidity", desc: "Asian/Late-NY range mean reversion when outer BB pierces with RSI(7) extreme & ADX < 25" },
  { id: "SCALP_MTF_EMA_PULLBACK", name: "Scalp: 5m Trend + 9 EMA Pullback", category: "Trend", desc: "5m EMA20/50 trend with 1m/3m 9 EMA dip/rejection inside healthy ATR middle band" },
  { id: "SCALP_SESSION_ORB", name: "Scalp: London/NY Open Breakout", category: "Breakout", desc: "London & NY Open 6-bar range momentum scalp with tight equity-capped SL" },
  { id: "SCALP_VWAP_SNAP", name: "Scalp: VWAP + 9 EMA Snap", category: "Orderflow", desc: "Quick VWAP & 9 EMA liquidity wick reclaim/rejection scalp (10–30 pips)" },
  { id: "SCALP_FVG_TAP", name: "Scalp: 1m/3m FVG Micro-Tap", category: "ICT / SMC", desc: "3-candle Fair Value Gap imbalance retest + rejection close (fee-aware)" },
  { id: "SCALP_SWEEP_RECLAIM", name: "Scalp: Liquidity Sweep Reclaim", category: "Liquidity", desc: "10-bar swing high/low stop-hunt wick sweep & immediate close reclaim" },
  { id: "SCALP_STOCH_PULLBACK", name: "Scalp: Stoch Trend Pullback", category: "Trend", desc: "5m EMA trend + 1m/3m Stochastic extreme cross back into trend" },
  { id: "SCALP_KELTNER_SNAP", name: "Scalp: Keltner Band Snap", category: "Liquidity", desc: "1.8x ATR Keltner outer band stretch & close back inside toward EMA20" },
  { id: "SCALP_ENGULF_FLOW", name: "Scalp: Volume Engulfing Flow", category: "Orderflow", desc: "1.35x+ volume engulfing bar at EMA20/VWAP with strong body close" },
  { id: "SCALP_M15_IB_BREAK", name: "Scalp: 15m Inside-Bar Vol Break", category: "Breakout", desc: "5-yr XAU/USD verified: 15m inside-bar breakout with >=1.4x LTF volume & 1H+4H trend alignment" },
  { id: "SCALP_H1_M15_CONFLUENCE", name: "Scalp: 1H+15m Trend Confluence", category: "Trend", desc: "5-yr XAU/USD verified: 4H trend + 1H EMA20 pullback + 15m momentum + LTF EMA9 entry with 15m S/R guard" },
  { id: "SCALP_H1_PB_ENGULF", name: "Scalp: 1H Pullback Engulfing", category: "Orderflow", desc: "5-yr XAU/USD verified (4m): 4H trend + 1H EMA20 dip + 15m EMA50 aligned + LTF engulfing with 15m S/R guard" },
  { id: "SCALP_DOUBLE_IB_BREAK", name: "Scalp: Double Inside-Bar Break", category: "Breakout", desc: "5-yr XAU/USD verified (5m, +$144.84 / PF 1.16): 2 consecutive inside bars breaking with 1H trend alignment" },
  { id: "SCALP_LONDON_FIX_REV", name: "Scalp: London Fix BB+RSI7 Reversal", category: "Liquidity", desc: "5-yr XAU/USD verified (4m/5m, PF 1.11-1.17): 10:00 & 15:00 UTC Fix outer BB + RSI(7) snapback" },
  { id: "SCALP_VOL_THRUST_RETRACE", name: "Scalp: Volume Thrust Retrace", category: "Orderflow", desc: "5-yr XAU/USD verified (3m, +$45.98 / OOS +$74.78): 1.6x+ volume impulse 50% retrace reclaim in 4H trend" },
  { id: "NR7_BREAKOUT", name: "NR7 Compression Breakout", category: "Breakout", desc: "5-yr XAU/USD verified (15m, 59% WR / PF 1.22): 7-bar narrowest range compression breakout with >=1.3x vol & HTF alignment" },
  { id: "EMA9_20_CROSS", name: "EMA 9/20 Momentum Cross", category: "Trend", desc: "5-yr XAU/USD verified (1h, PF 1.65 / DD $25): EMA9/20 trend cross above EMA50 with ADX >= 22 & HTF confluence" },
  { id: "SCALP_SILVER_BULLET_NY", name: "Scalp: NY Silver Bullet FVG", category: "ICT / SMC", desc: "5-yr XAU/USD verified (1m, 61.4% WR, +$154.97 ex-news): 14:00 UTC (10-11 AM EST) FVG retest + 4H trend" },
  { id: "UT_BOT_EMA_ADX", name: "UT Bot + EMA200 + ADX", category: "Trend", desc: "Blind-verified (5m/15m/1h, 60-68% WR, PF 1.61-1.67): UT Bot ATR trailing flip + EMA200 + ADX >= 20" },
  { id: "MACD_PULLBACK_PRO", name: "MACD Regime Pullback", category: "Orderflow", desc: "Blind-verified (30m/1h, PF 1.49-1.80): Slow MACD(24,52) regime + Fast MACD(12,26) release + EMA200" },
  { id: "SWING_MIGRATION", name: "Structural Swing Migration", category: "ICT / SMC", desc: "Forensic-tuned (5m: 68.4% WR PF 2.26 | 15m: 58.3% WR +$115 | 1h: 53.3% WR +$302): London/NY pivot migration" },
  { id: "OVERNIGHT_RANGE_BREAK", name: "Overnight Range Breakout", category: "Breakout", desc: "Blind-verified (5m/15m, +$77-$130 / PF 1.82-2.40): 00:00-07:00 UTC range breakout with orderflow" },
  { id: "GOLDEN_SWAP", name: "Golden Swap (Non-Repaint)", category: "Orderflow", desc: "Blind-verified (15m: 51.7% WR +$47.66 OOS +$48.68): Non-repainting Zeiierman Golden Swap sweep & reclaim" },
  { id: "ZZ_VOLATILITY_CONFIRMED", name: "Confirmed Pivot Vol Break", category: "Liquidity", desc: "Blind-verified (1h: 58.8% WR +$795.51 PF 2.13 | 15m: 54.3% WR +$60.94): Non-repainting confirmed pivot break" },
  { id: "DAILY_PA_EA", name: "PA Pinbar/Engulfing Trend", category: "Orderflow", desc: "Blind-verified (1h: 55.3% WR +$116 OOS +$164 | 30m: 51.9% WR +$89.70): Closed-bar Pinbar/Engulfing + EMA200" },
  { id: "SCALP_ELITE_ALGO_13", name: "Scalp: Elite Algo 13 NR (6-TF)", category: "Trend", desc: "576k-backtest winner (6m+7m+9m+10m+12m+13m: +$5,999 Blind OOS @ 0.05 lot, PF 1.20): Non-repainting ATR Trail + Supertrend Cloud + Vol Gate (1.5x ATR SL, 1:2 RR)" },
  { id: "ELITE_ALGO_13_INTRADAY", name: "Elite Algo 13 NR (Intraday 3R)", category: "Trend", desc: "5yr + Blind OOS winner (12m/13m/14m: +$4,449-$10,108 combined, PF 1.26-1.28): Trend-Only ATR Trail + 1:3 RR" },
  { id: "FISHER_M11_11M", name: "Fisher_m11 Transform (NR)", category: "Trend", desc: "5yr + Blind OOS + Latest 4wk winner (11m: R=14, pS=0.67, iS=0.5, 2xATR / 1:2.5R, PF 1.15-1.19): Non-repainting Fisher Transform zero-cross flip" },
  { id: "ONE_MIN_SHOT", name: "1-Minute Shot (1m Intraday 3R)", category: "Breakout", desc: "1m-only (disabled by default): 20-bar breakout + EMA200, fixed $5 SL / $15 TP (1:3 RR, 5yr +$2,223 / PF 1.12, Blind +$1,047)" },
  { id: "JANUARY_STRATEGY", name: "January Strategy (January only)", category: "Liquidity", desc: "Trades ONLY in January (UTC). Best January lab pack (16 Januaries 2010-2025: +$279, 11/16 green, ~99 trades/Jan, PF 1.08): 5m NR7/RND$25, 6m RND$25 1:1.5, 7m RND$50 1:2, 9m RND$25 1:2, 11m Fisher, 12m Elite Algo 13, 13m Donchian" },
];

export const SCALP_GOLD_STRATEGIES = ALL_GOLD_STRATEGIES.filter((s) => s.id.startsWith("SCALP_"));
export const INTRADAY_GOLD_STRATEGIES = ALL_GOLD_STRATEGIES.filter((s) => !s.id.startsWith("SCALP_"));

export type GoldTimeframe = "1m" | "3m" | "5m" | "6m" | "7m" | "9m" | "10m" | "11m" | "12m" | "13m" | "14m" | "15m" | "30m" | "1h" | "4h" | "1d";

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

export const STRATEGY_SET_VERSION = 16;

// January Strategy timeframes: 5m NR7 (+RND $25), 6m RND $25 (1:1.5), 7m RND $50 (1:2),
// 9m RND $25 (1:2), 11m Fisher m11, 12m Elite Algo 13, 13m Donchian 20.
export const JANUARY_STRATEGY_TIMEFRAMES: GoldTimeframe[] = [
  "5m",
  "6m",
  "7m",
  "9m",
  "11m",
  "12m",
  "13m",
];

// Walk-forward verdict, 31,552 candles (5m 13,331 / 15m 4,459 / 1h 13,762). Costs are now the
// account's own: 0.30 spread charged on every fill, 0.05 slippage, overnight swap, no commission
// (Exness gold is spread-only). Every ambiguous bar is scored as a loss, and the sample is split
// 70/30 in time -- the last 30% has not been seen by anything that was tuned. A rule is only kept
// if it is net positive across the three timeframes and positive on at least two of them; gold
// trends on one chart and chops on another, so one good sample is not evidence.
// Full tables and the split: scripts/gold-strategy-lab.ts.
export const RECOMMENDED_SWING_STRATEGIES: GoldStrategyId[] = [
  "TREND_PULLBACK",
  "TRIPLE_SCREEN",
  "MACD_IMPULSE",
  "EMA9_20_CROSS",
  "NR7_BREAKOUT",
  "ROUND_NUMBER_SWEEP",
  "INSIDE_BAR_BREAKOUT",
  "ASIAN_LONDON_BREAKOUT",
  "MTF_DONCHIAN_VOL",
  "RANGE_RETEST",
];

// Net negative across the 5-year XAU/USD blind replay: still installed so saved configs keep loading,
// but the defaults never enable them.
export const RETIRED_STRATEGIES: GoldStrategyId[] = [
  "DONCHIAN_BREAKOUT",
  "PIVOT_LEVEL_FADE",
  "VOLUME_CLIMAX",
  "ICT_OTE_KILLZONE",
  "SUPERTREND_FLIP",
  "RSI_DIVERGENCE",
  "EMA_CROSS_200",
  "ENGULFING_LEVEL",
];

// Nothing is on probation right now: every rule the costs spared is in RECOMMENDED.
export const WATCHLIST_STRATEGIES: GoldStrategyId[] = [];

export const STRATEGY_VERDICT_NOTE: Partial<Record<GoldStrategyId, string>> = {
  DONCHIAN_BREAKOUT: "-41R: negative on all three timeframes",
  PIVOT_LEVEL_FADE: "-43R: negative on all three timeframes",
  VOLUME_CLIMAX: "-11R: only 15m paid, 1h gave back twice as much",
  ICT_OTE_KILLZONE: "-6R: lost 14R on the 1h chart",
  SUPERTREND_FLIP: "-7R: gave back every 5m gain on 15m and 1h",
  RSI_DIVERGENCE: "-6R: negative on every timeframe",
  EMA_CROSS_200: "barely fired: 90 trades in 31k bars, net -7R",
  ENGULFING_LEVEL: "+2R gross but only on 5m: -21R on 15m, used to be a keeper",
  ASIAN_LONDON_BREAKOUT: "-9R: 317 trades on 1h at -0.04R, too few elsewhere",
  MACD_IMPULSE: "-2R: 15m lost -0.13R per trade",
};

export const VERIFIED_STRATEGY_BADGES: Partial<Record<GoldStrategyId, string>> = {
  ROUND_NUMBER_SWEEP: "30m: 66.3% WR • PF 1.62",
  SCALP_SILVER_BULLET_NY: "1m: 61.4% WR • PF 1.18",
  SCALP_STOCH_PULLBACK: "5m: 59.4% WR • PF 1.11",
  NR7_BREAKOUT: "15m: 58.5% WR • PF 1.19",
  SCALP_M15_IB_BREAK: "3m: 57.9% WR • PF 1.20",
  EMA9_20_CROSS: "1h: PF 1.65 • DD $25",
  TREND_PULLBACK: "1h: +$235 • PF 1.20",
  TRIPLE_SCREEN: "1h: +$148 • OOS +$175",
  MACD_IMPULSE: "1h: +$130 • PF 1.21",
  ASIAN_LONDON_BREAKOUT: "30m: 52.9% WR • PF 1.15",
  INSIDE_BAR_BREAKOUT: "30m: +$142 • PF 1.26",
  RANGE_RETEST: "1h: PF 1.34 • DD $25",
  SCALP_DOUBLE_IB_BREAK: "5m: +$145 • PF 1.16",
  SCALP_LONDON_FIX_REV: "4m/5m: PF 1.11–1.17",
  SCALP_BB_RSI_SNAPBACK: "4m: 54.7% WR • PF 1.20",
  SCALP_H1_M15_CONFLUENCE: "3m: +$111 • OOS +$162",
  SCALP_VOL_THRUST_RETRACE: "3m: +$46 • OOS +$75",
  UT_BOT_EMA_ADX: "5m/15m/1h: 60–68% WR • PF 1.61–1.67",
  OVERNIGHT_RANGE_BREAK: "5m/15m: +$77–$130 • PF 1.82–2.40",
  MACD_PULLBACK_PRO: "30m/1h: PF 1.49–1.80 • OOS +",
  SWING_MIGRATION: "5m: 68.4% WR PF 2.26 • 15m: +$115 • 1h: +$302",
  ZZ_VOLATILITY_CONFIRMED: "1h: 58.8% WR +$795 PF 2.13 • 15m: +$61",
  DAILY_PA_EA: "1h: 55.3% WR +$116 OOS +$164",
  GOLDEN_SWAP: "15m: 51.7% WR +$48 OOS +$49",
  SCALP_ELITE_ALGO_13: "6m/7m/9m/10m/12m/13m: +$5,999 Blind (0.05 lot) • PF 1.20",
  ELITE_ALGO_13_INTRADAY: "12m/13m/14m (3R): +$10,108 w/ Scalp • PF 1.26",
  JANUARY_STRATEGY: "Jan 2010-25: +$279 • 11/16 green • PF 1.08",
};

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
