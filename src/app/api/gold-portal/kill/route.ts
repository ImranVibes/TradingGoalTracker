import { NextRequest, NextResponse } from "next/server";
import { getGoldMt5Config, getMt5GoldSnapshot, closeMt5GoldPosition } from "@/lib/goldMt5";
import { getGoldExnessConfig, getExnessGoldSnapshot, closeExnessGoldPosition } from "@/lib/goldExness";
import { getGoldPortalConfig, saveGoldPortalConfig, getGoldEngineState, saveGoldEngineState } from "@/lib/goldEngine";
import { sendGoldTelegramMessage } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

/**
 * One-click kill switch: halt the engine and (optionally) flatten every open gold position.
 * Halting always wins over flattening: if a close fails, the bot still stops trading.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const flatten = body?.flatten !== false;
    const reason = String(body?.reason || "Manual kill switch");

    const config = await getGoldPortalConfig();
    // OFF halts every signal path: no auto order and no semi-auto prompt.
    const updated = await saveGoldPortalConfig({ mode: "OFF" });

    const state = await getGoldEngineState();
    const closed: Array<{ ticket: string; ok: boolean; error?: string }> = [];

    if (flatten) {
      const exnessCfg = await getGoldExnessConfig().catch(() => null);
      if (exnessCfg?.enabled && exnessCfg.apiKey && exnessCfg.accountId) {
        try {
          const snap = await getExnessGoldSnapshot(exnessCfg);
          for (const p of snap.positions || []) {
            try {
              await closeExnessGoldPosition(exnessCfg, Number(p.positionId), 100);
              closed.push({ ticket: `exn_${p.positionId}`, ok: true });
            } catch (err: any) {
              closed.push({ ticket: `exn_${p.positionId}`, ok: false, error: err?.message || "close failed" });
            }
          }
        } catch (err: any) {
          closed.push({ ticket: "exness_snapshot", ok: false, error: err?.message || "snapshot failed" });
        }
      }

      const mt5Cfg = await getGoldMt5Config().catch(() => null);
      if (mt5Cfg?.enabled && mt5Cfg.login && mt5Cfg.server) {
        try {
          const snap = await getMt5GoldSnapshot(mt5Cfg);
          for (const p of snap.positions || []) {
            try {
              await closeMt5GoldPosition(mt5Cfg, Number(p.positionId), 100);
              closed.push({ ticket: String(p.positionId), ok: true });
            } catch (err: any) {
              closed.push({ ticket: String(p.positionId), ok: false, error: err?.message || "close failed" });
            }
          }
        } catch (err: any) {
          closed.push({ ticket: "snapshot", ok: false, error: err?.message || "snapshot failed" });
        }
      }
    }

    state.auditLog.unshift({
      id: `kill_${Date.now()}`,
      timestamp: Date.now(),
      type: "RISK_GUARD",
      message: `KILL SWITCH engaged (${reason})${flatten ? ` - closed ${closed.filter((c) => c.ok).length} position(s)` : ""}`,
    });
    await saveGoldEngineState(state);

    void sendGoldTelegramMessage(
      `🛑 <b>Gold Kill Switch Engaged</b>\n${reason}\nEngine halted${flatten ? `, ${closed.filter((c) => c.ok).length} position(s) closed` : ""}`
    ).catch(() => {});

    return NextResponse.json({
      success: true,
      halted: true,
      flattened: flatten,
      closed,
      mode: updated.mode,
      failed: closed.filter((c) => !c.ok).length,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Kill switch failed" }, { status: 500 });
  }
}