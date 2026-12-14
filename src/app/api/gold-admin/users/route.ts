import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import {
  adminCreateGoldUser,
  deleteGoldUserByAdmin,
  ensureGoldAdmin,
  listGoldUsers,
  toPublicGoldUser,
  updateGoldUserByAdmin,
  type GoldUserStatus,
} from "@/lib/goldUsers";
import { getLocalDemoAccount } from "@/lib/goldDemoAccount";
import { getGoldExnessConfig } from "@/lib/goldExness";
import { getGoldMt5Config } from "@/lib/goldMt5";
import { getGoldPortalConfig } from "@/lib/goldEngine";
import { getLastGoldCycleResult } from "@/lib/goldEngineRunner";

export const dynamic = "force-dynamic";

async function buildUserMetrics(userId: string) {
  const [demo, exnessCfg, mt5Cfg, portalCfg] = await Promise.all([
    getLocalDemoAccount(userId).catch(() => null),
    getGoldExnessConfig(userId).catch(() => null),
    getGoldMt5Config(userId).catch(() => null),
    getGoldPortalConfig(userId).catch(() => null),
  ]);

  const cachedCycle = getLastGoldCycleResult(userId)?.result;
  const connectedTypes: string[] = [];
  if (demo) connectedTypes.push("Local Demo");
  if (exnessCfg?.apiKey && exnessCfg.accountId) {
    connectedTypes.push(exnessCfg.enabled ? "Exness (Active)" : "Exness (Saved)");
  }
  if (mt5Cfg?.login && mt5Cfg.server) {
    connectedTypes.push(mt5Cfg.enabled ? "MT5 (Active)" : "MT5 (Saved)");
  }

  const closed = demo?.closedTrades || [];
  let totalEarned = 0;
  let totalLost = 0;
  let wins = 0;
  for (const t of closed) {
    const pnl = Number(t.netPnl || 0);
    if (pnl > 0) {
      totalEarned += pnl;
      wins += 1;
    } else if (pnl < 0) {
      totalLost += Math.abs(pnl);
    }
  }

  const liveBalance = Number(
    cachedCycle?.telemetry?.balance ??
      cachedCycle?.localDemo?.metrics?.balance ??
      demo?.balance ??
      0
  );
  const liveEquity = Number(
    cachedCycle?.telemetry?.equity ??
      cachedCycle?.localDemo?.metrics?.equity ??
      demo?.balance ??
      0
  );

  return {
    balance: Number(liveBalance.toFixed(2)),
    equity: Number(liveEquity.toFixed(2)),
    totalEarned: Number(totalEarned.toFixed(2)),
    totalLost: Number(totalLost.toFixed(2)),
    netPnl: Number((totalEarned - totalLost).toFixed(2)),
    totalTrades: closed.length,
    winRate: closed.length > 0 ? Number(((wins / closed.length) * 100).toFixed(1)) : 0,
    connectedAccountsCount: connectedTypes.length,
    connectedAccounts: connectedTypes,
    botMode: portalCfg?.mode || "OFF",
    openPositionsCount: cachedCycle?.positions?.length ?? 0,
    dailyPnl: Number((cachedCycle?.localDemo?.metrics?.dailyPnl ?? 0).toFixed(2)),
    lastIssue: cachedCycle?.auditLog?.find((a: any) => a.type === "ERROR" || a.type === "RISK_GUARD")?.message || null,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireGoldAdmin(req);
  if (!auth.ok) return auth.response;

  await ensureGoldAdmin();
  const users = await listGoldUsers();
  const enriched = await Promise.all(
    users.map(async (u) => ({
      ...toPublicGoldUser(u),
      metrics: await buildUserMetrics(u.id),
    }))
  );

  return NextResponse.json({
    success: true,
    users: enriched,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireGoldAdmin(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");

  if (action === "create") {
    const res = await adminCreateGoldUser({
      actorId: auth.user.id,
      name: String(body.name || ""),
      email: String(body.email || ""),
      username: String(body.username || ""),
      password: String(body.password || ""),
      status: body.status as GoldUserStatus | undefined,
      notes: String(body.adminNotes || ""),
    });
    if (!res.ok) {
      return NextResponse.json({ success: false, error: res.error }, { status: 400 });
    }
    return NextResponse.json({ success: true, user: res.user }, { status: 201 });
  }

  const userId = String(body.userId || "").trim();
  if (!userId) {
    return NextResponse.json({ success: false, error: "userId is required" }, { status: 400 });
  }

  if (action === "approve") {
    const res = await updateGoldUserByAdmin(auth.user.id, userId, { status: "ACTIVE" });
    return res.ok
      ? NextResponse.json({ success: true, user: res.user })
      : NextResponse.json({ success: false, error: res.error }, { status: 400 });
  }

  if (action === "reject") {
    const res = await updateGoldUserByAdmin(auth.user.id, userId, { status: "REJECTED" });
    return res.ok
      ? NextResponse.json({ success: true, user: res.user })
      : NextResponse.json({ success: false, error: res.error }, { status: 400 });
  }

  if (action === "suspend") {
    const res = await updateGoldUserByAdmin(auth.user.id, userId, { status: "SUSPENDED" });
    return res.ok
      ? NextResponse.json({ success: true, user: res.user })
      : NextResponse.json({ success: false, error: res.error }, { status: 400 });
  }

  if (action === "update") {
    const res = await updateGoldUserByAdmin(auth.user.id, userId, {
      name: body.name,
      email: body.email,
      username: body.username,
      status: body.status,
      newPassword: body.newPassword,
      adminNotes: body.adminNotes,
      unlock: Boolean(body.unlock),
    });
    return res.ok
      ? NextResponse.json({ success: true, user: res.user })
      : NextResponse.json({ success: false, error: res.error }, { status: 400 });
  }

  if (action === "delete") {
    const res = await deleteGoldUserByAdmin(auth.user.id, userId);
    return res.ok
      ? NextResponse.json({ success: true })
      : NextResponse.json({ success: false, error: res.error }, { status: 400 });
  }

  return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
}
