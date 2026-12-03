import { NextRequest, NextResponse } from "next/server";
import { fetchPaginatedGoldCandles } from "@/lib/goldData";
import { ALL_GOLD_STRATEGIES, GoldStrategyId } from "@/lib/goldConstants";
import { runGoldBacktest } from "@/lib/goldBacktester";
import { getGoldPortalConfig, type SignalFrequencyMode } from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const timeframe = (body.timeframe || "15m") as "5m" | "15m" | "1h" | "4h" | "1d";
    const limit = Math.min(10000, Math.max(500, Number(body.candleLimit || 4500)));
    const frequency = (body.frequency || "BALANCED") as SignalFrequencyMode;
    const startingBalance = Number(body.startingBalance || 10000);
    const leverage = Number(body.leverage || 100);
    const riskPct = Number(body.riskPct || 1.0);
    const spreadUsd = Number(body.spreadUsd ?? 0.25);
    const commissionPerLot = Number(body.commissionPerLot ?? 6.0);
    const slippageUsd = Number(body.slippageUsd ?? 0.08);
    const mode = body.mode || "combined"; // "combined" | "compare_all"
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
    };

    const data = await fetchPaginatedGoldCandles({
      timeframe,
      targetCount: mode === "compare_suite" ? 8000 : limit,
    });

    if (data.candles.length < 120) {
      return NextResponse.json(
        { success: false, error: "Not enough historical candles returned for backtest" },
        { status: 400 }
      );
    }

    if (mode === "compare_suite") {
      const suiteBars = [2500, 4500, 8000];
      const suite = suiteBars.map((barCount) => {
        const slice = data.candles.slice(-Math.min(barCount, data.candles.length));
        const comparisons = ALL_GOLD_STRATEGIES.map((st) => {
          const res = runGoldBacktest(slice, {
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
            configOverrides,
          });
          return {
            id: st.id,
            name: st.name,
            category: st.category,
            overall: res.overall,
            outOfSample: res.outOfSample,
          };
        }).sort((a, b) => b.overall.netProfit - a.overall.netProfit);

        return {
          barCount: slice.length,
          fromDate: new Date(slice[0].time * 1000).toISOString().slice(0, 10),
          toDate: new Date(slice[slice.length - 1].time * 1000).toISOString().slice(0, 10),
          comparisons,
        };
      });

      return NextResponse.json({
        success: true,
        mode: "compare_suite",
        suite,
      });
    }

    if (mode === "compare_all") {
      const comparisons = ALL_GOLD_STRATEGIES.map((st) => {
        const res = runGoldBacktest(data.candles, {
          strategies: [st.id],
          timeframe,
          frequency,
          startingBalance,
          leverage,
          riskPct,
          spreadUsd,
          commissionPerLot,
          slippageUsd,
          candleLimit: limit,
          configOverrides,
        });
        return {
          id: st.id,
          name: st.name,
          category: st.category,
          overall: res.overall,
          outOfSample: res.outOfSample,
        };
      }).sort((a, b) => b.outOfSample.netProfit - a.outOfSample.netProfit);

      return NextResponse.json({
        success: true,
        mode: "compare_all",
        candleCount: data.candles.length,
        fromDate: new Date(data.candles[0].time * 1000).toISOString().slice(0, 10),
        toDate: new Date(data.candles[data.candles.length - 1].time * 1000).toISOString().slice(0, 10),
        comparisons,
      });
    }

    const result = runGoldBacktest(data.candles, {
      strategies,
      timeframe,
      frequency,
      startingBalance,
      leverage,
      riskPct,
      spreadUsd,
      commissionPerLot,
      slippageUsd,
      candleLimit: limit,
      configOverrides,
    });

    return NextResponse.json({
      success: true,
      mode: "combined",
      result,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Backtest execution failed" },
      { status: 500 }
    );
  }
}
