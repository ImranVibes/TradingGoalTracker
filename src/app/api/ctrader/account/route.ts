import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { z } from "zod";
import {
  clearStoredCTraderSession,
  fetchAllLinkedAccounts,
  getValidAccessToken,
  setActiveSelection,
} from "@/lib/ctrader";

export const dynamic = "force-dynamic";

const AccountActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("select"),
    ctidTraderAccountId: z.number().int().positive(),
    isLive: z.boolean(),
  }),
  z.object({
    action: z.literal("disconnect"),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const parsed = AccountActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: "Invalid account payload" }, { status: 400 });
    }

    const data = parsed.data;

    if (data.action === "disconnect") {
      await clearStoredCTraderSession();
      return NextResponse.json({ success: true, disconnected: true });
    }

    const accessToken = await getValidAccessToken();
    if (!accessToken) {
      return NextResponse.json({ success: false, error: "Not connected to cTrader" }, { status: 401 });
    }

    const accounts = await fetchAllLinkedAccounts(accessToken);
    const match = accounts.find((a) => a.ctidTraderAccountId === data.ctidTraderAccountId);
    if (!match) {
      return NextResponse.json({ success: false, error: "Account not found in linked cTID" }, { status: 404 });
    }

    await setActiveSelection({
      ctidTraderAccountId: match.ctidTraderAccountId,
      isLive: match.isLive,
      traderLogin: match.traderLogin,
      brokerName: match.brokerName,
    });

    return NextResponse.json({ success: true, activeAccount: match });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update cTrader account" },
      { status: 500 }
    );
  }
}
