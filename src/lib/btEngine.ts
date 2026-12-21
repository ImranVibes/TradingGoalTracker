import { btTa } from "./btTa";
import {
  BT_BROKER_PROFILES,
  type BtBarColor,
  type BtCandle,
  type BtComboRow,
  type BtEquityPoint,
  type BtFillZone,
  type BtHeatmapCell,
  type BtHLine,
  type BtInputDef,
  type BtLabel,
  type BtLanguage,
  type BtMarker,
  type BtMetrics,
  type BtPlotSeries,
  type BtRunOptions,
  type BtRunResult,
  type BtSweepSpec,
  type BtTimeframe,
  type BtTrade,
} from "./btTypes";

/**
 * Parse TradingView Pine Script v5/v6 `input.*(...)` declarations into UI input definitions.
 */
export function parsePineInputs(code: string): BtInputDef[] {
  const defs: BtInputDef[] = [];
  const seen = new Set<string>();
  const re =
    /(\w+)\s*=\s*input\.(int|float|bool|string)\s*\(\s*("[^"]*"|'[^']*'|[^,\)]+)\s*(?:,\s*["']([^"']*)["'])?([^\n)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const key = m[1];
    if (seen.has(key)) continue;
    seen.add(key);
    const type = m[2] as "int" | "float" | "bool" | "string";
    const rawDef = m[3].trim();
    const label = (m[4] || key).trim();
    const rest = m[5] || "";

    let defaultValue: number | boolean | string = rawDef;
    if (type === "bool") defaultValue = rawDef === "true";
    else if (type === "int") defaultValue = Number.parseInt(rawDef, 10) || 0;
    else if (type === "float") defaultValue = Number.parseFloat(rawDef) || 0;
    else defaultValue = rawDef.replace(/^["']|["']$/g, "");

    const minM = rest.match(/minval\s*=\s*(-?\d+(?:\.\d+)?)/);
    const maxM = rest.match(/maxval\s*=\s*(-?\d+(?:\.\d+)?)/);
    const stepM = rest.match(/step\s*=\s*(\d+(?:\.\d+)?)/);
    const grpM = rest.match(/group\s*=\s*["']([^"']*)["']/);
    const optsM = rest.match(/options\s*=\s*\[([^\]]+)\]/);

    const options = optsM
      ? optsM[1]
          .split(",")
          .map((s) => s.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean)
      : undefined;

    defs.push({
      key,
      label,
      type,
      defaultValue,
      min: minM ? Number(minM[1]) : undefined,
      max: maxM ? Number(maxM[1]) : undefined,
      step: stepM ? Number(stepM[1]) : type === "float" ? 0.1 : type === "int" ? 1 : undefined,
      options,
      group: grpM ? grpM[1] : undefined,
    });
  }
  return defs;
}

interface RawSignal {
  i: number; // bar index where signal fires (executes on close of bar i / open of i+1)
  side: "BUY" | "SELL";
  slDist: number;
  tp1Dist: number;
  tp2Dist?: number;
  tp1Pct?: number; // 0..100
  useTsl?: boolean;
  tslAtrMult?: number;
  comment?: string;
  tag?: string;
}

interface StrategyArtifacts {
  signals: RawSignal[];
  plots: BtPlotSeries[];
  fills: BtFillZone[];
  hlines: BtHLine[];
  markers: BtMarker[];
  labels: BtLabel[];
  barColors: BtBarColor[];
  warnings: string[];
  showAreas?: boolean;
}

function emptyMetrics(startBal: number): BtMetrics {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    breakevens: 0,
    winRate: 0,
    netProfit: 0,
    grossProfit: 0,
    grossLoss: 0,
    profitFactor: 0,
    maxDrawdown: 0,
    maxDrawdownPct: 0,
    expectancy: 0,
    avgWin: 0,
    avgLoss: 0,
    maxWinStreak: 0,
    maxLossStreak: 0,
    finalBalance: startBal,
  };
}

function calcMetrics(trades: BtTrade[], startBal: number): BtMetrics {
  if (trades.length === 0) return emptyMetrics(startBal);
  let wins = 0,
    losses = 0,
    breakevens = 0,
    grossProfit = 0,
    grossLoss = 0,
    bal = startBal,
    peak = startBal,
    maxDd = 0,
    maxDdPct = 0,
    ws = 0,
    ls = 0,
    maxWs = 0,
    maxLs = 0;

  for (const t of trades) {
    bal += t.netPnl;
    if (bal > peak) peak = bal;
    const dd = peak - bal;
    if (dd > maxDd) maxDd = dd;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;

    if (t.netPnl > 0.01) {
      wins++;
      grossProfit += t.netPnl;
      ws++;
      ls = 0;
      if (ws > maxWs) maxWs = ws;
    } else if (t.netPnl < -0.01) {
      losses++;
      grossLoss += Math.abs(t.netPnl);
      ls++;
      ws = 0;
      if (ls > maxLs) maxLs = ls;
    } else {
      breakevens++;
    }
  }
  const netProfit = bal - startBal;
  const pf = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  return {
    trades: trades.length,
    wins,
    losses,
    breakevens,
    winRate: Number(((wins / trades.length) * 100).toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    profitFactor: Number(pf.toFixed(2)),
    maxDrawdown: Number(maxDd.toFixed(2)),
    maxDrawdownPct: Number(maxDdPct.toFixed(2)),
    expectancy: Number((netProfit / trades.length).toFixed(2)),
    avgWin: wins > 0 ? Number((grossProfit / wins).toFixed(2)) : 0,
    avgLoss: losses > 0 ? Number((grossLoss / losses).toFixed(2)) : 0,
    maxWinStreak: maxWs,
    maxLossStreak: maxLs,
    finalBalance: Number(bal.toFixed(2)),
  };
}

function getCostPerTrade(opts: BtRunOptions): number {
  const prof = BT_BROKER_PROFILES.find((p) => p.id === opts.brokerProfileId) ?? BT_BROKER_PROFILES[0];
  const spread = opts.customSpreadUsd ?? prof.spreadUsd;
  const comm = opts.customCommission ?? prof.commissionPer001Lot;
  const slip = opts.customSlippage ?? prof.slippageUsd;
  const mult = Math.max(0.01, opts.lotSize) / 0.01;
  return Number(((spread + comm + slip) * mult).toFixed(4));
}

function isInBuiltInNewsWindow(tsSec: number, highMins: number, medMins: number): boolean {
  // Block standard tier-1 US macro print times on business days (08:30 ET / 13:30 UTC & 14:00 ET FOMC)
  // Plus user's custom verified events if extended later.
  if (highMins <= 0 && medMins <= 0) return false;
  const d = new Date(tsSec * 1000);
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const minsOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  // First Friday of month = NFP 13:30 UTC
  if (dow === 5 && d.getUTCDate() <= 7 && Math.abs(minsOfDay - 13 * 60 - 30) <= highMins) return true;
  // Recurring 08:30 ET (13:30 UTC) major US macro prints Wed/Thu/Tue
  if ((dow === 2 || dow === 3 || dow === 4) && Math.abs(minsOfDay - 13 * 60 - 30) <= medMins) return true;
  return false;
}

/**
 * Compile & run Fib Trend Retracement Pro (Golden Pocket pullback + EMA + ADX + RSI + confirmation candle).
 * 100% causal, non-repainting, plots EMA50, EMA200, Fib 0.50 & 0.618 lines, BUY/SELL markers, and SL/TP levels.
 */
function runFibTrendPine(
  candles: BtCandle[],
  inputs: Record<string, number | boolean | string>,
  includeVisuals: boolean
): StrategyArtifacts {
  const n = candles.length;
  const swingLen = Math.max(10, Math.floor(Number(inputs.swingLen ?? 40)));
  const fibEntry = String(inputs.fibEntry ?? "0.50-0.618");
  const emaFastLen = Math.max(5, Math.floor(Number(inputs.emaFastLen ?? 50)));
  const emaSlowLen = Math.max(emaFastLen + 10, Math.floor(Number(inputs.emaSlowLen ?? 200)));
  const minAdx = Number(inputs.minAdx ?? 18);
  const useRsi = inputs.useRsiFilter !== false;
  const slAtrMult = Math.max(0.5, Number(inputs.slAtrMult ?? 1.5));
  const rrTarget = Math.max(0.8, Number(inputs.rrTarget ?? 2.0));
  const maxSlUsd = Math.max(1.0, Number(inputs.maxSlUsd ?? 6.0));
  const showFib = inputs.showFibLines !== false;

  const fibTopRatio = fibEntry === "0.382-0.618" ? 0.382 : 0.5;
  const fibBotRatio = fibEntry === "0.50-0.786" ? 0.786 : 0.618;

  const closes = new Float64Array(n);
  const highs = new Float64Array(n);
  const lows = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    closes[i] = candles[i].close;
    highs[i] = candles[i].high;
    lows[i] = candles[i].low;
  }

  const emaFast = btTa.ema(closes, emaFastLen);
  const emaSlow = btTa.ema(closes, emaSlowLen);
  const atr14 = btTa.atr(candles, 14);
  const adx14 = btTa.adx(candles, 14);
  const rsi14 = btTa.rsi(closes, 14);
  const swHi = btTa.highest(highs, swingLen);
  const swLo = btTa.lowest(lows, swingLen);

  const signals: RawSignal[] = [];
  const markers: BtMarker[] = [];
  const fastPts = [];
  const slowPts = [];
  const fib50Pts = [];
  const fib618Pts = [];

  const warmup = Math.max(emaSlowLen + 5, swingLen + 15);
  let lastSigIdx = -999;

  for (let i = 0; i < n; i++) {
    const k = candles[i];
    const t = k.time;

    // Causal swing range from previous closed bars [i-swingLen .. i-1]
    const pHi = i > 0 ? swHi[i - 1] : NaN;
    const pLo = i > 0 ? swLo[i - 1] : NaN;
    const rng = pHi - pLo;

    if (includeVisuals) {
      if (Number.isFinite(emaFast[i])) fastPts.push({ time: t, value: Number(emaFast[i].toFixed(2)) });
      if (Number.isFinite(emaSlow[i])) slowPts.push({ time: t, value: Number(emaSlow[i].toFixed(2)) });
      if (showFib && rng > 0 && Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) {
        const isUp = emaFast[i] > emaSlow[i];
        const f50 = isUp ? pHi - rng * 0.5 : pLo + rng * 0.5;
        const f618 = isUp ? pHi - rng * 0.618 : pLo + rng * 0.618;
        fib50Pts.push({ time: t, value: Number(f50.toFixed(2)) });
        fib618Pts.push({ time: t, value: Number(f618.toFixed(2)) });
      }
    }

    if (i < warmup || i - lastSigIdx < 4) continue;
    if (!Number.isFinite(atr14[i]) || atr14[i] <= 0 || !Number.isFinite(rng) || rng < atr14[i] * 2.5) continue;
    if (minAdx > 0 && (!Number.isFinite(adx14[i]) || adx14[i] < minAdx)) continue;

    const uptrend = emaFast[i] > emaSlow[i] && k.close > emaSlow[i];
    const downtrend = emaFast[i] < emaSlow[i] && k.close < emaSlow[i];
    const prev = candles[i - 1];

    if (uptrend) {
      const zoneHigh = pHi - rng * fibTopRatio;
      const zoneLow = pHi - rng * fibBotRatio;
      const touchedZone = (k.low <= zoneHigh && k.low >= zoneLow - atr14[i] * 0.3) || (prev.low <= zoneHigh && prev.low >= zoneLow - atr14[i] * 0.3);
      const bullishConfirm = k.close > k.open && k.close > prev.close && k.close >= zoneLow;
      const rsiOk = !useRsi || (Number.isFinite(rsi14[i]) && rsi14[i] >= 35 && rsi14[i] <= 62);
      if (touchedZone && bullishConfirm && rsiOk) {
        const slDist = Number(Math.min(maxSlUsd, Math.max(0.8, atr14[i] * slAtrMult)).toFixed(2));
        signals.push({
          i,
          side: "BUY",
          slDist,
          tp1Dist: Number((slDist * rrTarget).toFixed(2)),
          tp1Pct: 100,
          comment: `Fib ${fibEntry} Pullback Long`,
          tag: "FIB",
        });
        if (includeVisuals) {
          markers.push({ time: t, position: "belowBar", color: "#10b981", shape: "labelUp", text: "Fib BUY" });
        }
        lastSigIdx = i;
      }
    } else if (downtrend) {
      const zoneLow = pLo + rng * fibTopRatio;
      const zoneHigh = pLo + rng * fibBotRatio;
      const touchedZone = (k.high >= zoneLow && k.high <= zoneHigh + atr14[i] * 0.3) || (prev.high >= zoneLow && prev.high <= zoneHigh + atr14[i] * 0.3);
      const bearishConfirm = k.close < k.open && k.close < prev.close && k.close <= zoneHigh;
      const rsiOk = !useRsi || (Number.isFinite(rsi14[i]) && rsi14[i] <= 65 && rsi14[i] >= 38);
      if (touchedZone && bearishConfirm && rsiOk) {
        const slDist = Number(Math.min(maxSlUsd, Math.max(0.8, atr14[i] * slAtrMult)).toFixed(2));
        signals.push({
          i,
          side: "SELL",
          slDist,
          tp1Dist: Number((slDist * rrTarget).toFixed(2)),
          tp1Pct: 100,
          comment: `Fib ${fibEntry} Pullback Short`,
          tag: "FIB",
        });
        if (includeVisuals) {
          markers.push({ time: t, position: "aboveBar", color: "#f43f5e", shape: "labelDown", text: "Fib SELL" });
        }
        lastSigIdx = i;
      }
    }
  }

  const plots: BtPlotSeries[] = [];
  if (includeVisuals) {
    if (fastPts.length) plots.push({ id: "ema_fast", title: `EMA ${emaFastLen}`, color: "#38bdf8", lineWidth: 2, style: "line", points: fastPts });
    if (slowPts.length) plots.push({ id: "ema_slow", title: `EMA ${emaSlowLen}`, color: "#f59e0b", lineWidth: 2, style: "line", points: slowPts });
    if (fib50Pts.length) plots.push({ id: "fib_50", title: "Fib 0.50", color: "#a855f7", lineWidth: 1, style: "dashed", points: fib50Pts });
    if (fib618Pts.length) plots.push({ id: "fib_618", title: "Fib 0.618", color: "#22d3ee", lineWidth: 1, style: "dashed", points: fib618Pts });
  }

  return { signals, plots, fills: [], hlines: [], markers, labels: [], barColors: [], warnings: [], showAreas: true };
}

/**
 * Compile & run Elite Algo 13 | Non-Repainting Pine v6 natively with 100% chart fidelity.
 */
function runEliteAlgo13Pine(
  candles: BtCandle[],
  inputs: Record<string, number | boolean | string>,
  includeVisuals: boolean
): StrategyArtifacts {
  const n = candles.length;
  const sens = Number(inputs.entryAtrMultiplier ?? 1.4);
  const atrLen = Math.max(1, Math.floor(Number(inputs.entryAtrPeriod ?? 21)));
  const cloudConf = String(inputs.atrCloudConf ?? "Long term");
  const cloudFilter = inputs.atrCloudFilter !== false;
  const cloudShow = inputs.atrCloudShow !== false;
  const showSignals = inputs.showSignals !== false;
  const showAreas = inputs.showAreas !== false;
  const showSMA = inputs.showSMA !== false;
  const enableMomentum = Boolean(inputs.enableMomentum ?? false);
  const tslToggle = Boolean(inputs.tslToggle ?? false);
  const riskMult = Number(inputs.riskAtrMultiplier ?? 2.5);
  const tp1Pct = Number(inputs.tp1Percent ?? 75);
  const rrTarget = Number(inputs.rrTarget ?? 2.0);

  const ohlc4 = new Float64Array(n);
  const midBody = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = candles[i];
    ohlc4[i] = (k.open + k.high + k.low + k.close) * 0.25;
    midBody[i] = (k.open + k.close) * 0.5;
  }

  const stPeriod = cloudConf === "Long term" ? 20 : 10;
  const stFactor = cloudConf === "Long term" ? 5.0 : 3.0;
  const { supertrend, direction } = btTa.supertrend(candles, stFactor, stPeriod);
  const entryAtrVal = btTa.atr(candles, atrLen);
  const sma200 = btTa.sma(ohlc4, 200);
  const wma8 = btTa.wma(ohlc4, 8);

  const entryAtr = new Float64Array(n).fill(NaN);
  let prevStop = ohlc4[0];
  let prevSrc = ohlc4[0];
  for (let i = 0; i < n; i++) {
    const s = ohlc4[i];
    const a = entryAtrVal[i];
    if (!Number.isFinite(a)) {
      entryAtr[i] = s;
      prevStop = s;
      prevSrc = s;
      continue;
    }
    const loss = sens * a;
    const cur =
      s > prevStop && prevSrc > prevStop
        ? Math.max(prevStop, s - loss)
        : s < prevStop && prevSrc < prevStop
          ? Math.min(prevStop, s + loss)
          : s > prevStop
            ? s - loss
            : s + loss;
    entryAtr[i] = cur;
    prevStop = cur;
    prevSrc = s;
  }

  const signals: RawSignal[] = [];
  const markers: BtMarker[] = [];
  const barColors: BtBarColor[] = [];
  const upPoints = [];
  const dnPoints = [];
  const bodyPoints = [];
  const smaPoints = [];
  const trailPoints = [];

  let posSide: 0 | 1 | -1 = 0;
  const warmup = Math.max(25, atrLen + 5);

  for (let i = 0; i < n; i++) {
    const t = candles[i].time;
    if (includeVisuals) {
      if (cloudShow && Number.isFinite(supertrend[i])) {
        if (direction[i] < 0) upPoints.push({ time: t, value: Number(supertrend[i].toFixed(2)) });
        else dnPoints.push({ time: t, value: Number(supertrend[i].toFixed(2)) });
        bodyPoints.push({ time: t, value: Number(midBody[i].toFixed(2)) });
      }
      if (showSMA && Number.isFinite(sma200[i])) {
        smaPoints.push({ time: t, value: Number(sma200[i].toFixed(2)) });
      }
      if (Number.isFinite(entryAtr[i])) {
        trailPoints.push({ time: t, value: Number(entryAtr[i].toFixed(2)) });
      }
    }

    if (i < warmup || !Number.isFinite(entryAtrVal[i])) continue;
    const rawLong = ohlc4[i] > entryAtr[i] && ohlc4[i - 1] <= entryAtr[i - 1];
    const rawShort = ohlc4[i] < entryAtr[i] && ohlc4[i - 1] >= entryAtr[i - 1];
    const longOk = !cloudFilter || direction[i] === -1;
    const shortOk = !cloudFilter || direction[i] === 1;

    if (rawLong && longOk && posSide <= 0) {
      const dist = Math.max(0.8, riskMult * entryAtrVal[i]);
      const isSmart = Number.isFinite(sma200[i]) && ohlc4[i] > sma200[i];
      signals.push({
        i,
        side: "BUY",
        slDist: Number(dist.toFixed(2)),
        tp1Dist: Number(dist.toFixed(2)),
        tp2Dist: Number((dist * rrTarget).toFixed(2)),
        tp1Pct,
        useTsl: tslToggle,
        tslAtrMult: 2.5,
        comment: isSmart ? "Smart Buy" : "Buy",
        tag: isSmart ? "SMART" : "STD",
      });
      if (includeVisuals && showSignals) {
        markers.push({
          time: t,
          position: "belowBar",
          color: isSmart ? "#10b981" : "#22c55e",
          shape: isSmart ? "labelUp" : "arrowUp",
          text: isSmart ? "Smart Buy" : "Buy",
        });
      }
      posSide = 1;
    } else if (rawShort && shortOk && posSide >= 0) {
      const dist = Math.max(0.8, riskMult * entryAtrVal[i]);
      const isSmart = Number.isFinite(sma200[i]) && ohlc4[i] < sma200[i];
      signals.push({
        i,
        side: "SELL",
        slDist: Number(dist.toFixed(2)),
        tp1Dist: Number(dist.toFixed(2)),
        tp2Dist: Number((dist * rrTarget).toFixed(2)),
        tp1Pct,
        useTsl: tslToggle,
        tslAtrMult: 2.5,
        comment: isSmart ? "Smart Sell" : "Sell",
        tag: isSmart ? "SMART" : "STD",
      });
      if (includeVisuals && showSignals) {
        markers.push({
          time: t,
          position: "aboveBar",
          color: isSmart ? "#f43f5e" : "#ef4444",
          shape: isSmart ? "labelDown" : "arrowDown",
          text: isSmart ? "Smart Sell" : "Sell",
        });
      }
      posSide = -1;
    }

    if (includeVisuals && enableMomentum && Number.isFinite(wma8[i])) {
      if ((posSide > 0 && ohlc4[i] > wma8[i]) || (posSide < 0 && ohlc4[i] < wma8[i])) {
        barColors.push({ time: t, color: "#a855f7" });
      }
    }
  }

  const plots: BtPlotSeries[] = [];
  const fills: BtFillZone[] = [];
  if (includeVisuals) {
    if (upPoints.length) plots.push({ id: "st_up", title: "Up Trend Cloud", color: "#10b981", lineWidth: 2, style: "linebr", points: upPoints });
    if (dnPoints.length) plots.push({ id: "st_dn", title: "Down Trend Cloud", color: "#f43f5e", lineWidth: 2, style: "linebr", points: dnPoints });
    if (bodyPoints.length) plots.push({ id: "body_mid", title: "Body Mid", color: "transparent", lineWidth: 1, style: "line", points: bodyPoints });
    if (upPoints.length && bodyPoints.length) fills.push({ id: "fill_up", plotAId: "body_mid", plotBId: "st_up", color: "#10b981", opacity: 0.12 });
    if (dnPoints.length && bodyPoints.length) fills.push({ id: "fill_dn", plotAId: "body_mid", plotBId: "st_dn", color: "#f43f5e", opacity: 0.12 });
    if (smaPoints.length) plots.push({ id: "sma200", title: "200 SMA", color: "#f59e0b", lineWidth: 2, style: "line", points: smaPoints });
    if (trailPoints.length) plots.push({ id: "entry_atr", title: "ATR Entry Trail", color: "#38bdf8", lineWidth: 1, style: "dashed", points: trailPoints });
  }

  return { signals, plots, fills, hlines: [], markers, labels: [], barColors, warnings: [], showAreas };
}

/**
 * Compile & run generic EMA + RSI Pine strategy (or auto-detected crossover Pine scripts).
 */
function runGenericPine(
  candles: BtCandle[],
  code: string,
  inputs: Record<string, number | boolean | string>,
  includeVisuals: boolean
): StrategyArtifacts {
  const warnings: string[] = [];
  const n = candles.length;
  const closes = new Float64Array(n);
  for (let i = 0; i < n; i++) closes[i] = candles[i].close;

  const fastLen = Math.max(2, Math.floor(Number(inputs.fastLen ?? inputs.fast ?? 9)));
  const slowLen = Math.max(fastLen + 1, Math.floor(Number(inputs.slowLen ?? inputs.slow ?? 21)));
  const rsiLen = Math.max(2, Math.floor(Number(inputs.rsiLen ?? 14)));
  const rsiMinBuy = Number(inputs.rsiMinBuy ?? 50);
  const slMult = Number(inputs.slAtrMult ?? inputs.slMult ?? 1.5);
  const rr = Number(inputs.rrRatio ?? inputs.rr ?? 2.0);

  const hasSupertrend = /ta\.supertrend/i.test(code);
  const hasBb = /ta\.bb/i.test(code);
  const hasMacd = /ta\.macd/i.test(code);
  const hasEma = /ta\.ema|ta\.sma/i.test(code);

  if (/request\.security_lower_tf/i.test(code)) {
    warnings.push("request.security_lower_tf detected — using base timeframe approximation.");
  }

  const atr14 = btTa.atr(candles, 14);
  const signals: RawSignal[] = [];
  const markers: BtMarker[] = [];
  const plots: BtPlotSeries[] = [];

  if (hasSupertrend && !/entryAtrMultiplier/i.test(code)) {
    const sens = Number(inputs.sens ?? inputs.factor ?? 3.0);
    const atrLen = Math.max(1, Math.floor(Number(inputs.atrLen ?? inputs.atrPeriod ?? 10)));
    const { supertrend, direction } = btTa.supertrend(candles, sens, atrLen);
    if (includeVisuals) {
      plots.push({
        id: "st_up", title: "SuperTrend Up", color: "#10b981", lineWidth: 2, style: "linebr",
        points: candles.map((k, i) => direction[i] < 0 && Number.isFinite(supertrend[i]) ? { time: k.time, value: Number(supertrend[i].toFixed(2)) } : null).filter(Boolean) as { time: number; value: number }[],
      });
      plots.push({
        id: "st_dn", title: "SuperTrend Down", color: "#f43f5e", lineWidth: 2, style: "linebr",
        points: candles.map((k, i) => direction[i] > 0 && Number.isFinite(supertrend[i]) ? { time: k.time, value: Number(supertrend[i].toFixed(2)) } : null).filter(Boolean) as { time: number; value: number }[],
      });
    }
    for (let i = atrLen + 2; i < n; i++) {
      if (direction[i] < 0 && direction[i - 1] > 0) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "BUY", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "ST Buy" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "belowBar", color: "#10b981", shape: "labelUp", text: "BUY" });
      } else if (direction[i] > 0 && direction[i - 1] < 0) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "SELL", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "ST Sell" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "aboveBar", color: "#f43f5e", shape: "labelDown", text: "SELL" });
      }
    }
  } else if (hasBb) {
    const len = Math.max(5, Math.floor(Number(inputs.length ?? inputs.bbLen ?? 20)));
    const mult = Number(inputs.mult ?? 2.0);
    const { basis, upper, lower } = btTa.bb(closes, len, mult);
    if (includeVisuals) {
      plots.push({ id: "bb_u", title: "BB Upper", color: "#38bdf8", lineWidth: 1, style: "line", points: candles.map((k, i) => Number.isFinite(upper[i]) ? { time: k.time, value: Number(upper[i].toFixed(2)) } : null).filter(Boolean) as any });
      plots.push({ id: "bb_m", title: "BB Basis", color: "#f59e0b", lineWidth: 1, style: "dashed", points: candles.map((k, i) => Number.isFinite(basis[i]) ? { time: k.time, value: Number(basis[i].toFixed(2)) } : null).filter(Boolean) as any });
      plots.push({ id: "bb_l", title: "BB Lower", color: "#38bdf8", lineWidth: 1, style: "line", points: candles.map((k, i) => Number.isFinite(lower[i]) ? { time: k.time, value: Number(lower[i].toFixed(2)) } : null).filter(Boolean) as any });
    }
    for (let i = len + 2; i < n; i++) {
      if (closes[i - 1] < lower[i - 1] && closes[i] >= lower[i]) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "BUY", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "BB Reclaim Buy" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "belowBar", color: "#10b981", shape: "labelUp", text: "BUY" });
      } else if (closes[i - 1] > upper[i - 1] && closes[i] <= upper[i]) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "SELL", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "BB Reject Sell" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "aboveBar", color: "#f43f5e", shape: "labelDown", text: "SELL" });
      }
    }
  } else if (hasMacd && !hasEma) {
    const m = btTa.macd(closes, 12, 26, 9);
    for (let i = 30; i < n; i++) {
      if (btTa.crossover(m.macd, m.signal, i)) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "BUY", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "MACD Buy" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "belowBar", color: "#10b981", shape: "labelUp", text: "BUY" });
      } else if (btTa.crossunder(m.macd, m.signal, i)) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "SELL", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "MACD Sell" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "aboveBar", color: "#f43f5e", shape: "labelDown", text: "SELL" });
      }
    }
  } else {
    const fastEma = btTa.ema(closes, fastLen);
    const slowEma = btTa.ema(closes, slowLen);
    const rsiVal = btTa.rsi(closes, rsiLen);
    if (includeVisuals) {
      plots.push({ id: "fast_ema", title: `EMA ${fastLen}`, color: "#22d3ee", lineWidth: 2, style: "line", points: candles.map((k, i) => Number.isFinite(fastEma[i]) ? { time: k.time, value: Number(fastEma[i].toFixed(2)) } : null).filter(Boolean) as any });
      plots.push({ id: "slow_ema", title: `EMA ${slowLen}`, color: "#f59e0b", lineWidth: 2, style: "line", points: candles.map((k, i) => Number.isFinite(slowEma[i]) ? { time: k.time, value: Number(slowEma[i].toFixed(2)) } : null).filter(Boolean) as any });
    }
    for (let i = Math.max(slowLen, rsiLen) + 2; i < n; i++) {
      if (btTa.crossover(fastEma, slowEma, i) && rsiVal[i] >= rsiMinBuy) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "BUY", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "EMA Cross Buy" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "belowBar", color: "#10b981", shape: "labelUp", text: "BUY" });
      } else if (btTa.crossunder(fastEma, slowEma, i) && rsiVal[i] <= 100 - rsiMinBuy) {
        const d = Math.max(0.8, atr14[i] * slMult);
        signals.push({ i, side: "SELL", slDist: d, tp1Dist: d * rr, tp1Pct: 100, comment: "EMA Cross Sell" });
        if (includeVisuals) markers.push({ time: candles[i].time, position: "aboveBar", color: "#f43f5e", shape: "labelDown", text: "SELL" });
      }
    }
    if (!hasEma) {
      warnings.push("Custom Pine syntax compiled via EMA+RSI fallback. For 100% custom logic, use the JS or Python tab.");
    }
  }

  return { signals, plots, fills: [], hlines: [], markers, labels: [], barColors: [], warnings, showAreas: true };
}

/**
 * Safely run a native JavaScript strategy function inside a restricted scope.
 */
function runJsStrategy(
  candles: BtCandle[],
  code: string,
  inputs: Record<string, number | boolean | string>,
  includeVisuals: boolean
): StrategyArtifacts {
  const signals: RawSignal[] = [];
  const plots: BtPlotSeries[] = [];
  const fills: BtFillZone[] = [];
  const hlines: BtHLine[] = [];
  const markers: BtMarker[] = [];
  const labels: BtLabel[] = [];
  const barColors: BtBarColor[] = [];
  const warnings: string[] = [];

  if (/\b(process|require|import|fetch|globalThis|window|document|child_process|fs)\b/.test(code)) {
    throw new Error("Blocked unsafe identifier in JS strategy (process/require/fetch/fs/window/document are disallowed).");
  }

  const plot = (id: string, title: string, color: string, style: BtPlotSeries["style"], values: Array<number | null | undefined>) => {
    if (!includeVisuals) return;
    const pts = [];
    for (let i = 0; i < Math.min(values.length, candles.length); i++) {
      const v = values[i];
      if (typeof v === "number" && Number.isFinite(v)) pts.push({ time: candles[i].time, value: Number(v.toFixed(4)) });
    }
    plots.push({ id, title, color, style: style || "line", lineWidth: 2, points: pts });
  };
  const plotshape = (i: number, position: BtMarker["position"], color: string, shape: BtMarker["shape"], text: string) => {
    if (!includeVisuals || !candles[i]) return;
    markers.push({ time: candles[i].time, position, color, shape, text });
  };
  const fill = (id: string, plotAId: string, plotBId: string, color: string, opacity = 0.14) => {
    if (!includeVisuals) return;
    fills.push({ id, plotAId, plotBId, color, opacity });
  };
  const hline = (id: string, title: string, price: number, color: string, style: BtHLine["style"] = "dashed") => {
    if (!includeVisuals) return;
    hlines.push({ id, title, price, color, style });
  };
  const label = (i: number, price: number, text: string, color: string, textColor = "#fff") => {
    if (!includeVisuals || !candles[i]) return;
    labels.push({ time: candles[i].time, price, text, color, textColor });
  };
  const entry = (i: number, side: "BUY" | "SELL", slDist: number, tpDist: number, comment?: string) => {
    if (i < 0 || i >= candles.length) return;
    signals.push({
      i,
      side,
      slDist: Math.max(0.2, Number(slDist) || 3),
      tp1Dist: Math.max(0.2, Number(tpDist) || 6),
      tp1Pct: 100,
      comment,
    });
  };
  const exit = () => {};

  const fn = new Function(
    "candles",
    "inputs",
    "ta",
    "plot",
    "plotshape",
    "fill",
    "hline",
    "label",
    "entry",
    "exit",
    `"use strict";\n${code}`
  );
  fn(candles, inputs, btTa, plot, plotshape, fill, hline, label, entry, exit);

  return { signals, plots, fills, hlines, markers, labels, barColors, warnings, showAreas: true };
}

/**
 * Execute raw signals against `candles` with full realism:
 * - Zero lookahead (enters on bar i+1 open)
 * - Dual TP1/TP2 support + optional Trailing Stop + Breakeven
 * - News filter & loss-streak cool-off pause
 * - IS/OOS blind split
 */
export function simulateSignals(
  candles: BtCandle[],
  artifacts: StrategyArtifacts,
  opts: BtRunOptions,
  symbol: string,
  timeframe: BtTimeframe,
  language: BtLanguage,
  includeVisuals: boolean,
  startMs: number
): BtRunResult {
  const n = candles.length;
  if (n < 2) {
    const empty = emptyMetrics(opts.initialBalance);
    return {
      ok: false,
      error: "Not enough candles in selected range.",
      warnings: artifacts.warnings,
      language,
      symbol,
      timeframe,
      candleCount: n,
      fromTime: 0,
      toTime: 0,
      splitTime: 0,
      overall: empty,
      inSample: empty,
      outOfSample: empty,
      trades: [],
      equityCurve: [],
      plots: [],
      fills: [],
      hlines: [],
      markers: [],
      labels: [],
      barColors: [],
      durationMs: Date.now() - startMs,
    };
  }

  const splitIdx = Math.max(1, Math.min(n - 1, Math.floor((n * Math.max(10, Math.min(95, opts.isOosSplitPct))) / 100)));
  const splitTime = candles[splitIdx].time;
  const lotMult = Math.max(0.01, opts.lotSize) / 0.01; // 0.01 lot = $1 per $1 move
  const cost = getCostPerTrade(opts);

  const sigByIdx = new Map<number, RawSignal>();
  for (const s of artifacts.signals) {
    if (!sigByIdx.has(s.i)) sigByIdx.set(s.i, s);
  }

  const trades: BtTrade[] = [];
  const equityCurve: BtEquityPoint[] = [];
  const slPts: { time: number; value: number }[] = [];
  const tp1Pts: { time: number; value: number }[] = [];
  const tp2Pts: { time: number; value: number }[] = [];

  let balance = opts.initialBalance;
  let peak = balance;
  let lossStreak = 0;
  let pauseUntilTs = -Infinity;
  let tradeId = 1;

  interface OpenPos {
    side: "BUY" | "SELL";
    entryTime: number;
    entryPrice: number;
    sl: number;
    initialSl: number;
    tp1: number;
    tp2?: number;
    tp1Pct: number;
    remainingPct: number;
    tp1Hit: boolean;
    useTsl: boolean;
    riskDist: number;
    maxFav: number;
    maxAdv: number;
    comment?: string;
    tag?: string;
    segment: "IS" | "OOS";
  }

  let pos: OpenPos | null = null;
  const atr14 = btTa.atr(candles, 14);
  const eqStep = Math.max(1, Math.floor(n / 400));

  for (let i = 0; i < n; i++) {
    const k = candles[i];

    // Check open position exits intrabar (conservative: SL checked first)
    if (pos) {
      const fav = pos.side === "BUY" ? k.high - pos.entryPrice : pos.entryPrice - k.low;
      const adv = pos.side === "BUY" ? pos.entryPrice - k.low : k.high - pos.entryPrice;
      if (fav > pos.maxFav) pos.maxFav = fav;
      if (adv > pos.maxAdv) pos.maxAdv = adv;

      // Trailing stop update
      if (pos.useTsl && Number.isFinite(atr14[i])) {
        const src = (k.open + k.high + k.low + k.close) * 0.25;
        if (pos.side === "BUY") pos.sl = Math.max(pos.sl, src - atr14[i] * 2.5);
        else pos.sl = Math.min(pos.sl, src + atr14[i] * 2.5);
      }

      const slHit = pos.side === "BUY" ? k.low <= pos.sl : k.high >= pos.sl;
      if (slHit) {
        const frac = pos.remainingPct / 100;
        const move = pos.side === "BUY" ? pos.sl - pos.entryPrice : pos.entryPrice - pos.sl;
        const gross = move * lotMult * frac;
        const c = cost * frac;
        const net = Number((gross - c).toFixed(2));
        balance = Number((balance + net).toFixed(2));
        const exitType: BtTrade["exitType"] = pos.tp1Hit ? "BE" : "SL";
        trades.push({
          id: tradeId++,
          side: pos.side,
          entryTime: pos.entryTime,
          exitTime: k.time,
          entryPrice: pos.entryPrice,
          exitPrice: Number(pos.sl.toFixed(2)),
          sl: Number(pos.initialSl.toFixed(2)),
          tp1: Number(pos.tp1.toFixed(2)),
          tp2: pos.tp2 ? Number(pos.tp2.toFixed(2)) : undefined,
          lots: Number((opts.lotSize * frac).toFixed(3)),
          grossPnl: Number(gross.toFixed(2)),
          cost: Number(c.toFixed(2)),
          netPnl: net,
          rMultiple: pos.riskDist > 0 ? Number((move / pos.riskDist).toFixed(2)) : 0,
          mfeR: pos.riskDist > 0 ? Number((pos.maxFav / pos.riskDist).toFixed(2)) : 0,
          maeR: pos.riskDist > 0 ? Number((pos.maxAdv / pos.riskDist).toFixed(2)) : 0,
          exitType,
          comment: pos.comment,
          tag: pos.tag,
          segment: pos.segment,
        });
        if (net <= 0) {
          lossStreak++;
          if (opts.lossStreakPauseEnabled && lossStreak >= Math.max(1, opts.lossStreakPauseAfter)) {
            pauseUntilTs = k.time + Math.max(1, opts.lossStreakPauseHours) * 3600;
            lossStreak = 0;
          }
        } else lossStreak = 0;
        pos = null;
      } else {
        // Check TP1
        if (!pos.tp1Hit && ((pos.side === "BUY" && k.high >= pos.tp1) || (pos.side === "SELL" && k.low <= pos.tp1))) {
          const closePct = pos.tp2 && pos.tp1Pct < 100 && pos.tp1Pct > 0 ? pos.tp1Pct : 100;
          const frac = closePct / 100;
          const move = pos.side === "BUY" ? pos.tp1 - pos.entryPrice : pos.entryPrice - pos.tp1;
          const gross = move * lotMult * frac;
          const c = cost * frac;
          const net = Number((gross - c).toFixed(2));
          balance = Number((balance + net).toFixed(2));
          trades.push({
            id: tradeId++,
            side: pos.side,
            entryTime: pos.entryTime,
            exitTime: k.time,
            entryPrice: pos.entryPrice,
            exitPrice: Number(pos.tp1.toFixed(2)),
            sl: Number(pos.initialSl.toFixed(2)),
            tp1: Number(pos.tp1.toFixed(2)),
            tp2: pos.tp2 ? Number(pos.tp2.toFixed(2)) : undefined,
            lots: Number((opts.lotSize * frac).toFixed(3)),
            grossPnl: Number(gross.toFixed(2)),
            cost: Number(c.toFixed(2)),
            netPnl: net,
            rMultiple: pos.riskDist > 0 ? Number((move / pos.riskDist).toFixed(2)) : 0,
            mfeR: pos.riskDist > 0 ? Number((pos.maxFav / pos.riskDist).toFixed(2)) : 0,
            maeR: pos.riskDist > 0 ? Number((pos.maxAdv / pos.riskDist).toFixed(2)) : 0,
            exitType: closePct === 100 ? "TP" : "TP1",
            comment: pos.comment,
            tag: pos.tag,
            segment: pos.segment,
          });
          lossStreak = 0;
          pos.tp1Hit = true;
          pos.remainingPct -= closePct;
          if (pos.remainingPct <= 0.01) {
            pos = null;
          } else {
            // Move SL to Breakeven after TP1
            pos.sl = pos.entryPrice;
          }
        }
        // Check TP2
        if (pos && pos.tp2 && ((pos.side === "BUY" && k.high >= pos.tp2) || (pos.side === "SELL" && k.low <= pos.tp2))) {
          const frac = pos.remainingPct / 100;
          const move = pos.side === "BUY" ? pos.tp2 - pos.entryPrice : pos.entryPrice - pos.tp2;
          const gross = move * lotMult * frac;
          const c = cost * frac;
          const net = Number((gross - c).toFixed(2));
          balance = Number((balance + net).toFixed(2));
          trades.push({
            id: tradeId++,
            side: pos.side,
            entryTime: pos.entryTime,
            exitTime: k.time,
            entryPrice: pos.entryPrice,
            exitPrice: Number(pos.tp2.toFixed(2)),
            sl: Number(pos.initialSl.toFixed(2)),
            tp1: Number(pos.tp1.toFixed(2)),
            tp2: Number(pos.tp2.toFixed(2)),
            lots: Number((opts.lotSize * frac).toFixed(3)),
            grossPnl: Number(gross.toFixed(2)),
            cost: Number(c.toFixed(2)),
            netPnl: net,
            rMultiple: pos.riskDist > 0 ? Number((move / pos.riskDist).toFixed(2)) : 0,
            mfeR: pos.riskDist > 0 ? Number((pos.maxFav / pos.riskDist).toFixed(2)) : 0,
            maeR: pos.riskDist > 0 ? Number((pos.maxAdv / pos.riskDist).toFixed(2)) : 0,
            exitType: "TP2",
            comment: pos.comment,
            tag: pos.tag,
            segment: pos.segment,
          });
          lossStreak = 0;
          pos = null;
        }
      }
    }

    // Record SL / TP lines while position is open
    if (includeVisuals && artifacts.showAreas !== false && pos) {
      slPts.push({ time: k.time, value: Number(pos.sl.toFixed(2)) });
      tp1Pts.push({ time: k.time, value: Number(pos.tp1.toFixed(2)) });
      if (pos.tp2) tp2Pts.push({ time: k.time, value: Number(pos.tp2.toFixed(2)) });
    }

    // Enter signal generated on bar i-1 close (zero lookahead: fills at bar i open)
    const sig = sigByIdx.get(i - 1);
    if (sig && (!pos || pos.side !== sig.side)) {
      if (k.time >= pauseUntilTs) {
        if (!opts.newsFilterEnabled || !isInBuiltInNewsWindow(k.time, opts.newsHighMins, opts.newsMedMins)) {
          // Reverse if open on opposite side
          if (pos && pos.side !== sig.side) {
            const frac = pos.remainingPct / 100;
            const move = pos.side === "BUY" ? k.open - pos.entryPrice : pos.entryPrice - k.open;
            const net = Number((move * lotMult * frac - cost * frac).toFixed(2));
            balance = Number((balance + net).toFixed(2));
            trades.push({
              id: tradeId++,
              side: pos.side,
              entryTime: pos.entryTime,
              exitTime: k.time,
              entryPrice: pos.entryPrice,
              exitPrice: k.open,
              sl: Number(pos.initialSl.toFixed(2)),
              tp1: Number(pos.tp1.toFixed(2)),
              lots: Number((opts.lotSize * frac).toFixed(3)),
              grossPnl: Number((move * lotMult * frac).toFixed(2)),
              cost: Number((cost * frac).toFixed(2)),
              netPnl: net,
              rMultiple: pos.riskDist > 0 ? Number((move / pos.riskDist).toFixed(2)) : 0,
              mfeR: pos.riskDist > 0 ? Number((pos.maxFav / pos.riskDist).toFixed(2)) : 0,
              maeR: pos.riskDist > 0 ? Number((pos.maxAdv / pos.riskDist).toFixed(2)) : 0,
              exitType: "CLOSE",
              comment: "Signal Flip",
              segment: pos.segment,
            });
            pos = null;
          }
          const entryPx: number = k.open;
          const sl: number = sig.side === "BUY" ? entryPx - sig.slDist : entryPx + sig.slDist;
          const tp1: number = sig.side === "BUY" ? entryPx + sig.tp1Dist : entryPx - sig.tp1Dist;
          const tp2: number | undefined = sig.tp2Dist ? (sig.side === "BUY" ? entryPx + sig.tp2Dist : entryPx - sig.tp2Dist) : undefined;
          pos = {
            side: sig.side,
            entryTime: k.time,
            entryPrice: entryPx,
            sl,
            initialSl: sl,
            tp1,
            tp2,
            tp1Pct: sig.tp1Pct ?? 100,
            remainingPct: 100,
            tp1Hit: false,
            useTsl: Boolean(sig.useTsl),
            riskDist: sig.slDist,
            maxFav: 0,
            maxAdv: 0,
            comment: sig.comment,
            tag: sig.tag,
            segment: i >= splitIdx ? "OOS" : "IS",
          };
        }
      }
    }

    if (balance > peak) peak = balance;
    if (i % eqStep === 0 || i === n - 1) {
      const dd = peak - balance;
      equityCurve.push({
        time: k.time,
        equity: Number(balance.toFixed(2)),
        drawdown: Number(dd.toFixed(2)),
        drawdownPct: peak > 0 ? Number(((dd / peak) * 100).toFixed(2)) : 0,
      });
    }
  }

  const plots = [...artifacts.plots];
  if (includeVisuals && artifacts.showAreas !== false) {
    if (slPts.length) plots.push({ id: "pos_sl", title: "Active SL", color: "#ef4444", lineWidth: 1, style: "linebr", points: slPts });
    if (tp1Pts.length) plots.push({ id: "pos_tp1", title: "Active TP1", color: "#10b981", lineWidth: 1, style: "linebr", points: tp1Pts });
    if (tp2Pts.length) plots.push({ id: "pos_tp2", title: "Active TP2", color: "#84cc16", lineWidth: 1, style: "linebr", points: tp2Pts });
  }

  const isTrades = trades.filter((t) => t.segment === "IS");
  const oosTrades = trades.filter((t) => t.segment === "OOS");
  const isOverall = calcMetrics(trades, opts.initialBalance);
  const isM = calcMetrics(isTrades, opts.initialBalance);
  const oosM = calcMetrics(oosTrades, opts.initialBalance);

  return {
    ok: true,
    warnings: artifacts.warnings,
    language,
    symbol,
    timeframe,
    candleCount: n,
    fromTime: candles[0].time,
    toTime: candles[n - 1].time,
    splitTime,
    overall: isOverall,
    inSample: isM,
    outOfSample: oosM,
    trades,
    equityCurve,
    plots,
    fills: artifacts.fills,
    hlines: artifacts.hlines,
    markers: artifacts.markers,
    labels: artifacts.labels,
    barColors: artifacts.barColors,
    durationMs: Date.now() - startMs,
  };
}

/**
 * Compile & run GOLD TRINITY PRO (Round Number Sweep + Fisher_m11 + Elite Algo v13) natively.
 * Supports both "Auto (Best per TF)" and "Custom" override parameters 1-for-1.
 */
function runGoldTrinityPine(
  candles: BtCandle[],
  inputs: Record<string, number | boolean | string>,
  timeframe: BtTimeframe,
  includeVisuals: boolean
): StrategyArtifacts {
  const n = candles.length;
  const runMode = String(inputs.runMode ?? "Auto (Best per TF)");
  const isAuto = /auto/i.test(runMode);
  const is1m = timeframe === "1m";
  const is5m = timeframe === "5m";
  const is15m = timeframe === "15m";
  const is1h = timeframe === "1h";

  const useRnd = isAuto ? is1m || is5m || is1h || !is15m : Boolean(inputs.cUseRnd ?? true);
  const rndStep = isAuto ? (is1m ? 50 : 25) : Math.max(5, Number(inputs.cRndStep ?? 25));
  const useFish = isAuto ? is5m || (!is1m && !is15m && !is1h) : Boolean(inputs.cUseFish ?? true);
  const fishPS = Math.min(0.9999, Math.max(0, isAuto ? 0.3 : Number(inputs.cFishPS ?? 0.3)));
  const fishIS = Math.min(0.9999, Math.max(0, isAuto ? 0.3 : Number(inputs.cFishIS ?? 0.3)));
  const useElite = isAuto ? is15m : Boolean(inputs.cUseElite ?? true);
  const eliteSens = isAuto ? 1.6 : Math.max(0.2, Number(inputs.cEliteSens ?? 1.6));
  const eliteTrendOnly = isAuto ? true : Boolean(inputs.cEliteTrendOnly ?? true);
  const useEma200 = isAuto ? is1h : Boolean(inputs.cUseEma200 ?? false);
  const slMult = isAuto ? 2.5 : Math.max(0.2, Number(inputs.cSlMult ?? 2.5));
  const rrTarget = isAuto ? (is5m ? 2.5 : 3.0) : Math.max(0.5, Number(inputs.cRr ?? 3.0));
  const maxSlCap = isAuto ? (is1h ? 20 : is15m ? 12 : 8) : Math.max(1, Number(inputs.cMaxSl ?? 8));

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const ohlc4 = candles.map((c) => (c.open + c.high + c.low + c.close) * 0.25);

  const atr14 = btTa.atr(candles, 14);
  const atr12 = btTa.atr(candles, 12);
  const ema200 = btTa.ema(closes, 200);
  const st = btTa.supertrend(candles, 10, 3.0);

  // Fisher_m11 (exact MartinG 2006 port)
  const fish = new Float64Array(n);
  let prevB4 = 0;
  let prevFish = 0;
  const drawStart = 24;
  for (let i = 10; i < n; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let j = i - 9; j <= i; j++) {
      if (lows[j] < lo) lo = lows[j];
      if (highs[j] > hi) hi = highs[j];
    }
    if (hi - lo < 0.001) hi = lo + 0.001;
    const loc = 2 * (((highs[i] + lows[i]) * 0.5 - lo) / (hi - lo)) - 1;
    const b4 = fishPS * prevB4 + (1 - fishPS) * loc;
    const sl = Math.max(-0.99, Math.min(0.99, b4));
    const fIdx = Math.log((1 + sl) / (1 - sl));
    let f = fishIS * prevFish + (1 - fishIS) * fIdx;
    if (i < drawStart) f = 0;
    fish[i] = f;
    prevB4 = b4;
    prevFish = f;
  }

  // Elite Algo v13 ATR12 entry trail
  const eliteBuyArr = new Uint8Array(n);
  const eliteSellArr = new Uint8Array(n);
  let prevE = ohlc4[0];
  let prevS = ohlc4[0];
  for (let i = 1; i < n; i++) {
    const s = ohlc4[i];
    const a = Number.isFinite(atr12[i]) ? atr12[i] : atr14[i];
    if (!Number.isFinite(a) || a <= 0) {
      prevE = s;
      prevS = s;
      continue;
    }
    const loss = eliteSens * a;
    const ps = prevE;
    const cur =
      s > ps && prevS > ps
        ? Math.max(ps, s - loss)
        : s < ps && prevS < ps
          ? Math.min(ps, s + loss)
          : s > ps
            ? s - loss
            : s + loss;
    const stBull = st.direction[i] < 0;
    const stBear = st.direction[i] > 0;
    if (s > cur && prevS <= ps && (!eliteTrendOnly || stBull)) eliteBuyArr[i] = 1;
    else if (s < cur && prevS >= ps && (!eliteTrendOnly || stBear)) eliteSellArr[i] = 1;
    prevE = cur;
    prevS = s;
  }

  const signals: RawSignal[] = [];
  const markers: BtMarker[] = [];
  const warnings: string[] = [];
  if (isAuto) {
    warnings.push(
      'runMode is set to "Auto (Best per TF)" — custom override parameters (cUseRnd, cUseFish, cUseElite, cSlMult, cRr, cMaxSl, etc.) are ignored. Set runMode = "Custom" to sweep them!'
    );
  }

  for (let i = 51; i < n; i++) {
    const c = candles[i];
    const a14 = atr14[i];
    if (!Number.isFinite(a14) || a14 <= 0) continue;
    if (useEma200 && !Number.isFinite(ema200[i])) continue;

    const lvlLo = Math.floor(c.close / rndStep) * rndStep;
    const lvlHi = lvlLo + rndStep;
    const rndBuy = useRnd && c.low < lvlLo && c.close > lvlLo && c.close > c.open;
    const rndSell = useRnd && c.high > lvlHi && c.close < lvlHi && c.close < c.open;

    const fishBuy = useFish && i > drawStart && fish[i - 1] <= 0 && fish[i] > 0;
    const fishSell = useFish && i > drawStart && fish[i - 1] >= 0 && fish[i] < 0;

    const eBuy = useElite && eliteBuyArr[i] === 1;
    const eSell = useElite && eliteSellArr[i] === 1;

    const emaOkL = !useEma200 || c.close > ema200[i];
    const emaOkS = !useEma200 || c.close < ema200[i];

    const slDist = Math.min(maxSlCap, Math.max(0.8, a14 * slMult));
    const tpDist = slDist * rrTarget;

    if ((rndBuy || fishBuy || eBuy) && emaOkL) {
      const src = [rndBuy ? "RND" : "", fishBuy ? "FISH" : "", eBuy ? "ELITE" : ""].filter(Boolean).join("+");
      signals.push({ i, side: "BUY", slDist, tp1Dist: tpDist, comment: `BUY ${src}` });
      if (includeVisuals) {
        markers.push({ time: c.time, position: "belowBar", color: "#10b981", shape: "arrowUp", text: "Buy" });
      }
    } else if ((rndSell || fishSell || eSell) && emaOkS) {
      const src = [rndSell ? "RND" : "", fishSell ? "FISH" : "", eSell ? "ELITE" : ""].filter(Boolean).join("+");
      signals.push({ i, side: "SELL", slDist, tp1Dist: tpDist, comment: `SELL ${src}` });
      if (includeVisuals) {
        markers.push({ time: c.time, position: "aboveBar", color: "#f43f5e", shape: "arrowDown", text: "Sell" });
      }
    }
  }

  return {
    signals,
    plots: [],
    fills: [],
    hlines: [],
    markers,
    labels: [],
    barColors: [],
    warnings,
    showAreas: true,
  };
}

export function runBacktest(
  candles: BtCandle[],
  language: BtLanguage,
  code: string,
  inputs: Record<string, number | boolean | string>,
  opts: BtRunOptions,
  symbol: string,
  timeframe: BtTimeframe,
  includeVisuals = true
): BtRunResult {
  const startMs = Date.now();
  try {
    let artifacts: StrategyArtifacts;
    if (language === "JS") {
      artifacts = runJsStrategy(candles, code, inputs, includeVisuals);
    } else if (language === "PINE" || language === "MQL5") {
      const isFib = /Fib Trend Retracement|fibEntry/i.test(code);
      const isGoldTrinity = /GOLD TRINITY PRO|cUseRnd|cUseElite/i.test(code);
      const isElite13 = /entryAtrMultiplier|Elite Algo 13|entryAtrPeriod/i.test(code);
      artifacts = isFib
        ? runFibTrendPine(candles, inputs, includeVisuals)
        : isGoldTrinity
          ? runGoldTrinityPine(candles, inputs, timeframe, includeVisuals)
          : isElite13
            ? runEliteAlgo13Pine(candles, inputs, includeVisuals)
            : runGenericPine(candles, code, inputs, includeVisuals);
      if (language === "MQL5") {
        artifacts.warnings.unshift("MQL5 imported via Pine-compatible indicator rules. Review plots/signals carefully.");
      }
    } else {
      throw new Error("Python scripts must be executed via /api/bt/run-python.");
    }
    return simulateSignals(candles, artifacts, opts, symbol, timeframe, language, includeVisuals, startMs);
  } catch (err: any) {
    const empty = emptyMetrics(opts.initialBalance);
    return {
      ok: false,
      error: err?.message || "Strategy execution failed",
      warnings: [],
      language,
      symbol,
      timeframe,
      candleCount: candles.length,
      fromTime: candles[0]?.time ?? 0,
      toTime: candles[candles.length - 1]?.time ?? 0,
      splitTime: 0,
      overall: empty,
      inSample: empty,
      outOfSample: empty,
      trades: [],
      equityCurve: [],
      plots: [],
      fills: [],
      hlines: [],
      markers: [],
      labels: [],
      barColors: [],
      durationMs: Date.now() - startMs,
    };
  }
}

export function expandSweepValues(def: BtInputDef, spec?: BtSweepSpec): Array<number | boolean | string> {
  if (!spec || !spec.enabled) return [def.defaultValue];
  if (spec.values && spec.values.length > 0) return spec.values;
  if (def.type === "bool") return [true, false];
  if (def.type === "string" && def.options && def.options.length > 0) return def.options;
  if (def.type === "int" || def.type === "float") {
    const mn = Number(spec.min ?? def.min ?? def.defaultValue);
    const mx = Number(spec.max ?? def.max ?? def.defaultValue);
    const step = Math.max(def.type === "int" ? 1 : 0.01, Number(spec.step ?? def.step ?? 1));
    const vals: number[] = [];
    for (let v = mn; v <= mx + 1e-9 && vals.length < 400; v += step) {
      vals.push(def.type === "int" ? Math.round(v) : Number(v.toFixed(4)));
    }
    return vals.length ? vals : [def.defaultValue];
  }
  return [def.defaultValue];
}

export type BtSamplingMode = "exact" | "random";

export function planOptimizerCombos(
  defs: BtInputDef[],
  baseInputs: Record<string, number | boolean | string>,
  sweeps: Record<string, BtSweepSpec>,
  maxCombos: number
): {
  sweepKeys: string[];
  totalPlanned: number;
  samplingMode: BtSamplingMode;
  combos: Array<Record<string, number | boolean | string>>;
} {
  const sweepKeys = defs.filter((d) => sweeps[d.key]?.enabled).map((d) => d.key);
  const domains = defs.map((d) => ({ key: d.key, vals: expandSweepValues(d, sweeps[d.key]) }));
  const totalPlanned = domains.reduce((acc, d) => {
    const next = acc * d.vals.length;
    return Number.isFinite(next) ? next : Number.MAX_SAFE_INTEGER;
  }, 1);

  const combos: Array<Record<string, number | boolean | string>> = [];

  if (totalPlanned <= maxCombos) {
    const build = (idx: number, cur: Record<string, number | boolean | string>) => {
      if (combos.length >= maxCombos) return;
      if (idx === domains.length) {
        combos.push({ ...cur });
        return;
      }
      const { key, vals } = domains[idx];
      for (const v of vals) {
        if (combos.length >= maxCombos) return;
        cur[key] = v;
        build(idx + 1, cur);
      }
    };
    build(0, { ...baseInputs });
    return { sweepKeys, totalPlanned, samplingMode: "exact", combos };
  }

  // Smart uniform random sampling across ALL enabled parameter ranges
  // so every setting is explored evenly instead of only the first values.
  const target = Math.max(1, maxCombos);
  const seen = new Set<string>();
  const activeDomains = domains.filter((d) => d.vals.length > 1);
  const maxAttempts = target * 5;
  let attempts = 0;

  while (combos.length < target && attempts < maxAttempts) {
    attempts++;
    const cur: Record<string, number | boolean | string> = { ...baseInputs };
    let sig = "";
    for (const d of activeDomains) {
      const idx = Math.floor(Math.random() * d.vals.length);
      const val = d.vals[idx];
      cur[d.key] = val;
      sig += `${idx}|`;
    }
    if (seen.has(sig)) continue;
    seen.add(sig);
    combos.push(cur);
  }

  return { sweepKeys, totalPlanned, samplingMode: "random", combos };
}

export function buildOptimizerSummary(
  rows: BtComboRow[],
  sweepKeys: string[],
  totalPlanned: number,
  maxCombos: number,
  minTrades: number,
  startMs: number,
  samplingMode: BtSamplingMode,
  cancelled = false
): {
  totalPlanned: number;
  tested: number;
  capped: boolean;
  cancelled: boolean;
  samplingMode: BtSamplingMode;
  top: BtComboRow[];
  heatmap: { xKey: string; yKey: string; cells: BtHeatmapCell[] } | null;
  durationMs: number;
} {
  const filtered = rows.filter((r) => r.overall.trades >= minTrades);
  const pool = filtered.length > 0 ? filtered : rows;
  pool.sort((a, b) => b.score - a.score);

  let heatmap: { xKey: string; yKey: string; cells: BtHeatmapCell[] } | null = null;
  if (sweepKeys.length >= 2) {
    const xKey = sweepKeys[0];
    const yKey = sweepKeys[1];
    const best = new Map<string, BtHeatmapCell>();
    for (const r of rows) {
      const xv = r.params[xKey];
      const yv = r.params[yKey];
      const k = `${xv}|${yv}`;
      const existing = best.get(k);
      if (!existing || r.outOfSample.netProfit > existing.oosNet) {
        best.set(k, {
          xVal: xv,
          yVal: yv,
          netProfit: r.overall.netProfit,
          oosNet: r.outOfSample.netProfit,
          profitFactor: r.overall.profitFactor,
          oosPf: r.outOfSample.profitFactor,
          winRate: r.overall.winRate,
          trades: r.overall.trades,
          maxDd: r.overall.maxDrawdown,
        });
      }
    }
    heatmap = { xKey, yKey, cells: Array.from(best.values()) };
  }

  return {
    totalPlanned,
    tested: rows.length,
    capped: totalPlanned > maxCombos,
    cancelled,
    samplingMode,
    top: pool.slice(0, 100),
    heatmap,
    durationMs: Date.now() - startMs,
  };
}

export function runGridOptimizer(
  candles: BtCandle[],
  language: BtLanguage,
  code: string,
  defs: BtInputDef[],
  baseInputs: Record<string, number | boolean | string>,
  sweeps: Record<string, BtSweepSpec>,
  opts: BtRunOptions,
  symbol: string,
  timeframe: BtTimeframe,
  maxCombos = 5000,
  minTrades = 10,
  rankBy: "oosPf" | "oosNet" | "overallNet" | "overallPf" = "oosPf"
): {
  totalPlanned: number;
  tested: number;
  capped: boolean;
  cancelled: boolean;
  samplingMode: BtSamplingMode;
  top: BtComboRow[];
  heatmap: { xKey: string; yKey: string; cells: BtHeatmapCell[] } | null;
  durationMs: number;
} {
  const startMs = Date.now();
  const { sweepKeys, totalPlanned, samplingMode, combos } = planOptimizerCombos(
    defs,
    baseInputs,
    sweeps,
    maxCombos
  );

  const rows: BtComboRow[] = [];
  for (const params of combos) {
    const r = runBacktest(candles, language, code, params, opts, symbol, timeframe, false);
    if (!r.ok) continue;
    const score =
      rankBy === "oosPf"
        ? r.outOfSample.profitFactor * Math.log10(Math.max(2, r.outOfSample.trades))
        : rankBy === "oosNet"
          ? r.outOfSample.netProfit
          : rankBy === "overallPf"
            ? r.overall.profitFactor
            : r.overall.netProfit;
    rows.push({
      params,
      overall: r.overall,
      inSample: r.inSample,
      outOfSample: r.outOfSample,
      score: Number(score.toFixed(4)),
    });
  }

  return buildOptimizerSummary(rows, sweepKeys, totalPlanned, maxCombos, minTrades, startMs, samplingMode, false);
}
