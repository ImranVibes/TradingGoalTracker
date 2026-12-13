export const DEFAULT_BINARY_TELEGRAM_BOT_TOKEN =
  "9237068413:AAGHWt6Zy9feehrp_PsqXoXvKrySWx_MlDY";
export const DEFAULT_BINARY_TELEGRAM_CHAT_ID = "-1003739531217";

// Deduplicate identical error alerts within 30s so Telegram isn't spammed
const recentErrorSentAt = new Map<string, number>();

export async function sendBinaryTelegramMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const token = (botToken || "").trim();
  const chat = (chatId || "").trim();
  if (!token || !chat) {
    return { ok: false, error: "Telegram bot token or chat ID missing" };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chat,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Telegram network error" };
  }
}

export async function sendTelegramDocument(
  botToken: string,
  chatId: string,
  filename: string,
  content: string,
  caption: string
): Promise<{ ok: boolean; error?: string }> {
  const token = (botToken || "").trim();
  const chat = (chatId || "").trim();
  if (!token || !chat) {
    return { ok: false, error: "Telegram bot token or chat ID missing" };
  }
  try {
    const form = new FormData();
    form.append("chat_id", chat);
    form.append("caption", caption.slice(0, 1024));
    form.append("parse_mode", "HTML");
    form.append("document", new Blob([content], { type: "application/json" }), filename);
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendDocument`, {
      method: "POST",
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.description || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Telegram upload error" };
  }
}

export async function notifyBinaryError(
  botToken: string,
  chatId: string,
  enabled: boolean,
  source: string,
  errorMessage: string
): Promise<void> {
  if (!enabled) return;
  const key = `${source}:${errorMessage}`;
  const now = Date.now();
  const last = recentErrorSentAt.get(key) || 0;
  if (now - last < 30_000) return;
  recentErrorSentAt.set(key, now);

  const safeSrc = source.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const safeErr = errorMessage.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const msg =
    `🚨 <b>BINARY AI ERROR ALERT</b>\n` +
    `<b>Source:</b> ${safeSrc}\n` +
    `<b>Error:</b> <code>${safeErr}</code>\n` +
    `<b>Time:</b> ${new Date().toISOString()}`;

  await sendBinaryTelegramMessage(botToken, chatId, msg);
}

/**
 * Per-member trade channel: entries, settlements and risk pauses go to the member's own
 * chat, while the platform channel stays reserved for errors and backups.
 */
export async function notifyUserTradeEvent(
  botToken: string,
  chatId: string,
  enabled: boolean,
  title: string,
  lines: string[]
): Promise<void> {
  if (!enabled || !botToken || !chatId) return;
  // A desk that never configured its own bot still points at the platform channel.
  // Trading events belong to the member, so the platform chat stays error/backup only.
  const usesPlatformChannel =
    botToken.trim() === DEFAULT_BINARY_TELEGRAM_BOT_TOKEN &&
    chatId.trim() === DEFAULT_BINARY_TELEGRAM_CHAT_ID;
  if (usesPlatformChannel) return;
  const esc = (v: string) => String(v).replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const msg =
    `${title}\n` +
    lines.map((l) => esc(l)).join("\n") +
    `\n<b>Time:</b> ${new Date().toISOString()}`;
  await sendBinaryTelegramMessage(botToken, chatId, msg);
}

/**
 * Sends Pocket Option platform error alerts to the configured Telegram bot/group
 * (falling back to the same platform bot token & group ID used by Gold trading).
 */
export async function notifyPocketOptionError(
  source: string,
  errorMessage: string,
  botTokenOverride?: string,
  chatIdOverride?: string
): Promise<void> {
  const token = (
    botTokenOverride ||
    process.env.TELEGRAM_BOT_TOKEN ||
    DEFAULT_BINARY_TELEGRAM_BOT_TOKEN
  ).trim();
  const chatId = (
    chatIdOverride ||
    process.env.TELEGRAM_CHAT_ID ||
    DEFAULT_BINARY_TELEGRAM_CHAT_ID
  ).trim();
  await notifyBinaryError(
    token,
    chatId,
    true,
    `Pocket Option binary platform error detected — ${source}`,
    errorMessage
  );
}
