import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { getQxBotConfig, saveQxBotConfig } from "@/lib/quotexScanner";
import { QX_TIMEFRAMES } from "@/lib/quotexStrategy";

export const dynamic = "force-dynamic";

const BotConfigSchema = z.object({
  enabled: z.boolean().optional(),
  pairs: z.array(z.string().regex(/^[A-Za-z0-9_]{3,20}$/)).max(16).optional(),
  timeframes: z.array(z.string()).max(15).optional(),
  minPayoutPct: z.number().min(50).max(100).optional(),
  minConfidence: z.number().min(50).max(98).optional(),
  stakeUsd: z.number().min(1).max(20000).optional(),
  maxTradesPerDay: z.number().int().min(1).max(500).optional(),
  dailyStopLossUsd: z.number().min(0).max(100000).optional(),
  dailyTakeProfitUsd: z.number().min(0).max(100000).optional(),
  cooldownSec: z.number().int().min(5).max(3600).optional(),
  martingaleEnabled: z.boolean().optional(),
  martingaleMultiplier: z.number().min(1).max(10).optional(),
  martingaleMaxSteps: z.number().int().min(0).max(8).optional(),
  martingaleMaxStakeUsd: z.number().min(1).max(100000).optional(),
  useOptimizedSettings: z.boolean().optional(),
  cycleSec: z.number().int().min(15).max(600).optional(),
});

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const config = await getQxBotConfig();
    return NextResponse.json({ success: true, config });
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
    const parsed = BotConfigSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid bot config" },
        { status: 400 }
      );
    }
    const patch = { ...parsed.data };
    if (patch.timeframes) {
      const valid = new Set(QX_TIMEFRAMES.map((t) => t.id));
      patch.timeframes = patch.timeframes.filter((t) => valid.has(t));
      if (patch.timeframes.length === 0) delete patch.timeframes;
    }
    const config = await saveQxBotConfig(patch);
    return NextResponse.json({ success: true, config });
  });
}
