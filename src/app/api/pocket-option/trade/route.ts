import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { savePocketOptionConfig } from "@/lib/pocketOptionBridge";
import {
  executeBinaryTradeNow,
  getBinaryBotConfig,
  saveBinaryBotConfig,
} from "@/lib/binaryEngineRunner";
import type { BinaryTimeframe } from "@/lib/binaryStrategy";

export const dynamic = "force-dynamic";

const TradeSchema = z.object({
  asset: z.string().regex(/^[#A-Za-z0-9_/-]{3,24}$/),
  direction: z.enum(["CALL", "PUT"]),
  amount: z.number().min(1).max(20000),
  durationSec: z.number().int().min(5).max(14400),
});

function secToTimeframe(sec: number): BinaryTimeframe {
  const mins = Math.round(sec / 60);
  if (mins <= 1) return "1m";
  if (mins === 2) return "2m";
  if (mins === 3) return "3m";
  if (mins === 4) return "4m";
  if (mins <= 5) return "5m";
  if (mins <= 10) return "10m";
  if (mins <= 15) return "15m";
  return "1h";
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = TradeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid trade parameters" },
        { status: 400 }
      );
    }

    savePocketOptionConfig({
      activeSymbol: parsed.data.asset,
      defaultStakeUsd: parsed.data.amount,
      defaultDurationSec: parsed.data.durationSec,
    });

    const cfg = await getBinaryBotConfig();
    if (cfg.accountMode !== "POCKET_OPTION") {
      await saveBinaryBotConfig({ accountMode: "POCKET_OPTION" });
    }

    const res = await executeBinaryTradeNow({
      symbol: parsed.data.asset,
      direction: parsed.data.direction,
      stakeUsd: parsed.data.amount,
      durationMinutes: Math.max(1, Math.round(parsed.data.durationSec / 60)),
      durationSecOverride: parsed.data.durationSec,
      timeframe: secToTimeframe(parsed.data.durationSec),
      strategy: "MANUAL_DESK",
      confidence: 100,
      reasons: ["Manual Quick Trade"],
      isAuto: false,
    });

    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error || "Order rejected" }, { status: 400 });
    }

    const orderId = res.contract?.id.replace(/^po_/, "") || "";
    return NextResponse.json({
      ok: true,
      orderId,
      contract: res.contract,
      order: { orderId },
    });
  });
}
