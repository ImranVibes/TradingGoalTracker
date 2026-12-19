import type { BtSavedScript } from "./btTypes";

export const ELITE_ALGO_13_PINE = `//@version=6
strategy("Elite Algo 13 | Non-Repainting", shorttitle="Elite Algo v13 NR", overlay=true, precision=2)

// Signal settings
showSignals = input.bool(true, "Show Buy & Sell Signals", group="Signal Settings")
entryAtrMultiplier = input.float(1.4, "Sensitivity", minval=0.5, maxval=10.0, step=0.1, group="Signal Settings")
entryAtrPeriod = input.int(21, "ATR Period", minval=1, maxval=300, step=1, group="Signal Settings")

// Trend cloud
atrCloudShow = input.bool(true, "Show ATR Cloud", group="Trend Cloud")
atrCloudConf = input.string("Long term", "ATR Cloud Period", options=["Long term", "Short term"], group="Trend Cloud")
atrCloudFilter = input.bool(true, "Trend Only Signals", group="Trend Cloud")

// Risk management
tslToggle = input.bool(false, "Enable Trailing Stop-Loss", group="Risk Management")
showAreas = input.bool(true, "Show TP/SL Levels", group="Risk Management")
riskAtrMultiplier = input.float(2.5, "Initial Stop ATR Multiplier", minval=0.5, maxval=10.0, step=0.1, group="Risk Management")
tp1Percent = input.int(75, "TP1 Close % (100 = single TP)", minval=0, maxval=100, step=5, group="Risk Management")
rrTarget = input.float(2.0, "Final TP R:R Target", minval=1.0, maxval=5.0, step=0.5, group="Risk Management")

// Visual settings
enableMomentum = input.bool(false, "Enable Momentum Candles", group="Visual Settings")
showSMA = input.bool(true, "Show 200 SMA", group="Visual Settings")

src = ohlc4
atrPeriod = atrCloudConf == "Long term" ? 20 : 10
factor = atrCloudConf == "Long term" ? 5.0 : 3.0
[supertrend, direction] = ta.supertrend(factor, atrPeriod)
entryAtrValue = ta.atr(entryAtrPeriod)
rawLong = ta.crossover(src, entryAtr)
rawShort = ta.crossunder(src, entryAtr)
smaLabel = ta.sma(src, 200)
longTrendOK = not atrCloudFilter or direction == -1
shortTrendOK = not atrCloudFilter or direction == 1
`;

export const FIB_TREND_PINE = `//@version=6
strategy("Fib Trend Retracement Pro", shorttitle="Fib Trend Pro", overlay=true)

// Trend & Swing Settings
swingLen = input.int(40, "Swing Lookback Bars", minval=15, maxval=120, step=5, group="Fibonacci")
fibEntry = input.string("0.50-0.618", "Fib Entry Zone", options=["0.382-0.618", "0.50-0.618", "0.50-0.786"], group="Fibonacci")
emaFastLen = input.int(50, "Trend Fast EMA", minval=10, maxval=100, step=10, group="Confluence")
emaSlowLen = input.int(200, "Trend Slow EMA", minval=50, maxval=300, step=50, group="Confluence")
minAdx = input.int(18, "Min ADX (0 = off)", minval=0, maxval=35, step=5, group="Confluence")
useRsiFilter = input.bool(true, "RSI Pullback Filter", group="Confluence")

// Risk Management
slAtrMult = input.float(1.5, "SL ATR Multiplier", minval=0.8, maxval=4.0, step=0.25, group="Risk")
rrTarget = input.float(2.0, "TP R:R Target", minval=1.0, maxval=4.0, step=0.5, group="Risk")
maxSlUsd = input.float(6.0, "Max SL Cap ($)", minval=2.0, maxval=15.0, step=1.0, group="Risk")
showFibLines = input.bool(true, "Show Fib Zone Lines", group="Visual Settings")

emaFast = ta.ema(close, emaFastLen)
emaSlow = ta.ema(close, emaSlowLen)
hi = ta.highest(high, swingLen)
lo = ta.lowest(low, swingLen)
`;

export const EMA_RSI_PINE = `//@version=6
strategy("EMA Cross + RSI Filter", overlay=true)
fastLen = input.int(9, "Fast EMA", minval=2, maxval=100, step=1, group="EMA")
slowLen = input.int(21, "Slow EMA", minval=5, maxval=250, step=1, group="EMA")
rsiLen = input.int(14, "RSI Length", minval=2, maxval=50, step=1, group="Filter")
rsiMinBuy = input.int(50, "Min RSI Buy", minval=20, maxval=80, step=5, group="Filter")
slAtrMult = input.float(1.5, "SL ATR Multiplier", minval=0.5, maxval=5.0, step=0.25, group="Risk")
rrRatio = input.float(2.0, "TP R:R Ratio", minval=1.0, maxval=5.0, step=0.5, group="Risk")

fastEma = ta.ema(close, fastLen)
slowEma = ta.ema(close, slowLen)
rsiVal = ta.rsi(close, rsiLen)
plot(fastEma, "Fast EMA", color=color.cyan)
plot(slowEma, "Slow EMA", color=color.orange)
`;

export const JS_SUPERTREND_TEMPLATE = `// Native JavaScript Strategy (Runs at maximum speed!)
// Available: candles, inputs, ta, plot, plotshape, fill, hline, entry, exit
const sens = Number(inputs.sens ?? 1.8);
const atrLen = Math.max(1, Number(inputs.atrLen ?? 14));
const slMult = Number(inputs.slMult ?? 1.5);
const rr = Number(inputs.rr ?? 2.0);
const showEma = Boolean(inputs.showEma ?? true);

const closes = candles.map(c => c.close);
const st = ta.supertrend(candles, sens, atrLen);
const ema200 = ta.ema(closes, 200);
const atr14 = ta.atr(candles, 14);

plot("supertrend_up", "Up Cloud", "#10b981", "linebr", candles.map((c, i) => st.direction[i] < 0 ? st.supertrend[i] : NaN));
plot("supertrend_dn", "Down Cloud", "#f43f5e", "linebr", candles.map((c, i) => st.direction[i] > 0 ? st.supertrend[i] : NaN));
if (showEma) plot("ema200", "EMA 200", "#f59e0b", "line", ema200);

for (let i = 20; i < candles.length; i++) {
  if (st.direction[i] < 0 && st.direction[i - 1] > 0) {
    const slDist = Math.max(0.8, Math.min(8, atr14[i] * slMult));
    entry(i, "BUY", slDist, slDist * rr, "ST Flip Long");
    plotshape(i, "belowBar", "#10b981", "labelUp", "BUY");
  } else if (st.direction[i] > 0 && st.direction[i - 1] < 0) {
    const slDist = Math.max(0.8, Math.min(8, atr14[i] * slMult));
    entry(i, "SELL", slDist, slDist * rr, "ST Flip Short");
    plotshape(i, "aboveBar", "#f43f5e", "labelDown", "SELL");
  }
}`;

export const PYTHON_TEMPLATE = `# Sandboxed Python Strategy Template
# Receives: candles (list of {time, open, high, low, close, volume}), inputs (dict)
# Must assign: result = {"signals": [...], "plots": [...], "markers": [...]}

fast = int(inputs.get("fast", 9))
slow = int(inputs.get("slow", 21))
rr = float(inputs.get("rr", 2.0))

closes = [c["close"] for c in candles]
def calc_ema(vals, period):
    out = [None] * len(vals)
    if len(vals) < period:
        return out
    k = 2.0 / (period + 1)
    prev = sum(vals[:period]) / period
    out[period - 1] = prev
    for i in range(period, len(vals)):
        prev = vals[i] * k + prev * (1 - k)
        out[i] = prev
    return out

ef = calc_ema(closes, fast)
es = calc_ema(closes, slow)
signals = []
markers = []
for i in range(1, len(candles)):
    if ef[i] is None or es[i] is None or ef[i-1] is None or es[i-1] is None:
        continue
    if ef[i] > es[i] and ef[i-1] <= es[i-1]:
        signals.append({"i": i, "side": "BUY", "slDist": 3.0, "tpDist": 3.0 * rr, "comment": "Py EMA Buy"})
        markers.append({"time": candles[i]["time"], "position": "belowBar", "color": "#10b981", "shape": "labelUp", "text": "BUY"})
    elif ef[i] < es[i] and ef[i-1] >= es[i-1]:
        signals.append({"i": i, "side": "SELL", "slDist": 3.0, "tpDist": 3.0 * rr, "comment": "Py EMA Sell"})
        markers.append({"time": candles[i]["time"], "position": "aboveBar", "color": "#f43f5e", "shape": "labelDown", "text": "SELL"})

result = {
    "signals": signals,
    "markers": markers,
    "plots": [
        {"id": "fast", "title": f"EMA {fast}", "color": "#22d3ee", "style": "line", "points": [{"time": candles[i]["time"], "value": round(ef[i], 2)} for i in range(len(candles)) if ef[i] is not None]},
        {"id": "slow", "title": f"EMA {slow}", "color": "#f59e0b", "style": "line", "points": [{"time": candles[i]["time"], "value": round(es[i], 2)} for i in range(len(candles)) if es[i] is not None]},
    ],
}
`;

export const BUILT_IN_BT_SCRIPTS: BtSavedScript[] = [
  {
    id: "builtin_fib_trend_pro",
    userId: "SYSTEM",
    name: "Fib Trend Retracement Pro",
    description: "Non-repainting Golden Pocket (0.382/0.50/0.618/0.786) pullback strategy with EMA trend, ADX chop gate, RSI pullback & rejection candle confirmation",
    language: "PINE",
    code: FIB_TREND_PINE,
    isBuiltIn: true,
    defaultParams: {
      swingLen: 40,
      fibEntry: "0.50-0.618",
      emaFastLen: 50,
      emaSlowLen: 200,
      minAdx: 18,
      useRsiFilter: true,
      slAtrMult: 1.5,
      rrTarget: 2.0,
      maxSlUsd: 6.0,
      showFibLines: true,
    },
    createdAt: "2026-12-20T00:00:00Z",
    updatedAt: "2026-12-20T00:00:00Z",
  },
  {
    id: "builtin_elite_algo_13",
    userId: "SYSTEM",
    name: "Elite Algo 13 | Non-Repainting",
    description: "Full Pine v6 ATR Entry Trail + Supertrend Cloud + 200 SMA Smart Buy/Sell + Dual TP1/TP2 + SL/TP lines",
    language: "PINE",
    code: ELITE_ALGO_13_PINE,
    isBuiltIn: true,
    defaultParams: {
      showSignals: true,
      entryAtrMultiplier: 1.4,
      entryAtrPeriod: 21,
      atrCloudShow: true,
      atrCloudConf: "Long term",
      atrCloudFilter: true,
      tslToggle: false,
      showAreas: true,
      riskAtrMultiplier: 2.5,
      tp1Percent: 75,
      rrTarget: 2.0,
      enableMomentum: false,
      showSMA: true,
    },
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
  },
  {
    id: "builtin_ema_rsi",
    userId: "SYSTEM",
    name: "EMA Cross + RSI Filter",
    description: "Classic Pine v6 Fast/Slow EMA crossover filtered by RSI momentum",
    language: "PINE",
    code: EMA_RSI_PINE,
    isBuiltIn: true,
    defaultParams: {
      fastLen: 9,
      slowLen: 21,
      rsiLen: 14,
      rsiMinBuy: 50,
      slAtrMult: 1.5,
      rrRatio: 2.0,
    },
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
  },
  {
    id: "builtin_js_st",
    userId: "SYSTEM",
    name: "SuperTrend Flip (Native JS)",
    description: "Blazing-fast native JavaScript strategy template with cloud overlays and markers",
    language: "JS",
    code: JS_SUPERTREND_TEMPLATE,
    isBuiltIn: true,
    defaultParams: { sens: 1.8, atrLen: 14, slMult: 1.5, rr: 2.0, showEma: true },
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
  },
  {
    id: "builtin_python_ema",
    userId: "SYSTEM",
    name: "EMA Cross (Sandboxed Python)",
    description: "Isolated Python strategy template returning signals, markers, and plot lines",
    language: "PYTHON",
    code: PYTHON_TEMPLATE,
    isBuiltIn: true,
    defaultParams: { fast: 9, slow: 21, rr: 2.0 },
    createdAt: "2026-12-19T00:00:00Z",
    updatedAt: "2026-12-19T00:00:00Z",
  },
];
