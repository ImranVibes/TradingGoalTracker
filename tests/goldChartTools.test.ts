import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createBarTimeMapper,
  distToSegment,
  translateDrawing,
  type ChartDrawing,
} from "../src/lib/goldChartDrawings.ts";
import { runGoldAutoAnalysis } from "../src/lib/goldAutoAnalysis.ts";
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

function trendCandles(n: number, dir: 1 | -1, startPrice = 2000): GoldCandle[] {
  const out: GoldCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = startPrice + dir * i * 0.65 + Math.sin(i / 3.2) * 6;
    const open = base;
    const close = base + dir * 0.35 + Math.sin((i + 1) / 3.2) * 0.6;
    const high = Math.max(open, close) + 2 + (i % 3) * 0.4;
    const low = Math.min(open, close) - 2 - (i % 2) * 0.4;
    out.push({ time: 1700000000 + i * 300, open, high, low, close, volume: 100 });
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
