import test from "node:test";
import assert from "node:assert/strict";
import {
  checkNextMilestonePct,
  computeOrderedTpLevels,
  computeSignalPnlStats,
  computeVirtualSignalPnlUsd,
  computeWeightedSignalPips,
  DEFAULT_GOLD_SIGNAL_CHANNEL_ID,
  DEFAULT_GOLD_TG_SIGNAL_CONFIG,
  evaluateVirtualSignalTrailing,
  formatTelegramPerformanceReport,
  formatTelegramSignalMessage,
  formatTodaySummaryBlock,
  normalizeChannelId,
  type TelegramTrackedSignal,
} from "../src/lib/goldSignalTelegramCore.ts";
import {
  renderSignalEntryChartPng,
  renderSignalResultChartPng,
  renderSummaryWrapCardPng,
} from "../src/lib/goldSignalChartCard.ts";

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
  assert.ok(buy.includes("🟢 BUY SIGNAL • XAU/USD"));
  assert.ok(buy.includes("4200.50 – 4201.00"));
  assert.ok(buy.includes("TP1: 4204.00"));
  assert.ok(buy.includes("TP2: 4207.00"));
  assert.ok(buy.includes("TP3: 4212.00"));
  assert.ok(buy.includes("Risk/Reward: 1:2.5"));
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
  assert.ok(edited.includes("🎯 TP1 Successfully Reached"));
  assert.ok(edited.includes("4201.50 (was 4196.00)"));
  assert.ok(edited.includes("TP1: 4204.00") && edited.includes("✅"));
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

  // Trailing is opt-in (default OFF); enable it for this check.
  const trailCfg = { ...DEFAULT_GOLD_TG_SIGNAL_CONFIG, trailingEnabled: true };
  // +60 pips (+$6.00 = 1.5R on $4 SL) triggers trailing stop at livePrice - $2.50 = 4203.50
  const up = evaluateVirtualSignalTrailing(baseBuy, 4206, trailCfg);
  assert.equal(up.eventKind, "TRAILING");
  assert.equal(up.newSl, 4203.5);

  // Pullback must NEVER move BUY SL downward
  const pullback = evaluateVirtualSignalTrailing(
    { ...baseBuy, currentSl: 4203.5, breakevenMoved: true, trailingActive: true },
    4204,
    trailCfg
  );
  assert.equal(pullback.eventKind, null);
  assert.equal(pullback.newSl, 4203.5);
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
  assert.ok(report.includes("🟢 Winning Pips: +1,000 Pips"));
  assert.ok(report.includes("🔴 Losing Pips: -100 Pips"));
  assert.ok(report.includes("💰 Net Result: +900 Pips"));
  assert.ok(report.includes("✅ Wins: 10  |  ❌ Losses: 1  |  ⚖️ BE: 0"));
  assert.ok(report.includes("🎯 TP Hits: TP1 10 · TP2 0 · TP3 0"));
  assert.ok(report.includes("📈 Win Rate: 90.9%"));
  // The no-trail comparison is only printed when trailing changed the result.
  assert.ok(!report.includes("Raw (No-Trail)"));

  const todaySummary = formatTodaySummaryBlock(sample, now);
  assert.ok(todaySummary.includes("📊 Today's Summary"));
  assert.ok(todaySummary.includes("Trades: 11  |  ✅ 10W · ❌ 1L"));
  assert.ok(todaySummary.includes("Won: +1000.0 pips  |  Lost: -100.0 pips"));
  assert.ok(todaySummary.includes("Net: +900.0 pips"));
});

test("structure-based trailing places SELL SL above broken support-turned-resistance", () => {
  const sellSig: TelegramTrackedSignal = {
    id: "s_sr",
    side: "SELL",
    entryLow: 4200,
    entryHigh: 4200.5,
    entryMid: 4200,
    filledPrice: 4200,
    filledAt: 1000,
    initialSl: 4203,
    currentSl: 4203,
    tp1: 4192,
    tp2: 4188,
    tp3: 4184,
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
    conditionAtCreation: "STRONG_BEAR_TREND",
  };
  // Build 15 closed candles with a clear swing low (broken support) at 4197.00
  const candles = Array.from({ length: 16 }, (_, idx) => {
    if (idx === 6) return { high: 4198.5, low: 4197.0, close: 4197.8 };
    if (idx < 6) return { high: 4200.5, low: 4198.2, close: 4199.0 };
    if (idx < 12) return { high: 4199.2, low: 4197.6, close: 4198.4 };
    return { high: 4196.5, low: 4194.8, close: 4195.2 };
  });
  const res = evaluateVirtualSignalTrailing(
    sellSig,
    4195.0,
    { ...DEFAULT_GOLD_TG_SIGNAL_CONFIG, trailingEnabled: true },
    {
      candles,
      atr: 2.0,
    }
  );
  assert.equal(res.eventKind, "TRAILING");
  // Broken support 4197.00 + buffer (max(0.5, 2.0*0.28)=0.56) = 4197.56
  assert.equal(res.newSl, 4197.56);
});

test("pro automation flags match defaults and virtual balance/partial TP/PNG cards work", () => {
  // Partial-TP accounting is on; the optional posting extras stay off until enabled.
  assert.equal(DEFAULT_GOLD_TG_SIGNAL_CONFIG.partialTpAccountingEnabled, true);
  assert.equal(DEFAULT_GOLD_TG_SIGNAL_CONFIG.autoPinActiveSignal, false);
  assert.equal(DEFAULT_GOLD_TG_SIGNAL_CONFIG.milestoneAlertsEnabled, false);
  assert.equal(DEFAULT_GOLD_TG_SIGNAL_CONFIG.autoWrapCardEnabled, false);

  const sig: TelegramTrackedSignal = {
    id: "tgs_card_1",
    side: "BUY",
    entryLow: 3650,
    entryHigh: 3650.5,
    entryMid: 3650.25,
    filledPrice: 3650,
    filledAt: Date.now() - 600_000,
    initialSl: 3645,
    currentSl: 3650.15,
    tp1: 3655,
    tp2: 3660,
    tp3: 3665,
    tpTargetsCount: 3,
    rrRatio: 3.0,
    status: "TP1_HIT",
    tp1Hit: true,
    tp2Hit: false,
    tp3Hit: false,
    breakevenMoved: true,
    profitLocked: false,
    trailingActive: false,
    bestPrice: 3656,
    createdAt: Date.now() - 700_000,
    expiresAt: Date.now() + 3000_000,
    closedAt: null,
    closePrice: null,
    netPips: 0,
    outcome: "NONE",
    telegramMessageId: null,
    conditionAtCreation: "TREND",
  };

  // Partial TP split: 40% @ TP1 (+50 pips) + 60% @ BE (3650.15 = +1.5 pips) = 20.9 pips
  const splitPips = computeWeightedSignalPips(sig, 3650.15, 0.1, true);
  assert.equal(splitPips, 20.9);
  const fullPips = computeWeightedSignalPips(sig, 3650.15, 0.1, false);
  assert.equal(fullPips, 1.5);

  // Risk 1% of $1,000 ($10) with 50-pip SL and +100-pip win -> +$20.00
  const pnlUsd = computeVirtualSignalPnlUsd(sig, 100, 1000, {
    sizingMode: "RISK_PCT",
    riskPctPerSignal: 1.0,
    fixedLotSize: 0.01,
    pipSize: 0.1,
  });
  assert.equal(pnlUsd, 20);
  assert.equal(checkNextMilestonePct(1000, 1260, 10), 25);

  const candles = Array.from({ length: 20 }, (_, i) => ({
    open: 3648 + i * 0.3,
    high: 3649.5 + i * 0.3,
    low: 3647.5 + i * 0.3,
    close: 3648.5 + i * 0.3,
  }));
  const entryPng = renderSignalEntryChartPng({ signal: sig, candles });
  const resultPng = renderSignalResultChartPng({
    signal: sig,
    candles,
    exitPrice: 3655,
    netPips: 50,
    netUsd: 10,
    reasonLabel: "TP1 HIT",
  });
  const stats = computeSignalPnlStats([
    { ...sig, status: "TP3_HIT", outcome: "WIN", netPips: 150, closedAt: Date.now() },
  ], "Daily");
  const wrapPng = renderSummaryWrapCardPng({
    title: "DAILY WRAP",
    stats,
    initialBalanceUsd: 1000,
    currentBalanceUsd: 1030,
  });

  const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(entryPng.subarray(0, 8).equals(pngMagic), true);
  assert.equal(resultPng.subarray(0, 8).equals(pngMagic), true);
  assert.equal(wrapPng.subarray(0, 8).equals(pngMagic), true);
});

test("computeOrderedTpLevels enforces >= 10 pips on TP1 and strict TP1/TP2/TP3 spacing", () => {
  // Reproduces exact live issue: SELL @ 3708.57 with candidateTp1 = 3708.43 (1.4 pips)
  const sellRes = computeOrderedTpLevels({
    side: "SELL",
    entryMid: 3708.57,
    slDist: 10.81,
    entryZoneDistance: 0.5,
    pipSize: 0.1,
    tpTargetsCount: 3,
    tp1Rr: 1.0,
    tp2Rr: 1.8,
    tp3Rr: 2.5,
    candidateTp1: 3708.43,
    candidateTp2: 3704.64,
    candidateTp3: 3693.48,
    useCandidateLevels: true,
    minTp1Pips: 10,
  });

  // TP1 must be at least 10 pips ($1.00) below entryMid, and strictly ordered TP1 > TP2 > TP3
  assert.equal(3708.57 - sellRes.tp1 >= 1.0, true);
  assert.equal(sellRes.tp2 !== null && sellRes.tp1 - sellRes.tp2 >= 1.0, true);
  assert.equal(sellRes.tp3 !== null && sellRes.tp2 !== null && sellRes.tp2 - sellRes.tp3 >= 1.0, true);
});
