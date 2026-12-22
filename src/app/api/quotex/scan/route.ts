import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { loadQuotexConfigAsync } from "@/lib/quotexBridge";
import { getQuotexPayouts } from "@/lib/quotexClient";
import {
  getLastQxScanReport,
  getQxBotConfig,
  loadQxOptimizerStore,
  runQuotexScan,
  saveLastQxScanReport,
} from "@/lib/quotexScanner";
import { QX_TIMEFRAMES, type QxStrategySettings } from "@/lib/quotexStrategy";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SettingsSchema = z.object({
  emaFast: z.number().min(2).max(40).optional(),
  emaSlow: z.number().min(3).max(80).optional(),
  emaTrend: z.number().min(5).max(150).optional(),
  rsiPeriod: z.number().min(5).max(30).optional(),
  rsiCallMin: z.number().min(50).max(80).optional(),
  rsiPutMax: z.number().min(20).max(50).optional(),
  bbPeriod: z.number().min(8).max(40).optional(),
  bbStd: z.number().min(1).max(3.5).optional(),
  atrPeriod: z.number().min(5).max(30).optional(),
  wickMinPct: z.number().min(0.1).max(0.9).optional(),
  sweepLookback: z.number().min(5).max(60).optional(),
  minConfidence: z.number().min(50).max(98).optional(),
  expiryBars: z.number().min(1).max(4).optional(),
  sessionStartUtc: z.number().min(0).max(23).optional(),
  sessionEndUtc: z.number().min(0).max(24).optional(),
});

const ScanSchema = z.object({
  pairs: z.array(z.string().regex(/^[A-Za-z0-9_]{3,20}$/)).max(16).optional(),
  timeframes: z.array(z.string()).max(15).optional(),
  minPayoutPct: z.number().min(50).max(100).optional(),
  includeOtc: z.boolean().optional(),
  useApplied: z.boolean().optional(),
  settings: SettingsSchema.optional(),
});

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const report = await getLastQxScanReport();
    return NextResponse.json({ success: true, report });
  });
}

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      body = {};
    }
    const parsed = ScanSchema.safeParse(body || {});
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid scan request" },
        { status: 400 }
      );
    }
    const data = parsed.data;
    try {
      const [config, botConfig, payoutsRes, store] = await Promise.all([
        loadQuotexConfigAsync(),
        getQxBotConfig(),
        getQuotexPayouts().catch(() => ({ connected: false, isWeekend: false, payouts: [] })),
        loadQxOptimizerStore(),
      ]);

      const pairs = (data.pairs && data.pairs.length > 0 ? data.pairs : botConfig.pairs.length > 0 ? botConfig.pairs : config.monitorPairs)
        .map((p) => p.toUpperCase())
        .slice(0, 16);
      const validTfs = new Set(QX_TIMEFRAMES.map((t) => t.id));
      const timeframes = (data.timeframes && data.timeframes.length > 0 ? data.timeframes : botConfig.timeframes).filter((t) => validTfs.has(t));
      const minPayoutPct = data.minPayoutPct ?? botConfig.minPayoutPct ?? config.minPayoutPct;
      const includeOtc = data.includeOtc ?? config.includeOtc;
      const useApplied = data.useApplied !== false;

      const payoutBySymbol: Record<string, { payoutPct: number; payoutKnown: boolean; isOtc: boolean; isOpen: boolean }> = {};
      for (const item of payoutsRes.payouts) {
        payoutBySymbol[String(item.symbol).toUpperCase()] = {
          payoutPct: Number(item.payoutPct) || 0,
          payoutKnown: Boolean(item.livePayoutKnown ?? item.payoutPct > 0),
          isOtc: Boolean(item.isOtc),
          isOpen: item.isOpen !== false,
        };
      }

      const settingsByPairTf: Record<string, Record<string, Partial<QxStrategySettings>>> = {};
      if (useApplied) {
        for (const pair of pairs) {
          const appliedPair = store.applied[pair];
          if (!appliedPair) continue;
          settingsByPairTf[pair] = {};
          for (const [tfId, entry] of Object.entries(appliedPair)) {
            if (entry?.settings) settingsByPairTf[pair][tfId] = entry.settings;
          }
          if (Object.keys(settingsByPairTf[pair]).length === 0) delete settingsByPairTf[pair];
        }
      }

      const report = await runQuotexScan({
        pairs,
        timeframes,
        settings: data.settings as Partial<QxStrategySettings> | undefined,
        minPayoutPct,
        includeOtc,
        payoutBySymbol,
        settingsByPairTf,
        concurrency: 4,
      });
      await saveLastQxScanReport(report);
      return NextResponse.json({ success: true, report });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || "Scan failed" },
        { status: 500 }
      );
    }
  });
}
