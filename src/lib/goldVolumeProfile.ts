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
