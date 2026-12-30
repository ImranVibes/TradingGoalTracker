// Server-side Telegram trade notification helper for Gold Trading Portal

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function fmtNum(value: unknown, digits = 2): string {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(digits) : (0).toFixed(digits);
}

export async function sendGoldTelegramMessage(htmlText: string): Promise<boolean> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) return false;

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (res.ok) return true;
      const rawText = await res.text().catch(() => "");
      let retryAfterSec = 0;
      try {
        const parsed = JSON.parse(rawText);
        retryAfterSec = Number(parsed?.parameters?.retry_after || 0);
      } catch {
        // ignore non-JSON body
      }
      const isRetryable = res.status === 429 || res.status >= 500;
      if (isRetryable && attempt < maxAttempts) {
        const delayMs = retryAfterSec > 0 ? Math.min(10_000, retryAfterSec * 1000) : 500 * attempt * attempt;
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      console.warn(`[goldTelegram] sendMessage failed HTTP ${res.status}: ${rawText.slice(0, 200)}`);
      return false;
    } catch (err) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 500 * attempt * attempt));
        continue;
      }
      console.warn(`[goldTelegram] sendMessage network error: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
  return false;
}

const recentErrorSent = new Map<string, number>();

export async function notifyGoldError(params: {
  accountMode: string;
  action: string;
  error: string;
  details?: string;
}) {
  // One bridge restart used to page three times with three different wordings of the same
  // outage (socket reset, login timeout, socket reset again). Collapse by cause, not by text.
  const raw = String(params.error || "");
  const cause =
    /UND_ERR_SOCKET|fetch failed|ECONNREFUSED|socket/i.test(raw)
      ? "bridge-socket"
      : /timed out|timeout|did not finish starting/i.test(raw)
        ? "bridge-timeout"
        : raw.slice(0, 80);
  const key = `${params.accountMode}:${params.action}:${cause}`;
  const last = recentErrorSent.get(key) || 0;
  // An MT5 outage can persist on a shared host; alert once per 6h instead of spamming every 20m.
  const cooldown = cause.startsWith("bridge-") ? 6 * 60 * 60 * 1000 : 15 * 60 * 1000;
  if (Date.now() - last < cooldown) return false;
  if (recentErrorSent.size > 500) recentErrorSent.clear();
  recentErrorSent.set(key, Date.now());

  const msg = [
    `🚨 <b>GOLD BOT ERROR ALERT</b> • <i>${escapeHtml(params.accountMode)}</i>`,
    `⚙️ <b>Action:</b> ${escapeHtml(params.action)}`,
    `❌ <b>Error:</b> <code>${escapeHtml(params.error)}</code>`,
    params.details ? `📝 <b>Details:</b> ${escapeHtml(params.details)}` : "",
    `🕒 <b>Time:</b> ${new Date().toISOString().slice(11, 19)} UTC`,
  ]
    .filter(Boolean)
    .join("\n");

  return sendGoldTelegramMessage(msg);
}

export async function notifyGoldTradeOpened(params: {
  accountMode: string; // e.g. "Local Demo" | "Exness Demo" | "Exness Live" | "MT5 Bridge"
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  stopLoss?: number;
  takeProfit?: number;
  tp1?: number;
  tp3?: number;
  strategy: string;
  balance: number;
  equity: number;
  riskUsd?: number;
  riskPct?: number;
}) {
  const isBuy = params.side === "BUY";
  const icon = isBuy ? "🟢" : "🔴";
  const dirLabel = isBuy ? "LONG" : "SHORT";
  const entry = Number(params.entryPrice) || 0;
  const lots = Number(params.lots) || 0.01;
  const sl = Number(params.stopLoss);
  const tp = Number(params.takeProfit);
  const hasSl = Number.isFinite(sl) && sl > 0 && entry > 0;
  const hasTp = Number.isFinite(tp) && tp > 0 && entry > 0;
  const slPips = hasSl ? Math.round(Math.abs(entry - sl) / 0.1) : 0;
  const tpPips = hasTp ? Math.round(Math.abs(tp - entry) / 0.1) : 0;
  const slUsd = hasSl ? Math.abs(entry - sl) * 100 * lots : 0;
  const tpUsd = hasTp ? Math.abs(tp - entry) * 100 * lots : 0;

  const slLine = hasSl ? `🛑 <b>SL:</b> $${fmtNum(sl)} (-${slPips} pips | -$${fmtNum(slUsd)})` : `🛑 <b>SL:</b> None`;
  const tpLine = hasTp ? `🎯 <b>TP:</b> $${fmtNum(tp)} (+${tpPips} pips | +$${fmtNum(tpUsd)})` : `🎯 <b>TP:</b> None`;

  const msg = [
    `${icon} <b>${dirLabel} XAUUSD @ $${fmtNum(entry)}</b>`,
    `📌 ${escapeHtml(params.strategy)} · ${fmtNum(lots)} lot`,
    slLine,
    tpLine,
    `💰 <b>Balance:</b> $${fmtNum(params.balance)}`,
  ].join("\n");

  return sendGoldTelegramMessage(msg);
}

export async function notifyGoldTradeClosed(params: {
  accountMode: string;
  side: "BUY" | "SELL";
  lots: number;
  entryPrice: number;
  exitPrice: number;
  netPnl: number;
  roiPct: number;
  balance: number;
  equity: number;
  strategy: string;
  exitReason: string;
}) {
  const safePnl = Number.isFinite(Number(params.netPnl)) ? Number(params.netPnl) : 0;
  const win = safePnl >= 0;
  const icon = win ? "✅" : "❌";
  const label = win ? "WON" : "LOST";
  const sign = win ? "+" : "";
  const dirLabel = params.side === "BUY" ? "LONG" : "SHORT";
  const rawMove = params.side === "BUY"
    ? Number(params.exitPrice) - Number(params.entryPrice)
    : Number(params.entryPrice) - Number(params.exitPrice);
  const pips = Number((rawMove / 0.1).toFixed(1));
  const pipSign = pips >= 0 ? "+" : "";

  const msg = [
    `${icon} <b>${label} • ${dirLabel} XAUUSD</b>`,
    `📊 $${fmtNum(params.entryPrice)} → $${fmtNum(params.exitPrice)}`,
    `📏 <b>Pips:</b> ${pipSign}${pips.toFixed(1)} pips | <b>PnL:</b> ${sign}$${fmtNum(safePnl)}`,
    `💰 <b>Balance:</b> $${fmtNum(params.balance)}`,
  ].join("\n");

  return sendGoldTelegramMessage(msg);
}
