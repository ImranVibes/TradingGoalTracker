import { NextRequest, NextResponse } from "next/server";
import {
  fetchSingleChartFast,
  getActiveAccountView,
  getBinaryBackgroundWorkerStatus,
  getBinaryBotConfig,
  getBinaryEngineState,
  maskApiToken,
  runBinaryEngineCycle,
  settleExpiredContractsIfNeeded,
  startBinaryBackgroundWorker,
} from "@/lib/binaryEngineRunner";
import {
  computeBinaryAccountMetrics,
  getLocalBinaryDemoAccount,
} from "@/lib/binaryDemoAccount";
import { ALL_BINARY_STRATEGIES, ALL_TIMEFRAMES, type BinaryTimeframe } from "@/lib/binaryStrategy";
import { fetchDerivActiveSymbols } from "@/lib/derivClient";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    startBinaryBackgroundWorker();
    const symbolParam = req.nextUrl.searchParams.get("symbol") || undefined;
    const tfParam = (req.nextUrl.searchParams.get("timeframe") || undefined) as BinaryTimeframe | undefined;
    const skipScan = req.nextUrl.searchParams.get("light") === "1";
    const focusOnly = req.nextUrl.searchParams.get("focusOnly") === "1";

    const initialConfig = await getBinaryBotConfig();
    const activeSym = symbolParam || initialConfig.activeSymbol || "R_100";
    const activeTf = tfParam || initialConfig.activeTimeframe || "1m";

    let cycleRes: { candles: any[]; radar: any[] } = { candles: [], radar: [] };
    if (focusOnly) {
      const fast = await fetchSingleChartFast(activeSym, activeTf);
      cycleRes.candles = fast.candles;
    } else if (!skipScan) {
      // If we already have cached radar & candles, return fast and refresh in background;
      // otherwise fetch the active chart immediately and kick off full scan in background
      const preState = await getBinaryEngineState();
      const activeKey = `${activeSym}:${activeTf}`;
      if ((preState.lastCandlesByKey[activeKey]?.length || 0) > 0 && preState.radarOpportunities.length > 0) {
        cycleRes.candles = preState.lastCandlesByKey[activeKey];
        cycleRes.radar = preState.radarOpportunities;
        void runBinaryEngineCycle(activeSym, activeTf);
      } else {
        const fast = await fetchSingleChartFast(activeSym, activeTf);
        cycleRes.candles = fast.candles;
        void runBinaryEngineCycle(activeSym, activeTf);
      }
    }

    // Immediately settle any expired open contracts so UI never shows stuck 00:00 trades
    await settleExpiredContractsIfNeeded();

    const [config, state, localAcc, allSymbols] = await Promise.all([
      getBinaryBotConfig(),
      getBinaryEngineState(),
      getLocalBinaryDemoAccount(),
      fetchDerivActiveSymbols(undefined, false),
    ]);

    const view = getActiveAccountView(config, state, localAcc);
    const metrics = computeBinaryAccountMetrics(
      view.balance,
      config.accountMode === "LOCAL" ? localAcc.startingBalance : view.balance,
      view.openContracts,
      view.closedTrades
    );

    const activeKey = `${activeSym}:${activeTf}`;
    const candles =
      cycleRes.candles.length > 0
        ? cycleRes.candles
        : state.lastCandlesByKey[activeKey] || [];

    return NextResponse.json({
      success: true,
      config: {
        ...config,
        derivDemoToken: maskApiToken(config.derivDemoToken),
        derivRealToken: maskApiToken(config.derivRealToken),
        hasDemoToken: Boolean(config.derivDemoToken),
        hasRealToken: Boolean(config.derivRealToken),
      },
      aiState: state.aiState,
      wsLatencyMs: state.wsLatencyMs,
      metrics,
      rawDerivBalance: view.rawDerivBalance,
      openContracts: view.openContracts,
      closedTrades: view.closedTrades.slice(0, 80),
      strategyAnalytics: view.strategyAnalytics,
      radar: cycleRes.radar.length > 0 ? cycleRes.radar : state.radarOpportunities,
      candles,
      activityLog: state.activityLog.slice(0, 60),
      workerStatus: getBinaryBackgroundWorkerStatus(),
      symbols: allSymbols,
      strategies: ALL_BINARY_STRATEGIES,
      timeframes: ALL_TIMEFRAMES,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load binary status" },
      { status: 500 }
    );
  }
}
