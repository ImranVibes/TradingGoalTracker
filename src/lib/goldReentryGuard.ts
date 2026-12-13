/**
 * Post-close re-entry guard.
 *
 * After ANY close (take-profit or stop-loss), the bot must not immediately
 * re-open the SAME side at the level it just exited. That is exactly how the
 * reported short was re-entered on a support bounce right after its TP and
 * then stopped out.
 *
 * A trade is only allowed once BOTH conditions are true:
 *   1. at least 12 minutes (or the configured cooldown, if longer) have passed
 *   2. price has moved out of the exit zone by 0.8 ATR
 */

export const MIN_POST_CLOSE_LOCKOUT_MS = 12 * 60 * 1000;
export const POST_CLOSE_PRICE_ESCAPE_ATR = 0.8;

export interface LastClosedPosition {
  side: "BUY" | "SELL";
  exitPrice: number;
  closedAt: number;
  reason: string;
}

export function checkPostCloseReentry(
  last: LastClosedPosition | null | undefined,
  side: "BUY" | "SELL",
  currentPrice: number,
  atr: number,
  nowMs: number,
  cooldownMinutes: number
): { blocked: boolean; reason: string } {
  if (!Number.isFinite(currentPrice) || currentPrice <= 0 || !Number.isFinite(atr)) {
    return { blocked: true, reason: "Invalid price/ATR for post-close reentry check" };
  }
  if (!last || last.side !== side) return { blocked: false, reason: "" };

  const elapsedMs = nowMs - last.closedAt;
  const lockoutMs = Math.max(cooldownMinutes * 60 * 1000, MIN_POST_CLOSE_LOCKOUT_MS);
  if (elapsedMs < lockoutMs) {
    const remaining = Math.ceil((lockoutMs - elapsedMs) / 60000);
    return {
      blocked: true,
      reason: `Post-${last.reason} lockout: ${side} just closed at $${last.exitPrice.toFixed(2)} (${remaining}m left)`,
    };
  }

  const escape = Math.max(1.0, atr * POST_CLOSE_PRICE_ESCAPE_ATR);
  const distFromExit = side === "BUY" ? last.exitPrice - currentPrice : currentPrice - last.exitPrice;
  if (distFromExit < escape) {
    return {
      blocked: true,
      reason: `Still inside post-${last.reason} exit zone ($${last.exitPrice.toFixed(2)}; need $${escape.toFixed(1)} away for ${side})`,
    };
  }

  return { blocked: false, reason: "" };
}