import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBinaryAccountMetrics,
  openLocalBinaryContract,
  settleLocalBinaryContracts,
  type LocalBinaryDemoState,
} from "../src/lib/binaryDemoMath.ts";

function makeDemoState(balance = 10000): LocalBinaryDemoState {
  return {
    startingBalance: balance,
    balance,
    currency: "USD",
    openContracts: [],
    closedTrades: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  };
}

describe("Local Binary Demo Account", () => {
  it("opens and settles a winning CALL contract", () => {
    const state = makeDemoState(1000);
    const openTime = 1700000000000;

    const opened = openLocalBinaryContract(state, {
      symbol: "R_100",
      direction: "CALL",
      stakeUsd: 100,
      durationMinutes: 2,
      entrySpot: 2500.5,
      strategy: "SNAPBACK_REVERSAL",
      confidence: 80,
      reasons: ["Test CALL"],
      payoutPct: 90,
      nowMs: openTime,
    });

    assert.equal(opened.ok, true);
    assert.equal(state.balance, 900);
    assert.equal(state.openContracts.length, 1);

    // Before expiry: should remain open
    const early = settleLocalBinaryContracts(state, { R_100: 2505.0 }, openTime + 60_000);
    assert.equal(early.length, 0);
    assert.equal(state.openContracts.length, 1);

    // At expiry with higher spot: should WIN $190 ($90 net profit)
    const settled = settleLocalBinaryContracts(state, { R_100: 2505.0 }, openTime + 120_000);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].result, "WIN");
    assert.equal(settled[0].netPnlUsd, 90);
    assert.equal(state.balance, 1090);
    assert.equal(state.openContracts.length, 0);
    assert.equal(state.closedTrades.length, 1);
  });

  it("settles a losing PUT contract and updates win-rate metrics", () => {
    const state = makeDemoState(1000);
    const openTime = 1700000000000;

    openLocalBinaryContract(state, {
      symbol: "R_75",
      direction: "PUT",
      stakeUsd: 50,
      durationMinutes: 1,
      entrySpot: 1000,
      strategy: "MOMENTUM_SURGE",
      confidence: 75,
      reasons: ["Test PUT"],
      payoutPct: 90,
      nowMs: openTime,
    });

    const settled = settleLocalBinaryContracts(state, { R_75: 1005 }, openTime + 60_000);
    assert.equal(settled.length, 1);
    assert.equal(settled[0].result, "LOSS");
    assert.equal(settled[0].netPnlUsd, -50);
    assert.equal(state.balance, 950);

    const metrics = computeBinaryAccountMetrics(
      state.balance,
      state.startingBalance,
      state.openContracts,
      state.closedTrades,
      openTime + 60_000
    );
    assert.equal(metrics.wins, 0);
    assert.equal(metrics.losses, 1);
    assert.equal(metrics.winRatePct, 0);
    assert.equal(metrics.consecutiveLosses, 1);
    assert.equal(metrics.todayNetPnl, -50);
  });

  it("rejects stake exceeding balance", () => {
    const state = makeDemoState(50);
    const opened = openLocalBinaryContract(state, {
      symbol: "R_100",
      direction: "CALL",
      stakeUsd: 100,
      durationMinutes: 1,
      entrySpot: 2500,
      strategy: "MANUAL",
      confidence: 100,
      reasons: ["Too big"],
    });
    assert.equal(opened.ok, false);
    assert.equal(state.balance, 50);
  });
});
