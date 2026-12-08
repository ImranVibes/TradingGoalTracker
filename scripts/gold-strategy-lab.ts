/**
 * Gold strategy lab.
 *
 * Pulls broker-native candles from the MT5 bridge and scores every installed rule
 * on its own: one pass per bar, all strategies enabled, candidates attributed by id.
 * Rules are evaluated exactly as live (closed candles only), entries fill on the next
 * bar open with spread + slippage charged, and a losing bar that touches both SL and TP
 * is scored as a loss.
 *
 * Usage:
 *   node --import ./scripts/register.mjs scripts/gold-strategy-lab.ts <url> <token> <tf> <count>
 */
import { analyzeGoldSignals, DEFAULT_GOLD_CONFIG, calcATR } from "../src/lib/goldEngine.ts";
import { ALL_GOLD_STRATEGIES } from "../src/lib/goldConstants.ts";
import type { GoldCandle } from "../src/lib/ctrader.ts";

const [url, token, tf = "15m", countRaw = "20000"] = process.argv.slice(2);
if (!url || !token) {
  console.error("usage: lab <bridgeUrl> <token> <timeframe> <count>");
  process.exit(1);
}
const count = Math.min(50000, Math.max(500, Number(countRaw) || 20000));

// Realistic XAUUSDm execution costs. The old 0.20 spread was an optimistic median: Exness
// quotes 0.25-0.45 in normal hours and 1-3 around rollover and news, and a spread-only account
// still pays commission on some tiers. Every number is overridable so the lab can be re-run
// against the account's actual specification.
const SPREAD = Number(process.env.LAB_SPREAD) > 0 ? Number(process.env.LAB_SPREAD) : 0.30;
const SLIPPAGE = Number(process.env.LAB_SLIPPAGE) > 0 ? Number(process.env.LAB_SLIPPAGE) : 0.05;
// Exness demo/standard gold is spread-only, so the default is zero commission; set
// LAB_COMMISSION_PER_LOT for a raw-spread account and the oracle changes.
const COMMISSION_PER_LOT = Number(process.env.LAB_COMMISSION_PER_LOT) >= 0 ? Number(process.env.LAB_COMMISSION_PER_LOT) : 0;
const SWAP_PER_LOT_DAY = Number(process.env.LAB_SWAP_PER_LOT_DAY) >= 0 ? Number(process.env.LAB_SWAP_PER_LOT_DAY) : 3;
// Dollar risk implied by the sizing the bot actually uses (1% of a $10k reference account).
const RISK_USD = 10000 * ((DEFAULT_GOLD_CONFIG.riskPerTradePct || 1) / 100);
const MAX_HOLD_BARS: Record<string, number> = { "5m": 288, "15m": 192, "1h": 168, "4h": 60 };

type TradeRow = {
  strategy: string;
  side: "BUY" | "SELL";
  entryTime: number;
  exitTime: number;
  r: number;
  bars: number;
  confidence: number;
  hour: number;
};

async function fetchCandles(): Promise<GoldCandle[]> {
  // "file:/path/to/candles.json" replays a saved series, for testing the lab offline.
  if (url.startsWith("file:")) {
    const fs = await import("node:fs");
    const raw = JSON.parse(fs.readFileSync(url.slice(5), "utf8"));
    const list: GoldCandle[] = Array.isArray(raw) ? raw : raw.candles;
    if (!list?.length) throw new Error("no candles in file");
    return list.slice(-count);
  }
  const res = await fetch(`${url.replace(/\/+$/, "")}/candles?timeframe=${tf}&count=${count}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`candles ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as { candles?: GoldCandle[] };
  if (!body.candles?.length) throw new Error("bridge returned no candles");
  return body.candles;
}

function metrics(rows: TradeRow[]) {
  const n = rows.length;
  if (n === 0) return { trades: 0, winRate: 0, expectancyR: 0, totalR: 0, profitFactor: 0, maxDdR: 0, avgBars: 0, longPct: 0 };
  const wins = rows.filter((r) => r.r > 0);
  const losses = rows.filter((r) => r.r <= 0);
  const grossWin = wins.reduce((s, r) => s + r.r, 0);
  const grossLoss = Math.abs(losses.reduce((s, r) => s + r.r, 0));
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  for (const row of rows) {
    eq += row.r;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
  }
  return {
    trades: n,
    winRate: Number(((wins.length / n) * 100).toFixed(1)),
    expectancyR: Number((rows.reduce((s, r) => s + r.r, 0) / n).toFixed(3)),
    totalR: Number(eq.toFixed(2)),
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : 0,
    maxDdR: Number(maxDd.toFixed(2)),
    avgBars: Number((rows.reduce((s, r) => s + r.bars, 0) / n).toFixed(1)),
    longPct: Number(((rows.filter((r) => r.side === "BUY").length / n) * 100).toFixed(0)),
  };
}

async function main() {
  const candles = await fetchCandles();
  const n = candles.length;
  console.log(`loaded ${n} ${tf} candles (${new Date(candles[0].time * 1000).toISOString().slice(0, 10)} -> ${new Date(candles[n - 1].time * 1000).toISOString().slice(0, 10)})`);

  const cfg = {
    ...DEFAULT_GOLD_CONFIG,
    timeframe: tf as typeof DEFAULT_GOLD_CONFIG.timeframe,
    frequency: "BALANCED" as const,
    enabledStrategies: ALL_GOLD_STRATEGIES.map((s) => s.id),
    strategiesByTimeframe: undefined,
    skipDeadChop: false,
  };

  const ids = ALL_GOLD_STRATEGIES.map((s) => s.id);
  const byStrategy = new Map<string, TradeRow[]>(ids.map((id) => [id, []]));
  const openTrade = new Map<string, { side: "BUY" | "SELL"; entry: number; sl: number; tp: number; risk: number; idx: number; confidence: number; hour: number }>();
  const maxHold = MAX_HOLD_BARS[TF_KEY(tf)] ?? 200;
  const warmup = 260;
  const windowSize = 600;
  let barsScored = 0;

  for (let i = warmup; i < n; i++) {
    // 1. Manage open trades on this bar first (conservative SL-first).
    for (const [id, tr] of Array.from(openTrade.entries())) {
      const bar = candles[i];
      const hitSl = tr.side === "BUY" ? bar.low <= tr.sl : bar.high >= tr.sl;
      const hitTp = tr.side === "BUY" ? bar.high >= tr.tp : bar.low <= tr.tp;
      let r: number | null = null;
      if (hitSl) r = (tr.side === "BUY" ? tr.sl - SLIPPAGE - tr.entry : tr.entry - tr.sl - SLIPPAGE) / tr.risk;
      else if (hitTp) r = (tr.side === "BUY" ? tr.tp - tr.entry : tr.entry - tr.tp) / tr.risk;
      else if (i - tr.idx >= maxHold) r = (tr.side === "BUY" ? bar.close - tr.entry : tr.entry - bar.close) / tr.risk;
      if (r !== null) {
        // Round-trip commission plus overnight financing, in R so it is comparable with the
        // gross numbers the verdicts were originally built on.
        const nights = Math.max(0, Math.round((bar.time - candles[tr.idx].time) / 86400));
        const costR = (COMMISSION_PER_LOT + SWAP_PER_LOT_DAY * nights) / RISK_USD;
        r -= costR;
        byStrategy.get(id)!.push({ strategy: id, side: tr.side, entryTime: candles[tr.idx].time, exitTime: bar.time, r: Number(r.toFixed(3)), bars: i - tr.idx, confidence: tr.confidence, hour: tr.hour });
        openTrade.delete(id);
      }
    }

    // 2. Score signals that were produced by the bar that just closed.
    const window = candles.slice(Math.max(0, i - windowSize), i);
    if (window.length < warmup) continue;
    barsScored++;
    const out = analyzeGoldSignals({
      candles: window,
      config: cfg,
      equity: 10000,
      currentPrice: window[window.length - 1].close,
    });
    for (const cand of out.candidates) {
      // The monitor pulse is a UI heartbeat, not a strategy: it must not score.
      if (cand.id.startsWith("MONITOR_")) continue;
      if (openTrade.has(cand.strategy)) continue;
      const atr = calcATR(window, 14);
      const risk = Math.abs(cand.entryPrice - cand.stopLoss);
      if (!Number.isFinite(risk) || risk < atr * 0.3) continue;
      const fill = candles[i].open + (cand.side === "BUY" ? SPREAD / 2 : -SPREAD / 2);
      openTrade.set(cand.strategy, { side: cand.side, entry: fill, sl: cand.stopLoss, tp: cand.tp2, risk, idx: i, confidence: cand.confidence, hour: new Date(cand.timestamp * 1000).getUTCHours() });
    }
  }

  const rows = ids.map((id) => ({ id, name: ALL_GOLD_STRATEGIES.find((s) => s.id === id)!.name, ...metrics(byStrategy.get(id)!) }));
  const ranked = rows.filter((r) => r.trades > 0).sort((a, b) => b.expectancyR - a.expectancyR);
  console.log(`\nscored ${barsScored} bars · spread ${SPREAD} · slippage ${SLIPPAGE}\n`);
  console.log("strategy".padEnd(30), "trades".padStart(7), "win%".padStart(6), "exp R".padStart(7), "totalR".padStart(8), "PF".padStart(6), "maxDD".padStart(7), "bars".padStart(6), "long%".padStart(6));
  for (const r of ranked) {
    console.log(r.name.slice(0, 29).padEnd(30), String(r.trades).padStart(7), String(r.winRate).padStart(6), String(r.expectancyR).padStart(7), String(r.totalR).padStart(8), String(r.profitFactor).padStart(6), String(r.maxDdR).padStart(7), String(r.avgBars).padStart(6), String(r.longPct).padStart(6));
  }
  const silent = rows.filter((r) => r.trades === 0).map((r) => r.id);
  if (silent.length) console.log(`\nno trades: ${silent.join(", ")}`);

  // Out-of-sample: the first 70% of the sample sets the expectation, the last 30% has to confirm
  // it. A rule that only works on the bars it was chosen on is not a rule.
  const allTrades = ids.flatMap((id) => byStrategy.get(id)!);
  let oos: { cut: number; inSample: ReturnType<typeof metrics>; outOfSample: ReturnType<typeof metrics> } | null = null;
  if (allTrades.length >= 40) {
    const sorted = [...allTrades].sort((a, b) => a.entryTime - b.entryTime);
    const cut = sorted[Math.floor(sorted.length * 0.7)].entryTime;
    const inSample = metrics(sorted.filter((t) => t.entryTime < cut));
    const outOfSample = metrics(sorted.filter((t) => t.entryTime >= cut));
    oos = { cut, inSample, outOfSample };
    console.log(`\nout-of-sample split at ${new Date(cut * 1000).toISOString().slice(0, 10)}`);
    console.log(`  in-sample : ${inSample.trades} trades, ${inSample.expectancyR.toFixed(2)}R/trade, total ${inSample.totalR.toFixed(1)}R`);
    console.log(`  out-sample: ${outOfSample.trades} trades, ${outOfSample.expectancyR.toFixed(2)}R/trade, total ${outOfSample.totalR.toFixed(1)}R`);
  }

  // Filter diagnostics: which simple gate would have improved a rule. Only reported
  // with enough trades to mean something; nothing is applied automatically.
  const hints: string[] = [];
  for (const r of rows) {
    const trades = byStrategy.get(r.id)!;
    if (trades.length < 12) continue;
    const base = r.expectancyR;
    const buckets: { label: string; rows: TradeRow[] }[] = [
      { label: "conf>=78", rows: trades.filter((t) => t.confidence >= 78) },
      { label: "conf<78", rows: trades.filter((t) => t.confidence < 78) },
      { label: "London", rows: trades.filter((t) => t.hour >= 7 && t.hour < 12) },
      { label: "NY", rows: trades.filter((t) => t.hour >= 12 && t.hour < 17) },
      { label: "Asia", rows: trades.filter((t) => t.hour >= 0 && t.hour < 7) },
    ];
    const best = buckets
      .filter((b) => b.rows.length >= 10)
      .map((b) => ({ ...b, exp: b.rows.reduce((s, t) => s + t.r, 0) / b.rows.length }))
      .sort((a, b) => b.exp - a.exp)[0];
    if (best && best.exp > base + Math.max(0.08, Math.abs(base) * 0.35)) {
      hints.push(`${r.id}: ${best.label} -> ${best.exp.toFixed(2)}R over ${best.rows.length} trades (baseline ${base.toFixed(2)}R)`);
    }
  }
  if (hints.length) {
    console.log("\nfilter hints (diagnostic, not applied):");
    for (const h of hints) console.log("  " + h);
  }

  const outFile = process.env.LAB_OUT;
  if (outFile) {
    const fs = await import("node:fs");
    // Per-trade rows too: the aggregation that picks defaults needs the raw trades, not the
    // summary line printed above.
    fs.writeFileSync(
      outFile,
      JSON.stringify(
        { tf, candles: n, from: candles[0].time, to: candles[n - 1].time, spread: SPREAD, slippage: SLIPPAGE, rows, trades: ids.flatMap((id) => byStrategy.get(id)!) },
        null,
        2
      )
    );
    console.log(`\nwrote ${outFile}`);
  }
}

function TF_KEY(value: string): string {
  return value;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
