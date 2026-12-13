import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import {
  fetchAccountSnapshot,
  fetchAllLinkedAccounts,
  fetchRecentDeals,
  getActiveSelection,
  getValidAccessToken,
  setActiveSelection,
} from "@/lib/ctrader";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;
    const accessToken = await getValidAccessToken();
    if (!accessToken) {
      return NextResponse.json({
        success: true,
        connected: false,
        accounts: [],
        activeAccount: null,
        snapshot: null,
        deals: [],
      });
    }

    const accounts = await fetchAllLinkedAccounts(accessToken);
    let active = await getActiveSelection();

    if ((!active || !accounts.some((a) => a.ctidTraderAccountId === active?.ctidTraderAccountId)) && accounts.length > 0) {
      const preferred = accounts.find((a) => !a.isLive) || accounts[0];
      active = {
        ctidTraderAccountId: preferred.ctidTraderAccountId,
        isLive: preferred.isLive,
        traderLogin: preferred.traderLogin,
        brokerName: preferred.brokerName,
      };
      await setActiveSelection(active);
    }

    let snapshot = null;
    let deals: any[] = [];
    let snapshotError: string | null = null;

    if (active) {
      try {
        [snapshot, deals] = await Promise.all([
          fetchAccountSnapshot(active.ctidTraderAccountId, active.isLive, accessToken),
          fetchRecentDeals(active.ctidTraderAccountId, active.isLive, accessToken, 72),
        ]);
      } catch (err: any) {
        snapshotError = err?.message || "Failed to fetch cTrader account snapshot";
      }
    }

    return NextResponse.json({
      success: true,
      connected: true,
      accounts,
      activeAccount: active,
      snapshot,
      deals,
      snapshotError,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        connected: false,
        error: err?.message || "Failed to query cTrader status",
      },
      { status: 500 }
    );
  }
}
