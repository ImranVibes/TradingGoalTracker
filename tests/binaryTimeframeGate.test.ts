import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isTimeframeTradableAtMinimum, timeframeToMinutes } from "../src/lib/binaryStrategy.ts";

// Deriv lists a minimum Rise/Fall duration per market (forex CALL/PUT starts at 15m, synthetic
// indices start at 1m). A chart shorter than that minimum used to produce a signal that the buy
// path silently stretched into a longer contract, so the expiry no longer matched the setup.
describe("Deriv minimum-expiry gating per timeframe", () => {
  it("keeps 1m-5m charts tradable on synthetic indices (1m minimum)", () => {
    for (const tf of ["1m", "2m", "3m", "5m", "15m", "1h"] as const) {
      assert.equal(isTimeframeTradableAtMinimum(tf, 1), true, tf);
    }
  });

  it("blocks sub-15m charts when Deriv requires a 15m contract (forex)", () => {
    assert.equal(isTimeframeTradableAtMinimum("1m", 15), false);
    assert.equal(isTimeframeTradableAtMinimum("2m", 15), false);
    assert.equal(isTimeframeTradableAtMinimum("3m", 15), false);
    assert.equal(isTimeframeTradableAtMinimum("5m", 15), false);
    assert.equal(isTimeframeTradableAtMinimum("15m", 15), true);
    assert.equal(isTimeframeTradableAtMinimum("1h", 15), true);
  });

  it("never blocks when the market has no known minimum", () => {
    assert.equal(isTimeframeTradableAtMinimum("1m", 0), true);
    assert.equal(isTimeframeTradableAtMinimum("1m", Number.NaN), true);
  });

  it("keeps timeframe minutes consistent with the gating rule", () => {
    assert.equal(timeframeToMinutes("5m"), 5);
    assert.equal(timeframeToMinutes("15m"), 15);
    assert.equal(timeframeToMinutes("1h"), 60);
  });
});
