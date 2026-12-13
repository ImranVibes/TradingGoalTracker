import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GOLD_GUARDS, evaluateGoldGuards, inRolloverWindow } from "../src/lib/goldGuards.ts";
import {
  clampSlDistanceInsideLiquidation,
  consolidateBinanceGoldPositions,
  evaluateDirectionalExposure,
  evaluateLiveCircuitBreaker,
} from "../src/lib/goldRiskGuards.ts";
import { checkPostCloseReentry } from "../src/lib/goldReentryGuard.ts";

describe("Gold Trading Bug-Fix Regressions", () => {
  it("inRolloverWindow covers both 00:00 UTC and UTC+2/+3 broker midnight (21:00/22:00 UTC)", () => {
    assert.equal(inRolloverWindow(new Date("2026-12-07T21:02:00Z"), 10), true);
    assert.equal(inRolloverWindow(new Date("2026-12-07T22:02:00Z"), 10), true);
    assert.equal(inRolloverWindow(new Date("2026-12-07T00:02:00Z"), 10), true);
    assert.equal(inRolloverWindow(new Date("2026-12-07T14:00:00Z"), 10), false);
  });

  it("evaluateGoldGuards blocks NaN lots and fail-closes on null spread when requireBrokerFeed is true", () => {
    const nanVerdict = evaluateGoldGuards(
      {
        now: new Date("2026-12-07T10:00:00Z"),
        spreadUsd: 0.3,
        quoteAgeSec: 1,
        feedSource: "EXNESS_API",
        openPositions: [],
        newLots: Number.NaN,
        entryPrice: 2650,
        stopLossPrice: 2645,
      },
      DEFAULT_GOLD_GUARDS
    );
    assert.equal(nanVerdict.allowed, false);

    const nullSpreadVerdict = evaluateGoldGuards(
      {
        now: new Date("2026-12-07T10:00:00Z"),
        spreadUsd: null,
        quoteAgeSec: null,
        feedSource: "EXNESS_API",
        openPositions: [],
        newLots: 0.01,
        entryPrice: 2650,
        stopLossPrice: 2645,
      },
      DEFAULT_GOLD_GUARDS
    );
    assert.equal(nullSpreadVerdict.allowed, false);
    assert.match(nullSpreadVerdict.blockers.join(" "), /fail-closed/i);
  });

  it("evaluateLiveCircuitBreaker still enforces maxDrawdownPct when maxDailyLossPct is 100", () => {
    const res = evaluateLiveCircuitBreaker({
      equity: 80,
      balance: 100,
      dailyPnl: 0,
      consecutiveLosses: 0,
      maxDailyLossPct: 100,
      maxDrawdownPct: 15,
    });
    assert.equal(res.blocked, true);
    assert.match(res.reason || "", /drawdown/i);
  });

  it("clampSlDistanceInsideLiquidation does not force $1.50 floor past high-leverage liquidation", () => {
    const res = clampSlDistanceInsideLiquidation({
      entryPrice: 200,
      slDistance: 5,
      leverage: 100,
      marginType: "ISOLATED",
    });
    assert.equal(res.clamped, true);
    assert.ok(res.slDistance <= 0.8);
  });

  it("consolidateBinanceGoldPositions closes breakeven trades (realizedPnl === 0) instead of opening", () => {
    const closed = consolidateBinanceGoldPositions([
      {
        id: 1,
        orderId: 1,
        symbol: "XAUUSDT",
        side: "BUY",
        positionSide: "LONG",
        qty: "0.02",
        price: "2650",
        commission: "0.05",
        realizedPnl: "0",
        time: 1000,
      },
      {
        id: 2,
        orderId: 2,
        symbol: "XAUUSDT",
        side: "SELL",
        positionSide: "LONG",
        qty: "0.02",
        price: "2650",
        commission: "0.05",
        realizedPnl: "0",
        time: 2000,
      },
    ]);
    assert.equal(closed.length, 1);
    assert.equal(closed[0].lots, 0.02);
  });

  it("evaluateDirectionalExposure and checkPostCloseReentry block NaN inputs", () => {
    const exp = evaluateDirectionalExposure({
      openPositions: [],
      newSide: "BUY",
      newPrice: Number.NaN,
      atr: 3,
      maxOpenPositions: 2,
    });
    assert.equal(exp.blocked, true);

    const reentry = checkPostCloseReentry(null, "BUY", Number.NaN, 3, Date.now(), 10);
    assert.equal(reentry.blocked, true);
  });
});
