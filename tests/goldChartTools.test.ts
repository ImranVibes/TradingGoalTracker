import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createBarTimeMapper,
  distToSegment,
  snapDrawingTime,
  translateDrawing,
  type ChartDrawing,
} from "../src/lib/goldChartDrawings.ts";
import {
  detectAutoSignalMarkers,
  pickHigherTimeframes,
  runGoldAutoAnalysis,
  runGoldMultiTimeframeAnalysis,
} from "../src/lib/goldAutoAnalysis.ts";
import {
  computeGoldMacroRead,
  computeGoldOrderFlow,
  computeGoldSession,
  computeGoldWave,
  runGoldSuperAnalysis,
} from "../src/lib/goldProAnalysis.ts";
import { normalizeGoldCandles, TIMEFRAME_SECONDS } from "../src/lib/goldIndicators.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

function makeBars(n: number, start = 1700000000, step = 300): GoldCandle[] {
  return Array.from({ length: n }, (_, i) => ({
    time: start + i * step,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000,
    volume: 100,
  }));
}

function trendCandles(n: number, dir: 1 | -1, startPrice = 2000, step = 300): GoldCandle[] {
  const out: GoldCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + dir * i * 0.65 + Math.sin(i / 3.2) * 6;
    const open = base;
    const close = base + dir * 0.35 + Math.sin((i + 1) / 3.2) * 0.6;
    const high = Math.max(open, close) + 2 + (i % 3) * 0.4;
    const low = Math.min(open, close) - 2 - (i % 2) * 0.4;
    out.push({ time: 1700000000 + i * step, open, high, low, close, volume: 100 });
  }
  return out;
}

function doubleTopCandles(): GoldCandle[] {
  const out: GoldCandle[] = [];
  const base = 1700000000;
  for (let i = 0; i < 70; i++) {
    let price = 2070 + Math.sin(i * 1.3) * 0.8;
    let high = price + 1.5;
    let low = price - 1.5;
    if (i === 20 || i === 44) {
      high = 2100;
      price = 2096;
      low = 2094;
    }
    if (i === 32) {
      low = 2050;
      price = 2054;
      high = 2056;
    }
    out.push({ time: base + i * 300, open: price - 0.4, high, low, close: price, volume: 100 });
  }
  return out;
}

describe("Chart drawing coordinate mapper", () => {
  const bars = makeBars(50);
  const mapper = createBarTimeMapper(bars, 300);

  it("maps bar timestamps to exact logical indices", () => {
    assert.equal(mapper.timeToLogical(bars[0].time), 0);
    assert.equal(mapper.timeToLogical(bars[12].time), 12);
    assert.equal(mapper.timeToLogical(bars[49].time), 49);
  });

  it("handles times between bars and beyond the loaded data", () => {
    assert.ok(Math.abs(mapper.timeToLogical(bars[10].time + 150) - 10.5) < 1e-9);
    assert.ok(Math.abs(mapper.timeToLogical(bars[49].time + 3 * 300) - 52) < 1e-9);
    assert.ok(Math.abs(mapper.timeToLogical(bars[0].time - 2 * 300) - -2) < 1e-9);
    assert.equal(mapper.logicalToTime(52), bars[49].time + 3 * 300);
    assert.equal(mapper.logicalToTime(10.5), bars[10].time + 150);
  });

  it("snaps a time to the nearest bar", () => {
    assert.equal(mapper.snapTime(bars[10].time + 140), bars[10].time);
    assert.equal(mapper.snapTime(bars[10].time + 170), bars[11].time);
  });

  it("moves drawings in data space without drifting", () => {
    const trend: ChartDrawing = {
      id: "t1",
      type: "trend",
      color: "#fff",
      points: [
        { time: bars[10].time, price: 2000 },
        { time: bars[20].time, price: 2010 },
      ],
    };
    const moved = translateDrawing(trend, 2, 5, mapper);
    assert.equal(mapper.timeToLogical(moved.points[0].time), 12);
    assert.equal(mapper.timeToLogical(moved.points[1].time), 22);
    assert.equal(moved.points[0].price, 2005);
    assert.equal(moved.points[1].price, 2015);

    const hline: ChartDrawing = {
      id: "h1",
      type: "hline",
      color: "#fff",
      points: [{ time: bars[15].time, price: 2050 }],
    };
    const movedLine = translateDrawing(hline, 4, -3, mapper);
    assert.equal(movedLine.points[0].time, bars[15].time);
    assert.equal(movedLine.points[0].price, 2047);
  });

  it("computes pixel distance to a segment", () => {
    assert.ok(Math.abs(distToSegment(5, 0, 0, 10, 10, 10) - 10) < 1e-9);
    assert.ok(Math.abs(distToSegment(5, 15, 0, 10, 10, 10) - 5) < 1e-9);
  });
});

describe("Gold timeframe grid", () => {
  it("knows every supported gold timeframe in seconds, including custom minute bars", () => {
    const expected: Array<[string, number]> = [
      ["1m", 60],
      ["3m", 180],
      ["5m", 300],
      ["6m", 360],
      ["7m", 420],
      ["9m", 540],
      ["10m", 600],
      ["11m", 660],
      ["12m", 720],
      ["13m", 780],
      ["14m", 840],
      ["15m", 900],
      ["30m", 1800],
      ["1h", 3600],
      ["4h", 14400],
      ["1d", 86400],
    ];
    for (const [tf, sec] of expected) {
      assert.equal(TIMEFRAME_SECONDS[tf], sec, `timeframe ${tf}`);
    }
  });

  it("snaps and merges 7m candles into 7-minute buckets", () => {
    const base = 1700000040;
    const bars: GoldCandle[] = [
      { time: base, open: 10, high: 12, low: 9, close: 11, volume: 5 },
      { time: base + 60, open: 11, high: 13, low: 10, close: 12, volume: 7 },
      { time: base + 420, open: 12, high: 14, low: 11, close: 13, volume: 3 },
    ];
    const clean = normalizeGoldCandles(bars, "7m");
    assert.equal(clean.length, 2);
    assert.equal(clean[0].time % 420, 0);
    assert.equal(clean[0].open, 10);
    assert.equal(clean[0].high, 13);
    assert.equal(clean[0].low, 9);
    assert.equal(clean[0].close, 12);
    assert.equal(clean[0].volume, 12);
    assert.equal(clean[1].time, clean[0].time + 420);
  });
});

describe("Gold auto analysis", () => {
  it("returns not ready for very short history", () => {
    const res = runGoldAutoAnalysis(makeBars(20), "5m");
    assert.equal(res.ready, false);
  });

  it("reads an uptrend as bullish and draws support/resistance and trend lines", () => {
    const bars = trendCandles(220, 1);
    const res = runGoldAutoAnalysis(bars, "5m");
    assert.equal(res.ready, true);
    assert.equal(res.direction, "UP");
    assert.ok(res.score > 0);
    assert.ok(res.bias === "BULLISH" || res.bias === "LEAN_BULLISH", `bias=${res.bias} score=${res.score}`);
    assert.ok(res.levels.length > 0, "expected automatic horizontal levels");
    assert.ok(res.levels.some((l) => l.kind === "resistance"));
    assert.ok(res.levels.some((l) => l.kind === "support"));
    assert.ok(res.trendlines.length >= 1);
    for (const tl of res.trendlines) {
      assert.ok(tl.points[1].time > bars[bars.length - 1].time, "trend line should project forward");
      assert.ok(Number.isFinite(tl.points[1].price));
    }
    assert.ok(res.reasons.length > 0);
  });

  it("reads a downtrend as bearish", () => {
    const bars = trendCandles(220, -1, 2600);
    const res = runGoldAutoAnalysis(bars, "15m");
    assert.equal(res.ready, true);
    assert.equal(res.direction, "DOWN");
    assert.ok(res.score < 0);
    assert.ok(res.bias === "BEARISH" || res.bias === "LEAN_BEARISH", `bias=${res.bias} score=${res.score}`);
  });

  it("detects a double top and its neckline", () => {
    const bars = doubleTopCandles();
    const res = runGoldAutoAnalysis(bars, "5m");
    assert.equal(res.ready, true);
    const dt = res.patterns.find((p) => p.name === "Double Top");
    assert.ok(dt, `patterns=${res.patterns.map((p) => p.name).join(",")}`);
    assert.equal(dt!.bias, "bearish");
    assert.ok(dt!.neckline);
    assert.equal(dt!.neckline!.price, 2050);
    assert.ok(res.levels.some((l) => l.kind === "resistance" && l.price >= 2095 && l.price <= 2105));
  });
});

describe("Gold multi-timeframe analysis", () => {
  it("picks nearby, medium and long higher timeframes", () => {
    assert.deepEqual(pickHigherTimeframes("5m"), ["15m", "1h", "4h"]);
    assert.deepEqual(pickHigherTimeframes("15m"), ["1h", "4h", "1d"]);
    assert.deepEqual(pickHigherTimeframes("1h"), ["4h", "1d"]);
    assert.deepEqual(pickHigherTimeframes("4h"), ["1d"]);
    assert.deepEqual(pickHigherTimeframes("1d"), []);
  });

  it("snaps drawing anchors on release, but keeps horizontal lines untouched", () => {
    const bars = makeBars(30);
    const mapper = createBarTimeMapper(bars, 300);
    const trend: ChartDrawing = {
      id: "t",
      type: "trend",
      color: "#fff",
      points: [
        { time: bars[5].time + 140, price: 2000 },
        { time: bars[10].time + 200, price: 2005 },
      ],
    };
    const snapped = snapDrawingTime(trend, mapper);
    assert.equal(snapped.points[0].time, bars[5].time);
    assert.equal(snapped.points[1].time, bars[11].time);
    const hline: ChartDrawing = {
      id: "h",
      type: "hline",
      color: "#fff",
      points: [{ time: bars[5].time + 140, price: 2000 }],
    };
    assert.equal(snapDrawingTime(hline, mapper).points[0].time, bars[5].time + 140);
  });

  it("reads the higher-timeframe scenario on an uptrend and gives a BUY plan", () => {
    const bars = trendCandles(900, 1);
    const res = runGoldMultiTimeframeAnalysis(bars, "5m");
    assert.equal(res.ready, true);
    const labels = res.higherTimeframes.map((r) => r.timeframe);
    assert.ok(labels.includes("15m"), `higher=${labels.join(",")}`);
    assert.ok(labels.includes("1h"), `higher=${labels.join(",")}`);
    assert.equal(res.higherDirection, "UP");
    assert.equal(res.combinedDirection, "UP");
    assert.equal(res.timeframes[0].role, "current");
    assert.equal(res.timeframes[0].timeframe, "5m");
    assert.ok(res.levels.length > 0, "expected higher-timeframe key levels");
    assert.ok(res.levels.every((l) => l.timeframe !== "5m"));
    assert.ok(res.scenario.length > 10);
    assert.ok(res.signal, `waitReason=${res.waitReason}`);
    assert.equal(res.signal!.side, "BUY");
    assert.ok(res.signal!.stopLoss < res.signal!.entry);
    assert.ok(res.signal!.takeProfit > res.signal!.entry);
    assert.ok(res.signal!.rr >= 1.3, `rr=${res.signal!.rr}`);
    assert.ok(res.markers.every((m) => m.side === "BUY"));
  });

  it("reads a downtrend as bearish and gives a SELL plan", () => {
    const bars = trendCandles(900, -1, 2600, 900);
    const res = runGoldMultiTimeframeAnalysis(bars, "15m");
    assert.equal(res.ready, true);
    assert.ok(res.higherTimeframes.some((r) => r.timeframe === "1h"));
    assert.equal(res.higherDirection, "DOWN");
    assert.equal(res.combinedDirection, "DOWN");
    assert.ok(res.signal, `waitReason=${res.waitReason}`);
    assert.equal(res.signal!.side, "SELL");
    assert.ok(res.signal!.stopLoss > res.signal!.entry);
    assert.ok(res.signal!.takeProfit < res.signal!.entry);
    assert.ok(res.markers.every((m) => m.side === "SELL"));
  });

  it("does not emit counter-trend signal markers", () => {
    const bars = trendCandles(400, 1);
    assert.equal(detectAutoSignalMarkers(bars, "DOWN").filter((m) => m.side === "BUY").length, 0);
    assert.equal(detectAutoSignalMarkers(bars, "SIDEWAYS").length, 0);
  });

  it("returns not ready with too few candles", () => {
    const res = runGoldMultiTimeframeAnalysis(makeBars(20), "5m");
    assert.equal(res.ready, false);
    assert.equal(res.signal, null);
    assert.ok(res.signalStats && res.signalStats.wins === 0);
  });
});

function noisyDoubleTopCandles(n = 122): GoldCandle[] {
  const out: GoldCandle[] = [];
  const base = 1700000000;
  for (let i = 0; i < n; i++) {
    let price = 2070 + Math.sin(i * 1.3) * 0.8;
    let high = price + 1.5;
    let low = price - 1.5;
    if (i === 70 || i === 100) {
      high = 2100;
      price = 2096;
      low = 2094;
    }
    if (i === 85) {
      low = 2050;
      price = 2054;
      high = 2056;
    }
    out.push({ time: base + i * 300, open: price - 0.4, high, low, close: price, volume: 100 });
  }
  return out;
}

function flowCandles(n: number, dir: 1 | -1, start = 2000): GoldCandle[] {
  const out: GoldCandle[] = [];
  const base = 1766000400;
  for (let i = 0; i < n; i++) {
    const basePrice = start + dir * i * 1.2;
    const open = basePrice;
    const close = dir === 1 ? basePrice + 1.0 : basePrice - 1.0;
    const high = Math.max(open, close) + (dir === 1 ? 0.4 : 2.2);
    const low = Math.min(open, close) - (dir === 1 ? 2.2 : 0.4);
    out.push({ time: base + i * 300, open, high, low, close, volume: 100 + (i % 5) * 10 });
  }
  return out;
}

describe("Gold analysis stability", () => {
  it("returns at most one primary pattern with a clear status", () => {
    const res = runGoldAutoAnalysis(doubleTopCandles(), "5m");
    assert.ok(res.patterns.length <= 1, `patterns=${res.patterns.map((p) => p.name).join(",")}`);
    if (res.patterns.length) {
      assert.ok(res.patterns[0].status === "forming" || res.patterns[0].status === "confirmed");
    }
  });

  it("keeps the same pattern and trendline anchor when new noisy bars arrive", () => {
    const bars = noisyDoubleTopCandles();
    const results = [bars.slice(0, 114), bars.slice(0, 115), bars.slice(0, 116)].map((slice) => {
      const copy = slice.map((b) => ({ ...b }));
      // Add a small intrabar tick to the newest bar: this must not flip the read.
      const last = copy[copy.length - 1];
      last.high += 0.4;
      last.close += 0.3;
      return runGoldAutoAnalysis(copy, "5m");
    });
    const names = results.map((r) => r.patterns[0]?.name ?? "none");
    assert.equal(names[0], names[1], `pattern flipped: ${names.join(" -> ")}`);
    assert.equal(names[1], names[2], `pattern flipped: ${names.join(" -> ")}`);
    const upper = results.map((r) => r.trendlines.find((t) => t.role === "upper")?.points[0].time ?? null);
    if (upper.some((u) => u !== null)) {
      assert.equal(upper[0], upper[1], `upper trendline moved: ${upper.join(", ")}`);
      assert.equal(upper[1], upper[2], `upper trendline moved: ${upper.join(", ")}`);
    }
  });
});

describe("Gold pro analysis: wave, order flow, session, macro", () => {
  it("reads a bullish wave on an uptrend and a bearish wave on a downtrend", () => {
    const upWave = computeGoldWave(trendCandles(300, 1), "UP", "UP");
    assert.ok(upWave);
    assert.equal(upWave!.kind, "BULLISH");
    assert.ok(["COMING", "RUNNING", "FADING"].includes(upWave!.phase));
    assert.ok(upWave!.strength >= 1 && upWave!.strength <= 3);
    assert.ok(upWave!.strengthScore >= 0 && upWave!.strengthScore <= 100);
    assert.ok(upWave!.progress >= 0 && upWave!.progress <= 100);
    assert.ok(upWave!.phaseLabel.includes("Bullish wave"));
    assert.ok(upWave!.reasons.length > 0);

    const downWave = computeGoldWave(trendCandles(300, -1, 2600), "DOWN", "DOWN");
    assert.ok(downWave);
    assert.equal(downWave!.kind, "BEARISH");
    assert.ok(downWave!.phaseLabel.includes("Bearish wave"));
  });

  it("reads buying pressure in an up-flow and selling pressure in a down-flow", () => {
    const upFlow = computeGoldOrderFlow(flowCandles(80, 1));
    assert.ok(upFlow);
    assert.ok(upFlow!.buyPressure > 65, `buyPressure=${upFlow!.buyPressure}`);
    assert.equal(upFlow!.bias, "BULLISH");
    assert.ok(upFlow!.score > 15);
    const downFlow = computeGoldOrderFlow(flowCandles(80, -1));
    assert.ok(downFlow);
    assert.ok(downFlow!.buyPressure < 35, `buyPressure=${downFlow!.buyPressure}`);
    assert.equal(downFlow!.bias, "BEARISH");
    assert.ok(downFlow!.score < -15);
  });

  it("identifies the gold session, killzone, Asian range and round levels", () => {
    const base = Date.UTC(2026, 0, 5, 0, 0) / 1000; // Monday 00:00 UTC
    const bars: GoldCandle[] = [];
    for (let i = 0; i < 96; i++) {
      const t = base + i * 300;
      const price = 2050 + Math.sin(i / 6) * 5 + (i >= 84 ? 20 : 0);
      const open = price - 0.5;
      const close = price + 0.5;
      bars.push({ time: t, open, high: Math.max(open, close) + 1, low: Math.min(open, close) - 1, close, volume: 100 });
    }
    const s = computeGoldSession(bars);
    assert.ok(s);
    assert.equal(s!.session, "LONDON"); // last bar is 07:55 UTC on Monday
    assert.equal(s!.killzone, true);
    assert.ok(s!.asianRange);
    assert.equal(s!.asianRange!.broken, "UP");
    assert.equal(s!.asianRange!.high, Number(Math.max(...bars.slice(0, 84).map((b) => b.high)).toFixed(2)));
    assert.equal(s!.asianRange!.low, Number(Math.min(...bars.slice(0, 84).map((b) => b.low)).toFixed(2)));
    assert.equal(s!.roundLevels.step, 50);
    assert.equal(s!.roundLevels.below, 2050);
    assert.equal(s!.roundLevels.above, 2100);
    assert.ok(s!.volatility.atrPct > 0);
    assert.ok(["LOW", "NORMAL", "HIGH"].includes(s!.volatility.state));

    const weekendBars = bars.map((b) => ({ ...b, time: b.time + 5 * 86400 })); // Saturday
    const weekend = computeGoldSession(weekendBars);
    assert.ok(weekend);
    assert.equal(weekend!.session, "OFF_HOURS");
    assert.equal(weekend!.killzone, false);
  });

  it("reads dollar and yield changes as gold tailwind or headwind", () => {
    const tailwind = computeGoldMacroRead({ dxyChangePct: -0.5, us10yChangePct: -1.2, us10yYield: 4.0 });
    assert.equal(tailwind.available, true);
    assert.ok(tailwind.score > 20, `score=${tailwind.score}`);
    assert.equal(tailwind.bias, "BULLISH");

    const headwind = computeGoldMacroRead({ dxyChangePct: 0.5, us10yChangePct: 1.2, us10yYield: 4.6 });
    assert.ok(headwind.score < -20, `score=${headwind.score}`);
    assert.equal(headwind.bias, "BEARISH");

    const none = computeGoldMacroRead(null);
    assert.equal(none.available, false);
    assert.equal(none.score, 0);
  });

  it("runs the full gold read and only passes A-grade signals", () => {
    const bars = trendCandles(900, 1);
    const res = runGoldSuperAnalysis(bars, "5m", { dxyChangePct: -0.3, us10yChangePct: -0.5, us10yYield: 4.1 });
    assert.equal(res.ready, true);
    assert.ok(res.wave);
    assert.ok(res.wave!.kind === "BULLISH" || res.wave!.kind === "BEARISH");
    assert.ok(res.orderFlow);
    assert.ok(res.session);
    assert.equal(res.macro.available, true);
    assert.ok(["A+", "A", "B", "C"].includes(res.grade));
    assert.ok(res.headline.includes("Super score"));
    assert.ok(res.superScore >= -100 && res.superScore <= 100);
    if (res.signal) {
      assert.equal(res.signal.side, "BUY");
      assert.ok(res.signal.grade === "A+" || res.signal.grade === "A", `grade=${res.signal.grade}`);
      assert.equal(res.signal.superScore, res.superScore);
      assert.ok(res.signal.rr > 0);
    } else {
      assert.ok(res.waitReason && res.waitReason.length > 5);
    }
    assert.ok(res.multi.markers.length <= 4);
    assert.ok(res.multi.markers.every((m) => m.side === "BUY"));
    assert.ok(res.multi.markers.every((m) => m.outcome === "WIN" || m.outcome === "LOSS" || m.outcome === "OPEN"));
    assert.ok(res.signalStats.wins >= 0 && res.signalStats.losses >= 0 && res.signalStats.open >= 0);
  });
});
