import { getSettingValue, updateSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";

const REPORTS_KEY = "gold_portal_backtest_reports";
const MAX_SAVED_REPORTS = 15;

export interface SavedBacktestReport {
  id: string;
  createdAt: number;
  mode: "combined" | "compare_all" | "compare_suite" | "auto_scan" | "progressive_scan";
  timeframe: string;
  candleCount: number;
  fromDate: string;
  toDate: string;
  dataSource?: string;
  label: string;
  result?: any;
  comparisons?: any[];
  suite?: any[];
  autoScan?: any;
}

export async function listBacktestReports(userId?: string): Promise<SavedBacktestReport[]> {
  const raw = await getSettingValue(goldScopedKey(REPORTS_KEY, userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveBacktestReport(
  report: Omit<SavedBacktestReport, "id" | "createdAt">,
  userId?: string
): Promise<{ reports: SavedBacktestReport[]; saved: SavedBacktestReport }> {
  const now = Date.now();
  const saved: SavedBacktestReport = {
    ...report,
    id: `btrep_${now}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
  };
  let reports: SavedBacktestReport[] = [];
  await updateSettingValue(goldScopedKey(REPORTS_KEY, userId), (raw) => {
    let list: SavedBacktestReport[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Corrupt backtest reports store");
      list = parsed;
    }
    reports = [saved, ...list].slice(0, MAX_SAVED_REPORTS);
    return JSON.stringify(reports);
  });
  return { reports, saved };
}

export async function deleteBacktestReport(id: string, userId?: string): Promise<SavedBacktestReport[]> {
  let reports: SavedBacktestReport[] = [];
  await updateSettingValue(goldScopedKey(REPORTS_KEY, userId), (raw) => {
    let list: SavedBacktestReport[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Corrupt backtest reports store");
      list = parsed;
    }
    reports = list.filter((r) => r.id !== id);
    return JSON.stringify(reports);
  });
  return reports;
}
