import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { DEFAULT_GOLD_RISK, getGoldAudit, getGoldRiskSettings, saveGoldRiskSettings, type GoldRiskSettings } from "@/lib/goldRisk";

export const dynamic = "force-dynamic";

const NUMERIC_BOUNDS: Record<string, [number, number]> = {
  maxSpreadUsd: [0, 20],
  maxQuoteAgeSec: [5, 600],
  maxCandleAgeMin: [1, 240],
  maxOpenPositions: [1, 10],
  maxExposureUsd: [1, 1000000],
  maxRiskPerTradeUsd: [0.01, 100000],
  minRewardRisk: [0.5, 10],
  minFreeMarginPct: [0, 90],
  minMarginLevelPct: [0, 10000],
  maxDailyLossPct: [0.5, 100],
  maxConsecutiveLosses: [0, 50],
  rejectStreakLimit: [0, 50],
  rejectCooldownMins: [0, 1440],
  weekendGapBufferMins: [0, 720],
  contractSizeOz: [1, 1000],
};

function sanitize(body: Record<string, unknown>): Partial<GoldRiskSettings> {
  const out: Record<string, unknown> = {};
  for (const [key, [lo, hi]] of Object.entries(NUMERIC_BOUNDS)) {
    if (body[key] === undefined) continue;
    const n = Number(body[key]);
    if (!Number.isFinite(n)) continue;
    out[key] = Math.min(hi, Math.max(lo, n));
  }
  for (const key of ["requireStopLoss", "requireTakeProfit", "requireBrokerFeed", "newsBlackoutEnabled"]) {
    if (body[key] !== undefined) out[key] = Boolean(body[key]);
  }
  if (body.session && typeof body.session === "object") {
    const s = body.session as Record<string, unknown>;
    out.session = {
      allowAsian: Boolean(s.allowAsian),
      allowLondon: Boolean(s.allowLondon),
      allowNewYork: Boolean(s.allowNewYork),
      rolloverBufferMins: Math.min(120, Math.max(0, Number(s.rolloverBufferMins) || 0)),
    };
  }
  return out as Partial<GoldRiskSettings>;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const [settings, audit] = await Promise.all([getGoldRiskSettings(auth.user.id), getGoldAudit(40, auth.user.id)]);
    return NextResponse.json({ success: true, settings, defaults: DEFAULT_GOLD_RISK, audit });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to load risk settings" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const settings = await saveGoldRiskSettings(sanitize(body || {}), auth.user.id);
    return NextResponse.json({ success: true, settings });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Failed to save risk settings" }, { status: 500 });
  }
}