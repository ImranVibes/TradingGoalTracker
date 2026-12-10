import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import {
  callPocketOptionBridge,
  loadPocketOptionConfig,
  maskSsid,
} from "@/lib/pocketOptionBridge";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const config = loadPocketOptionConfig();
    const bridge = await callPocketOptionBridge<Record<string, unknown>>("/health", {
      method: "GET",
    });

    return NextResponse.json({
      config: {
        accountMode: config.accountMode,
        hasSsid: Boolean(config.ssid),
        maskedSsid: maskSsid(config.ssid),
        tournamentId: config.tournamentId,
        activeSymbol: config.activeSymbol,
        defaultStakeUsd: config.defaultStakeUsd,
        defaultDurationSec: config.defaultDurationSec,
      },
      bridge: bridge.data,
    });
  });
}
