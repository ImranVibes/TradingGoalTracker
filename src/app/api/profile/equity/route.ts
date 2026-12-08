import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { runWithBinaryTenant } from "@/lib/tenant";
import { getActiveAccountView, getBinaryBotConfig, getBinaryEngineState } from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireUser(req);
  if (!gate.ok) return gate.response;

  try {
    const data = await runWithBinaryTenant(gate.user.tenantId, async () => {
      const [config, state, localAcc] = await Promise.all([
        getBinaryBotConfig(),
        getBinaryEngineState(),
        getLocalBinaryDemoAccount(),
      ]);
      const view = getActiveAccountView(config, state, localAcc);
      const closed = [...view.closedTrades].sort(
        (a, b) => Number(a.settledTime) - Number(b.settledTime)
      );
      const totalPnl = closed.reduce((sum, t) => sum + (Number(t.netPnlUsd) || 0), 0);
      const startingEquity = Number((Number(view.balance || 0) - totalPnl).toFixed(2));

      let running = startingEquity;
      const points = closed.map((t) => {
        running += Number(t.netPnlUsd) || 0;
        return {
          t: Number(t.settledTime) || 0,
          equity: Number(running.toFixed(2)),
          pnl: Number((Number(t.netPnlUsd) || 0).toFixed(2)),
          symbol: t.symbol,
          result: t.result,
        };
      });

      return {
        startingEquity,
        balance: Number(view.balance || 0),
        trades: closed.length,
        points: [
          {
            t: closed[0] ? Number(closed[0].settledTime) - 1 : Date.now(),
            equity: startingEquity,
            pnl: 0,
            symbol: "-",
            result: "START",
          },
          ...points,
        ],
      };
    });

    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Could not build the equity curve" },
      { status: 500 }
    );
  }
}
