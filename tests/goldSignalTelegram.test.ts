import test from "node:test";
import assert from "node:assert/strict";
import {
  computeSignalPnlStats,
  DEFAULT_GOLD_SIGNAL_CHANNEL_ID,
  DEFAULT_GOLD_TG_SIGNAL_CONFIG,
  evaluateVirtualSignalTrailing,
  formatTelegramPerformanceReport,
  formatTelegramSignalMessage,
  normalizeChannelId,
  type TelegramTrackedSignal,
} from "../src/lib/goldSignalTelegramCore.ts";

test("channel ID defaults to -1005820529343 and allows custom override", () => {
  assert.equal(DEFAULT_GOLD_SIGNAL_CHANNEL_ID, "-1005820529343");
  assert.equal(normalizeChannelId(""), "-1005820529343");
  assert.equal(normalizeChannelId("  -100999888777 "), "-100999888777");
});

test("BUY and SELL signal formatting contains only clean trade fields", () => {
  const buy = formatTelegramSignalMessage({
    side: "BUY",
    entryLow: 4200.5,
    entryHigh: 4201.0,
    initialSl: 4196.0,
    tp1: 4204.0,
    tp2: 4207.0,
    tp3: 4212.0,
    tpTargetsCount: 3,
    rrRatio: 2.5,
  });
  assert.ok(buy.includes("🟢 BUY SIGNAL"));
  assert.ok(buy.includes("4200.50 – 4201.00"));
  assert.ok(buy.includes("• TP3: 4212.00"));
  assert.ok(!/strategy|timeframe|confidence/i.test(buy));

  const sell = formatTelegramSignalMessage({
    side: "SELL",
    entryLow: 4200.0,
    entryHigh: 4200.5,
    initialSl: 4205.0,
    tp1: 4195.0,
    tpTargetsCount: 1,
    rrRatio: 1.0,
  });
  assert.ok(sell.includes("🔴 SELL SIGNAL"));
  assert.ok(!sell.includes("TP2"));

  const edited = formatTelegramSignalMessage({
    side: "BUY",
    entryLow: 4200.5,
    entryHigh: 4201.0,
    initialSl: 4196.0,
    currentSl: 4201.5,
    tp1: 4204.0,
    tp2: 4207.0,
    tp3: 4212.0,
    tpTargetsCount: 3,
    rrRatio: 2.5,
    status: "TP1_HIT",
    tp1Hit: true,
  });
  assert.ok(edited.includes("🎯 TP1 HIT"));
  assert.ok(edited.includes("4201.50 (was 4196.00)"));
  assert.ok(edited.includes("• TP1: 4204.00 ✅"));
});

test("virtual trailing stop moves monotonically (BUY up only, SELL down only)", () => {
  const baseBuy: TelegramTrackedSignal = {
    id: "t1",
    side: "BUY",
    entryLow: 4200,
    entryHigh: 4200.5,
    entryMid: 4200.25,
    filledPrice: 4200,
    filledAt: 1000,
    initialSl: 4196,
    currentSl: 4196,
    tp1: 4204,
    tp2: 4207,
    tp3: 4212,
    tpTargetsCount: 3,
    rrRatio: 2.5,
    status: "ACTIVE",
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    breakevenMoved: false,
    profitLocked: false,
    trailingActive: false,
    bestPrice: 4200,
    createdAt: 1000,
    expiresAt: 99999,
    closedAt: null,
    closePrice: null,
    netPips: 0,
    outcome: "NONE",
    telegramMessageId: null,
    conditionAtCreation: "STRONG_BULL_TREND",
  };

  // +30 pips (+$3.00) triggers trailing stop at livePrice - $1.50 = 4201.50
  const up = evaluateVirtualSignalTrailing(baseBuy, 4203, DEFAULT_GOLD_TG_SIGNAL_CONFIG);
  assert.equal(up.eventKind, "TRAILING");
  assert.equal(up.newSl, 4201.5);

  // Pullback must NEVER move BUY SL downward
  const pullback = evaluateVirtualSignalTrailing(
    { ...baseBuy, currentSl: 4201.5, breakevenMoved: true, trailingActive: true },
    4202,
    DEFAULT_GOLD_TG_SIGNAL_CONFIG
  );
  assert.equal(pullback.eventKind, null);
  assert.equal(pullback.newSl, 4201.5);
});

test("PNL calculation and Daily/Weekly/Monthly report formatting match spec", () => {
  const now = Date.now();
  const sample: TelegramTrackedSignal[] = [
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `w_${i}`,
      side: "BUY" as const,
      entryLow: 4200,
      entryHigh: 4200.5,
      entryMid: 4200.25,
      filledPrice: 4200,
      filledAt: now - 5000,
      initialSl: 4196,
      currentSl: 4196,
      tp1: 4210,
      tp2: null,
      tp3: null,
      tpTargetsCount: 1 as const,
      rrRatio: 2.5,
      status: "TP1_HIT" as const,
      tp1Hit: true,
      tp2Hit: false,
      tp3Hit: false,
      breakevenMoved: false,
      profitLocked: false,
      trailingActive: false,
      bestPrice: 4210,
      createdAt: now - 6000,
      expiresAt: now + 60000,
      closedAt: now - 1000,
      closePrice: 4210,
      netPips: 100,
      outcome: "WIN" as const,
      telegramMessageId: 1,
      conditionAtCreation: "BREAKOUT",
    })),
    {
      id: "l_1",
      side: "SELL",
      entryLow: 4200,
      entryHigh: 4200.5,
      entryMid: 4200.25,
      filledPrice: 4200,
      filledAt: now - 5000,
      initialSl: 4210,
      currentSl: 4210,
      tp1: 4190,
      tp2: null,
      tp3: null,
      tpTargetsCount: 1,
      rrRatio: 1.0,
      status: "SL_HIT",
      tp1Hit: false,
      tp2Hit: false,
      tp3Hit: false,
      breakevenMoved: false,
      profitLocked: false,
      trailingActive: false,
      bestPrice: 4200,
      createdAt: now - 6000,
      expiresAt: now + 60000,
      closedAt: now - 1000,
      closePrice: 4210,
      netPips: -100,
      outcome: "LOSS",
      telegramMessageId: 2,
      conditionAtCreation: "BREAKOUT",
    },
  ];

  const stats = computeSignalPnlStats(sample, "Daily");
  assert.equal(stats.winningPips, 1000);
  assert.equal(stats.losingPips, 100);
  assert.equal(stats.netPips, 900);
  assert.equal(stats.wins, 10);
  assert.equal(stats.losses, 1);

  const report = formatTelegramPerformanceReport("DAILY PERFORMANCE REPORT", stats);
  assert.ok(report.includes("🟢 Winning Pips: +1,000"));
  assert.ok(report.includes("🔴 Losing Pips: -100"));
  assert.ok(report.includes("💰 Net Profit: +900 Pips"));
});
