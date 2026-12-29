import type { GoldCandle } from "./ctrader";

export interface SessionVolumeProfile {
  sessionDate: string;
  poc: number;
  vah: number;
  val: number;
  sessionHigh: number;
  sessionLow: number;
  prevSessionClose: number;
  endedInsideValueArea: boolean;
  endedAboveVah: boolean;
  endedBelowVal: boolean;
}

export interface VolumeProfileSignalMatch {
  setup: "POC_BOUNCE" | "VALUE_AREA_REVERSAL" | "VALUE_AREA_BREAKOUT";
  side: "BUY" | "SELL";
  confidence: number;
  reason: string;
  isMeanRevert: boolean;
}

/**
 * Computes Fixed Range Volume Profile (60 rows, 70% Value Area) over the
 * most recent completed trading day's UTC session prior to today.
 */
export function computePreviousDayVolumeProfile(
  candles: GoldCandle[],
  todayDateStr: string,
  opts?: { rowSize?: number; valueAreaPct?: number }
): SessionVolumeProfile | null {
  const rowSize = opts?.rowSize ?? 60;
  const valueAreaPct = opts?.valueAreaPct ?? 0.7;

  // Group candles by UTC date before todayDateStr
  const byDate = new Map<string, GoldCandle[]>();
  for (const c of candles) {
    const dStr = new Date(c.time * 1000).toISOString().slice(0, 10);
    if (dStr >= todayDateStr) continue;
    const arr = byDate.get(dStr) || [];
    arr.push(c);
    byDate.set(dStr, arr);
  }

  // Pick the most recent completed day with at least 8 intraday bars
  const datesDesc = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
  let targetDate = "";
  let sessionCandles: GoldCandle[] = [];
  for (const d of datesDesc) {
    const arr = byDate.get(d)!;
    if (arr.length >= 8) {
      targetDate = d;
      sessionCandles = arr;
      break;
    }
  }
  if (!targetDate || sessionCandles.length < 8) return null;

  const sessionHigh = Math.max(...sessionCandles.map((c) => c.high));
  const sessionLow = Math.min(...sessionCandles.map((c) => c.low));
  const totalRange = sessionHigh - sessionLow;
  if (totalRange <= 0.1) return null;

  const binSize = totalRange / rowSize;
  const bins = new Array<number>(rowSize).fill(0);
  let totalVol = 0;

  for (const c of sessionCandles) {
    const vol = Math.max(1, c.volume || 1);
    totalVol += vol;
    const lowIdx = Math.max(0, Math.min(rowSize - 1, Math.floor((c.low - sessionLow) / binSize)));
    const highIdx = Math.max(0, Math.min(rowSize - 1, Math.floor((c.high - sessionLow) / binSize)));
    const span = Math.max(1, highIdx - lowIdx + 1);
    const volPerBin = vol / span;
    for (let i = lowIdx; i <= highIdx; i++) {
      bins[i] += volPerBin;
    }
  }

  // POC = bin with highest traded volume
  let pocIdx = 0;
  for (let i = 1; i < rowSize; i++) {
    if (bins[i] > bins[pocIdx]) pocIdx = i;
  }

  // Expand Value Area outward from POC until 70% of total volume is covered
  let vaVol = bins[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  const targetVol = totalVol * valueAreaPct;

  while (vaVol < targetVol && (lowIdx > 0 || highIdx < rowSize - 1)) {
    const nextDown = lowIdx > 0 ? bins[lowIdx - 1] : -1;
    const nextUp = highIdx < rowSize - 1 ? bins[highIdx + 1] : -1;
    if (nextUp >= nextDown) {
      if (highIdx < rowSize - 1) {
        highIdx++;
        vaVol += bins[highIdx];
      } else if (lowIdx > 0) {
        lowIdx--;
        vaVol += bins[lowIdx];
      }
    } else {
      if (lowIdx > 0) {
        lowIdx--;
        vaVol += bins[lowIdx];
      } else if (highIdx < rowSize - 1) {
        highIdx++;
        vaVol += bins[highIdx];
      }
    }
  }

  const poc = Number((sessionLow + (pocIdx + 0.5) * binSize).toFixed(2));
  const val = Number((sessionLow + lowIdx * binSize).toFixed(2));
  const vah = Number((sessionLow + (highIdx + 1) * binSize).toFixed(2));
  const prevSessionClose = sessionCandles[sessionCandles.length - 1].close;

  return {
    sessionDate: targetDate,
    poc,
    vah,
    val,
    sessionHigh,
    sessionLow,
    prevSessionClose,
    endedInsideValueArea: prevSessionClose >= val && prevSessionClose <= vah,
    endedAboveVah: prevSessionClose > vah,
    endedBelowVal: prevSessionClose < val,
  };
}

/**
 * Evaluates the 3 Volume Profile Blueprint setups on confirmed intraday candles:
 * 1) POC Bounce (prev session ended outside VA -> price returns to POC & rejects)
 * 2) Value Area Reversal (prev session ended inside VA -> moved outside -> closed back inside)
 * 3) Value Area Breakout + Pullback + BOS (broke outside VA -> held near VAH/VAL -> BOS)
 */
export function detectVolumeProfileSetup(params: {
  confirmedCandles: GoldCandle[];
  todayDateStr: string;
  profile: SessionVolumeProfile;
  atr: number;
}): VolumeProfileSignalMatch | null {
  const { confirmedCandles, todayDateStr, profile, atr } = params;
  if (confirmedCandles.length < 10) return null;

  const todayBars = confirmedCandles.filter(
    (c) => new Date(c.time * 1000).toISOString().slice(0, 10) === todayDateStr
  );
  if (todayBars.length < 4) return null;

  const cLast = confirmedCandles[confirmedCandles.length - 1];
  const cPrev = confirmedCandles[confirmedCandles.length - 2];
  const range = Math.max(0.05, cLast.high - cLast.low);
  const buyPressure = (cLast.close - cLast.low) / range;
  const sellPressure = (cLast.high - cLast.close) / range;
  const tol = Math.max(0.6, atr * 0.4);

  const isBullEngulfing =
    cPrev.close < cPrev.open && cLast.close > cLast.open && cLast.close >= cPrev.open && cLast.open <= cPrev.close;
  const isBearEngulfing =
    cPrev.close > cPrev.open && cLast.close < cLast.open && cLast.close <= cPrev.open && cLast.open >= cPrev.close;

  // 1. Setup #1: POC Bounce (previous session must end OUTSIDE Value Area)
  if (!profile.endedInsideValueArea) {
    const touchedPocFromAbove =
      profile.endedAboveVah &&
      cLast.low <= profile.poc + tol &&
      cLast.close > profile.poc &&
      (isBullEngulfing || buyPressure >= 0.65);
    if (touchedPocFromAbove) {
      return {
        setup: "POC_BOUNCE",
        side: "BUY",
        confidence: isBullEngulfing ? 78 : 74,
        isMeanRevert: false,
        reason: `Volume Profile POC Bounce BUY @ $${profile.poc.toFixed(2)} (prev session ${profile.sessionDate} closed above VAH $${profile.vah.toFixed(2)}).`,
      };
    }

    const touchedPocFromBelow =
      profile.endedBelowVal &&
      cLast.high >= profile.poc - tol &&
      cLast.close < profile.poc &&
      (isBearEngulfing || sellPressure >= 0.65);
    if (touchedPocFromBelow) {
      return {
        setup: "POC_BOUNCE",
        side: "SELL",
        confidence: isBearEngulfing ? 78 : 74,
        isMeanRevert: false,
        reason: `Volume Profile POC Bounce SELL @ $${profile.poc.toFixed(2)} (prev session ${profile.sessionDate} closed below VAL $${profile.val.toFixed(2)}).`,
      };
    }
  }

  // 2. Setup #2: Value Area Reversal (prev session ended INSIDE VA -> moved outside -> full candle close back inside)
  if (profile.endedInsideValueArea) {
    const priorBarsToday = todayBars.slice(0, -1);
    const wentAboveVah = priorBarsToday.some((b) => b.close > profile.vah || b.high > profile.vah + tol * 0.5);
    const closedBackInsideFromTop =
      wentAboveVah &&
      cPrev.close >= profile.vah - tol * 0.3 &&
      cLast.close < profile.vah &&
      cLast.close > profile.val &&
      sellPressure >= 0.6;
    if (closedBackInsideFromTop) {
      return {
        setup: "VALUE_AREA_REVERSAL",
        side: "SELL",
        confidence: 75,
        isMeanRevert: true,
        reason: `Volume Profile VA Reversal SELL: closed back inside VAH ($${profile.vah.toFixed(2)}) targeting POC $${profile.poc.toFixed(2)}.`,
      };
    }

    const wentBelowVal = priorBarsToday.some((b) => b.close < profile.val || b.low < profile.val - tol * 0.5);
    const closedBackInsideFromBottom =
      wentBelowVal &&
      cPrev.close <= profile.val + tol * 0.3 &&
      cLast.close > profile.val &&
      cLast.close < profile.vah &&
      buyPressure >= 0.6;
    if (closedBackInsideFromBottom) {
      return {
        setup: "VALUE_AREA_REVERSAL",
        side: "BUY",
        confidence: 75,
        isMeanRevert: true,
        reason: `Volume Profile VA Reversal BUY: closed back inside VAL ($${profile.val.toFixed(2)}) targeting POC $${profile.poc.toFixed(2)}.`,
      };
    }
  }

  // 3. Setup #3: Value Area Breakout + Pullback Hold + Break of Structure (BOS)
  const prior6 = confirmedCandles.slice(-8, -2);
  if (prior6.length >= 4 && todayBars.length >= 5) {
    const recentBosHigh = Math.max(...prior6.map((b) => b.high));
    const recentBosLow = Math.min(...prior6.map((b) => b.low));
    const priorToday = todayBars.slice(0, -1);

    const brokeAboveVah = priorToday.some((b) => b.close > profile.vah + tol * 0.3);
    const heldAbovePoc = priorToday.slice(-4).every((b) => b.low > profile.poc);
    const pulledBackNearVah = priorToday.slice(-4).some((b) => b.low <= profile.vah + tol * 1.2);
    if (brokeAboveVah && heldAbovePoc && pulledBackNearVah && cLast.close > recentBosHigh && cLast.close > profile.vah && buyPressure >= 0.62) {
      return {
        setup: "VALUE_AREA_BREAKOUT",
        side: "BUY",
        confidence: 76,
        isMeanRevert: false,
        reason: `Volume Profile VA Breakout BUY: broke VAH ($${profile.vah.toFixed(2)}), held pullback, BOS > $${recentBosHigh.toFixed(2)}.`,
      };
    }

    const brokeBelowVal = priorToday.some((b) => b.close < profile.val - tol * 0.3);
    const heldBelowPoc = priorToday.slice(-4).every((b) => b.high < profile.poc);
    const pulledBackNearVal = priorToday.slice(-4).some((b) => b.high >= profile.val - tol * 1.2);
    if (brokeBelowVal && heldBelowPoc && pulledBackNearVal && cLast.close < recentBosLow && cLast.close < profile.val && sellPressure >= 0.62) {
      return {
        setup: "VALUE_AREA_BREAKOUT",
        side: "SELL",
        confidence: 76,
        isMeanRevert: false,
        reason: `Volume Profile VA Breakout SELL: broke VAL ($${profile.val.toFixed(2)}), held pullback, BOS < $${recentBosLow.toFixed(2)}.`,
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Extended multi-period volume profile (Daily / Weekly / Session / Fixed Range)
// ---------------------------------------------------------------------------

export type VolumeProfilePeriod = "DAILY" | "WEEKLY" | "SESSION" | "FIXED_RANGE";
export type ValueMigration = "ACCEPTING_HIGHER" | "ACCEPTING_LOWER" | "INSIDE_PRIOR" | "UNKNOWN";
export type VolumeBalanceState = "BALANCED" | "IMBALANCED";

export interface ExtendedVolumeProfile {
  period: VolumeProfilePeriod;
  label: string;
  fromTime: number;
  toTime: number;
  bars: number;
  poc: number;
  vah: number;
  val: number;
  high: number;
  low: number;
  totalVolume: number;
  hvn: Array<{ price: number; volume: number; sharePct: number }>;
  lvn: Array<{ price: number; volume: number; sharePct: number }>;
  bins?: Array<{ price: number; volume: number }>;
  balanceState: VolumeBalanceState;
  valueMigration: ValueMigration;
  /** Previous period value area used for migration, when available. */
  priorPoc?: number | null;
  priorVah?: number | null;
  priorVal?: number | null;
  note: string;
}

/**
 * Computes POC / VAH / VAL / HVN / LVN over any candle range. Strictly causal:
 * only uses the candles passed in.
 */
export function computeRangeVolumeProfile(
  candles: GoldCandle[],
  opts: {
    period: VolumeProfilePeriod;
    label: string;
    rowSize?: number;
    valueAreaPct?: number;
    prior?: { poc: number; vah: number; val: number } | null;
  }
): ExtendedVolumeProfile | null {
  const rowSize = opts.rowSize ?? 60;
  const valueAreaPct = opts.valueAreaPct ?? 0.7;
  const valid = (candles || [])
    .filter((c) => c && Number.isFinite(c.time) && Number.isFinite(c.high) && Number.isFinite(c.low) && c.high >= c.low)
    .slice()
    .sort((a, b) => a.time - b.time);
  if (valid.length < 2) return null;
  const high = Math.max(...valid.map((c) => c.high));
  const low = Math.min(...valid.map((c) => c.low));
  const totalRange = high - low;
  if (totalRange <= 0.01) return null;

  const binSize = totalRange / rowSize;
  const bins = new Array<number>(rowSize).fill(0);
  let totalVol = 0;
  for (const c of valid) {
    const vol = Math.max(1e-9, c.volume || 0);
    totalVol += vol;
    const lowIdx = Math.max(0, Math.min(rowSize - 1, Math.floor((c.low - low) / binSize)));
    const highIdx = Math.max(0, Math.min(rowSize - 1, Math.floor((c.high - low) / binSize)));
    const span = Math.max(1, highIdx - lowIdx + 1);
    const per = vol / span;
    for (let i = lowIdx; i <= highIdx; i++) bins[i] += per;
  }
  if (totalVol <= 0) return null;
  let pocIdx = 0;
  for (let i = 1; i < rowSize; i++) if (bins[i] > bins[pocIdx]) pocIdx = i;

  let vaVol = bins[pocIdx];
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  const target = totalVol * valueAreaPct;
  while (vaVol < target && (loIdx > 0 || hiIdx < rowSize - 1)) {
    const down = loIdx > 0 ? bins[loIdx - 1] : -1;
    const up = hiIdx < rowSize - 1 ? bins[hiIdx + 1] : -1;
    if (up >= down) {
      if (hiIdx < rowSize - 1) { hiIdx++; vaVol += bins[hiIdx]; }
      else { loIdx--; vaVol += bins[loIdx]; }
    } else {
      if (loIdx > 0) { loIdx--; vaVol += bins[loIdx]; }
      else { hiIdx++; vaVol += bins[hiIdx]; }
    }
  }

  const priceOfBin = (i: number) => Number((low + (i + 0.5) * binSize).toFixed(2));
  const poc = priceOfBin(pocIdx);
  const val = Number((low + loIdx * binSize).toFixed(2));
  const vah = Number((low + (hiIdx + 1) * binSize).toFixed(2));

  const maxBin = Math.max(...bins);
  const avgBin = totalVol / rowSize;
  const hvn: ExtendedVolumeProfile["hvn"] = [];
  const lvn: ExtendedVolumeProfile["lvn"] = [];
  const profileBins: Array<{ price: number; volume: number }> = [];
  for (let i = 0; i < rowSize; i++) {
    const price = priceOfBin(i);
    profileBins.push({ price, volume: Number(bins[i].toFixed(2)) });
    if (bins[i] <= 0) continue;
    const entry = { price, volume: Number(bins[i].toFixed(2)), sharePct: Number(((bins[i] / totalVol) * 100).toFixed(2)) };
    if (bins[i] >= maxBin * 0.65) hvn.push(entry);
    else if (bins[i] <= avgBin * 0.35) lvn.push(entry);
  }
  // Compress consecutive HVN/LVN bins into single prices for clean display.
  const compress = (list: typeof hvn) => {
    const out: typeof hvn = [];
    for (const e of list) {
      const prev = out[out.length - 1];
      if (!prev || Math.abs(prev.price - e.price) > binSize * 1.5) {
        out.push({ ...e });
      } else if (e.volume > prev.volume) {
        out[out.length - 1] = { ...e, price: Number(((prev.price + e.price) / 2).toFixed(2)) };
      }
    }
    return out;
  };

  const balanceState: VolumeBalanceState = hvn.length >= 2 && lvn.length >= 2 ? "BALANCED" : "IMBALANCED";
  let valueMigration: ValueMigration = "UNKNOWN";
  if (opts.prior) {
    if (poc > opts.prior.vah) valueMigration = "ACCEPTING_HIGHER";
    else if (poc < opts.prior.val) valueMigration = "ACCEPTING_LOWER";
    else valueMigration = "INSIDE_PRIOR";
  }
  return {
    period: opts.period,
    label: opts.label,
    fromTime: valid[0].time,
    toTime: valid[valid.length - 1].time,
    bars: valid.length,
    poc,
    vah,
    val,
    high: Number(high.toFixed(2)),
    low: Number(low.toFixed(2)),
    totalVolume: Number(totalVol.toFixed(2)),
    hvn: compress(hvn).slice(0, 8),
    lvn: compress(lvn).slice(0, 8),
    bins: profileBins,
    balanceState,
    valueMigration,
    priorPoc: opts.prior?.poc ?? null,
    priorVah: opts.prior?.vah ?? null,
    priorVal: opts.prior?.val ?? null,
    note: `${opts.label}: POC $${poc.toFixed(2)}, value area $${val.toFixed(2)}–$${vah.toFixed(2)}. ${balanceState === "BALANCED" ? "Balanced auction" : "Imbalanced auction"} (${hvn.length} HVN / ${lvn.length} LVN).`,
  };
}

function dayKey(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function weekKey(sec: number): string {
  const d = new Date(sec * 1000);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

function computePreviousKeyedProfile(
  candles: GoldCandle[],
  period: "DAILY" | "WEEKLY",
  keyFn: (sec: number) => string
): ExtendedVolumeProfile | null {
  const valid = (candles || []).filter((c) => c && Number.isFinite(c.time) && c.high >= c.low).slice().sort((a, b) => a.time - b.time);
  if (valid.length < 4) return null;
  const currentKey = keyFn(valid[valid.length - 1].time);
  const byKey = new Map<string, GoldCandle[]>();
  for (const c of valid) {
    const k = keyFn(c.time);
    const arr = byKey.get(k) || [];
    arr.push(c);
    byKey.set(k, arr);
  }
  const keys = Array.from(byKey.keys()).filter((k) => k < currentKey).sort();
  if (!keys.length) return null;
  const lastKey = keys[keys.length - 1];
  const bars = byKey.get(lastKey) || [];
  if (bars.length < 2) return null;
  let prior: { poc: number; vah: number; val: number } | null = null;
  if (keys.length >= 2) {
    const priorKey = keys[keys.length - 2];
    const priorBars = byKey.get(priorKey) || [];
    if (priorBars.length >= 2) {
      const prev = computeRangeVolumeProfile(priorBars, { period, label: `${period} prior` });
      if (prev) prior = { poc: prev.poc, vah: prev.vah, val: prev.val };
    }
  }
  return computeRangeVolumeProfile(bars, {
    period,
    label: period === "DAILY" ? `Daily (${lastKey} UTC)` : `Weekly (week of ${lastKey})`,
    prior,
  });
}

export function computeDailyVolumeProfile(candles: GoldCandle[]): ExtendedVolumeProfile | null {
  return computePreviousKeyedProfile(candles, "DAILY", dayKey);
}

export function computeWeeklyVolumeProfile(candles: GoldCandle[]): ExtendedVolumeProfile | null {
  return computePreviousKeyedProfile(candles, "WEEKLY", weekKey);
}

/**
 * Session profile for the most recent completed Asia / London / NY session
 * (UTC windows: Asia 00–07, London 07–12, New York 12–21).
 */
export function computeSessionVolumeProfile(
  candles: GoldCandle[],
  session: "ASIA" | "LONDON" | "NEW_YORK"
): ExtendedVolumeProfile | null {
  const valid = (candles || []).filter((c) => c && Number.isFinite(c.time) && c.high >= c.low).slice().sort((a, b) => a.time - b.time);
  if (valid.length < 4) return null;
  const bounds: Record<string, [number, number]> = {
    ASIA: [0, 7],
    LONDON: [7, 12],
    NEW_YORK: [12, 21],
  };
  const [fromH, toH] = bounds[session];
  const now = valid[valid.length - 1].time;
  const inSession = (sec: number, key: string) => {
    if (dayKey(sec) !== key) return false;
    const h = new Date(sec * 1000).getUTCHours();
    return h >= fromH && h < toH;
  };
  const today = dayKey(now);
  const dayKeys = Array.from(new Set(valid.map((c) => dayKey(c.time)))).sort();
  // Use the most recent completed session day (today if the session window has ended, else prior day).
  const nowH = new Date(now * 1000).getUTCHours();
  let candidates = dayKeys.filter((k) => k < today || (k === today && nowH >= toH));
  if (!candidates.length) return null;
  const targetDay = candidates[candidates.length - 1];
  const bars = valid.filter((c) => inSession(c.time, targetDay));
  if (bars.length < 2) return null;
  let prior: { poc: number; vah: number; val: number } | null = null;
  const priorDays = dayKeys.filter((k) => k < targetDay);
  if (priorDays.length) {
    const priorDay = priorDays[priorDays.length - 1];
    const priorBars = valid.filter((c) => inSession(c.time, priorDay));
    if (priorBars.length >= 2) {
      const prev = computeRangeVolumeProfile(priorBars, { period: "SESSION", label: `${session} prior` });
      if (prev) prior = { poc: prev.poc, vah: prev.vah, val: prev.val };
    }
  }
  return computeRangeVolumeProfile(bars, {
    period: "SESSION",
    label: `${session} session (${targetDay})`,
    prior,
  });
}

/** Interactive user-selected fixed range profile. */
export function computeFixedRangeProfile(
  candles: GoldCandle[],
  fromTime: number,
  toTime: number
): ExtendedVolumeProfile | null {
  const bars = (candles || []).filter((c) => c.time >= fromTime && c.time <= toTime);
  return computeRangeVolumeProfile(bars, {
    period: "FIXED_RANGE",
    label: `Fixed range (${bars.length} bars)`,
  });
}
