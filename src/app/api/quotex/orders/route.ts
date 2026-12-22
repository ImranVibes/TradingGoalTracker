import { NextRequest, NextResponse } from "next/server";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { getQuotexHealth, getQuotexOrders } from "@/lib/quotexClient";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const [orders, health] = await Promise.all([
      getQuotexOrders().catch(() => []),
      getQuotexHealth().catch(() => ({} as Record<string, unknown>)),
    ]);
    return NextResponse.json({
      success: true,
      orders,
      connected: Boolean((health as any).connected),
      balance: Number((health as any).balance) || 0,
      currency: (health as any).currency || "USD",
      accountMode: (health as any).accountMode || "DEMO",
      logs: (health as any).logs || [],
    });
  });
}
