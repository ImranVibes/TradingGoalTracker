import fs from "node:fs";
import path from "node:path";
import type { BtCandle, BtDataStatus, BtTimeframe } from "./btTypes";
import { resolveSymbolDef } from "./btSymbols";

const STORE_DIR = path.join(process.cwd(), "data", "bt_store");
const PERMANENT_SYMBOLS = new Set(["XAUUSD"]);
const DEFAULT_CLEANUP_DAYS = 7;
let lastAutoCleanupAt = 0;

export interface BtCachedSymbolInfo {
  symbol: string;
  sizeBytes: number;
  lastAccessedAt: string;
  daysOld: number;
  permanent: boolean;
}

export function touchSymbolAccess(symbol: string): void {
  const sym = safeSymbol(symbol);
  const fp = metaPath(sym);
  if (!fs.existsSync(fp)) return;
  try {
    const meta = JSON.parse(fs.readFileSync(fp, "utf8"));
    meta.lastAccessedAt = new Date().toISOString();
    fs.writeFileSync(fp, JSON.stringify(meta, null, 2));
  } catch {}
}

export function listCachedSymbols(): BtCachedSymbolInfo[] {
  ensureStoreDir();
  const files = fs.readdirSync(STORE_DIR);
  const symSet = new Set<string>();
  for (const f of files) {
    const m = f.match(/^([A-Za-z0-9._-]+?)_(1m_|native_|meta\.)/);
    if (m) symSet.add(m[1].toUpperCase());
  }
  const now = Date.now();
  const out: BtCachedSymbolInfo[] = [];
  for (const sym of Array.from(symSet).sort()) {
    let sizeBytes = 0;
    let lastAccessedAt = new Date(0).toISOString();
    for (const f of files) {
      if (!f.startsWith(`${sym}_`)) continue;
      try {
        const st = fs.statSync(path.join(STORE_DIR, f));
        sizeBytes += st.size;
        if (st.mtimeMs > Date.parse(lastAccessedAt)) lastAccessedAt = new Date(st.mtimeMs).toISOString();
      } catch {}
    }
    const meta = readMeta(sym) as (BtDataStatus & { lastAccessedAt?: string }) | null;
    if (meta?.lastAccessedAt && Date.parse(meta.lastAccessedAt) > Date.parse(lastAccessedAt)) {
      lastAccessedAt = meta.lastAccessedAt;
    }
    const daysOld = Math.max(0, Number(((now - Date.parse(lastAccessedAt)) / 86400000).toFixed(1)));
    out.push({
      symbol: sym,
      sizeBytes,
      lastAccessedAt,
      daysOld,
      permanent: PERMANENT_SYMBOLS.has(sym),
    });
  }
  return out;
}

export function cleanupStaleSymbols(maxAgeDays = DEFAULT_CLEANUP_DAYS): { removed: string[]; freedBytes: number } {
  ensureStoreDir();
  const list = listCachedSymbols();
  const files = fs.readdirSync(STORE_DIR);
  const removed: string[] = [];
  let freedBytes = 0;
  for (const item of list) {
    if (item.permanent || item.daysOld < maxAgeDays) continue;
    for (const f of files) {
      if (!f.startsWith(`${item.symbol}_`)) continue;
      try {
        const fp = path.join(STORE_DIR, f);
        freedBytes += fs.statSync(fp).size;
        fs.unlinkSync(fp);
      } catch {}
    }
    removed.push(item.symbol);
  }
  return { removed, freedBytes };
}

export function maybeAutoCleanup(): void {
  const now = Date.now();
  if (now - lastAutoCleanupAt < 3600 * 1000) return;
  lastAutoCleanupAt = now;
  try {
    cleanupStaleSymbols(DEFAULT_CLEANUP_DAYS);
  } catch {}
}

function ensureStoreDir() {
  if (!fs.existsSync(STORE_DIR)) fs.mkdirSync(STORE_DIR, { recursive: true });
}

function safeSymbol(sym: string): string {
  return sym.replace(/[^A-Za-z0-9._-]/g, "").toUpperCase() || "XAUUSD";
}

function monthKey(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  return `${d.getUTCFullYear()}_${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function chunkPath(symbol: string, month: string): string {
  return path.join(STORE_DIR, `${safeSymbol(symbol)}_1m_${month}.json`);
}

function metaPath(symbol: string): string {
  return path.join(STORE_DIR, `${safeSymbol(symbol)}_meta.json`);
}

export function validateAndRepairCandles(raw: BtCandle[]): {
  candles: BtCandle[];
  repaired: number;
  gaps: number;
} {
  const map = new Map<number, BtCandle>();
  let repaired = 0;
  for (const k of raw) {
    const t = Math.floor(Number(k.time));
    const o = Number(k.open);
    let h = Number(k.high);
    let l = Number(k.low);
    const c = Number(k.close);
    const v = Number.isFinite(Number(k.volume)) ? Math.max(0, Number(k.volume)) : 0;
    if (!Number.isFinite(t) || t <= 0 || ![o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) {
      repaired++;
      continue;
    }
    const hi = Math.max(o, c, h, l);
    const lo = Math.min(o, c, h, l);
    if (hi !== h || lo !== l) {
      h = hi;
      l = lo;
      repaired++;
    }
    map.set(t, { time: t, open: o, high: h, low: l, close: c, volume: v });
  }
  const sorted = Array.from(map.values()).sort((a, b) => a.time - b.time);
  let gaps = 0;
  for (let i = 1; i < sorted.length; i++) {
    const dt = sorted[i].time - sorted[i - 1].time;
    if (dt > 120) {
      const d1 = new Date(sorted[i - 1].time * 1000).getUTCDay();
      const d2 = new Date(sorted[i].time * 1000).getUTCDay();
      const isWeekend = (d1 === 5 && (d2 === 0 || d2 === 1)) || d1 === 6 || d2 === 0;
      const isDailyRollover = dt <= 7200; // typical 1h daily gold break
      if (!isWeekend && !isDailyRollover) gaps++;
    }
  }
  return { candles: sorted, repaired, gaps };
}

export function appendCandlesToStore(symbol: string, incoming: BtCandle[], source: string): BtDataStatus {
  ensureStoreDir();
  const sym = safeSymbol(symbol);
  const byMonth = new Map<string, BtCandle[]>();
  for (const k of incoming) {
    const mk = monthKey(k.time);
    if (!byMonth.has(mk)) byMonth.set(mk, []);
    byMonth.get(mk)!.push(k);
  }
  let totalRepaired = 0;
  for (const [mk, arr] of Array.from(byMonth.entries())) {
    const fp = chunkPath(sym, mk);
    let existing: BtCandle[] = [];
    if (fs.existsSync(fp)) {
      try {
        existing = JSON.parse(fs.readFileSync(fp, "utf8"));
      } catch {
        existing = [];
      }
    }
    const { candles, repaired } = validateAndRepairCandles([...existing, ...arr]);
    totalRepaired += repaired;
    const tmp = `${fp}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(candles));
    fs.renameSync(tmp, fp);
  }

  const prevMeta = readMeta(sym);
  const status = computeDataStatus(sym, source || prevMeta?.source || "Unknown", (prevMeta?.badCandlesRepaired || 0) + totalRepaired, prevMeta?.autoSyncHourly || false);
  fs.writeFileSync(metaPath(sym), JSON.stringify(status, null, 2));
  return status;
}

function readMeta(symbol: string): BtDataStatus | null {
  const fp = metaPath(symbol);
  if (!fs.existsSync(fp)) return null;
  try {
    return JSON.parse(fs.readFileSync(fp, "utf8"));
  } catch {
    return null;
  }
}

export function listChunkMonths(symbol: string): string[] {
  ensureStoreDir();
  const sym = safeSymbol(symbol);
  const prefix = `${sym}_1m_`;
  return fs
    .readdirSync(STORE_DIR)
    .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
    .map((f) => f.slice(prefix.length, -5))
    .sort();
}

export function computeDataStatus(symbol: string, source?: string, repaired = 0, autoSyncHourly = false): BtDataStatus {
  const sym = safeSymbol(symbol);
  const months = listChunkMonths(sym);
  let candleCount = 0;
  let fromTime: number | null = null;
  let toTime: number | null = null;
  let sizeBytes = 0;
  let gapsDetected = 0;

  for (let i = 0; i < months.length; i++) {
    const fp = chunkPath(sym, months[i]);
    const st = fs.statSync(fp);
    sizeBytes += st.size;
    try {
      const arr: BtCandle[] = JSON.parse(fs.readFileSync(fp, "utf8"));
      candleCount += arr.length;
      if (arr.length > 0) {
        if (fromTime === null) fromTime = arr[0].time;
        toTime = arr[arr.length - 1].time;
      }
      if (i === months.length - 1 && arr.length > 1) {
        gapsDetected = validateAndRepairCandles(arr).gaps;
      }
    } catch {}
  }

  const prev = readMeta(sym);
  return {
    symbol: sym,
    source: source || prev?.source || "Not synced yet",
    candleCount,
    fromTime,
    toTime,
    months: months.length,
    gapsDetected,
    badCandlesRepaired: repaired || prev?.badCandlesRepaired || 0,
    autoSyncHourly: autoSyncHourly ?? prev?.autoSyncHourly ?? false,
    lastSyncAt: new Date().toISOString(),
    sizeBytes,
  };
}

export function getDataStatus(symbol: string): BtDataStatus {
  const sym = safeSymbol(symbol);
  const cached = readMeta(sym);
  if (cached && listChunkMonths(sym).length > 0) return cached;
  return computeDataStatus(sym);
}

export function loadCandlesRange(symbol: string, fromTime?: number, toTime?: number): BtCandle[] {
  const sym = safeSymbol(symbol);
  const months = listChunkMonths(sym);
  const fromMk = fromTime ? monthKey(fromTime) : "0000_00";
  const toMk = toTime ? monthKey(toTime) : "9999_99";
  const out: BtCandle[] = [];

  for (const mk of months) {
    if (mk < fromMk || mk > toMk) continue;
    const fp = chunkPath(sym, mk);
    try {
      const arr: BtCandle[] = JSON.parse(fs.readFileSync(fp, "utf8"));
      for (const k of arr) {
        if (fromTime && k.time < fromTime) continue;
        if (toTime && k.time > toTime) continue;
        out.push(k);
      }
    } catch {}
  }
  return out;
}

export function tfToMinutes(tf: BtTimeframe): number {
  if (tf === "1h") return 60;
  if (tf === "4h") return 240;
  if (tf === "1d") return 1440;
  return Number.parseInt(tf.replace("m", ""), 10) || 1;
}

export function resampleCandles(candles1m: BtCandle[], tf: BtTimeframe): BtCandle[] {
  const mins = tfToMinutes(tf);
  if (mins <= 1 || candles1m.length === 0) return candles1m;
  const periodSec = mins * 60;
  const out: BtCandle[] = [];
  let cur = -1;
  let o = 0, h = -Infinity, l = Infinity, c = 0, v = 0;
  for (let i = 0; i < candles1m.length; i++) {
    const k = candles1m[i];
    const b = Math.floor(k.time / periodSec) * periodSec;
    if (b !== cur) {
      if (cur !== -1) out.push({ time: cur, open: o, high: h, low: l, close: c, volume: v });
      cur = b; o = k.open; h = k.high; l = k.low; c = k.close; v = k.volume || 0;
    } else {
      if (k.high > h) h = k.high;
      if (k.low < l) l = k.low;
      c = k.close; v += k.volume || 0;
    }
  }
  if (cur !== -1) out.push({ time: cur, open: o, high: h, low: l, close: c, volume: v });
  return out;
}

/**
 * Parse uploaded CSV / JSON candles (HistData, Dukascopy CSV, MT5 export, or standard JSON).
 */
export function parseUploadedCandles(text: string): BtCandle[] {
  const trimmed = text.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : parsed.candles || [];
    return arr.map((k: any) => ({
      time: Number(k.time) > 1e12 ? Math.floor(Number(k.time) / 1000) : Math.floor(Number(k.time)),
      open: Number(k.open),
      high: Number(k.high),
      low: Number(k.low),
      close: Number(k.close),
      volume: Number(k.volume || 0),
    }));
  }

  const lines = trimmed.split(/\r?\n/);
  const out: BtCandle[] = [];
  for (const line of lines) {
    if (!line.trim() || /^[a-zA-Z<]/.test(line.trim())) continue;
    const cols = line.split(/[;,\t]+/).map((s) => s.trim());
    if (cols.length < 5) continue;
    let time = 0;
    let o = 0, h = 0, l = 0, c = 0, v = 0;
    // HistData format: YYYYMMDD HHMMSS;O;H;L;C;V
    if (/^\d{8}\s+\d{6}$/.test(cols[0])) {
      const ds = cols[0];
      const iso = `${ds.slice(0, 4)}-${ds.slice(4, 6)}-${ds.slice(6, 8)}T${ds.slice(9, 11)}:${ds.slice(11, 13)}:${ds.slice(13, 15)}Z`;
      time = Math.floor(Date.parse(iso) / 1000);
      o = Number(cols[1]); h = Number(cols[2]); l = Number(cols[3]); c = Number(cols[4]); v = Number(cols[5] || 0);
    } else if (/^\d{4}[.\-/]\d{2}[.\-/]\d{2}$/.test(cols[0]) && /^\d{2}:\d{2}/.test(cols[1]) && cols.length >= 6) {
      // MT5 export: YYYY.MM.DD,HH:MM,O,H,L,C,V
      const iso = `${cols[0].replace(/\./g, "-")}T${cols[1].length === 5 ? cols[1] + ":00" : cols[1]}Z`;
      time = Math.floor(Date.parse(iso) / 1000);
      o = Number(cols[2]); h = Number(cols[3]); l = Number(cols[4]); c = Number(cols[5]); v = Number(cols[6] || 0);
    } else {
      const numT = Number(cols[0]);
      time = Number.isFinite(numT) && numT > 1e8
        ? (numT > 1e12 ? Math.floor(numT / 1000) : Math.floor(numT))
        : Math.floor(Date.parse(cols[0]) / 1000);
      o = Number(cols[1]); h = Number(cols[2]); l = Number(cols[3]); c = Number(cols[4]); v = Number(cols[5] || 0);
    }
    if (Number.isFinite(time) && time > 0 && [o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) {
      out.push({ time, open: o, high: h, low: l, close: c, volume: v });
    }
  }
  return out;
}

function tfChunkPath(symbol: string, nativeTf: "5m" | "1h" | "1d"): string {
  return path.join(STORE_DIR, `${safeSymbol(symbol)}_native_${nativeTf}.json`);
}

function saveNativeTf(symbol: string, nativeTf: "5m" | "1h" | "1d", incoming: BtCandle[]): number {
  ensureStoreDir();
  const fp = tfChunkPath(symbol, nativeTf);
  let existing: BtCandle[] = [];
  if (fs.existsSync(fp)) {
    try { existing = JSON.parse(fs.readFileSync(fp, "utf8")); } catch { existing = []; }
  }
  const { candles } = validateAndRepairCandles([...existing, ...incoming]);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(candles));
  fs.renameSync(tmp, fp);
  return candles.length;
}

export function loadCandlesForTf(symbol: string, tf: BtTimeframe, fromTime?: number, toTime?: number): BtCandle[] {
  const sym = safeSymbol(symbol);
  const mins = tfToMinutes(tf);
  // Prefer deeper native archive when 1m archive is shorter than native TF history
  const raw1m = loadCandlesRange(sym, fromTime, toTime);
  const resFrom1m = resampleCandles(raw1m, tf);

  let nativeTf: "5m" | "1h" | "1d" | null = null;
  if (tf === "1d") nativeTf = "1d";
  else if (mins >= 60) nativeTf = "1h";
  else if (mins % 5 === 0) nativeTf = "5m";

  if (!nativeTf) return resFrom1m;
  const fp = tfChunkPath(sym, nativeTf);
  if (!fs.existsSync(fp)) return resFrom1m;
  try {
    const rawNative: BtCandle[] = JSON.parse(fs.readFileSync(fp, "utf8"));
    const filtered = rawNative.filter((k) => (!fromTime || k.time >= fromTime) && (!toTime || k.time <= toTime));
    const resNative = nativeTf === tf ? filtered : resampleCandles(filtered, tf);
    // Use whichever series covers more real candles
    if (resNative.length >= resFrom1m.length) return resNative;
    return resFrom1m;
  } catch {
    return resFrom1m;
  }
}

export async function syncNativeTfHistory(symbol: string): Promise<{ counts: Record<string, number> }> {
  const sym = safeSymbol(symbol);
  const def = resolveSymbolDef(sym);
  const now = Math.floor(Date.now() / 1000);
  const counts: Record<string, number> = {};

  if (def.provider === "binance") {
    // Binance Spot REST API — free, no auth, 1000 bars/req, pull 1 full year of 1h + 60d 5m + 5y 1d!
    const binSpecs: Array<{ tf: "5m" | "1h" | "1d"; maxBars: number }> = [
      { tf: "5m", maxBars: 4000 }, // ~14d 5m fast
      { tf: "1h", maxBars: 8760 }, // 1 full year of 1h (and 4h!)
      { tf: "1d", maxBars: 1825 }, // 5 full years of 1d
    ];
    for (const s of binSpecs) {
      try {
        const collected: BtCandle[] = [];
        let endMs = Date.now();
        while (collected.length < s.maxBars) {
          const limit = Math.min(1000, s.maxBars - collected.length);
          const url = `https://api.binance.com/api/v3/klines?symbol=${def.providerTicker}&interval=${s.tf}&endTime=${endMs}&limit=${limit}`;
          const res = await fetch(url, { cache: "no-store" });
          if (!res.ok) break;
          const rows: any[] = await res.json();
          if (!Array.isArray(rows) || rows.length === 0) break;
          for (const row of rows) {
            collected.push({
              time: Math.floor(Number(row[0]) / 1000),
              open: Number(row[1]),
              high: Number(row[2]),
              low: Number(row[3]),
              close: Number(row[4]),
              volume: Number(row[5] || 0),
            });
          }
          const oldestMs = Number(rows[0][0]);
          if (!Number.isFinite(oldestMs) || oldestMs >= endMs) break;
          endMs = oldestMs - 1;
          if (rows.length < limit) break;
        }
        if (collected.length > 0) counts[s.tf] = saveNativeTf(sym, s.tf, collected);
      } catch {}
    }
    return { counts };
  }

  const ticker = def.providerTicker;
  const specs: Array<{ tf: "5m" | "1h" | "1d"; interval: string; start: number }> = [
    { tf: "5m", interval: "5m", start: now - 58 * 86400 },
    { tf: "1h", interval: "1h", start: now - 720 * 86400 },
    { tf: "1d", interval: "1d", start: Math.floor(Date.parse("2000-01-01T00:00:00Z") / 1000) },
  ];

  for (const s of specs) {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=${s.interval}&period1=${s.start}&period2=${now}&includePrePost=false`;
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
      if (!res.ok) continue;
      const j = await res.json();
      const r = j?.chart?.result?.[0];
      const q = r?.indicators?.quote?.[0];
      if (!r?.timestamp || !q) continue;
      const bars: BtCandle[] = [];
      for (let i = 0; i < r.timestamp.length; i++) {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
        if ([o, h, l, c].some((x) => typeof x !== "number")) continue;
        bars.push({ time: r.timestamp[i], open: o, high: h, low: l, close: c, volume: v || 0 });
      }
      if (bars.length > 0) {
        counts[s.tf] = saveNativeTf(sym, s.tf, bars);
      }
    } catch {}
  }
  return { counts };
}

/**
 * Sync latest 1m candles + deep native 5m, 1h (1-2y), and 1d (5-25y) archives.
 * Never mixes two different price bases into the same archive!
 */
export async function syncLatestFromSource(symbol: string, days = 29): Promise<{ status: BtDataStatus; added: number; note: string }> {
  maybeAutoCleanup();
  const sym = safeSymbol(symbol);
  const def = resolveSymbolDef(sym);
  const existing = readMeta(sym);
  const now = Math.floor(Date.now() / 1000);

  const chunks: BtCandle[] = [];
  if (def.provider === "binance") {
    // Pull last ~7,000 1m bars (~5 days) rapidly from Binance Spot
    let endMs = Date.now();
    for (let page = 0; page < 7; page++) {
      try {
        const url = `https://api.binance.com/api/v3/klines?symbol=${def.providerTicker}&interval=1m&endTime=${endMs}&limit=1000`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) break;
        const rows: any[] = await res.json();
        if (!Array.isArray(rows) || rows.length === 0) break;
        for (const row of rows) {
          chunks.push({
            time: Math.floor(Number(row[0]) / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5] || 0),
          });
        }
        const oldestMs = Number(rows[0][0]);
        if (!Number.isFinite(oldestMs) || oldestMs >= endMs) break;
        endMs = oldestMs - 1;
      } catch { break; }
    }
  } else {
    const ticker = def.providerTicker;
    const targetDays = Math.min(29, Math.max(1, days));
    for (let d = 7; d <= targetDays + 6; d += 7) {
      const end = now - (d - 7) * 86400;
      const start = now - Math.min(d, targetDays) * 86400;
      if (end <= start) continue;
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1m&period1=${start}&period2=${end}&includePrePost=false`;
      try {
        const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store" });
        if (!res.ok) continue;
        const j = await res.json();
        const r = j?.chart?.result?.[0];
        const q = r?.indicators?.quote?.[0];
        if (!r?.timestamp || !q) continue;
        for (let i = 0; i < r.timestamp.length; i++) {
          const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
          if ([o, h, l, c].some((x) => typeof x !== "number")) continue;
          chunks.push({ time: r.timestamp[i], open: o, high: h, low: l, close: c, volume: v || 0 });
        }
      } catch {}
    }
  }

  // Also pull deep native 5m, 1h (1-2y for 1h & 4h!), and 1d (5-25y)
  const { counts } = await syncNativeTfHistory(sym);

  if (chunks.length === 0 && Object.keys(counts).length === 0) {
    return {
      status: getDataStatus(sym),
      added: 0,
      note: `Remote feed returned 0 bars for ${sym}. Upload a CSV in Data Manager if needed.`,
    };
  }

  const prevCount = existing?.candleCount || 0;
  const sourceLabel = def.provider === "binance" ? `Binance Spot (${sym})` : `Yahoo Finance (${sym})`;
  const status = chunks.length > 0
    ? appendCandlesToStore(sym, chunks, existing?.source && existing.source !== "Not synced yet" ? existing.source : sourceLabel)
    : getDataStatus(sym);
  touchSymbolAccess(sym);
  const added = Math.max(0, status.candleCount - prevCount);
  const extra = Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(", ");
  return {
    status,
    added,
    note: `${sym}: synced 1m (+${added} new)${extra ? ` + deep (${extra})` : ""}.${PERMANENT_SYMBOLS.has(sym) ? " Permanent archive." : " Auto-cleans if unused >7d."}`,
  };
}
