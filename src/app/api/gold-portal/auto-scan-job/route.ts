import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { getAutoScanJobState, startAutoScanJob, stopAutoScanJob } from "@/lib/goldAutoScanJob";
import type { GoldTimeframe } from "@/lib/goldConstants";
import type { SignalFrequencyMode } from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const job = await getAutoScanJobState(auth.user.id);
    return NextResponse.json({ success: true, job });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to read Auto-Scan job" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const action = String(body?.action || "start");

    if (action === "stop") {
      const job = await stopAutoScanJob(auth.user.id);
      return NextResponse.json({ success: true, job });
    }

    if (action === "start") {
      const timeframes = (Array.isArray(body?.timeframes) ? body.timeframes : []) as GoldTimeframe[];
      const scopeRaw = String(body?.scope || "BOTH").toUpperCase();
      const scope: "INTRADAY" | "SCALPING" | "BOTH" =
        scopeRaw === "INTRADAY" || scopeRaw === "SCALPING" ? scopeRaw : "BOTH";
      const yearsRaw = Number(body?.years || 1);
      const years: 1 | 2 | 3 = yearsRaw === 2 ? 2 : yearsRaw === 3 ? 3 : 1;
      const rawMinWr = body?.minWinRate !== undefined ? Number(body.minWinRate) : 65;
      const minWinRate = Number.isFinite(rawMinWr) ? (rawMinWr <= 0 ? 0 : Math.max(30, Math.min(95, rawMinWr))) : 65;

      const job = await startAutoScanJob({
        timeframes,
        scope,
        years,
        minWinRate,
        frequency: body?.frequency as SignalFrequencyMode | undefined,
        startingBalance: body?.startingBalance ? Number(body.startingBalance) : undefined,
        leverage: body?.leverage ? Number(body.leverage) : undefined,
        riskPct: body?.riskPct ? Number(body.riskPct) : undefined,
        spreadUsd: body?.spreadUsd !== undefined ? Number(body.spreadUsd) : undefined,
        commissionPerLot:
          body?.commissionPerLot !== undefined ? Number(body.commissionPerLot) : undefined,
        slippageUsd: body?.slippageUsd !== undefined ? Number(body.slippageUsd) : undefined,
      }, auth.user.id);

      return NextResponse.json({ success: true, job });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to manage Auto-Scan job" },
      { status: 500 }
    );
  }
}
