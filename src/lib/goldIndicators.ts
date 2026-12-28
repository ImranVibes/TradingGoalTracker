import type { GoldCandle } from "./ctrader";

export interface IndicatorSettings {
  ema9: { enabled: boolean; period: number };
  ema21: { enabled: boolean; period: number };
  ema50: { enabled: boolean; period: number };
  ema200: { enabled: boolean; period: number };
  vwap: { enabled: boolean };
  bollinger: { enabled: boolean; period: number; stdDev: number };
  volume: { enabled: boolean };
  rsi: { enabled: boolean; period: number };
  macd: { enabled: boolean; fast: number; slow: number; signal: number };
  atr: { enabled: boolean; period: number };
  supportResistance: { enabled: boolean };
  prevDayHL: { enabled: boolean };
  prevWeekHL: { enabled: boolean };
  sessionHL: { enabled: boolean };
  fvg: { enabled: boolean };
  orderBlocks: { enabled: boolean };
  equalHL: { enabled: boolean };
  liquiditySweeps: { enabled: boolean };
  tradingSignals: { enabled: boolean };
}

// Clean default display: Candlesticks + Volume + EMA 200 + VWAP + Trading Signals
export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  ema9: { enabled: false, period: 9 },
  ema21: { enabled: false, period: 21 },
  ema50: { enabled: false, period: 50 },
  ema200: { enabled: true, period: 200 },
  vwap: { enabled: true },
  bollinger: { enabled: false, period: 20, stdDev: 2 },
  volume: { enabled: true },
  rsi: { enabled: false, period: 14 },
  macd: { enabled: false, fast: 12, slow: 26, signal: 9 },
  atr: { enabled: false, period: 14 },
  supportResistance: { enabled: false },
  prevDayHL: { enabled: false },
  prevWeekHL: { enabled: false },
  sessionHL: { enabled: false },
  fvg: { enabled: false },
  orderBlocks: { enabled: false },
  equalHL: { enabled: false },
  liquiditySweeps: { enabled: false },
  tradingSignals: { enabled: true },
};

export const TIMEFRAME_SECONDS: Record<string, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "6m": 360,
  "7m": 420,
  "9m": 540,
  "10m": 600,
  "11m": 660,
  "12m": 720,
  "13m": 780,
  "14m": 840,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
};

/**
 * Makes candle data safe for a candlestick chart:
 * - drops empty / impossible bars
 * - converts millisecond timestamps to seconds
 * - snaps every timestamp to its timeframe bucket
 * - merges candles that fall into the same bucket (open kept, close kept,
 *   high/low extended, volume added) so two bars never share a slot
 * The result is sorted by time and always has one candle per timeframe slot.
 */
export function normalizeGoldCandles(candles: GoldCandle[], timeframe: string): GoldCandle[] {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const tfSec = TIMEFRAME_SECONDS[timeframe] || 0;

  // Keep the real timestamp for ordering, so the open and close of a merged
  // slot always come from the earliest and latest candle.
  const prepared: Array<GoldCandle & { rawTime: number }> = [];
  for (const c of candles) {
    if (!c) continue;
    const rawTime = Number(c.time);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    if (!Number.isFinite(rawTime) || rawTime <= 0) continue;
    if (![open, high, low, close].every((v) => Number.isFinite(v) && v > 0)) continue;
    let time = rawTime > 1e12 ? Math.floor(rawTime / 1000) : Math.floor(rawTime);
    if (tfSec > 1) time = Math.floor(time / tfSec) * tfSec;
    prepared.push({
      rawTime,
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Number.isFinite(Number(c.volume)) ? Math.max(0, Number(c.volume)) : 0,
    });
  }

  prepared.sort((a, b) => a.rawTime - b.rawTime || a.time - b.time);

  const out: GoldCandle[] = [];
  for (const c of prepared) {
    const last = out[out.length - 1];
    if (last && last.time === c.time) {
      last.high = Math.max(last.high, c.high);
      last.low = Math.min(last.low, c.low);
      last.close = c.close;
      last.volume += c.volume;
    } else {
      out.push({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
    }
  }
  return out;
}

/**
 * Combines two candle lists without mixing sources inside one bar:
 * `preferred` wins for any bucket it already has, `extra` only fills gaps.
 */
export function mergeGoldCandles(
  preferred: GoldCandle[],
  extra: GoldCandle[],
  timeframe: string
): GoldCandle[] {
  const preferredNorm = normalizeGoldCandles(preferred, timeframe);
  const extraNorm = normalizeGoldCandles(extra, timeframe);
  const map = new Map<number, GoldCandle>();
  for (const c of extraNorm) map.set(c.time, c);
  for (const c of preferredNorm) map.set(c.time, c);
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

export interface PriceLevelLine {
  price: number;
  label: string;
  color: string;
  style: "solid" | "dashed" | "dotted";
  category: "PDHL" | "PWHL" | "SESSION" | "SR" | "EQHL" | "FVG" | "OB";
  invalidated?: boolean;
}

export interface SweepMarker {
  time: number;
  position: "aboveBar" | "belowBar";
  color: string;
  shape: "arrowUp" | "arrowDown";
  text: string;
}

export interface ChartZone {
  id: string;
  top: number;
  bottom: number;
  label: string;
  fillColor: string;
  borderColor: string;
  category: "SR" | "FVG" | "OB" | "PD_EQ" | "RR";
}

export function computeEmaLine(candles: GoldCandle[], period: number) {
  const out: { time: number; value: number }[] = [];
  if (candles.length === 0 || period < 1) return out;
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  for (const c of candles) {
    ema = c.close * k + ema * (1 - k);
    out.push({ time: c.time, value: Number(ema.toFixed(2)) });
  }
  return out;
}

export function computeVwapLine(candles: GoldCandle[]) {
  const out: { time: number; value: number }[] = [];
  let currentDay = "";
  let cumPv = 0;
  let cumVol = 0;
  for (const c of candles) {
    const day = new Date(c.time * 1000).toISOString().slice(0, 10);
    if (day !== currentDay) {
      currentDay = day;
      cumPv = 0;
      cumVol = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    const v = Math.max(1, c.volume);
    cumPv += typical * v;
    cumVol += v;
    out.push({ time: c.time, value: Number((cumPv / cumVol).toFixed(2)) });
  }
  return out;
}

export function computeBollingerSeries(candles: GoldCandle[], period = 20, stdDev = 2) {
  const upper: { time: number; value: number }[] = [];
  const middle: { time: number; value: number }[] = [];
  const lower: { time: number; value: number }[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) continue;
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      varSum += Math.pow(candles[j].close - mean, 2);
    }
    const sd = Math.sqrt(varSum / period);
    const t = candles[i].time;
    middle.push({ time: t, value: Number(mean.toFixed(2)) });
    upper.push({ time: t, value: Number((mean + stdDev * sd).toFixed(2)) });
    lower.push({ time: t, value: Number((mean - stdDev * sd).toFixed(2)) });
  }
  return { upper, middle, lower };
}

export function computeRsiSeries(candles: GoldCandle[], period = 14) {
  const out: { time: number; value: number }[] = [];
  if (candles.length <= period) return out;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;

  const firstRs = avgLoss === 0 ? 100 : avgGain / avgLoss;
  out.push({
    time: candles[period].time,
    value: Number((avgLoss === 0 ? 100 : 100 - 100 / (1 + firstRs)).toFixed(2)),
  });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: candles[i].time, value: Number(rsi.toFixed(2)) });
  }
  return out;
}

export function computeMacdSeries(candles: GoldCandle[], fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = computeEmaLine(candles, fast);
  const emaSlow = computeEmaLine(candles, slow);
  const macdLine: { time: number; value: number }[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < slow - 1) continue;
    macdLine.push({
      time: candles[i].time,
      value: Number((emaFast[i].value - emaSlow[i].value).toFixed(2)),
    });
  }
  const signalLine: { time: number; value: number }[] = [];
  const histogram: { time: number; value: number; color: string }[] = [];
  if (macdLine.length === 0) return { macdLine, signalLine, histogram };

  const k = 2 / (signalPeriod + 1);
  let sig = macdLine[0].value;
  for (const m of macdLine) {
    sig = m.value * k + sig * (1 - k);
    const sigVal = Number(sig.toFixed(2));
    const histVal = Number((m.value - sigVal).toFixed(2));
    signalLine.push({ time: m.time, value: sigVal });
    histogram.push({
      time: m.time,
      value: histVal,
      color: histVal >= 0 ? "rgba(16, 185, 129, 0.55)" : "rgba(239, 68, 68, 0.55)",
    });
  }
  return { macdLine, signalLine, histogram };
}

export function computeAtrSeries(candles: GoldCandle[], period = 14) {
  const out: { time: number; value: number }[] = [];
  if (candles.length <= period) return out;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prev = candles[i - 1].close;
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev)));
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out.push({ time: candles[period].time, value: Number(atr.toFixed(2)) });
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out.push({ time: candles[i + 1].time, value: Number(atr.toFixed(2)) });
  }
  return out;
}

export function computeChartPriceLevels(
  candles: GoldCandle[],
  settings: IndicatorSettings
): { levels: PriceLevelLine[]; sweeps: SweepMarker[]; zones: ChartZone[] } {
  const levels: PriceLevelLine[] = [];
  const sweeps: SweepMarker[] = [];
  const zones: ChartZone[] = [];
  if (candles.length < 30) return { levels, sweeps, zones };

  const lastPrice = candles[candles.length - 1].close;

  // 1. Previous Day High / Low (UTC)
  if (settings.prevDayHL.enabled) {
    const todayStr = new Date(candles[candles.length - 1].time * 1000).toISOString().slice(0, 10);
    const dayMap = new Map<string, { high: number; low: number }>();
    for (const c of candles) {
      const d = new Date(c.time * 1000).toISOString().slice(0, 10);
      if (d === todayStr) continue;
      const cur = dayMap.get(d);
      if (!cur) dayMap.set(d, { high: c.high, low: c.low });
      else {
        cur.high = Math.max(cur.high, c.high);
        cur.low = Math.min(cur.low, c.low);
      }
    }
    const days = Array.from(dayMap.keys()).sort();
    const prevDay = days.length > 0 ? dayMap.get(days[days.length - 1]) : null;
    if (prevDay) {
      levels.push({ price: prevDay.high, label: "PDH", color: "#f59e0b", style: "dashed", category: "PDHL" });
      levels.push({ price: prevDay.low, label: "PDL", color: "#f59e0b", style: "dashed", category: "PDHL" });
    }
  }

  // 2. Previous Week High / Low (UTC)
  if (settings.prevWeekHL.enabled) {
    const getWeekKey = (sec: number) => {
      const d = new Date(sec * 1000);
      const day = d.getUTCDay() || 7;
      d.setUTCDate(d.getUTCDate() - day + 1);
      return d.toISOString().slice(0, 10);
    };
    const curWeek = getWeekKey(candles[candles.length - 1].time);
    const weekMap = new Map<string, { high: number; low: number }>();
    for (const c of candles) {
      const wk = getWeekKey(c.time);
      if (wk === curWeek) continue;
      const cur = weekMap.get(wk);
      if (!cur) weekMap.set(wk, { high: c.high, low: c.low });
      else {
        cur.high = Math.max(cur.high, c.high);
        cur.low = Math.min(cur.low, c.low);
      }
    }
    const weeks = Array.from(weekMap.keys()).sort();
    const prevWeek = weeks.length > 0 ? weekMap.get(weeks[weeks.length - 1]) : null;
    if (prevWeek) {
      levels.push({ price: prevWeek.high, label: "PWH", color: "#fb923c", style: "solid", category: "PWHL" });
      levels.push({ price: prevWeek.low, label: "PWL", color: "#fb923c", style: "solid", category: "PWHL" });
    }
  }

  // 3. Asian / London / NY Session Highs & Lows (last 36h)
  if (settings.sessionHL.enabled) {
    const recent = candles.slice(-450);
    const sessions = {
      ASIAN: { high: -Infinity, low: Infinity, color: "#a855f7" },
      LONDON: { high: -Infinity, low: Infinity, color: "#38bdf8" },
      NY: { high: -Infinity, low: Infinity, color: "#10b981" },
    };
    for (const c of recent) {
      const hr = new Date(c.time * 1000).getUTCHours();
      const target =
        hr >= 0 && hr < 7 ? sessions.ASIAN : hr >= 7 && hr < 12 ? sessions.LONDON : hr >= 12 && hr < 21 ? sessions.NY : null;
      if (target) {
        target.high = Math.max(target.high, c.high);
        target.low = Math.min(target.low, c.low);
      }
    }
    for (const [name, s] of Object.entries(sessions)) {
      if (Number.isFinite(s.high) && Number.isFinite(s.low)) {
        levels.push({ price: s.high, label: `${name} H`, color: s.color, style: "dotted", category: "SESSION" });
        levels.push({ price: s.low, label: `${name} L`, color: s.color, style: "dotted", category: "SESSION" });
      }
    }
  }

  // 4. Support & Resistance (Swing pivots from last 300 candles)
  const recentWindow = candles.slice(-300);
  const swingHighs: { price: number; time: number }[] = [];
  const swingLows: { price: number; time: number }[] = [];
  for (let i = 4; i < recentWindow.length - 4; i++) {
    const c = recentWindow[i];
    const isHigh = recentWindow.slice(i - 4, i + 5).every((x) => x.high <= c.high);
    const isLow = recentWindow.slice(i - 4, i + 5).every((x) => x.low >= c.low);
    if (isHigh) swingHighs.push({ price: c.high, time: c.time });
    if (isLow) swingLows.push({ price: c.low, time: c.time });
  }

  if (settings.supportResistance.enabled) {
    const allPivots = [...swingHighs.map((s) => s.price), ...swingLows.map((s) => s.price)];
    const clusters: { price: number; minP: number; maxP: number; count: number }[] = [];
    for (const p of allPivots) {
      const match = clusters.find((cl) => Math.abs(cl.price - p) <= lastPrice * 0.0014);
      if (match) {
        match.price = (match.price * match.count + p) / (match.count + 1);
        match.minP = Math.min(match.minP, p);
        match.maxP = Math.max(match.maxP, p);
        match.count += 1;
      } else {
        clusters.push({ price: p, minP: p, maxP: p, count: 1 });
      }
    }
    const zonePad = Math.max(0.9, lastPrice * 0.00045);
    clusters
      .filter((cl) => cl.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
      .forEach((cl, idx) => {
        const isRes = cl.price >= lastPrice;
        const top = Number((Math.max(cl.maxP, cl.price) + zonePad).toFixed(2));
        const bottom = Number((Math.min(cl.minP, cl.price) - zonePad).toFixed(2));
        zones.push({
          id: `sr_${idx}_${bottom}`,
          top,
          bottom,
          label: `${isRes ? "Resistance Zone" : "Support Zone"} (${cl.count}x)`,
          fillColor: isRes ? "rgba(244, 63, 94, 0.12)" : "rgba(16, 185, 129, 0.12)",
          borderColor: isRes ? "rgba(244, 63, 94, 0.45)" : "rgba(16, 185, 129, 0.45)",
          category: "SR",
        });
      });
  }

  // 5. Equal Highs / Equal Lows (EQH / EQL)
  if (settings.equalHL.enabled) {
    const tol = lastPrice * 0.0006; // ~0.06% (~$1.60 on Gold)
    for (let i = 0; i < swingHighs.length; i++) {
      for (let j = i + 1; j < swingHighs.length; j++) {
        if (Math.abs(swingHighs[i].price - swingHighs[j].price) <= tol) {
          const avg = Number(((swingHighs[i].price + swingHighs[j].price) / 2).toFixed(2));
          if (!levels.some((l) => l.category === "EQHL" && Math.abs(l.price - avg) < tol)) {
            levels.push({ price: avg, label: "EQH (BSL)", color: "#e11d48", style: "dotted", category: "EQHL" });
          }
        }
      }
    }
    for (let i = 0; i < swingLows.length; i++) {
      for (let j = i + 1; j < swingLows.length; j++) {
        if (Math.abs(swingLows[i].price - swingLows[j].price) <= tol) {
          const avg = Number(((swingLows[i].price + swingLows[j].price) / 2).toFixed(2));
          if (!levels.some((l) => l.category === "EQHL" && Math.abs(l.price - avg) < tol)) {
            levels.push({ price: avg, label: "EQL (SSL)", color: "#14b8a6", style: "dotted", category: "EQHL" });
          }
        }
      }
    }
  }

  // 6. Fair Value Gaps (Unmitigated recent 3-candle shaded zones)
  if (settings.fvg.enabled) {
    let fvgCount = 0;
    for (let i = recentWindow.length - 2; i >= 2 && fvgCount < 4; i--) {
      const c1 = recentWindow[i - 2];
      const c3 = recentWindow[i];
      if (c3.low > c1.high + 0.5) {
        const mitigated = recentWindow.slice(i + 1).some((x) => x.low <= c1.high);
        if (!mitigated) {
          zones.push({
            id: `fvg_bull_${c3.time}`,
            top: Number(c3.low.toFixed(2)),
            bottom: Number(c1.high.toFixed(2)),
            label: "+FVG (Discount)",
            fillColor: "rgba(52, 211, 153, 0.14)",
            borderColor: "rgba(52, 211, 153, 0.45)",
            category: "FVG",
          });
          fvgCount++;
        }
      } else if (c3.high < c1.low - 0.5) {
        const mitigated = recentWindow.slice(i + 1).some((x) => x.high >= c1.low);
        if (!mitigated) {
          zones.push({
            id: `fvg_bear_${c3.time}`,
            top: Number(c1.low.toFixed(2)),
            bottom: Number(c3.high.toFixed(2)),
            label: "-FVG (Premium)",
            fillColor: "rgba(251, 113, 133, 0.14)",
            borderColor: "rgba(251, 113, 133, 0.45)",
            category: "FVG",
          });
          fvgCount++;
        }
      }
    }
  }

  // 7. Order Blocks (SMC shaded OB zones)
  if (settings.orderBlocks.enabled) {
    let obCount = 0;
    for (let i = recentWindow.length - 4; i >= 2 && obCount < 4; i--) {
      const c = recentWindow[i];
      const next = recentWindow[i + 1];
      const bodyNext = Math.abs(next.close - next.open);
      const bodyCur = Math.abs(c.close - c.open);
      if (c.close < c.open && next.close > next.open && bodyNext > bodyCur * 2.0) {
        const broken = recentWindow.slice(i + 2).some((x) => x.close < c.low);
        if (!broken) {
          zones.push({
            id: `ob_bull_${c.time}`,
            top: Number(c.high.toFixed(2)),
            bottom: Number(c.low.toFixed(2)),
            label: "Bullish OB",
            fillColor: "rgba(45, 212, 191, 0.14)",
            borderColor: "rgba(45, 212, 191, 0.5)",
            category: "OB",
          });
          obCount++;
        }
      } else if (c.close > c.open && next.close < next.open && bodyNext > bodyCur * 2.0) {
        const broken = recentWindow.slice(i + 2).some((x) => x.close > c.high);
        if (!broken) {
          zones.push({
            id: `ob_bear_${c.time}`,
            top: Number(c.high.toFixed(2)),
            bottom: Number(c.low.toFixed(2)),
            label: "Bearish OB",
            fillColor: "rgba(244, 114, 182, 0.14)",
            borderColor: "rgba(244, 114, 182, 0.5)",
            category: "OB",
          });
          obCount++;
        }
      }
    }
  }

  // 8. Liquidity Sweep Markers
  if (settings.liquiditySweeps.enabled) {
    for (let i = 15; i < recentWindow.length; i++) {
      const look = recentWindow.slice(i - 14, i);
      const priorHigh = Math.max(...look.map((x) => x.high));
      const priorLow = Math.min(...look.map((x) => x.low));
      const c = recentWindow[i];
      if (c.high > priorHigh && c.close < priorHigh) {
        sweeps.push({
          time: c.time,
          position: "aboveBar",
          color: "#f43f5e",
          shape: "arrowDown",
          text: "BSL Sweep",
        });
      } else if (c.low < priorLow && c.close > priorLow) {
        sweeps.push({
          time: c.time,
          position: "belowBar",
          color: "#10b981",
          shape: "arrowUp",
          text: "SSL Sweep",
        });
      }
    }
  }

  // Deduplicate/prevent overlapping right-side price labels within 0.12% (~$3.00)
  const dedupedLevels: PriceLevelLine[] = [];
  const minGap = lastPrice * 0.0012;
  for (const lvl of levels) {
    const conflict = dedupedLevels.some((existing) => Math.abs(existing.price - lvl.price) < minGap);
    if (!conflict) {
      dedupedLevels.push(lvl);
    }
  }

  return { levels: dedupedLevels.slice(0, 10), sweeps: sweeps.slice(-12), zones };
}
