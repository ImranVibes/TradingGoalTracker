export type BtLanguage = "PINE" | "JS" | "PYTHON" | "MQL5";

export type BtTimeframe =
  | "1m" | "2m" | "3m" | "4m" | "5m" | "6m" | "7m" | "8m" | "9m" | "10m"
  | "11m" | "12m" | "13m" | "14m" | "15m" | "30m" | "1h" | "4h" | "1d";

export const BT_TIMEFRAMES: BtTimeframe[] = [
  "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m",
  "11m", "12m", "13m", "14m", "15m", "30m", "1h", "4h", "1d",
];

export interface BtCandle {
  time: number; // unix seconds UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BtInputDef {
  key: string;
  label: string;
  type: "int" | "float" | "bool" | "string";
  defaultValue: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  group?: string;
}

export interface BtSweepSpec {
  enabled: boolean;
  min?: number;
  max?: number;
  step?: number;
  values?: Array<number | boolean | string>;
}

export interface BtPlotPoint {
  time: number;
  value: number;
}

export interface BtPlotSeries {
  id: string;
  title: string;
  color: string;
  lineWidth?: number;
  style?: "line" | "linebr" | "histogram" | "dashed" | "step";
  pane?: "main" | "sub";
  points: BtPlotPoint[];
}

export interface BtFillZone {
  id: string;
  plotAId: string;
  plotBId: string;
  color: string;
  opacity?: number;
}

export interface BtHLine {
  id: string;
  title: string;
  price: number;
  color: string;
  style?: "solid" | "dashed" | "dotted";
}

export interface BtMarker {
  time: number;
  position: "belowBar" | "aboveBar" | "inBar";
  color: string;
  shape: "arrowUp" | "arrowDown" | "circle" | "square" | "labelUp" | "labelDown";
  text: string;
  price?: number;
}

export interface BtLabel {
  time: number;
  price: number;
  text: string;
  color: string;
  textColor?: string;
  style?: "up" | "down" | "left" | "right" | "none";
}

export interface BtBarColor {
  time: number;
  color: string;
}

export interface BtTrade {
  id: number;
  side: "BUY" | "SELL";
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  sl: number;
  tp1: number;
  tp2?: number;
  lots: number;
  grossPnl: number;
  cost: number;
  netPnl: number;
  rMultiple: number;
  mfeR: number;
  maeR: number;
  exitType: "TP" | "TP1" | "TP2" | "SL" | "BE" | "CLOSE";
  comment?: string;
  tag?: string;
  segment: "IS" | "OOS";
}

export interface BtEquityPoint {
  time: number;
  equity: number;
  drawdown: number;
  drawdownPct: number;
}

export interface BtMetrics {
  trades: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  netProfit: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  maxWinStreak: number;
  maxLossStreak: number;
  finalBalance: number;
}

export interface BtRunResult {
  ok: boolean;
  error?: string;
  warnings: string[];
  language: BtLanguage;
  symbol: string;
  timeframe: BtTimeframe;
  candleCount: number;
  fromTime: number;
  toTime: number;
  splitTime: number;
  overall: BtMetrics;
  inSample: BtMetrics;
  outOfSample: BtMetrics;
  trades: BtTrade[];
  equityCurve: BtEquityPoint[];
  plots: BtPlotSeries[];
  fills: BtFillZone[];
  hlines: BtHLine[];
  markers: BtMarker[];
  labels: BtLabel[];
  barColors: BtBarColor[];
  durationMs: number;
}

export interface BtBrokerProfile {
  id: string;
  name: string;
  spreadUsd: number; // per 0.01 lot move equivalent
  commissionPer001Lot: number; // round trip USD
  slippageUsd: number;
}

export const BT_BROKER_PROFILES: BtBrokerProfile[] = [
  { id: "axi_premium", name: "Axi Premium (~$0.13 / 0.01 lot)", spreadUsd: 0.08, commissionPer001Lot: 0.05, slippageUsd: 0.0 },
  { id: "exness_raw", name: "Exness Raw (~$0.13 / 0.01 lot)", spreadUsd: 0.06, commissionPer001Lot: 0.07, slippageUsd: 0.0 },
  { id: "exness_std", name: "Exness Standard (~$0.20 / 0.01 lot)", spreadUsd: 0.20, commissionPer001Lot: 0.0, slippageUsd: 0.0 },
  { id: "zero", name: "Zero Cost (Raw Signal Test)", spreadUsd: 0.0, commissionPer001Lot: 0.0, slippageUsd: 0.0 },
];

export interface BtRunOptions {
  initialBalance: number;
  lotSize: number;
  brokerProfileId: string;
  customSpreadUsd?: number;
  customCommission?: number;
  customSlippage?: number;
  isOosSplitPct: number; // e.g. 70 means 70% IS, 30% OOS
  newsFilterEnabled: boolean;
  newsHighMins: number;
  newsMedMins: number;
  lossStreakPauseEnabled: boolean;
  lossStreakPauseAfter: number;
  lossStreakPauseHours: number;
}

export interface BtComboRow {
  params: Record<string, number | boolean | string>;
  overall: BtMetrics;
  inSample: BtMetrics;
  outOfSample: BtMetrics;
  score: number;
}

export interface BtHeatmapCell {
  xVal: number | string | boolean;
  yVal: number | string | boolean;
  netProfit: number;
  oosNet: number;
  profitFactor: number;
  oosPf: number;
  winRate: number;
  trades: number;
  maxDd: number;
}

export interface BtSavedScript {
  id: string;
  userId: string;
  name: string;
  description: string;
  language: BtLanguage;
  code: string;
  isBuiltIn?: boolean;
  defaultParams?: Record<string, number | boolean | string>;
  createdAt: string;
  updatedAt: string;
}

export type BtDrawingType = "trendline" | "hline" | "vline" | "rect" | "fib" | "ruler" | "text";

export interface BtDrawingPoint {
  time: number; // real unix timestamp seconds
  price: number; // exact asset price
}

export interface BtDrawing {
  id: string;
  symbol: string;
  type: BtDrawingType;
  points: BtDrawingPoint[];
  color: string;
  lineWidth: number;
  text?: string;
  visibleTfs: "ALL" | BtTimeframe[];
  createdAt: number;
}

export interface BtDataStatus {
  symbol: string;
  source: string;
  candleCount: number;
  fromTime: number | null;
  toTime: number | null;
  months: number;
  gapsDetected: number;
  badCandlesRepaired: number;
  autoSyncHourly: boolean;
  lastSyncAt: string | null;
  sizeBytes: number;
}
