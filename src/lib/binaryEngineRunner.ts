import { getSettingValue, setSettingValue } from "./db";
import {
  buyDerivContract,
  DEFAULT_DERIV_APP_ID,
  DerivAccountInfo,
  DerivCandle,
  fetchDerivCandles,
  fetchDerivContractStatus,
  verifyDerivCredentials,
} from "./derivClient";
import {
  analyzeBinarySignal,
  BinarySignalResult,
  BinaryStrategyId,
} from "./binaryStrategy";
import {
  BinaryClosedTrade,
  BinaryOpenContract,
  computeBinaryAccountMetrics,
  getLocalBinaryDemoAccount,
  getSymbolDefaultPayoutPct,
  openLocalBinaryContract,
  saveLocalBinaryDemoAccount,
  settleLocalBinaryContracts,
} from "./binaryDemoAccount";

export const BINARY_CONFIG_KEY = "binary_bot_config_v1";
export const BINARY_STATE_KEY = "binary_engine_state_v1";

export interface BinaryBotConfig {
  accountMode: "LOCAL" | "DERIV";
  derivAppId: string;
  derivApiToken: string;
  derivAccountInfo: DerivAccountInfo | null;
  autoTradeEnabled: boolean;
  symbol: string;
  expiryMinutes: 1 | 2 | 3 | 5;
  strategy: BinaryStrategyId;
  stakeUsd: number;
  stakeMode: "FIXED" | "CAPPED_MARTINGALE";
  martingaleMaxSteps: number;
  minConfidence: number;
  maxConcurrentTrades: number;
  cooldownSeconds: number;
  maxDailyLossUsd: number;
  maxDailyProfitUsd: number;
  maxConsecutiveLosses: number;
}

export interface BinaryActivityLogEntry {
  id: string;
  timestamp: number;
  level: "INFO" | "TRADE" | "WARN" | "ERROR";
  message: string;
}

export interface BinaryEngineState {
  derivOpenContracts: BinaryOpenContract[];
  derivClosedTrades: BinaryClosedTrade[];
  lastTradeTimeBySymbol: Record<string, number>;
  lastSignal: BinarySignalResult | null;
  lastCandles: DerivCandle[];
  lastCandleSymbol: string;
  activityLog: BinaryActivityLogEntry[];
}

export const DEFAULT_BINARY_CONFIG: BinaryBotConfig = {
  accountMode: "LOCAL",
  derivAppId: DEFAULT_DERIV_APP_ID,
  derivApiToken: "",
  derivAccountInfo: null,
  autoTradeEnabled: false,
  symbol: "R_100",
  expiryMinutes: 2,
  strategy: "AUTO_ENSEMBLE",
  stakeUsd: 10,
  stakeMode: "FIXED",
  martingaleMaxSteps: 2,
  minConfidence: 65,
  maxConcurrentTrades: 1,
  cooldownSeconds: 60,
  maxDailyLossUsd: 100,
  maxDailyProfitUsd: 250,
  maxConsecutiveLosses: 4,
};

const g = globalThis as unknown as {
  __binaryCycleInFlight?: Promise<any> | null;
  __binaryBgWorkerStarted?: boolean;
  __binaryBgWorkerStats?: {
    running: boolean;
    startedAt: number;
    lastRunAt: number | null;
    cyclesCount: number;
    lastError: string | null;
  };
};

export function getBinaryBackgroundWorkerStatus() {
  return (
    g.__binaryBgWorkerStats || {
      running: false,
      startedAt: 0,
      lastRunAt: null,
      cyclesCount: 0,
      lastError: null,
    }
  );
}

export function maskApiToken(token: string): string {
  const t = (token || "").trim();
  if (!t) return "";
  if (t.length <= 4) return "••••";
  return `••••${t.slice(-4)}`;
}

export async function getBinaryBotConfig(): Promise<BinaryBotConfig> {
  const saved = await getSettingValue<Partial<BinaryBotConfig>>(BINARY_CONFIG_KEY);
  return {
    ...DEFAULT_BINARY_CONFIG,
    ...(saved || {}),
    derivAppId: (saved?.derivAppId || DEFAULT_DERIV_APP_ID).trim() || DEFAULT_DERIV_APP_ID,
    derivApiToken: saved?.derivApiToken || "",
  };
}

export async function saveBinaryBotConfig(
  patch: Partial<BinaryBotConfig>
): Promise<BinaryBotConfig> {
  const current = await getBinaryBotConfig();
  const merged: BinaryBotConfig = {
    ...current,
    ...patch,
    derivAppId: (patch.derivAppId !== undefined ? patch.derivAppId : current.derivAppId).trim() || DEFAULT_DERIV_APP_ID,
    stakeUsd: Math.min(Math.max(Number(patch.stakeUsd ?? current.stakeUsd) || 10, 1), 10000),
    minConfidence: Math.min(Math.max(Number(patch.minConfidence ?? current.minConfidence) || 65, 50), 95),
    maxConcurrentTrades: Math.min(Math.max(Math.round(Number(patch.maxConcurrentTrades ?? current.maxConcurrentTrades) || 1), 1), 5),
    cooldownSeconds: Math.min(Math.max(Math.round(Number(patch.cooldownSeconds ?? current.cooldownSeconds) || 60), 10), 600),
    maxDailyLossUsd: Math.max(Number(patch.maxDailyLossUsd ?? current.maxDailyLossUsd) || 100, 10),
    maxDailyProfitUsd: Math.max(Number(patch.maxDailyProfitUsd ?? current.maxDailyProfitUsd) || 250, 10),
    maxConsecutiveLosses: Math.min(Math.max(Math.round(Number(patch.maxConsecutiveLosses ?? current.maxConsecutiveLosses) || 4), 1), 15),
    martingaleMaxSteps: Math.min(Math.max(Math.round(Number(patch.martingaleMaxSteps ?? current.martingaleMaxSteps) || 2), 1), 4),
  };

  if (![1, 2, 3, 5].includes(Number(merged.expiryMinutes))) {
    merged.expiryMinutes = 2;
  }

  await setSettingValue(BINARY_CONFIG_KEY, merged);
  return merged;
}

export async function getBinaryEngineState(): Promise<BinaryEngineState> {
  const saved = await getSettingValue<Partial<BinaryEngineState>>(BINARY_STATE_KEY);
  return {
    derivOpenContracts: Array.isArray(saved?.derivOpenContracts) ? saved!.derivOpenContracts : [],
    derivClosedTrades: Array.isArray(saved?.derivClosedTrades) ? saved!.derivClosedTrades : [],
    lastTradeTimeBySymbol: saved?.lastTradeTimeBySymbol || {},
    lastSignal: saved?.lastSignal || null,
    lastCandles: Array.isArray(saved?.lastCandles) ? saved!.lastCandles : [],
    lastCandleSymbol: saved?.lastCandleSymbol || "R_100",
    activityLog: Array.isArray(saved?.activityLog) ? saved!.activityLog : [],
  };
}

export async function saveBinaryEngineState(state: BinaryEngineState): Promise<void> {
  if (state.activityLog.length > 80) {
    state.activityLog = state.activityLog.slice(0, 80);
  }
  if (state.derivClosedTrades.length > 250) {
    state.derivClosedTrades = state.derivClosedTrades.slice(0, 250);
  }
  if (state.lastCandles.length > 150) {
    state.lastCandles = state.lastCandles.slice(-150);
  }
  await setSettingValue(BINARY_STATE_KEY, state);
}

function appendLog(
  state: BinaryEngineState,
  level: BinaryActivityLogEntry["level"],
  message: string
) {
  state.activityLog.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    level,
    message,
  });
}

function computeNextStake(config: BinaryBotConfig, consecutiveLosses: number): number {
  if (config.stakeMode !== "CAPPED_MARTINGALE" || consecutiveLosses <= 0) {
    return config.stakeUsd;
  }
  const step = Math.min(consecutiveLosses, config.martingaleMaxSteps);
  return Number((config.stakeUsd * Math.pow(2.1, step)).toFixed(2));
}

export async function executeBinaryTradeNow(params: {
  direction: "CALL" | "PUT";
  symbol?: string;
  expiryMinutes?: 1 | 2 | 3 | 5;
  stakeUsd?: number;
  strategy?: string;
  confidence?: number;
  reasons?: string[];
  isAuto?: boolean;
}): Promise<{ ok: boolean; error?: string; contract?: BinaryOpenContract }> {
  const config = await getBinaryBotConfig();
  const state = await getBinaryEngineState();
  const symbol = params.symbol || config.symbol;
  const expiryMinutes = params.expiryMinutes || config.expiryMinutes;
  const stakeUsd = params.stakeUsd ?? config.stakeUsd;
  const strategy = params.strategy || config.strategy;
  const confidence = params.confidence ?? 80;
  const reasons = params.reasons || ["Manual execution"];

  if (config.accountMode === "DERIV") {
    if (!config.derivApiToken) {
      return { ok: false, error: "Deriv API token is not configured in Settings" };
    }
    try {
      const res = await buyDerivContract(config.derivAppId, config.derivApiToken, {
        symbol,
        direction: params.direction,
        stakeUsd,
        durationMinutes: expiryMinutes,
        currency: config.derivAccountInfo?.currency || "USD",
      });

      config.derivAccountInfo = res.account;
      await setSettingValue(BINARY_CONFIG_KEY, config);

      const payoutPct =
        res.buy.buyPrice > 0
          ? Number((((res.buy.payout - res.buy.buyPrice) / res.buy.buyPrice) * 100).toFixed(1))
          : 85;

      const contract: BinaryOpenContract = {
        id: `drv_${res.buy.contractId}`,
        accountMode: "DERIV",
        contractId: res.buy.contractId,
        symbol,
        direction: params.direction,
        stakeUsd: res.buy.buyPrice,
        payoutPct,
        potentialPayoutUsd: res.buy.payout,
        entrySpot: res.buy.entrySpot ?? state.lastCandles[state.lastCandles.length - 1]?.close ?? 0,
        currentSpot: res.buy.entrySpot ?? state.lastCandles[state.lastCandles.length - 1]?.close ?? 0,
        durationMinutes: expiryMinutes,
        openTime: res.buy.startTime,
        expiryTime: res.buy.expiryTime,
        strategy,
        confidence,
        reasons,
      };

      state.derivOpenContracts.unshift(contract);
      state.lastTradeTimeBySymbol[symbol] = Date.now();
      appendLog(
        state,
        "TRADE",
        `[DERIV ${res.account.isVirtual ? "DEMO" : "REAL"}] ${params.isAuto ? "AUTO " : ""}${params.direction} ${symbol} • $${res.buy.buyPrice.toFixed(2)} • ${expiryMinutes}m • Contract #${res.buy.contractId}`
      );
      await saveBinaryEngineState(state);
      return { ok: true, contract };
    } catch (err: any) {
      appendLog(state, "ERROR", `Deriv order failed: ${err?.message || "Unknown error"}`);
      await saveBinaryEngineState(state);
      return { ok: false, error: err?.message || "Deriv order failed" };
    }
  }

  // LOCAL mode
  const localAcc = await getLocalBinaryDemoAccount();
  let spot =
    state.lastCandleSymbol === symbol && state.lastCandles.length > 0
      ? state.lastCandles[state.lastCandles.length - 1].close
      : 0;

  if (!spot || spot <= 0) {
    try {
      const candles = await fetchDerivCandles(config.derivAppId, symbol, 60, 40);
      if (candles.length > 0) {
        spot = candles[candles.length - 1].close;
      }
    } catch {}
  }

  const opened = openLocalBinaryContract(localAcc, {
    symbol,
    direction: params.direction,
    stakeUsd,
    durationMinutes: expiryMinutes,
    entrySpot: spot,
    strategy,
    confidence,
    reasons,
    payoutPct: getSymbolDefaultPayoutPct(symbol),
  });

  if (!opened.ok || !opened.contract) {
    return { ok: false, error: opened.error || "Failed to open local binary contract" };
  }

  await saveLocalBinaryDemoAccount(localAcc);
  state.lastTradeTimeBySymbol[symbol] = Date.now();
  appendLog(
    state,
    "TRADE",
    `[LOCAL DEMO] ${params.isAuto ? "AUTO " : ""}${params.direction} ${symbol} • $${stakeUsd.toFixed(2)} @ ${spot} • ${expiryMinutes}m`
  );
  await saveBinaryEngineState(state);
  return { ok: true, contract: opened.contract };
}

export async function runBinaryEngineCycle(overrideSymbol?: string): Promise<{
  success: boolean;
  candles: DerivCandle[];
  signal: BinarySignalResult | null;
}> {
  if (g.__binaryCycleInFlight) {
    return g.__binaryCycleInFlight;
  }

  const task = (async () => {
    const config = await getBinaryBotConfig();
    const state = await getBinaryEngineState();
    const symbol = overrideSymbol || config.symbol;

    // 1. Fetch live 1m candles from Deriv
    let candles: DerivCandle[] = [];
    try {
      candles = await fetchDerivCandles(config.derivAppId, symbol, 60, 120);
      if (candles.length > 0) {
        state.lastCandles = candles;
        state.lastCandleSymbol = symbol;
      }
    } catch (err: any) {
      if (state.lastCandleSymbol === symbol && state.lastCandles.length > 0) {
        candles = state.lastCandles;
      } else {
        appendLog(state, "WARN", `Candle fetch issue (${symbol}): ${err?.message || "timeout"}`);
      }
    }

    const latestSpot = candles.length > 0 ? candles[candles.length - 1].close : 0;

    // 2. Settle expired Local Demo contracts
    const localAcc = await getLocalBinaryDemoAccount();
    if (localAcc.openContracts.length > 0) {
      const priceMap: Record<string, number> = {};
      if (latestSpot > 0) priceMap[symbol] = latestSpot;
      // If any open contract is on a different symbol, fetch its latest price too
      const otherSymbols = Array.from(
        new Set(localAcc.openContracts.map((c) => c.symbol).filter((s) => s !== symbol))
      );
      for (const s of otherSymbols) {
        try {
          const c = await fetchDerivCandles(config.derivAppId, s, 60, 5);
          if (c.length > 0) priceMap[s] = c[c.length - 1].close;
        } catch {}
      }

      const settled = settleLocalBinaryContracts(localAcc, priceMap);
      if (settled.length > 0) {
        for (const t of settled) {
          appendLog(
            state,
            "TRADE",
            `[LOCAL DEMO] Settled ${t.direction} ${t.symbol}: ${t.result} (${t.netPnlUsd >= 0 ? "+" : ""}$${t.netPnlUsd.toFixed(2)})`
          );
        }
      }
      await saveLocalBinaryDemoAccount(localAcc);
    }

    // 3. Poll open Deriv contracts if token is present
    if (config.derivApiToken && state.derivOpenContracts.length > 0) {
      const stillOpen: BinaryOpenContract[] = [];
      for (const oc of state.derivOpenContracts) {
        if (!oc.contractId) continue;
        try {
          const st = await fetchDerivContractStatus(
            config.derivAppId,
            config.derivApiToken,
            oc.contractId
          );
          oc.currentSpot = st.currentSpot || oc.currentSpot;
          oc.entrySpot = st.entrySpot || oc.entrySpot;

          if (st.isSold) {
            const result: BinaryClosedTrade["result"] =
              st.profit > 0 ? "WIN" : st.profit < 0 ? "LOSS" : "TIE";
            const closed: BinaryClosedTrade = {
              id: oc.id,
              accountMode: "DERIV",
              contractId: oc.contractId,
              symbol: oc.symbol,
              direction: oc.direction,
              stakeUsd: oc.stakeUsd,
              payoutPct: oc.payoutPct,
              entrySpot: st.entrySpot || oc.entrySpot,
              exitSpot: st.exitSpot || st.currentSpot || oc.currentSpot,
              durationMinutes: oc.durationMinutes,
              openTime: oc.openTime,
              expiryTime: oc.expiryTime,
              settledTime: Date.now(),
              result,
              netPnlUsd: Number(st.profit.toFixed(2)),
              strategy: oc.strategy,
              confidence: oc.confidence,
              reasons: oc.reasons,
            };
            state.derivClosedTrades.unshift(closed);
            appendLog(
              state,
              "TRADE",
              `[DERIV] Settled #${oc.contractId} ${oc.direction} ${oc.symbol}: ${result} (${closed.netPnlUsd >= 0 ? "+" : ""}$${closed.netPnlUsd.toFixed(2)})`
            );
            // Refresh Deriv balance
            try {
              config.derivAccountInfo = await verifyDerivCredentials(
                config.derivAppId,
                config.derivApiToken
              );
              await setSettingValue(BINARY_CONFIG_KEY, config);
            } catch {}
          } else {
            stillOpen.push(oc);
          }
        } catch {
          stillOpen.push(oc);
        }
      }
      state.derivOpenContracts = stillOpen;
    }

    // 4. Compute Algorithmic Binary Signal
    const signal =
      candles.length >= 35
        ? analyzeBinarySignal(candles, config.strategy, config.expiryMinutes)
        : null;
    if (signal) {
      state.lastSignal = signal;
    }

    // 5. Auto-Trade Execution if enabled
    if (config.autoTradeEnabled && signal && signal.direction !== "NEUTRAL") {
      const isDeriv = config.accountMode === "DERIV";
      const openList = isDeriv ? state.derivOpenContracts : localAcc.openContracts;
      const closedList = isDeriv ? state.derivClosedTrades : localAcc.closedTrades;
      const bal = isDeriv ? config.derivAccountInfo?.balance ?? 0 : localAcc.balance;
      const startBal = isDeriv ? bal : localAcc.startingBalance;
      const metrics = computeBinaryAccountMetrics(bal, startBal, openList, closedList);

      const lastTradeAt = state.lastTradeTimeBySymbol[symbol] || 0;
      const elapsedSec = (Date.now() - lastTradeAt) / 1000;

      if (signal.confidence < config.minConfidence) {
        // Confidence below threshold; wait quietly
      } else if (openList.length >= config.maxConcurrentTrades) {
        // Max concurrent open contracts reached
      } else if (elapsedSec < config.cooldownSeconds) {
        // Cooldown active
      } else if (metrics.todayNetPnl <= -Math.abs(config.maxDailyLossUsd)) {
        config.autoTradeEnabled = false;
        await setSettingValue(BINARY_CONFIG_KEY, config);
        appendLog(
          state,
          "WARN",
          `Daily loss limit (-$${config.maxDailyLossUsd}) reached. Auto-trading paused automatically.`
        );
      } else if (metrics.todayNetPnl >= Math.abs(config.maxDailyProfitUsd)) {
        config.autoTradeEnabled = false;
        await setSettingValue(BINARY_CONFIG_KEY, config);
        appendLog(
          state,
          "INFO",
          `Daily profit target (+$${config.maxDailyProfitUsd}) reached! Auto-trading paused to lock gains.`
        );
      } else if (metrics.consecutiveLosses >= config.maxConsecutiveLosses) {
        config.autoTradeEnabled = false;
        await setSettingValue(BINARY_CONFIG_KEY, config);
        appendLog(
          state,
          "WARN",
          `Max consecutive losses (${config.maxConsecutiveLosses}) hit. Auto-trading paused for protection.`
        );
      } else {
        const nextStake = computeNextStake(config, metrics.consecutiveLosses);
        await saveBinaryEngineState(state);
        await executeBinaryTradeNow({
          direction: signal.direction,
          symbol,
          expiryMinutes:
            config.strategy === "AUTO_ENSEMBLE"
              ? signal.recommendedExpiryMinutes
              : config.expiryMinutes,
          stakeUsd: nextStake,
          strategy: signal.strategyUsed,
          confidence: signal.confidence,
          reasons: signal.reasons,
          isAuto: true,
        });
        return { success: true, candles, signal };
      }
    }

    await saveBinaryEngineState(state);
    return { success: true, candles, signal };
  })().finally(() => {
    g.__binaryCycleInFlight = null;
  });

  g.__binaryCycleInFlight = task;
  return task;
}

export function startBinaryBackgroundWorker(): void {
  if (g.__binaryBgWorkerStarted) return;
  g.__binaryBgWorkerStarted = true;
  g.__binaryBgWorkerStats = {
    running: true,
    startedAt: Date.now(),
    lastRunAt: null,
    cyclesCount: 0,
    lastError: null,
  };

  const tick = async () => {
    try {
      const config = await getBinaryBotConfig();
      const state = await getBinaryEngineState();
      const localAcc = await getLocalBinaryDemoAccount();

      // Run background cycle if auto-trade is ON or there are open contracts to settle/monitor
      const hasOpen =
        localAcc.openContracts.length > 0 || state.derivOpenContracts.length > 0;
      if (config.autoTradeEnabled || hasOpen) {
        await runBinaryEngineCycle();
      }

      if (g.__binaryBgWorkerStats) {
        g.__binaryBgWorkerStats.lastRunAt = Date.now();
        g.__binaryBgWorkerStats.cyclesCount += 1;
        g.__binaryBgWorkerStats.lastError = null;
      }
    } catch (err: any) {
      if (g.__binaryBgWorkerStats) {
        g.__binaryBgWorkerStats.lastError = err?.message || "Worker cycle error";
      }
    }
  };

  setInterval(tick, 12000);
}
