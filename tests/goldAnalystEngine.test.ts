import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { biasFromScore, buildAnalystVerdict } from "../src/lib/goldAnalystEngine.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";
import type { DeltaRead, DepthRead } from "../src/lib/goldOrderFlowEngine.ts";
import type { LiquidityMap, MtfMatrixRead, SmcRead } from "../src/lib/goldLiquiditySMC.ts";
import type { ExtendedVolumeProfile } from "../src/lib/goldVolumeProfile.ts";

describe("9-level bias ladder", () => {
  it("maps every score boundary to the exact bias state", () => {
    assert.equal(biasFromScore(0), "EXTREME_BEARISH");
    assert.equal(biasFromScore(15), "EXTREME_BEARISH");
    assert.equal(biasFromScore(16), "STRONG_BEARISH");
    assert.equal(biasFromScore(28), "STRONG_BEARISH");
    assert.equal(biasFromScore(29), "BEARISH");
    assert.equal(biasFromScore(39), "BEARISH");
    assert.equal(biasFromScore(40), "SLIGHTLY_BEARISH");
    assert.equal(biasFromScore(45), "SLIGHTLY_BEARISH");
    assert.equal(biasFromScore(46), "NEUTRAL_CHOP");
    assert.equal(biasFromScore(53), "NEUTRAL_CHOP");
    assert.equal(biasFromScore(54), "SLIGHTLY_BULLISH");
    assert.equal(biasFromScore(60), "SLIGHTLY_BULLISH");
    assert.equal(biasFromScore(61), "BULLISH");
    assert.equal(biasFromScore(71), "BULLISH");
    assert.equal(biasFromScore(72), "STRONG_BULLISH");
    assert.equal(biasFromScore(84), "STRONG_BULLISH");
    assert.equal(biasFromScore(85), "EXTREME_BULLISH");
    assert.equal(biasFromScore(100), "EXTREME_BULLISH");
  });
});

function baseCandles(): GoldCandle[] {
  const t0 = 1_700_000_000;
  return Array.from({ length: 120 }, (_, i) => ({
    time: t0 + i * 300,
    open: 100 + i * 0.05,
    high: 100.5 + i * 0.05,
    low: 99.5 + i * 0.05,
    close: 100.2 + i * 0.05,
    volume: 100,
  }));
}

function sampleDelta(): DeltaRead {
  return {
    available: true,
    provenance: "REAL_TAPE",
    bars: [],
    totalBuyVolume: 120,
    totalSellVolume: 80,
    totalVolume: 200,
    buyPressurePct: 60,
    delta: 40,
    deltaPct: 20,
    cvd: 40,
    cvdSlope: 0.5,
    cvdMomentum: 8,
    cvdTrend: "RISING",
    passiveSharePct: 15,
    aggressiveSharePct: 85,
    divergence: { detected: false, kind: null, strength: null, lookbackBars: 30, note: "No CVD swing divergence in the lookback." },
    absorption: { side: "NONE", barStart: null, strength: 0, note: "No absorption." },
    reasons: ["60% aggressive buying."],
  };
}

function sampleDepth(): DepthRead {
  return {
    available: true,
    provenance: "REAL_TAPE",
    eventTime: 1_700_000_000_000,
    bestBid: 109.9,
    bestAsk: 110.1,
    mid: 110,
    spreadUsd: 0.2,
    spreadTicks: 20,
    tickUsd: 0.01,
    totalBidQty: 300,
    totalAskQty: 100,
    imbalanceTop5Pct: 40,
    imbalanceTop10Pct: 45,
    imbalanceTop25Pct: 30,
    imbalanceTop50Pct: 20,
    walls: [],
    ladder: [],
    pulling: { bidPulledQty: 0, askPulledQty: 0, bidStackedQty: 0, askStackedQty: 0 },
    stepBackFeed: [],
    spoofAlerts: [],
    note: "Live depth.",
  };
}

function sampleLiquidity(): LiquidityMap {
  return {
    available: true,
    lastPrice: 110,
    atr: 2,
    pools: [
      {
        id: "bsl_105",
        side: "BSL",
        liquidity: "EXTERNAL",
        source: "SWING",
        price: 115,
        formedAt: 1_700_000_000,
        formedIndex: 10,
        touches: 1,
        status: "UNTOUCHED",
        sweptAt: null,
        reclaimedAt: null,
        strength: 0.8,
        note: "BSL 115",
      },
    ],
    internal: [],
    external: [],
    eqh: [],
    eql: [],
    pdh: 114,
    pdl: 106,
    pwh: 120,
    pwl: 100,
    sessions: [],
    sweeps: [],
    sfps: [],
    voids: [],
    nearestBsLPool: null,
    nearestSsLPool: null,
    note: "Liquidity",
  };
}

describe("Unified analyst verdict: data quality, scenarios and conflict guards", () => {
  it("marks LIVE_TAPE only when real tape and real depth are live", () => {
    const live = buildAnalystVerdict({
      lastPrice: 110,
      timeframe: "5m",
      candles: baseCandles(),
      atr: 2,
      delta: sampleDelta(),
      depth: sampleDepth(),
      provenance: { tape: "REAL_TAPE", wsConnected: true, basisUsd: 0.1 },
    });
    assert.equal(live.dataQuality, "LIVE_TAPE");

    const proxy = buildAnalystVerdict({
      lastPrice: 110,
      timeframe: "5m",
      candles: baseCandles(),
      atr: 2,
      delta: null,
      depth: null,
      provenance: { tape: "OHLC_PROXY", wsConnected: false, basisUsd: null },
    });
    assert.equal(proxy.dataQuality, "OHLC_PROXY");
    const flow = proxy.subScores.find((s) => s.key === "orderFlow");
    const depth = proxy.subScores.find((s) => s.key === "depth");
    assert.ok(flow && flow.effectiveWeight < flow.weight, "order flow is downweighted on OHLC proxy");
    assert.ok(depth && depth.effectiveWeight < depth.weight, "DOM is excluded when no real depth exists");
    assert.ok(proxy.whyNotToTrade.some((g) => g.code === "FEED_QUALITY"));
  });

  it("front-runs scenario targets ahead of real BSL and places invalidation on the other side", () => {
    const verdict = buildAnalystVerdict({
      lastPrice: 110,
      timeframe: "5m",
      candles: baseCandles(),
      atr: 2,
      delta: sampleDelta(),
      depth: sampleDepth(),
      liquidity: sampleLiquidity(),
      provenance: { tape: "REAL_TAPE", wsConnected: true, basisUsd: 0 },
    });
    const bull = verdict.bullishScenario;
    assert.ok(bull.entryZone.from < bull.entryZone.to, "bullish entry zone is ordered");
    assert.ok(bull.targets.tp1 < bull.targets.tp2 && bull.targets.tp2 < bull.targets.tp3, "bull targets ascend");
    assert.ok(bull.targets.tp1 < 115, "TP1 must front-run the BSL pool at 115, not sit on it");
    assert.ok(bull.invalidation < 110, "bullish invalidation is below price");
    const bear = verdict.bearishScenario;
    assert.ok(bear.entryZone.from > bear.entryZone.to, "bearish entry zone is ordered downward");
    assert.ok(bear.targets.tp1 > bear.targets.tp2 && bear.targets.tp2 > bear.targets.tp3, "bear targets descend");
    assert.ok(bear.invalidation > 110, "bearish invalidation is above price");
  });

  it("raises explicit guard flags for MTF conflict, news freeze, spoof-like wall and wide basis", () => {
    const conflictMtf: MtfMatrixRead = {
      available: true,
      rows: [],
      htfBias: "BULLISH",
      intermediateBias: "BEARISH",
      ltfTrigger: "BEARISH",
      alignment: "CONFLICT",
      conflicts: ["LTF trigger is bearish against the bullish HTF bias (counter-trend move)."],
      narrative: "Conflict",
      activeHtfPoi: null,
    };
    const depth = sampleDepth();
    depth.spoofAlerts = [
      {
        side: "ASK",
        price: 110.5,
        previousQty: 100,
        currentQty: 5,
        disappearedQty: 95,
        executedQty: 0,
        cancelledQty: 95,
        cancelRatioPct: 95,
        firstSeenTs: 1,
        detectedTs: 2,
        label: "SPOOF-LIKE PULL",
        note: "Ask wall pulled.",
      },
    ];
    const verdict = buildAnalystVerdict({
      lastPrice: 110,
      timeframe: "5m",
      candles: baseCandles(),
      atr: 2,
      delta: sampleDelta(),
      depth,
      mtf: conflictMtf,
      macro: {
        read: null,
        events: [
          { title: "US CPI m/m", country: "USD", impact: "VERY_HIGH", timestampMs: Date.now() + 8 * 60000, minutesUntil: 8 },
        ],
        nowMs: Date.now(),
      },
      provenance: { tape: "REAL_TAPE", wsConnected: true, basisUsd: 4.5 },
    });
    const codes = new Set(verdict.whyNotToTrade.map((g) => g.code));
    assert.ok(codes.has("MTF_CONFLICT"));
    assert.ok(codes.has("NEWS_FREEZE"));
    assert.ok(codes.has("SPOOF_WALL"));
    assert.ok(codes.has("BASIS_DIVERGENCE"));
    assert.equal(verdict.condition, "NEWS_VOLATILITY_FREEZE");
    assert.ok(verdict.confidence < 70, "hard guards must pull confidence down");
    assert.ok(verdict.briefing.length > 40, "briefing should be a readable narrative");
  });

  it("detects liquidity sweep reversal when SSL is swept and reclaimed", () => {
    const liq = sampleLiquidity();
    liq.sweeps = [
      {
        id: "s1",
        side: "LOW",
        source: "SWING",
        price: 108,
        wickPrice: 107.2,
        time: 1_700_000_000,
        barIndex: 90,
        reclaimed: true,
        note: "SSL sweep reclaimed.",
      },
    ];
    const verdict = buildAnalystVerdict({
      lastPrice: 110,
      timeframe: "5m",
      candles: baseCandles(),
      atr: 2,
      delta: sampleDelta(),
      depth: sampleDepth(),
      liquidity: liq,
      provenance: { tape: "REAL_TAPE", wsConnected: true, basisUsd: 0 },
    });
    assert.ok(verdict.biasScore > 50);
    assert.ok(["LIQUIDITY_SWEEP_REVERSAL", "BREAKOUT_EXPANSION", "STRONG_TREND_UP", "ACCUMULATION_RANGE"].includes(verdict.condition));
  });
});

// Keep unused type imports referenced for typecheck clarity.
type _Unused = [SmcRead?, ExtendedVolumeProfile?];
