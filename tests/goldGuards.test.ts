import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GOLD_GUARDS, evaluateGoldGuards, inRolloverWindow } from "../src/lib/goldGuards.ts";
import { reconcileBrokerPositions } from "../src/lib/goldReconcile.ts";

const lst = (o: Record<string, unknown>) => ({ ...DEFAULT_GOLD_GUARDS, ...o }) as typeof DEFAULT_GOLD_GUARDS;
const base = {
  now: new Date("2026-12-07T10:00:00Z"),
  spreadUsd: 0.3,
  quoteAgeSec: 1,
  feedSource: "MT5_BROKER" as const,
  openPositions: [] as Array<{ lots: number; entryPrice: number; side: string }>,
  // 1 lot of gold is 100oz, so a sane demo trade is 0.01 lots (~$370 notional).
  newLots: 0.001,
  entryPrice: 3700,
  stopLossPrice: 3690,
};

test("a clean setup passes every guard", () => {
  const v = evaluateGoldGuards(base, lst({}));
  assert.equal(v.allowed, true);
  assert.deepEqual(v.blockers, []);
});

test("wide spread blocks the entry", () => {
  const v = evaluateGoldGuards({ ...base, spreadUsd: 2.5 }, lst({ maxSpreadUsd: 0.9 }));
  assert.equal(v.allowed, false);
  assert.match(v.blockers.join(" "), /Spread/);
});

test("exchange proxy feed blocks entry when broker feed is required", () => {
  const v = evaluateGoldGuards({ ...base, feedSource: "BINANCE_XAUUSDT" }, lst({}));
  assert.equal(v.allowed, false);
  assert.match(v.blockers.join(" "), /exchange proxy/i);
});

test("position and exposure caps both bite", () => {
  const held = [{ lots: 1, entryPrice: 3700, side: "BUY" }];
  const v = evaluateGoldGuards(
    { ...base, openPositions: held },
    lst({ maxOpenPositions: 1, maxExposureUsd: 1000 })
  );
  assert.equal(v.allowed, false);
  assert.match(v.blockers.join(" "), /Already holding/);
  assert.match(v.blockers.join(" "), /Exposure/);
});

test("risk cap and a missing stop both block", () => {
  const v = evaluateGoldGuards({ ...base, newLots: 0.05 }, lst({ maxRiskPerTradeUsd: 5 }));
  assert.equal(v.allowed, false);
  assert.match(v.blockers.join(" "), /risks \$/);

  const noStop = evaluateGoldGuards({ ...base, stopLossPrice: base.entryPrice }, lst({}));
  assert.equal(noStop.allowed, false);
  assert.match(noStop.blockers.join(" "), /stop-loss/);
});

test("asian session can be switched off", () => {
  const asian = { ...base, now: new Date("2026-12-07T03:00:00Z") };
  // Default now lives in one place (DEFAULT_GOLD_GUARDS) and allows the Asian session.
  assert.equal(evaluateGoldGuards(asian, lst({})).allowed, true);
  assert.equal(
    evaluateGoldGuards(asian, lst({ session: { ...DEFAULT_GOLD_GUARDS.session, allowAsian: false } })).allowed,
    false
  );
});

test("rollover window is recognised at the day boundary", () => {
  assert.equal(inRolloverWindow(new Date("2026-12-07T00:02:00Z"), 5), true);
  assert.equal(inRolloverWindow(new Date("2026-12-07T23:58:00Z"), 5), true);
  assert.equal(inRolloverWindow(new Date("2026-12-07T10:00:00Z"), 5), false);
});

test("reconciliation adopts orphans and closes ghosts", () => {
  const res = reconcileBrokerPositions(
    [
      { id: "1", side: "BUY", entryPrice: 3700 },
      { id: "2", side: "SELL", entryPrice: 3710 },
    ],
    [{ positionId: 99, symbol: "XAUUSD", side: "SELL", lots: 0.01, entryPrice: 3720, stopLoss: null, takeProfit: null, unrealizedPnl: 0 }]
  );
  assert.equal(res.changed, true);
  assert.equal(res.adopted.length, 1);
  assert.equal(res.adopted[0].positionId, 99);
  assert.equal(res.closed.length, 2);
});

test("reconciliation is a no-op when broker and bot agree", () => {
  const res = reconcileBrokerPositions(
    [{ id: "99", side: "SELL", entryPrice: 3720 }],
    [{ positionId: 99, symbol: "XAUUSD", side: "SELL", lots: 0.01, entryPrice: 3720, stopLoss: null, takeProfit: null, unrealizedPnl: 0 }]
  );
  assert.equal(res.changed, false);
});