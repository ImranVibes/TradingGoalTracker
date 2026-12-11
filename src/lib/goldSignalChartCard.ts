import { deflateSync } from "node:zlib";
import type { SignalPnlReportStats, TelegramTrackedSignal } from "./goldSignalTelegramCore";

export interface ChartCardCandle {
  time?: number;
  open?: number;
  high: number;
  low: number;
  close: number;
}

// Compact 5x7 uppercase/digit/symbol bitmap glyphs for crisp dependency-free PNG labels
const GLYPHS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "00000", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "$": ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "|": ["00100", "00100", "00100", "00100", "00100", "00100", "00100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

type RGBA = [number, number, number, number];

class CanvasBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, bg: RGBA = [11, 16, 27, 255]) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      this.data[o] = bg[0];
      this.data[o + 1] = bg[1];
      this.data[o + 2] = bg[2];
      this.data[o + 3] = bg[3];
    }
  }

  blendPixel(x: number, y: number, c: RGBA) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const o = (iy * this.width + ix) * 4;
    const a = c[3] / 255;
    if (a >= 0.999) {
      this.data[o] = c[0];
      this.data[o + 1] = c[1];
      this.data[o + 2] = c[2];
      this.data[o + 3] = 255;
      return;
    }
    const inv = 1 - a;
    this.data[o] = Math.round(c[0] * a + this.data[o] * inv);
    this.data[o + 1] = Math.round(c[1] * a + this.data[o + 1] * inv);
    this.data[o + 2] = Math.round(c[2] * a + this.data[o + 2] * inv);
    this.data[o + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, c: RGBA) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, c);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, c: RGBA) {
    this.fillRect(x, y, w, 1, c);
    this.fillRect(x, y + h - 1, w, 1, c);
    this.fillRect(x, y, 1, h, c);
    this.fillRect(x + w - 1, y, 1, h, c);
  }

  drawHLine(x0: number, x1: number, y: number, c: RGBA, dashed = false) {
    const start = Math.max(0, Math.floor(Math.min(x0, x1)));
    const end = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1)));
    const py = Math.round(y);
    for (let x = start; x <= end; x++) {
      if (dashed && Math.floor(x / 6) % 2 === 1) continue;
      this.blendPixel(x, py, c);
    }
  }

  drawText(text: string, x: number, y: number, scale: number, c: RGBA) {
    const upper = text.toUpperCase();
    let cx = Math.round(x);
    const cy = Math.round(y);
    for (let i = 0; i < upper.length; i++) {
      const g = GLYPHS[upper[i]] || GLYPHS[" "];
      for (let row = 0; row < 7; row++) {
        const line = g[row];
        for (let col = 0; col < 5; col++) {
          if (line[col] === "1") {
            this.fillRect(cx + col * scale, cy + row * scale, scale, scale, c);
          }
        }
      }
      cx += 6 * scale;
    }
  }

  measureText(text: string, scale: number): number {
    return Math.max(0, text.length * 6 * scale - scale);
  }

  toPngBuffer(): Buffer {
    const raw = Buffer.alloc(this.height * (1 + this.width * 4));
    for (let y = 0; y < this.height; y++) {
      const rowOffset = y * (1 + this.width * 4);
      raw[rowOffset] = 0; // PNG filter type 0 (None)
      const srcOffset = y * this.width * 4;
      Buffer.from(this.data.buffer, this.data.byteOffset + srcOffset, this.width * 4).copy(
        raw,
        rowOffset + 1
      );
    }

    const compressed = deflateSync(raw, { level: 6 });
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.width, 0);
    ihdr.writeUInt32BE(this.height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      makePngChunk("IHDR", ihdr),
      makePngChunk("IDAT", compressed),
      makePngChunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function normalizeCandlesForCard(candles: ChartCardCandle[], fallbackPrice: number): Array<{
  open: number;
  high: number;
  low: number;
  close: number;
}> {
  const valid = (candles || [])
    .filter((c) => c && Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close) && c.close > 0)
    .slice(-64)
    .map((c, idx, arr) => {
      const prevClose = idx > 0 ? arr[idx - 1].close : c.close;
      const open = Number.isFinite(c.open) && (c.open as number) > 0 ? (c.open as number) : prevClose;
      return {
        open,
        high: Math.max(c.high, open, c.close),
        low: Math.min(c.low, open, c.close),
        close: c.close,
      };
    });

  if (valid.length >= 8) return valid;

  // Deterministic synthetic fallback if live tick fired before history hydrated
  const base = fallbackPrice > 0 ? fallbackPrice : 3650;
  const out: Array<{ open: number; high: number; low: number; close: number }> = [];
  for (let i = 0; i < 24; i++) {
    const wave = Math.sin(i * 0.45) * 1.4;
    const o = base + wave - 0.3;
    const cl = base + wave + 0.3;
    out.push({ open: o, high: Math.max(o, cl) + 0.6, low: Math.min(o, cl) - 0.6, close: cl });
  }
  return out;
}

function drawCandlesAndLevels(
  canvas: CanvasBuffer,
  candles: Array<{ open: number; high: number; low: number; close: number }>,
  levels: Array<{ price: number; label: string; color: RGBA; dashed?: boolean }>,
  entryBand?: { low: number; high: number }
) {
  const chartX = 24;
  const chartY = 74;
  const chartW = 760;
  const chartH = 408;

  canvas.fillRect(chartX, chartY, chartW, chartH, [14, 21, 36, 255]);
  canvas.strokeRect(chartX, chartY, chartW, chartH, [30, 41, 59, 255]);

  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of candles) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  for (const lvl of levels) {
    if (lvl.price < minP) minP = lvl.price;
    if (lvl.price > maxP) maxP = lvl.price;
  }
  if (entryBand) {
    minP = Math.min(minP, entryBand.low);
    maxP = Math.max(maxP, entryBand.high);
  }
  const pad = Math.max(1.0, (maxP - minP) * 0.1);
  minP -= pad;
  maxP += pad;
  const span = Math.max(0.5, maxP - minP);

  const toY = (price: number) =>
    Math.round(chartY + chartH - ((price - minP) / span) * chartH);

  // Subtle horizontal grid
  for (let i = 1; i <= 4; i++) {
    const gy = chartY + Math.round((chartH * i) / 5);
    canvas.drawHLine(chartX + 1, chartX + chartW - 2, gy, [30, 41, 59, 140]);
    const gPrice = maxP - (span * i) / 5;
    canvas.drawText(gPrice.toFixed(1), chartX + chartW + 8, gy - 4, 1, [100, 116, 139, 255]);
  }

  // Entry Zone shaded band
  if (entryBand) {
    const yTop = toY(entryBand.high);
    const yBot = toY(entryBand.low);
    canvas.fillRect(chartX + 1, Math.min(yTop, yBot), chartW - 2, Math.max(3, Math.abs(yBot - yTop)), [245, 158, 11, 45]);
  }

  // Candlesticks
  const slotW = chartW / candles.length;
  const bodyW = Math.max(3, Math.floor(slotW * 0.62));
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const cx = Math.round(chartX + i * slotW + slotW / 2);
    const bull = c.close >= c.open;
    const col: RGBA = bull ? [16, 185, 129, 255] : [239, 68, 68, 255];
    const yHigh = toY(c.high);
    const yLow = toY(c.low);
    const yOpen = toY(c.open);
    const yClose = toY(c.close);
    canvas.fillRect(cx, yHigh, 1, Math.max(1, yLow - yHigh), col);
    const bodyTop = Math.min(yOpen, yClose);
    const bodyH = Math.max(2, Math.abs(yClose - yOpen));
    canvas.fillRect(cx - Math.floor(bodyW / 2), bodyTop, bodyW, bodyH, col);
  }

  // Price level lines & right-axis tags
  for (const lvl of levels) {
    const ly = Math.max(chartY + 8, Math.min(chartY + chartH - 8, toY(lvl.price)));
    canvas.drawHLine(chartX + 1, chartX + chartW - 2, ly, lvl.color, Boolean(lvl.dashed));
    canvas.fillRect(chartX + chartW + 4, ly - 9, 108, 18, [lvl.color[0], lvl.color[1], lvl.color[2], 235]);
    canvas.drawText(`${lvl.label} ${lvl.price.toFixed(1)}`, chartX + chartW + 8, ly - 4, 1, [11, 16, 27, 255]);
  }
}

export function renderSignalEntryChartPng(params: {
  signal: TelegramTrackedSignal;
  candles: ChartCardCandle[];
}): Buffer {
  const { signal, candles } = params;
  const canvas = new CanvasBuffer(920, 520);
  const bars = normalizeCandlesForCard(candles, signal.entryMid);
  const isBuy = signal.side === "BUY";
  const accent: RGBA = isBuy ? [16, 185, 129, 255] : [239, 68, 68, 255];

  // Header bar
  canvas.fillRect(0, 0, 920, 60, [15, 23, 42, 255]);
  canvas.fillRect(24, 16, 10, 28, accent);
  canvas.drawText(`XAUUSD ${signal.side} SIGNAL`, 44, 21, 3, [248, 250, 252, 255]);
  const rrText = `RR 1:${Number(signal.rrRatio.toFixed(1))}`;
  canvas.fillRect(760, 14, 136, 32, [245, 158, 11, 45]);
  canvas.strokeRect(760, 14, 136, 32, [245, 158, 11, 180]);
  canvas.drawText(rrText, 774, 23, 2, [252, 211, 77, 255]);

  const levels: Array<{ price: number; label: string; color: RGBA; dashed?: boolean }> = [
    { price: signal.entryMid, label: "EN", color: [245, 158, 11, 255], dashed: false },
    { price: signal.initialSl, label: "SL", color: [239, 68, 68, 255], dashed: true },
    { price: signal.tp1, label: "T1", color: [16, 185, 129, 255], dashed: true },
  ];
  if (signal.tpTargetsCount >= 2 && signal.tp2 !== null) {
    levels.push({ price: signal.tp2, label: "T2", color: [34, 197, 94, 255], dashed: true });
  }
  if (signal.tpTargetsCount >= 3 && signal.tp3 !== null) {
    levels.push({ price: signal.tp3, label: "T3", color: [52, 211, 153, 255], dashed: true });
  }

  drawCandlesAndLevels(canvas, bars, levels, { low: signal.entryLow, high: signal.entryHigh });

  // Footer
  canvas.drawText(
    `ENTRY ${signal.entryLow.toFixed(2)}-${signal.entryHigh.toFixed(2)}  SL ${signal.initialSl.toFixed(2)}  TP1 ${signal.tp1.toFixed(2)}`,
    24,
    494,
    2,
    [148, 163, 184, 255]
  );

  return canvas.toPngBuffer();
}

export function renderSignalResultChartPng(params: {
  signal: TelegramTrackedSignal;
  candles: ChartCardCandle[];
  exitPrice: number;
  netPips: number;
  netUsd?: number;
  reasonLabel: string;
}): Buffer {
  const { signal, candles, exitPrice, netPips, netUsd, reasonLabel } = params;
  const canvas = new CanvasBuffer(920, 520);
  const bars = normalizeCandlesForCard(candles, exitPrice);
  const isWin = netPips > 1;
  const isBe = Math.abs(netPips) <= 1;
  const badgeCol: RGBA = isWin ? [16, 185, 129, 255] : isBe ? [245, 158, 11, 255] : [239, 68, 68, 255];

  canvas.fillRect(0, 0, 920, 60, [15, 23, 42, 255]);
  canvas.fillRect(24, 16, 10, 28, badgeCol);
  canvas.drawText(`XAUUSD ${signal.side} ${reasonLabel}`, 44, 22, 2, [248, 250, 252, 255]);

  const pipSign = netPips >= 0 ? "+" : "";
  const pipBadge = `${pipSign}${netPips.toFixed(1)} PIPS`;
  const badgeW = Math.max(170, canvas.measureText(pipBadge, 2) + 28);
  canvas.fillRect(896 - badgeW, 13, badgeW, 34, badgeCol);
  canvas.drawText(pipBadge, 896 - badgeW + 14, 23, 2, [11, 16, 27, 255]);

  const entryPrice = signal.filledPrice ?? signal.entryMid;
  drawCandlesAndLevels(canvas, bars, [
    { price: entryPrice, label: "EN", color: [245, 158, 11, 255], dashed: true },
    { price: exitPrice, label: "EX", color: badgeCol, dashed: false },
  ]);

  const usdPart =
    netUsd !== undefined ? `  PNL ${netUsd >= 0 ? "+" : "-"}$${Math.abs(netUsd).toFixed(2)}` : "";
  canvas.drawText(
    `ENTRY ${entryPrice.toFixed(2)}  EXIT ${exitPrice.toFixed(2)}${usdPart}`,
    24,
    494,
    2,
    [148, 163, 184, 255]
  );

  return canvas.toPngBuffer();
}

export function renderSummaryWrapCardPng(params: {
  title: string;
  stats: SignalPnlReportStats;
  initialBalanceUsd?: number;
  currentBalanceUsd?: number;
}): Buffer {
  const { title, stats, initialBalanceUsd, currentBalanceUsd } = params;
  const canvas = new CanvasBuffer(920, 520);
  const netPos = stats.netPips >= 0;
  const accent: RGBA = netPos ? [16, 185, 129, 255] : [239, 68, 68, 255];

  canvas.fillRect(0, 0, 920, 68, [15, 23, 42, 255]);
  canvas.fillRect(24, 18, 10, 32, accent);
  canvas.drawText(title, 44, 24, 3, [248, 250, 252, 255]);

  // 4 Stat Boxes
  const boxes = [
    {
      label: "NET PIPS",
      val: `${stats.netPips >= 0 ? "+" : ""}${Math.round(stats.netPips)}`,
      col: accent,
    },
    {
      label: "WIN RATE",
      val: `${stats.winRate.toFixed(1)}%`,
      col: [56, 189, 248, 255] as RGBA,
    },
    {
      label: "WINS / LOSS",
      val: `${stats.wins}W / ${stats.losses}L`,
      col: [245, 158, 11, 255] as RGBA,
    },
    {
      label: "SIGNALS",
      val: `${stats.totalSignals}`,
      col: [226, 232, 240, 255] as RGBA,
    },
  ];

  boxes.forEach((b, i) => {
    const bx = 24 + i * 222;
    const by = 96;
    canvas.fillRect(bx, by, 206, 132, [15, 23, 42, 255]);
    canvas.strokeRect(bx, by, 206, 132, [30, 41, 59, 255]);
    canvas.drawText(b.label, bx + 16, by + 22, 2, [148, 163, 184, 255]);
    canvas.drawText(b.val, bx + 16, by + 64, 3, b.col);
  });

  // Balance Growth Panel
  canvas.fillRect(24, 256, 872, 224, [15, 23, 42, 255]);
  canvas.strokeRect(24, 256, 872, 224, [30, 41, 59, 255]);
  canvas.drawText(`WINNING +${Math.round(stats.winningPips)} PIPS   |   LOSING -${Math.round(stats.losingPips)} PIPS`, 44, 286, 2, [203, 213, 225, 255]);

  if (initialBalanceUsd && initialBalanceUsd > 0 && currentBalanceUsd !== undefined) {
    const netUsd = currentBalanceUsd - initialBalanceUsd;
    const pct = (netUsd / initialBalanceUsd) * 100;
    const gCol: RGBA = netUsd >= 0 ? [16, 185, 129, 255] : [239, 68, 68, 255];
    canvas.drawText(`INITIAL BALANCE: $${initialBalanceUsd.toFixed(2)}`, 44, 340, 2, [148, 163, 184, 255]);
    canvas.drawText(`CURRENT BALANCE: $${currentBalanceUsd.toFixed(2)}`, 44, 382, 3, gCol);
    canvas.drawText(
      `TOTAL GROWTH: ${netUsd >= 0 ? "+" : "-"}$${Math.abs(netUsd).toFixed(2)} (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)`,
      44,
      432,
      2,
      gCol
    );
  } else {
    canvas.drawText(`PERIOD: ${stats.periodLabel}`, 44, 352, 2, [148, 163, 184, 255]);
  }

  return canvas.toPngBuffer();
}
