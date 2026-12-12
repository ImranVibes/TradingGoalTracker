import { NextRequest, NextResponse } from "next/server";
import {
  fetchSingleChartFast,
  getActiveAccountView,
  getBinaryBackgroundWorkerStatus,
  getBinaryBotConfig,
  getBinaryEngineState,
  getCachedActiveChartCandles,
  maskApiToken,
  runBinaryEngineCycle,
  settleExpiredContractsIfNeeded,
  startBinaryBackgroundWorker,
} from "@/lib/binaryEngineRunner";
import {
  computeBinaryAccountMetrics,
  getLocalBinaryDemoAccount,
} from "@/lib/binaryDemoAccount";
import {
  ALL_BINARY_STRATEGIES,
  ALL_TIMEFRAMES,
  timeframeToMinutes,
  type BinaryTimeframe,
} from "@/lib/binaryStrategy";
import {
  fetchDerivActiveSymbols,
  getCachedDerivRiseFallSupport,
  getDerivRiseFallSupport,
  getDerivSocketHealth,
} from "@/lib/derivClient";
import { getPocketOptionBalance } from "@/lib/binaryPocketOption";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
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
      // Return full 5,000-bar cached chart if warm; otherwise fetch 5,000 bars fast & refresh radar in background
      const preState = await getBinaryEngineState();
      const cachedFull = getCachedActiveChartCandles(activeSym, activeTf);
      if (cachedFull.length >= 400 && preState.radarOpportunities.length > 0) {
        cycleRes.candles = cachedFull;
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
    const derivHealth = getDerivSocketHealth();
    const isPoMode = config.accountMode === "POCKET_OPTION";
    const poHealth = isPoMode ? await getPocketOptionBalance().catch(() => null) : null;
    const marketSupport = isPoMode
      ? config.symbolConfigs.map((sc) => ({
          symbol: sc.symbol,
          supported: true as boolean | null,
          minMinutes: 1,
          maxMinutes: 240,
          error: null as string | null,
        }))
      : config.symbolConfigs.map((sc) => {
          const support = getCachedDerivRiseFallSupport(sc.symbol);
          return {
            symbol: sc.symbol,
            supported: support ? support.supported : null,
            minMinutes: support?.minMinutes || 0,
            maxMinutes: support?.maxMinutes || 0,
            error: support?.error || null,
          };
        });
    if (!isPoMode) {
      // Warm the cache for the chart on screen without holding up the response.
      void getDerivRiseFallSupport(activeSym).catch(() => {});
    }
    const whyNotTrading: string[] = [];
    if (!config.autoTradeEnabled) whyNotTrading.push("AI bot is disengaged — press Engage AI Bot");
    if (state.riskHalt && state.riskHalt.until > Date.now()) {
      whyNotTrading.push(
        `Risk pause: ${state.riskHalt.reason} until ${new Date(state.riskHalt.until).toISOString().slice(0, 16).replace("T", " ")} UTC`
      );
    }
    if (isPoMode) {
      if (!poHealth?.connected) whyNotTrading.push("Pocket Option bridge is disconnected — connect your SSID in Settings");
    } else if (!derivHealth.connected) {
      whyNotTrading.push("Deriv market socket is reconnecting — charts and signals may be stale");
    }
    if (view.openContracts.length >= config.maxConcurrentTrades) {
      whyNotTrading.push(`Max concurrent trades reached (${view.openContracts.length}/${config.maxConcurrentTrades})`);
    }
    const activeSupport = marketSupport.find((m) => m.symbol === activeSym);
    if (
      !isPoMode &&
      activeSupport?.supported &&
      activeSupport.minMinutes > 0 &&
      timeframeToMinutes(activeTf) < activeSupport.minMinutes
    ) {
      whyNotTrading.push(
        `${activeSym} ${activeTf} is below Deriv's ${activeSupport.minMinutes}m minimum expiry — switch this market to ${activeSupport.minMinutes}m or longer to trade it`
      );
    }
    const workerStatus = getBinaryBackgroundWorkerStatus();
    if (workerStatus?.lastError) {
      whyNotTrading.push(`Scanner error: ${workerStatus.lastError}`);
    }
    if (state.noTradeReason) whyNotTrading.push(state.noTradeReason);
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
      workerStatus,
      riskHalt: state.riskHalt || null,
      noTradeReason: state.noTradeReason || null,
      derivHealth,
      marketSupport,
      whyNotTrading,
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
  });
}
