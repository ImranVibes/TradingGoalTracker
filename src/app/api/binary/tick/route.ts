import { NextRequest, NextResponse } from "next/server";
import { withBinaryTenant } from "@/lib/binaryAuth";
import { fetchDerivLatestTick } from "@/lib/derivClient";
import {
  getActiveAccountView,
  getBinaryBotConfig,
  getBinaryEngineState,
  settleExpiredContractsIfNeeded,
} from "@/lib/binaryEngineRunner";
import { getLocalBinaryDemoAccount } from "@/lib/binaryDemoAccount";

export const dynamic = "force-dynamic";

/**
 * Lightweight 1.5s–2s tick endpoint for live chart candle updates and live ITM/OTM spot tracking.
 */
export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    try {
      const symbolParam = req.nextUrl.searchParams.get("symbol")?.trim();
      const [config, state, localAcc] = await Promise.all([
        getBinaryBotConfig(),
        getBinaryEngineState(),
        getLocalBinaryDemoAccount(),
      ]);

      const activeSymbol = symbolParam || config.activeSymbol || "R_100";
      const view = getActiveAccountView(config, state, localAcc);

      // Settle right away if any open contract has crossed expiry
      const hasExpired = view.openContracts.some((c) => c.expiryTime <= Date.now());
      if (hasExpired) {
        await settleExpiredContractsIfNeeded();
      }

      // Deduplicate symbols to fetch (active chart + up to 5 open-position symbols)
      const symbolsToFetch = Array.from(
        new Set([activeSymbol, ...view.openContracts.map((c) => c.symbol)])
      ).slice(0, 6);

      const results = await Promise.all(
        symbolsToFetch.map(async (sym) => ({
          symbol: sym,
          tick: await fetchDerivLatestTick(sym),
        }))
      );

      const spots: Record<string, number> = {};
      let activeTick: { price: number; epoch: number } | null = null;
      for (const r of results) {
        if (r.tick) {
          spots[r.symbol] = r.tick.price;
          if (r.symbol === activeSymbol) {
            activeTick = r.tick;
          }
        }
      }

      return NextResponse.json({
        success: true,
        symbol: activeSymbol,
        price: activeTick?.price ?? null,
        epoch: activeTick?.epoch ?? null,
        spots,
        settledNow: hasExpired,
      });
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || "Tick fetch failed" },
        { status: 500 }
      );
    }
  });
}
