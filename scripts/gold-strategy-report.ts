/**
 * Turns the three lab runs into one verdict per strategy.
 *
 * A rule is only kept if it makes money on at least two timeframes and does not lose
 * overall: gold trends on one timeframe and chops on another, so a single lucky sample is
 * not evidence. Everything else is reported as WATCH (still installed, off by default) or
 * CUT (removed from the default set).
 */
import { readFileSync } from "node:fs";

type Trade = { strategy: string; r: number; hour: number; confidence: number };
type Run = { tf: string; candles: number; rows: { id: string; name: string; trades: number; totalR: number; expectancyR: number }[]; trades: Trade[] };

const files = process.argv.slice(2);
const runs = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as Run);
const tfs = runs.map((r) => r.tf);

const ids = Array.from(new Set(runs.flatMap((r) => r.rows.map((x) => x.id))));
const names = new Map<string, string>();
for (const run of runs) for (const row of run.rows) names.set(row.id, row.name);

type Verdict = { id: string; name: string; byTf: Record<string, { trades: number; totalR: number }>; totalR: number; trades: number; tfPositive: number; verdict: "KEEP" | "WATCH" | "CUT" };

const table: Verdict[] = ids.map((id) => {
  const byTf: Record<string, { trades: number; totalR: number }> = {};
  for (const run of runs) {
    const row = run.rows.find((x) => x.id === id);
    byTf[run.tf] = { trades: row?.trades ?? 0, totalR: Number((row?.totalR ?? 0).toFixed(2)) };
  }
  const totalR = Number(Object.values(byTf).reduce((s, v) => s + v.totalR, 0).toFixed(2));
  const trades = Object.values(byTf).reduce((s, v) => s + v.trades, 0);
  const tfPositive = Object.values(byTf).filter((v) => v.totalR > 0).length;
  const verdict: Verdict["verdict"] =
    trades < 15 ? "WATCH" : totalR > 0 && tfPositive >= 2 ? "KEEP" : totalR > 0 ? "WATCH" : "CUT";
  return { id, name: names.get(id) ?? id, byTf, totalR, trades, tfPositive, verdict };
});

table.sort((a, b) => b.totalR - a.totalR);

console.log(`runs: ${runs.map((r) => `${r.tf} ${r.candles}c`).join(" | ")}`);
console.log("");
console.log("strategy".padEnd(32) + tfs.map((t) => t.padStart(9)).join("") + "    totalR  trades  verdict");
for (const row of table) {
  const cells = tfs.map((t) => `${row.byTf[t].totalR}R`.padStart(9)).join("");
  console.log(row.name.slice(0, 31).padEnd(32) + cells + String(row.totalR).padStart(10) + String(row.trades).padStart(8) + "  " + row.verdict);
}

const keep = table.filter((r) => r.verdict === "KEEP").map((r) => r.id);
const watch = table.filter((r) => r.verdict === "WATCH").map((r) => r.id);
const cut = table.filter((r) => r.verdict === "CUT").map((r) => r.id);
console.log("");
console.log("KEEP: " + keep.join(", "));
console.log("WATCH: " + watch.join(", "));
console.log("CUT: " + cut.join(", "));

// Session split for the keepers: the same rule often spends its edge in one session only.
console.log("");
console.log("session split for keepers (total R):");
for (const row of table.filter((r) => r.verdict === "KEEP")) {
  const trades = runs.flatMap((run) => run.trades.filter((t) => t.strategy === row.id));
  const bucket = (lo: number, hi: number) => {
    const picks = trades.filter((t) => t.hour >= lo && t.hour < hi);
    return picks.length ? `${picks.reduce((s, t) => s + t.r, 0).toFixed(1)}R/${picks.length}` : "-";
  };
  console.log(`${row.id.padEnd(24)} Asia ${bucket(0, 7).padStart(10)}  London ${bucket(7, 12).padStart(10)}  NY ${bucket(12, 17).padStart(10)}`);
}
