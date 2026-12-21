import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { loadCandlesForTf } from "@/lib/btDataStore";
import { parsePineInputs, runBacktest, runGridOptimizer } from "@/lib/btEngine";
import { BT_TIMEFRAMES, type BtInputDef, type BtLanguage, type BtRunOptions, type BtSweepSpec, type BtTimeframe } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const symbol = String(body.symbol || "XAUUSD").toUpperCase();
    const tfRaw = String(body.timeframe || "5m") as BtTimeframe;
    const timeframe: BtTimeframe = BT_TIMEFRAMES.includes(tfRaw) ? tfRaw : "5m";
    const fromTime = body.fromTime ? Number(body.fromTime) : undefined;
    const toTime = body.toTime ? Number(body.toTime) : undefined;
    const langRaw = String(body.language || "PINE").toUpperCase();
    const language: BtLanguage = ["PINE", "JS", "PYTHON", "MQL5"].includes(langRaw) ? (langRaw as BtLanguage) : "PINE";
    const code = String(body.code || "");
    const inputs = (body.inputs && typeof body.inputs === "object" ? body.inputs : {}) as Record<string, number | boolean | string>;

    const opts: BtRunOptions = {
      initialBalance: Math.max(10, Number(body.options?.initialBalance ?? 100)),
      lotSize: Math.max(0.01, Number(body.options?.lotSize ?? 0.01)),
      brokerProfileId: String(body.options?.brokerProfileId ?? "axi_premium"),
      customSpreadUsd: body.options?.customSpreadUsd !== undefined ? Number(body.options.customSpreadUsd) : undefined,
      customCommission: body.options?.customCommission !== undefined ? Number(body.options.customCommission) : undefined,
      customSlippage: body.options?.customSlippage !== undefined ? Number(body.options.customSlippage) : undefined,
      isOosSplitPct: Number(body.options?.isOosSplitPct ?? 70),
      newsFilterEnabled: Boolean(body.options?.newsFilterEnabled ?? false),
      newsHighMins: Number(body.options?.newsHighMins ?? 45),
      newsMedMins: Number(body.options?.newsMedMins ?? 15),
      lossStreakPauseEnabled: Boolean(body.options?.lossStreakPauseEnabled ?? false),
      lossStreakPauseAfter: Number(body.options?.lossStreakPauseAfter ?? 3),
      lossStreakPauseHours: Number(body.options?.lossStreakPauseHours ?? 4),
    };

    const rawCandles = loadCandlesForTf(symbol, timeframe, fromTime, toTime);
    const MAX_RUN_BARS = 120_000;
    const candles = rawCandles.length > MAX_RUN_BARS ? rawCandles.slice(-MAX_RUN_BARS) : rawCandles;
    if (candles.length < 30) {
      return NextResponse.json(
        { success: false, error: `Only ${candles.length} ${timeframe} candles available. Click "Sync Data" or upload a CSV in Data Manager.` },
        { status: 400 }
      );
    }

    if (body.mode === "optimize") {
      const isAdmin = auth.user.role === "ADMIN";
      const maxCombos = Math.min(isAdmin ? 250_000 : 10_000, Math.max(1, Number(body.maxCombos ?? (isAdmin ? 15_000 : 2_000))));
      const defs: BtInputDef[] = Array.isArray(body.inputDefs) && body.inputDefs.length > 0
        ? body.inputDefs
        : parsePineInputs(code);
      const sweeps = (body.sweeps && typeof body.sweeps === "object" ? body.sweeps : {}) as Record<string, BtSweepSpec>;
      const minTrades = Math.max(0, Number(body.minTrades ?? 10));
      const rankBy = (["oosPf", "oosNet", "overallNet", "overallPf"].includes(body.rankBy) ? body.rankBy : "oosPf") as "oosPf" | "oosNet" | "overallNet" | "overallPf";
      const opt = runGridOptimizer(candles, language, code, defs, inputs, sweeps, opts, symbol, timeframe, maxCombos, minTrades, rankBy);
      return NextResponse.json({ success: true, mode: "optimize", ...opt });
    }

    const result = runBacktest(candles, language, code, inputs, opts, symbol, timeframe, true);
    return NextResponse.json({ success: result.ok, mode: "single", result, candles: candles.slice(-2500) });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Backtest failed" }, { status: 500 });
  }
}
