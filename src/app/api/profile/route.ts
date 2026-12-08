import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/session";
import { getUserById, listUsers, toPublicUser, updateUser } from "@/lib/users";
import { runWithBinaryTenant } from "@/lib/tenant";
import { getActiveAccountView, getBinaryBotConfig, getBinaryEngineState } from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

const ProfileUpdateSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    email: z.string().max(160).optional(),
    username: z.string().min(3).max(32).optional(),
  })
  .strict();

async function loadProfile(userId: string) {
  const user = await getUserById(userId);
  if (!user) return null;
  const allUsers = await listUsers();
  const referrals = allUsers.filter(
    (u) => u.referredBy && u.referredBy === user.referralCode && u.id !== user.id
  );
  const referrer = user.referredBy
    ? allUsers.find((u) => u.referralCode === user.referredBy) || null
    : null;

  const binary = await runWithBinaryTenant(user.tenantId, async () => {
    const [config, state, localAcc] = await Promise.all([
      getBinaryBotConfig(),
      getBinaryEngineState(),
      getLocalBinaryDemoAccount(),
    ]);
    const view = getActiveAccountView(config, state, localAcc);
    const closed = view.closedTrades;
    return {
      accountMode: config.accountMode,
      autoTradeEnabled: Boolean(config.autoTradeEnabled),
      balance: Number(view.balance || 0),
      openContracts: view.openContracts.length,
      closedTrades: closed.length,
      wins: closed.filter((t) => t.result === "WIN").length,
      losses: closed.filter((t) => t.result === "LOSS").length,
      netPnl: Number(
        closed.reduce((sum, t) => sum + (Number(t.netPnlUsd) || 0), 0).toFixed(2)
      ),
    };
  });

  return {
    user: toPublicUser(user),
    referrals: {
      code: user.referralCode,
      count: referrals.length,
      referredBy: referrer ? referrer.username : null,
    },
    binary,
  };
}

export async function GET(req: NextRequest) {
  const gate = await requireUser(req);
  if (!gate.ok) return gate.response;
  try {
    const profile = await loadProfile(gate.user.id);
    if (!profile) {
      return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, ...profile });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load profile" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const gate = await requireUser(req);
  if (!gate.ok) return gate.response;
  try {
    const parsed = ProfileUpdateSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid profile update" },
        { status: 400 }
      );
    }
    if (Object.keys(parsed.data).length === 0) {
      return NextResponse.json({ success: false, error: "Nothing to update" }, { status: 400 });
    }
    const result = await updateUser(gate.user.id, parsed.data);
    if (!result.ok || !result.user) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }
    const profile = await loadProfile(gate.user.id);
    return NextResponse.json({ success: true, ...(profile || {}) });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update profile" },
      { status: 500 }
    );
  }
}
