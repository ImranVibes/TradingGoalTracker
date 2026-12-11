/**
 * Reconcile the bot's view of the world with the broker after a restart.
 *
 * The bridge container can restart mid-trade (or the terminal reconnects), and the app's stored
 * state then knows nothing about the position that is still open at the broker. Without this the
 * bot happily opens a second position, mis-sizes risk, and never manages the orphan.
 */

export interface BrokerPositionView {
  positionId: number | string;
  symbol: string;
  side: string;
  lots: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  unrealizedPnl: number;
  openTime?: number;
  strategy?: string;
}

export interface ReconciliationResult {
  adopted: BrokerPositionView[];
  closed: Array<{ id: string; reason: string }>;
  changed: boolean;
  notes: string[];
}

/**
 * Strip broker-type prefixes (`exn_`, `mt5_`, `ct_`, `bn_`) so believed state IDs
 * match raw broker `positionId` values consistently.
 */
function normalizePositionId(raw: string | number): string {
  return String(raw).replace(/^(exn|mt5|ct|bn)_/i, "");
}

/**
 * Compare the positions the bot believes it holds with the ones the broker reports.
 * Broker is the source of truth: unknown positions get adopted, vanished ones get closed.
 */
export function reconcileBrokerPositions(
  believed: Array<{ id: string; side: string; entryPrice: number; stopLoss?: number; takeProfit?: number; strategy?: string }>,
  actual: BrokerPositionView[]
): ReconciliationResult {
  const notes: string[] = [];
  const adopted: BrokerPositionView[] = [];
  const closed: Array<{ id: string; reason: string }> = [];

  const believedIds = new Set(believed.map((p) => normalizePositionId(p.id)));
  const actualIds = new Set(actual.map((p) => normalizePositionId(p.positionId)));

  for (const pos of actual) {
    if (!believedIds.has(normalizePositionId(pos.positionId))) {
      adopted.push(pos);
      notes.push(
        `Adopted orphaned broker position #${pos.positionId} (${pos.side} ${pos.lots} ${pos.symbol} @ ${pos.entryPrice})`
      );
    }
  }

  for (const pos of believed) {
    if (!actualIds.has(normalizePositionId(pos.id))) {
      closed.push({ id: String(pos.id), reason: "Position no longer exists at the broker (closed, stopped out, or terminal restart)" });
      notes.push(`Marked #${pos.id} closed: it is no longer open at the broker`);
    }
  }

  return { adopted, closed, changed: adopted.length > 0 || closed.length > 0, notes };
}