import fs from "fs";
import path from "path";
import zlib from "zlib";
import type { DerivCandle } from "./derivClient";

function getHistDataCacheDir(): string {
  const primary = path.join(process.cwd(), "data", "hist_cache", "histdata");
  try {
    if (!fs.existsSync(primary)) fs.mkdirSync(primary, { recursive: true });
    return primary;
  } catch {
    const tmp = path.join("/tmp", "tgt-histdata-cache");
    if (!fs.existsSync(tmp)) fs.mkdirSync(tmp, { recursive: true });
    return tmp;
  }
}

export function clearHistDataCache(): number {
  let cleared = 0;
  try {
    const dir = getHistDataCacheDir();
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir)) {
        fs.unlinkSync(path.join(dir, file));
        cleared += 1;
      }
    }
  } catch {}
  return cleared;
}

function extractFirstCsvFromZip(buf: Buffer): string {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error("Invalid ZIP archive");

  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdEntries = buf.readUInt16LE(eocd + 10);
  let ptr = cdOffset;

  for (let e = 0; e < cdEntries; e++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const localOffset = buf.readUInt32LE(ptr + 42);
    const fileName = buf.toString("utf8", ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith(".csv")) continue;
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (method === 0) return compData.toString("utf8");
    if (method === 8) return zlib.inflateRawSync(compData).toString("utf8");
  }
  throw new Error("No CSV file inside ZIP archive");
}

function parseHistDataCsv(csv: string, out: DerivCandle[], minEpochSec: number): number {
  let added = 0;
  let pos = 0;
  const len = csv.length;
  while (pos < len) {
    let nl = csv.indexOf("\n", pos);
    if (nl === -1) nl = len;
    const line = csv.slice(pos, nl).trim();
    pos = nl + 1;
    if (line.length < 25) continue;

    // Format: YYYYMMDD HHMMSS;OPEN;HIGH;LOW;CLOSE;VOLUME (EST, UTC-5 no DST)
    const y = Number(line.slice(0, 4));
    const mo = Number(line.slice(4, 6));
    const d = Number(line.slice(6, 8));
    const h = Number(line.slice(9, 11));
    const mi = Number(line.slice(11, 13));
    const s = Number(line.slice(13, 15));
    if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) continue;

    const epochSec = Math.floor(Date.UTC(y, mo - 1, d, h, mi, s) / 1000) + 5 * 3600;
    if (epochSec < minEpochSec) continue;

    const rest = line.slice(16).split(";");
    if (rest.length < 4) continue;
    const open = Number(rest[0]);
    const high = Number(rest[1]);
    const low = Number(rest[2]);
    const close = Number(rest[3]);
    if (!Number.isFinite(close) || close <= 0) continue;

    out.push({
      time: epochSec,
      open: Number.isFinite(open) && open > 0 ? open : close,
      high: Number.isFinite(high) && high > 0 ? high : close,
      low: Number.isFinite(low) && low > 0 ? low : close,
      close,
    });
    added += 1;
  }
  return added;
}

async function fetchOrLoadHistDataPeriodCsv(
  pair: string,
  yearOrYm: string,
  isCurrentMonth: boolean
): Promise<string | null> {
  const cleanPair = pair.replace(/[^A-Za-z]/g, "").toUpperCase();
  const cachePath = path.join(getHistDataCacheDir(), `${cleanPair}_${yearOrYm}.csv`);

  try {
    if (fs.existsSync(cachePath)) {
      const stat = fs.statSync(cachePath);
      const ageMs = Date.now() - stat.mtimeMs;
      // Past years / completed months never change; refresh current month every 6 hours
      if (!isCurrentMonth || ageMs < 6 * 60 * 60 * 1000) {
        const cached = fs.readFileSync(cachePath, "utf8");
        if (cached.length > 100) return cached;
      }
    }
  } catch {}

  const isMonth = yearOrYm.length === 6;
  const y = yearOrYm.slice(0, 4);
  const m = isMonth ? yearOrYm.slice(4, 6) : "";
  const pageUrl = isMonth
    ? `https://www.histdata.com/download-free-forex-historical-data/?/ascii/1-minute-bar-quotes/${cleanPair.toLowerCase()}/${y}/${m}`
    : `https://www.histdata.com/download-free-forex-historical-data/?/ascii/1-minute-bar-quotes/${cleanPair.toLowerCase()}/${y}`;

  try {
    const pageRes = await fetch(pageUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
    if (!pageRes.ok) return null;
    const cookie = pageRes.headers.get("set-cookie") || "";
    const html = await pageRes.text();
    const tk = html.match(/id="tk"\s+value="([^"]+)"/)?.[1];
    if (!tk) return null;

    const date = html.match(/id="date"\s+value="([^"]+)"/)?.[1] || y;
    const datemonth = html.match(/id="datemonth"\s+value="([^"]+)"/)?.[1] || yearOrYm;
    const fxpair = html.match(/id="fxpair"\s+value="([^"]+)"/)?.[1] || cleanPair;

    const form = new URLSearchParams({
      tk,
      date,
      datemonth,
      platform: "ASCII",
      timeframe: "M1",
      fxpair,
    });

    const dlRes = await fetch("https://www.histdata.com/get.php", {
      method: "POST",
      headers: {
        "User-Agent": "Mozilla/5.0",
        Referer: pageUrl,
        Cookie: cookie,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
      signal: AbortSignal.timeout(45000),
      cache: "no-store",
    });
    if (!dlRes.ok) return null;

    const buf = Buffer.from(await dlRes.arrayBuffer());
    if (buf.length < 100 || buf.readUInt32LE(0) !== 0x04034b50) return null;

    const csv = extractFirstCsvFromZip(buf);
    if (csv.length < 100) return null;
    try {
      fs.writeFileSync(cachePath, csv, "utf8");
    } catch {}
    return csv;
  } catch {
    return null;
  }
}

/**
 * Downloads up to 20+ years of real 1-minute Forex OHLC candles from HistData.com
 * (ASCII M1 archives), caching each year/month CSV locally for instant reuse.
 */
export async function fetchHistData1mCandles(
  pair: string,
  lookbackDays: number,
  onProgress?: (info: { period: string; totalLoaded: number; step: number; totalSteps: number }) => void
): Promise<DerivCandle[]> {
  const safeDays = Math.min(Math.max(lookbackDays, 1), 7300);
  const now = new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const minEpochSec = nowSec - safeDays * 86400;
  const startDate = new Date(minEpochSec * 1000);

  const curYear = now.getUTCFullYear();
  const curMonth = now.getUTCMonth() + 1;
  const startYear = Math.max(2000, startDate.getUTCFullYear());
  const startMonth = startDate.getUTCMonth() + 1;

  // Build list of periods in chronological order
  const periods: Array<{ key: string; isCurrentMonth: boolean }> = [];
  for (let y = startYear; y <= curYear; y++) {
    if (y < curYear) {
      periods.push({ key: String(y), isCurrentMonth: false });
    } else {
      const firstM = y === startYear ? startMonth : 1;
      for (let m = firstM; m <= curMonth; m++) {
        const ym = `${y}${String(m).padStart(2, "0")}`;
        periods.push({ key: ym, isCurrentMonth: m === curMonth });
      }
    }
  }

  const all: DerivCandle[] = [];
  for (let idx = 0; idx < periods.length; idx++) {
    const p = periods[idx];
    const csv = await fetchOrLoadHistDataPeriodCsv(pair, p.key, p.isCurrentMonth);
    if (csv) {
      parseHistDataCsv(csv, all, minEpochSec);
    }
    onProgress?.({
      period: p.key,
      totalLoaded: all.length,
      step: idx + 1,
      totalSteps: periods.length,
    });
    // Yield to event loop between large yearly CSV parses
    await new Promise((r) => setTimeout(r, 0));
  }

  // Sort & deduplicate timestamps
  all.sort((a, b) => a.time - b.time);
  const deduped: DerivCandle[] = [];
  let lastT = -1;
  for (const c of all) {
    if (c.time !== lastT) {
      deduped.push(c);
      lastT = c.time;
    }
  }
  return deduped;
}
