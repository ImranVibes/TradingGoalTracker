import type { QxCandle } from "./quotexClient";
import { resampleCandles1m } from "./quotexMarket";
import {
  DEFAULT_QX_SETTINGS,
  QX_TIMEFRAMES,
  sanitizeQxSettings,
  type QxStrategySettings,
} from "./quotexStrategy";
import { runQxBacktestOnCandles, type QxBacktestTrade } from "./quotexBacktester";

export interface QxComboSimConfig {
  baseStakeUsd: number;
  martingaleEnabled: boolean;
  martingaleMultiplier: number;
  martingaleMaxSteps: number;
  martingaleMaxStakeUsd: number;
}

export const DEFAULT_COMBO_CONFIG: QxComboSimConfig = {
  baseStakeUsd: 1,
  martingaleEnabled: false,
  martingaleMultiplier: 2,
  martingaleMaxSteps: 2,
  martingaleMaxStakeUsd: 10,
};

export interface QxComboTrade {
  time: number;
  timeframe: string;
  direction: "CALL" | "PUT";
  result: "WIN" | "LOSS" | "DRAW";
  profitUnits: number;
  confidence: number;
}

export interface QxComboSimResult {
  startBalance: number;
  endBalance: number;
  netPnl: number;
  trades: number;
  wins: number;
  losses: number;
  draws: number;
  winRatePct: number;
  maxDrawdownPct: number;
  minBalance: number;
  ruined: boolean;
  maxLossStreak: number;
}

export interface QxComboEvaluation {
  timeframes: string[];
  trades: QxComboTrade[];
  sim: QxComboSimResult;
  score: number;
}

export function simulateComboTrades(
  trades: QxComboTrade[],
  startBalance: number,
  cfg: QxComboSimConfig = DEFAULT_COMBO_CONFIG
): QxComboSimResult {
  const start = Math.max(0.01, Number(startBalance) || 0);
  let balance = start;
  let peak = start;
  let maxDD = 0;
  let minBalance = start;
  let mgStep = 0;
  let maxLossStreak = 0;
  let lossStreak = 0;
  let wins = 0;
  let losses = 0;
  let draws = 0;

  for (const t of trades) {
    let stake = cfg.baseStakeUsd;
    if (cfg.martingaleEnabled && mgStep > 0) {
      stake = cfg.baseStakeUsd * Math.pow(cfg.martingaleMultiplier, mgStep);
    }
    stake = Math.min(stake, cfg.martingaleMaxStakeUsd);
    stake = Math.max(0.01, stake);

    const pnl = stake * t.profitUnits;
    balance += pnl;
    if (balance < minBalance) minBalance = balance;
    if (balance > peak) peak = balance;
    const dd = peak > 0 ? ((peak - balance) / peak) * 100 : 0;
    if (dd > maxDD) maxDD = dd;

    if (t.result === "WIN") {
      wins += 1;
      mgStep = 0;
      lossStreak = 0;
    } else if (t.result === "LOSS") {
      losses += 1;
      lossStreak += 1;
      if (lossStreak > maxLossStreak) maxLossStreak = lossStreak;
      if (cfg.martingaleEnabled) {
        mgStep = Math.min(mgStep + 1, cfg.martingaleMaxSteps);
      }
    } else {
      draws += 1;
    }

    if (balance <= 0) {
      return {
        startBalance: start,
        endBalance: 0,
        netPnl: -start,
        trades: wins + losses + draws,
        wins,
        losses,
        draws,
        winRatePct: wins + losses > 0 ? Number(((wins / (wins + losses)) * 100).toFixed(2)) : 0,
        maxDrawdownPct: 100,
        minBalance: 0,
        ruined: true,
        maxLossStreak,
      };
    }
  }

  const decided = wins + losses;
  return {
    startBalance: start,
    endBalance: Number(balance.toFixed(4)),
    netPnl: Number((balance - start).toFixed(4)),
    trades: wins + losses + draws,
    wins,
    losses,
    draws,
    winRatePct: decided > 0 ? Number(((wins / decided) * 100).toFixed(2)) : 0,
    maxDrawdownPct: Number(maxDD.toFixed(2)),
    minBalance: Number(minBalance.toFixed(4)),
    ruined: false,
    maxLossStreak,
  };
}

export function buildPerTfTrades(
  candles1m: QxCandle[],
  settingsByTf: Record<string, Partial<QxStrategySettings>>,
  payoutPct: number,
  maxBarsPerTf = 700
): Record<string, QxComboTrade[]> {
  const out: Record<string, QxComboTrade[]> = {};
  for (const tf of QX_TIMEFRAMES) {
    const tfId = tf.id;
    const tfCandles = resampleCandles1m(candles1m, tf.minutes).slice(-maxBarsPerTf);
    if (tfCandles.length < 60) {
      out[tfId] = [];
      continue;
    }
    const settings = sanitizeQxSettings(settingsByTf[tfId] || DEFAULT_QX_SETTINGS);
    const res = runQxBacktestOnCandles(tfCandles, settings, payoutPct, 10000);
    out[tfId] = res.trades.map((tr: QxBacktestTrade) => ({
      time: tr.time,
      timeframe: tfId,
      direction: tr.direction,
      result: tr.result,
      profitUnits: tr.profitUnits,
      confidence: tr.confidence,
    }));
  }
  return out;
}

export function mergeComboTrades(
  perTfTrades: Record<string, QxComboTrade[]>,
  timeframes: string[]
): QxComboTrade[] {
  const byTime = new Map<number, QxComboTrade>();
  for (const tf of timeframes) {
    const list = perTfTrades[tf] || [];
    for (const tr of list) {
      const existing = byTime.get(tr.time);
      if (!existing || tr.confidence > existing.confidence) {
        byTime.set(tr.time, tr);
      }
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export interface QxComboOptimizationResult {
  best: QxComboEvaluation | null;
  top: QxComboEvaluation[];
  tested: number;
  perTfTrades: Record<string, QxComboTrade[]>;
}

export function optimizeTimeframeCombo(opts: {
  perTfTrades: Record<string, QxComboTrade[]>;
  timeframes: string[];
  referenceBalance?: number;
  cfg?: QxComboSimConfig;
  topN?: number;
}): QxComboOptimizationResult {
  const tfs = opts.timeframes.filter((t) => (opts.perTfTrades[t] || []).length > 0);
  const refBal = opts.referenceBalance ?? 100;
  const cfg = opts.cfg ?? DEFAULT_COMBO_CONFIG;
  const topN = opts.topN ?? 10;

  const all: QxComboEvaluation[] = [];
  const n = tfs.length;
  const total = 1 << n;
  for (let mask = 1; mask < total; mask++) {
    const chosen: string[] = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) chosen.push(tfs[i]);
    }
    const merged = mergeComboTrades(opts.perTfTrades, chosen);
    if (merged.length < 3) continue;
    const sim = simulateComboTrades(merged, refBal, cfg);
    let score = sim.netPnl;
    if (sim.ruined) score -= refBal * 2;
    score -= sim.maxDrawdownPct * 0.5;
    score += Math.sqrt(sim.trades) * 0.5;
    if (sim.winRatePct > 55) score += (sim.winRatePct - 55) * 0.1;
    all.push({ timeframes: chosen, trades: merged, sim, score: Number(score.toFixed(3)) });
  }

  all.sort((a, b) => b.score - a.score || b.sim.netPnl - a.sim.netPnl);
  return {
    best: all[0] || null,
    top: all.slice(0, topN),
    tested: all.length,
    perTfTrades: opts.perTfTrades,
  };
}

export function runBalanceSurvivalTests(
  trades: QxComboTrade[],
  balances: number[] = [10, 50, 100, 1000],
  cfgNoMtg?: QxComboSimConfig,
  cfgMtg?: QxComboSimConfig
): {
  withoutMartingale: Array<{ balance: number; result: QxComboSimResult }>;
  withMartingale: Array<{ balance: number; result: QxComboSimResult }>;
} {
  const noMtg: QxComboSimConfig = { ...(cfgNoMtg || DEFAULT_COMBO_CONFIG), martingaleEnabled: false };
  const mtg: QxComboSimConfig = { ...(cfgMtg || DEFAULT_COMBO_CONFIG), martingaleEnabled: true };
  const withoutMartingale = balances.map((b) => ({ balance: b, result: simulateComboTrades(trades, b, noMtg) }));
  const withMartingale = balances.map((b) => ({ balance: b, result: simulateComboTrades(trades, b, mtg) }));
  return { withoutMartingale, withMartingale };
}
