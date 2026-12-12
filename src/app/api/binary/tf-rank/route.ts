import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivCandles } from "@/lib/derivClient";
import { fetchPocketOptionCandles } from "@/lib/binaryPocketOption";
import {
  ALL_BINARY_STRATEGIES,
  type BinaryStrategyId,
  type BinaryTimeframe,
  timeframeToGranularitySec,
} from "@/lib/binaryStrategy";
import { rankBinaryTimeframes, runBinaryBacktest } from "@/lib/binaryBacktester";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const TfRankSchema = z.object({
  symbol: z.string().min(2).max(32),
  candleCount: z.number().int().min(500).max(5000).default(3000),
  expiryCandles: z.number().int().min(1).max(10).default(1),
  payoutPct: z.number().min(50).max(100).default(85),
  minConfidence: z.number().min(50).max(98).default(68),
  executionMode: z.enum(["OR_MODE", "CONFLUENCE_MODE"]).default("OR_MODE"),
  enabledStrategies: z.array(z.string()).optional(),
});

/**
 * Auto Timeframe selection (spec §7.1): run the same strategy set on every tradable timeframe
 * and rank them by payout-adjusted expectancy with a small-sample discount — never by raw win
 * rate. The ranking is evidence for the dashboard, not an auto-trading switch.
 */
export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    try {
      const raw = await req.json();
      const parsed = TfRankSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: parsed.error.issues[0]?.message || "Invalid parameters" },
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

      const timeframes: BinaryTimeframe[] = ["1m", "2m", "3m", "5m", "15m"];
      const results = await Promise.all(
        timeframes.map(async (tf) => {
          try {
            const gran = timeframeToGranularitySec(tf);
            let candles =
              config.accountMode === "POCKET_OPTION"
                ? await fetchPocketOptionCandles(p.symbol, gran, p.candleCount).catch(() => [])
                : [];
            if (candles.length < 250) {
              candles = await fetchDerivCandles(config.derivAppId, p.symbol, gran, p.candleCount).catch(() => []);
            }
            if (candles.length < 250) {
              return { timeframe: tf, result: null, error: `Insufficient candles (${candles.length})` };
            }
            const result = runBinaryBacktest({
              candles,
              symbol: p.symbol,
              timeframe: tf,
              expiryCandles: p.expiryCandles,
              payoutPct: p.payoutPct,
              startingBalance: 100,
              stakeMode: "RISK_PCT",
              fixedStakeUsd: 1,
              riskPct: 1,
              martingaleEnabled: false,
              martingaleMultiplier: 2,
              martingaleMaxSteps: 3,
              maxSingleStakeUsd: 0,
              executionMode: p.executionMode,
              minConfidence: p.minConfidence,
              enabledStrategies,
            });
            return { timeframe: tf, result, error: null };
          } catch (err: any) {
            return { timeframe: tf, result: null, error: err?.message || "Backtest failed" };
          }
        })
      );

      const usable = results.filter((r) => r.result !== null) as Array<{
        timeframe: BinaryTimeframe;
        result: NonNullable<(typeof results)[number]["result"]>;
      }>;
      if (usable.length === 0) {
        return NextResponse.json(
          { success: false, error: `Insufficient historical candles for any timeframe of ${p.symbol}` },
          { status: 400 }
        );
      }

      const ranking = rankBinaryTimeframes(usable, p.payoutPct);
      return NextResponse.json({
        success: true,
        symbol: p.symbol,
        payoutPct: p.payoutPct,
        ranking,
        errors: results.filter((r) => r.error).map((r) => ({ timeframe: r.timeframe, error: r.error })),
      });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || "Timeframe ranking failed" },
        { status: 500 }
      );
    }
  });
}
