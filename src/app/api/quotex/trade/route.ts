import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { placeQuotexTrade } from "@/lib/quotexClient";
import { loadQuotexConfigAsync, saveQuotexConfigAsync } from "@/lib/quotexBridge";

export const dynamic = "force-dynamic";

const TradeSchema = z.object({
  asset: z.string().regex(/^[A-Za-z0-9_]{3,20}$/),
  direction: z.enum(["CALL", "PUT"]),
  amount: z.number().min(1).max(20000),
  durationSec: z.number().int().min(5).max(14400),
});

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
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
    const p = parsed.data;
    const config = await loadQuotexConfigAsync();
    // Persist the last used trade defaults (separate per-tenant Quotex config).
    await saveQuotexConfigAsync({
      activeSymbol: p.asset.toUpperCase(),
      defaultStakeUsd: p.amount,
      defaultDurationSec: p.durationSec,
    }).catch(() => config);

    const res = await placeQuotexTrade({
      asset: p.asset.toUpperCase(),
      amountUsd: p.amount,
      direction: p.direction,
      durationSec: p.durationSec,
    });
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error || "Order rejected" }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      orderId: res.orderId,
      expiresAt: res.expiresAt,
      order: res.order,
      balance: res.balance,
    });
  });
}
