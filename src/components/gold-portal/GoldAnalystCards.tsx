"use client";

import React from "react";
import type { GoldWaveRead } from "@/lib/goldProAnalysis";
import type {
  DeltaRead,
  DepthRead,
  FootprintRead,
  IcebergEvent,
  LargeTradeRead,
  OrderFlowProvenance,
  OrderFlowWaveRead,
} from "@/lib/goldOrderFlowEngine";
import type { LiquidityMap, MtfMatrixRead, SmcRead } from "@/lib/goldLiquiditySMC";
import type { ExtendedVolumeProfile } from "@/lib/goldVolumeProfile";
import type { AnalystEventLite, AnalystSubScore, AnalystVerdict, ScenarioPlan } from "@/lib/goldAnalystEngine";
import type { GoldMacroRead } from "@/lib/goldProAnalysis";

export interface AnalystCardPrefs {
  collapsed: Record<string, boolean>;
  hidden: Record<string, boolean>;
}

export interface GoldAnalystCardsProps {
  verdict: AnalystVerdict;
  delta: DeltaRead | null;
  footprint: FootprintRead | null;
  wave: OrderFlowWaveRead | null;
  candleWave: GoldWaveRead | null;
  depth: DepthRead | null;
  largeTrades: LargeTradeRead | null;
  icebergs: IcebergEvent[] | null;
  liquidity: LiquidityMap | null;
  smc: SmcRead | null;
  dailyProfile: ExtendedVolumeProfile | null;
  weeklyProfile: ExtendedVolumeProfile | null;
  sessionProfile: ExtendedVolumeProfile | null;
  fixedRangeProfile: ExtendedVolumeProfile | null;
  mtf: MtfMatrixRead | null;
  macro: GoldMacroRead | null;
  macroEvents: AnalystEventLite[];
  macroNote: string | null;
  binanceSymbol: string;
  basisUsd: number | null;
  prefs: AnalystCardPrefs;
  onToggleCollapse: (id: string) => void;
}

export const ANALYST_CARD_DEFS: Array<{ id: string; title: string }> = [
  { id: "verdict", title: "1 · Unified Market Verdict" },
  { id: "wave", title: "2 · Wave Detector" },
  { id: "delta", title: "3 · Order Flow / Delta / CVD" },
  { id: "footprint", title: "4 · Footprint & Imbalance" },
  { id: "stepback", title: "5 · Step-back / Spoofing / Pull" },
  { id: "dom", title: "6 · DOM & Depth Imbalance" },
  { id: "liquidity", title: "7 · Expanded Liquidity Map" },
  { id: "profile", title: "8 · Volume Profile" },
  { id: "smc", title: "9 · SMC / Structure & MTF Matrix" },
  { id: "macro", title: "10 · Macro & News Risk" },
  { id: "scenarios", title: "11 · Scenarios & Why NOT to Trade" },
];

function fmt(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "--";
  return Number(v).toFixed(digits);
}

function signPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function biasColor(bias: string): string {
  if (bias.includes("BULL")) return "text-emerald-300";
  if (bias.includes("BEAR")) return "text-rose-300";
  return "text-slate-300";
}

function biasBg(bias: string): string {
  if (bias.includes("BULL")) return "border-emerald-500/40 bg-emerald-500/10 text-emerald-200";
  if (bias.includes("BEAR")) return "border-rose-500/40 bg-rose-500/10 text-rose-200";
  return "border-slate-600/60 bg-slate-800/60 text-slate-200";
}

function SourceBadge({ provenance, symbol, isTape }: { provenance: OrderFlowProvenance; symbol?: string; isTape?: boolean }) {
  if (provenance === "REAL_TAPE" && isTape !== false) {
    return (
      <span className="px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 text-[9px] font-mono whitespace-nowrap">
        REAL TAPE • BINANCE {symbol || "XAUUSDT"}
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[9px] font-mono whitespace-nowrap">
      OHLC PROXY (ESTIMATED)
    </span>
  );
}

function NoTape({ label }: { label: string }) {
  return (
    <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
      {label} — no real Binance tape/depth is available. This card is NOT filled with fabricated values from candles.
    </div>
  );
}

function Card({
  id,
  title,
  badge,
  prefs,
  onToggleCollapse,
  children,
}: {
  id: string;
  title: string;
  badge?: React.ReactNode;
  prefs: AnalystCardPrefs;
  onToggleCollapse: (id: string) => void;
  children: React.ReactNode;
}) {
  const collapsed = Boolean(prefs.collapsed[id]);
  return (
    <section className="rounded-xl border border-slate-800/90 bg-[#0a101c] overflow-hidden">
      <header className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-900/70 border-b border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="text-[11px] font-semibold tracking-wide text-slate-200 uppercase truncate">{title}</h3>
          {badge}
        </div>
        <button
          type="button"
          onClick={() => onToggleCollapse(id)}
          className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0"
        >
          {collapsed ? "Expand" : "Collapse"}
        </button>
      </header>
      {!collapsed && <div className="p-3 space-y-2.5">{children}</div>}
    </section>
  );
}

function Row({ label, value, accent }: { label: string; value: React.ReactNode; accent?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono ${accent || "text-slate-200"}`}>{value}</span>
    </div>
  );
}

function SubScoreBars({ subs }: { subs: AnalystSubScore[] }) {
  return (
    <div className="space-y-1.5">
      {subs.map((s) => {
        const pct = Math.max(0, Math.min(100, s.score));
        const color = s.score >= 54 ? "bg-emerald-400" : s.score <= 46 ? "bg-rose-400" : "bg-slate-500";
        return (
          <div key={s.key}>
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-slate-300">
                {s.label}
                {s.effectiveWeight < s.weight ? (
                  <span className="ml-1 text-amber-400/90">(weighted ×{(s.effectiveWeight / Math.max(0.01, s.weight)).toFixed(2)})</span>
                ) : null}
              </span>
              <span className="text-slate-300">{s.score}</span>
            </div>
            <div className="relative h-1.5 rounded bg-slate-800 mt-0.5">
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-600/70" />
              <div
                className={`absolute top-0 bottom-0 ${color} rounded`}
                style={{
                  left: pct >= 50 ? "50%" : `${pct}%`,
                  width: `${Math.abs(pct - 50)}%`,
                }}
              />
            </div>
            {s.reasons.length > 0 && (
              <div className="text-[10px] text-slate-500 leading-snug mt-0.5">{s.reasons[0]}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ScenarioColumn({ plan, accent }: { plan: ScenarioPlan; accent: "bull" | "bear" }) {
  const isBull = accent === "bull";
  return (
    <div className={`rounded-lg border p-2.5 space-y-2 ${isBull ? "border-emerald-500/25 bg-emerald-500/[0.04]" : "border-rose-500/25 bg-rose-500/[0.04]"}`}>
      <div className={`text-[11px] font-semibold ${isBull ? "text-emerald-300" : "text-rose-300"}`}>{plan.title}</div>
      <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
        <div className="bg-slate-900/70 rounded px-2 py-1">
          <div className="text-slate-500">Entry zone</div>
          <div className="text-slate-200">
            {fmt(plan.entryZone.from)} – {fmt(plan.entryZone.to)}
          </div>
        </div>
        <div className="bg-slate-900/70 rounded px-2 py-1">
          <div className="text-slate-500">Invalidation</div>
          <div className="text-amber-300">{fmt(plan.invalidation)}</div>
        </div>
        <div className="bg-slate-900/70 rounded px-2 py-1">
          <div className="text-slate-500">TP1 / TP2 / TP3</div>
          <div className="text-slate-200">
            {fmt(plan.targets.tp1)} / {fmt(plan.targets.tp2)} / {fmt(plan.targets.tp3)}
          </div>
        </div>
        <div className="bg-slate-900/70 rounded px-2 py-1">
          <div className="text-slate-500">R:R to TP1</div>
          <div className="text-slate-200">
            {(() => {
              const entry = (plan.entryZone.from + plan.entryZone.to) / 2;
              const risk = Math.abs(entry - plan.invalidation);
              const reward = Math.abs(plan.targets.tp1 - entry);
              return risk > 0 ? `${(reward / risk).toFixed(2)}R` : "--";
            })()}
          </div>
        </div>
      </div>
      <div>
        <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Trigger conditions</div>
        <ul className="space-y-1">
          {plan.triggerConditions.map((c, i) => (
            <li key={i} className="text-[10.5px] text-slate-300 leading-snug flex gap-1.5">
              <span className="text-slate-600">▸</span>
              <span>{c}</span>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Confirmation checklist</div>
        <div className="space-y-0.5">
          {plan.confirmationChecklist.map((c, i) => (
            <div key={i} className="flex items-start gap-1.5 text-[10.5px]">
              <span className={c.passed ? "text-emerald-400" : "text-rose-400"}>{c.passed ? "✓" : "✕"}</span>
              <span className={c.passed ? "text-slate-300" : "text-slate-500"}>{c.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Sparkline({ values, height = 44 }: { values: number[]; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 220;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${height - ((v - min) / span) * (height - 4) - 2}`)
    .join(" ");
  const last = values[values.length - 1];
  const color = last >= 0 ? "#34d399" : "#fb7185";
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="w-full" style={{ height }}>
      <line x1="0" y1={height - ((0 - min) / span) * (height - 4) - 2} x2={w} y2={height - ((0 - min) / span) * (height - 4) - 2} stroke="rgba(100,116,139,0.35)" strokeWidth="0.7" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.4" />
    </svg>
  );
}

function profileBlock(p: ExtendedVolumeProfile | null, title: string) {
  if (!p) {
    return (
      <div className="rounded-lg border border-slate-800 bg-slate-900/50 px-2.5 py-2 text-[10.5px] text-slate-500">
        {title}: not enough candles.
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 px-2.5 py-2 space-y-1">
      <div className="flex items-center justify-between">
        <span className="text-[10.5px] font-semibold text-slate-200">{p.label}</span>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${p.balanceState === "BALANCED" ? "bg-slate-800 text-slate-300" : "bg-sky-500/15 text-sky-300"}`}>
          {p.balanceState}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
        <div><span className="text-slate-500">VAL </span><span className="text-slate-200">{fmt(p.val)}</span></div>
        <div><span className="text-slate-500">POC </span><span className="text-amber-300">{fmt(p.poc)}</span></div>
        <div><span className="text-slate-500">VAH </span><span className="text-slate-200">{fmt(p.vah)}</span></div>
      </div>
      <div className="text-[10px] text-slate-400">
        Migration: <span className="font-mono text-slate-200">{p.valueMigration.replace(/_/g, " ")}</span> · HVN {p.hvn.length} / LVN {p.lvn.length}
      </div>
      {p.hvn.length > 0 && (
        <div className="text-[9.5px] font-mono text-slate-500 truncate">
          HVN: {p.hvn.slice(0, 4).map((h) => `$${h.price.toFixed(2)}`).join(" · ")}
        </div>
      )}
    </div>
  );
}

export const GoldAnalystCards: React.FC<GoldAnalystCardsProps> = (props) => {
  const {
    verdict,
    delta,
    footprint,
    wave,
    candleWave,
    depth,
    largeTrades,
    icebergs,
    liquidity,
    smc,
    dailyProfile,
    weeklyProfile,
    sessionProfile,
    fixedRangeProfile,
    mtf,
    macro,
    macroEvents,
    macroNote,
    binanceSymbol,
    basisUsd,
    prefs,
    onToggleCollapse,
  } = props;

  const tape = verdict.provenance.tape;
  const hidden = prefs.hidden;
  const card = (id: string) => !hidden[id];

  const biasLadder: AnalystVerdict["bias"][] = [
    "EXTREME_BEARISH",
    "STRONG_BEARISH",
    "BEARISH",
    "SLIGHTLY_BEARISH",
    "NEUTRAL_CHOP",
    "SLIGHTLY_BULLISH",
    "BULLISH",
    "STRONG_BULLISH",
    "EXTREME_BULLISH",
  ];

  const macroEventsList = [...macroEvents]
    .map((e) => ({
      ...e,
      minutesUntil:
        Number.isFinite(Number(e.minutesUntil)) && e.minutesUntil !== undefined
          ? Number(e.minutesUntil)
          : Math.round((Number(e.timestampMs ?? 0) - Date.now()) / 60000),
    }))
    .sort((a, b) => Math.abs(a.minutesUntil) - Math.abs(b.minutesUntil))
    .slice(0, 8);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-3">
      {/* 1. Verdict */}
      {card("verdict") && (
        <Card
          id="verdict"
          title={ANALYST_CARD_DEFS[0].title}
          badge={<SourceBadge provenance={verdict.dataQuality === "OHLC_PROXY" ? "OHLC_PROXY" : verdict.provenance.tape} symbol={binanceSymbol} isTape={verdict.dataQuality !== "OHLC_PROXY"} />}
          prefs={prefs}
          onToggleCollapse={onToggleCollapse}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className={`text-xl font-bold ${biasColor(verdict.bias)}`}>{verdict.biasLabel}</div>
              <div className="text-[10.5px] font-mono text-slate-400">
                Bias score {verdict.biasScore}/100 · Condition: <span className="text-slate-200">{verdict.conditionLabel}</span>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[9px] uppercase tracking-wider text-slate-500">Confidence</div>
              <div className="text-2xl font-mono font-bold text-amber-300">{verdict.confidence}%</div>
              <div className="text-[9px] font-mono text-slate-400">Quality: {verdict.dataQuality}</div>
            </div>
          </div>

          <div className="flex gap-1">
            {biasLadder.map((b) => {
              const active = b === verdict.bias;
              const bull = b.includes("BULL");
              const bear = b.includes("BEAR");
              return (
                <div
                  key={b}
                  title={b.replace(/_/g, " ")}
                  className={`h-2 flex-1 rounded-sm ${
                    active
                      ? bull
                        ? "bg-emerald-400"
                        : bear
                          ? "bg-rose-400"
                          : "bg-slate-300"
                      : bull
                        ? "bg-emerald-500/15"
                        : bear
                          ? "bg-rose-500/15"
                          : "bg-slate-700"
                  }`}
                />
              );
            })}
          </div>
          <div className="flex justify-between text-[8.5px] font-mono text-slate-500">
            <span>Extreme Bearish</span>
            <span>Neutral / Chop</span>
            <span>Extreme Bullish</span>
          </div>

          <div className="rounded-lg bg-slate-900/70 border border-slate-800 px-3 py-2 text-[11px] leading-relaxed text-slate-200">
            {verdict.briefing}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-center">
            {[
              { label: "Micro (5–15 bars)", v: verdict.horizon.micro },
              { label: "Mid (30–120 bars)", v: verdict.horizon.mid },
              { label: "Macro (200–500 + HTF)", v: verdict.horizon.macro },
            ].map((h) => (
              <div key={h.label} className="rounded-lg bg-slate-900/60 border border-slate-800 px-2 py-1.5">
                <div className="text-[9px] text-slate-500">{h.label}</div>
                <div className={`text-sm font-mono font-bold ${h.v >= 54 ? "text-emerald-300" : h.v <= 46 ? "text-rose-300" : "text-slate-200"}`}>{Math.round(h.v)}</div>
              </div>
            ))}
          </div>
          <div className="text-[10px] text-slate-400">
            Horizon alignment: <span className="font-mono text-slate-200">{verdict.horizon.alignment}</span> — {verdict.horizon.note}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono">
            <div className="rounded bg-slate-900/60 px-2 py-1"><div className="text-slate-500">BSL</div><div className="text-rose-300">{fmt(verdict.keyLevels.nearestBsL)}</div></div>
            <div className="rounded bg-slate-900/60 px-2 py-1"><div className="text-slate-500">SSL</div><div className="text-emerald-300">{fmt(verdict.keyLevels.nearestSsL)}</div></div>
            <div className="rounded bg-slate-900/60 px-2 py-1"><div className="text-slate-500">POC</div><div className="text-amber-300">{fmt(verdict.keyLevels.poc)}</div></div>
            <div className="rounded bg-slate-900/60 px-2 py-1"><div className="text-slate-500">VAH / VAL</div><div className="text-slate-200">{fmt(verdict.keyLevels.vah)} / {fmt(verdict.keyLevels.val)}</div></div>
          </div>

          <div>
            <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1.5">Weighted sub-scores (0–100, 50 = neutral)</div>
            <SubScoreBars subs={verdict.subScores} />
          </div>
        </Card>
      )}

      {/* 2. Wave */}
      {card("wave") && (
        <Card id="wave" title={ANALYST_CARD_DEFS[1].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          {wave && wave.available ? (
            <>
              <div className="flex items-center justify-between">
                <div className={`text-base font-bold ${wave.direction === "BULLISH" ? "text-emerald-300" : "text-rose-300"}`}>
                  {wave.direction} wave · {wave.phaseLabel}
                </div>
                <SourceBadge provenance="REAL_TAPE" symbol={binanceSymbol} />
              </div>
              <div className="h-1.5 rounded bg-slate-800 overflow-hidden">
                <div className={`h-full ${wave.direction === "BULLISH" ? "bg-emerald-400" : "bg-rose-400"}`} style={{ width: `${wave.strength}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-x-3">
                <Row label="Strength" value={`${wave.strength}/100`} />
                <Row label="Intensity" value={`${wave.intensityPerSec}/s`} />
                <Row label="Duration" value={`${wave.durationBars} bars / ${wave.durationMinutes}m`} />
                <Row label="Acceleration" value={wave.acceleration >= 0 ? `+${wave.acceleration}` : String(wave.acceleration)} accent={wave.acceleration >= 0 ? "text-emerald-300" : "text-rose-300"} />
                <Row label="Buy participation" value={`${wave.buyParticipationPct}%`} accent="text-emerald-300" />
                <Row label="Sell participation" value={`${wave.sellParticipationPct}%`} accent="text-rose-300" />
                <Row label="Start → Last" value={`${fmt(wave.startPrice)} → ${fmt(wave.lastPrice)}`} />
                <Row label="Change" value={signPct(wave.changePct)} accent={wave.changePct >= 0 ? "text-emerald-300" : "text-rose-300"} />
              </div>
              {wave.exhaustionTriggers.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200">
                  Exhaustion triggers: {wave.exhaustionTriggers.join(" · ")}
                </div>
              )}
              <ul className="space-y-1">
                {wave.reasons.map((r, i) => (
                  <li key={i} className="text-[10.5px] text-slate-300 leading-snug">• {r}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <NoTape label="Tape wave unavailable" />
              {candleWave && (
                <div className="space-y-1">
                  <div className="text-[10px] uppercase tracking-wide text-amber-400/80">OHLC candle wave fallback (estimated)</div>
                  <Row label="Wave" value={`${candleWave.kind} · ${candleWave.phaseLabel}`} />
                  <Row label="Strength" value={`${candleWave.strengthScore}/100 (${candleWave.strengthLabel})`} />
                  <Row label="Health" value={candleWave.waveHealth} />
                  <Row label="Continuation" value={`${candleWave.continuationPct}%`} />
                  <div className="text-[10.5px] text-slate-300">{candleWave.reasons.slice(0, 3).join(" · ")}</div>
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {/* 3. Delta / CVD */}
      {card("delta") && (
        <Card
          id="delta"
          title={ANALYST_CARD_DEFS[2].title}
          badge={<SourceBadge provenance={delta?.available ? "REAL_TAPE" : "OHLC_PROXY"} symbol={binanceSymbol} />}
          prefs={prefs}
          onToggleCollapse={onToggleCollapse}
        >
          {delta && delta.available ? (
            <>
              <div className="grid grid-cols-2 gap-x-3">
                <Row label="Buying pressure" value={`${delta.buyPressurePct}%`} accent={delta.buyPressurePct >= 50 ? "text-emerald-300" : "text-rose-300"} />
                <Row label="Delta" value={`${delta.delta >= 0 ? "+" : ""}${delta.delta} (${signPct(delta.deltaPct)})`} accent={delta.delta >= 0 ? "text-emerald-300" : "text-rose-300"} />
                <Row label="CVD trend" value={delta.cvdTrend} accent={delta.cvdTrend === "RISING" ? "text-emerald-300" : delta.cvdTrend === "FALLING" ? "text-rose-300" : "text-slate-300"} />
                <Row label="CVD slope" value={`${delta.cvdSlope >= 0 ? "+" : ""}${delta.cvdSlope}/bar`} />
                <Row label="CVD momentum" value={`${delta.cvdMomentum >= 0 ? "+" : ""}${delta.cvdMomentum}`} />
                <Row label="Buy / Sell volume" value={`${delta.totalBuyVolume} / ${delta.totalSellVolume}`} />
                <Row label="Aggressive vs passive" value={`${delta.aggressiveSharePct}% / ${delta.passiveSharePct}%`} />
                <Row label="Absorption" value={delta.absorption.side === "NONE" ? "None" : delta.absorption.side.replace(/_/g, " ")} accent={delta.absorption.side === "BUYERS_ABSORBING_SELLS" ? "text-emerald-300" : delta.absorption.side === "SELLERS_ABSORBING_BUYS" ? "text-rose-300" : "text-slate-300"} />
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-0.5">Rolling CVD</div>
                <Sparkline values={delta.bars.slice(-40).map((b) => b.cvd)} />
              </div>
              <div className={`rounded-lg border px-2.5 py-1.5 text-[10.5px] ${delta.divergence.detected ? "border-amber-500/35 bg-amber-500/10 text-amber-200" : "border-slate-800 bg-slate-900/50 text-slate-400"}`}>
                <span className="font-semibold">CVD divergence: </span>
                {delta.divergence.detected ? `${delta.divergence.kind} · ${delta.divergence.strength} — ` : ""}
                {delta.divergence.note}
              </div>
              {delta.absorption.side !== "NONE" && (
                <div className="text-[10.5px] text-slate-300">{delta.absorption.note} (strength {delta.absorption.strength}/100)</div>
              )}
              <ul className="space-y-0.5">
                {delta.reasons.slice(0, 4).map((r, i) => (
                  <li key={i} className="text-[10px] text-slate-400 leading-snug">• {r}</li>
                ))}
              </ul>
            </>
          ) : (
            <NoTape label="Delta / CVD card" />
          )}
        </Card>
      )}

      {/* 4. Footprint */}
      {card("footprint") && (
        <Card
          id="footprint"
          title={ANALYST_CARD_DEFS[3].title}
          badge={<SourceBadge provenance={footprint?.available ? "REAL_TAPE" : "OHLC_PROXY"} symbol={binanceSymbol} />}
          prefs={prefs}
          onToggleCollapse={onToggleCollapse}
        >
          {footprint && footprint.available && footprint.latest ? (
            <>
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>Tick ${footprint.tickUsd} · ratio ≥ 3x · stacked ≥ 3</span>
                <span>Latest bar: {new Date(footprint.latest.barStart).toISOString().slice(11, 19)} UTC</span>
              </div>
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-[10px] font-mono">
                  <thead className="sticky top-0 bg-slate-900 text-slate-500">
                    <tr>
                      <th className="text-left px-1.5 py-1">Price</th>
                      <th className="text-right px-1.5 py-1 text-emerald-300">Bid x Ask</th>
                      <th className="text-right px-1.5 py-1 text-rose-300">Ask x Bid</th>
                      <th className="text-center px-1.5 py-1">Tag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...footprint.latest.levels].reverse().map((l) => (
                      <tr key={l.price} className={`border-t border-slate-800/60 ${l.isPoc ? "bg-amber-500/10" : ""}`}>
                        <td className="px-1.5 py-0.5 text-slate-200">{l.price.toFixed(2)}</td>
                        <td className={`text-right px-1.5 py-0.5 ${l.buyImbalance ? "text-emerald-300 font-bold" : "text-slate-300"}`}>{l.buyVolume.toFixed(2)}</td>
                        <td className={`text-right px-1.5 py-0.5 ${l.sellImbalance ? "text-rose-300 font-bold" : "text-slate-300"}`}>{l.sellVolume.toFixed(2)}</td>
                        <td className="text-center px-1.5 py-0.5">
                          {l.isPoc && <span className="text-amber-300">POC</span>}
                          {l.isHvn && !l.isPoc && <span className="text-sky-300 ml-1">HVN</span>}
                          {l.buyImbalance && <span className="text-emerald-300 ml-1">+IMB</span>}
                          {l.sellImbalance && <span className="text-rose-300 ml-1">-IMB</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="grid grid-cols-2 gap-x-3">
                <Row label="Stacked buy / sell" value={`${footprint.maxStackedBuy} / ${footprint.maxStackedSell}`} accent={footprint.maxStackedBuy >= 3 ? "text-emerald-300" : footprint.maxStackedSell >= 3 ? "text-rose-300" : "text-slate-200"} />
                <Row label="Diagonal imbalances" value={`${footprint.totalBuyImbalances} buy / ${footprint.totalSellImbalances} sell`} />
                <Row label="Unfinished auction" value={`${footprint.latest.unfinishedHigh ? "High" : "-"} / ${footprint.latest.unfinishedLow ? "Low" : "-"}`} />
                <Row label="Exhaustion" value={`${footprint.latest.buyingExhaustion ? "Buying" : footprint.latest.sellingExhaustion ? "Selling" : "None"}`} />
              </div>
              <ul className="space-y-0.5">
                {footprint.narrative.map((n, i) => (
                  <li key={i} className="text-[10.5px] text-slate-300 leading-snug">• {n}</li>
                ))}
              </ul>
            </>
          ) : (
            <NoTape label="Footprint card" />
          )}
        </Card>
      )}

      {/* 5. Step-back / spoofing */}
      {card("stepback") && (
        <Card
          id="stepback"
          title={ANALYST_CARD_DEFS[4].title}
          badge={<SourceBadge provenance={depth?.available ? "REAL_TAPE" : "OHLC_PROXY"} symbol={binanceSymbol} />}
          prefs={prefs}
          onToggleCollapse={onToggleCollapse}
        >
          {depth && depth.available ? (
            <>
              <div className="grid grid-cols-2 gap-x-3">
                <Row label="Bid pulled (cancelled)" value={depth.pulling.bidPulledQty.toFixed(3)} accent="text-rose-300" />
                <Row label="Ask pulled (cancelled)" value={depth.pulling.askPulledQty.toFixed(3)} accent="text-emerald-300" />
                <Row label="Bid stacked" value={depth.pulling.bidStackedQty.toFixed(3)} accent="text-emerald-300" />
                <Row label="Ask stacked" value={depth.pulling.askStackedQty.toFixed(3)} accent="text-rose-300" />
              </div>

              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Step-back feed — executed vs cancelled</div>
                {depth.stepBackFeed.length === 0 ? (
                  <div className="text-[10.5px] text-slate-500">No significant depth change since the previous snapshot.</div>
                ) : (
                  <div className="max-h-40 overflow-y-auto space-y-0.5">
                    {depth.stepBackFeed.slice(0, 12).map((s, i) => (
                      <div key={`${s.side}_${s.price}_${i}`} className="flex items-center justify-between gap-2 text-[10px] font-mono bg-slate-900/60 rounded px-2 py-1">
                        <span className={s.side === "BID" ? "text-emerald-300" : "text-rose-300"}>{s.side} {s.price.toFixed(2)}</span>
                        <span className="text-slate-400">
                          Δrest {s.restingReduction.toFixed(2)} · exec {s.executedQty.toFixed(2)} · <span className={s.cancelledQty > 0 ? "text-amber-300" : "text-slate-500"}>cancelled {s.cancelledQty.toFixed(2)}</span>
                        </span>
                        <span className={`px-1 rounded text-[9px] ${s.classification === "PULLED_CANCELLED" ? "bg-amber-500/15 text-amber-300" : s.classification === "STACKED" ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-800 text-slate-400"}`}>
                          {s.classification.replace(/_/g, " ")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Spoof-like pull alerts</div>
                {depth.spoofAlerts.length === 0 ? (
                  <div className="text-[10.5px] text-slate-500">No spoof-like wall pull detected.</div>
                ) : (
                  <div className="space-y-1">
                    {depth.spoofAlerts.slice(0, 4).map((a, i) => (
                      <div key={i} className="rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[10.5px] text-rose-200">
                        <span className="font-mono font-bold">{a.label}</span> · {a.side} ${a.price.toFixed(2)} · {a.cancelRatioPct}% cancelled ({a.cancelledQty.toFixed(2)}) vs {a.executedQty.toFixed(2)} filled
                        <div className="text-[10px] text-rose-200/80 mt-0.5">{a.note}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <NoTape label="Step-back / spoofing card" />
          )}
        </Card>
      )}

      {/* 6. DOM */}
      {card("dom") && (
        <Card
          id="dom"
          title={ANALYST_CARD_DEFS[5].title}
          badge={<SourceBadge provenance={depth?.available ? "REAL_TAPE" : "OHLC_PROXY"} symbol={binanceSymbol} />}
          prefs={prefs}
          onToggleCollapse={onToggleCollapse}
        >
          {depth && depth.available ? (
            <>
              <div className="grid grid-cols-2 gap-x-3">
                <Row label="Best bid / ask" value={`${depth.bestBid.toFixed(2)} / ${depth.bestAsk.toFixed(2)}`} />
                <Row label="Spread" value={`$${depth.spreadUsd.toFixed(2)} (${depth.spreadTicks} ticks)`} accent="text-amber-300" />
                <Row label="Total bid / ask qty" value={`${depth.totalBidQty.toFixed(2)} / ${depth.totalAskQty.toFixed(2)}`} />
                <Row label="Mid" value={depth.mid.toFixed(2)} />
              </div>
              <div className="space-y-1">
                {[
                  { label: "Top 5", v: depth.imbalanceTop5Pct },
                  { label: "Top 10", v: depth.imbalanceTop10Pct },
                  { label: "Top 25", v: depth.imbalanceTop25Pct },
                  { label: "Top 50", v: depth.imbalanceTop50Pct },
                ].map((x) => (
                  <div key={x.label} className="flex items-center gap-2 text-[10px] font-mono">
                    <span className="w-12 text-slate-400">{x.label}</span>
                    <div className="relative flex-1 h-2 rounded bg-slate-800">
                      <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-600" />
                      <div
                        className={`absolute top-0 bottom-0 rounded ${x.v >= 0 ? "bg-emerald-400" : "bg-rose-400"}`}
                        style={{ left: x.v >= 0 ? "50%" : `${50 + x.v / 2}%`, width: `${Math.abs(x.v) / 2}%` }}
                      />
                    </div>
                    <span className={`w-14 text-right ${x.v >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{x.v >= 0 ? "+" : ""}{x.v.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Large resting walls</div>
                {depth.walls.length === 0 ? (
                  <div className="text-[10.5px] text-slate-500">No percentile wall near mid.</div>
                ) : (
                  <div className="max-h-36 overflow-y-auto space-y-0.5">
                    {depth.walls.slice(0, 10).map((w, i) => (
                      <div key={i} className="flex items-center justify-between text-[10px] font-mono bg-slate-900/60 rounded px-2 py-1">
                        <span className={w.side === "BID" ? "text-emerald-300" : "text-rose-300"}>{w.side} ${w.price.toFixed(2)}</span>
                        <span className="text-slate-300">qty {w.qty.toFixed(2)}</span>
                        <span className="text-slate-500">${w.distanceUsd.toFixed(2)} away</span>
                        <span className={`${w.changeKind === "STACKING" ? "text-emerald-300" : w.changeKind === "PULLING" ? "text-rose-300" : "text-slate-500"}`}>{w.changeKind}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="text-[10px] text-slate-400">{depth.note}</div>
            </>
          ) : (
            <NoTape label="DOM / Depth card" />
          )}
        </Card>
      )}

      {/* 7. Liquidity map */}
      {card("liquidity") && (
        <Card id="liquidity" title={ANALYST_CARD_DEFS[6].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          {liquidity && liquidity.available ? (
            <>
              <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
                {[
                  { l: "PDH", v: liquidity.pdh, c: "text-rose-300" },
                  { l: "PDL", v: liquidity.pdl, c: "text-emerald-300" },
                  { l: "PWH", v: liquidity.pwh, c: "text-rose-300" },
                  { l: "PWL", v: liquidity.pwl, c: "text-emerald-300" },
                  { l: "EQH", v: liquidity.eqh[0] ?? null, c: "text-rose-300" },
                  { l: "EQL", v: liquidity.eql[0] ?? null, c: "text-emerald-300" },
                ].map((x) => (
                  <div key={x.l} className="rounded bg-slate-900/60 px-2 py-1">
                    <div className="text-slate-500">{x.l}</div>
                    <div className={x.c}>{fmt(x.v)}</div>
                  </div>
                ))}
              </div>
              {liquidity.sessions.length > 0 && (
                <div className="text-[10px] font-mono text-slate-300">
                  Prev sessions:{" "}
                  {liquidity.sessions
                    .filter((s) => s.high !== null)
                    .map((s) => `${s.session[0]}${s.session.slice(1).toLowerCase()} ${fmt(s.low)}–${fmt(s.high)}`)
                    .join(" · ")}
                </div>
              )}
              <div className="max-h-44 overflow-y-auto space-y-0.5">
                {liquidity.pools
                  .filter((p) => p.status === "UNTOUCHED" || p.status === "SWEPT" || p.status === "RECLAIMED")
                  .sort((a, b) => Math.abs(a.price - liquidity.lastPrice) - Math.abs(b.price - liquidity.lastPrice))
                  .slice(0, 14)
                  .map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-[10px] font-mono bg-slate-900/60 rounded px-2 py-1">
                      <span className={p.side === "BSL" ? "text-rose-300" : "text-emerald-300"}>{p.side} {p.source}</span>
                      <span className="text-slate-200">{p.price.toFixed(2)}</span>
                      <span className="text-slate-500">{p.liquidity}</span>
                      <span
                        className={`px-1.5 rounded text-[9px] ${
                          p.status === "UNTOUCHED"
                            ? "bg-slate-800 text-slate-300"
                            : p.status === "RECLAIMED"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : p.status === "SWEPT"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-slate-800 text-slate-500"
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                  ))}
              </div>
              {liquidity.sweeps.length > 0 && (
                <div>
                  <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Recent sweeps</div>
                  <div className="space-y-0.5 max-h-24 overflow-y-auto">
                    {liquidity.sweeps.slice(-6).reverse().map((s) => (
                      <div key={s.id} className="text-[10px] text-slate-300 leading-snug">
                        • {s.side} sweep ${s.price.toFixed(2)} ({s.source}) — {s.reclaimed ? "reclaimed" : "consumed"} @ {new Date(s.time * 1000).toISOString().slice(11, 16)} UTC
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {(liquidity.sfps.length > 0 || liquidity.voids.filter((v) => !v.filled).length > 0) && (
                <div className="text-[10px] text-slate-400">
                  {liquidity.sfps.length} SFP(s) · {liquidity.voids.filter((v) => !v.filled).length} unfilled liquidity void(s).
                </div>
              )}
            </>
          ) : (
            <NoTape label="Liquidity map unavailable" />
          )}
        </Card>
      )}

      {/* 8. Volume profile */}
      {card("profile") && (
        <Card id="profile" title={ANALYST_CARD_DEFS[7].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          <div className="space-y-2">
            {profileBlock(dailyProfile, "Daily")}
            {profileBlock(weeklyProfile, "Weekly")}
            {profileBlock(sessionProfile, "Session")}
            {fixedRangeProfile ? (
              profileBlock(fixedRangeProfile, "Fixed Range")
            ) : (
              <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/40 px-2.5 py-2 text-[10.5px] text-slate-500">
                Fixed Range: Shift + drag on the chart (or Shift + click for the last 80 bars) to select a range.
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 9. SMC + MTF */}
      {card("smc") && (
        <Card id="smc" title={ANALYST_CARD_DEFS[8].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          {mtf && mtf.available ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wide text-slate-500">MTF Matrix (1m → 1d)</span>
                <span className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded ${mtf.alignment.includes("ALIGNED") ? "bg-emerald-500/15 text-emerald-300" : mtf.alignment === "CONFLICT" ? "bg-rose-500/15 text-rose-300" : "bg-slate-800 text-slate-300"}`}>
                  {mtf.alignment.replace(/_/g, " ")}
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {mtf.rows.map((r) => (
                  <div key={r.timeframe} className={`rounded border px-1 py-1 text-center ${biasBg(r.bias)}`} title={`${r.role} · score ${r.score}`}>
                    <div className="text-[9px] font-mono opacity-70">{r.timeframe}</div>
                    <div className="text-[9.5px] font-bold">{r.bias.replace("LEAN_", "").slice(0, 4)}</div>
                  </div>
                ))}
              </div>
              <div className="text-[10px] text-slate-400">
                HTF <span className="text-slate-200">{mtf.htfBias}</span> · Intermediate <span className="text-slate-200">{mtf.intermediateBias}</span> · LTF trigger <span className="text-slate-200">{mtf.ltfTrigger}</span>
              </div>
              {mtf.conflicts.length > 0 && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-200 space-y-0.5">
                  {mtf.conflicts.map((c, i) => (
                    <div key={i}>• {c}</div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="text-[10.5px] text-slate-500">MTF matrix not ready yet.</div>
          )}

          {smc && smc.available ? (
            <>
              <div className="border-t border-slate-800 pt-2 grid grid-cols-2 gap-x-3">
                <Row label="SMC trend" value={smc.trend} accent={smc.trend === "BULLISH" ? "text-emerald-300" : smc.trend === "BEARISH" ? "text-rose-300" : "text-slate-300"} />
                <Row label="Dealing range" value={smc.dealingRange ? `${fmt(smc.dealingRange.low)} – ${fmt(smc.dealingRange.high)}` : "--"} />
                <Row label="Equilibrium" value={fmt(smc.dealingRange?.equilibrium)} accent="text-amber-300" />
                <Row label="Current zone" value={smc.dealingRange?.currentZone || "--"} accent={smc.dealingRange?.currentZone === "DISCOUNT" ? "text-emerald-300" : smc.dealingRange?.currentZone === "PREMIUM" ? "text-rose-300" : "text-slate-200"} />
              </div>
              <div className="max-h-28 overflow-y-auto space-y-0.5">
                {smc.events.slice(-5).reverse().map((ev) => (
                  <div key={ev.id} className="text-[10px] leading-snug">
                    <span className={ev.direction === "BULLISH" ? "text-emerald-300" : "text-rose-300"}>{ev.kind} {ev.direction}</span>{" "}
                    <span className="text-slate-400">— {ev.note}</span>
                  </div>
                ))}
              </div>
              <div className="max-h-36 overflow-y-auto space-y-0.5">
                {smc.zones
                  .filter((z) => z.status !== "INVALIDATED")
                  .slice(-10)
                  .reverse()
                  .map((z) => (
                    <div key={z.id} className="flex items-center justify-between gap-2 text-[10px] font-mono bg-slate-900/60 rounded px-2 py-1">
                      <span className={z.direction === "BULLISH" ? "text-emerald-300" : "text-rose-300"}>{z.kind} {z.direction === "BULLISH" ? "Bull" : "Bear"}</span>
                      <span className="text-slate-300">{z.bottom.toFixed(2)}–{z.top.toFixed(2)}</span>
                      <span className="text-slate-500">{z.mitigationPct}% mit.</span>
                      <span className={`px-1.5 rounded text-[9px] ${z.status === "FRESH" ? "bg-emerald-500/15 text-emerald-300" : z.status === "PARTIALLY_MITIGATED" ? "bg-amber-500/15 text-amber-300" : "bg-slate-800 text-slate-400"}`}>
                        {z.status.replace(/_/g, " ")}
                      </span>
                    </div>
                  ))}
              </div>
              {smc.inducementLevels.length > 0 && (
                <div className="text-[10px] text-slate-400">
                  Inducement: {smc.inducementLevels.slice(-4).map((i) => `$${i.price.toFixed(2)} (${i.side})`).join(" · ")}
                </div>
              )}
            </>
          ) : (
            <div className="text-[10.5px] text-slate-500">SMC structure not ready yet.</div>
          )}
        </Card>
      )}

      {/* 10. Macro & news */}
      {card("macro") && (
        <Card id="macro" title={ANALYST_CARD_DEFS[9].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          <div className="grid grid-cols-2 gap-x-3">
            <Row label="DXY" value={macro?.dxyPrice !== null && macro?.dxyPrice !== undefined ? `${macro.dxyPrice}${macro.dxyChangePct !== null && macro?.dxyChangePct !== undefined ? ` (${signPct(macro.dxyChangePct)})` : ""}` : "N/A"} accent={(macro?.dxyChangePct ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"} />
            <Row label="US 10Y yield" value={macro?.us10yYield !== null && macro?.us10yYield !== undefined ? `${macro.us10yYield}%` : "N/A"} />
            <Row label="US 10Y real yield" value={macro?.usRealYield !== null && macro?.usRealYield !== undefined ? `${macro.usRealYield}%` : "N/A"} />
            <Row label="COMEX GC=F basis" value={macro?.goldFuturesBasis !== null && macro?.goldFuturesBasis !== undefined ? `${macro.goldFuturesBasis >= 0 ? "+" : ""}$${macro.goldFuturesBasis.toFixed(2)}` : "N/A"} />
            <Row label="Macro bias" value={macro?.label || "N/A"} accent={macro?.bias === "BULLISH" ? "text-emerald-300" : macro?.bias === "BEARISH" ? "text-rose-300" : "text-slate-300"} />
            <Row
              label="Binance ↔ Axi basis"
              value={basisUsd !== null ? `${basisUsd >= 0 ? "+" : ""}$${basisUsd.toFixed(2)}` : "N/A"}
              accent={basisUsd !== null && Math.abs(basisUsd) > 1 ? "text-amber-300" : "text-slate-200"}
            />
          </div>
          {macroNote && <div className="text-[10.5px] text-slate-300">{macroNote}</div>}
          {macro?.notes && macro.notes.length > 0 && (
            <ul className="space-y-0.5">
              {macro.notes.slice(0, 4).map((n, i) => (
                <li key={i} className="text-[10px] text-slate-400 leading-snug">• {n}</li>
              ))}
            </ul>
          )}
          <div>
            <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">High-impact calendar countdown</div>
            {macroEventsList.length === 0 ? (
              <div className="text-[10.5px] text-slate-500">No upcoming events from the calendar feed.</div>
            ) : (
              <div className="space-y-0.5 max-h-36 overflow-y-auto">
                {macroEventsList.map((e, i) => {
                  const mins = e.minutesUntil;
                  const high = /high/i.test(String(e.impact || ""));
                  return (
                    <div key={`${e.title}_${i}`} className="flex items-center justify-between gap-2 text-[10px] bg-slate-900/60 rounded px-2 py-1">
                      <span className="truncate">
                        <span className={`font-mono mr-1 ${high ? "text-rose-300" : "text-slate-400"}`}>{String(e.impact || "").toUpperCase()}</span>
                        {e.title} <span className="text-slate-500">({e.country || "USD"})</span>
                      </span>
                      <span className={`font-mono shrink-0 ${Math.abs(mins) <= 20 ? "text-amber-300" : "text-slate-400"}`}>
                        {mins >= 0 ? `in ${mins}m` : `${Math.abs(mins)}m ago`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 11. Scenarios + guards */}
      {card("scenarios") && (
        <Card id="scenarios" title={ANALYST_CARD_DEFS[10].title} prefs={prefs} onToggleCollapse={onToggleCollapse}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <ScenarioColumn plan={verdict.bullishScenario} accent="bull" />
            <ScenarioColumn plan={verdict.bearishScenario} accent="bear" />
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">Why NOT to Trade — guard list</div>
            {verdict.whyNotToTrade.length === 0 ? (
              <div className="rounded border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10.5px] text-emerald-200">
                No hard guard flags right now. Still use the scenario checklist before any entry.
              </div>
            ) : (
              <div className="space-y-1">
                {verdict.whyNotToTrade.map((g) => (
                  <div
                    key={g.code + g.title}
                    className={`rounded border px-2.5 py-1.5 text-[10.5px] ${
                      g.severity === "HIGH"
                        ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                        : g.severity === "MEDIUM"
                          ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
                          : "border-slate-700 bg-slate-900/60 text-slate-300"
                    }`}
                  >
                    <span className="font-semibold">{g.severity} · {g.title}: </span>
                    {g.detail}
                  </div>
                ))}
              </div>
            )}
          </div>
          {largeTrades && largeTrades.available && (
            <div>
              <div className="text-[10px] uppercase tracking-wide text-slate-500 mb-1">
                Large prints (≥ p98 ${largeTrades.p98Notional.toFixed(0)} / whale ≥ p99.5 ${largeTrades.p99_5Notional.toFixed(0)})
              </div>
              <div className="flex flex-wrap gap-1">
                {largeTrades.events.slice(0, 8).map((t, i) => (
                  <span key={i} className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded border ${t.side === "BUY" ? "border-emerald-500/35 text-emerald-300" : "border-rose-500/35 text-rose-300"}`}>
                    {t.level} {t.side} {t.qty.toFixed(2)} @ ${t.price.toFixed(2)}
                  </span>
                ))}
                {largeTrades.events.length === 0 && <span className="text-[10px] text-slate-500">No large prints in the tape window.</span>}
              </div>
            </div>
          )}
          {icebergs && icebergs.length > 0 && (
            <div className="text-[10px] text-slate-300">
              Potential icebergs: {icebergs.slice(0, 4).map((e) => `${e.side} $${e.price.toFixed(2)} (${e.ratio}x)`).join(" · ")}
            </div>
          )}
        </Card>
      )}
    </div>
  );
};
