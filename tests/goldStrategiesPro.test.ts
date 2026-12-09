import test from "node:test";
import assert from "node:assert/strict";
import { ALL_GOLD_STRATEGIES, type GoldStrategyId } from "../src/lib/goldConstants.ts";
import { evaluateProStrategies } from "../src/lib/goldStrategiesPro.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

const PRO_IDS: GoldStrategyId[] = [
  "SR_BOUNCE_ZONE",
  "ORDER_BLOCK_RETEST",
  "WEEKLY_HL_SWEEP",
  "DOUBLE_TOP_BOTTOM",
  "TRENDLINE_BREAK_RETEST",
  "PINBAR_AT_SR",
  "INSIDE_BAR_BREAKOUT",
  "ROUND_NUMBER_SWEEP",
  "LONDON_FIX_REVERSAL",
  "DXY_INVERSE_CONFLUENCE",
];

function makeCandles(count: number): GoldCandle[] {
  const start = 1700000000;
  const out: GoldCandle[] = [];
  let price = 2640;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.2) * 3;
    const o = price;
    const c = price + wave * 0.25 + (i % 2 === 0 ? 0.8 : -0.4);
    const h = Math.max(o, c) + 1.5;
    const l = Math.min(o, c) - 1.5;
    out.push({ time: start + i * 300, open: o, high: h, low: l, close: c, volume: 100 + (i % 5) * 20 });
    price = c;
  }
  return out;
}

test("all 10 Pro strategies are registered in ALL_GOLD_STRATEGIES", () => {
  const registered = new Set(ALL_GOLD_STRATEGIES.map((s) => s.id));
  for (const id of PRO_IDS) {
    assert.ok(registered.has(id), `Missing strategy ${id}`);
  }
  assert.equal(ALL_GOLD_STRATEGIES.length, 34);
});

test("evaluateProStrategies returns empty when atr <= 0 or candles < 60", () => {
  const candles = makeCandles(80);
  const enabled = new Set(PRO_IDS);
  assert.deepEqual(
    evaluateProStrategies(
      {
        candles,
        atr: 0,
        adx: 25,
        ema200: 2640,
        rsi: 50,
        volRatio: 1.5,
        buyPressure: 0.7,
        sellPressure: 0.3,
        vwap: 2640,
        bbUpper: 2650,
        bbLower: 2630,
        pdh: 2660,
        pdl: 2620,
      },
      enabled
    ),
    []
  );
});

test("INSIDE_BAR_BREAKOUT and ROUND_NUMBER_SWEEP fire deterministically on valid setups", () => {
  const candles = makeCandles(80);
  // Craft mother bar -> inside bar -> breakout bar
  const n = candles.length;
  candles[n - 3] = { ...candles[n - 3], open: 2648, high: 2652, low: 2645, close: 2650 };
  candles[n - 2] = { ...candles[n - 2], open: 2649, high: 2651, low: 2647, close: 2650.5 };
  candles[n - 1] = { ...candles[n - 1], open: 2650.5, high: 2655, low: 2648.5, close: 2654 };

  const res = evaluateProStrategies(
    {
      candles,
      atr: 3.0,
      adx: 24,
      ema200: 2635,
      rsi: 58,
      volRatio: 1.4,
      buyPressure: 0.72,
      sellPressure: 0.28,
      vwap: 2645,
      bbUpper: 2656,
      bbLower: 2634,
      pdh: 2660,
      pdl: 2620,
      sentimentScore: 1.5,
    },
    new Set<GoldStrategyId>(["INSIDE_BAR_BREAKOUT", "ROUND_NUMBER_SWEEP", "DXY_INVERSE_CONFLUENCE"])
  );

  const ids = res.map((r) => r.id);
  assert.ok(ids.includes("INSIDE_BAR_BREAKOUT"));
  assert.ok(ids.includes("ROUND_NUMBER_SWEEP"));
  assert.ok(ids.includes("DXY_INVERSE_CONFLUENCE"));
});
