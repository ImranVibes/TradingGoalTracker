import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import {
  computeSignalPnlStats,
  formatTelegramPerformanceReport,
  getGoldTelegramSignalConfig,
  getGoldTelegramSignalState,
  retryFailedTelegramDelivery,
  saveGoldTelegramSignalConfig,
  saveGoldTelegramSignalState,
  sendChannelTelegramPhoto,
  sendChannelTelegramRaw,
  verifyTelegramChannelPermissions,
} from "@/lib/goldSignalTelegram";
import { renderSummaryWrapCardPng } from "@/lib/goldSignalChartCard";

export const dynamic = "force-dynamic";

function buildPeriodRange(period: string, fromDate?: string, toDate?: string) {
  const now = Date.now();
  const utc = new Date(now);
  if (period === "daily") {
    const start = Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 0, 0, 0);
    return { label: `Daily (${utc.toISOString().slice(0, 10)})`, title: "DAILY PERFORMANCE REPORT", fromMs: start, toMs: now };
  }
  if (period === "weekly") {
    const start = now - 7 * 24 * 60 * 60 * 1000;
    return { label: "Weekly (Last 7 Days)", title: "WEEKLY PERFORMANCE REPORT", fromMs: start, toMs: now };
  }
  if (period === "monthly") {
    const start = Date.UTC(utc.getUTCFullYear(), utc.getUTCMonth(), 1, 0, 0, 0);
    return { label: `Monthly (${utc.toISOString().slice(0, 7)})`, title: "MONTHLY PERFORMANCE REPORT", fromMs: start, toMs: now };
  }
  const parsedFrom = fromDate ? Date.parse(`${fromDate}T00:00:00Z`) : undefined;
  const parsedTo = toDate ? Date.parse(`${toDate}T23:59:59Z`) : undefined;
  const label = `${fromDate || "Start"} → ${toDate || "Now"}`;
  return {
    label,
    title: `PERFORMANCE REPORT (${label})`,
    fromMs: Number.isFinite(parsedFrom) ? parsedFrom : undefined,
    toMs: Number.isFinite(parsedTo) ? parsedTo : undefined,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || "daily";
    const fromDate = searchParams.get("from") || undefined;
    const toDate = searchParams.get("to") || undefined;

    const [config, state] = await Promise.all([
      getGoldTelegramSignalConfig(),
      getGoldTelegramSignalState(),
    ]);

    const range = buildPeriodRange(period, fromDate, toDate);
    const stats = computeSignalPnlStats(
      state.completedSignals,
      range.label,
      range.fromMs,
      range.toMs
    );
    const formattedReport = formatTelegramPerformanceReport(range.title, stats, {
      initialBalanceUsd: config.initialBalanceUsd,
      currentBalanceUsd: state.currentBalanceUsd,
      showBalance: config.showBalanceInReports,
    });

    const totalNetUsd = Number((state.currentBalanceUsd - config.initialBalanceUsd).toFixed(2));
    const totalGrowthPct =
      config.initialBalanceUsd > 0
        ? Number(((totalNetUsd / config.initialBalanceUsd) * 100).toFixed(2))
        : 0;

    return NextResponse.json({
      success: true,
      config,
      activeSignals: state.activeSignals,
      completedSignals: state.completedSignals.slice(0, 100),
      failedDeliveries: state.failedDeliveries,
      dailyPublishedCount: state.dailyPublishedCount,
      accountGrowth: {
        initialBalanceUsd: config.initialBalanceUsd,
        currentBalanceUsd: state.currentBalanceUsd,
        peakBalanceUsd: state.peakBalanceUsd,
        totalNetUsd,
        totalGrowthPct,
        lastMilestonePct: state.lastMilestonePct,
      },
      stats,
      formattedReport,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load Telegram signal settings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "save_config") {
      const next = await saveGoldTelegramSignalConfig(body?.config || {});
      return NextResponse.json({ success: true, config: next });
    }

    if (action === "test_connection") {
      const cfg = await getGoldTelegramSignalConfig();
      const targetChannel = String(body?.channelId || cfg.channelId);
      const check = await verifyTelegramChannelPermissions(targetChannel);
      return NextResponse.json({ success: check.ok, ...check });
    }

    if (action === "send_test") {
      const cfg = await getGoldTelegramSignalConfig();
      const targetChannel = String(body?.channelId || cfg.channelId);
      const text =
        String(body?.text || "").trim() ||
        "✅ Test Message: XAUUSD Telegram Signal Bot is connected and ready.";
      const res = await sendChannelTelegramRaw({ channelId: targetChannel, text });
      return NextResponse.json({ success: res.ok, ...res });
    }

    if (action === "send_custom") {
      const cfg = await getGoldTelegramSignalConfig();
      const targetChannel = String(body?.channelId || cfg.channelId);
      const text = String(body?.text || "").trim();
      if (!text) {
        return NextResponse.json({ success: false, error: "Message text is required" }, { status: 400 });
      }
      const res = await sendChannelTelegramRaw({ channelId: targetChannel, text });
      if (!res.ok) {
        const state = await getGoldTelegramSignalState();
        state.failedDeliveries.unshift({
          id: `tgf_${Date.now()}`,
          channelId: targetChannel,
          text,
          error: res.error || "Send failed",
          createdAt: Date.now(),
          attempts: 1,
        });
        await saveGoldTelegramSignalState(state);
      }
      return NextResponse.json({ success: res.ok, ...res });
    }

    if (action === "reset_balance" || action === "reset_all") {
      const nextInitial = Math.max(10, Number(body?.initialBalanceUsd || 1000));
      const clearHistory = action === "reset_all" || Boolean(body?.clearHistory);
      const nextCfg = await saveGoldTelegramSignalConfig({ initialBalanceUsd: nextInitial });
      const state = await getGoldTelegramSignalState();
      state.currentBalanceUsd = nextInitial;
      state.peakBalanceUsd = nextInitial;
      state.lastMilestonePct = 0;
      state.lastPublishedAt = 0;
      state.dailyPublishedCount = 0;
      if (clearHistory) {
        state.activeSignals = [];
        state.completedSignals = [];
        state.shadowSignals = [];
        state.failedDeliveries = [];
      }
      await saveGoldTelegramSignalState(state);
      return NextResponse.json({
        success: true,
        clearedHistory: clearHistory,
        config: nextCfg,
        accountGrowth: {
          initialBalanceUsd: nextInitial,
          currentBalanceUsd: nextInitial,
          peakBalanceUsd: nextInitial,
          totalNetUsd: 0,
          totalGrowthPct: 0,
          lastMilestonePct: 0,
        },
      });
    }

    if (action === "send_report") {
      const cfg = await getGoldTelegramSignalConfig();
      const state = await getGoldTelegramSignalState();
      const period = String(body?.period || "daily");
      const range = buildPeriodRange(period, body?.fromDate, body?.toDate);
      const stats = computeSignalPnlStats(
        state.completedSignals,
        range.label,
        range.fromMs,
        range.toMs
      );
      const text = formatTelegramPerformanceReport(range.title, stats, {
        initialBalanceUsd: cfg.initialBalanceUsd,
        currentBalanceUsd: state.currentBalanceUsd,
        showBalance: cfg.showBalanceInReports,
      });
      let res: { ok: boolean; messageId: number | null; error?: string };
      if (cfg.autoWrapCardEnabled || body?.withCard) {
        const png = renderSummaryWrapCardPng({
          title: range.title,
          stats,
          initialBalanceUsd: cfg.showBalanceInReports ? cfg.initialBalanceUsd : undefined,
          currentBalanceUsd: cfg.showBalanceInReports ? state.currentBalanceUsd : undefined,
        });
        res = await sendChannelTelegramPhoto({
          channelId: cfg.channelId,
          pngBuffer: png,
          caption: text,
          filename: `xauusd-${period}-wrap.png`,
        });
        if (!res.ok) {
          res = await sendChannelTelegramRaw({ channelId: cfg.channelId, text });
        }
      } else {
        res = await sendChannelTelegramRaw({ channelId: cfg.channelId, text });
      }
      return NextResponse.json({ success: res.ok, ...res, stats, formattedReport: text });
    }

    if (action === "retry_failed") {
      const id = String(body?.id || "");
      const res = await retryFailedTelegramDelivery(id);
      return NextResponse.json({ success: res.ok, ...res });
    }

    if (action === "cancel_signal") {
      const id = String(body?.id || "");
      const cfg = await getGoldTelegramSignalConfig();
      const state = await getGoldTelegramSignalState();
      const idx = state.activeSignals.findIndex((s) => s.id === id);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: "Signal not found" }, { status: 404 });
      }
      const [sig] = state.activeSignals.splice(idx, 1);
      sig.status = "CANCELLED";
      sig.outcome = "NONE";
      sig.closedAt = Date.now();
      state.completedSignals.unshift(sig);
      await saveGoldTelegramSignalState(state);
      if (cfg.autoUpdatesEnabled) {
        await sendChannelTelegramRaw({
          channelId: cfg.channelId,
          text: `🚫 Signal Cancelled: ${sig.side} setup (${sig.entryLow.toFixed(2)}–${sig.entryHigh.toFixed(2)}) manually closed.`,
          replyToMessageId: sig.telegramMessageId,
        });
      }
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Telegram signal API error" },
      { status: 500 }
    );
  }
}
