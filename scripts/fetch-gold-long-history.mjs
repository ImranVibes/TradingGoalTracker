// Yahoo caps one request at 60 days of 15m bars, so stitch many requests back to back.
// Usage: node scripts/fetch-gold-long-history.mjs [interval] [days] [out]
import { writeFileSync } from "node:fs";

const [interval = "15m", daysRaw = "730", out = ".lab-long-15m.json"] = process.argv.slice(2);
const days = Number(daysRaw);
const now = Math.floor(Date.now() / 1000);
const perRequest = interval === "15m" ? 55 * 86400 : interval === "1h" ? 300 * 86400 : 55 * 86400;
const all = new Map();
for (let end = now; end > now - days * 86400; end -= perRequest) {
  const start = Math.max(end - perRequest, now - days * 86400);
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=${interval}` +
    `&period1=${start}&period2=${end}&includePrePost=false`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } });
  if (!res.ok) {
    console.error(`chunk ${start}-${end}: ${res.status}`);
    await new Promise((r) => setTimeout(r, 1500));
    continue;
  }
  const r = (await res.json()).chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  if (!r || !q) continue;
  for (let i = 0; i < r.timestamp.length; i++) {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
    if ([o, h, l, c].some((x) => typeof x !== "number")) continue;
    all.set(r.timestamp[i], { time: r.timestamp[i], open: o, high: h, low: l, close: c, volume: v || 0 });
  }
  await new Promise((r) => setTimeout(r, 400));
}
const candles = Array.from(all.values()).sort((a, b) => a.time - b.time);
writeFileSync(out, JSON.stringify(candles));
console.log(`${interval}: ${candles.length} candles ${new Date(candles[0].time * 1000).toISOString().slice(0, 10)} -> ${new Date(candles.at(-1).time * 1000).toISOString().slice(0, 10)}`);
