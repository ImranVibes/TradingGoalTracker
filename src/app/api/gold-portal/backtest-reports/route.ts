import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import {
  deleteBacktestReport,
  listBacktestReports,
  saveBacktestReport,
} from "@/lib/goldBacktestReports";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const reports = await listBacktestReports(auth.user.id);
    return NextResponse.json({ success: true, reports });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load saved reports" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();

    if (body.action === "save") {
      const { reports, saved } = await saveBacktestReport(
        {
          mode: body.mode || "combined",
          timeframe: String(body.timeframe || "15m"),
          candleCount: Number(body.candleCount || 0),
          fromDate: String(body.fromDate || ""),
          toDate: String(body.toDate || ""),
          dataSource: typeof body.dataSource === "string" ? body.dataSource : undefined,
          label: String(body.label || "Backtest Report").slice(0, 80),
          result: body.result ?? undefined,
          comparisons: Array.isArray(body.comparisons) ? body.comparisons : undefined,
          suite: Array.isArray(body.suite) ? body.suite : undefined,
          autoScan: body.autoScan ?? undefined,
        },
        auth.user.id
      );
      return NextResponse.json({ success: true, reports, saved });
    }

    if (body.action === "delete") {
      const id = String(body.id || "");
      const reports = await deleteBacktestReport(id, auth.user.id);
      return NextResponse.json({ success: true, reports });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to save backtest report" },
      { status: 500 }
    );
  }
}
