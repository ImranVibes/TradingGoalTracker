import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { z } from "zod";
import {
  amendCTraderPositionSLTP,
  closeCTraderPosition,
  fetchAccountSnapshot,
  getActiveSelection,
  getValidAccessToken,
  placeCTraderMarketOrder,
} from "@/lib/ctrader";
import { notifyGoldTradeOpened } from "@/lib/goldTelegram";

export const dynamic = "force-dynamic";

const OrderActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("market"),
    side: z.enum(["BUY", "SELL"]),
    lots: z.number().min(0.01).max(20),
    slDistance: z.number().min(0.5).max(200).optional(),
    tpDistance: z.number().min(0.5).max(500).optional(),
    comment: z.string().max(64).optional(),
  }),
  z.object({
    action: z.literal("amend"),
    positionId: z.number().int().positive(),
    stopLoss: z.number().positive().optional(),
    takeProfit: z.number().positive().optional(),
  }),
  z.object({
    action: z.literal("close"),
    positionId: z.number().int().positive(),
    volumeRaw: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("close_all"),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const parsed = OrderActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid order request" },
        { status: 400 }
      );
    }

    const accessToken = await getValidAccessToken();
    const active = await getActiveSelection();
    if (!accessToken || !active) {
      return NextResponse.json(
        { success: false, error: "Connect your FP Markets cTrader account first" },
        { status: 401 }
      );
    }

    const data = parsed.data;

    if (data.action === "market") {
      const res = await placeCTraderMarketOrder({
        ctidTraderAccountId: active.ctidTraderAccountId,
        isLive: active.isLive,
        accessToken,
        side: data.side,
        lots: data.lots,
        stopLossDistance: data.slDistance,
        takeProfitDistance: data.tpDistance,
        comment: data.comment || "GoldPortalManual",
      });
      try {
        const snap = await fetchAccountSnapshot(active.ctidTraderAccountId, active.isLive, accessToken);
        const refPrice = snap.spot?.mid || 0;
        const slPrice =
          data.slDistance && refPrice > 0
            ? data.side === "BUY"
              ? refPrice - data.slDistance
              : refPrice + data.slDistance
            : undefined;
        const tpPrice =
          data.tpDistance && refPrice > 0
            ? data.side === "BUY"
              ? refPrice + data.tpDistance
              : refPrice - data.tpDistance
            : undefined;
        const riskUsd = data.slDistance ? data.slDistance * data.lots * 100 : undefined;
        void notifyGoldTradeOpened({
          accountMode: active.isLive ? "cTrader LIVE" : "cTrader Demo",
          side: data.side,
          lots: data.lots,
          entryPrice: refPrice,
          stopLoss: slPrice,
          takeProfit: tpPrice,
          strategy: data.comment || "Manual",
          balance: snap.balance,
          equity: snap.equity,
          riskUsd,
          riskPct: riskUsd && snap.equity > 0 ? (riskUsd / snap.equity) * 100 : undefined,
        });
      } catch {}
      return NextResponse.json({ success: true, result: res.payload || res });
    }

    if (data.action === "amend") {
      const res = await amendCTraderPositionSLTP({
        ctidTraderAccountId: active.ctidTraderAccountId,
        isLive: active.isLive,
        accessToken,
        positionId: data.positionId,
        stopLoss: data.stopLoss,
        takeProfit: data.takeProfit,
      });
      return NextResponse.json({ success: true, result: res.payload || res });
    }

    if (data.action === "close") {
      const res = await closeCTraderPosition({
        ctidTraderAccountId: active.ctidTraderAccountId,
        isLive: active.isLive,
        accessToken,
        positionId: data.positionId,
        volumeRaw: data.volumeRaw,
      });
      return NextResponse.json({ success: true, result: res.payload || res });
    }

    // close_all
    const snapshot = await fetchAccountSnapshot(active.ctidTraderAccountId, active.isLive, accessToken);
    const closed: number[] = [];
    for (const pos of snapshot.positions) {
      await closeCTraderPosition({
        ctidTraderAccountId: active.ctidTraderAccountId,
        isLive: active.isLive,
        accessToken,
        positionId: pos.positionId,
        volumeRaw: pos.volumeRaw,
      });
      closed.push(pos.positionId);
    }

    return NextResponse.json({ success: true, closedCount: closed.length, closedIds: closed });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Order execution failed" },
      { status: 500 }
    );
  }
}
