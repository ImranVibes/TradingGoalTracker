import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";
import { GOLD_ADMIN_ID } from "./goldUsers";
import { fetchPaginatedGoldCandles, SUPPORTED_TIMEFRAMES } from "./goldData";
import {
  ALL_GOLD_STRATEGIES,
  INTRADAY_GOLD_STRATEGIES,
  SCALP_GOLD_STRATEGIES,
  GoldStrategyId,
  GoldTimeframe,
} from "./goldConstants";
import { runMultiStrategyScanAsync } from "./goldBacktester";
import { getGoldPortalConfig, saveGoldPortalConfig, type SignalFrequencyMode } from "./goldEngine";
import {
  buildAutoScanMatrixAndSummary,
  targetBarsForYears,
  type StrategyScanSummaryRow,
  type StrategyTfScanCell,
} from "./goldAutoScan";
import type { GoldCandle } from "./ctrader";

export const GOLD_AUTOSCAN_JOB_KEY = "gold_autoscan_job_v1";

export interface GoldAutoScanJobState {
  jobId: string;
  status: "IDLE" | "RUNNING" | "COMPLETED" | "STOPPED" | "FAILED";
  pct: number;
  label: string;
  detail: string;
  timeframes: GoldTimeframe[];
  scope?: "INTRADAY" | "SCALPING" | "BOTH";
  years: 1 | 2 | 3;
  minWinRate: number;
  cells?: StrategyTfScanCell[];
  summary: StrategyScanSummaryRow[];
  appliedTimeframes: GoldTimeframe[];
  appliedStrategies: GoldStrategyId[];
  error: string | null;
  startedAt: number | null;
  updatedAt: number;
  completedAt: number | null;
}

const DEFAULT_JOB_STATE: GoldAutoScanJobState = {
  jobId: "",
  status: "IDLE",
  pct: 0,
  label: "",
  detail: "",
  timeframes: ["3m", "5m", "15m", "30m"],
  years: 1,
  minWinRate: 65,
  summary: [],
  appliedTimeframes: [],
  appliedStrategies: [],
  error: null,
  startedAt: null,
  updatedAt: 0,
  completedAt: null,
};

const g = globalThis as unknown as {
  __goldAutoScanJobAbortByUser?: Map<string, boolean>;
  __goldAutoScanRunningIdByUser?: Map<string, string | null>;
};
if (!g.__goldAutoScanJobAbortByUser) g.__goldAutoScanJobAbortByUser = new Map();
if (!g.__goldAutoScanRunningIdByUser) g.__goldAutoScanRunningIdByUser = new Map();

export async function getAutoScanJobState(userId = GOLD_ADMIN_ID): Promise<GoldAutoScanJobState> {
  const uid = (userId || GOLD_ADMIN_ID).trim();
  const saved = await getSettingValue<Partial<GoldAutoScanJobState>>(goldScopedKey(GOLD_AUTOSCAN_JOB_KEY, uid));
  const merged: GoldAutoScanJobState = {
    ...DEFAULT_JOB_STATE,
    ...(saved || {}),
    timeframes: Array.isArray(saved?.timeframes) ? saved.timeframes : DEFAULT_JOB_STATE.timeframes,
    summary: Array.isArray(saved?.summary) ? saved.summary : [],
    appliedTimeframes: Array.isArray(saved?.appliedTimeframes) ? saved.appliedTimeframes : [],
    appliedStrategies: Array.isArray(saved?.appliedStrategies) ? saved.appliedStrategies : [],
  };
  // If container restarted while a previous job was RUNNING, auto-resume from last checkpoint
  if (merged.status === "RUNNING" && g.__goldAutoScanRunningIdByUser!.get(uid) !== merged.jobId) {
    g.__goldAutoScanJobAbortByUser!.set(uid, false);
    g.__goldAutoScanRunningIdByUser!.set(uid, merged.jobId);
    void runAutoScanJobWorker(merged, {
      timeframes: merged.timeframes,
      years: merged.years,
      minWinRate: merged.minWinRate,
    }, uid);
  }
  return merged;
}

async function persistJob(state: GoldAutoScanJobState, userId = GOLD_ADMIN_ID) {
  state.updatedAt = Date.now();
  await setSettingValue(goldScopedKey(GOLD_AUTOSCAN_JOB_KEY, userId), state).catch(() => {});
}

export async function stopAutoScanJob(userId = GOLD_ADMIN_ID): Promise<GoldAutoScanJobState> {
  const uid = (userId || GOLD_ADMIN_ID).trim();
  g.__goldAutoScanJobAbortByUser!.set(uid, true);
  const cur = await getAutoScanJobState(uid);
  if (cur.status === "RUNNING") {
    cur.status = "STOPPED";
    cur.label = "Auto-Scan stopped";
    cur.detail = "Stopped by user";
    g.__goldAutoScanRunningIdByUser!.set(uid, null);
    await persistJob(cur, uid);
  }
  return cur;
}

export async function startAutoScanJob(params: {
  timeframes: GoldTimeframe[];
  scope?: "INTRADAY" | "SCALPING" | "BOTH";
  years: 1 | 2 | 3;
  minWinRate: number;
  frequency?: SignalFrequencyMode;
  startingBalance?: number;
  leverage?: number;
  riskPct?: number;
  spreadUsd?: number;
  commissionPerLot?: number;
  slippageUsd?: number;
}, userId = GOLD_ADMIN_ID): Promise<GoldAutoScanJobState> {
  const uid = (userId || GOLD_ADMIN_ID).trim();
  const validTfs = params.timeframes.filter((tf) => SUPPORTED_TIMEFRAMES.includes(tf));
  if (validTfs.length === 0) {
    throw new Error("Select at least 1 valid timeframe to scan.");
  }

  const jobId = `asj_${Date.now()}`;
  g.__goldAutoScanJobAbortByUser!.set(uid, false);
  g.__goldAutoScanRunningIdByUser!.set(uid, jobId);

  const job: GoldAutoScanJobState = {
    jobId,
    status: "RUNNING",
    pct: 2,
    label: `Starting Auto-Scan (${validTfs.join(", ")})`,
    detail:
      params.minWinRate <= 0
        ? `Preparing ${params.years}y candle scan (Profit-Only, any Win%)...`
        : `Preparing ${params.years}y candle scan at >= ${params.minWinRate}% win rate...`,
    timeframes: validTfs,
    scope: params.scope || "BOTH",
    years: params.years,
    minWinRate: params.minWinRate,
    cells: [],
    summary: [],
    appliedTimeframes: [],
    appliedStrategies: [],
    error: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    completedAt: null,
  };
  await persistJob(job, uid);

  // Run detached in background so page refreshes or browser closes never interrupt it
  void runAutoScanJobWorker(job, params, uid);
  return job;
}

async function runAutoScanJobWorker(
  job: GoldAutoScanJobState,
  params: {
    timeframes: GoldTimeframe[];
    scope?: "INTRADAY" | "SCALPING" | "BOTH";
    years: 1 | 2 | 3;
    minWinRate: number;
    frequency?: SignalFrequencyMode;
    startingBalance?: number;
    leverage?: number;
    riskPct?: number;
    spreadUsd?: number;
    commissionPerLot?: number;
    slippageUsd?: number;
  },
  userId = GOLD_ADMIN_ID
) {
  const uid = (userId || GOLD_ADMIN_ID).trim();
  try {
    const savedCfg = await getGoldPortalConfig(uid);
    const frequency = (params.frequency || savedCfg.frequency || "BALANCED") as SignalFrequencyMode;
    const startingBalance = Number(params.startingBalance || 10000);
    const leverage = Number(params.leverage || 100);
    const riskPct = Number(params.riskPct || savedCfg.riskPerTradePct || 1.0);
    const spreadUsd = Number(params.spreadUsd ?? 0.25);
    const commissionPerLot = Number(params.commissionPerLot ?? 6.0);
    const slippageUsd = Number(params.slippageUsd ?? 0.08);

    const allCells: StrategyTfScanCell[] = Array.isArray(job.cells) ? [...job.cells] : [];
    const doneKeys = new Set(allCells.map((c) => `${c.timeframe}:${c.strategyId}`));
    const totalStages = job.timeframes.length;

    for (let tfIdx = 0; tfIdx < totalStages; tfIdx++) {
      if (g.__goldAutoScanJobAbortByUser!.get(uid) || g.__goldAutoScanRunningIdByUser!.get(uid) !== job.jobId) {
        job.status = "STOPPED";
        await persistJob(job, uid);
        return;
      }

      const scope = job.scope || params.scope || "BOTH";
      const scanPool =
        scope === "INTRADAY"
          ? INTRADAY_GOLD_STRATEGIES
          : scope === "SCALPING"
          ? SCALP_GOLD_STRATEGIES
          : ALL_GOLD_STRATEGIES;
      const tf = job.timeframes[tfIdx];
      // Skip entire timeframe if all strategies for this timeframe are already checkpointed
      const allTfDone = scanPool.every((st) => doneKeys.has(`${tf}:${st.id}`));
      if (allTfDone) continue;

      const targetBars = Math.min(35000, targetBarsForYears(tf, job.years));
      const mergedMap = new Map<number, GoldCandle>();
      let endTimeSec: number | undefined = undefined;
      let fromDate = "";
      let toDate = "";

      const maxChunks = Math.ceil(targetBars / 5000) + 2;
      for (let step = 0; step < maxChunks; step++) {
        if (g.__goldAutoScanJobAbortByUser!.get(uid) || g.__goldAutoScanRunningIdByUser!.get(uid) !== job.jobId) {
          job.status = "STOPPED";
          await persistJob(job, uid);
          return;
        }

        const chunk = await fetchPaginatedGoldCandles({
          timeframe: tf,
          targetCount: tf === "1d" ? 8000 : 5000,
          endTimeSec,
        });
        for (const c of chunk.candles) mergedMap.set(c.time, c);
        const totalBars = mergedMap.size;

        const times = Array.from(mergedMap.keys()).sort((a, b) => a - b);
        if (times.length > 0) {
          fromDate = new Date(times[0] * 1000).toISOString().slice(0, 10);
          toDate = new Date(times[times.length - 1] * 1000).toISOString().slice(0, 10);
        }

        const tfBase = (tfIdx / totalStages) * 100;
        const loadPart = Math.min(1, totalBars / targetBars) * (35 / totalStages);
        job.pct = Math.min(99, Math.max(2, Math.round(tfBase + loadPart)));
        job.label = `[${tfIdx + 1}/${totalStages}] Loading ${tf} (${job.years}y)`;
        job.detail = `${totalBars.toLocaleString()} / ${targetBars.toLocaleString()} bars (${fromDate} → ${toDate})`;
        await persistJob(job, uid);

        if (totalBars >= targetBars || !chunk.hasMoreHistory || chunk.candles.length === 0 || times.length === 0) {
          break;
        }
        const oldest = times[0];
        if (endTimeSec !== undefined && oldest >= endTimeSec) break;
        endTimeSec = oldest - 1;
      }

      const candles = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);
      mergedMap.clear();
      if (candles.length < 120) continue;

      const remainingStrategies = scanPool.filter(
        (st) => !doneKeys.has(`${tf}:${st.id}`)
      );
      if (remainingStrategies.length > 0) {
        const tfBase = (tfIdx / totalStages) * 100 + 35 / totalStages;
        const tfSpan = 65 / totalStages;
        job.pct = Math.min(99, Math.round(tfBase));
        job.label = `[${tfIdx + 1}/${totalStages}] ${tf}: Scanning all ${remainingStrategies.length} strategies`;
        job.detail = `Evaluating ${candles.length.toLocaleString()} ${tf} bars in single-pass mode...`;
        await persistJob(job, uid);

        const summaries = await runMultiStrategyScanAsync(
          candles,
          {
            strategies: remainingStrategies.map((s) => s.id),
            timeframe: tf,
            frequency,
            startingBalance,
            leverage,
            riskPct,
            spreadUsd,
            commissionPerLot,
            slippageUsd,
            candleLimit: candles.length,
            configOverrides: {
              skipDeadChop: savedCfg.skipDeadChop,
              dayOfWeekBiasEnabled: savedCfg.dayOfWeekBiasEnabled,
              atrSlMultiplier: savedCfg.atrSlMultiplier,
              defaultRrRatio: savedCfg.defaultRrRatio,
              maxLots: savedCfg.maxLots,
              minConfirmingStrategies: 1,
            },
          },
          {
            yieldEvery: 250,
            onProgress: async (barIdx, totalBars) => {
              if (g.__goldAutoScanJobAbortByUser!.get(uid) || g.__goldAutoScanRunningIdByUser!.get(uid) !== job.jobId) return;
              const frac = totalBars > 0 ? barIdx / totalBars : 0;
              job.pct = Math.min(99, Math.round(tfBase + frac * tfSpan));
              job.detail = `Scanned ${barIdx.toLocaleString()} / ${totalBars.toLocaleString()} ${tf} bars across ${remainingStrategies.length} strategies`;
              await persistJob(job, uid);
            },
          }
        );

        if (g.__goldAutoScanJobAbortByUser!.get(uid) || g.__goldAutoScanRunningIdByUser!.get(uid) !== job.jobId) {
          job.status = "STOPPED";
          await persistJob(job, uid);
          return;
        }

        for (const st of remainingStrategies) {
          const s = summaries[st.id];
          if (!s) continue;
          allCells.push({
            strategyId: st.id,
            strategyName: st.name,
            timeframe: tf,
            trades: s.trades,
            winRate: s.winRate,
            netProfit: s.netProfit,
            oosNetProfit: s.oosNetProfit,
            profitFactor: s.profitFactor,
            recencyScore: s.recencyScore,
            decayingRecently: s.decayingRecently,
            passed: false,
          });
          doneKeys.add(`${tf}:${st.id}`);
        }
        job.cells = allCells;
        await persistJob(job, uid);
      }
      candles.length = 0;
    }

    const { strategiesByTimeframe, enabledStrategies, summary } = buildAutoScanMatrixAndSummary(
      allCells,
      job.timeframes,
      job.minWinRate
    );

    const scope = job.scope || params.scope || "BOTH";
    const activeTfs = Object.keys(strategiesByTimeframe) as GoldTimeframe[];
    const intradayWinners = enabledStrategies.filter((id) => !id.startsWith("SCALP_"));
    const scalpWinners = enabledStrategies.filter((id) => id.startsWith("SCALP_"));

    const configUpdate: Record<string, any> = {};
    if (scope !== "SCALPING") {
      const intradayMap: Partial<Record<GoldTimeframe, GoldStrategyId[]>> = {};
      for (const [tfKey, list] of Object.entries(strategiesByTimeframe)) {
        const filtered = (list || []).filter((id) => !id.startsWith("SCALP_"));
        if (filtered.length > 0) intradayMap[tfKey as GoldTimeframe] = filtered;
      }
      const intradayTfs = Object.keys(intradayMap) as GoldTimeframe[];
      configUpdate.strategiesByTimeframe = intradayMap;
      if (intradayWinners.length > 0) configUpdate.enabledStrategies = intradayWinners;
      if (intradayTfs.length > 0) {
        configUpdate.enabledTimeframes = intradayTfs;
        configUpdate.timeframe = intradayTfs[0];
      }
    }
    if (scope !== "INTRADAY" && scalpWinners.length > 0) {
      const scalpTfs = activeTfs.filter((tf): tf is "1m" | "3m" | "5m" => tf === "1m" || tf === "3m" || tf === "5m");
      configUpdate.scalpSettings = {
        ...(savedCfg.scalpSettings || {}),
        enabledStrategies: scalpWinners,
        ...(scalpTfs.length > 0 ? { timeframes: scalpTfs } : {}),
      };
    }
    if (Object.keys(configUpdate).length > 0) {
      await saveGoldPortalConfig(configUpdate, uid);
    }

    job.status = "COMPLETED";
    job.pct = 100;
    job.summary = summary;
    job.appliedTimeframes = activeTfs;
    job.appliedStrategies = enabledStrategies;
    job.completedAt = Date.now();
    job.label = "Auto-Scan Complete";
    const filterLabel = job.minWinRate <= 0 ? "Profit-Only" : `>= ${job.minWinRate}% WR`;
    job.detail =
      enabledStrategies.length > 0
        ? `Auto-selected ${enabledStrategies.length} winning strategies across ${activeTfs.join(", ")} (${filterLabel})`
        : `No strategies met ${filterLabel} across ${job.timeframes.join(", ")}`;
    g.__goldAutoScanRunningIdByUser!.set(uid, null);
    await persistJob(job, uid);
  } catch (err: any) {
    job.status = "FAILED";
    job.error = err?.message || "Strategy Auto-Scan failed";
    job.label = "Auto-Scan Failed";
    job.detail = job.error || "";
    g.__goldAutoScanRunningIdByUser!.set(uid, null);
    await persistJob(job, uid);
  }
}
