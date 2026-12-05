import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  applyMatrixToBotConfig,
  calibrateSymbolMatrix,
  getBinaryMarketMatrix,
} from "@/lib/binaryMatrixDb";
import { getBinaryBotConfig } from "@/lib/binaryEngineRunner";

export const dynamic = "force-dynamic";

const MatrixActionSchema = z.object({
  action: z.enum(["calibrate", "apply"]),
  symbol: z.string().optional(), // if omitted on calibrate, calibrates all active watchlist symbols
  candleCount: z.number().int().min(500).max(5000).default(5000),
  minWinRate: z.number().min(45).max(85).default(56),
  autoApply: z.boolean().default(true),
});

export async function GET() {
  try {
    const matrix = await getBinaryMarketMatrix();
    return NextResponse.json({ success: true, matrix });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load market matrix" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json();
    const parsed = MatrixActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid matrix request" },
        { status: 400 }
      );
    }

    const { action, symbol, candleCount, minWinRate, autoApply } = parsed.data;

    if (action === "apply") {
      const res = await applyMatrixToBotConfig(symbol ? [symbol] : undefined);
      return NextResponse.json({ success: true, ...res });
    }

    const config = await getBinaryBotConfig();
    const targets = symbol
      ? [symbol]
      : config.symbolConfigs.map((s) => s.symbol).slice(0, 10);

    const results = [];
    for (const sym of targets) {
      try {
        const rec = await calibrateSymbolMatrix(sym, candleCount, minWinRate);
        results.push(rec);
      } catch (e: any) {
        console.error(`Matrix calibration failed for ${sym}:`, e?.message);
      }
    }

    let applied = 0;
    if (autoApply && results.length > 0) {
      const appRes = await applyMatrixToBotConfig(targets);
      applied = appRes.updatedCount;
    }

    const matrix = await getBinaryMarketMatrix();
    return NextResponse.json({
      success: true,
      calibratedCount: results.length,
      appliedCount: applied,
      matrix,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Matrix calibration error" },
      { status: 500 }
    );
  }
}
