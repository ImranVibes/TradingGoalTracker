import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  separateExecutedVsCancelled,
  detectPotentialIcebergs,
  detectSpoofLikePull,
  computeFootprint,
  analyzeDelta,
  computeOrderFlowWave,
  analyzeDepth,
  detectLargeTrades,
  type TapeTrade,
  type DepthSnapshot,
} from "../src/lib/goldOrderFlowEngine.ts";
import {
  parseAggTrades,
  parseDepthSnapshot,
  parseDepthUpdate,
  isFirstEventInSync,
  isContinuationInSync,
  applyDepthUpdate,
  computeBasisUsd,
} from "../src/lib/goldOrderFlowFeed.ts";

function trade(price: number, qty: number, ts: number, side: "BUY" | "SELL"): TapeTrade {
  // buyerMaker = true => aggressor was a seller.
  return { price, qty, ts, buyerMaker: side === "SELL" };
}

describe("Order flow: executed vs cancelled (step-back) separation", () => {
  it("separates a resting reduction into fills and cancelled liquidity", () => {
    // Resting size fell 100 -> 20 (80 gone). Only 30 was executed. 50 must be cancelled.
    const sep = separateExecutedVsCancelled(100, 20, 30);
    assert.equal(sep.restingReduction, 80);
    assert.equal(sep.executedQty, 30);
    assert.equal(sep.cancelledQty, 50);
    assert.equal(sep.addedQty, 0);
    assert.equal(sep.cancelRatio, 0.5);
    assert.equal(sep.classification, "PULLED_CANCELLED");
  });

  it("classifies a fully filled reduction as executed and an increase as stacking", () => {
    const executed = separateExecutedVsCancelled(50, 10, 40);
    assert.equal(executed.cancelledQty, 0);
    assert.equal(executed.classification, "EXECUTED");

    const stacked = separateExecutedVsCancelled(50, 80, 0);
    assert.equal(stacked.addedQty, 30);
    assert.equal(stacked.cancelledQty, 0);
    assert.equal(stacked.classification, "STACKED");
  });
});

describe("Order flow: potential iceberg and spoof-like pull detection", () => {
  it("flags POTENTIAL ICEBERG when repeated fills far exceed visible resting size", () => {
    const base = 1_700_000_000_000;
    const snapshots: DepthSnapshot[] = [
      { eventTime: base, bids: [{ price: 99.5, qty: 20 }], asks: [{ price: 100, qty: 2 }] },
      { eventTime: base + 1000, bids: [{ price: 99.5, qty: 20 }], asks: [{ price: 100, qty: 2 }] },
    ];
    // 3 fills at 100 = 15 executed, 7.5x the 2 visible.
    const trades: TapeTrade[] = [
      trade(100, 5, base + 100, "BUY"),
      trade(100, 5, base + 300, "BUY"),
      trade(100, 5, base + 600, "BUY"),
    ];
    const events = detectPotentialIcebergs(trades, snapshots, { icebergExecToVisibleRatio: 5 });
    assert.equal(events.length, 1);
    assert.equal(events[0].label, "POTENTIAL ICEBERG");
    assert.equal(events[0].side, "ASK");
    assert.equal(events[0].price, 100);
    assert.equal(events[0].executedQty, 15);
    assert.equal(events[0].maxVisibleQty, 2);
  });

  it("does NOT flag an iceberg when fills match visible size", () => {
    const base = 1_700_000_000_000;
    const snapshots: DepthSnapshot[] = [
      { eventTime: base, bids: [{ price: 99.5, qty: 20 }], asks: [{ price: 100, qty: 10 }] },
      { eventTime: base + 1000, bids: [{ price: 99.5, qty: 20 }], asks: [{ price: 100, qty: 10 }] },
    ];
    const trades: TapeTrade[] = [trade(100, 5, base + 100, "BUY"), trade(100, 5, base + 300, "BUY")];
    const events = detectPotentialIcebergs(trades, snapshots, { icebergExecToVisibleRatio: 5 });
    assert.equal(events.length, 0);
  });

  it("flags SPOOF-LIKE PULL when a large wall disappears without matching fills", () => {
    const base = 1_700_000_000_000;
    const makeLevels = (sidePrice: number): Array<{ price: number; qty: number }> =>
      Array.from({ length: 10 }, (_, i) => ({
        price: Number((sidePrice + (sidePrice > 100 ? i * 0.05 : -i * 0.05)).toFixed(2)),
        qty: 1,
      }));
    const prev: DepthSnapshot = {
      eventTime: base,
      bids: makeLevels(99.95),
      asks: [{ price: 100.5, qty: 100 }, ...makeLevels(100.6)],
    };
    const cur: DepthSnapshot = {
      eventTime: base + 500,
      // Price moved up toward the ask wall; the wall almost fully disappeared.
      bids: [{ price: 100.25, qty: 1 }, ...makeLevels(100.1)],
      asks: [{ price: 100.5, qty: 1 }, ...makeLevels(100.6)],
    };
    const events = detectSpoofLikePull([prev, cur], [], {
      wallQuantile: 0.95,
      spoofMinCancelRatio: 0.7,
      spoofWindowMs: 10_000,
      maxDistanceUsd: 5,
      tickUsd: 0.01,
    });
    const hit = events.find((e) => e.price === 100.5 && e.side === "ASK");
    assert.ok(hit, "spoof-like pull should be detected");
    assert.equal(hit!.label, "SPOOF-LIKE PULL");
    assert.ok(hit!.cancelRatioPct >= 70);
    assert.equal(hit!.executedQty, 0);
  });

  it("does NOT flag a spoof when the wall reduction is explained by real fills", () => {
    const base = 1_700_000_000_000;
    const prev: DepthSnapshot = {
      eventTime: base,
      bids: Array.from({ length: 10 }, (_, i) => ({ price: 99.95 - i * 0.05, qty: 1 })),
      asks: [{ price: 100.5, qty: 100 }, ...Array.from({ length: 10 }, (_, i) => ({ price: 100.6 + i * 0.05, qty: 1 }))],
    };
    const cur: DepthSnapshot = {
      eventTime: base + 500,
      bids: [{ price: 100.25, qty: 1 }, ...Array.from({ length: 10 }, (_, i) => ({ price: 100.1 - i * 0.05, qty: 1 }))],
      asks: [{ price: 100.5, qty: 1 }, ...Array.from({ length: 10 }, (_, i) => ({ price: 100.6 + i * 0.05, qty: 1 }))],
    };
    const trades: TapeTrade[] = [trade(100.5, 99, base + 200, "BUY"), trade(100.5, 1, base + 300, "BUY")];
    const events = detectSpoofLikePull([prev, cur], trades, {
      wallQuantile: 0.95,
      spoofMinCancelRatio: 0.7,
      spoofWindowMs: 10_000,
      maxDistanceUsd: 5,
      tickUsd: 0.01,
    });
    assert.equal(events.filter((e) => e.price === 100.5).length, 0);
  });
});

describe("Order flow: diagonal footprint imbalance and stacked imbalance", () => {
  it("detects 3 consecutive diagonal buy imbalances as a stacked imbalance", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [
      // sell 1 at 100 (the opposing volume for the 101 buy imbalance)
      trade(100, 1, base + 1, "SELL"),
      // level 101: buy 10, sell 1
      trade(101, 10, base + 2, "BUY"),
      trade(101, 1, base + 3, "SELL"),
      // level 102: buy 10, sell 1
      trade(102, 10, base + 4, "BUY"),
      trade(102, 1, base + 5, "SELL"),
      // level 103: buy 10
      trade(103, 10, base + 6, "BUY"),
    ];
    const fp = computeFootprint(trades, { tickUsd: 1, barMs: 60_000, config: { imbalanceRatio: 3, stackedMinLevels: 3 } });
    assert.ok(fp.available && fp.latest);
    const bar = fp.latest!;
    assert.ok(bar.maxStackedBuy >= 3, `expected stacked buy >= 3, got ${bar.maxStackedBuy}`);
    assert.equal(bar.buyImbalanceCount, 3);
    assert.equal(bar.sellImbalanceCount, 0);
    assert.equal(bar.poc, 101);
    assert.ok(bar.levels.some((l) => l.isPoc));
  });

  it("does not flag imbalances below the configured ratio", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [
      trade(100, 10, base + 1, "SELL"),
      trade(101, 10, base + 2, "BUY"), // 10 vs 10 => 1x, not 3x
      trade(102, 10, base + 3, "BUY"),
    ];
    const fp = computeFootprint(trades, { tickUsd: 1, barMs: 60_000, config: { imbalanceRatio: 3 } });
    assert.equal(fp.latest!.buyImbalanceCount, 0);
    assert.equal(fp.latest!.maxStackedBuy, 0);
  });
});

describe("Order flow: CVD swing divergence and absorption", () => {
  it("detects bearish CVD divergence when price makes a higher high but CVD makes a lower high", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [];
    // First 10 bars: price rises 100 -> 109, strong buying.
    for (let i = 0; i < 10; i++) {
      const t = base + i * 1000;
      trades.push(trade(100 + i, 1, t + 1, "BUY"));
      trades.push(trade(100 + i + 0.5, 4, t + 2, "BUY"));
    }
    // Next 10 bars: price keeps making higher highs 110 -> 119, but sellers dominate => CVD falls.
    for (let i = 0; i < 10; i++) {
      const t = base + (10 + i) * 1000;
      trades.push(trade(110 + i, 1, t + 1, "BUY"));
      trades.push(trade(109.5 + i, 6, t + 2, "SELL"));
    }
    const read = analyzeDelta(trades, { barMs: 1000, divergenceLookbackBars: 20, deltaLookbackBars: 20 });
    assert.ok(read.available);
    assert.equal(read.divergence.detected, true);
    assert.equal(read.divergence.kind, "BEARISH");
    assert.ok(read.divergence.strength === "WEAK" || read.divergence.strength === "MODERATE" || read.divergence.strength === "STRONG");
  });

  it("detects buyers absorbing heavy selling on a high-volume small-range bar", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [];
    // 25 quiet bars.
    for (let i = 0; i < 25; i++) {
      const t = base + i * 1000;
      trades.push(trade(100, 1, t + 1, "BUY"));
      trades.push(trade(98, 1, t + 2, "SELL"));
    }
    // Final bar: heavy selling but price closes near the high (small range).
    const t = base + 25 * 1000;
    trades.push(trade(100.1, 100, t + 10, "SELL"));
    trades.push(trade(100.4, 10, t + 20, "BUY"));
    const read = analyzeDelta(trades, { barMs: 1000, deltaLookbackBars: 20 });
    assert.ok(read.available);
    assert.equal(read.absorption.side, "BUYERS_ABSORBING_SELLS");
    assert.ok(read.absorption.strength > 0);
  });
});

describe("Order flow: wave, large trades, DOM and feed sync helpers", () => {
  it("builds a bullish impulse tape wave from rising prices with buy delta", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [];
    for (let i = 0; i < 12; i++) {
      const t = base + i * 1000;
      trades.push(trade(100 + i, 8, t + 1, "BUY"));
      trades.push(trade(100 + i - 0.2, 2, t + 2, "SELL"));
    }
    const wave = computeOrderFlowWave(trades, { barMs: 1000 });
    assert.ok(wave && wave.available);
    assert.equal(wave!.direction, "BULLISH");
    assert.ok(["FORMING", "IMPULSE", "PULLBACK", "DECELERATING"].includes(wave!.phase));
    assert.ok(wave!.strength > 30);
    assert.ok(wave!.buyParticipationPct > 50);
  });

  it("tags LARGE and WHALE prints by rolling notional percentile", () => {
    const base = 1_700_000_000_000;
    const trades: TapeTrade[] = [];
    for (let i = 0; i < 50; i++) trades.push(trade(100, 0.01, base + i, "BUY"));
    trades.push(trade(100, 5, base + 100, "BUY"));
    trades.push(trade(100, 20, base + 200, "SELL"));
    const read = detectLargeTrades(trades);
    assert.ok(read.available);
    assert.ok(read.events.length >= 1);
    assert.equal(read.events[0].level, "WHALE");
    assert.equal(read.events[0].side, "SELL");
  });

  it("computes DOM imbalance, ladder and spoof alerts through analyzeDepth", () => {
    const base = 1_700_000_000_000;
    const snap: DepthSnapshot = {
      eventTime: base,
      bids: [
        { price: 100, qty: 10 },
        { price: 99.5, qty: 8 },
      ],
      asks: [
        { price: 100.5, qty: 3 },
        { price: 101, qty: 2 },
      ],
    };
    const read = analyzeDepth(snap, [], [], { atr: 2 });
    assert.ok(read.available);
    assert.equal(read.bestBid, 100);
    assert.equal(read.bestAsk, 100.5);
    assert.equal(read.spreadUsd, 0.5);
    assert.ok(read.imbalanceTop5Pct > 0, "more bid size than ask size => positive imbalance");
    assert.equal(read.ladder.length, 4);
  });

  it("parses Binance depth/aggTrade payloads and checks sequence sync rules", () => {
    const trades = parseAggTrades([{ a: 1, p: "3615.08", q: "0.026", T: 1798539132218, m: false }]);
    assert.equal(trades.length, 1);
    assert.equal(trades[0].buyerMaker, false);
    assert.equal(trades[0].price, 3615.08);

    const snapRaw = parseDepthSnapshot({
      lastUpdateId: 100,
      E: 123,
      bids: [["3615.07", "26.521"]],
      asks: [["3615.08", "123.703"]],
    });
    assert.ok(snapRaw);
    assert.equal(snapRaw!.lastUpdateId, 100);
    assert.equal(snapRaw!.bids[0].price, 3615.07);

    const ev = parseDepthUpdate({
      e: "depthUpdate",
      E: 200,
      T: 199,
      U: 101,
      u: 110,
      pu: 100,
      b: [["3615.07", "0"]],
      a: [["3615.08", "5"]],
    });
    assert.ok(ev);
    assert.equal(ev!.u, 110);
    assert.equal(isFirstEventInSync(ev!, 100), true);
    assert.equal(isFirstEventInSync({ U: 105, u: 120 }, 100), false, "U must be <= lastUpdateId+1");
    assert.equal(isContinuationInSync({ pu: 110 }, 110), true);
    assert.equal(isContinuationInSync({ pu: 109 }, 110), false, "pu must equal previous u");

    const book = { bids: new Map<number, number>([[3615.07, 26.521]]), asks: new Map<number, number>([[3615.08, 123.703]]) };
    applyDepthUpdate(book, ev!);
    assert.equal(book.bids.has(3615.07), false, "zero qty deletes the bid level");
    assert.equal(book.asks.get(3615.08), 5);

    const basis = computeBasisUsd(3615.08, 3614.5, 3614.7);
    assert.equal(basis, 0.48);
  });
});
