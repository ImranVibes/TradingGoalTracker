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
  // An MT5 restart genuinely takes minutes, so an outage must stay quiet for a while.
  const cooldown = cause.startsWith("bridge-") ? 20 * 60 * 1000 : 5 * 60 * 1000;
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
  const icon = params.side === "BUY" ? "🟢" : "🔴";
  const slText = Number.isFinite(Number(params.stopLoss)) && Number(params.stopLoss) > 0 ? `$${fmtNum(params.stopLoss)}` : "None";
  const tpText = Number.isFinite(Number(params.takeProfit)) && Number(params.takeProfit) > 0 ? `$${fmtNum(params.takeProfit)}` : "None";
  const extraTp =
    Number.isFinite(Number(params.tp1)) && Number(params.tp1) > 0 && Number.isFinite(Number(params.tp3)) && Number(params.tp3) > 0
      ? ` (TP1 $${fmtNum(params.tp1)} | TP3 $${fmtNum(params.tp3)})`
      : "";
  const riskLine =
    params.riskUsd !== undefined && Number.isFinite(Number(params.riskUsd))
      ? `\n⚠️ <b>Risk:</b> $${fmtNum(params.riskUsd)}${params.riskPct !== undefined && Number.isFinite(Number(params.riskPct)) ? ` (${fmtNum(params.riskPct)}%)` : ""}`
      : "";

  const msg = [
    `${icon} <b>XAUUSD ${params.side} OPENED</b> • <i>${escapeHtml(params.accountMode)}</i>`,
    `📌 <b>Strategy:</b> ${escapeHtml(params.strategy)}`,
    `📊 <b>Size:</b> ${fmtNum(params.lots)} lots @ <b>$${fmtNum(params.entryPrice)}</b>`,
    `🛑 <b>SL:</b> ${slText} | 🎯 <b>TP:</b> ${tpText}${extraTp}${riskLine}`,
    `💰 <b>Balance:</b> $${fmtNum(params.balance)} | <b>Equity:</b> $${fmtNum(params.equity)}`,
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
  const safeRoi = Number.isFinite(Number(params.roiPct)) ? Number(params.roiPct) : 0;
  const win = safePnl >= 0;
  const icon = win ? "✅" : "❌";
  const sign = win ? "+" : "";

  const msg = [
    `${icon} <b>XAUUSD ${params.side} CLOSED</b> • <i>${escapeHtml(params.accountMode)}</i>`,
    `📌 <b>Strategy:</b> ${escapeHtml(params.strategy)} (${escapeHtml(params.exitReason)})`,
    `📊 <b>${fmtNum(params.lots)} lots:</b> $${fmtNum(params.entryPrice)} → $${fmtNum(params.exitPrice)}`,
    `💵 <b>Net PnL:</b> ${sign}$${fmtNum(safePnl)} (<b>ROI ${sign}${fmtNum(safeRoi)}%</b>)`,
    `💰 <b>New Balance:</b> $${fmtNum(params.balance)} | <b>Equity:</b> $${fmtNum(params.equity)}`,
  ].join("\n");

  return sendGoldTelegramMessage(msg);
}
