import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  candleAgeMinutes,
  consecutiveLosses,
  inWeekendGapWindow,
  realizedPnlSince,
  type Mt5Deal,
} from "../src/lib/goldRiskMath.ts";

describe("Gold risk math", () => {
  it("sums only closing deals inside the window", () => {
    const now = Date.now();
    const deals: Mt5Deal[] = [
      { positionId: 1, entry: 0, volume: 0.01, price: 3780, profit: 0, commission: -0.2, swap: 0, timeMs: now - 3600_000 },
      { positionId: 1, entry: 1, volume: 0.01, price: 3790, profit: 10, commission: -0.2, swap: -0.1, timeMs: now - 3500_000 },
      { positionId: 2, entry: 1, volume: 0.01, price: 3770, profit: 5, commission: 0, swap: 0, timeMs: now - 3 * 86400_000 },
    ];
    assert.equal(realizedPnlSince(deals, now - 86400_000), 9.7);
  });

  it("counts the trailing losing run", () => {
    const now = Date.now();
    const mk = (id: number, profit: number, t: number): Mt5Deal => ({
      positionId: id,
      entry: 1,
      volume: 0.01,
      price: 3780,
      profit,
      commission: 0,
      swap: 0,
      timeMs: t,
    });
    const deals = [mk(1, 5, now - 4000), mk(2, -3, now - 3000), mk(3, -2, now - 2000), mk(4, -1, now - 1000)];
    assert.equal(consecutiveLosses(deals), 3);
  });

  it("stops the streak at the newest winner", () => {
    const now = Date.now();
    const mk = (id: number, profit: number, t: number): Mt5Deal => ({
      positionId: id,
      entry: 1,
      volume: 0.01,
      price: 3780,
      profit,
      commission: 0,
      swap: 0,
      timeMs: t,
    });
    assert.equal(consecutiveLosses([mk(1, -5, now - 3000), mk(2, 2, now - 2000)]), 0);
  });

  it("knows the weekend gap window", () => {
    assert.equal(inWeekendGapWindow(new Date(Date.UTC(2026, 0, 10, 12)), 60), true);
    assert.equal(inWeekendGapWindow(new Date(Date.UTC(2026, 0, 7, 12)), 60), false);
    // Friday 20:30 UTC is the close; the buffer pulls the block forward.
    assert.equal(inWeekendGapWindow(new Date(Date.UTC(2026, 0, 9, 19, 45)), 60), true);
    assert.equal(inWeekendGapWindow(new Date(Date.UTC(2026, 0, 9, 18, 0)), 60), false);
  });

  it("measures candle age from broker server time", () => {
    assert.equal(candleAgeMinutes(1_700_000_000, 1_700_000_000_000 + 300_000), 5);
    assert.equal(candleAgeMinutes(null, 1_700_000_000_000), null);
    assert.equal(candleAgeMinutes(1_700_000_000, null), null);
  });
});