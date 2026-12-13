import { getSettingValue, updateSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";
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

export async function listGoldPresets(userId?: string): Promise<GoldStrategyPreset[]> {
  const raw = await getSettingValue(goldScopedKey(PRESETS_KEY, userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveGoldPreset(
  preset: Omit<GoldStrategyPreset, "id" | "createdAt" | "updatedAt"> & { id?: string },
  userId?: string
): Promise<GoldStrategyPreset[]> {
  const now = Date.now();
  const cleanName = String(preset.name || "").trim().slice(0, 50);
  if (!cleanName) throw new Error("Preset name is required");

  let result: GoldStrategyPreset[] = [];
  await updateSettingValue(goldScopedKey(PRESETS_KEY, userId), (raw) => {
    let list: GoldStrategyPreset[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Corrupt presets store");
      list = parsed;
    }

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

    result = list.slice(0, 30);
    return JSON.stringify(result);
  });
  return result;
}

export async function deleteGoldPreset(id: string, userId?: string): Promise<GoldStrategyPreset[]> {
  let result: GoldStrategyPreset[] = [];
  await updateSettingValue(goldScopedKey(PRESETS_KEY, userId), (raw) => {
    let list: GoldStrategyPreset[] = [];
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error("Corrupt presets store");
      list = parsed;
    }
    result = list.filter((p) => p.id !== id);
    return JSON.stringify(result);
  });
  return result;
}
