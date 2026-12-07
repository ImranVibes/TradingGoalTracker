/** Binary-side loader for the shared economic calendar. */
import { fetchEconomicCalendar, type EconomicEventItem } from "./goldNews";
import { getBinaryNewsRestrictions } from "./binaryNewsConfig";
import { evaluateBinaryNewsLockout, type BinaryNewsLockout } from "./binaryNewsGuard";

export interface BinaryNewsSnapshot {
  events: EconomicEventItem[];
  upcoming: EconomicEventItem[];
  error: string | null;
  lockout: BinaryNewsLockout | null;
}

export async function loadBinaryNews(symbol?: string): Promise<BinaryNewsSnapshot & { restrictions: Awaited<ReturnType<typeof getBinaryNewsRestrictions>> }> {
  const [restrictions, calendar] = await Promise.all([
    getBinaryNewsRestrictions(),
    fetchEconomicCalendar(),
  ]);
  const events = calendar.events || [];
  const upcoming = events
    .filter((e: EconomicEventItem) => (e.impact === "HIGH" || e.impact === "MEDIUM") && e.minutesUntil >= 0)
    .slice(0, 12);
  const lockout = symbol ? evaluateBinaryNewsLockout(symbol, events, restrictions) : null;
  return { restrictions, events, upcoming, error: calendar.error, lockout };
}

export * from "./binaryNewsGuard";
export * from "./binaryNewsConfig";