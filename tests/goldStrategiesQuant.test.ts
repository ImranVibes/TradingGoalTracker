import test from "node:test";
import assert from "node:assert/strict";
import { ALL_GOLD_STRATEGIES, type GoldStrategyId } from "../src/lib/goldConstants.ts";
import {
  calcKalmanSeries,
  calcKaufmanER,
  calcOrnsteinUhlenbeckZ,
  computeMetaQualityAdjustment,
  evaluateQuantStrategies,
} from "../src/lib/goldStrategiesQuant.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

function makeCandles(count: number, fn: (i: number) => Partial<GoldCandle>): GoldCandle[] {
  const out: GoldCandle[] = [];
  let price = 2650;
  for (let i = 0; i < count; i++) {
    const base = {
      time: 1700000000 + i * 300,
      open: price,
      high: price + 1.2,
      low: price - 1.2,
      close: price + 0.2,
      volume: 100,
    };
    const merged = { ...base, ...fn(i) };
    price = merged.close;
    out.push(merged);
  }
  return out;
}

test("all 4 Quant strategies are registered in ALL_GOLD_STRATEGIES", () => {
  const ids = new Set(ALL_GOLD_STRATEGIES.map((s) => s.id));
  for (const qId of [
    "KALMAN_OU_REGIME",
    "SCORED_FVG_OB",
    "MTF_DONCHIAN_VOL",
    "SQUEEZE_KALMAN_BREAK",
  ] as GoldStrategyId[]) {
    assert.ok(ids.has(qId), `Missing ${qId}`);
  }
});

test("Kalman, Kaufman ER, OU Z-score, and MetaQuality scorer behave deterministically", () => {
  const closes = Array.from({ length: 40 }, (_, i) => 2600 + i * 0.8);
  const kalman = calcKalmanSeries(closes, 2.0);
  assert.equal(kalman.length, closes.length);
  assert.ok(kalman[kalman.length - 1].velocity > 0);
  assert.ok(calcKaufmanER(closes, 20) > 0.8);
  assert.ok(calcOrnsteinUhlenbeckZ(closes, 20) > 1.0);

  const mq = computeMetaQualityAdjustment({
    side: "BUY",
    isTrendStrategy: true,
    isMeanRevert: false,
    adx: 26,
    atr: 2.5,
    avgAtr20: 2.4,
    er20: 0.45,
    rvRatio: 1.1,
    volRatio: 1.3,
    buyPressure: 0.7,
    sellPressure: 0.3,
    candle: { time: 1, open: 2620, high: 2623, low: 2619.5, close: 2622.6, volume: 120 },
    htfScore: 2,
  });
  assert.ok(mq.metaScore >= 70 && mq.confDelta > 0);
});

test("evaluateQuantStrategies triggers MTF_DONCHIAN_VOL on clean breakout", () => {
  const candles = makeCandles(120, (i) => {
    if (i < 119) {
      return { open: 2650, high: 2652, low: 2648, close: 2650.5, volume: 100 };
    }
    return { open: 2651, high: 2656, low: 2650.5, close: 2655.5, volume: 180 };
  });
  const signals = evaluateQuantStrategies(
    {
      candles,
      atr: 3.5,
      adx: 24,
      ema200: 2640,
      rsi: 60,
      volRatio: 1.5,
      buyPressure: 0.72,
      sellPressure: 0.28,
      vwap: 2650,
      bbUpper: 2653,
      bbLower: 2647,
      pdh: 2660,
      pdl: 2640,
      sentimentScore: 1,
    },
    new Set<GoldStrategyId>(["MTF_DONCHIAN_VOL"])
  );
  assert.equal(signals.length, 1);
  assert.equal(signals[0].id, "MTF_DONCHIAN_VOL");
  assert.equal(signals[0].side, "BUY");
});
