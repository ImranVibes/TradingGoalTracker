import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivCandles } from "@/lib/derivClient";
import {
  ALL_BINARY_STRATEGIES,
  type BinaryStrategyId,
  timeframeToGranularitySec,
} from "@/lib/binaryStrategy";
import { runBinaryBacktest } from "@/lib/binaryBacktester";

export const dynamic = "force-dynamic";

const BacktestRequestSchema = z.object({
  symbol: z.string().min(2).max(32),
  timeframe: z.enum(["1m", "2m", "3m", "5m", "1h"]),
  candleCount: z.number().int().min(100).max(5000).default(1000),
  expiryCandles: z.number().int().min(1).max(10).default(2),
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
    const gran = timeframeToGranularitySec(p.timeframe);
    const candles = await fetchDerivCandles(config.derivAppId, p.symbol, gran, p.candleCount);

    if (candles.length < 40) {
      return NextResponse.json(
        { success: false, error: `Insufficient historical candles returned for ${p.symbol} (${candles.length})` },
        { status: 400 }
      );
    }

    const validIds = new Set(ALL_BINARY_STRATEGIES.map((s) => s.id));
    const enabledStrategies = (
      p.enabledStrategies && p.enabledStrategies.length > 0
        ? p.enabledStrategies.filter((s) => validIds.has(s as BinaryStrategyId))
        : ALL_BINARY_STRATEGIES.map((s) => s.id)
    ) as BinaryStrategyId[];

    const result = runBinaryBacktest({
      candles,
      symbol: p.symbol,
      timeframe: p.timeframe,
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

    return NextResponse.json({ success: true, result });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Backtest failed" },
      { status: 500 }
    );
  }
}
