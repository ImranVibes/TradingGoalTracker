import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { fetchQuotexBacktest1m, resampleCandles1m } from "@/lib/quotexMarket";
import { runQxWalkForward } from "@/lib/quotexBacktester";
import { QX_TIMEFRAMES, type QxStrategySettings } from "@/lib/quotexStrategy";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SettingsSchema = z.object({
  emaFast: z.number().optional(),
  emaSlow: z.number().optional(),
  emaTrend: z.number().optional(),
  rsiPeriod: z.number().optional(),
  rsiCallMin: z.number().optional(),
  rsiPutMax: z.number().optional(),
  bbPeriod: z.number().optional(),
  bbStd: z.number().optional(),
  atrPeriod: z.number().optional(),
  wickMinPct: z.number().optional(),
  sweepLookback: z.number().optional(),
  minConfidence: z.number().optional(),
  expiryBars: z.number().optional(),
  sessionStartUtc: z.number().optional(),
  sessionEndUtc: z.number().optional(),
});

const BacktestSchema = z.object({
  pair: z.string().regex(/^[A-Za-z0-9_]{3,20}$/),
  timeframe: z.string().refine((t) => QX_TIMEFRAMES.some((x) => x.id === t), "Timeframe must be 1m to 15m"),
  lookbackDays: z.number().min(1).max(30).optional().default(7),
  payoutPct: z.number().min(50).max(100).optional().default(80),
  settings: SettingsSchema.optional(),
});

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = BacktestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid backtest parameters" },
        { status: 400 }
      );
    }
    const p = parsed.data;
    try {
      const hist = await fetchQuotexBacktest1m(p.pair.toUpperCase(), p.lookbackDays);
      if (!hist.candles.length) {
        return NextResponse.json(
          { error: "No history available. Connect Quotex or retry (HistData/Yahoo limit)." },
          { status: 404 }
        );
      }
      const tf = QX_TIMEFRAMES.find((t) => t.id === p.timeframe)!;
      const tfCandles = resampleCandles1m(hist.candles, tf.minutes);
      const result = runQxWalkForward(tfCandles, p.settings as Partial<QxStrategySettings> | undefined, p.payoutPct);
      return NextResponse.json({
        success: true,
        pair: p.pair.toUpperCase(),
        timeframe: p.timeframe,
        source: hist.source,
        candles1m: hist.candles.length,
        bars: tfCandles.length,
        payoutPct: p.payoutPct,
        result,
      });
    } catch (err: any) {
      return NextResponse.json(
        { error: err?.message || "Backtest failed" },
        { status: 500 }
      );
    }
  });
}
