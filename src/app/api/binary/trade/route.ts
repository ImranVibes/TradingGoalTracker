import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  executeBinaryTradeNow,
  getBinaryBotConfig,
  getBinaryEngineState,
  runBinaryEngineCycle,
  saveBinaryEngineState,
  startBinaryBackgroundWorker,
  waitForBinaryCycleIdle,
} from "@/lib/binaryEngineRunner";
import {
  getLocalBinaryDemoAccount,
  resetLocalBinaryDemoAccount,
  saveLocalBinaryDemoAccount,
} from "@/lib/binaryDemoAccount";
import type { BinaryTimeframe } from "@/lib/binaryStrategy";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const TradeActionSchema = z.object({
  action: z.enum(["place_trade", "reset_local", "run_cycle", "clear_logs", "delete_trades"]),
  direction: z.enum(["CALL", "PUT"]).optional(),
  symbol: z.string().min(2).max(32).optional(),
  timeframe: z.enum(["1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "15m", "1h"]).optional(),
  durationMinutes: z.number().int().min(1).max(300).optional(),
  stakeUsd: z.number().min(0.35).max(10000).optional(),
  startingBalance: z.number().min(1).max(1000000).optional(),
  tradeIds: z.array(z.string()).optional(),
  deleteAll: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    startBinaryBackgroundWorker();
    const raw = await req.json();
    const parsed = TradeActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid trade action" },
        { status: 400 }
      );
    }

    const data = parsed.data;

    if (data.action === "reset_local") {
      const localAccount = await resetLocalBinaryDemoAccount(data.startingBalance || 10000);
      return NextResponse.json({ success: true, localAccount });
    }

    if (data.action === "clear_logs") {
      const state = await getBinaryEngineState();
      state.activityLog = [];
      state.logsClearedAt = Date.now();
      await saveBinaryEngineState(state, { replace: true });
      return NextResponse.json({ success: true });
    }

    if (data.action === "delete_trades") {
      await waitForBinaryCycleIdle();
      const [config, state, localAcc] = await Promise.all([
        getBinaryBotConfig(),
        getBinaryEngineState(),
        getLocalBinaryDemoAccount(),
      ]);
      const idSet = new Set(data.tradeIds || []);
      const delAll = Boolean(data.deleteAll);

      if (config.accountMode === "DERIV_DEMO") {
        state.derivDemoClosedTrades = delAll
          ? []
          : state.derivDemoClosedTrades.filter((t) => !idSet.has(t.id));
        // A deletion is intentional, so it must replace rather than merge with the stored list.
        await saveBinaryEngineState(state, { replace: true });
      } else if (config.accountMode === "DERIV_REAL") {
        state.derivRealClosedTrades = delAll
          ? []
          : state.derivRealClosedTrades.filter((t) => !idSet.has(t.id));
        await saveBinaryEngineState(state, { replace: true });
      } else if (config.accountMode === "POCKET_OPTION") {
        state.poClosedTrades = delAll
          ? []
          : state.poClosedTrades.filter((t) => !idSet.has(t.id));
        await saveBinaryEngineState(state, { replace: true });
      } else {
        localAcc.closedTrades = delAll
          ? []
          : localAcc.closedTrades.filter((t) => !idSet.has(t.id));
        await saveLocalBinaryDemoAccount(localAcc);
      }
      return NextResponse.json({ success: true });
    }

    if (data.action === "run_cycle") {
      const result = await runBinaryEngineCycle(data.symbol, data.timeframe as BinaryTimeframe);
      return NextResponse.json(result);
    }

    if (!data.direction) {
      return NextResponse.json(
        { success: false, error: "Direction (CALL or PUT) is required" },
        { status: 400 }
      );
    }

    const res = await executeBinaryTradeNow({
      direction: data.direction,
      symbol: data.symbol || "R_100",
      timeframe: (data.timeframe as BinaryTimeframe) || "1m",
      durationMinutes: data.durationMinutes || 1,
      stakeUsd: data.stakeUsd,
      strategy: "MANUAL",
      confidence: 100,
      reasons: ["Manual neural terminal execution"],
      isAuto: false,
    });

    if (!res.ok) {
      return NextResponse.json(
        { success: false, error: res.error || "Trade execution failed" },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, contract: res.contract });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Binary trade error" },
      { status: 500 }
    );
  }
  });
}
