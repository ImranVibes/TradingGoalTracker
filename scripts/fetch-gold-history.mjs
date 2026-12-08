// Pulls free gold history for the strategy lab. Yahoo covers ~60 days of 5m/15m and
// two years of 1h, which is the widest free window; the broker feed remains the source
// of truth for live trading.
import { writeFileSync } from "node:fs";

const [symbol = "GC=F", interval = "15m", range = "60d", out = ".lab-gold.json"] = process.argv.slice(2);
const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;

const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } });
if (!res.ok) throw new Error(`yahoo ${res.status}`);
const body = await res.json();
const r = body.chart?.result?.[0];
if (!r) throw new Error(`no series: ${JSON.stringify(body.chart?.error || {}).slice(0, 200)}`);
const q = r.indicators.quote[0];
const candles = [];
for (let i = 0; i < r.timestamp.length; i++) {
  const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
  if ([o, h, l, c].some((x) => typeof x !== "number")) continue;
  candles.push({ time: r.timestamp[i], open: o, high: h, low: l, close: c, volume: v || 0 });
}
writeFileSync(out, JSON.stringify(candles));
console.log(`${symbol} ${interval} ${range}: ${candles.length} candles ${new Date(candles[0].time * 1000).toISOString().slice(0, 10)} -> ${new Date(candles.at(-1).time * 1000).toISOString().slice(0, 10)}`);
