export const DEFAULT_GOLD_SIGNAL_CHANNEL_ID = "-1005820529343";

export interface GoldTelegramSignalConfig {
  channelId: string;
  autoSignalsEnabled: boolean;
  autoUpdatesEnabled: boolean;
  multiTimeframeScan: boolean;
  allowBuy: boolean;
  allowSell: boolean;
  entryZoneDistance: number;
  slMethod: "ATR_STRUCTURE" | "FIXED_PIPS";
  slAtrMultiplier: number;
  fixedSlPips: number;
  tpTargetsCount: 1 | 2 | 3;
  tp1Rr: number;
  tp2Rr: number;
  tp3Rr: number;
  maxSignalsPerDay: number;
  minMinutesBetweenSignals: number;
  allowDuringHighImpactNews: boolean;
  allowedMarketConditions: string[];
  signalExpiryMinutes: number;
  invalidationDistanceUsd: number;
  pipSize: number;
  trailingEnabled: boolean;
  trailingStartPips: number;
  trailingDistancePips: number;
  trailingNotifyEnabled: boolean;
  breakevenEnabled: boolean;
  breakevenTriggerPips: number;
  profitLockEnabled: boolean;
  profitLockTriggerPips: number;
  profitLockOffsetPips: number;
  dailyReportEnabled: boolean;
  weeklyReportEnabled: boolean;
  monthlyReportEnabled: boolean;
  // Virtual Signal Account Balance & Growth
  initialBalanceUsd: number;
  sizingMode: "RISK_PCT" | "FIXED_LOT";
  riskPctPerSignal: number;
  fixedLotSize: number;
  showBalanceInCloseUpdates: boolean;
  showBalanceInReports: boolean;
  // Chart Screenshots
  sendChartOnEntry: boolean;
  sendChartOnClose: boolean;
  // Pro Automation (Default OFF — user enables when ready)
  partialTpAccountingEnabled: boolean;
  autoPinActiveSignal: boolean;
  milestoneAlertsEnabled: boolean;
  autoWrapCardEnabled: boolean;
  tradingStyle: "INTRADAY" | "SCALPING" | "BOTH";
  matchLivePanelEnabled?: boolean;
  headsUpAlertsEnabled?: boolean;
}

export const DEFAULT_GOLD_TG_SIGNAL_CONFIG: GoldTelegramSignalConfig = {
  channelId: DEFAULT_GOLD_SIGNAL_CHANNEL_ID,
  autoSignalsEnabled: true,
  autoUpdatesEnabled: true,
  multiTimeframeScan: true,
  allowBuy: true,
  allowSell: true,
  entryZoneDistance: 0.5,
  slMethod: "ATR_STRUCTURE",
  slAtrMultiplier: 1.35,
  fixedSlPips: 40,
  tpTargetsCount: 1,
  tp1Rr: 3.0,
  tp2Rr: 1.8,
  tp3Rr: 2.5,
  maxSignalsPerDay: 12,
  minMinutesBetweenSignals: 15,
  allowDuringHighImpactNews: false,
  allowedMarketConditions: ["ALL"],
  signalExpiryMinutes: 60,
  invalidationDistanceUsd: 8.0,
  pipSize: 0.1,
  trailingEnabled: false,
  trailingStartPips: 60,
  trailingDistancePips: 25,
  trailingNotifyEnabled: false,
  breakevenEnabled: false,
  breakevenTriggerPips: 40,
  profitLockEnabled: false,
  profitLockTriggerPips: 50,
  profitLockOffsetPips: 15,
  dailyReportEnabled: true,
  weeklyReportEnabled: true,
  monthlyReportEnabled: true,
  initialBalanceUsd: 1000,
  sizingMode: "RISK_PCT",
  riskPctPerSignal: 1.0,
  fixedLotSize: 0.01,
  showBalanceInCloseUpdates: true,
  showBalanceInReports: true,
  sendChartOnEntry: true,
  sendChartOnClose: true,
  partialTpAccountingEnabled: true,
  autoPinActiveSignal: false,
  milestoneAlertsEnabled: false,
  autoWrapCardEnabled: false,
  tradingStyle: "INTRADAY",
  matchLivePanelEnabled: false,
  headsUpAlertsEnabled: true,
};

export type TelegramSignalStatus =
  | "PENDING_ENTRY"
  | "ACTIVE"
  | "TP1_HIT"
  | "TP2_HIT"
  | "TP3_HIT"
  | "SL_HIT"
  | "EXPIRED"
  | "CANCELLED";

export interface TelegramTrackedSignal {
  id: string;
  side: "BUY" | "SELL";
  entryLow: number;
  entryHigh: number;
  entryMid: number;
  filledPrice: number | null;
  filledAt: number | null;
  initialSl: number;
  currentSl: number;
  tp1: number;
  tp2: number | null;
  tp3: number | null;
  tpTargetsCount: 1 | 2 | 3;
  rrRatio: number;
  status: TelegramSignalStatus;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  breakevenMoved: boolean;
  profitLocked: boolean;
  trailingActive: boolean;
  bestPrice: number;
  createdAt: number;
  expiresAt: number;
  closedAt: number | null;
  closePrice: number | null;
  netPips: number;
  netUsd?: number;
  outcome: "WIN" | "LOSS" | "BREAKEVEN" | "NONE";
  shadowOutcome?: "WIN" | "LOSS" | "BREAKEVEN" | "PENDING";
  shadowNetPips?: number;
  telegramMessageId: number | null;
  conditionAtCreation: string;
}

export interface TelegramShadowSignal {
  id: string;
  side: "BUY" | "SELL";
  entryPrice: number;
  initialSl: number;
  finalTp: number;
  pipSize: number;
  expiresAt: number;
}

export interface SignalPnlReportStats {
  periodLabel: string;
  totalSignals: number;
  wins: number;
  losses: number;
  breakevens: number;
  winRate: number;
  winningPips: number;
  losingPips: number;
  netPips: number;
  avgWinPips: number;
  avgLossPips: number;
  rawWinningPips: number;
  rawLosingPips: number;
  rawNetPips: number;
  rawWins: number;
  rawLosses: number;
  rawPendingCount: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
}

export function normalizeChannelId(raw?: string | null): string {
  const trimmed = String(raw || "").trim();
  return trimmed || DEFAULT_GOLD_SIGNAL_CHANNEL_ID;
}

export function priceDeltaToPips(deltaPrice: number, pipSize = 0.1): number {
  const safePip = Math.max(0.001, pipSize);
  return Number((deltaPrice / safePip).toFixed(1));
}

export function pipsToPriceDelta(pips: number, pipSize = 0.1): number {
  const safePip = Math.max(0.001, pipSize);
  return Number((pips * safePip).toFixed(2));
}

/**
 * Compute TP1, TP2, TP3 guaranteeing:
 * - TP1 is at least `minTp1Pips` (default 10 pips) away from `entryMid` and outside the entry zone.
 * - TP2 and TP3 strictly step further into profit by at least `minStep` (>= 10 pips) each.
 */
export function computeOrderedTpLevels(params: {
  side: "BUY" | "SELL";
  entryMid: number;
  slDist: number;
  entryZoneDistance: number;
  pipSize: number;
  tpTargetsCount: 1 | 2 | 3;
  tp1Rr: number;
  tp2Rr: number;
  tp3Rr: number;
  candidateTp1?: number;
  candidateTp2?: number;
  candidateTp3?: number;
  useCandidateLevels?: boolean;
  minTp1Pips?: number;
}): { tp1: number; tp2: number | null; tp3: number | null; rrRatio: number } {
  const {
    side,
    entryMid,
    slDist,
    entryZoneDistance,
    pipSize,
    tpTargetsCount,
    tp1Rr,
    tp2Rr,
    tp3Rr,
    candidateTp1,
    candidateTp2,
    candidateTp3,
    useCandidateLevels = false,
    minTp1Pips = 10,
  } = params;

  const dir = side === "BUY" ? 1 : -1;
  const minTp1Dist = Math.max(
    pipsToPriceDelta(minTp1Pips, pipSize),
    entryZoneDistance * 0.5 + pipsToPriceDelta(2, pipSize)
  );
  const minStep = Math.max(pipsToPriceDelta(minTp1Pips, pipSize), slDist * 0.35);

  const isValidProfit = (cand: number | undefined, minDist: number) =>
    Boolean(
      useCandidateLevels &&
        cand !== undefined &&
        Number.isFinite(cand) &&
        cand > 0 &&
        (cand - entryMid) * dir >= minDist
    );

  const tp1Dist = isValidProfit(candidateTp1, minTp1Dist)
    ? Math.abs((candidateTp1 as number) - entryMid)
    : Math.max(minTp1Dist, slDist * tp1Rr);
  const tp1 = Number((entryMid + dir * tp1Dist).toFixed(2));

  let tp2: number | null = null;
  let tp2Dist = tp1Dist;
  if (tpTargetsCount >= 2) {
    const minTp2Dist = tp1Dist + minStep;
    tp2Dist = isValidProfit(candidateTp2, minTp2Dist)
      ? Math.abs((candidateTp2 as number) - entryMid)
      : Math.max(minTp2Dist, slDist * tp2Rr);
    tp2 = Number((entryMid + dir * tp2Dist).toFixed(2));
  }

  let tp3: number | null = null;
  let finalDist = tp2Dist;
  if (tpTargetsCount >= 3) {
    const minTp3Dist = tp2Dist + minStep;
    const tp3Dist = isValidProfit(candidateTp3, minTp3Dist)
      ? Math.abs((candidateTp3 as number) - entryMid)
      : Math.max(minTp3Dist, slDist * tp3Rr);
    tp3 = Number((entryMid + dir * tp3Dist).toFixed(2));
    finalDist = tp3Dist;
  }

  const rrRatio = slDist > 0 ? Number((finalDist / slDist).toFixed(1)) : tp3Rr;
  return { tp1, tp2, tp3, rrRatio };
}

export function formatTelegramSignalMessage(sig: {
  side: "BUY" | "SELL";
  entryLow: number;
  entryHigh: number;
  initialSl: number;
  currentSl?: number;
  tp1: number;
  tp2?: number | null;
  tp3?: number | null;
  tpTargetsCount: 1 | 2 | 3;
  rrRatio: number;
  status?: TelegramSignalStatus;
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  tp3Hit?: boolean;
  netPips?: number;
  pipSize?: number;
}): string {
  const pipSize = Math.max(0.001, sig.pipSize || 0.1);
  const entryMid = (sig.entryLow + sig.entryHigh) * 0.5;
  const tpDistPips = (tp: number) => priceDeltaToPips(Math.abs(tp - entryMid), pipSize);
  const slDistPips = priceDeltaToPips(Math.abs(entryMid - sig.initialSl), pipSize);

  const baseHeader = sig.side === "BUY" ? "🟢 BUY SIGNAL • XAU/USD" : "🔴 SELL SIGNAL • XAU/USD";
  let statusBadge = "";
  if (sig.status === "TP3_HIT") statusBadge = "\n🏆 TP Successfully Reached!";
  else if (sig.status === "TP2_HIT") statusBadge = sig.tpTargetsCount === 2 ? "\n🏆 TP Successfully Reached!" : "\n🎯 TP2 Successfully Reached";
  else if (sig.status === "TP1_HIT") statusBadge = sig.tpTargetsCount === 1 ? "\n🏆 TP Successfully Reached!" : "\n🎯 TP1 Successfully Reached";
  else if (sig.status === "SL_HIT") {
    const pips = sig.netPips ?? 0;
    const sign = pips >= 0 ? "+" : "";
    const hitNote = sig.tp2Hit ? " [incl. TP1+TP2]" : sig.tp1Hit ? " [incl. TP1]" : "";
    statusBadge = `\n${pips > 1 ? "🔒 CLOSED IN PROFIT" : Math.abs(pips) <= 1 ? "⚖️ BREAKEVEN" : "🛑 STOP LOSS"} (${sign}${pips.toFixed(1)} Pips${hitNote})`;
  } else if (sig.status === "EXPIRED") statusBadge = "\n⏰ EXPIRED (Zone not reached)";
  else if (sig.status === "CANCELLED") statusBadge = "\n🚫 CANCELLED";

  const slVal = sig.currentSl !== undefined ? sig.currentSl : sig.initialSl;
  const slChanged = Math.abs(slVal - sig.initialSl) >= 0.01;
  const slLine = slChanged
    ? `🛑 SL: ${slVal.toFixed(2)} (was ${sig.initialSl.toFixed(2)})`
    : `🛑 SL: ${slVal.toFixed(2)} (-${slDistPips.toFixed(0)} pips)`;

  const tpLines: string[] = [
    `  TP1: ${sig.tp1.toFixed(2)} (+${tpDistPips(sig.tp1).toFixed(0)} pips)${sig.tp1Hit ? " ✅" : ""}`,
  ];
  if (sig.tpTargetsCount >= 2 && sig.tp2 !== null && sig.tp2 !== undefined) {
    tpLines.push(
      `  TP2: ${sig.tp2.toFixed(2)} (+${tpDistPips(sig.tp2).toFixed(0)} pips)${sig.tp2Hit ? " ✅" : ""}`
    );
  }
  if (sig.tpTargetsCount >= 3 && sig.tp3 !== null && sig.tp3 !== undefined) {
    tpLines.push(
      `  TP3: ${sig.tp3.toFixed(2)} (+${tpDistPips(sig.tp3).toFixed(0)} pips)${sig.tp3Hit ? " ✅" : ""}`
    );
  }

  const tpBlock =
    sig.tpTargetsCount === 1
      ? [`🎯 TP: ${sig.tp1.toFixed(2)} (+${tpDistPips(sig.tp1).toFixed(0)} pips)${sig.tp1Hit ? " ✅" : ""}`]
      : ["🎯 Targets (weighted 40/30/30):", ...tpLines];

  return [
    `${baseHeader}${statusBadge}`,
    "━━━━━━━━━━━━━━",
    `📍 Entry: ${sig.entryLow.toFixed(2)} – ${sig.entryHigh.toFixed(2)}`,
    slLine,
    "",
    ...tpBlock,
    "",
    `⚖️ Risk/Reward: 1:${Number(sig.rrRatio.toFixed(1))}`,
  ].join("\n");
}

export function computeSignalPnlStats(
  completedSignals: TelegramTrackedSignal[],
  periodLabel: string,
  fromMs?: number,
  toMs?: number
): SignalPnlReportStats {
  const filtered = completedSignals.filter((s) => {
    if (s.outcome === "NONE") return false;
    const t = s.closedAt || s.createdAt;
    if (fromMs !== undefined && t < fromMs) return false;
    if (toMs !== undefined && t > toMs) return false;
    return true;
  });

  let wins = 0;
  let losses = 0;
  let breakevens = 0;
  let winningPips = 0;
  let losingPips = 0;
  let rawWins = 0;
  let rawLosses = 0;
  let rawWinningPips = 0;
  let rawLosingPips = 0;
  let rawPendingCount = 0;
  let tp1Hits = 0;
  let tp2Hits = 0;
  let tp3Hits = 0;

  for (const s of filtered) {
    if (s.tp1Hit) tp1Hits += 1;
    if (s.tp2Hit) tp2Hits += 1;
    if (s.tp3Hit) tp3Hits += 1;
    if (s.outcome === "WIN" && s.netPips > 0) {
      wins += 1;
      winningPips += s.netPips;
    } else if (s.outcome === "LOSS" && s.netPips < 0) {
      losses += 1;
      losingPips += Math.abs(s.netPips);
    } else {
      breakevens += 1;
    }

    if (s.shadowOutcome === "PENDING") {
      rawPendingCount += 1;
    } else {
      const rOut = s.shadowOutcome ?? s.outcome;
      const rPips = s.shadowNetPips ?? s.netPips;
      if (rOut === "WIN" && rPips > 0) {
        rawWins += 1;
        rawWinningPips += rPips;
      } else if (rOut === "LOSS" && rPips < 0) {
        rawLosses += 1;
        rawLosingPips += Math.abs(rPips);
      }
    }
  }

  const totalSignals = filtered.length;
  const netPips = Number((winningPips - losingPips).toFixed(1));
  const rawNetPips = Number((rawWinningPips - rawLosingPips).toFixed(1));
  const winRate = totalSignals > 0 ? Number(((wins / totalSignals) * 100).toFixed(2)) : 0;
  const avgWinPips = wins > 0 ? Number((winningPips / wins).toFixed(1)) : 0;
  const avgLossPips = losses > 0 ? Number((losingPips / losses).toFixed(1)) : 0;

  return {
    periodLabel,
    totalSignals,
    wins,
    losses,
    breakevens,
    winRate,
    winningPips: Number(winningPips.toFixed(1)),
    losingPips: Number(losingPips.toFixed(1)),
    netPips,
    avgWinPips,
    avgLossPips,
    rawWinningPips: Number(rawWinningPips.toFixed(1)),
    rawLosingPips: Number(rawLosingPips.toFixed(1)),
    rawNetPips,
    rawWins,
    rawLosses,
    rawPendingCount,
    tp1Hits,
    tp2Hits,
    tp3Hits,
  };
}

export function computeWeightedSignalPips(
  sig: Pick<TelegramTrackedSignal, "side" | "filledPrice" | "entryMid" | "tp1" | "tp2" | "tp1Hit" | "tp2Hit" | "tpTargetsCount">,
  closePrice: number,
  pipSize = 0.1,
  partialTpEnabled = false
): number {
  const entry = sig.filledPrice ?? sig.entryMid;
  const toPips = (px: number) =>
    priceDeltaToPips(sig.side === "BUY" ? px - entry : entry - px, pipSize);

  if (!partialTpEnabled || (!sig.tp1Hit && !sig.tp2Hit)) {
    return toPips(closePrice);
  }

  let realized = 0;
  let remainingWeight = 1.0;
  if (sig.tp1Hit) {
    const w1 = sig.tpTargetsCount === 1 ? 1.0 : sig.tpTargetsCount === 2 ? 0.5 : 0.4;
    realized += toPips(sig.tp1) * w1;
    remainingWeight -= w1;
  }
  if (sig.tp2Hit && sig.tp2 !== null && sig.tp2 !== undefined) {
    const w2 = sig.tpTargetsCount === 2 ? remainingWeight : 0.3;
    realized += toPips(sig.tp2) * w2;
    remainingWeight -= w2;
  }
  if (remainingWeight > 0) {
    realized += toPips(closePrice) * remainingWeight;
  }
  return Number(realized.toFixed(1));
}

export function computeVirtualSignalPnlUsd(
  sig: Pick<TelegramTrackedSignal, "filledPrice" | "entryMid" | "initialSl">,
  netPips: number,
  currentBalanceUsd: number,
  cfg: Pick<GoldTelegramSignalConfig, "sizingMode" | "riskPctPerSignal" | "fixedLotSize" | "pipSize">
): number {
  const pipSize = Math.max(0.001, cfg.pipSize || 0.1);
  if (cfg.sizingMode === "FIXED_LOT") {
    const lots = Math.max(0.01, Number(cfg.fixedLotSize) || 0.01);
    return Number((netPips * pipSize * 100 * lots).toFixed(2));
  }
  const entry = sig.filledPrice ?? sig.entryMid;
  const slPips = Math.max(1, priceDeltaToPips(Math.abs(entry - sig.initialSl), pipSize));
  const riskUsd = Math.max(0, currentBalanceUsd) * (Math.max(0.1, Number(cfg.riskPctPerSignal) || 1.0) / 100);
  return Number((riskUsd * (netPips / slPips)).toFixed(2));
}

export const SIGNAL_MILESTONE_THRESHOLDS = [10, 25, 50, 100, 150, 200, 300, 500, 1000];

export function checkNextMilestonePct(
  initialBalanceUsd: number,
  currentBalanceUsd: number,
  lastMilestonePct: number
): number | null {
  if (!Number.isFinite(initialBalanceUsd) || initialBalanceUsd <= 0) return null;
  const growthPct = ((currentBalanceUsd - initialBalanceUsd) / initialBalanceUsd) * 100;
  let highest: number | null = null;
  for (const t of SIGNAL_MILESTONE_THRESHOLDS) {
    if (growthPct >= t && t > lastMilestonePct) {
      highest = t;
    }
  }
  return highest;
}

export function formatSignalUsd(amount: number): string {
  const value = Math.abs(Number(amount) || 0);
  return `$ ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatTelegramPerformanceReport(
  title: string,
  stats: SignalPnlReportStats,
  balanceInfo?: { initialBalanceUsd: number; currentBalanceUsd: number; showBalance?: boolean }
): string {
  const winStr = `+${Math.round(stats.winningPips).toLocaleString("en-US")}`;
  const lossStr = `-${Math.round(stats.losingPips).toLocaleString("en-US")}`;
  const netSign = stats.netPips >= 0 ? "+" : "";
  const netStr = `${netSign}${Math.round(stats.netPips).toLocaleString("en-US")}`;
  const rawSign = stats.rawNetPips >= 0 ? "+" : "";
  const rawNetStr = `${rawSign}${Math.round(stats.rawNetPips).toLocaleString("en-US")}`;
  const rawWinStr = `+${Math.round(stats.rawWinningPips).toLocaleString("en-US")}`;
  const rawLossStr = `-${Math.round(stats.rawLosingPips).toLocaleString("en-US")}`;

  const lines = [
    `📊 ${title}`,
    "━━━━━━━━━━━━━━",
    `🟢 Winning Pips: ${winStr} Pips`,
    `🔴 Losing Pips: ${lossStr} Pips`,
    `💰 Net Result: ${netStr} Pips`,
    "",
    `✅ Wins: ${stats.wins}  |  ❌ Losses: ${stats.losses}  |  ⚖️ BE: ${stats.breakevens}`,
    `🎯 TP Hits: TP1 ${stats.tp1Hits} · TP2 ${stats.tp2Hits} · TP3 ${stats.tp3Hits}`,
    `📈 Win Rate: ${stats.winRate.toFixed(1)}%`,
  ];

  if (Math.abs(stats.rawNetPips - stats.netPips) >= 1) {
    lines.push(
      "",
      `ℹ️ Raw (No-Trail): ${rawNetStr} Pips (${rawWinStr} / ${rawLossStr})${stats.rawPendingCount > 0 ? ` [${stats.rawPendingCount} pending]` : ""}`
    );
  }

  if (balanceInfo?.showBalance && balanceInfo.initialBalanceUsd > 0) {
    const netUsd = balanceInfo.currentBalanceUsd - balanceInfo.initialBalanceUsd;
    const growthPct = (netUsd / balanceInfo.initialBalanceUsd) * 100;
    const usdSign = netUsd >= 0 ? "+" : "-";
    const pctSign = growthPct >= 0 ? "+" : "";
    lines.push(
      "",
      `💼 Signal Account Growth:`,
      `🏁 Initial Balance: ${formatSignalUsd(balanceInfo.initialBalanceUsd)}`,
      `🏦 Current Balance: ${formatSignalUsd(balanceInfo.currentBalanceUsd)}`,
      `📈 Total PnL: ${usdSign}${formatSignalUsd(netUsd)} (${pctSign}${growthPct.toFixed(2)}%)`
    );
  }

  return lines.join("\n");
}

export function formatTodaySummaryBlock(
  completedSignals: TelegramTrackedSignal[],
  now = Date.now()
): string {
  const utc = new Date(now);
  const dayStart = Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 0, 0, 0);
  const stats = computeSignalPnlStats(completedSignals, "Today", dayStart, now);
  const netSign = stats.netPips >= 0 ? "+" : "";
  return [
    "📊 Today's Summary",
    `Trades: ${stats.totalSignals}  |  ✅ ${stats.wins}W · ❌ ${stats.losses}L${stats.breakevens > 0 ? ` · ⚖️ ${stats.breakevens}BE` : ""}`,
    `Won: +${stats.winningPips.toFixed(1)} pips  |  Lost: -${stats.losingPips.toFixed(1)} pips`,
    `Net: ${netSign}${stats.netPips.toFixed(1)} pips`,
  ].join("\n");
}

/**
 * Structure-aware (S/R flip & swing pivot) + trailing stop evaluator.
 * - BUY SL only moves UP; SELL SL only moves DOWN.
 * - When candle structure is supplied, anchors SL behind broken resistance-turned-support (BUY)
 *   or above broken support-turned-resistance (SELL) + ATR buffer so normal pullbacks don't wick it out.
 */
export function evaluateVirtualSignalTrailing(
  sig: TelegramTrackedSignal,
  livePrice: number,
  cfg: GoldTelegramSignalConfig,
  marketCtx?: {
    candles?: Array<{ high: number; low: number; close: number }>;
    atr?: number;
    botAutoBreakeven?: boolean;
    botAutoTrailingStop?: boolean;
  }
): {
  newSl: number;
  prevSl: number;
  eventKind: "BREAKEVEN" | "PROFIT_LOCK" | "TRAILING" | null;
} {
  const entry = sig.filledPrice ?? sig.entryMid;
  const prevSl = sig.currentSl;
  let candidateSl = prevSl;
  let eventKind: "BREAKEVEN" | "PROFIT_LOCK" | "TRAILING" | null = null;

  const profitPrice = sig.side === "BUY" ? livePrice - entry : entry - livePrice;
  const profitPips = priceDeltaToPips(profitPrice, cfg.pipSize);
  const initialSlDist = Math.abs(entry - sig.initialSl);
  const curR = initialSlDist > 0.1 ? profitPrice / initialSlDist : 0;

  const allowBe = cfg.breakevenEnabled && (marketCtx?.botAutoBreakeven ?? true);
  const allowTrail = cfg.trailingEnabled && (marketCtx?.botAutoTrailingStop ?? true);

  // Match real trading bot 1:1: Breakeven only triggers at >= 1.0R (100% of SL distance)
  const beReached = initialSlDist > 0.1 ? curR >= 1.0 : profitPips >= cfg.breakevenTriggerPips;
  if (allowBe && !sig.breakevenMoved && beReached) {
    candidateSl = Number((sig.side === "BUY" ? entry + 0.15 : entry - 0.15).toFixed(2));
    eventKind = "BREAKEVEN";
  }

  if (cfg.profitLockEnabled && !sig.profitLocked && profitPips >= cfg.profitLockTriggerPips) {
    const lockDelta = pipsToPriceDelta(cfg.profitLockOffsetPips, cfg.pipSize);
    const lockSl = sig.side === "BUY" ? entry + lockDelta : entry - lockDelta;
    if ((sig.side === "BUY" && lockSl > candidateSl) || (sig.side === "SELL" && lockSl < candidateSl)) {
      candidateSl = lockSl;
      eventKind = "PROFIT_LOCK";
    }
  }

  // Match real trading bot 1:1: Trailing Stop only activates at >= 1.5R
  const trailReached = initialSlDist > 0.1 ? curR >= 1.5 : profitPips >= cfg.trailingStartPips;
  if (allowTrail && trailReached) {
    const minStep = Math.max(cfg.pipSize * 5, 0.5); // require >= $0.50 move to avoid spam
    const candles = marketCtx?.candles;
    const atr = Math.max(0.5, marketCtx?.atr ?? 2.0);
    const srBuffer = Math.max(cfg.pipSize * 5, atr * 0.28);
    let trailSl: number | null = null;

    if (candles && candles.length >= 12) {
      const recent = candles.slice(-45, -1); // closed candles only
      const swingHighs: number[] = [];
      const swingLows: number[] = [];
      for (let i = 2; i < recent.length - 2; i++) {
        if (
          recent[i].high >= recent[i - 1].high &&
          recent[i].high >= recent[i - 2].high &&
          recent[i].high >= recent[i + 1].high &&
          recent[i].high >= recent[i + 2].high
        ) {
          swingHighs.push(recent[i].high);
        }
        if (
          recent[i].low <= recent[i - 1].low &&
          recent[i].low <= recent[i - 2].low &&
          recent[i].low <= recent[i + 1].low &&
          recent[i].low <= recent[i + 2].low
        ) {
          swingLows.push(recent[i].low);
        }
      }

      if (sig.side === "BUY") {
        // Broken resistance turned support OR confirmed higher low, safely below livePrice & above entry
        const validLevels = [
          ...swingHighs.filter((h) => h < livePrice - srBuffer * 1.5 && h > entry + cfg.pipSize * 2),
          ...swingLows.filter((l) => l < livePrice - srBuffer && l > entry + cfg.pipSize * 2),
        ];
        if (validLevels.length > 0) {
          const bestAnchor = Math.max(...validLevels);
          trailSl = bestAnchor - srBuffer;
        }
      } else {
        // Broken support turned resistance OR confirmed lower high, safely above livePrice & below entry
        const validLevels = [
          ...swingLows.filter((l) => l > livePrice + srBuffer * 1.5 && l < entry - cfg.pipSize * 2),
          ...swingHighs.filter((h) => h > livePrice + srBuffer && h < entry - cfg.pipSize * 2),
        ];
        if (validLevels.length > 0) {
          const bestAnchor = Math.min(...validLevels);
          trailSl = bestAnchor + srBuffer;
        }
      }
    } else {
      // Fallback for unit/simple calls without candle history
      const trailDist = pipsToPriceDelta(cfg.trailingDistancePips, cfg.pipSize);
      trailSl = sig.side === "BUY" ? livePrice - trailDist : livePrice + trailDist;
    }

    if (trailSl !== null) {
      if ((sig.side === "BUY" && trailSl > candidateSl) || (sig.side === "SELL" && trailSl < candidateSl)) {
        if (Math.abs(trailSl - prevSl) >= minStep) {
          candidateSl = trailSl;
          eventKind = "TRAILING";
        }
      }
    }
  }

  candidateSl = Number(candidateSl.toFixed(2));
  if (sig.side === "BUY" && candidateSl <= prevSl) {
    return { newSl: prevSl, prevSl, eventKind: null };
  }
  if (sig.side === "SELL" && candidateSl >= prevSl) {
    return { newSl: prevSl, prevSl, eventKind: null };
  }

  return { newSl: candidateSl, prevSl, eventKind };
}
