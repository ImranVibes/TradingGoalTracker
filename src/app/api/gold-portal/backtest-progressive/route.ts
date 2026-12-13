import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { fetchPaginatedGoldCandles, SUPPORTED_TIMEFRAMES } from "@/lib/goldData";
import { ALL_GOLD_STRATEGIES, GoldStrategyId, GoldTimeframe } from "@/lib/goldConstants";
import { runGoldBacktestAsync } from "@/lib/goldBacktester";
import { getGoldPortalConfig, type SignalFrequencyMode } from "@/lib/goldEngine";
import type { GoldCandle } from "@/lib/ctrader";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface CachedDataset {
  id: string;
  timeframe: GoldTimeframe;
  candles: GoldCandle[];
  source: string;
  updatedAt: number;
}

const g = globalThis as unknown as {
  __goldProgressiveDatasets?: Map<string, CachedDataset>;
};
if (!g.__goldProgressiveDatasets) {
  g.__goldProgressiveDatasets = new Map();
}
const datasetCache = g.__goldProgressiveDatasets;

function pruneDatasets() {
  const now = Date.now();
  for (const [k, v] of Array.from(datasetCache.entries())) {
    if (now - v.updatedAt > 30 * 60 * 1000) datasetCache.delete(k);
  }
  while (datasetCache.size > 8) {
    const oldestKey = datasetCache.keys().next().value;
    if (!oldestKey) break;
    datasetCache.delete(oldestKey);
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const action = String(body.action || "");

    if (action === "fetch_chunk") {
      pruneDatasets();
      const rawTf = String(body.timeframe || "15m") as GoldTimeframe;
      const timeframe: GoldTimeframe = SUPPORTED_TIMEFRAMES.includes(rawTf) ? rawTf : "15m";
      const datasetId = String(body.datasetId || `ds_${timeframe}_${Date.now()}`);
      const chunkSize = Math.min(8000, Math.max(1000, Number(body.chunkSize || 5000)));
      const endTimeSec = body.endTimeSec ? Number(body.endTimeSec) : undefined;

      const existing = datasetCache.get(datasetId);
      const chunk = await fetchPaginatedGoldCandles({
        timeframe,
        targetCount: timeframe === "1d" ? 8000 : chunkSize,
        endTimeSec,
      });

      const mergedMap = new Map<number, GoldCandle>();
      if (existing && existing.timeframe === timeframe) {
        for (const c of existing.candles) mergedMap.set(c.time, c);
      }
      for (const c of chunk.candles) mergedMap.set(c.time, c);

      const merged = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);
      datasetCache.set(datasetId, {
        id: datasetId,
        timeframe,
        candles: merged,
        source: chunk.source,
        updatedAt: Date.now(),
      });

      const oldest = merged[0]?.time ?? null;
      const newest = merged[merged.length - 1]?.time ?? null;

      return NextResponse.json({
        success: true,
        datasetId,
        timeframe,
        totalBars: merged.length,
        addedBars: chunk.candles.length,
        oldestTimestamp: oldest,
        newestTimestamp: newest,
        fromDate: oldest ? new Date(oldest * 1000).toISOString().slice(0, 10) : "",
        toDate: newest ? new Date(newest * 1000).toISOString().slice(0, 10) : "",
        hasMoreHistory: timeframe === "1d" ? false : chunk.hasMoreHistory && chunk.candles.length > 0,
        source: chunk.source,
      });
    }

    if (action === "run_strategy") {
      const datasetId = String(body.datasetId || "");
      const dataset = datasetCache.get(datasetId);
      if (!dataset || dataset.candles.length < 120) {
        return NextResponse.json(
          { success: false, error: "Dataset expired or not loaded yet — please re-run Deep Scan." },
          { status: 400 }
        );
      }
      dataset.updatedAt = Date.now();

      const strategyId = String(body.strategyId || "") as GoldStrategyId;
      const meta = ALL_GOLD_STRATEGIES.find((s) => s.id === strategyId);
      if (!meta) {
        return NextResponse.json({ success: false, error: `Unknown strategy ${strategyId}` }, { status: 400 });
      }

      const savedCfg = await getGoldPortalConfig(auth.user.id);
      const frequency = (body.frequency || savedCfg.frequency || "BALANCED") as SignalFrequencyMode;
      const startingBalance = Math.max(10, Number(body.startingBalance || 10000) || 10000);
      const leverage = Math.min(2000, Math.max(1, Number(body.leverage || 100) || 100));
      const riskPct = Math.min(25, Math.max(0.05, Number(body.riskPct || savedCfg.riskPerTradePct || 1.0) || 1.0));
      const spreadUsd = Math.max(0, Number(body.spreadUsd ?? 0.25) || 0);
      const commissionPerLot = Math.max(0, Number(body.commissionPerLot ?? 6.0) || 0);
      const slippageUsd = Math.max(0, Number(body.slippageUsd ?? 0.08) || 0);

      const res = await runGoldBacktestAsync(
        dataset.candles,
        {
          strategies: [strategyId],
          timeframe: dataset.timeframe,
          frequency,
          startingBalance,
          leverage,
          riskPct,
          spreadUsd,
          commissionPerLot,
          slippageUsd,
          candleLimit: dataset.candles.length,
          configOverrides: {
            skipDeadChop: savedCfg.skipDeadChop,
            dayOfWeekBiasEnabled: savedCfg.dayOfWeekBiasEnabled,
            atrSlMultiplier: savedCfg.atrSlMultiplier,
            defaultRrRatio: savedCfg.defaultRrRatio,
            maxLots: savedCfg.maxLots,
            minConfirmingStrategies: 1,
          },
        },
        { yieldEvery: 400, deadlineMs: Date.now() + 75000 }
      );

      return NextResponse.json({
        success: true,
        comparison: {
          id: meta.id,
          name: meta.name,
          category: meta.category,
          overall: res.overall,
          outOfSample: res.outOfSample,
          recencyScore: res.recencyScore,
          decayingRecently: res.decayingRecently,
          verdict: res.verdict,
        },
      });
    }

    if (action === "clear_dataset") {
      const datasetId = String(body.datasetId || "");
      if (datasetId) datasetCache.delete(datasetId);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Progressive backtest failed" },
      { status: 500 }
    );
  }
}
