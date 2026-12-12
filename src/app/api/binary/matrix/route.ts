import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  applyMatrixToBotConfig,
  calibrateSymbolMatrix,
  getBinaryMarketMatrix,
} from "@/lib/binaryMatrixDb";
import { getBinaryBotConfig, saveBinaryBotConfig } from "@/lib/binaryEngineRunner";
import { fetchDerivActiveSymbols, isStructurallyNonBinarySymbol } from "@/lib/derivClient";
import { getPocketOptionAssets } from "@/lib/binaryPocketOption";
import { ALL_BINARY_STRATEGIES, type BinaryTimeframe } from "@/lib/binaryStrategy";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const MatrixActionSchema = z.object({
  action: z.enum(["calibrate", "calibrate_all", "apply", "sync_and_calibrate_all"]),
  symbol: z.string().optional(),
  symbols: z.array(z.string()).optional(),
  candleCount: z.number().int().min(500).max(5000).default(5000),
  minWinRate: z.number().min(45).max(85).optional(),
  autoApply: z.boolean().default(true),
});

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const matrix = await getBinaryMarketMatrix();
    return NextResponse.json({ success: true, matrix });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load market matrix" },
      { status: 500 }
    );
  }
  });
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const raw = await req.json();
    const parsed = MatrixActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid matrix request" },
        { status: 400 }
      );
    }

    const { action, symbol, symbols: requestedSymbols, candleCount, minWinRate, autoApply } =
      parsed.data;

    if (action === "apply") {
      const res = await applyMatrixToBotConfig(symbol ? [symbol] : undefined);
      return NextResponse.json({ success: true, ...res });
    }

    let config = await getBinaryBotConfig();
    const effectiveMinWinRate = minWinRate ?? config.calibrationMinWinRate ?? 60;
    const defaultTfs = (
      config.allowedTimeframes && config.allowedTimeframes.length > 0
        ? config.allowedTimeframes
        : ["1m", "2m", "3m", "5m"]
    ) as BinaryTimeframe[];

    if (action === "sync_and_calibrate_all") {
      const allActive =
        config.accountMode === "POCKET_OPTION"
          ? (await getPocketOptionAssets().catch(() => [])).map((a) => ({
              symbol: a.symbol,
              label: a.isOtc ? `${a.symbol.replace(/_otc$/i, "")} (OTC)` : a.symbol,
            }))
          : await fetchDerivActiveSymbols(config.derivAppId);
      const existingMap = new Map(config.symbolConfigs.map((s) => [s.symbol, s]));
      const allStratIds = ALL_BINARY_STRATEGIES.map((s) => s.id);
      const nextConfigs = [...config.symbolConfigs];

      for (const m of allActive) {
        // Boom/Crash and crypto have no intraday Rise/Fall. Range Break (RB*) does offer it.
        if (config.accountMode !== "POCKET_OPTION" && isStructurallyNonBinarySymbol(m.symbol)) continue;
        if (!existingMap.has(m.symbol) && nextConfigs.length < 150) {
          nextConfigs.push({
            symbol: m.symbol,
            label: m.label || m.symbol,
            timeframes: defaultTfs,
            enabledStrategies: allStratIds,
          });
        }
      }
      config = await saveBinaryBotConfig({ symbolConfigs: nextConfigs });
    }

    const targets = symbol
      ? [symbol]
      : requestedSymbols && requestedSymbols.length > 0
      ? requestedSymbols.slice(0, 100)
      : config.symbolConfigs
          .map((s) => s.symbol)
          .filter((sym) => !isStructurallyNonBinarySymbol(sym))
          .slice(0, 100);

    const results = [];
    // Process in parallel chunks of 5 for fast calibration across all Deriv markets
    for (let i = 0; i < targets.length; i += 5) {
      const chunk = targets.slice(i, i + 5);
      const chunkRes = await Promise.allSettled(
        chunk.map((sym) => calibrateSymbolMatrix(sym, candleCount, effectiveMinWinRate))
      );
      for (const r of chunkRes) {
        if (r.status === "fulfilled") results.push(r.value);
      }
    }

    let applied = 0;
    if (autoApply && results.length > 0) {
      const appRes = await applyMatrixToBotConfig(targets);
      applied = appRes.updatedCount;
    }

    const matrix = await getBinaryMarketMatrix();
    const latestConfig = await getBinaryBotConfig();
    const qualifiedCount = latestConfig.symbolConfigs.filter(
      (s) => s.timeframes.length > 0 && s.enabledStrategies.length > 0
    ).length;

    return NextResponse.json({
      success: true,
      calibratedCount: results.length,
      appliedCount: applied,
      totalMarkets: latestConfig.symbolConfigs.length,
      qualifiedMarkets: qualifiedCount,
      skippedWeakMarkets: latestConfig.symbolConfigs.length - qualifiedCount,
      matrix,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Matrix calibration error" },
      { status: 500 }
    );
  }
  });
}
