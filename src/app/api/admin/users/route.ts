import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import {
  createUser,
  generateUsername,
  listAudit,
  listUsers,
  recordAudit,
  toPublicUser,
} from "@/lib/users";
import { runWithBinaryTenant } from "@/lib/tenant";
import { getActiveAccountView, getBinaryBotConfig, getBinaryEngineState } from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

export interface BinaryAccountSummary {
  tenantId: string;
  accountMode: string;
  autoTradeEnabled: boolean;
  stakeUsd: number;
  balance: number;
  openContracts: number;
  closedTrades: number;
  wins: number;
  losses: number;
  netPnl: number;
  lastActivityAt: string | null;
}

async function summarizeTenant(tenantId: string): Promise<BinaryAccountSummary> {
  return runWithBinaryTenant(tenantId, async () => {
    const [config, state, localAcc] = await Promise.all([
      getBinaryBotConfig(),
      getBinaryEngineState(),
      getLocalBinaryDemoAccount(),
    ]);
    const view = getActiveAccountView(config, state, localAcc);
    const closed = view.closedTrades;
    const wins = closed.filter((t) => t.result === "WIN").length;
    const losses = closed.filter((t) => t.result === "LOSS").length;
    const netPnl = closed.reduce((sum, t) => sum + (Number(t.netPnlUsd) || 0), 0);
    const lastTs = Math.max(
      0,
      ...closed.map((t) => Number(t.settledTime) || 0),
      ...state.activityLog.slice(0, 1).map((l) => Number(l.timestamp) || 0)
    );
    return {
      tenantId,
      accountMode: config.accountMode,
      autoTradeEnabled: Boolean(config.autoTradeEnabled),
      stakeUsd: config.stakeUsd,
      balance: Number(view.balance || 0),
      openContracts: view.openContracts.length,
      closedTrades: closed.length,
      wins,
      losses,
      netPnl: Number(netPnl.toFixed(2)),
      lastActivityAt: lastTs ? new Date(lastTs).toISOString() : null,
    };
  });
}

const CreateUserSchema = z.object({
  username: z.string().max(32).optional(),
  name: z.string().max(80).optional(),
  email: z.string().max(160).optional(),
  password: z.string().min(6).max(128),
  role: z.enum(["ADMIN", "USER"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED", "PENDING"]).optional(),
  botAccess: z.boolean().optional(),
  referredBy: z.string().max(32).optional(),
  notes: z.string().max(500).optional(),
  limits: z
    .object({
      maxStakeUsd: z.number().min(0.35).max(5000).optional(),
      maxDailyLossUsd: z.number().min(1).max(50000).optional(),
      maxMartingaleSteps: z.number().min(1).max(5).optional(),
      maxOpenTrades: z.number().min(1).max(15).optional(),
    })
    .optional(),
});

export async function GET(req: NextRequest) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  try {
    const users = await listUsers();
    const summaries: Record<string, BinaryAccountSummary> = {};
    for (const user of users) {
      try {
        summaries[user.id] = await summarizeTenant(user.tenantId);
      } catch {
        // A single broken workspace must not hide the rest of the user list.
      }
    }
    const audit = await listAudit();
    return NextResponse.json({
      success: true,
      users: users.map((u) => ({ ...toPublicUser(u), binary: summaries[u.id] || null })),
      audit: audit.slice(0, 25),
      serverTime: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load users" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  try {
    const parsed = CreateUserSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid user details" },
        { status: 400 }
      );
    }
    const data = parsed.data;
    const username = (data.username || "").trim() || generateUsername(data.name || data.email || "user");
    const user = await createUser({
      username,
      name: data.name,
      email: data.email,
      password: data.password,
      role: data.role,
      status: data.status,
      botAccess: data.botAccess,
      limits: data.limits,
      // Default referral attribution goes to the admin who created the account.
      referredBy: data.referredBy || gate.user.referralCode,
      notes: data.notes,
    });

    await recordAudit({
      actorId: gate.user.id,
      actorUsername: gate.user.username,
      action: "USER_CREATE",
      targetId: user.id,
      targetUsername: user.username,
      detail: `role=${user.role} botAccess=${user.botAccess}`,
    });

    return NextResponse.json({ success: true, user: toPublicUser(user) });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to create user" },
      { status: 400 }
    );
  }
}
