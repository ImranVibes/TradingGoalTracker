import test from "node:test";
import assert from "node:assert/strict";
import type { GoldCandle } from "../src/lib/ctrader";
import {
  applyDoubleTouchBarrierFrontRun,
  computeElite13ClosedTrailSl,
  extractDoubleTouchHtfZones,
  isEliteAlgo13IntradayStrategy,
} from "../src/lib/goldStructureTp";
import { runGoldMultiTimeframeAnalysis } from "../src/lib/goldAutoAnalysis";
import { runGoldSuperAnalysis } from "../src/lib/goldProAnalysis";

function makeFlatH1(startSec: number, count: number, basePrice: number): GoldCandle[] {
  const out: GoldCandle[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      time: startSec + i * 3600,
      open: basePrice,
      high: basePrice + 1.0,
      low: basePrice - 1.0,
      close: basePrice,
      volume: 100,
    });
  }
  return out;
}

function makeDowntrendWithSupport(barsCount = 300, stepSec = 300): GoldCandle[] {
  // Multi-timeframe downtrend (>=60 15m bars) with a deep double-touch support wall around ~3570
  // so 5m/15m agree SELL and support sits clearly inside [1.3R .. 3.0R] below ~3584 entry.
  const out: GoldCandle[] = [];
  const t0 = 1_766_900_000;
  for (let i = 0; i < barsCount; i++) {
    let mid = 3640 - (i / barsCount) * 52;
    if (i >= 180 && i <= 188) mid = 3570.0 + Math.abs(i - 184) * 2.5;
    if (i >= 210 && i <= 218) mid = 3570.1 + Math.abs(i - 214) * 2.5;
    if (i > 218 && i <= 270) mid = 3588 - ((i - 218) / 52) * 2;
    if (i > 270) mid = 3586 - ((i - 270) / Math.max(1, barsCount - 271)) * 4.5;

    const open = Number((mid + 0.35).toFixed(2));
    const close = Number((mid - 0.35).toFixed(2));
    const high = Number((Math.max(open, close) + 0.8).toFixed(2));
    const low = Number((Math.min(open, close) - 0.8).toFixed(2));
    out.push({ time: t0 + i * stepSec, open, high, low, close, volume: 120 + (i % 5) * 10 });
  }
  return out;
}

test("double-touch HTF swing front-run prevents TP overshoot past 1H double lows", () => {
  const startSec = 1_766_800_000;
  const h1 = makeFlatH1(startSec, 120, 3595);

  // Two distinct confirmed 1H swing lows (wing = 3) matching screenshot zone (~3568.83 and ~3567.00)
  h1[20] = { ...h1[20], low: 3574, high: 3585, close: 3580 };
  h1[21] = { ...h1[21], low: 3572, high: 3583, close: 3577 };
  h1[22] = { ...h1[22], low: 3571, high: 3582, close: 3575 };
  h1[23] = { ...h1[23], low: 3568.83, high: 3579, close: 3573 }; // pivot 1
  h1[24] = { ...h1[24], low: 3571, high: 3582, close: 3578 };
  h1[25] = { ...h1[25], low: 3573, high: 3584, close: 3581 };
  h1[26] = { ...h1[26], low: 3575, high: 3586, close: 3583 };

  h1[55] = { ...h1[55], low: 3574, high: 3585, close: 3580 };
  h1[56] = { ...h1[56], low: 3571, high: 3582, close: 3576 };
  h1[57] = { ...h1[57], low: 3569, high: 3580, close: 3574 };
  h1[58] = { ...h1[58], low: 3567.0, high: 3578, close: 3572 }; // pivot 2
  h1[59] = { ...h1[59], low: 3570, high: 3581, close: 3576 };
  h1[60] = { ...h1[60], low: 3573, high: 3584, close: 3580 };
  h1[61] = { ...h1[61], low: 3576, high: 3587, close: 3583 };

  const evalTimeSec = startSec + 90 * 3600; // pivot 2 confirmed long ago (at bar 61 close = 62*3600)
  const barriers = extractDoubleTouchHtfZones({
    side: "SELL",
    entryPrice: 3586.38,
    atr: 4.0,
    h1Candles: h1,
    h4Candles: [],
    evalTimeSec,
  });

  assert.ok(barriers.length >= 1, "should detect the double-touch 1H low cluster");

  const tpPlan = applyDoubleTouchBarrierFrontRun({
    side: "SELL",
    entryPrice: 3586.38,
    slDistance: 8.0,
    rawTpDistance: 20.0,
    barrierDistances: barriers,
  });

  assert.equal(tpPlan.snapped, true);
  assert.equal(tpPlan.barrierPrice, 3568.83);
  assert.equal(tpPlan.tpDistance, 16.75);
  const pulledTpPrice = Number((3586.38 - tpPlan.tpDistance).toFixed(2));
  assert.equal(pulledTpPrice, 3569.63);
  assert.ok(pulledTpPrice > 3568.83, "pulled TP must stay above the 1H swing low");
});

test("extractDoubleTouchHtfZones is strictly causal and enforces min 1.3R + ignores single touches", () => {
  const startSec = 1_766_800_000;
  const h1 = makeFlatH1(startSec, 120, 3590);

  // Only ONE confirmed pivot low at bar 30 (before evalTime) -> single touch must NOT trigger
  h1[29] = { ...h1[29], low: 3575 };
  h1[30] = { ...h1[30], low: 3570 };
  h1[31] = { ...h1[31], low: 3575 };
  h1[32] = { ...h1[32], low: 3578 };
  h1[33] = { ...h1[33], low: 3580 };

  // Second pivot low at bar 95 (right wing finishes at bar 98 -> confirmTime = start + 99*3600)
  h1[92] = { ...h1[92], low: 3578 };
  h1[93] = { ...h1[93], low: 3575 };
  h1[94] = { ...h1[94], low: 3572 };
  h1[95] = { ...h1[95], low: 3569.5 };
  h1[96] = { ...h1[96], low: 3572 };
  h1[97] = { ...h1[97], low: 3575 };
  h1[98] = { ...h1[98], low: 3579 };

  // Evaluating BEFORE bar 98 closes must NOT see pivot 95 (zero lookahead!)
  const earlyZones = extractDoubleTouchHtfZones({
    side: "SELL",
    entryPrice: 3586.0,
    atr: 4.0,
    h1Candles: h1,
    evalTimeSec: startSec + 98 * 3600,
  });
  assert.equal(earlyZones.length, 0);

  // Evaluating AFTER bar 98 closes sees BOTH touches cleanly
  const laterZones = extractDoubleTouchHtfZones({
    side: "SELL",
    entryPrice: 3586.0,
    atr: 4.0,
    h1Candles: h1,
    evalTimeSec: startSec + 99 * 3600,
  });
  assert.equal(laterZones.length, 1);

  // BUY front-run with minimum 1.3R clamp protection
  const buyClamp = applyDoubleTouchBarrierFrontRun({
    side: "BUY",
    entryPrice: 3600,
    slDistance: 8.0,
    rawTpDistance: 12.0,
    barrierDistances: [10.0], // 10 - 0.80 = 9.20, clamped up to 8.0 * 1.3 = 10.40
  });
  assert.equal(buyClamp.tpDistance, 10.4);
  assert.equal(buyClamp.snapped, true);
});

test("Elite Algo 13 Intraday 1.5R trailing helper locks profit without premature Fisher trailing", () => {
  assert.equal(isEliteAlgo13IntradayStrategy("Elite Algo 13 NR (Intraday 3R)"), true);
  assert.equal(isEliteAlgo13IntradayStrategy("ELITE_ALGO_13 (12m)"), true);
  assert.equal(isEliteAlgo13IntradayStrategy("Elite Algo 13 NR (Scalp)"), false);
  assert.equal(isEliteAlgo13IntradayStrategy("Fisher_m11 Transform (NR)"), false);

  // Below 1.5R -> null (do not trail yet)
  assert.equal(
    computeElite13ClosedTrailSl({
      side: "BUY",
      entryPrice: 3600,
      origSlDist: 6.0,
      currentStopLoss: 3594,
      closedRefPrice: 3608.5, // +1.42R < 1.5R
    }),
    null
  );

  // At 1.5R (+9.0 pts) -> trails 0.85R behind close -> 3609 - 5.10 = 3603.90 (+0.65R locked)
  assert.equal(
    computeElite13ClosedTrailSl({
      side: "BUY",
      entryPrice: 3600,
      origSlDist: 6.0,
      currentStopLoss: 3594,
      closedRefPrice: 3609.0,
    }),
    3603.9
  );

  // SELL side at 2.0R (-12.0 pts) -> trails 0.85R above close -> 3588 + 5.10 = 3593.10
  assert.equal(
    computeElite13ClosedTrailSl({
      side: "SELL",
      entryPrice: 3600,
      origSlDist: 6.0,
      currentStopLoss: 3606,
      closedRefPrice: 3588.0,
    }),
    3593.1
  );
});

test("Multi-timeframe AutoAnalysis and Pro tradePlan keep TP in front of support walls", () => {
  const bars = makeDowntrendWithSupport(300, 300);
  const multi = runGoldMultiTimeframeAnalysis(bars, "5m");
  assert.equal(multi.ready, true);
  assert.ok(multi.signal, `expected an aligned SELL setup, got waitReason=${multi.waitReason}`);
  const sig = multi.signal;
  assert.equal(sig.side, "SELL");
  const barrierSupports = [
    ...multi.current.levels,
    ...multi.higherTimeframes.flatMap((r) => r.levels ?? []),
  ]
    .filter((l) => l.kind === "support")
    .map((l) => l.price)
    .filter((p) => sig.entry - p >= sig.risk * 1.25 + 0.5);
  assert.ok(barrierSupports.length > 0, "expected a structural support barrier below SELL entry");
  const nearestBarrier = Math.max(...barrierSupports);
  assert.ok(
    sig.takeProfit >= nearestBarrier + 0.49,
    `expected TP (${sig.takeProfit}) to front-run support (${nearestBarrier})`
  );

  const pro = runGoldSuperAnalysis(bars, "5m");
  if (pro.signal?.tradePlan) {
    assert.equal(pro.signal.tradePlan.tp1, sig.takeProfit);
    assert.ok(pro.signal.tradePlan.tp2 < pro.signal.tradePlan.tp1);
  }
});
