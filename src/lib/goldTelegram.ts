// Server-side Telegram trade notification helper for Gold Trading Portal

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function sendGoldTelegramMessage(htmlText: string): Promise<boolean> {
  const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || "").trim();
  if (!token || !chatId) return false;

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
    });
    return res.ok;
  } catch {
    return false;
  }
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
  accountMode: string; // e.g. "Local Demo" | "cTrader Demo" | "cTrader Live"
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
  const slText = params.stopLoss ? `$${params.stopLoss.toFixed(2)}` : "None";
  const tpText = params.takeProfit ? `$${params.takeProfit.toFixed(2)}` : "None";
  const extraTp =
    params.tp1 && params.tp3
      ? ` (TP1 $${params.tp1.toFixed(2)} | TP3 $${params.tp3.toFixed(2)})`
      : "";
  const riskLine =
    params.riskUsd !== undefined
      ? `\n⚠️ <b>Risk:</b> $${params.riskUsd.toFixed(2)}${params.riskPct !== undefined ? ` (${params.riskPct.toFixed(2)}%)` : ""}`
      : "";

  const msg = [
    `${icon} <b>XAUUSD ${params.side} OPENED</b> • <i>${escapeHtml(params.accountMode)}</i>`,
    `📌 <b>Strategy:</b> ${escapeHtml(params.strategy)}`,
    `📊 <b>Size:</b> ${params.lots.toFixed(2)} lots @ <b>$${params.entryPrice.toFixed(2)}</b>`,
    `🛑 <b>SL:</b> ${slText} | 🎯 <b>TP:</b> ${tpText}${extraTp}${riskLine}`,
    `💰 <b>Balance:</b> $${params.balance.toFixed(2)} | <b>Equity:</b> $${params.equity.toFixed(2)}`,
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
  const win = params.netPnl >= 0;
  const icon = win ? "✅" : "❌";
  const sign = win ? "+" : "";

  const msg = [
    `${icon} <b>XAUUSD ${params.side} CLOSED</b> • <i>${escapeHtml(params.accountMode)}</i>`,
    `📌 <b>Strategy:</b> ${escapeHtml(params.strategy)} (${escapeHtml(params.exitReason)})`,
    `📊 <b>${params.lots.toFixed(2)} lots:</b> $${params.entryPrice.toFixed(2)} → $${params.exitPrice.toFixed(2)}`,
    `💵 <b>Net PnL:</b> ${sign}$${params.netPnl.toFixed(2)} (<b>ROI ${sign}${params.roiPct.toFixed(2)}%</b>)`,
    `💰 <b>New Balance:</b> $${params.balance.toFixed(2)} | <b>Equity:</b> $${params.equity.toFixed(2)}`,
  ].join("\n");

  return sendGoldTelegramMessage(msg);
}
