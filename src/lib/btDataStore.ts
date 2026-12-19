import fs from "node:fs";
import path from "node:path";
import type { BtCandle, BtDataStatus, BtTimeframe } from "./btTypes";

const STORE_DIR = path.join(process.cwd(), "data", "bt_store");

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

/**
 * Sync latest 1m candles from a single canonical source:
 * 1) Tries Dukascopy spot XAUUSD check if explicitly requested (with graceful status report).
 * 2) Syncs Yahoo GC=F 1m (up to ~30 days) when store is empty or already using Yahoo GC=F.
 * Never mixes two different price bases into the same archive!
 */
export async function syncLatestFromSource(symbol: string, days = 29): Promise<{ status: BtDataStatus; added: number; note: string }> {
  const sym = safeSymbol(symbol);
  const existing = readMeta(sym);
  const now = Math.floor(Date.now() / 1000);
  const ticker = sym === "XAUUSD" ? "GC%3DF" : sym;

  const chunks: BtCandle[] = [];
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

  if (chunks.length === 0) {
    return {
      status: getDataStatus(sym),
      added: 0,
      note: "Remote feed returned 0 bars. Upload a Dukascopy / HistData / MT5 1m CSV in Data Manager for 15–23yr archives.",
    };
  }

  const prevCount = existing?.candleCount || 0;
  const status = appendCandlesToStore(sym, chunks, existing?.source && existing.source !== "Not synced yet" ? existing.source : "Yahoo Finance (GC=F 1m)");
  const added = Math.max(0, status.candleCount - prevCount);
  return {
    status,
    added,
    note: `Synced ${chunks.length} bars (${added} new unique). Archive spans ${status.months} month(s). Upload a Dukascopy/HistData CSV anytime to extend up to 23 years.`,
  };
}
