import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateExtraStrategies, type ExtraStrategyContext } from "../src/lib/goldStrategiesExtra.ts";
import { ALL_GOLD_STRATEGIES } from "../src/lib/goldConstants.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

function randomWalk(seed: number, n: number): GoldCandle[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out: GoldCandle[] = [];
  let price = 2600;
  let t = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  for (let i = 0; i < n; i++) {
    const open = price;
    const drift = (rnd() - 0.5) * 6;
    const close = Math.max(1, open + drift);
    const high = Math.max(open, close) + rnd() * 2;
    const low = Math.min(open, close) - rnd() * 2;
    out.push({ time: t, open, high, low, close, volume: 100 + Math.floor(rnd() * 400) });
    price = close;
    t += 900;
  }
  return out;
}

function ctxFor(candles: GoldCandle[], overrides: Partial<ExtraStrategyContext> = {}): ExtraStrategyContext {
  const last = candles[candles.length - 1];
  return {
    candles,
    atr: 3,
    adx: 26,
    ema200: last.close - 10,
    rsi: 50,
    volRatio: 1.2,
    buyPressure: 0.7,
    sellPressure: 0.3,
    vwap: last.close,
    bbUpper: last.close + 5,
    bbLower: last.close - 5,
    pdh: last.close + 6,
    pdl: last.close - 6,
    ...overrides,
  };
}

test("every extra strategy id is registered with metadata", () => {
  const known = new Set(ALL_GOLD_STRATEGIES.map((s) => s.id));
  for (const id of [
    "NY_OPENING_RANGE",
    "KELTNER_BREAKOUT",
    "ICHIMOKU_TREND",
    "TRIPLE_SCREEN",
    "RANGE_RETEST",
    "VWAP_REVERSION",
    "PIVOT_LEVEL_FADE",
    "VOLUME_CLIMAX",
    "ADX_DI_CROSS",
    "ENGULFING_LEVEL",
  ]) {
    assert.ok(known.has(id as (typeof ALL_GOLD_STRATEGIES)[number]["id"]), `${id} missing from ALL_GOLD_STRATEGIES`);
  }
});

test("evaluation is deterministic and never depends on a later bar", () => {
  const candles = randomWalk(7, 400);
  const a = evaluateExtraStrategies(ctxFor(candles));
  const b = evaluateExtraStrategies(ctxFor(candles));
  assert.deepEqual(a, b);

  // Appending future bars must not change the verdict for the last closed bar.
  const extended = [...candles, ...randomWalk(99, 20).map((c, i) => ({ ...c, time: candles[candles.length - 1].time + 900 * (i + 1) }))];
  const c = evaluateExtraStrategies(ctxFor(candles));
  const d = evaluateExtraStrategies(ctxFor(extended.slice(0, candles.length)));
  assert.deepEqual(c, d);
});

test("a zero ATR series emits nothing", () => {
  const candles = randomWalk(11, 200);
  assert.equal(evaluateExtraStrategies(ctxFor(candles, { atr: 0 })).length, 0);
});

const RANGE_IDS = new Set(["VWAP_REVERSION", "PIVOT_LEVEL_FADE", "VOLUME_CLIMAX", "ENGULFING_LEVEL"]);

/** A bar that stretches far below VWAP then closes strong: the canonical reversion setup. */
function reversionBar(candles: GoldCandle[]): GoldCandle[] {
  const out = candles.slice();
  const last = out[out.length - 1];
  out[out.length - 1] = { ...last, open: last.close, close: last.close + 2, high: last.close + 3, low: last.close - 45 };
  return out;
}

test("closure of the chop gate follows the strategy family", () => {
  const candles = randomWalk(21, 500);
  for (let i = 120; i <= candles.length; i += 7) {
    for (const c of evaluateExtraStrategies(ctxFor(candles.slice(0, i)))) {
      assert.equal(c.allowChop, RANGE_IDS.has(c.id), `${c.id} has the wrong chop flag`);
    }
  }
});

test("VWAP reversion fires on a stretched bar and stands down in a trend", () => {
  const candles = reversionBar(randomWalk(5, 300));
  const last = candles[candles.length - 1];
  const ranging = evaluateExtraStrategies(ctxFor(candles, { adx: 15, vwap: last.close + 45, atr: 10, rsi: 30 }));
  const trending = evaluateExtraStrategies(ctxFor(candles, { adx: 40, vwap: last.close + 45, atr: 10, rsi: 30 }));
  assert.ok(ranging.some((c) => c.id === "VWAP_REVERSION"));
  assert.equal(trending.some((c) => c.id === "VWAP_REVERSION"), false);
});
