/** Pure gold risk math: no database, no network, so it can be unit-tested directly. */

export interface Mt5Deal {
  positionId: number;
  entry: number;
  volume: number;
  price: number;
  profit: number;
  commission: number;
  swap: number;
  timeMs: number;
  symbol?: string;
}

/** Net result of every deal that closed (or reduced) a position inside the window. */
export function realizedPnlSince(deals: Mt5Deal[], sinceMs: number): number {
  let sum = 0;
  for (const d of deals) {
    if (!d || Number(d.entry) === 0) continue;
    if (Number(d.timeMs) < sinceMs) continue;
    sum += Number(d.profit || 0) + Number(d.commission || 0) + Number(d.swap || 0);
  }
  return Math.round(sum * 100) / 100;
}

/** Trailing run of losing positions, newest first. */
export function consecutiveLosses(deals: Mt5Deal[]): number {
  const byPosition = new Map<number, number>();
  const lastTime = new Map<number, number>();
  for (const d of deals) {
    if (!d || Number(d.entry) === 0) continue;
    const id = Number(d.positionId);
    byPosition.set(id, (byPosition.get(id) || 0) + Number(d.profit || 0) + Number(d.commission || 0) + Number(d.swap || 0));
    lastTime.set(id, Math.max(lastTime.get(id) || 0, Number(d.timeMs) || 0));
  }
  const ordered = Array.from(byPosition.entries()).sort(
    (a, b) => (lastTime.get(b[0]) || 0) - (lastTime.get(a[0]) || 0)
  );
  let streak = 0;
  for (const [, pnl] of ordered) {
    if (pnl < 0) streak += 1;
    else break;
  }
  return streak;
}

/** Gold does not trade over the weekend, and an SL cannot protect a gap through it. */
export function inWeekendGapWindow(now: Date, bufferMins: number): boolean {
  const day = now.getUTCDay();
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const buffer = Math.max(0, bufferMins);
  if (day === 6) return true;
  if (day === 5 && mins >= 20 * 60 + 30 - buffer) return true;
  if (day === 0 && mins < 22 * 60 + 30 + buffer) return true;
  return false;
}

export function candleAgeMinutes(lastCandleSec: number | null, serverTimeMs: number | null): number | null {
  if (!lastCandleSec || !serverTimeMs) return null;
  const ageMs = serverTimeMs - lastCandleSec * 1000;
  if (!Number.isFinite(ageMs)) return null;
  return Math.max(0, Math.round(ageMs / 60000));
}