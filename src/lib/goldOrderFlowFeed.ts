/**
 * Pluggable real order-flow feed adapter for the Gold Market Analyst.
 *
 * Default free adapter: Binance USD-M Futures XAUUSDT (fallback PAXGUSDT when the
 * primary stream/depth is unavailable or empty). Swap in a paid COMEX GC adapter
 * (Databento / Rithmic) later by implementing OrderFlowFeedAdapter — detectors and
 * UI only depend on that interface.
 *
 * Sequence syncing follows Binance Futures docs:
 *  - buffer depth events while the REST snapshot loads
 *  - drop events with u <= lastUpdateId
 *  - first processed event must satisfy U <= lastUpdateId+1 <= u
 *  - every later event must have pu === previous u; otherwise resync the snapshot
 */

import type { DepthLevel, DepthSnapshot, OrderFlowProvenance, TapeTrade } from "./goldOrderFlowEngine";
import { pushBoundedTrades } from "./goldOrderFlowEngine";

export const BINANCE_FAPI_BASE = "https://fapi.binance.com";
export const BINANCE_FSTREAM_WS = "wss://fstream.binance.com/stream?streams=";

export type FeedState =
  | "IDLE"
  | "CONNECTING"
  | "LIVE"
  | "RECONNECTING"
  | "FALLBACK_PAXG"
  | "OHLC_PROXY_OFFLINE"
  | "STOPPED";

export interface OrderFlowFeedStatus {
  state: FeedState;
  symbol: string;
  provenance: OrderFlowProvenance;
  wsConnected: boolean;
  usedFallback: boolean;
  lastEventTs: number;
  lastDepthTs: number;
  lastTradeTs: number;
  reconnects: number;
  gapResyncs: number;
  warmupTrades: number;
  updates: number;
  error: string | null;
}

export interface OrderFlowFeedEvent {
  type: "trade" | "depth" | "status";
  trades?: TapeTrade[];
  depth?: DepthSnapshot;
  status?: OrderFlowFeedStatus;
}

export interface OrderFlowFeedAdapter {
  readonly adapterName: string;
  start(): void;
  stop(): void;
  subscribe(listener: (ev: OrderFlowFeedEvent) => void): () => void;
  getStatus(): OrderFlowFeedStatus;
  getTrades(): TapeTrade[];
  getDepth(): DepthSnapshot | null;
  getSnapshots(): DepthSnapshot[];
}

export interface BinanceDepthUpdate {
  e: "depthUpdate";
  E: number;
  T: number;
  U: number;
  u: number;
  pu: number;
  b: Array<[string, string]>;
  a: Array<[string, string]>;
}

export function parseAggTrades(raw: any[]): TapeTrade[] {
  if (!Array.isArray(raw)) return [];
  const out: TapeTrade[] = [];
  for (const t of raw) {
    const price = Number(t?.p);
    const qty = Number(t?.q);
    const ts = Number(t?.T);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(ts)) continue;
    out.push({ price, qty, ts, buyerMaker: Boolean(t?.m) });
  }
  return out;
}

export function parseDepthSnapshot(raw: any): DepthSnapshot | null {
  if (!raw || !Array.isArray(raw.bids) || !Array.isArray(raw.asks)) return null;
  const toLevels = (arr: any[]): DepthLevel[] =>
    arr
      .map((l) => ({
        price: Number(Array.isArray(l) ? l[0] : l?.price),
        qty: Number(Array.isArray(l) ? l[1] : l?.qty),
      }))
      .filter((l) => Number.isFinite(l.price) && l.price > 0 && Number.isFinite(l.qty) && l.qty >= 0);
  const bids = toLevels(raw.bids).sort((a, b) => b.price - a.price);
  const asks = toLevels(raw.asks).sort((a, b) => a.price - b.price);
  return {
    lastUpdateId: Number(raw.lastUpdateId ?? raw.lastUpdateID ?? 0),
    eventTime: Number(raw.E ?? raw.T ?? Date.now()),
    bids,
    asks,
  };
}

export function parseDepthUpdate(raw: any): BinanceDepthUpdate | null {
  if (!raw || raw.e !== "depthUpdate") return null;
  const U = Number(raw.U);
  const u = Number(raw.u);
  const pu = Number(raw.pu);
  if (!Number.isFinite(U) || !Number.isFinite(u) || !Number.isFinite(pu)) return null;
  const mapSide = (arr: any): Array<[string, string]> =>
    Array.isArray(arr) ? arr.filter((l) => Array.isArray(l) && l.length >= 2) : [];
  return {
    e: "depthUpdate",
    E: Number(raw.E ?? Date.now()),
    T: Number(raw.T ?? raw.E ?? Date.now()),
    U,
    u,
    pu,
    b: mapSide(raw.b),
    a: mapSide(raw.a),
  };
}

/** True when the first buffered event can be applied on top of the REST snapshot. */
export function isFirstEventInSync(ev: { U: number; u: number }, lastUpdateId: number): boolean {
  return ev.u > lastUpdateId && ev.U <= lastUpdateId + 1;
}

/** True when the next event continues the previous one without a gap. */
export function isContinuationInSync(ev: { pu: number }, previousU: number): boolean {
  return ev.pu === previousU;
}

export function applyDepthUpdate(
  book: { bids: Map<number, number>; asks: Map<number, number> },
  ev: BinanceDepthUpdate
): void {
  for (const [p, q] of ev.b) {
    const price = Number(p);
    const qty = Number(q);
    if (!Number.isFinite(price) || !Number.isFinite(qty)) continue;
    if (qty <= 0) book.bids.delete(price);
    else book.bids.set(price, qty);
  }
  for (const [p, q] of ev.a) {
    const price = Number(p);
    const qty = Number(q);
    if (!Number.isFinite(price) || !Number.isFinite(qty)) continue;
    if (qty <= 0) book.asks.delete(price);
    else book.asks.set(price, qty);
  }
}

export function bookToSnapshot(
  book: { bids: Map<number, number>; asks: Map<number, number> },
  eventTime: number,
  lastUpdateId: number,
  maxLevels = 250
): DepthSnapshot {
  const bids: DepthLevel[] = Array.from(book.bids.entries())
    .map(([price, qty]) => ({ price, qty }))
    .sort((a, b) => b.price - a.price)
    .slice(0, maxLevels);
  const asks: DepthLevel[] = Array.from(book.asks.entries())
    .map(([price, qty]) => ({ price, qty }))
    .sort((a, b) => a.price - b.price)
    .slice(0, maxLevels);
  return { lastUpdateId, eventTime, bids, asks };
}

export function computeBasisUsd(binanceMid: number, axiBid: number, axiAsk: number): number | null {
  if (!Number.isFinite(binanceMid) || binanceMid <= 0) return null;
  const axiMid =
    Number.isFinite(axiBid) && Number.isFinite(axiAsk) && axiBid > 0 && axiAsk > 0
      ? (axiBid + axiAsk) / 2
      : Number.isFinite(axiBid) && axiBid > 0
        ? axiBid
        : 0;
  if (axiMid <= 0) return null;
  return Number((binanceMid - axiMid).toFixed(2));
}

export interface BinanceFlowAdapterOptions {
  /** Primary symbol, default XAUUSDT. */
  primarySymbol?: string;
  /** Fallback symbol, default PAXGUSDT. */
  fallbackSymbol?: string;
  /** Max trades kept in memory. */
  maxTrades?: number;
  /** Max depth snapshots kept for the heatmap / spoof detectors. */
  maxSnapshots?: number;
  /** Optional fetch implementation (tests / server use). */
  fetchImpl?: typeof fetch;
}

export class BinanceXauusdtOrderFlowAdapter implements OrderFlowFeedAdapter {
  readonly adapterName = "Binance USD-M Futures Order Flow";
  private readonly primarySymbol: string;
  private readonly fallbackSymbol: string;
  private readonly maxTrades: number;
  private readonly maxSnapshots: number;
  private readonly fetchImpl: typeof fetch;

  private symbol = "XAUUSDT";
  private usedFallback = false;
  private listeners = new Set<(ev: OrderFlowFeedEvent) => void>();
  private ws: WebSocket | null = null;
  private stopped = true;
  private state: FeedState = "IDLE";
  private error: string | null = null;
  private reconnects = 0;
  private gapResyncs = 0;
  private updates = 0;
  private lastEventTs = 0;
  private lastDepthTs = 0;
  private lastTradeTs = 0;
  private warmupTrades = 0;

  private trades: TapeTrade[] = [];
  private snapshots: DepthSnapshot[] = [];
  private latestDepth: DepthSnapshot | null = null;
  private book = { bids: new Map<number, number>(), asks: new Map<number, number>() };
  private synced = false;
  private lastUpdateId = 0;
  private prevU = 0;
  private buffered: BinanceDepthUpdate[] = [];
  private snapshotLoading = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private generation = 0;
  private lastDepthEventAt = 0;

  constructor(opts: BinanceFlowAdapterOptions = {}) {
    this.primarySymbol = (opts.primarySymbol || "XAUUSDT").toUpperCase();
    this.fallbackSymbol = (opts.fallbackSymbol || "PAXGUSDT").toUpperCase();
    this.maxTrades = opts.maxTrades ?? 5000;
    this.maxSnapshots = opts.maxSnapshots ?? 180;
    this.fetchImpl = opts.fetchImpl || ((...args: Parameters<typeof fetch>) => fetch(...args));
    this.symbol = this.primarySymbol;
  }

  subscribe(listener: (ev: OrderFlowFeedEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(ev: OrderFlowFeedEvent) {
    for (const l of Array.from(this.listeners)) {
      try {
        l(ev);
      } catch {
        // A listener error must never stop the feed.
      }
    }
  }

  private snapshotStatus(): OrderFlowFeedStatus {
    return {
      state: this.state,
      symbol: this.symbol,
      provenance: this.state === "OHLC_PROXY_OFFLINE" ? "OHLC_PROXY" : "REAL_TAPE",
      wsConnected: Boolean(this.ws && this.ws.readyState === 1),
      usedFallback: this.usedFallback,
      lastEventTs: this.lastEventTs,
      lastDepthTs: this.lastDepthTs,
      lastTradeTs: this.lastTradeTs,
      reconnects: this.reconnects,
      gapResyncs: this.gapResyncs,
      warmupTrades: this.warmupTrades,
      updates: this.updates,
      error: this.error,
    };
  }

  private emitStatus() {
    this.emit({ type: "status", status: this.snapshotStatus() });
  }

  getStatus(): OrderFlowFeedStatus {
    return this.snapshotStatus();
  }

  getTrades(): TapeTrade[] {
    return this.trades;
  }

  getDepth(): DepthSnapshot | null {
    return this.latestDepth;
  }

  getSnapshots(): DepthSnapshot[] {
    return this.snapshots;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.state = "CONNECTING";
    this.emitStatus();
    void this.bootstrap();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.state = "STOPPED";
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    this.emitStatus();
  }

  private async fetchJson(path: string, timeoutMs = 8000): Promise<any> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await this.fetchImpl(`${BINANCE_FAPI_BASE}${path}`, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeSymbol(symbol: string): Promise<boolean> {
    try {
      const data = await this.fetchJson(`/fapi/v1/depth?symbol=${symbol}&limit=5`, 6000);
      return Boolean(data && Array.isArray(data.bids) && Array.isArray(data.asks) && data.bids.length > 0 && data.asks.length > 0);
    } catch {
      return false;
    }
  }

  private async bootstrap(): Promise<void> {
    const gen = ++this.generation;
    try {
      let ok = await this.probeSymbol(this.symbol);
      if (!ok && this.symbol === this.primarySymbol) {
        const fbOk = await this.probeSymbol(this.fallbackSymbol);
        if (fbOk) {
          this.symbol = this.fallbackSymbol;
          this.usedFallback = true;
        }
      }
      if (this.stopped || gen !== this.generation) return;
      if (!ok && !this.usedFallback) {
        // One more check on the active symbol (it may be a temporary block).
        ok = await this.probeSymbol(this.symbol);
      }
      if (!ok) {
        this.state = "OHLC_PROXY_OFFLINE";
        this.error = `Binance depth unavailable for ${this.primarySymbol}/${this.fallbackSymbol}`;
        this.emitStatus();
        return;
      }
      await this.loadWarmupTrades(gen);
      if (this.stopped || gen !== this.generation) return;
      await this.loadSnapshot(gen);
      if (this.stopped || gen !== this.generation) return;
      this.openSocket(gen);
    } catch (err: any) {
      this.error = err?.message || "Feed bootstrap failed";
      this.state = "OHLC_PROXY_OFFLINE";
      this.emitStatus();
    }
  }

  private async loadWarmupTrades(gen: number): Promise<void> {
    try {
      const raw = await this.fetchJson(`/fapi/v1/aggTrades?symbol=${this.symbol}&limit=1000`);
      if (this.stopped || gen !== this.generation) return;
      const parsed = parseAggTrades(raw);
      if (parsed.length) {
        const oldestTs = parsed[0]?.ts ?? 0;
        const existing = this.trades.filter((t) => t.ts < oldestTs);
        this.trades = pushBoundedTrades(existing, parsed, this.maxTrades);
        this.warmupTrades = parsed.length;
        this.lastTradeTs = Math.max(this.lastTradeTs, parsed[parsed.length - 1]?.ts ?? 0);
        this.lastEventTs = Math.max(this.lastEventTs, this.lastTradeTs);
        this.emit({ type: "trade", trades: parsed });
        this.emitStatus();
      }
    } catch (err: any) {
      this.error = `Warmup aggTrades failed: ${err?.message || "unknown"}`;
    }
  }

  private async loadSnapshot(gen: number): Promise<void> {
    if (this.snapshotLoading) return;
    this.snapshotLoading = true;
    try {
      const raw = await this.fetchJson(`/fapi/v1/depth?symbol=${this.symbol}&limit=1000`);
      if (this.stopped || gen !== this.generation) return;
      const snap = parseDepthSnapshot(raw);
      if (!snap || !snap.bids.length || !snap.asks.length) throw new Error("Empty depth snapshot");
      const lastUpdateId = snap.lastUpdateId ?? 0;
      this.book.bids.clear();
      this.book.asks.clear();
      for (const l of snap.bids) this.book.bids.set(l.price, l.qty);
      for (const l of snap.asks) this.book.asks.set(l.price, l.qty);
      this.lastUpdateId = lastUpdateId;
      this.prevU = lastUpdateId;
      this.synced = false;

      // Apply buffered events per Binance Futures sync rules.
      const pending = this.buffered.slice().sort((a, b) => a.U - b.U);
      this.buffered = [];
      let idx = 0;
      while (idx < pending.length && pending[idx].u <= lastUpdateId) idx++;
      if (idx < pending.length) {
        const first = pending[idx];
        if (!isFirstEventInSync(first, lastUpdateId)) {
          this.gapResyncs++;
          this.error = "Depth sequence gap on snapshot attach — resyncing";
          this.synced = false;
          this.emitStatus();
          this.snapshotLoading = false;
          // Retry shortly with a fresh snapshot.
          setTimeout(() => {
            if (!this.stopped && gen === this.generation) void this.loadSnapshot(gen);
          }, 400);
          return;
        }
        applyDepthUpdate(this.book, first);
        this.prevU = first.u;
        this.lastUpdateId = first.u;
        this.synced = true;
        this.lastDepthEventAt = Date.now();
        idx++;
        for (; idx < pending.length; idx++) {
          const ev = pending[idx];
          if (!isContinuationInSync(ev, this.prevU)) {
            this.synced = false;
            this.gapResyncs++;
            this.error = "Depth sequence gap while attaching snapshot — resyncing";
            this.emitStatus();
            this.buffered.push(...pending.slice(idx));
            break;
          }
          applyDepthUpdate(this.book, ev);
          this.prevU = ev.u;
          this.lastUpdateId = ev.u;
        }
      }
      this.publishDepth(snap.eventTime);
    } catch (err: any) {
      this.error = `Depth snapshot failed: ${err?.message || "unknown"}`;
      this.synced = false;
      this.emitStatus();
      // Try REST snapshot again in 1.5s, or fall back to PAXG if primary keeps failing.
      setTimeout(() => {
        if (!this.stopped && gen === this.generation && !this.synced) {
          if (this.symbol === this.primarySymbol && this.gapResyncs >= 2) {
            this.tryFallbackSymbol(gen);
          } else {
            void this.loadSnapshot(gen);
          }
        }
      }, 1500);
    } finally {
      this.snapshotLoading = false;
    }
  }

  private async tryFallbackSymbol(gen: number): Promise<void> {
    if (this.symbol === this.fallbackSymbol) {
      void this.loadSnapshot(gen);
      return;
    }
    const ok = await this.probeSymbol(this.fallbackSymbol);
    if (!ok || this.stopped || gen !== this.generation) {
      this.state = "OHLC_PROXY_OFFLINE";
      this.error = "Primary and fallback Binance symbols are unavailable";
      this.emitStatus();
      return;
    }
    this.symbol = this.fallbackSymbol;
    this.usedFallback = true;
    this.state = "FALLBACK_PAXG";
    this.error = null;
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    await this.loadSnapshot(gen);
    this.openSocket(gen);
  }

  private openSocket(gen: number): void {
    if (this.stopped || gen !== this.generation) return;
    const sym = this.symbol.toLowerCase();
    const url = `${BINANCE_FSTREAM_WS}${sym}@aggTrade/${sym}@depth@100ms`;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err: any) {
      this.error = `WebSocket create failed: ${err?.message || "unknown"}`;
      this.scheduleReconnect(gen);
      return;
    }
    this.ws = ws;
    this.state = this.usedFallback ? "FALLBACK_PAXG" : "CONNECTING";

    ws.onopen = () => {
      if (this.stopped || gen !== this.generation) {
        try { ws.close(); } catch {}
        return;
      }
      this.reconnectAttempt = 0;
      this.state = this.usedFallback ? "FALLBACK_PAXG" : "LIVE";
      this.error = null;
      this.emitStatus();
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = setInterval(() => {
        if (this.stopped || gen !== this.generation || !this.ws) return;
        // If no depth event arrived for 15s, reconnect.
        if (this.lastDepthEventAt > 0 && Date.now() - this.lastDepthEventAt > 15_000) {
          this.error = "Depth stream heartbeat timeout";
          try { this.ws.close(); } catch {}
        }
      }, 5000);
    };

    ws.onmessage = (msg: MessageEvent) => {
      if (this.stopped || gen !== this.generation) return;
      let parsed: any;
      try {
        parsed = JSON.parse(typeof msg.data === "string" ? msg.data : String(msg.data));
      } catch {
        return;
      }
      const data = parsed?.data ?? parsed;
      if (!data || !data.e) return;
      if (data.e === "aggTrade") {
        const trades = parseAggTrades([data]);
        if (trades.length) {
          const t = trades[0];
          this.trades = pushBoundedTrades(this.trades, trades, this.maxTrades);
          this.lastTradeTs = t.ts;
          this.lastEventTs = Math.max(this.lastEventTs, t.ts);
          this.updates++;
          this.emit({ type: "trade", trades });
        }
        return;
      }
      if (data.e === "depthUpdate") {
        const ev = parseDepthUpdate(data);
        if (!ev) return;
        this.lastDepthEventAt = Date.now();
        if (!this.synced) {
          this.buffered.push(ev);
          if (this.buffered.length > 400) this.buffered.splice(0, this.buffered.length - 400);
          if (!this.snapshotLoading) void this.loadSnapshot(gen);
          return;
        }
        if (ev.u <= this.lastUpdateId) return;
        if (!isContinuationInSync(ev, this.prevU)) {
          this.synced = false;
          this.gapResyncs++;
          this.buffered = [ev];
          this.error = "Depth sequence gap — resyncing snapshot";
          this.emitStatus();
          void this.loadSnapshot(gen);
          return;
        }
        applyDepthUpdate(this.book, ev);
        this.prevU = ev.u;
        this.lastUpdateId = ev.u;
        this.lastEventTs = Math.max(this.lastEventTs, ev.E);
        this.updates++;
        this.publishDepth(ev.E);
      }
    };

    ws.onerror = () => {
      if (this.stopped || gen !== this.generation) return;
      this.error = `WebSocket error on ${this.symbol}`;
    };

    ws.onclose = () => {
      if (this.stopped || gen !== this.generation) return;
      if (this.ws === ws) this.ws = null;
      this.synced = false;
      this.scheduleReconnect(gen);
    };
  }

  private publishDepth(eventTime: number): void {
    if (!this.book.bids.size || !this.book.asks.size) return;
    const snap = bookToSnapshot(this.book, eventTime || Date.now(), this.lastUpdateId, 250);
    this.latestDepth = snap;
    this.lastDepthTs = snap.eventTime;
    if (this.snapshots.length >= this.maxSnapshots) this.snapshots.shift();
    this.snapshots.push(snap);
    this.emit({ type: "depth", depth: snap });
  }

  private scheduleReconnect(gen: number): void {
    if (this.stopped || gen !== this.generation) return;
    this.reconnects++;
    this.reconnectAttempt++;
    this.state = this.usedFallback ? "FALLBACK_PAXG" : "RECONNECTING";
    this.emitStatus();
    const delay = Math.min(20_000, 800 * Math.pow(1.8, Math.min(6, this.reconnectAttempt - 1)));
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.stopped || gen !== this.generation) return;
      this.buffered = [];
      this.synced = false;
      void this.loadSnapshot(gen).then(() => {
        if (!this.stopped && gen === this.generation) this.openSocket(gen);
      });
    }, delay);
  }
}

export function createBinanceOrderFlowAdapter(opts?: BinanceFlowAdapterOptions): OrderFlowFeedAdapter {
  return new BinanceXauusdtOrderFlowAdapter(opts);
}
