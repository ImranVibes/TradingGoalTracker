import { NextRequest, NextResponse } from "next/server";
import { fetchPaginatedGoldCandles, SUPPORTED_TIMEFRAMES } from "@/lib/goldData";
import { ALL_GOLD_STRATEGIES, GoldStrategyId, GoldTimeframe } from "@/lib/goldConstants";
import { runGoldBacktestAsync } from "@/lib/goldBacktester";
import { getGoldPortalConfig, type SignalFrequencyMode } from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const deadlineMs = Date.now() + 55000; // Always finish well before Cloudflare's 100s timeout
  try {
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

    const savedCfg = await getGoldPortalConfig();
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
      // Cap per-timeframe bars for 34-strategy scans so all 3 timeframes complete well within 55s
      const scanBarsPerTf = Math.min(5000, Math.max(1500, requestedLimit));

      const tfResults = [];
      const recommendedMatrix: Partial<Record<GoldTimeframe, GoldStrategyId[]>> = {};
      const unionStrategies = new Set<GoldStrategyId>();

      for (const tf of scanTfs) {
        if (Date.now() > deadlineMs - 5000) break;
        const data = await fetchPaginatedGoldCandles({ timeframe: tf, targetCount: scanBarsPerTf });
        if (data.candles.length < 200) continue;

        const comparisons = [];
        for (const st of ALL_GOLD_STRATEGIES) {
          if (Date.now() > deadlineMs) break;
          const res = await runGoldBacktestAsync(
            data.candles,
            {
              strategies: [st.id],
              timeframe: tf,
              frequency,
              startingBalance,
              leverage,
              riskPct,
              spreadUsd,
              commissionPerLot,
              slippageUsd,
              candleLimit: data.candles.length,
              configOverrides: { ...configOverrides, minConfirmingStrategies: 1 },
            },
            { yieldEvery: 250, deadlineMs }
          );
          comparisons.push({
            id: st.id,
            name: st.name,
            category: st.category,
            overall: res.overall,
            outOfSample: res.outOfSample,
            recencyScore: res.recencyScore,
            decayingRecently: res.decayingRecently,
            verdict: res.verdict,
          });
        }
        comparisons.sort((a, b) => b.recencyScore - a.recencyScore);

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

        tfResults.push({
          timeframe: tf,
          candleCount: data.candles.length,
          source: data.source,
          fromDate: new Date(data.candles[0].time * 1000).toISOString().slice(0, 10),
          toDate: new Date(data.candles[data.candles.length - 1].time * 1000).toISOString().slice(0, 10),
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

    // Cap 34-strategy comparison runs to 6,000 bars (which is still 23+ years on 1d!) to avoid >55s CPU runs
    const effectiveLimit =
      mode === "compare_all" || mode === "compare_suite"
        ? Math.min(requestedLimit, 6000)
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
        const comparisons = [];
        for (const st of ALL_GOLD_STRATEGIES) {
          if (Date.now() > deadlineMs) break;
          const res = await runGoldBacktestAsync(
            slice,
            {
              strategies: [st.id],
              timeframe,
              frequency,
              startingBalance,
              leverage,
              riskPct,
              spreadUsd,
              commissionPerLot,
              slippageUsd,
              candleLimit: barCount,
              configOverrides: { ...configOverrides, minConfirmingStrategies: 1 },
            },
            { yieldEvery: 250, deadlineMs }
          );
          comparisons.push({
            id: st.id,
            name: st.name,
            category: st.category,
            overall: res.overall,
            outOfSample: res.outOfSample,
            recencyScore: res.recencyScore,
            decayingRecently: res.decayingRecently,
            verdict: res.verdict,
          });
        }
        comparisons.sort((a, b) => b.recencyScore - a.recencyScore);

        suite.push({
          barCount: slice.length,
          fromDate: new Date(slice[0].time * 1000).toISOString().slice(0, 10),
          toDate: new Date(slice[slice.length - 1].time * 1000).toISOString().slice(0, 10),
          comparisons,
        });
      }

      return NextResponse.json({
        success: true,
        mode: "compare_suite",
        dataSource: data.source,
        suite,
      });
    }

    if (mode === "compare_all") {
      const comparisons = [];
      for (const st of ALL_GOLD_STRATEGIES) {
        if (Date.now() > deadlineMs) break;
        const res = await runGoldBacktestAsync(
          data.candles,
          {
            strategies: [st.id],
            timeframe,
            frequency,
            startingBalance,
            leverage,
            riskPct,
            spreadUsd,
            commissionPerLot,
            slippageUsd,
            candleLimit: effectiveLimit,
            configOverrides: { ...configOverrides, minConfirmingStrategies: 1 },
          },
          { yieldEvery: 250, deadlineMs }
        );
        comparisons.push({
          id: st.id,
          name: st.name,
          category: st.category,
          overall: res.overall,
          outOfSample: res.outOfSample,
          recencyScore: res.recencyScore,
          decayingRecently: res.decayingRecently,
          verdict: res.verdict,
        });
      }
      comparisons.sort((a, b) => b.recencyScore - a.recencyScore);

      return NextResponse.json({
        success: true,
        mode: "compare_all",
        dataSource: data.source,
        candleCount: data.candles.length,
        fromDate: new Date(data.candles[0].time * 1000).toISOString().slice(0, 10),
        toDate: new Date(data.candles[data.candles.length - 1].time * 1000).toISOString().slice(0, 10),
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
