import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivCandles } from "@/lib/derivClient";
import { fetchPocketOptionCandles } from "@/lib/binaryPocketOption";
import { fetchHistData1mCandles } from "@/lib/histDataClient";
import { resampleCandlesFrom1m } from "@/lib/pocketOptionAutoScan";
import {
  ALL_BINARY_STRATEGIES,
  gradeStrategy,
  type BinaryStrategyId,
  type BinaryTimeframe,
  timeframeToGranularitySec,
  timeframeToMinutes,
} from "@/lib/binaryStrategy";
import { runBinaryBacktest, runBinaryWalkForward } from "@/lib/binaryBacktester";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const BacktestRequestSchema = z.object({
  symbol: z.string().min(2).max(32),
  timeframe: z.enum(["ALL", "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "15m", "1h"]).default("ALL"),
  candleCount: z.number().int().min(100).max(5000).default(2000),
  expiryCandles: z.number().int().min(1).max(10).default(1),
  payoutPct: z.number().min(50).max(100).default(85),
  startingBalance: z.number().min(1).max(1000000).default(100),
  stakeMode: z.enum(["FIXED", "RISK_PCT"]).default("FIXED"),
  fixedStakeUsd: z.number().min(0.35).max(10000).default(1),
  riskPct: z.number().min(0.2).max(25).default(2),
  martingaleEnabled: z.boolean().default(false),
  martingaleMultiplier: z.number().min(1.1).max(5).default(2.1),
  martingaleMaxSteps: z.number().int().min(1).max(5).default(3),
  maxSingleStakeUsd: z.number().min(0.35).max(50000).default(25),
  executionMode: z.enum(["OR_MODE", "CONFLUENCE_MODE"]).default("OR_MODE"),
  minConfidence: z.number().min(50).max(98).default(68),
  enabledStrategies: z.array(z.string()).optional(),
});

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const raw = await req.json();
    const parsed = BacktestRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid backtest parameters" },
        { status: 400 }
      );
    }

    const p = parsed.data;
    const config = await getBinaryBotConfig();
    const validIds = new Set(ALL_BINARY_STRATEGIES.map((s) => s.id));
    const enabledStrategies = (
      p.enabledStrategies && p.enabledStrategies.length > 0
        ? p.enabledStrategies.filter((s) => validIds.has(s as BinaryStrategyId))
        : ALL_BINARY_STRATEGIES.map((s) => s.id)
    ) as BinaryStrategyId[];

    const timeframesToTest: BinaryTimeframe[] =
      p.timeframe === "ALL" ? ["1m", "2m", "3m", "5m", "15m"] : [p.timeframe];

    const multiTimeframeResults = await Promise.all(
      timeframesToTest.map(async (tf) => {
        const gran = timeframeToGranularitySec(tf);
        const mins = timeframeToMinutes(tf);
        let candles =
          config.accountMode === "POCKET_OPTION" && p.candleCount <= 300
            ? await fetchPocketOptionCandles(p.symbol, gran, p.candleCount).catch(() => [])
            : [];
        if (
          config.accountMode === "POCKET_OPTION" &&
          candles.length < 40 &&
          !p.symbol.endsWith("_otc") &&
          /^[A-Z]{6}$/i.test(p.symbol)
        ) {
          const neededDays = Math.min(365, Math.max(14, Math.ceil((p.candleCount * mins) / 900) + 7));
          const hist1m = await fetchHistData1mCandles(p.symbol.toUpperCase(), neededDays).catch(() => []);
          if (hist1m.length >= 60) {
            const resampled = resampleCandlesFrom1m(hist1m, mins);
            candles = resampled.slice(-p.candleCount);
          }
        }
        if (candles.length < 40) {
          const derivSym =
            config.accountMode === "POCKET_OPTION" && !p.symbol.endsWith("_otc") && /^[A-Z]{6}$/i.test(p.symbol)
              ? `frx${p.symbol.toUpperCase()}`
              : p.symbol;
          candles = await fetchDerivCandles(config.derivAppId, derivSym, gran, p.candleCount).catch(() => []);
        }
        if (candles.length < 40) {
          return { timeframe: tf, error: `Insufficient candles (${candles.length})`, result: null };
        }
        const res = runBinaryBacktest({
          candles,
          symbol: p.symbol,
          timeframe: tf,
          expiryCandles: p.expiryCandles,
          payoutPct: p.payoutPct,
          startingBalance: p.startingBalance,
          stakeMode: p.stakeMode,
          fixedStakeUsd: p.fixedStakeUsd,
          riskPct: p.riskPct,
          martingaleEnabled: p.martingaleEnabled,
          martingaleMultiplier: p.martingaleMultiplier,
          martingaleMaxSteps: p.martingaleMaxSteps,
          maxSingleStakeUsd: p.maxSingleStakeUsd,
          executionMode: p.executionMode,
          minConfidence: p.minConfidence,
          enabledStrategies,
        });

        const gradedStats = res.strategyStats.map((s) => ({
          ...s,
          grade: gradeStrategy(s.winRatePct, s.trades),
        }));

        // Out-of-sample validation: a strategy only counts as validated when its payout-adjusted
        // expectancy survives the last 40% of data it was never selected on (walk-forward).
        const walkForward = runBinaryWalkForward({
          candles,
          symbol: p.symbol,
          timeframe: tf,
          expiryCandles: p.expiryCandles,
          payoutPct: p.payoutPct,
          startingBalance: p.startingBalance,
          stakeMode: p.stakeMode,
          fixedStakeUsd: p.fixedStakeUsd,
          riskPct: p.riskPct,
          martingaleEnabled: p.martingaleEnabled,
          martingaleMultiplier: p.martingaleMultiplier,
          martingaleMaxSteps: p.martingaleMaxSteps,
          maxSingleStakeUsd: p.maxSingleStakeUsd,
          executionMode: p.executionMode,
          minConfidence: p.minConfidence,
          enabledStrategies,
        });

        return {
          timeframe: tf,
          result: {
            ...res,
            strategyStats: gradedStats,
          },
          walkForward,
        };
      })
    );

    const validResults = multiTimeframeResults.filter((r) => r.result !== null);
    if (validResults.length === 0) {
      return NextResponse.json(
        { success: false, error: `Insufficient historical candles returned for ${p.symbol}` },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      mode: p.timeframe === "ALL" ? "ALL" : "SINGLE",
      result: validResults[0].result,
      walkForward: validResults[0].walkForward ?? null,
      multiTimeframeResults: validResults,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Backtest failed" },
      { status: 500 }
    );
  }
  });
}
