import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { getUserById, recordAudit } from "@/lib/users";
import { runWithBinaryTenant } from "@/lib/tenant";
import {
  getActiveAccountView,
  getBinaryBotConfig,
  getBinaryEngineState,
  saveBinaryBotConfig,
} from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

/**
 * Read-only support view of one member's desk, plus a pause/resume switch. It never
 * exposes API tokens: the config is projected down to the fields support needs.
 */
export async function GET(req: NextRequest, ctx: { params: { id: string } }) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  const id = String(ctx.params?.id || "");
  const target = await getUserById(id);
  if (!target) {
    return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
  }

  try {
    const data = await runWithBinaryTenant(target.tenantId, async () => {
      const [config, state, localAcc] = await Promise.all([
        getBinaryBotConfig(),
        getBinaryEngineState(),
        getLocalBinaryDemoAccount(),
      ]);
      const view = getActiveAccountView(config, state, localAcc);
      const todayKey = new Date().toISOString().slice(0, 10);
      const todayNetPnl = view.closedTrades
        .filter((t) => new Date(Number(t.settledTime) || 0).toISOString().slice(0, 10) === todayKey)
        .reduce((sum, t) => sum + (Number(t.netPnlUsd) || 0), 0);

      return {
        summary: {
          balance: Number(view.balance || 0),
          todayNetPnl: Number(todayNetPnl.toFixed(2)),
          openContracts: view.openContracts.length,
          closedTrades: view.closedTrades.length,
        },
        config: {
          accountMode: config.accountMode,
          autoTradeEnabled: Boolean(config.autoTradeEnabled),
          stakeUsd: config.stakeUsd,
          maxSingleStakeUsd: config.maxSingleStakeUsd,
          martingaleEnabled: config.martingaleEnabled,
          martingaleMaxSteps: config.martingaleMaxSteps,
          dailyStopLossValue: config.dailyStopLossValue,
          dailyTakeProfitValue: config.dailyTakeProfitValue,
          tradeMarketScope: config.tradeMarketScope,
          tradingSessions: config.tradingSessions,
          telegramEnabled: Boolean(config.telegramEnabled),
        },
        state: {
          riskHalt: state.riskHalt || null,
          noTradeReason: state.noTradeReason || null,
          lastActivity: state.activityLog?.[0]?.message || null,
        },
        openContracts: view.openContracts.slice(0, 10),
        closedTrades: view.closedTrades.slice(0, 20),
      };
    });

    return NextResponse.json({ success: true, user: { id: target.id, username: target.username }, ...data });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Could not load this desk" },
      { status: 500 }
    );
  }
}

const ActionSchema = z.object({ action: z.enum(["pause", "resume"]) });

export async function POST(req: NextRequest, ctx: { params: { id: string } }) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  const id = String(ctx.params?.id || "");
  const target = await getUserById(id);
  if (!target) {
    return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
  }

  const parsed = ActionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  }

  try {
    const resume = parsed.data.action === "resume";
    const saved = await runWithBinaryTenant(target.tenantId, () =>
      saveBinaryBotConfig({ autoTradeEnabled: resume })
    );
    await recordAudit({
      actorId: gate.user.id,
      actorUsername: gate.user.username,
      action: resume ? "DESK_RESUME" : "DESK_PAUSE",
      targetId: target.id,
      targetUsername: target.username,
      detail: `autoTradeEnabled=${saved.autoTradeEnabled}`,
    });
    return NextResponse.json({ success: true, autoTradeEnabled: saved.autoTradeEnabled });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Could not change this desk" },
      { status: 500 }
    );
  }
}
