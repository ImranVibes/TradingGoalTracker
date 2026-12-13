import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withBinaryTenant } from "@/lib/binaryAuth";
import {
  applyAutoScanSelections,
  clearPoAutoScanData,
  getLastPoAutoScanReport,
  runPocketOptionAutoScan,
} from "@/lib/pocketOptionAutoScan";
import { notifyPocketOptionError } from "@/lib/binaryTelegram";
import type { BinaryStrategyId, BinaryTimeframe } from "@/lib/binaryStrategy";

export const dynamic = "force-dynamic";

const TimeframeEnum = z.enum([
  "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "15m", "1h",
]);

const AutoScanPostSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("scan"),
    stream: z.boolean().optional().default(false),
    minPayoutPct: z.number().min(50).max(98).default(80),
    includeOtc: z.boolean().default(false),
    timeframes: z.array(TimeframeEnum).min(1).default(["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m"]),
    lookbackDays: z.number().int().min(1).max(7300).default(30),
    stakeUsd: z.number().min(1).max(10000).default(5),
    minConfidence: z.number().min(50).max(98).default(68),
    minWinRatePct: z.number().min(45).max(95).default(55),
    minTrades: z.number().int().min(1).max(500).default(5),
    maxPairs: z.number().int().min(1).max(50).default(40),
    targetPairs: z.array(z.string().min(2).max(32)).optional(),
    onlyStrategyId: z.string().optional(),
  }),
  z.object({
    action: z.literal("clear"),
  }),
  z.object({
    action: z.literal("apply"),
    includeOtc: z.boolean().default(false),
    autoSelectAll: z.boolean().default(false),
    selections: z
      .array(
        z.object({
          symbol: z.string().min(2).max(32),
          timeframe: TimeframeEnum,
          strategyId: z.string().min(2).max(64),
        })
      )
      .optional(),
  }),
]);

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const report = await getLastPoAutoScanReport();
    return NextResponse.json({ success: true, report });
  });
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    try {
      const body = await req.json();
      const parsed = AutoScanPostSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: parsed.error.issues[0]?.message || "Invalid auto-scan request" },
          { status: 400 }
        );
      }

      const data = parsed.data;
      if (data.action === "clear") {
        const cleared = await clearPoAutoScanData();
        return NextResponse.json({ success: true, ...cleared });
      }
      if (data.action === "scan") {
        const scanParams = {
          ...data,
          onlyStrategyId: data.onlyStrategyId as BinaryStrategyId | undefined,
        };
        if (data.stream) {
          const encoder = new TextEncoder();
          const stream = new ReadableStream({
            async start(controller) {
              const send = (payload: unknown) => {
                try {
                  controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
                } catch {
                  // stream closed
                }
              };
              try {
                const report = await runPocketOptionAutoScan(scanParams, (progress) => {
                  send({ type: "progress", progress });
                });
                send({ type: "done", report });
              } catch (err: any) {
                const errMsg = err?.message || "Auto-scan failed";
                void notifyPocketOptionError("Auto-Scan", errMsg);
                send({ type: "error", error: errMsg });
              } finally {
                try {
                  controller.close();
                } catch {}
              }
            },
          });
          return new NextResponse(stream, {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          });
        }
        const report = await runPocketOptionAutoScan(scanParams);
        return NextResponse.json({ success: true, report });
      }

      let selections = (data.selections || []).map((s) => ({
        symbol: s.symbol,
        timeframe: s.timeframe as BinaryTimeframe,
        strategyId: s.strategyId as BinaryStrategyId,
      }));

      if (data.autoSelectAll) {
        const last = await getLastPoAutoScanReport();
        if (!last) {
          return NextResponse.json(
            { success: false, error: "Run Auto-Scan first before Auto-Select All." },
            { status: 400 }
          );
        }
        selections = last.cells
          .filter((c) => c.profitable)
          .map((c) => ({
            symbol: c.symbol,
            timeframe: c.timeframe,
            strategyId: c.strategyId,
          }));
      }

      const config = await applyAutoScanSelections(selections, data.includeOtc);
      return NextResponse.json({
        success: true,
        appliedPairs: config.symbolConfigs.length,
        appliedCombos: selections.length,
        config,
      });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || "Auto-scan failed" },
        { status: 500 }
      );
    }
  });
}
