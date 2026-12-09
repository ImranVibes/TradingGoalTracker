import { getSettingValue, setSettingValue } from "./db";
import type { GoldStrategyId, GoldTimeframe } from "./goldConstants";
import type { SignalFrequencyMode } from "./goldEngine";

const PRESETS_KEY = "gold_portal_strategy_presets";

export interface GoldStrategyPreset {
  id: string;
  name: string;
  note?: string;
  createdAt: number;
  updatedAt: number;
  config: {
    timeframe?: GoldTimeframe;
    enabledTimeframes?: GoldTimeframe[];
    enabledStrategies: GoldStrategyId[];
    strategiesByTimeframe?: Partial<Record<GoldTimeframe, GoldStrategyId[]>>;
    minConfirmingStrategies?: number;
    frequency?: SignalFrequencyMode;
    riskPerTradePct?: number;
    defaultRrRatio?: number;
    atrSlMultiplier?: number;
    cooldownMinutes?: number;
    skipDeadChop?: boolean;
  };
}

export async function listGoldPresets(): Promise<GoldStrategyPreset[]> {
  const raw = await getSettingValue(PRESETS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveGoldPreset(preset: Omit<GoldStrategyPreset, "id" | "createdAt" | "updatedAt"> & { id?: string }): Promise<GoldStrategyPreset[]> {
  const list = await listGoldPresets();
  const now = Date.now();
  const cleanName = String(preset.name || "").trim().slice(0, 50);
  if (!cleanName) throw new Error("Preset name is required");

  const existingIdx = preset.id
    ? list.findIndex((p) => p.id === preset.id)
    : list.findIndex((p) => p.name.toLowerCase() === cleanName.toLowerCase());

  if (existingIdx >= 0) {
    list[existingIdx] = {
      ...list[existingIdx],
      name: cleanName,
      note: preset.note,
      updatedAt: now,
      config: preset.config,
    };
  } else {
    const id = `preset_${now}_${Math.random().toString(36).slice(2, 7)}`;
    list.unshift({
      id,
      name: cleanName,
      note: preset.note,
      createdAt: now,
      updatedAt: now,
      config: preset.config,
    });
  }

  const trimmed = list.slice(0, 30);
  await setSettingValue(PRESETS_KEY, JSON.stringify(trimmed));
  return trimmed;
}

export async function deleteGoldPreset(id: string): Promise<GoldStrategyPreset[]> {
  const list = await listGoldPresets();
  const next = list.filter((p) => p.id !== id);
  await setSettingValue(PRESETS_KEY, JSON.stringify(next));
  return next;
}
