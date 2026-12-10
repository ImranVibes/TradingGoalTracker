import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { callPocketOptionBridge } from "@/lib/pocketOptionBridge";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const bridge = await callPocketOptionBridge<Record<string, unknown>>("/disconnect", {
      method: "POST",
    });
    return NextResponse.json({ ok: bridge.ok, bridge: bridge.data }, { status: bridge.ok ? 200 : bridge.status });
  });
}
