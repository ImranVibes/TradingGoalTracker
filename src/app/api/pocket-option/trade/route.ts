import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { callPocketOptionBridge, savePocketOptionConfig } from "@/lib/pocketOptionBridge";

export const dynamic = "force-dynamic";

const TradeSchema = z.object({
  asset: z.string().regex(/^[#A-Za-z0-9_/-]{3,24}$/),
  direction: z.enum(["CALL", "PUT"]),
  amount: z.number().min(1).max(20000),
  durationSec: z.number().int().min(5).max(14400),
});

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

    const bridge = await callPocketOptionBridge<Record<string, unknown>>("/trade", {
      method: "POST",
      body: JSON.stringify(parsed.data),
    });

    return NextResponse.json(bridge.data, { status: bridge.ok ? 200 : bridge.status });
  });
}
