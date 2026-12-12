import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import {
  callPocketOptionBridge,
  loadPocketOptionConfigAsync,
  toPoConfigView,
} from "@/lib/pocketOptionBridge";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const config = await loadPocketOptionConfigAsync();
    const bridge = await callPocketOptionBridge<Record<string, unknown>>("/health", {
      method: "GET",
    });

    return NextResponse.json({
      config: toPoConfigView(config),
      bridge: bridge.data,
    });
  });
}
