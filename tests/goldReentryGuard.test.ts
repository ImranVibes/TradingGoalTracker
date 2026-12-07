import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkPostCloseReentry,
  MIN_POST_CLOSE_LOCKOUT_MS,
} from "../src/lib/goldReentryGuard.ts";

const now = Date.UTC(2026, 0, 15, 12, 0, 0);

describe("Post-close re-entry guard", () => {
  it("blocks the same side immediately after a TP, even at the exit price", () => {
    const last = { side: "SELL" as const, exitPrice: 3700, closedAt: now - 60_000, reason: "TP" };
    const res = checkPostCloseReentry(last, "SELL", 3700, 10, now, 3);
    assert.equal(res.blocked, true);
    assert.match(res.reason, /Post-TP lockout/);
  });

  it("allows the opposite side immediately (only same-side re-entries are the bug)", () => {
    const last = { side: "SELL" as const, exitPrice: 3700, closedAt: now - 60_000, reason: "TP" };
    assert.equal(checkPostCloseReentry(last, "BUY", 3700, 10, now, 3).blocked, false);
  });

  it("still blocks after the time lockout if price has not escaped the exit zone", () => {
    const last = { side: "SELL" as const, exitPrice: 3700, closedAt: now - MIN_POST_CLOSE_LOCKOUT_MS - 60_000, reason: "TP" };
    const res = checkPostCloseReentry(last, "SELL", 3701, 10, now, 3);
    assert.equal(res.blocked, true);
    assert.match(res.reason, /Still inside post-TP exit zone/);
  });

  it("allows the same side after the lockout once price is 0.8 ATR away from the exit", () => {
    const last = { side: "SELL" as const, exitPrice: 3700, closedAt: now - MIN_POST_CLOSE_LOCKOUT_MS - 60_000, reason: "TP" };
    assert.equal(checkPostCloseReentry(last, "SELL", 3708, 10, now, 3).blocked, false);
  });

  it("mirrors the escape direction for a BUY that took profit at resistance", () => {
    const last = { side: "BUY" as const, exitPrice: 4000, closedAt: now - MIN_POST_CLOSE_LOCKOUT_MS - 60_000, reason: "TP" };
    assert.equal(checkPostCloseReentry(last, "BUY", 3994, 10, now, 3).blocked, true);
    assert.equal(checkPostCloseReentry(last, "BUY", 3990, 10, now, 3).blocked, false);
  });

  it("honours a configured cooldown longer than the 12 minute floor", () => {
    const last = { side: "SELL" as const, exitPrice: 3700, closedAt: now - 13 * 60_000, reason: "SL" };
    const res = checkPostCloseReentry(last, "SELL", 3710, 10, now, 30);
    assert.equal(res.blocked, true);
    assert.match(res.reason, /Post-SL lockout/);
  });

  it("does nothing without a recorded close", () => {
    assert.equal(checkPostCloseReentry(null, "SELL", 3700, 10, now, 3).blocked, false);
  });
});
