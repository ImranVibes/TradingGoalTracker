import { NextRequest, NextResponse } from "next/server";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { callQuotexBridge } from "@/lib/quotexBridge";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const bridge = await callQuotexBridge<Record<string, unknown>>("/disconnect", { method: "POST" });
    return NextResponse.json({
      ok: bridge.ok,
      bridge: bridge.data,
      error: bridge.ok ? undefined : bridge.data?.error,
    });
  });
}
