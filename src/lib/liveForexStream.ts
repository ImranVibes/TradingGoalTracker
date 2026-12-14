import WebSocket from "ws";
import type { DerivCandle } from "./derivClient";

const TV_WS_URL = "wss://data.tradingview.com/socket.io/websocket";
const MAX_BARS_PER_SYMBOL = 360;

function frameMsg(msg: unknown): string {
  const s = typeof msg === "string" ? msg : JSON.stringify(msg);
  return `~m~${s.length}~m~${s}`;
}

function parseFrames(raw: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < raw.length) {
    if (!raw.startsWith("~m~", i)) break;
    const endLen = raw.indexOf("~m~", i + 3);
    if (endLen === -1) break;
    const len = Number(raw.slice(i + 3, endLen));
    if (!Number.isFinite(len) || len < 0) break;
    const start = endLen + 3;
    out.push(raw.slice(start, start + len));
    i = start + len;
  }
  return out;
}

class LiveForexStreamManager {
  private ws: WebSocket | null = null;
  private connected = false;
  private connecting: Promise<void> | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private wantedSymbols = new Set<string>();
  private subscribedOnSocket = new Set<string>();
  private sessionToSymbol = new Map<string, string>();
  private barsBySymbol = new Map<string, DerivCandle[]>();

  private ensureSocket(): Promise<void> {
    if (this.ws && this.connected && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.connecting) return this.connecting;

    this.connecting = new Promise<void>((resolve) => {
      try {
        const ws = new WebSocket(TV_WS_URL, {
          headers: {
            Origin: "https://www.tradingview.com",
            "User-Agent": "Mozilla/5.0",
          },
        });
        this.ws = ws;
        this.subscribedOnSocket.clear();
        this.sessionToSymbol.clear();

        const doneTimeout = setTimeout(() => {
          this.connecting = null;
          resolve();
        }, 5000);

        ws.on("open", () => {
          this.connected = true;
          ws.send(frameMsg({ m: "set_auth_token", p: ["unauthorized_user_token"] }));
          for (const sym of Array.from(this.wantedSymbols)) {
            this.subscribeSymbolOnSocket(sym);
          }
          clearTimeout(doneTimeout);
          this.connecting = null;
          resolve();
        });

        ws.on("message", (data) => {
          this.handleRawMessage(data.toString());
        });

        const onDown = () => {
          this.connected = false;
          this.subscribedOnSocket.clear();
          this.connecting = null;
          clearTimeout(doneTimeout);
          resolve();
          if (this.wantedSymbols.size > 0 && !this.reconnectTimer) {
            this.reconnectTimer = setTimeout(() => {
              this.reconnectTimer = null;
              void this.ensureSocket();
            }, 3000);
          }
        };

        ws.on("close", onDown);
        ws.on("error", onDown);
      } catch {
        this.connecting = null;
        resolve();
      }
    });

    return this.connecting;
  }

  private subscribeSymbolOnSocket(sym: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.subscribedOnSocket.has(sym)) return;

    this.subscribedOnSocket.add(sym);
    const cs = `cs_${sym}`;
    this.sessionToSymbol.set(cs, sym);

    this.ws.send(frameMsg({ m: "chart_create_session", p: [cs, ""] }));
    this.ws.send(
      frameMsg({
        m: "resolve_symbol",
        p: [cs, "sds_sym_1", `={"symbol":"FX_IDC:${sym}","adjustment":"splits"}`],
      })
    );
    this.ws.send(frameMsg({ m: "create_series", p: [cs, "sds_1", "s1", "sds_sym_1", "1", 300, ""] }));
  }

  private handleRawMessage(raw: string): void {
    for (const frame of parseFrames(raw)) {
      if (frame.startsWith("~h~")) {
        try {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(frameMsg(frame));
          }
        } catch {}
        continue;
      }

      try {
        const msg = JSON.parse(frame);
        if (msg.m !== "timescale_update" && msg.m !== "du") continue;
        const cs = msg.p?.[0];
        const sym = typeof cs === "string" ? this.sessionToSymbol.get(cs) : undefined;
        const series = msg.p?.[1]?.sds_1?.s;
        if (!sym || !Array.isArray(series) || series.length === 0) continue;

        const existing = this.barsBySymbol.get(sym) || [];
        const byTime = new Map<number, DerivCandle>();
        for (const c of existing) byTime.set(c.time, c);

        for (const bar of series) {
          const v = bar?.v;
          if (!Array.isArray(v) || v.length < 5) continue;
          const time = Number(v[0]);
          const open = Number(v[1]);
          const high = Number(v[2]);
          const low = Number(v[3]);
          const close = Number(v[4]);
          if (Number.isFinite(time) && Number.isFinite(close) && close > 0) {
            byTime.set(time, {
              time,
              open: Number.isFinite(open) ? open : close,
              high: Number.isFinite(high) ? high : close,
              low: Number.isFinite(low) ? low : close,
              close,
            });
          }
        }

        const merged = Array.from(byTime.values())
          .sort((a, b) => a.time - b.time)
          .slice(-MAX_BARS_PER_SYMBOL);
        this.barsBySymbol.set(sym, merged);
      } catch {
        // ignore non-JSON frames
      }
    }
  }

  async ensureSubscriptions(rawSymbols: string[]): Promise<void> {
    const fxSymbols = rawSymbols
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z]{6}$/.test(s) && !s.endsWith("_OTC"));
    if (fxSymbols.length === 0) return;

    const newlyAdded: string[] = [];
    for (const sym of fxSymbols) {
      if (!this.wantedSymbols.has(sym)) {
        this.wantedSymbols.add(sym);
        newlyAdded.push(sym);
      }
    }

    await this.ensureSocket();
    for (const sym of fxSymbols) {
      this.subscribeSymbolOnSocket(sym);
    }

    // If any newly added symbols have no bars yet, wait briefly (up to 2.5s) for initial snapshot
    const cold = fxSymbols.filter((s) => (this.barsBySymbol.get(s)?.length || 0) < 40);
    if (cold.length > 0 && newlyAdded.length > 0) {
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        if (cold.every((s) => (this.barsBySymbol.get(s)?.length || 0) >= 40)) break;
        await new Promise((r) => setTimeout(r, 120));
      }
    }
  }

  get1mCandles(symbol: string): DerivCandle[] | null {
    const sym = symbol.trim().toUpperCase();
    const bars = this.barsBySymbol.get(sym);
    if (!bars || bars.length < 40) return null;
    return bars;
  }

  getStats() {
    let warmCount = 0;
    for (const bars of Array.from(this.barsBySymbol.values())) {
      if (bars.length >= 40) warmCount += 1;
    }
    return {
      connected: this.connected,
      subscribedCount: this.wantedSymbols.size,
      warmCount,
    };
  }
}

const g = globalThis as unknown as { __liveForexStream?: LiveForexStreamManager };

function getManager(): LiveForexStreamManager {
  if (!g.__liveForexStream) {
    g.__liveForexStream = new LiveForexStreamManager();
  }
  return g.__liveForexStream;
}

export async function ensureLiveForexSubscriptions(symbols: string[]): Promise<void> {
  return getManager().ensureSubscriptions(symbols);
}

export function getLiveForex1mCandles(symbol: string): DerivCandle[] | null {
  return getManager().get1mCandles(symbol);
}

export function getLiveForexStreamStats() {
  return getManager().getStats();
}
