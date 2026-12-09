import { getSettingValue, setSettingValue } from "./db";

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

export async function listBacktestReports(): Promise<SavedBacktestReport[]> {
  const raw = await getSettingValue(REPORTS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveBacktestReport(
  report: Omit<SavedBacktestReport, "id" | "createdAt">
): Promise<{ reports: SavedBacktestReport[]; saved: SavedBacktestReport }> {
  const list = await listBacktestReports();
  const now = Date.now();
  const saved: SavedBacktestReport = {
    ...report,
    id: `btrep_${now}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now,
  };
  const next = [saved, ...list].slice(0, MAX_SAVED_REPORTS);
  await setSettingValue(REPORTS_KEY, JSON.stringify(next));
  return { reports: next, saved };
}

export async function deleteBacktestReport(id: string): Promise<SavedBacktestReport[]> {
  const list = await listBacktestReports();
  const next = list.filter((r) => r.id !== id);
  await setSettingValue(REPORTS_KEY, JSON.stringify(next));
  return next;
}
