import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { fetchPaginatedGoldCandles, SUPPORTED_TIMEFRAMES } from "@/lib/goldData";
import { ALL_GOLD_STRATEGIES, GoldStrategyId, GoldTimeframe } from "@/lib/goldConstants";
import { runGoldBacktestAsync, runMultiStrategyScanAsync } from "@/lib/goldBacktester";
import { getGoldPortalConfig, type SignalFrequencyMode } from "@/lib/goldEngine";
import type { GoldCandle } from "@/lib/ctrader";

export const dynamic = "force-dynamic";

async function runSinglePassComparisons(params: {
  candles: GoldCandle[];
  timeframe: GoldTimeframe;
  frequency: SignalFrequencyMode;
  startingBalance: number;
  leverage: number;
  riskPct: number;
  spreadUsd: number;
  commissionPerLot: number;
  slippageUsd: number;
  configOverrides: Record<string, any>;
  deadlineMs: number;
}) {
  const summaries = await runMultiStrategyScanAsync(
    params.candles,
    {
      strategies: ALL_GOLD_STRATEGIES.map((s) => s.id),
      timeframe: params.timeframe,
      frequency: params.frequency,
      startingBalance: params.startingBalance,
      leverage: params.leverage,
      riskPct: params.riskPct,
      spreadUsd: params.spreadUsd,
      commissionPerLot: params.commissionPerLot,
      slippageUsd: params.slippageUsd,
      candleLimit: params.candles.length,
      configOverrides: { ...params.configOverrides, minConfirmingStrategies: 1 },
    },
    { yieldEvery: 250, deadlineMs: params.deadlineMs }
  );

  const comparisons = ALL_GOLD_STRATEGIES.map((st) => {
    const s = summaries[st.id];
    const trades = s?.trades ?? 0;
    const winRate = s?.winRate ?? 0;
    const netProfit = s?.netProfit ?? 0;
    const oosNetProfit = s?.oosNetProfit ?? 0;
    const profitFactor = s?.profitFactor ?? 0;
    const recencyScore = s?.recencyScore ?? 0;
    const decayingRecently = Boolean(s?.decayingRecently);
    const verdict =
      trades === 0
        ? "NO TRADES"
        : decayingRecently
          ? "DECAYING RECENTLY"
          : netProfit > 0 && oosNetProfit >= 0
            ? "PASS"
            : "NEGATIVE";

    return {
      id: st.id,
      name: st.name,
      category: st.category,
      overall: {
        totalTrades: trades,
        winRate,
        netProfit,
        profitFactor,
        maxDrawdownPct: 0,
      },
      outOfSample: {
        totalTrades: s?.oosTrades ?? 0,
        winRate: s?.oosWinRate ?? 0,
        netProfit: oosNetProfit,
        profitFactor: s?.oosProfitFactor ?? 0,
      },
      recencyScore,
      decayingRecently,
      verdict,
    };
  });

  comparisons.sort((a, b) => b.recencyScore - a.recencyScore);
  return comparisons;
}

export async function POST(req: NextRequest) {
  const deadlineMs = Date.now() + 55000; // Always finish well before Cloudflare's 100s timeout
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const rawTf = String(body.timeframe || "15m") as GoldTimeframe;
    const timeframe: GoldTimeframe = SUPPORTED_TIMEFRAMES.includes(rawTf) ? rawTf : "15m";
    const requestedLimit = Math.min(50000, Math.max(500, Number(body.candleLimit || 10000)));
    const frequency = (body.frequency || "BALANCED") as SignalFrequencyMode;
    const startingBalance = Number(body.startingBalance || 10000);
    const leverage = Number(body.leverage || 100);
    const riskPct = Number(body.riskPct || 1.0);
    const spreadUsd = Number(body.spreadUsd ?? 0.25);
    const commissionPerLot = Number(body.commissionPerLot ?? 6.0);
    const slippageUsd = Number(body.slippageUsd ?? 0.08);
    const mode = body.mode || "combined"; // "combined" | "compare_all" | "compare_suite" | "auto_scan"
    const strategies: GoldStrategyId[] =
      Array.isArray(body.strategies) && body.strategies.length > 0
        ? body.strategies
        : ["LIQUIDITY_FVG", "SESSION_TRADING", "ASIAN_LONDON_BREAKOUT", "EMA_CROSS_200"];

    const savedCfg = await getGoldPortalConfig(auth.user.id);
    const configOverrides = {
      skipDeadChop: savedCfg.skipDeadChop,
      dayOfWeekBiasEnabled: savedCfg.dayOfWeekBiasEnabled,
      atrSlMultiplier: savedCfg.atrSlMultiplier,
      defaultRrRatio: savedCfg.defaultRrRatio,
      maxLots: savedCfg.maxLots,
      minConfirmingStrategies:
        body.minConfirmingStrategies !== undefined
          ? Number(body.minConfirmingStrategies)
          : savedCfg.minConfirmingStrategies ?? 1,
    };

    if (mode === "auto_scan") {
      const scanTfs: GoldTimeframe[] =
        Array.isArray(body.scanTimeframes) && body.scanTimeframes.length > 0
          ? body.scanTimeframes.filter((t: string) => SUPPORTED_TIMEFRAMES.includes(t as any))
          : ["3m", "5m", "15m"];
      // Single-pass supports up to 15,000 bars per timeframe within the HTTP budget
      const scanBarsPerTf = Math.min(15000, Math.max(1500, requestedLimit));

      const tfResults = [];
      const recommendedMatrix: Partial<Record<GoldTimeframe, GoldStrategyId[]>> = {};
      const unionStrategies = new Set<GoldStrategyId>();

      for (const tf of scanTfs) {
        if (Date.now() > deadlineMs - 5000) break;
        const data = await fetchPaginatedGoldCandles({ timeframe: tf, targetCount: scanBarsPerTf });
        if (data.candles.length < 200) continue;

        const comparisons = await runSinglePassComparisons({
          candles: data.candles,
          timeframe: tf,
          frequency,
          startingBalance,
          leverage,
          riskPct,
          spreadUsd,
          commissionPerLot,
          slippageUsd,
          configOverrides,
          deadlineMs,
        });

        let winners = comparisons
          .filter(
            (c) =>
              !c.decayingRecently &&
              c.outOfSample.totalTrades >= 2 &&
              c.outOfSample.netProfit > 0 &&
              c.outOfSample.profitFactor >= 1.05
          )
          .slice(0, 6)
          .map((c) => c.id);

        if (winners.length < 2) {
          winners = comparisons
            .filter((c) => c.recencyScore > 0 && c.overall.totalTrades >= 2)
            .slice(0, 4)
            .map((c) => c.id);
        }
        if (winners.length > 0) {
          recommendedMatrix[tf] = winners;
          for (const w of winners) unionStrategies.add(w);
        }

        const fromDate = new Date(data.candles[0].time * 1000).toISOString().slice(0, 10);
        const toDate = new Date(data.candles[data.candles.length - 1].time * 1000).toISOString().slice(0, 10);
        const candleCount = data.candles.length;
        data.candles.length = 0;

        tfResults.push({
          timeframe: tf,
          candleCount,
          source: data.source,
          fromDate,
          toDate,
          winners,
          comparisons,
        });
      }

      return NextResponse.json({
        success: true,
        mode: "auto_scan",
        scannedTimeframes: scanTfs,
        recommendedMatrix,
        recommendedUnion: Array.from(unionStrategies),
        recommendedMinConfirm: unionStrategies.size >= 2 ? 2 : 1,
        tfResults,
      });
    }

    // Single-pass allows up to 25,000 bars for compare_all/compare_suite (26+ years on 1d!) safely
    const effectiveLimit =
      mode === "compare_all" || mode === "compare_suite"
        ? Math.min(requestedLimit, 25000)
        : requestedLimit;

    const data = await fetchPaginatedGoldCandles({
      timeframe,
      targetCount: effectiveLimit,
    });

    if (data.candles.length < 120) {
      return NextResponse.json(
        { success: false, error: "Not enough historical candles returned for backtest" },
        { status: 400 }
      );
    }

    if (mode === "compare_suite") {
      const len = data.candles.length;
      const suiteBars = Array.from(
        new Set([Math.min(1500, len), Math.min(3500, len), len])
      ).sort((a, b) => a - b);

      const suite = [];
      for (const barCount of suiteBars) {
        const slice = data.candles.slice(-barCount);
        const comparisons = await runSinglePassComparisons({
          candles: slice,
          timeframe,
          frequency,
          startingBalance,
          leverage,
          riskPct,
          spreadUsd,
          commissionPerLot,
          slippageUsd,
          configOverrides,
          deadlineMs,
        });

        suite.push({
          barCount: slice.length,
          fromDate: new Date(slice[0].time * 1000).toISOString().slice(0, 10),
          toDate: new Date(slice[slice.length - 1].time * 1000).toISOString().slice(0, 10),
          comparisons,
        });
      }
      data.candles.length = 0;

      return NextResponse.json({
        success: true,
        mode: "compare_suite",
        dataSource: data.source,
        suite,
      });
    }

    if (mode === "compare_all") {
      const comparisons = await runSinglePassComparisons({
        candles: data.candles,
        timeframe,
        frequency,
        startingBalance,
        leverage,
        riskPct,
        spreadUsd,
        commissionPerLot,
        slippageUsd,
        configOverrides,
        deadlineMs,
      });
      const candleCount = data.candles.length;
      const fromDate = new Date(data.candles[0].time * 1000).toISOString().slice(0, 10);
      const toDate = new Date(data.candles[data.candles.length - 1].time * 1000).toISOString().slice(0, 10);
      data.candles.length = 0;

      return NextResponse.json({
        success: true,
        mode: "compare_all",
        dataSource: data.source,
        candleCount,
        fromDate,
        toDate,
        comparisons,
      });
    }

    const result = await runGoldBacktestAsync(
      data.candles,
      {
        strategies,
        timeframe,
        frequency,
        startingBalance,
        leverage,
        riskPct,
        spreadUsd,
        commissionPerLot,
        slippageUsd,
        candleLimit: effectiveLimit,
        configOverrides,
      },
      { yieldEvery: 200, deadlineMs }
    );

    return NextResponse.json({
      success: true,
      mode: "combined",
      dataSource: data.source,
      ...result,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Backtest execution failed" },
      { status: 500 }
    );
  }
}
