import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clampSlDistanceInsideLiquidation,
  detectBinancePartialTpTriggered,
  evaluateDirectionalExposure,
  evaluateLiveCircuitBreaker,
} from "../src/lib/goldRiskGuards.ts";

describe("Live Circuit Breaker", () => {
  it("allows trading when within daily loss, drawdown, and streak caps", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 99,
      balance: 100,
      dailyPnl: -1.5,
      consecutiveLosses: 1,
      maxDailyLossPct: 5,
      maxDrawdownPct: 15,
      maxConsecutiveLosses: 4,
    });
    assert.equal(res.blocked, false);
  });

  it("blocks when daily loss exceeds maxDailyLossPct", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 94,
      balance: 100,
      dailyPnl: -5.2,
      consecutiveLosses: 2,
      maxDailyLossPct: 5,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /daily loss limit/i);
  });

  it("does not block when maxDailyLossPct is 100 (disabled) even after a large realized loss", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 8.55,
      balance: 8.55,
      dailyPnl: -11.45,
      consecutiveLosses: 1,
      maxDailyLossPct: 100,
    });
    assert.equal(res.blocked, false);
  });

  it("blocks when floating drawdown reaches maxDrawdownPct", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 84,
      balance: 100,
      dailyPnl: 0,
      consecutiveLosses: 0,
      maxDailyLossPct: 20,
      maxDrawdownPct: 15,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /drawdown/i);
  });

  it("blocks when consecutive losses reach cap", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 98,
      balance: 100,
      dailyPnl: -1,
      consecutiveLosses: 4,
      maxDailyLossPct: 10,
      maxConsecutiveLosses: 4,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /consecutive loss/i);
  });
});

describe("Directional Net-Exposure Cap", () => {
  it("blocks stacking same-direction trades when cap is reached", () => {
    const res = evaluateDirectionalExposure({
      openPositions: [{ side: "BUY", entryPrice: 2650, lots: 0.01 }],
      newSide: "BUY",
      newPrice: 2665,
      atr: 3,
      maxOpenPositions: 2,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /Directional exposure cap/i);
  });

  it("blocks same-direction cluster within 1.2x ATR even if maxSameSide is 2", () => {
    const res = evaluateDirectionalExposure({
      openPositions: [{ side: "SELL", entryPrice: 2650, lots: 0.01 }],
      newSide: "SELL",
      newPrice: 2652,
      atr: 4,
      maxOpenPositions: 4,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /cluster guard/i);
  });

  it("allows opposite-direction trade when blockOppositeSide is false and blocks when true", () => {
    const allowed = evaluateDirectionalExposure({
      openPositions: [{ side: "BUY", entryPrice: 2650, lots: 0.01 }],
      newSide: "SELL",
      newPrice: 2651,
      atr: 3,
      maxOpenPositions: 2,
      blockOppositeSide: false,
    });
    assert.equal(allowed.blocked, false);

    const blocked = evaluateDirectionalExposure({
      openPositions: [{ side: "BUY", entryPrice: 2650, lots: 0.01 }],
      newSide: "SELL",
      newPrice: 2651,
      atr: 3,
      maxOpenPositions: 2,
      blockOppositeSide: true,
    });
    assert.equal(blocked.blocked, true);
    assert.match(blocked.reason || "", /Hedge guard/i);
  });
});

describe("Binance Partial-TP Immediate Breakeven Detector", () => {
  it("triggers when position size shrinks after TP1 fill and SL is still below entry (BUY)", () => {
    const hit = detectBinancePartialTpTriggered({
      prevQty: 0.01,
      currentQty: 0.007,
      prevTpOrdersCount: 3,
      currentTpOrdersCount: 2,
      entryPrice: 2650,
      currentStopLoss: 2642,
      side: "BUY",
    });
    assert.equal(hit, true);
  });

  it("does not re-trigger if SL is already moved into profit", () => {
    const hit = detectBinancePartialTpTriggered({
      prevQty: 0.01,
      currentQty: 0.007,
      prevTpOrdersCount: 3,
      currentTpOrdersCount: 2,
      entryPrice: 2650,
      currentStopLoss: 2651,
      side: "BUY",
    });
    assert.equal(hit, false);
  });

  it("does not trigger when neither qty nor TP count changed", () => {
    const hit = detectBinancePartialTpTriggered({
      prevQty: 0.01,
      currentQty: 0.01,
      prevTpOrdersCount: 3,
      currentTpOrdersCount: 3,
      entryPrice: 2650,
      currentStopLoss: 2642,
      side: "BUY",
    });
    assert.equal(hit, false);
  });
});

describe("Liquidation-Safe SL Clamp", () => {
  it("clamps SL inside isolated liquidation distance at 100x leverage", () => {
    const res = clampSlDistanceInsideLiquidation({
      entryPrice: 3691,
      slDistance: 20.5,
      leverage: 100,
      marginType: "ISOLATED",
    });
    assert.equal(res.clamped, true);
    assert.ok(res.slDistance < 16, `expected SL < $16, got $${res.slDistance}`);
  });
});
