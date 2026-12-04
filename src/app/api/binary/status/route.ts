import { NextRequest, NextResponse } from "next/server";
import {
  getBinaryBackgroundWorkerStatus,
  getBinaryBotConfig,
  getBinaryEngineState,
  maskApiToken,
  runBinaryEngineCycle,
  startBinaryBackgroundWorker,
} from "@/lib/binaryEngineRunner";
import {
  computeBinaryAccountMetrics,
  getLocalBinaryDemoAccount,
} from "@/lib/binaryDemoAccount";
import { DERIV_SYMBOLS } from "@/lib/derivClient";
import { BINARY_STRATEGIES } from "@/lib/binaryStrategy";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    startBinaryBackgroundWorker();
    const symbolParam = req.nextUrl.searchParams.get("symbol") || undefined;
    const skipScan = req.nextUrl.searchParams.get("light") === "1";

    let cycleRes: { candles: any[]; signal: any } = { candles: [], signal: null };
    if (!skipScan) {
      cycleRes = await runBinaryEngineCycle(symbolParam);
    }

    const [config, state, localAcc] = await Promise.all([
      getBinaryBotConfig(),
      getBinaryEngineState(),
      getLocalBinaryDemoAccount(),
    ]);

    const isDeriv = config.accountMode === "DERIV";
    const openContracts = isDeriv ? state.derivOpenContracts : localAcc.openContracts;
    const closedTrades = isDeriv ? state.derivClosedTrades : localAcc.closedTrades;
    const balance = isDeriv
      ? config.derivAccountInfo?.balance ?? 0
      : localAcc.balance;
    const startingBalance = isDeriv ? balance : localAcc.startingBalance;

    const metrics = computeBinaryAccountMetrics(
      balance,
      startingBalance,
      openContracts,
      closedTrades
    );

    const localMetrics = computeBinaryAccountMetrics(
      localAcc.balance,
      localAcc.startingBalance,
      localAcc.openContracts,
      localAcc.closedTrades
    );

    return NextResponse.json({
      success: true,
      config: {
        ...config,
        derivApiToken: maskApiToken(config.derivApiToken),
        hasDerivToken: Boolean(config.derivApiToken),
      },
      metrics,
      localAccount: {
        ...localAcc,
        metrics: localMetrics,
      },
      openContracts,
      closedTrades: closedTrades.slice(0, 60),
      candles: cycleRes.candles.length > 0 ? cycleRes.candles : state.lastCandles,
      signal: cycleRes.signal || state.lastSignal,
      activityLog: state.activityLog.slice(0, 40),
      workerStatus: getBinaryBackgroundWorkerStatus(),
      symbols: DERIV_SYMBOLS,
      strategies: BINARY_STRATEGIES,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load binary status" },
      { status: 500 }
    );
  }
}
