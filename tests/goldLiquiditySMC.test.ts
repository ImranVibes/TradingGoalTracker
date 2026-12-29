import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GoldCandle } from "../src/lib/ctrader.ts";
import { analyzeLiquidity, analyzeSmc, buildMtfMatrix } from "../src/lib/goldLiquiditySMC.ts";

function candle(time: number, open: number, high: number, low: number, close: number, volume = 100): GoldCandle {
  return { time, open, high, low, close, volume };
}

/**
 * Builds a clean swing-high structure: rise to a peak (110) at index 3, then decline
 * and finally rally above the peak at a later bar.
 */
function buildSweepSeries(): GoldCandle[] {
  const out: GoldCandle[] = [];
  const t0 = 1_700_000_000;
  // Bars 0..7: rise from 100 to a clear peak at index 3 (high 110), then fall to 100.
  const highs = [104, 107, 109, 110, 108, 105, 102, 101];
  for (let i = 0; i < 8; i++) {
    const mid = highs[i] - 1;
    out.push(candle(t0 + i * 3600, mid - 1, highs[i], mid - 2, mid));
  }
  // Bars 8..11: move sideways around 100-103.
  for (let i = 8; i < 12; i++) {
    out.push(candle(t0 + i * 3600, 101, 103, 99, 101));
  }
  // Bar 12: sweep above 110 (wick 112) and close back below 110 (reclaim).
  out.push(candle(t0 + 12 * 3600, 101, 112, 100, 105));
  // Bars 13..16: continue lower.
  for (let i = 13; i < 17; i++) {
    out.push(candle(t0 + i * 3600, 104, 105, 99, 100));
  }
  return out;
}

describe("Causal liquidity map", () => {
  it("creates a BSL pool only after its swing confirms, and never uses future bars", () => {
    const full = buildSweepSeries();
    const fullMap = analyzeLiquidity(full, { swingWing: 2, atr: 2 });
    assert.ok(fullMap.available);
    const pool = fullMap.pools.find((p) => p.side === "BSL" && Math.abs(p.price - 110) < 0.01);
    assert.ok(pool, "BSL pool at the 110 swing high should exist");
    assert.equal(pool!.formedIndex, 5, "swing at index 3 confirms with wing=2 at index 5");
    assert.equal(pool!.formedAt, full[5].time);
    assert.ok(pool!.status === "SWEPT" || pool!.status === "RECLAIMED" || pool!.status === "CONSUMED");
    assert.ok(pool!.sweptAt !== null);
    const sweep = fullMap.sweeps.find((s) => s.side === "HIGH" && Math.abs(s.price - 110) < 0.01);
    assert.ok(sweep, "BSL sweep at 110 should be recorded");
    assert.equal(sweep!.time, full[12].time);
    assert.equal(sweep!.reclaimed, true, "close 105 is back below 110 => reclaimed");
    assert.ok(sweep!.barIndex >= pool!.formedIndex, "sweep must occur after formation");
  });

  it("does not mark the pool swept when future bars are removed (zero look-ahead)", () => {
    const full = buildSweepSeries();
    const truncated = full.slice(0, 12); // stop before the sweep bar (index 12)
    const map = analyzeLiquidity(truncated, { swingWing: 2, atr: 2 });
    const pool = map.pools.find((p) => p.side === "BSL" && Math.abs(p.price - 110) < 0.01);
    assert.ok(pool);
    assert.equal(pool!.status, "UNTOUCHED");
    assert.equal(pool!.sweptAt, null);
    assert.equal(map.sweeps.filter((s) => s.side === "HIGH" && Math.abs(s.price - 110) < 0.01).length, 0);
  });

  it("maps PDH / PDL and prior-session highs/lows from completed days only", () => {
    // Sunday Nov 29, 2026 (prior week) then Monday Nov 30, 2026 (current week) => PWH/PWL exist.
    const t0 = Math.floor(Date.UTC(2026, 10, 29, 0, 0, 0) / 1000);
    const bars: GoldCandle[] = [];
    // Prior day (Sun Nov 29): Asia 00-07, London 07-12, NY 12-21.
    for (let h = 0; h < 24; h++) {
      const base = 100 + (h >= 0 && h < 7 ? 1 : h >= 7 && h < 12 ? 2 : 3);
      bars.push(candle(t0 + h * 3600, base, base + 5, base - 5, base));
    }
    // Today (Dec 2) partial bars.
    for (let h = 0; h < 6; h++) {
      bars.push(candle(t0 + 86400 + h * 3600, 104, 106, 102, 105));
    }
    const map = analyzeLiquidity(bars, { swingWing: 2, atr: 2 });
    assert.ok(map.available);
    assert.ok(map.pdh !== null && map.pdl !== null);
    assert.ok(map.pdh! >= map.pdl!);
    const pwhPool = map.pools.find((p) => p.source === "PWH");
    const pwlPool = map.pools.find((p) => p.source === "PWL");
    assert.ok(pwhPool && pwlPool);
    assert.ok(map.pools.some((p) => p.source === "PDH"));
    assert.ok(map.pools.some((p) => p.source === "PDL"));
  });
});

describe("Causal SMC structure and zones", () => {
  it("creates a bullish FVG at confirmation time and only later bars update mitigation", () => {
    const t0 = 1_700_050_000;
    const bars: GoldCandle[] = [];
    // Padding bars.
    for (let i = 0; i < 8; i++) bars.push(candle(t0 + i * 300, 100, 100.5, 99.5, 100));
    // FVG: c1 high = 100, c3 low = 103 => bullish gap 100-103 created at index 10.
    bars.push(candle(t0 + 8 * 300, 99.5, 100, 99, 99.5)); // index 8 (c1 would be index 8 if i=10)
    bars.push(candle(t0 + 9 * 300, 100, 104, 100, 104)); // index 9 displacement candle
    bars.push(candle(t0 + 10 * 300, 104, 106, 103, 105)); // index 10 => gap between index 8 high 100 and low 103
    for (let i = 11; i < 14; i++) bars.push(candle(t0 + i * 300, 105, 107, 104, 106));

    const base = analyzeSmc(bars, { atr: 1, fvgMinAtr: 0.05 });
    assert.ok(base.available);
    const fvg = base.zones.find((z) => z.kind === "FVG" && z.direction === "BULLISH" && z.bottom === 100 && z.top === 103);
    assert.ok(fvg, "bullish FVG 100-103 should be found");
    assert.equal(fvg!.createdIndex, 10);
    assert.equal(fvg!.createdTime, bars[10].time);
    assert.equal(fvg!.status, "FRESH", "no later bar traded into the gap");

    // Append a bar that partially enters the gap: low 101, close 104 (stays above bottom).
    const partialBars = [...bars, candle(t0 + 14 * 300, 105, 106, 101, 104)];
    const partial = analyzeSmc(partialBars, { atr: 1, fvgMinAtr: 0.05 });
    const fvgPartial = partial.zones.find((z) => z.id === fvg!.id || (z.bottom === 100 && z.top === 103));
    assert.ok(fvgPartial);
    assert.equal(fvgPartial!.status, "PARTIALLY_MITIGATED");

    // Append an invalidation close below the gap: close 98.
    const invalidBars = [...partialBars, candle(t0 + 15 * 300, 104, 104, 97, 98)];
    const invalid = analyzeSmc(invalidBars, { atr: 1, fvgMinAtr: 0.05 });
    const fvgInvalid = invalid.zones.find((z) => z.bottom === 100 && z.top === 103);
    assert.ok(fvgInvalid);
    assert.equal(fvgInvalid!.status, "INVALIDATED");
  });

  it("produces BOS / CHOCH / MSS structure events causally and a premium/discount dealing range", () => {
    const bars = buildSweepSeries();
    const smc = analyzeSmc(bars, { atr: 2 });
    assert.ok(smc.available);
    assert.ok(smc.events.length >= 1, "at least one structure break should be detected");
    for (const ev of smc.events) {
      assert.ok(ev.barIndex >= 0 && ev.barIndex < bars.length);
      assert.ok(["BOS", "CHOCH", "MSS"].includes(ev.kind));
    }
    assert.ok(smc.dealingRange);
    assert.ok(smc.dealingRange!.high > smc.dealingRange!.low);
    assert.equal(smc.dealingRange!.equilibrium, Number(((smc.dealingRange!.high + smc.dealingRange!.low) / 2).toFixed(2)));
    assert.ok(smc.premiumZones.length === 2 && smc.discountZones.length === 2);
  });
});

describe("MTF matrix conflict resolution", () => {
  it("flags conflict for HTF bullish with LTF bearish and aligns when all agree", () => {
    const conflict = buildMtfMatrix([
      { timeframe: "1m", bias: "BEARISH", direction: "DOWN", score: -40 },
      { timeframe: "5m", bias: "BEARISH", direction: "DOWN", score: -35 },
      { timeframe: "15m", bias: "BEARISH", direction: "DOWN", score: -30 },
      { timeframe: "30m", bias: "LEAN_BEARISH", direction: "DOWN", score: -20 },
      { timeframe: "1h", bias: "NEUTRAL", direction: "SIDEWAYS", score: 0 },
      { timeframe: "4h", bias: "BULLISH", direction: "UP", score: 45 },
      { timeframe: "1d", bias: "BULLISH", direction: "UP", score: 50 },
    ]);
    assert.equal(conflict.htfBias, "BULLISH");
    assert.equal(conflict.ltfTrigger, "BEARISH");
    assert.equal(conflict.alignment, "CONFLICT");
    assert.ok(conflict.conflicts.length >= 1);

    const aligned = buildMtfMatrix([
      { timeframe: "1m", bias: "BULLISH", direction: "UP", score: 40 },
      { timeframe: "5m", bias: "BULLISH", direction: "UP", score: 40 },
      { timeframe: "15m", bias: "BULLISH", direction: "UP", score: 35 },
      { timeframe: "30m", bias: "BULLISH", direction: "UP", score: 35 },
      { timeframe: "1h", bias: "BULLISH", direction: "UP", score: 35 },
      { timeframe: "4h", bias: "BULLISH", direction: "UP", score: 50 },
      { timeframe: "1d", bias: "BULLISH", direction: "UP", score: 50 },
    ]);
    assert.equal(aligned.alignment, "ALIGNED_BULLISH");
    assert.equal(aligned.conflicts.length, 0);
  });
});
