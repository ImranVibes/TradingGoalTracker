import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { getGoldMt5Config, getMt5GoldSnapshot, closeMt5GoldPosition } from "@/lib/goldMt5";
import { getGoldExnessConfig, getExnessGoldSnapshot, closeExnessGoldPosition } from "@/lib/goldExness";
import {
  getGoldBinanceConfig,
  getBinanceGoldSnapshot,
  closeBinanceGoldPosition,
  cancelAllBinanceGoldOrders,
} from "@/lib/goldBinance";
import { closeCTraderPosition, fetchAccountSnapshot, getActiveSelection, getValidAccessToken } from "@/lib/ctrader";
import { closeLocalDemoPosition, getLocalDemoAccount, saveLocalDemoAccount } from "@/lib/goldDemoAccount";
import { fetchFallbackGoldCandles } from "@/lib/ctrader";
import { getGoldPortalConfig, saveGoldPortalConfig, getGoldEngineState, saveGoldEngineState } from "@/lib/goldEngine";
import { sendGoldTelegramMessage } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

/**
 * One-click kill switch: halt the engine and (optionally) flatten every open gold position.
 * Halting always wins over flattening: if a close fails, the bot still stops trading.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;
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
              closed.push({ ticket: `mt5_${p.positionId}`, ok: true });
            } catch (err: any) {
              closed.push({ ticket: `mt5_${p.positionId}`, ok: false, error: err?.message || "close failed" });
            }
          }
        } catch (err: any) {
          closed.push({ ticket: "mt5_snapshot", ok: false, error: err?.message || "snapshot failed" });
        }
      }

      const binanceCfg = await getGoldBinanceConfig().catch(() => null);
      if (binanceCfg?.enabled && binanceCfg.apiKey && binanceCfg.encryptedSecret) {
        try {
          await cancelAllBinanceGoldOrders(binanceCfg).catch(() => {});
          const snap = await getBinanceGoldSnapshot(binanceCfg);
          for (const p of snap.positions || []) {
            try {
              await closeBinanceGoldPosition(binanceCfg, p.side, p.qty, 100);
              closed.push({ ticket: `bn_${p.symbol}_${p.side}`, ok: true });
            } catch (err: any) {
              closed.push({ ticket: `bn_${p.symbol}_${p.side}`, ok: false, error: err?.message || "close failed" });
            }
          }
        } catch (err: any) {
          closed.push({ ticket: "binance_snapshot", ok: false, error: err?.message || "snapshot failed" });
        }
      }

      try {
        const [accessToken, active] = await Promise.all([getValidAccessToken(), getActiveSelection()]);
        if (accessToken && active) {
          const snap = await fetchAccountSnapshot(active.ctidTraderAccountId, active.isLive, accessToken);
          for (const p of snap.positions || []) {
            try {
              await closeCTraderPosition({
                ctidTraderAccountId: active.ctidTraderAccountId,
                isLive: active.isLive,
                accessToken,
                positionId: p.positionId,
                volumeRaw: p.volumeRaw,
              });
              closed.push({ ticket: `ct_${p.positionId}`, ok: true });
            } catch (err: any) {
              closed.push({ ticket: `ct_${p.positionId}`, ok: false, error: err?.message || "close failed" });
            }
          }
        }
      } catch (err: any) {
        closed.push({ ticket: "ctrader_snapshot", ok: false, error: err?.message || "snapshot failed" });
      }

      try {
        const demoState = await getLocalDemoAccount();
        if (demoState.positions.length > 0 || demoState.pendingOrders.length > 0) {
          const candles = await fetchFallbackGoldCandles("1m", 3).catch(() => []);
          const midPrice = candles[candles.length - 1]?.close || demoState.positions[0]?.entryPrice || 2650;
          for (const p of [...demoState.positions]) {
            closeLocalDemoPosition(demoState, p.positionId, midPrice, 100, "Emergency Kill Switch");
            closed.push({ ticket: `demo_${p.positionId}`, ok: true });
          }
          demoState.pendingOrders = [];
          await saveLocalDemoAccount(demoState);
        }
      } catch (err: any) {
        closed.push({ ticket: "local_demo", ok: false, error: err?.message || "demo close failed" });
      }
    }

    state.auditLog.unshift({
      id: `kill_${Date.now()}`,
      timestamp: Date.now(),
      type: "RISK_GUARD",
      message: `KILL SWITCH engaged (${reason})${flatten ? ` - closed ${closed.filter((c) => c.ok).length} position(s)` : ""}`,
    });
    await saveGoldEngineState(state);

    const failed = closed.filter((c) => !c.ok).length;

    void sendGoldTelegramMessage(
      `🛑 <b>Gold Kill Switch Engaged</b>\n${reason}\nEngine halted${flatten ? `, ${closed.filter((c) => c.ok).length} position(s) closed${failed > 0 ? `, ${failed} failed` : ""}` : ""}`
    ).catch(() => {});

    return NextResponse.json(
      {
        success: failed === 0,
        halted: true,
        flattened: flatten,
        closed,
        mode: updated.mode,
        failed,
      },
      { status: failed > 0 ? 207 : 200 }
    );
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Kill switch failed" }, { status: 500 });
  }
}