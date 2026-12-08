import { getAllSettingValues, getSettingValue, setSettingValue } from "./db";
import { listUsers } from "./users";
import {
  DEFAULT_BINARY_TELEGRAM_BOT_TOKEN,
  DEFAULT_BINARY_TELEGRAM_CHAT_ID,
  sendBinaryTelegramMessage,
  sendTelegramDocument,
} from "./binaryTelegram";

const LAST_BACKUP_KEY = "platform_backup_last_v1";

function telegramCredentials(): { token: string; chatId: string } {
  return {
    token:
      (process.env.BACKUP_TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || DEFAULT_BINARY_TELEGRAM_BOT_TOKEN).trim(),
    chatId:
      (process.env.BACKUP_TELEGRAM_CHAT_ID || process.env.TELEGRAM_CHAT_ID || DEFAULT_BINARY_TELEGRAM_CHAT_ID).trim(),
  };
}

function backupHourUtc(): number {
  const raw = Number(process.env.BACKUP_HOUR_UTC ?? 2);
  return Number.isFinite(raw) ? Math.min(Math.max(Math.floor(raw), 0), 23) : 2;
}

export interface BackupResult {
  ok: boolean;
  filename?: string;
  bytes?: number;
  users?: number;
  error?: string;
}

/**
 * Serializes accounts (with salted password hashes so the backup is restorable),
 * every platform setting — which includes each tenant's binary config, engine state
 * and demo account — and the referral/audit metadata.
 */
export async function buildBackupPayload(): Promise<{ filename: string; content: string }> {
  const [users, settingsRaw] = await Promise.all([listUsers(), getAllSettingValues()]);
  // Candle caches and scanner snapshots are rebuildable from Deriv and made the daily
  // file ~12 MB. Keep the durable state (accounts, trades, config) and drop those.
  const settings: Record<string, any> = {};
  for (const [key, value] of Object.entries(settingsRaw)) {
    if (key.startsWith("binary_engine_state_v2") && value && typeof value === "object") {
      settings[key] = {
        ...(value as Record<string, any>),
        lastCandlesByKey: {},
        radarOpportunities: [],
      };
    } else {
      settings[key] = value;
    }
  }
  const snapshot = {
    app: "TradingSetup / binary.vibetools.digital",
    version: 1,
    generatedAt: new Date().toISOString(),
    users,
    settings,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return {
    filename: `trading-platform-backup-${stamp}.json`,
    content: JSON.stringify(snapshot, null, 2),
  };
}

export async function runDailyBackup(trigger: string = "schedule"): Promise<BackupResult> {
  const { token, chatId } = telegramCredentials();
  if (!token || !chatId) {
    return { ok: false, error: "Telegram bot token or chat ID is not configured." };
  }

  try {
    const { filename, content } = await buildBackupPayload();
    const bytes = Buffer.byteLength(content, "utf8");
    const userCount = Object.keys(JSON.parse(content).users || {}).length;

    const sent = await sendTelegramDocument(
      token,
      chatId,
      filename,
      content,
      `🗄️ <b>Daily platform backup</b>\n` +
        `Trigger: ${trigger}\n` +
        `Accounts: ${userCount}\n` +
        `Size: ${(bytes / 1024).toFixed(1)} KB\n` +
        `Time: ${new Date().toISOString()}`
    );

    if (!sent.ok) {
      await setSettingValue(LAST_BACKUP_KEY, {
        at: new Date().toISOString(),
        ok: false,
        error: sent.error,
      });
      return { ok: false, error: sent.error || "Telegram upload failed" };
    }

    await setSettingValue(LAST_BACKUP_KEY, {
      at: new Date().toISOString(),
      ok: true,
      filename,
      bytes,
      trigger,
    });
    return { ok: true, filename, bytes, users: userCount };
  } catch (err: any) {
    const message = err?.message || "Backup failed";
    await sendBinaryTelegramMessage(token, chatId, `🚨 <b>Backup failed</b>\n<code>${message}</code>`);
    await setSettingValue(LAST_BACKUP_KEY, { at: new Date().toISOString(), ok: false, error: message });
    return { ok: false, error: message };
  }
}

export async function getLastBackup(): Promise<any> {
  return getSettingValue(LAST_BACKUP_KEY);
}

/** Sends a platform-level error to the same Telegram channel (deduplicated). */
const lastErrorSent = new Map<string, number>();
export async function reportPlatformError(source: string, message: string): Promise<void> {
  const { token, chatId } = telegramCredentials();
  if (!token || !chatId) return;
  const key = `${source}:${message}`;
  const now = Date.now();
  if (now - (lastErrorSent.get(key) || 0) < 60_000) return;
  lastErrorSent.set(key, now);
  await sendBinaryTelegramMessage(
    token,
    chatId,
    `🚨 <b>PLATFORM ERROR</b>\n<b>Source:</b> ${source}\n<code>${String(message)
      .replace(/</g, "&lt;")
      .slice(0, 900)}</code>\n${new Date().toISOString()}`
  );
}

const g = globalThis as unknown as { __backupSchedulerStarted?: boolean };

/** In-process daily scheduler; a Coolify cron can also call /api/cron/backup. */
export function startBackupScheduler(): void {
  if (g.__backupSchedulerStarted) return;
  g.__backupSchedulerStarted = true;

  const tick = async () => {
    try {
      const now = new Date();
      if (now.getUTCHours() !== backupHourUtc()) return;
      const today = now.toISOString().slice(0, 10);
      const last = await getSettingValue<any>(LAST_BACKUP_KEY);
      if (last?.at && String(last.at).slice(0, 10) === today) return;
      const res = await runDailyBackup("schedule");
      if (!res.ok) await reportPlatformError("daily-backup", res.error || "unknown error");
    } catch (err: any) {
      await reportPlatformError("backup-scheduler", err?.message || "scheduler failure");
    }
  };

  setInterval(tick, 30 * 60_000);
  void tick();
}
