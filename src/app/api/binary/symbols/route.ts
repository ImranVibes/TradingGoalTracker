import { NextRequest, NextResponse } from "next/server";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivActiveSymbols } from "@/lib/derivClient";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const refresh = req.nextUrl.searchParams.get("refresh") === "1";
    const config = await getBinaryBotConfig();
    const symbols = await fetchDerivActiveSymbols(config.derivAppId, refresh);
    return NextResponse.json({ success: true, symbols });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load Deriv symbols" },
      { status: 500 }
    );
  }
  });
}
