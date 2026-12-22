import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { fetchQuotexBacktest1m } from "@/lib/quotexMarket";
import { sanitizeQxSettings, type QxStrategySettings } from "@/lib/quotexStrategy";
import {
  buildPerTfTrades,
  optimizeTimeframeCombo,
  runBalanceSurvivalTests,
  DEFAULT_COMBO_CONFIG,
  type QxComboSimConfig,
} from "@/lib/quotexCombo";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const SettingsSchema = z.record(z.any()).optional();

const ComboSchema = z.object({
  pair: z.string().regex(/^[A-Za-z0-9_]{3,20}$/),
  lookbackDays: z.number().min(1).max(30).optional().default(7),
  payoutPct: z.number().min(50).max(100).optional().default(80),
  baseStakeUsd: z.number().min(0.1).max(1000).optional().default(1),
  martingaleEnabled: z.boolean().optional().default(false),
  martingaleMultiplier: z.number().min(1).max(10).optional().default(2),
  martingaleMaxSteps: z.number().min(0).max(8).optional().default(2),
  martingaleMaxStakeUsd: z.number().min(1).max(100000).optional().default(10),
  timeframes: z.array(z.string()).max(15).optional(),
  settingsByTf: z.record(z.any()).optional(),
});

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = ComboSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid combo request" },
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
      const settingsByTf: Record<string, Partial<QxStrategySettings>> = {};
      const tfList = (p.timeframes && p.timeframes.length > 0) ? p.timeframes : undefined;
      if (p.settingsByTf) {
        for (const [k, v] of Object.entries(p.settingsByTf)) {
          settingsByTf[k] = sanitizeQxSettings(v as Partial<QxStrategySettings>);
        }
      }

      const perTf = buildPerTfTrades(hist.candles, settingsByTf, p.payoutPct);
      const cfg: QxComboSimConfig = {
        baseStakeUsd: p.baseStakeUsd,
        martingaleEnabled: p.martingaleEnabled,
        martingaleMultiplier: p.martingaleMultiplier,
        martingaleMaxSteps: p.martingaleMaxSteps,
        martingaleMaxStakeUsd: p.martingaleMaxStakeUsd,
      };
      const combo = optimizeTimeframeCombo({
        perTfTrades: perTf,
        timeframes: tfList || Object.keys(perTf),
        referenceBalance: 100,
        cfg,
        topN: 10,
      });

      const bestTrades = combo.best ? combo.best.trades : [];
      const survival = runBalanceSurvivalTests(bestTrades, [10, 50, 100, 1000], { ...cfg, martingaleEnabled: false }, { ...cfg, martingaleEnabled: true });

      return NextResponse.json({
        success: true,
        pair: p.pair.toUpperCase(),
        source: hist.source,
        candles1m: hist.candles.length,
        payoutPct: p.payoutPct,
        testedCombos: combo.tested,
        best: combo.best
          ? {
              timeframes: combo.best.timeframes,
              sim: combo.best.sim,
              score: combo.best.score,
              tradeCount: combo.best.trades.length,
            }
          : null,
        top: combo.top.map((c) => ({
          timeframes: c.timeframes,
          sim: c.sim,
          score: c.score,
          tradeCount: c.trades.length,
        })),
        survival,
      });
    } catch (err: any) {
      return NextResponse.json(
        { error: err?.message || "Combo optimization failed" },
        { status: 500 }
      );
    }
  });
}
EOF
echo done