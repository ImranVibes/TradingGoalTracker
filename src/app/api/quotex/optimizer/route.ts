import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { fetchQuotexBacktest1m } from "@/lib/quotexMarket";
import { optimizeQuotexTimeframes } from "@/lib/quotexBacktester";
import {
  loadQxOptimizerStore,
  saveQxOptimizerStore,
  type QxOptimizerStore,
} from "@/lib/quotexScanner";
import { QX_TIMEFRAMES, sanitizeQxSettings } from "@/lib/quotexStrategy";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const OptimizeSchema = z.object({
  action: z.literal("optimize"),
  pair: z.string().regex(/^[A-Za-z0-9_]{3,20}$/),
  lookbackDays: z.number().min(1).max(30).optional().default(7),
  maxCombos: z.number().min(10).max(5000).optional().default(300),
  payoutPct: z.number().min(50).max(100).optional().default(80),
  timeframes: z.array(z.string()).max(15).optional(),
});

const ApplySchema = z.object({
  action: z.literal("apply"),
  pair: z.string().regex(/^[A-Za-z0-9_]{3,20}$/),
  timeframes: z.array(z.string()).max(15).optional(),
});

const ClearSchema = z.object({
  action: z.literal("clear"),
  pair: z.string().regex(/^[A-Za-z0-9_]{3,20}$/).optional(),
});

const PostSchema = z.discriminatedUnion("action", [OptimizeSchema, ApplySchema, ClearSchema]);

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const store = await loadQxOptimizerStore();
    return NextResponse.json({ success: true, store });
  });
}

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = PostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid optimizer request" },
        { status: 400 }
      );
    }
    const data = parsed.data;
    const store = await loadQxOptimizerStore();

    if (data.action === "clear") {
      if (data.pair) delete store.applied[data.pair.toUpperCase()];
      else store.applied = {};
      await saveQxOptimizerStore(store);
      return NextResponse.json({ success: true, store });
    }

    if (data.action === "apply") {
      const pair = data.pair.toUpperCase();
      const report = [...store.reports].reverse().find((r) => r.pair === pair);
      if (!report) {
        return NextResponse.json(
          { error: `No optimizer report saved for ${pair}. Run Optimize first.` },
          { status: 404 }
        );
      }
      const validTfs = new Set(QX_TIMEFRAMES.map((t) => t.id));
      const wanted = (data.timeframes && data.timeframes.length > 0 ? data.timeframes : report.timeframes.map((t) => t.timeframe)).filter((t) => validTfs.has(t));
      store.applied[pair] = store.applied[pair] || {};
      let appliedCount = 0;
      for (const tfId of wanted) {
        const row = report.timeframes.find((t) => t.timeframe === tfId);
        const best = row?.best;
        if (!best?.settings) continue;
        store.applied[pair][tfId] = {
          settings: sanitizeQxSettings(best.settings),
          verdict: best.verdict,
          oosWinRatePct: best.oosWinRatePct,
          oosExpectancyPct: best.oosExpectancyPct,
          oosTrades: best.oosTrades,
          payoutPct: report.payoutPct,
          savedAt: Date.now(),
        };
        appliedCount += 1;
      }
      await saveQxOptimizerStore(store);
      return NextResponse.json({ success: true, appliedCount, store });
    }

    // action === "optimize"
    const pair = data.pair.toUpperCase();
    try {
      const hist = await fetchQuotexBacktest1m(pair, data.lookbackDays);
      if (!hist.candles.length) {
        return NextResponse.json(
          { error: "No history available. Connect Quotex or retry (HistData/Yahoo limit)." },
          { status: 404 }
        );
      }
      const validTfs = new Set(QX_TIMEFRAMES.map((t) => t.id));
      const timeframes = data.timeframes && data.timeframes.length > 0
        ? data.timeframes.filter((t) => validTfs.has(t))
        : undefined;
      const report = optimizeQuotexTimeframes({
        candles1m: hist.candles,
        pair,
        payoutPct: data.payoutPct,
        source: hist.source,
        lookbackDays: data.lookbackDays,
        timeframes,
        maxCombos: data.maxCombos,
      });

      const compact: QxOptimizerStore["reports"][number] = {
        pair,
        lookbackDays: report.lookbackDays,
        payoutPct: report.payoutPct,
        source: report.source,
        generatedAt: report.generatedAt,
        elapsedMs: report.elapsedMs,
        timeframes: report.timeframes.map((t) => ({
          timeframe: t.timeframe,
          bars: t.bars,
          combosTested: t.combosTested,
          best: t.best
            ? {
                settings: t.best.settings,
                verdict: t.best.verdict,
                oosTrades: t.best.oosTrades,
                oosWinRatePct: t.best.oosWinRatePct,
                oosExpectancyPct: t.best.oosExpectancyPct,
                oosProfitFactor: t.best.oosProfitFactor,
                oosMaxDrawdownPct: t.best.oosMaxDrawdownPct,
                overallTrades: t.best.overallTrades,
                overallWinRatePct: t.best.overallWinRatePct,
                score: t.best.score,
              }
            : null,
        })),
      };
      store.reports = [...store.reports.filter((r) => r.pair !== pair), compact];
      await saveQxOptimizerStore(store);
      return NextResponse.json({ success: true, report, store });
    } catch (err: any) {
      return NextResponse.json(
        { error: err?.message || "Optimizer failed" },
        { status: 500 }
      );
    }
  });
}
