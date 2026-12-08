import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { runWithBinaryTenant } from "@/lib/tenant";
import { getActiveAccountView, getBinaryBotConfig, getBinaryEngineState } from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

const HEADERS = [
  "id",
  "accountMode",
  "contractId",
  "symbol",
  "direction",
  "timeframe",
  "stakeUsd",
  "payoutPct",
  "entrySpot",
  "exitSpot",
  "openTime",
  "expiryTime",
  "settledTime",
  "result",
  "netPnlUsd",
  "strategy",
  "confidence",
];

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  const gate = await requireUser(req);
  if (!gate.ok) return gate.response;

  try {
    const { csv, filename } = await runWithBinaryTenant(gate.user.tenantId, async () => {
      const [config, state, localAcc] = await Promise.all([
        getBinaryBotConfig(),
        getBinaryEngineState(),
        getLocalBinaryDemoAccount(),
      ]);
      const view = getActiveAccountView(config, state, localAcc);
      const rows = [...view.closedTrades].sort(
        (a, b) => Number(a.settledTime) - Number(b.settledTime)
      );
      const lines = [
        HEADERS.join(","),
        ...rows.map((t) =>
          [
            t.id,
            t.accountMode,
            t.contractId,
            t.symbol,
            t.direction,
            t.timeframe,
            t.stakeUsd,
            t.payoutPct,
            t.entrySpot,
            t.exitSpot,
            t.openTime && new Date(Number(t.openTime)).toISOString(),
            t.expiryTime && new Date(Number(t.expiryTime)).toISOString(),
            t.settledTime && new Date(Number(t.settledTime)).toISOString(),
            t.result,
            t.netPnlUsd,
            t.strategy,
            t.confidence,
          ]
            .map(cell)
            .join(",")
        ),
      ];
      const stamp = new Date().toISOString().slice(0, 10);
      return {
        csv: lines.join("\n") + "\n",
        filename: `${gate.user.username}-trades-${stamp}.csv`,
      };
    });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Could not export trades" },
      { status: 500 }
    );
  }
}
