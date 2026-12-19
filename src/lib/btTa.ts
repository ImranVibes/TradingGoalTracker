import type { BtCandle } from "./btTypes";

export function nz(val: number, fallback = 0): number {
  return Number.isFinite(val) ? val : fallback;
}

export function trSeries(candles: BtCandle[]): Float64Array {
  const n = candles.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  out[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const k = candles[i];
    const pc = candles[i - 1].close;
    const hl = k.high - k.low;
    const hc = Math.abs(k.high - pc);
    const lc = Math.abs(k.low - pc);
    out[i] = hl >= hc && hl >= lc ? hl : hc >= lc ? hc : lc;
  }
  return out;
}

export function rma(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  if (n < L) return out;
  let sum = 0;
  for (let i = 0; i < L; i++) sum += Number(src[i] ?? 0);
  let prev = sum / L;
  out[L - 1] = prev;
  const alpha = 1 / L;
  for (let i = L; i < n; i++) {
    const v = Number(src[i]);
    if (!Number.isFinite(v)) {
      out[i] = prev;
      continue;
    }
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function sma(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  if (n < L) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += Number(src[i] ?? 0);
    if (i >= L) sum -= Number(src[i - L] ?? 0);
    if (i >= L - 1) out[i] = sum / L;
  }
  return out;
}

export function ema(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  if (n < L) return out;
  let sum = 0;
  for (let i = 0; i < L; i++) sum += Number(src[i] ?? 0);
  let prev = sum / L;
  out[L - 1] = prev;
  const k = 2 / (L + 1);
  for (let i = L; i < n; i++) {
    const v = Number(src[i]);
    prev = (Number.isFinite(v) ? v : prev) * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function wma(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  if (n < L) return out;
  const denom = (L * (L + 1)) / 2;
  for (let i = L - 1; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < L; j++) {
      sum += Number(src[i - j] ?? 0) * (L - j);
    }
    out[i] = sum / denom;
  }
  return out;
}

export function atr(candles: BtCandle[], len: number): Float64Array {
  return rma(trSeries(candles), len);
}

export function rsi(src: Float64Array | number[], len = 14): Float64Array {
  const n = src.length;
  const gains = new Float64Array(n);
  const losses = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const d = Number(src[i]) - Number(src[i - 1]);
    gains[i] = d > 0 ? d : 0;
    losses[i] = d < 0 ? -d : 0;
  }
  const ag = rma(gains, len);
  const al = rma(losses, len);
  const out = new Float64Array(n).fill(NaN);
  for (let i = len; i < n; i++) {
    if (!Number.isFinite(ag[i]) || !Number.isFinite(al[i])) continue;
    out[i] = al[i] === 0 ? 100 : 100 - 100 / (1 + ag[i] / al[i]);
  }
  return out;
}

export function stdev(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const m = sma(src, L);
  const out = new Float64Array(n).fill(NaN);
  for (let i = L - 1; i < n; i++) {
    let s = 0;
    const mean = m[i];
    for (let j = 0; j < L; j++) {
      const d = Number(src[i - j]) - mean;
      s += d * d;
    }
    out[i] = Math.sqrt(s / L);
  }
  return out;
}

export function bb(src: Float64Array | number[], len = 20, mult = 2.0): {
  basis: Float64Array;
  upper: Float64Array;
  lower: Float64Array;
} {
  const basis = sma(src, len);
  const dev = stdev(src, len);
  const n = src.length;
  const upper = new Float64Array(n).fill(NaN);
  const lower = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(basis[i]) && Number.isFinite(dev[i])) {
      upper[i] = basis[i] + mult * dev[i];
      lower[i] = basis[i] - mult * dev[i];
    }
  }
  return { basis, upper, lower };
}

export function macd(src: Float64Array | number[], fast = 12, slow = 26, sig = 9): {
  macd: Float64Array;
  signal: Float64Array;
  hist: Float64Array;
} {
  const f = ema(src, fast);
  const s = ema(src, slow);
  const n = src.length;
  const line = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(f[i]) && Number.isFinite(s[i])) line[i] = f[i] - s[i];
  }
  const signal = ema(line, sig);
  const hist = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(line[i]) && Number.isFinite(signal[i])) hist[i] = line[i] - signal[i];
  }
  return { macd: line, signal, hist };
}

export function supertrend(candles: BtCandle[], factor: number, atrPeriod: number): {
  supertrend: Float64Array;
  direction: Int8Array; // -1 = UP/BULL, +1 = DOWN/BEAR
} {
  const n = candles.length;
  const stAtr = atr(candles, atrPeriod);
  const ubArr = new Float64Array(n).fill(NaN);
  const lbArr = new Float64Array(n).fill(NaN);
  const st = new Float64Array(n).fill(NaN);
  const dir = new Int8Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(stAtr[i])) continue;
    const hl2 = (candles[i].high + candles[i].low) * 0.5;
    let ub = hl2 + factor * stAtr[i];
    let lb = hl2 - factor * stAtr[i];
    if (i > 0) {
      const pu = ubArr[i - 1];
      const pl = lbArr[i - 1];
      if (Number.isFinite(pl) && !(lb > pl || candles[i - 1].close < pl)) lb = pl;
      if (Number.isFinite(pu) && !(ub < pu || candles[i - 1].close > pu)) ub = pu;
    }
    ubArr[i] = ub;
    lbArr[i] = lb;
    let d = 1;
    if (i > 0 && Number.isFinite(stAtr[i - 1])) {
      d = st[i - 1] === ubArr[i - 1]
        ? (candles[i].close > ub ? -1 : 1)
        : (candles[i].close < lb ? 1 : -1);
    }
    dir[i] = d;
    st[i] = d === -1 ? lb : ub;
  }
  return { supertrend: st, direction: dir };
}

export function highest(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  for (let i = L - 1; i < n; i++) {
    let mx = -Infinity;
    for (let j = i - L + 1; j <= i; j++) {
      const v = Number(src[j]);
      if (v > mx) mx = v;
    }
    out[i] = mx;
  }
  return out;
}

export function lowest(src: Float64Array | number[], len: number): Float64Array {
  const n = src.length;
  const L = Math.max(1, Math.floor(len));
  const out = new Float64Array(n).fill(NaN);
  for (let i = L - 1; i < n; i++) {
    let mn = Infinity;
    for (let j = i - L + 1; j <= i; j++) {
      const v = Number(src[j]);
      if (v < mn) mn = v;
    }
    out[i] = mn;
  }
  return out;
}

export function adx(candles: BtCandle[], len = 14): Float64Array {
  const n = candles.length;
  const tr = new Float64Array(n);
  const pdm = new Float64Array(n);
  const mdm = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const k = candles[i], p = candles[i - 1];
    tr[i] = Math.max(k.high - k.low, Math.abs(k.high - p.close), Math.abs(k.low - p.close));
    const up = k.high - p.high;
    const dn = p.low - k.low;
    pdm[i] = up > dn && up > 0 ? up : 0;
    mdm[i] = dn > up && dn > 0 ? dn : 0;
  }
  const a = rma(tr, len);
  const sp = rma(pdm, len);
  const sm = rma(mdm, len);
  const dx = new Float64Array(n);
  for (let i = len; i < n; i++) {
    if (!a[i]) continue;
    const pdi = (100 * sp[i]) / a[i];
    const mdi = (100 * sm[i]) / a[i];
    const s = pdi + mdi;
    dx[i] = s > 0 ? (100 * Math.abs(pdi - mdi)) / s : 0;
  }
  return rma(dx, len);
}

export function crossover(a: Float64Array | number[], b: Float64Array | number[], i: number): boolean {
  if (i <= 0) return false;
  return Number(a[i]) > Number(b[i]) && Number(a[i - 1]) <= Number(b[i - 1]);
}

export function crossunder(a: Float64Array | number[], b: Float64Array | number[], i: number): boolean {
  if (i <= 0) return false;
  return Number(a[i]) < Number(b[i]) && Number(a[i - 1]) >= Number(b[i - 1]);
}

export const btTa = {
  nz,
  trSeries,
  rma,
  sma,
  ema,
  wma,
  atr,
  rsi,
  stdev,
  bb,
  macd,
  supertrend,
  highest,
  lowest,
  adx,
  crossover,
  crossunder,
};
