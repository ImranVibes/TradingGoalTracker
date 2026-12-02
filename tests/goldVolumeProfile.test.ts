import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computePreviousDayVolumeProfile, detectVolumeProfileSetup } from "../src/lib/goldVolumeProfile.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

describe("Volume Profile Blueprint (POC / VAH / VAL)", () => {
  it("computes previous day POC, VAH, VAL and detects POC Bounce BUY", () => {
    const prevDayStart = Math.floor(Date.UTC(2026, 11, 1, 8, 0, 0) / 1000);
    const todayStart = Math.floor(Date.UTC(2026, 11, 2, 8, 0, 0) / 1000);

    // Build 12 bars on Dec 1 with heavy volume clustered around 2650, ending above VAH at 2666
    const prevBars: GoldCandle[] = Array.from({ length: 12 }, (_, i) => {
      if (i < 8) {
        return {
          time: prevDayStart + i * 3600,
          open: 2648,
          high: i === 4 ? 2650 : 2652,
          low: i === 4 ? 2649 : 2646,
          close: 2650,
          volume: i === 4 ? 3000 : 800, // clear POC peak at 2649-2650
        };
      }
      return {
        time: prevDayStart + i * 3600,
        open: 2655 + i,
        high: 2668,
        low: 2654,
        close: 2666, // closes above VAH
        volume: 120,
      };
    });

    const todayBars: GoldCandle[] = [
      { time: todayStart, open: 2665, high: 2666, low: 2658, close: 2659, volume: 200 },
      { time: todayStart + 3600, open: 2659, high: 2660, low: 2653, close: 2654, volume: 220 },
      { time: todayStart + 7200, open: 2654, high: 2655, low: 2650, close: 2651, volume: 250 },
      // Touch POC (~2649-2650) and print strong bullish engulfing bounce
      { time: todayStart + 10800, open: 2650.5, high: 2657, low: 2649.5, close: 2656.5, volume: 400 },
    ];

    const all = [...prevBars, ...todayBars];
    const profile = computePreviousDayVolumeProfile(all, "2026-12-02");
    assert.ok(profile, "profile should be computed");
    assert.ok(profile.poc >= 2646 && profile.poc <= 2653);
    assert.ok(profile.endedAboveVah, "prev session should end above VAH");

    const match = detectVolumeProfileSetup({
      confirmedCandles: all,
      todayDateStr: "2026-12-02",
      profile,
      atr: 3,
    });
    assert.ok(match, "should detect POC Bounce setup");
    assert.equal(match.setup, "POC_BOUNCE");
    assert.equal(match.side, "BUY");
  });

  it("detects Value Area Reversal SELL when prev session ended inside VA and price closes back inside VAH", () => {
    const prevDayStart = Math.floor(Date.UTC(2026, 11, 1, 8, 0, 0) / 1000);
    const todayStart = Math.floor(Date.UTC(2026, 11, 2, 8, 0, 0) / 1000);

    const prevBars: GoldCandle[] = Array.from({ length: 12 }, (_, i) => ({
      time: prevDayStart + i * 3600,
      open: 2648,
      high: i === 2 ? 2665 : 2654,
      low: i === 3 ? 2635 : 2646,
      close: 2650, // ends right inside VA
      volume: i === 2 || i === 3 ? 80 : 900,
    }));

    const todayBars: GoldCandle[] = [
      { time: todayStart, open: 2651, high: 2660, low: 2650, close: 2659, volume: 200 },
      { time: todayStart + 3600, open: 2659, high: 2662, low: 2656, close: 2658, volume: 210 }, // moved above VAH
      { time: todayStart + 7200, open: 2658, high: 2659, low: 2654, close: 2655, volume: 220 },
      // Closes back inside VA (< VAH) with strong sell pressure
      { time: todayStart + 10800, open: 2655, high: 2656, low: 2649, close: 2649.5, volume: 350 },
    ];

    const all = [...prevBars, ...todayBars];
    const profile = computePreviousDayVolumeProfile(all, "2026-12-02");
    assert.ok(profile && profile.endedInsideValueArea);

    const match = detectVolumeProfileSetup({
      confirmedCandles: all,
      todayDateStr: "2026-12-02",
      profile,
      atr: 3,
    });
    assert.ok(match, "should detect Value Area Reversal");
    assert.equal(match.setup, "VALUE_AREA_REVERSAL");
    assert.equal(match.side, "SELL");
  });
});
