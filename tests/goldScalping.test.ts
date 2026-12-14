import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFeeAwareScalpLevels,
  computeSmartMaxSlDist,
  DEFAULT_SCALP_SETTINGS,
  detectBrokerCommissionPer001Lot,
  evaluateScalpingStrategies,
  isDailyRolloverWindow,
} from "../src/lib/goldScalping.ts";

test("computeFeeAwareScalpLevels ensures BE+ covers commission + spread + extra profit", () => {
  const res = computeFeeAwareScalpLevels({
    side: "BUY",
    entryPrice: 3710.0,
    lots: 0.01,
    spreadUsd: 0.25,
    commissionPer001Lot: 0.2,
    beExtraProfitUsd: 0.15,
    pipSize: 0.1,
  });
  // $0.20 comm + $0.25 spread = $0.45 round-trip + $0.15 extra = $0.60 -> +$0.60 on 0.01 lot
  assert.equal(res.roundTripCostUsd, 0.45);
  assert.equal(res.netPositiveBePrice, 3710.6);
  assert.equal(res.minTp1Price >= 3711.0, true);
});

test("computeSmartMaxSlDist caps SL risk on $20-$50 accounts", () => {
  const smallAccDist = computeSmartMaxSlDist({
    equityUsd: 30,
    lots: 0.01,
    configuredMaxSlUsd: 5.0,
    spreadUsd: 0.25,
    isScalp: false,
  });
  // 12% of $30 = $3.60 -> $3.60 price distance on 0.01 lot
  assert.equal(smallAccDist, 3.6);
});

test("isDailyRolloverWindow blocks 5 PM EST spread blowout and detectBrokerCommissionPer001Lot detects fee", () => {
  assert.equal(isDailyRolloverWindow(new Date("2026-12-11T22:00:00Z")), true);
  assert.equal(isDailyRolloverWindow(new Date("2026-12-11T14:00:00Z")), false);

  const comm = detectBrokerCommissionPer001Lot([
    { lots: 0.01, commission: -0.22 },
    { lots: 0.02, fee: -0.4 },
  ]);
  assert.equal(comm, 0.21);
});

test("evaluateScalpingStrategies triggers BB+RSI snapback in Asian chop and blocks during wide spread", () => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: 1700000000 + i * 60,
    open: 3710,
    high: 3710.8,
    low: 3709.2,
    close: 3710,
    volume: 100,
  }));
  // Sharp dip below lower BB + bullish snapback candle
  for (let i = 52; i < 59; i++) {
    candles[i] = {
      time: 1700000000 + i * 60,
      open: 3710 - (i - 51) * 0.6,
      high: 3710.2 - (i - 51) * 0.6,
      low: 3709.4 - (i - 51) * 0.6,
      close: 3709.5 - (i - 51) * 0.6,
      volume: 140,
    };
  }
  candles[59] = {
    time: 1700000000 + 59 * 60,
    open: 3704.8,
    high: 3706.5,
    low: 3704.5,
    close: 3706.2,
    volume: 200,
  };

  const signals = evaluateScalpingStrategies({
    candles,
    atr: 1.5,
    adx: 18,
    vwap: 3706.0,
    session: "ASIAN",
    scalpSettings: DEFAULT_SCALP_SETTINGS,
    equityUsd: 40,
    spreadUsd: 0.25,
    now: new Date("2026-12-11T03:00:00Z"),
  });
  assert.equal(signals.length > 0, true);

  const blockedWideSpread = evaluateScalpingStrategies({
    candles,
    atr: 1.5,
    adx: 18,
    vwap: 3706.0,
    session: "ASIAN",
    scalpSettings: DEFAULT_SCALP_SETTINGS,
    equityUsd: 40,
    spreadUsd: 0.9,
    now: new Date("2026-12-11T03:00:00Z"),
  });
  assert.equal(blockedWideSpread.length, 0);
});

test("DEFAULT_SCALP_SETTINGS selects only 5-yr verified timeframes and strategies", () => {
  assert.deepEqual(DEFAULT_SCALP_SETTINGS.timeframes, ["1m", "3m", "5m"]);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_SILVER_BULLET_NY"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_M15_IB_BREAK"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_DOUBLE_IB_BREAK"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_H1_M15_CONFLUENCE"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_LONDON_FIX_REV"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_BB_RSI_SNAPBACK"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_STOCH_PULLBACK"), true);
  assert.equal(DEFAULT_SCALP_SETTINGS.enabledStrategies.includes("SCALP_VOL_THRUST_RETRACE"), true);
});

test("evaluateScalpingStrategies triggers SCALP_M15_IB_BREAK on 15m inside-bar breakout with 1H+4H trend", () => {
  const mkSeries = (count: number, stepSec: number, base: number, slope: number) =>
    Array.from({ length: count }, (_, i) => {
      const p = base + i * slope;
      return {
        time: 1700000000 + i * stepSec,
        open: p - 0.2,
        high: p + 0.6,
        low: p - 0.6,
        close: p + 0.2,
        volume: 100,
      };
    });

  const h4Candles = mkSeries(60, 14400, 3600, 1.5);
  const h1Candles = mkSeries(60, 3600, 3650, 0.8);
  const m15Candles = mkSeries(60, 900, 3680, 0.4);
  // Make last 15m bar an inside bar of prev 15m bar
  m15Candles[58] = { time: m15Candles[58].time, open: 3700, high: 3705, low: 3698, close: 3703, volume: 120 };
  m15Candles[59] = { time: m15Candles[59].time, open: 3702, high: 3704, low: 3699, close: 3703.5, volume: 110 };

  const candles = mkSeries(60, 180, 3695, 0.15);
  candles[59] = { time: candles[59].time, open: 3703.5, high: 3707.2, low: 3703.0, close: 3706.5, volume: 220 };

  const res = evaluateScalpingStrategies({
    candles,
    m15Candles,
    h1Candles,
    h4Candles,
    atr: 1.5,
    adx: 26,
    vwap: 3703,
    session: "LONDON",
    scalpSettings: DEFAULT_SCALP_SETTINGS,
    equityUsd: 100,
    spreadUsd: 0.2,
    now: new Date("2026-12-11T09:00:00Z"),
  });
  assert.equal(res.some((s) => s.strategyId === "SCALP_M15_IB_BREAK" && s.side === "BUY"), true);
});
