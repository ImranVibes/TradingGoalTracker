import { NextRequest, NextResponse } from "next/server";
import { withQuotexTenant } from "@/lib/quotexAuth";
import { callQuotexBridge, loadQuotexConfigAsync, toQxConfigView } from "@/lib/quotexBridge";
import type { QxBridgeSnapshot } from "@/lib/quotexClient";
import { getLastQxScanReport, getQxBotConfig } from "@/lib/quotexScanner";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withQuotexTenant(req, async () => {
    const config = await loadQuotexConfigAsync();
    const [bridge, report, botConfig] = await Promise.all([
      callQuotexBridge<QxBridgeSnapshot>("/health", { method: "GET" }),
      getLastQxScanReport().catch(() => null),
      getQxBotConfig().catch(() => null),
    ]);
    return NextResponse.json({
      config: toQxConfigView(config),
      bridge: bridge.data,
      lastScanAt: report?.generatedAt || null,
      lastScanCharts: report?.chartsScanned || 0,
      botConfig,
    });
  });
}
