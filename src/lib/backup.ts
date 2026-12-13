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

export type BackupMode = "full" | "delta";

export interface BackupResult {
  ok: boolean;
  filename?: string;
  bytes?: number;
  users?: number;
  mode?: BackupMode;
  error?: string;
}

const DELTA_TRADE_WINDOW_MS = 7 * 24 * 60 * 60_000;

/**
 * Serializes accounts (with salted password hashes so the backup is restorable),
 * every platform setting — which includes each tenant's binary config, engine state
 * and demo account — and the referral/audit metadata.
 *
 * A full snapshot is written weekly. The daily file is a delta: the same structure, but
 * settled trades older than a week are dropped, so a week of dailies plus the weekly
 * full is a complete restore without seven near-identical 4 MB files.
 */
export async function buildBackupPayload(
  mode: BackupMode = "full"
): Promise<{ filename: string; content: string; mode: BackupMode }> {
  const [users, settingsRaw] = await Promise.all([listUsers(), getAllSettingValues()]);
  // Candle caches and scanner snapshots are rebuildable from Deriv and made the daily
  // file ~12 MB. Keep the durable state (accounts, trades, config) and drop those.
  const cutoff = Date.now() - DELTA_TRADE_WINDOW_MS;
  const settings: Record<string, any> = {};
  for (const [key, value] of Object.entries(settingsRaw)) {
    if (key.startsWith("binary_engine_state_v2") && value && typeof value === "object") {
      const st = value as Record<string, any>;
      const trim = (list: any) =>
        Array.isArray(list)
          ? mode === "delta"
            ? list.filter((t: any) => Number(t?.settledTime || 0) >= cutoff)
            : list
          : list;
      settings[key] = {
        ...st,
        lastCandlesByKey: {},
        radarOpportunities: [],
        derivDemoClosedTrades: trim(st.derivDemoClosedTrades),
        derivRealClosedTrades: trim(st.derivRealClosedTrades),
      };
    } else if (key === "gold_portal_state_v1" && value && typeof value === "object") {
      const gst = value as Record<string, any>;
      settings[key] = {
        ...gst,
        signals: Array.isArray(gst.signals) ? gst.signals.slice(0, 40) : gst.signals,
        auditLog: Array.isArray(gst.auditLog) ? gst.auditLog.slice(0, 60) : gst.auditLog,
      };
    } else {
      settings[key] = value;
    }
  }
  const snapshot = {
    app: "TradingSetup / binary.vibetools.digital",
    version: 1,
    mode,
    generatedAt: new Date().toISOString(),
    users,
    settings,
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return {
    filename: `trading-platform-${mode}-${stamp}.json`,
    content: JSON.stringify(snapshot, null, 2),
    mode,
  };
}

/** Sunday is the weekly full snapshot; every other day writes the delta. */
export function backupModeForNow(now = new Date()): BackupMode {
  return now.getUTCDay() === 0 ? "full" : "delta";
}

export async function restoreBackupPayload(rawJson: string): Promise<{
  ok: boolean;
  restoredKeys: number;
  error?: string;
}> {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || !parsed.settings || typeof parsed.settings !== "object") {
      return { ok: false, restoredKeys: 0, error: "Invalid backup payload: missing settings" };
    }
    let count = 0;
    for (const [k, v] of Object.entries(parsed.settings)) {
      await setSettingValue(k, v);
      count++;
    }
    return { ok: true, restoredKeys: count };
  } catch (err: any) {
    return { ok: false, restoredKeys: 0, error: err?.message || "Restore failed" };
  }
}

export async function runDailyBackup(
  trigger: string = "schedule",
  requestedMode?: BackupMode
): Promise<BackupResult> {
  const { token, chatId } = telegramCredentials();
  if (!token || !chatId) {
    return { ok: false, error: "Telegram bot token or chat ID is not configured." };
  }

  try {
    const mode: BackupMode = requestedMode || backupModeForNow();
    const { filename, content } = await buildBackupPayload(mode);
    const bytes = Buffer.byteLength(content, "utf8");
    const parsedContent = JSON.parse(content);
    const userCount = Array.isArray(parsedContent?.users) ? parsedContent.users.length : 0;

    const sent = await sendTelegramDocument(
      token,
      chatId,
      filename,
      content,
      `🗄️ <b>${mode === "full" ? "Weekly full" : "Daily delta"} platform backup</b>\n` +
        `Trigger: ${trigger}\n` +
        `Mode: ${mode}${mode === "delta" ? " (settled trades from the last 7 days)" : ""}\n` +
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

    const previous = await getSettingValue<any>(LAST_BACKUP_KEY);
    await setSettingValue(LAST_BACKUP_KEY, {
      at: new Date().toISOString(),
      ok: true,
      filename,
      bytes,
      trigger,
      mode,
      lastFullAt: mode === "full" ? new Date().toISOString() : previous?.lastFullAt || null,
    });
    return { ok: true, filename, bytes, users: userCount, mode };
  } catch (err: any) {
    const message = err?.message || "Backup failed";
    await sendBinaryTelegramMessage(token, chatId, `🚨 <b>Backup failed</b>\n<code>${message}</code>`).catch(() => {});
    await setSettingValue(LAST_BACKUP_KEY, { at: new Date().toISOString(), ok: false, error: message }).catch(() => {});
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
  if (lastErrorSent.size > 500) lastErrorSent.clear();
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
      if (last?.ok === true && last?.at && String(last.at).slice(0, 10) === today) return;
      const res = await runDailyBackup("schedule", backupModeForNow(now));
      if (!res.ok) await reportPlatformError("daily-backup", res.error || "unknown error");
    } catch (err: any) {
      await reportPlatformError("backup-scheduler", err?.message || "scheduler failure");
    }
  };

  setInterval(tick, 30 * 60_000);
  void tick();
}
