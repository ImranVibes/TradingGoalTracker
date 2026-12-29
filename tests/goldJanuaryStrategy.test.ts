import test from "node:test";
import assert from "node:assert/strict";
import type { GoldCandle } from "../src/lib/ctrader";
import {
  evaluateJanuaryStrategy,
  isJanuaryUtcEpoch,
} from "../src/lib/goldJanuaryStrategy";

const JAN_15_2026 = Date.UTC(2026, 0, 15, 12, 0, 0) / 1000;
const FEB_15_2026 = Date.UTC(2026, 1, 15, 12, 0, 0) / 1000;

function makeCandles(count: number, stepSec: number, lastTs: number, last: Partial<GoldCandle> = {}): GoldCandle[] {
  const out: GoldCandle[] = [];
  const start = lastTs - (count - 1) * stepSec;
  for (let i = 0; i < count; i++) {
    const flat = i < count - 1;
    out.push({
      time: start + i * stepSec,
      open: flat ? 2005 : last.open ?? 2001,
      high: flat ? 2006 : last.high ?? 2006,
      low: flat ? 2004 : last.low ?? 1999,
      close: flat ? 2005 : last.close ?? 2004,
      volume: 100,
    });
  }
  return out;
}

test("January Strategy is gated to January (UTC)", () => {
  assert.equal(isJanuaryUtcEpoch(JAN_15_2026), true);
  assert.equal(isJanuaryUtcEpoch(FEB_15_2026), false);

  const jan7m = makeCandles(40, 420, JAN_15_2026);
  const feb7m = makeCandles(40, 420, FEB_15_2026);
  assert.equal(evaluateJanuaryStrategy(feb7m, "7m"), null);
  const sig = evaluateJanuaryStrategy(jan7m, "7m");
  assert.ok(sig);
  assert.equal(sig!.side, "BUY");
});

test("January Strategy 7m rule uses the $50 sweep (1.5xATR, 1:2) and 6m uses $25 (1:1.5)", () => {
  // Last candle sweeps the $2000 level (low 1999, close 2003, bullish).
  const jan7m = makeCandles(40, 420, JAN_15_2026);
  const sig7 = evaluateJanuaryStrategy(jan7m, "7m");
  assert.ok(sig7, "expected 7m BUY sweep");
  assert.equal(sig7!.side, "BUY");
  assert.ok(sig7!.rule.includes("RND $50"));
  assert.equal(sig7!.rrRatio, 2.0);
  assert.ok(sig7!.slDistance >= 0.8 && sig7!.slDistance <= 8);
  assert.equal(Number((sig7!.slDistance * 2).toFixed(2)), sig7!.tpDistance);

  const jan6m = makeCandles(40, 360, JAN_15_2026);
  const sig6 = evaluateJanuaryStrategy(jan6m, "6m");
  assert.ok(sig6, "expected 6m BUY sweep");
  assert.ok(sig6!.rule.includes("RND $25"));
  assert.equal(sig6!.rrRatio, 1.5);
});

test("January Strategy has no rule on unsupported timeframes", () => {
  const jan15m = makeCandles(40, 900, JAN_15_2026);
  assert.equal(evaluateJanuaryStrategy(jan15m, "15m"), null);
});
