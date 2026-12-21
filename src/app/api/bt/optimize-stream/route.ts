import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { loadCandlesForTf } from "@/lib/btDataStore";
import {
  buildOptimizerSummary,
  parsePineInputs,
  planOptimizerCombos,
  runBacktest,
} from "@/lib/btEngine";
import {
  BT_TIMEFRAMES,
  type BtComboRow,
  type BtInputDef,
  type BtLanguage,
  type BtRunOptions,
  type BtSweepSpec,
  type BtTimeframe,
} from "@/lib/btTypes";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const symbol = String(body.symbol || "XAUUSD").toUpperCase();
    const tfRaw = String(body.timeframe || "5m") as BtTimeframe;
    const timeframe: BtTimeframe = BT_TIMEFRAMES.includes(tfRaw) ? tfRaw : "5m";
    const fromTime = body.fromTime ? Number(body.fromTime) : undefined;
    const toTime = body.toTime ? Number(body.toTime) : undefined;
    const langRaw = String(body.language || "PINE").toUpperCase();
    const language: BtLanguage = ["PINE", "JS", "PYTHON", "MQL5"].includes(langRaw)
      ? (langRaw as BtLanguage)
      : "PINE";
    const code = String(body.code || "");
    const inputs = (body.inputs && typeof body.inputs === "object" ? body.inputs : {}) as Record<
      string,
      number | boolean | string
    >;

    const opts: BtRunOptions = {
      initialBalance: Math.max(10, Number(body.options?.initialBalance ?? 100)),
      lotSize: Math.max(0.01, Number(body.options?.lotSize ?? 0.01)),
      brokerProfileId: String(body.options?.brokerProfileId ?? "axi_premium"),
      customSpreadUsd:
        body.options?.customSpreadUsd !== undefined
          ? Number(body.options.customSpreadUsd)
          : undefined,
      customCommission:
        body.options?.customCommission !== undefined
          ? Number(body.options.customCommission)
          : undefined,
      customSlippage:
        body.options?.customSlippage !== undefined
          ? Number(body.options.customSlippage)
          : undefined,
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
    const candles =
      rawCandles.length > MAX_RUN_BARS ? rawCandles.slice(-MAX_RUN_BARS) : rawCandles;
    if (candles.length < 30) {
      return NextResponse.json(
        {
          success: false,
          error: `Only ${candles.length} ${timeframe} candles available. Click "Sync Data" or upload a CSV in Data Manager.`,
        },
        { status: 400 }
      );
    }

    const isAdmin = auth.user.role === "ADMIN";
    const hardCap = isAdmin ? 250_000 : 10_000;
    const maxCombos = Math.min(
      hardCap,
      Math.max(1, Number(body.maxCombos ?? (isAdmin ? 15_000 : 2_000)))
    );
    const defs: BtInputDef[] =
      Array.isArray(body.inputDefs) && body.inputDefs.length > 0
        ? body.inputDefs
        : parsePineInputs(code);
    const sweeps = (body.sweeps && typeof body.sweeps === "object" ? body.sweeps : {}) as Record<
      string,
      BtSweepSpec
    >;
    const minTrades = Math.max(0, Number(body.minTrades ?? 10));
    const rankBy = (
      ["oosPf", "oosNet", "overallNet", "overallPf"].includes(body.rankBy) ? body.rankBy : "oosPf"
    ) as "oosPf" | "oosNet" | "overallNet" | "overallPf";

    const encoder = new TextEncoder();
    const abortSignal = req.signal;

    const stream = new ReadableStream({
      async start(controller) {
        const write = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
          } catch {
            // Stream closed by client
          }
        };

        const startMs = Date.now();
        const { sweepKeys, totalPlanned, samplingMode, combos } = planOptimizerCombos(
          defs,
          inputs,
          sweeps,
          maxCombos
        );
        const targetCombos = combos.length;

        write({
          type: "start",
          totalPlanned,
          targetCombos,
          samplingMode,
          capped: totalPlanned > maxCombos,
        });

        const rows: BtComboRow[] = [];
        let bestRow: BtComboRow | null = null;
        let lastProgressAt = Date.now();
        let cancelled = false;

        for (let i = 0; i < combos.length; i++) {
          if (abortSignal.aborted) {
            cancelled = true;
            break;
          }

          const params = combos[i];
          const r = runBacktest(candles, language, code, params, opts, symbol, timeframe, false);
          if (r.ok) {
            const score =
              rankBy === "oosPf"
                ? r.outOfSample.profitFactor * Math.log10(Math.max(2, r.outOfSample.trades))
                : rankBy === "oosNet"
                  ? r.outOfSample.netProfit
                  : rankBy === "overallPf"
                    ? r.overall.profitFactor
                    : r.overall.netProfit;

            const row: BtComboRow = {
              params,
              overall: r.overall,
              inSample: r.inSample,
              outOfSample: r.outOfSample,
              score: Number(score.toFixed(4)),
            };
            rows.push(row);

            if (row.overall.trades >= minTrades) {
              if (!bestRow || row.score > bestRow.score) bestRow = row;
            }
          }

          const now = Date.now();
          if (now - lastProgressAt >= 250 || i === combos.length - 1) {
            const tested = i + 1;
            const elapsedMs = Math.max(1, now - startMs);
            const ratePerSec = tested / (elapsedMs / 1000);
            const remaining = Math.max(0, targetCombos - tested);
            const etaMs = ratePerSec > 0 ? Math.round((remaining / ratePerSec) * 1000) : 0;

            write({
              type: "progress",
              tested,
              targetCombos,
              totalPlanned,
              pct: Number(((tested / Math.max(1, targetCombos)) * 100).toFixed(1)),
              elapsedMs,
              etaMs,
              ratePerSec: Math.round(ratePerSec),
              samplingMode,
              best: bestRow
                ? {
                    oosPf: bestRow.outOfSample.profitFactor,
                    oosNet: bestRow.outOfSample.netProfit,
                    overallNet: bestRow.overall.netProfit,
                    trades: bestRow.overall.trades,
                    params: bestRow.params,
                  }
                : null,
            });

            lastProgressAt = now;
            // Yield to event loop so health checks, other API requests, and aborts stay responsive
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }

        const summary = buildOptimizerSummary(
          rows,
          sweepKeys,
          totalPlanned,
          maxCombos,
          minTrades,
          startMs,
          samplingMode,
          cancelled
        );

        write({
          type: "done",
          success: true,
          mode: "optimize",
          targetCombos,
          ...summary,
        });

        try {
          controller.close();
        } catch {
          // Already closed
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Optimization failed" },
      { status: 500 }
    );
  }
}
