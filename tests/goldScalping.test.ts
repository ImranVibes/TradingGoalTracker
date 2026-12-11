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
