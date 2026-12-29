import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import { getGoldPortalConfig } from "@/lib/goldEngine";
import { getGoldMt5Config, getMt5GoldCandles, getMt5GoldTrades } from "@/lib/goldMt5";
import { getGoldExnessConfig, getExnessGoldCandles, getExnessGoldTrades } from "@/lib/goldExness";
import { evaluateRoundSweepV12 } from "@/lib/goldRoundSweep";
import { evaluateFisherM11 } from "@/lib/goldFisherM11";
import { evaluateJanuaryStrategy } from "@/lib/goldJanuaryStrategy";
import { JANUARY_STRATEGY_TIMEFRAMES } from "@/lib/goldConstants";
import {
  evaluateEliteAlgo13Intraday,
  resampleGoldCandlesFrom1m,
} from "@/lib/goldEliteAlgo13";
import { computeAtrSeries } from "@/lib/goldIndicators";
import {
  applyDoubleTouchBarrierFrontRun,
  computeElite13ClosedTrailSl,
  extractDoubleTouchHtfZones,
} from "@/lib/goldStructureTp";
import type { GoldCandle } from "@/lib/ctrader";

export const dynamic = "force-dynamic";

interface SignalEvent {
  time: number; // epoch seconds when bar CLOSED (entry time)
  strategy: string;
  timeframe: string;
  side: "BUY" | "SELL";
  entryPrice: number;
  sl: number;
  tp: number;
  slDist: number;
  tpDist: number;
  rr: number;
  trail?: boolean;
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;

    const userId = auth.user?.id;
    const { searchParams } = new URL(req.url);
    const daysParam = Math.max(1, Math.min(2, Math.floor(Number(searchParams.get("days") || 1))));
    const feePerOz = Math.max(0, Math.min(2, Number(searchParams.get("fee") ?? 0.13)));
    const count = daysParam === 1 ? 1800 : 2000;

    const [config, mt5Cfg, exnessCfg] = await Promise.all([
      getGoldPortalConfig(userId),
      getGoldMt5Config(userId),
      getGoldExnessConfig(userId),
    ]);

    let brokerSource: "MT5_BROKER" | "EXNESS_BROKER" | null = null;
    let candles1m: GoldCandle[] = [];
    let rawLiveDeals: any[] = [];

    let h1Raw: GoldCandle[] = [];
    let h4Raw: GoldCandle[] = [];

    if (mt5Cfg && mt5Cfg.enabled !== false) {
      brokerSource = "MT5_BROKER";
      [candles1m, rawLiveDeals, h1Raw, h4Raw] = await Promise.all([
        getMt5GoldCandles(mt5Cfg, "1m", count),
        getMt5GoldTrades(mt5Cfg, daysParam + 1).catch(() => []),
        getMt5GoldCandles(mt5Cfg, "1h", 120).catch(() => [] as GoldCandle[]),
        getMt5GoldCandles(mt5Cfg, "4h", 120).catch(() => [] as GoldCandle[]),
      ]);
    } else if (exnessCfg && exnessCfg.enabled !== false) {
      brokerSource = "EXNESS_BROKER";
      [candles1m, rawLiveDeals, h1Raw, h4Raw] = await Promise.all([
        getExnessGoldCandles(exnessCfg, "1m", count),
        getExnessGoldTrades(exnessCfg, daysParam + 1).catch(() => []),
        getExnessGoldCandles(exnessCfg, "1h", 120).catch(() => [] as GoldCandle[]),
        getExnessGoldCandles(exnessCfg, "4h", 120).catch(() => [] as GoldCandle[]),
      ]);
    }

    if (!brokerSource || candles1m.length < 120) {
      return NextResponse.json(
        {
          success: false,
          error:
            !brokerSource
              ? "No connected Axi MT5 or Exness broker found."
              : `Not enough broker 1m candles loaded (${candles1m.length}).`,
        },
        { status: 400 }
      );
    }

    // Normalize 1m & HTF candles sorted ascending, epoch seconds
    const normalizeAsc = (arr: GoldCandle[]) =>
      arr
        .map((c) => ({
          ...c,
          time: c.time > 1e12 ? Math.floor(c.time / 1000) : c.time,
        }))
        .sort((a, b) => a.time - b.time);
    const m1 = normalizeAsc(candles1m);
    const h1Candles = h1Raw.length >= 12 ? normalizeAsc(h1Raw) : resampleGoldCandlesFrom1m(m1, 60);
    const h4Candles = h4Raw.length >= 12 ? normalizeAsc(h4Raw) : resampleGoldCandlesFrom1m(m1, 240);

    // Window start: UTC midnight of today (days=1) or N days ago
    const utcNow = new Date();
    const startMs =
      Date.UTC(utcNow.getUTCFullYear(), utcNow.getUTCMonth(), utcNow.getUTCDate(), 0, 0, 0) -
      (daysParam - 1) * 86_400_000;
    const windowStartSec = Math.floor(startMs / 1000);

    const maxSlCap = Math.max(2.0, Number(config.intradayMaxSlUsd ?? config.maxRiskPerTradeUsd ?? 8.0));
    const cooldownSec = Math.max(0, Number(config.cooldownMinutes ?? 3)) * 60;
    const maxOpen = Math.max(1, Number(config.maxOpenPositions ?? 1));
    const enabledTfs = new Set<string>(config.enabledTimeframes || ["6m", "9m", "11m", "12m"]);
    const enabledStrats = new Set<string>(config.enabledStrategies || []);

    // Collect EVERY confirmed closed-bar signal using the EXACT live evaluators
    const events: SignalEvent[] = [];

    const checkTf = (tf: string, tfMin: number, kind: "RND" | "FISH" | "ELITE") => {
      if (!enabledTfs.has(tf)) return;
      const resampled = resampleGoldCandlesFrom1m(m1, tfMin);
      for (let i = 30; i < resampled.length; i++) {
        const closedBar = resampled[i];
        const entryTime = closedBar.time + tfMin * 60;
        if (entryTime < windowStartSec) continue;
        const slice = resampled.slice(Math.max(0, i - 180), i + 1);

        if (kind === "RND" && enabledStrats.has("ROUND_NUMBER_SWEEP")) {
          const sig = evaluateRoundSweepV12(slice, tf, maxSlCap);
          if (sig) {
            events.push({
              time: entryTime,
              strategy: `ROUND_NUMBER_SWEEP (${tf})`,
              timeframe: tf,
              side: sig.side,
              entryPrice: Number(sig.entryPrice.toFixed(2)),
              sl: Number((sig.side === "BUY" ? sig.entryPrice - sig.slDistance : sig.entryPrice + sig.slDistance).toFixed(2)),
              tp: Number((sig.side === "BUY" ? sig.entryPrice + sig.tpDistance : sig.entryPrice - sig.tpDistance).toFixed(2)),
              slDist: sig.slDistance,
              tpDist: sig.tpDistance,
              rr: sig.rrRatio,
            });
          }
        } else if (kind === "FISH" && enabledStrats.has("FISHER_M11_11M")) {
          const sig = evaluateFisherM11(slice, tf, maxSlCap);
          if (sig) {
            const atrSeries = computeAtrSeries(slice, 14);
            const atr = atrSeries[atrSeries.length - 1]?.value ?? sig.slDistance / 2;
            const barriers = extractDoubleTouchHtfZones({
              side: sig.side,
              entryPrice: sig.entryPrice,
              atr,
              h1Candles,
              h4Candles,
              evalTimeSec: entryTime,
            });
            const tpPlan = applyDoubleTouchBarrierFrontRun({
              side: sig.side,
              entryPrice: sig.entryPrice,
              slDistance: sig.slDistance,
              rawTpDistance: sig.tpDistance,
              barrierDistances: barriers,
            });
            const tpDist = tpPlan.tpDistance;
            const rr = Number((tpDist / Math.max(0.01, sig.slDistance)).toFixed(2));
            events.push({
              time: entryTime,
              strategy: `FISHER_M11 (${tf})`,
              timeframe: tf,
              side: sig.side,
              entryPrice: Number(sig.entryPrice.toFixed(2)),
              sl: Number((sig.side === "BUY" ? sig.entryPrice - sig.slDistance : sig.entryPrice + sig.slDistance).toFixed(2)),
              tp: Number((sig.side === "BUY" ? sig.entryPrice + tpDist : sig.entryPrice - tpDist).toFixed(2)),
              slDist: sig.slDistance,
              tpDist,
              rr,
            });
          }
        } else if (kind === "ELITE" && enabledStrats.has("ELITE_ALGO_13_INTRADAY")) {
          const sig = evaluateEliteAlgo13Intraday(slice, tf, maxSlCap);
          if (sig) {
            events.push({
              time: entryTime,
              strategy: `ELITE_ALGO_13 (${tf})`,
              timeframe: tf,
              side: sig.side,
              entryPrice: Number(sig.entryPrice.toFixed(2)),
              sl: Number((sig.side === "BUY" ? sig.entryPrice - sig.slDistance : sig.entryPrice + sig.slDistance).toFixed(2)),
              tp: Number((sig.side === "BUY" ? sig.entryPrice + sig.tpDistance : sig.entryPrice - sig.tpDistance).toFixed(2)),
              slDist: sig.slDistance,
              tpDist: sig.tpDistance,
              rr: Number((sig.tpDistance / Math.max(0.01, sig.slDistance)).toFixed(2)),
              trail: true,
            });
          }
        }
      }
    };

    checkTf("6m", 6, "RND");
    checkTf("9m", 9, "RND");
    checkTf("11m", 11, "FISH");
    checkTf("12m", 12, "ELITE");

    // January Strategy: same single strategy id over its 7 timeframes (January bars only).
    if (enabledStrats.has("JANUARY_STRATEGY")) {
      for (const tf of JANUARY_STRATEGY_TIMEFRAMES) {
        if (!enabledTfs.has(tf)) continue;
        const tfMin = Number(tf.replace("m", ""));
        if (!Number.isFinite(tfMin) || tfMin <= 0) continue;
        const resampled = resampleGoldCandlesFrom1m(m1, tfMin);
        for (let i = 30; i < resampled.length; i++) {
          const closedBar = resampled[i];
          const entryTime = closedBar.time + tfMin * 60;
          if (entryTime < windowStartSec) continue;
          const slice = resampled.slice(Math.max(0, i - 240), i + 1);
          const sig = evaluateJanuaryStrategy(slice, tf, maxSlCap);
          if (!sig) continue;
          events.push({
            time: entryTime,
            strategy: `JANUARY (${tf})`,
            timeframe: tf,
            side: sig.side,
            entryPrice: Number(sig.entryPrice.toFixed(2)),
            sl: Number((sig.side === "BUY" ? sig.entryPrice - sig.slDistance : sig.entryPrice + sig.slDistance).toFixed(2)),
            tp: Number((sig.side === "BUY" ? sig.entryPrice + sig.tpDistance : sig.entryPrice - sig.tpDistance).toFixed(2)),
            slDist: sig.slDistance,
            tpDist: sig.tpDistance,
            rr: sig.rrRatio,
          });
        }
      }
    }

    events.sort((a, b) => a.time - b.time);

    // Replay exact 1m intra-bar SL/TP execution with live MO + cooldown rules
    const openPositions: SignalEvent[] = [];
    const replayTrades: Array<{
      entryTime: number;
      exitTime: number | null;
      strategy: string;
      side: "BUY" | "SELL";
      entryPrice: number;
      exitPrice: number | null;
      sl: number;
      tp: number;
      outcome: "WIN" | "LOSS" | "OPEN";
      pnlPer01Lot: number;
    }> = [];

    let ei = 0;
    let lastCloseSec = 0;
    let lastOrderSec = 0;

    for (const k of m1) {
      if (k.time < windowStartSec) {
        while (ei < events.length && events[ei].time <= k.time) ei++;
        continue;
      }

      // 1. Resolve open positions against this 1m candle (conservative: SL before TP)
      for (let j = openPositions.length - 1; j >= 0; j--) {
        const p = openPositions[j];
        const hitSl = p.side === "BUY" ? k.low <= p.sl : k.high >= p.sl;
        const hitTp = p.side === "BUY" ? k.high >= p.tp : k.low <= p.tp;
        if (hitSl || hitTp) {
          const ex = hitSl ? p.sl : p.tp;
          const rawPnl = p.side === "BUY" ? ex - p.entryPrice : p.entryPrice - ex;
          const pnl = Number((rawPnl - feePerOz).toFixed(2));
          replayTrades.push({
            entryTime: p.time,
            exitTime: k.time,
            strategy: p.strategy,
            side: p.side,
            entryPrice: p.entryPrice,
            exitPrice: Number(ex.toFixed(2)),
            sl: p.sl,
            tp: p.tp,
            outcome: hitSl ? "LOSS" : "WIN",
            pnlPer01Lot: pnl,
          });
          openPositions.splice(j, 1);
          lastCloseSec = k.time;
        } else if (p.trail) {
          const trailSl = computeElite13ClosedTrailSl({
            side: p.side,
            entryPrice: p.entryPrice,
            origSlDist: p.slDist,
            currentStopLoss: p.sl,
            closedRefPrice: k.close,
          });
          if (trailSl !== null) p.sl = trailSl;
        }
      }

      // 2. Process newly closed signals
      while (ei < events.length && events[ei].time <= k.time) {
        const ev = events[ei++];
        const canEnter =
          openPositions.length < maxOpen &&
          k.time - lastCloseSec >= cooldownSec &&
          k.time - lastOrderSec >= cooldownSec;
        if (canEnter) {
          openPositions.push(ev);
          lastOrderSec = k.time;
        }
      }
    }

    // Mark still-open positions
    const lastPrice = m1[m1.length - 1].close;
    for (const p of openPositions) {
      const floating = p.side === "BUY" ? lastPrice - p.entryPrice : p.entryPrice - lastPrice;
      replayTrades.push({
        entryTime: p.time,
        exitTime: null,
        strategy: p.strategy,
        side: p.side,
        entryPrice: p.entryPrice,
        exitPrice: null,
        sl: p.sl,
        tp: p.tp,
        outcome: "OPEN",
        pnlPer01Lot: Number((floating - feePerOz).toFixed(2)),
      });
    }

    // Normalize live closed deals in the exact same UTC window
    const liveTrades = (rawLiveDeals || [])
      .map((d: any) => {
        const rawExit = Number(d?.exitTime ?? d?.closedAt ?? d?.timestamp ?? d?.time ?? 0);
        const exitSec = rawExit > 1e12 ? Math.floor(rawExit / 1000) : rawExit;
        const rawEntry = Number(d?.entryTime ?? d?.openTime ?? exitSec);
        const entrySec = rawEntry > 1e12 ? Math.floor(rawEntry / 1000) : rawEntry;
        const lots = Math.max(0.01, Number(d?.lots ?? d?.volume ?? 0.01));
        const netPnl = Number(d?.netPnl ?? d?.profit ?? 0);
        const pnlPer01Lot = Number((netPnl / (lots / 0.01)).toFixed(2));
        return {
          positionId: d?.positionId ?? d?.ticket ?? "",
          entryTime: entrySec,
          exitTime: exitSec,
          side: String(d?.side || "").toUpperCase(),
          lots,
          entryPrice: Number(d?.entryPrice ?? d?.price ?? 0),
          exitPrice: Number(d?.exitPrice ?? 0),
          netPnl: Number(netPnl.toFixed(2)),
          pnlPer01Lot,
          outcome: netPnl > 0.5 ? "WIN" : netPnl < -0.5 ? "LOSS" : "BE",
        };
      })
      .filter((d) => d.exitTime >= windowStartSec)
      .sort((a, b) => a.entryTime - b.entryTime);

    const closedBt = replayTrades.filter((t) => t.outcome !== "OPEN");
    const btWins = closedBt.filter((t) => t.outcome === "WIN").length;
    const btLosses = closedBt.filter((t) => t.outcome === "LOSS").length;
    const btNet01 = Number(closedBt.reduce((s, t) => s + t.pnlPer01Lot, 0).toFixed(2));

    const lvWins = liveTrades.filter((t) => t.outcome === "WIN").length;
    const lvLosses = liveTrades.filter((t) => t.outcome === "LOSS").length;
    const lvNetActual = Number(liveTrades.reduce((s, t) => s + t.netPnl, 0).toFixed(2));
    const lvNet01 = Number(liveTrades.reduce((s, t) => s + t.pnlPer01Lot, 0).toFixed(2));

    return NextResponse.json({
      success: true,
      brokerSource,
      candlesLoaded: m1.length,
      windowStartIso: new Date(windowStartSec * 1000).toISOString(),
      oldestCandleIso: new Date(m1[0].time * 1000).toISOString(),
      newestCandleIso: new Date(m1[m1.length - 1].time * 1000).toISOString(),
      configUsed: {
        enabledTimeframes: Array.from(enabledTfs),
        enabledStrategies: Array.from(enabledStrats),
        maxSlCap,
        cooldownMinutes: Number(config.cooldownMinutes ?? 3),
        maxOpenPositions: maxOpen,
        feePerOz,
      },
      summary: {
        backtest: { closed: closedBt.length, wins: btWins, losses: btLosses, netPer01Lot: btNet01 },
        live: { closed: liveTrades.length, wins: lvWins, losses: lvLosses, netActual: lvNetActual, netPer01Lot: lvNet01 },
      },
      replayTrades,
      liveTrades,
    });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message || "Broker-exact replay failed" },
      { status: 500 }
    );
  }
}
