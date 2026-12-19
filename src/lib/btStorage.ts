import { getSettingValue, setSettingValue } from "./db";
import { BUILT_IN_BT_SCRIPTS } from "./btDefaultScripts";
import type { BtDrawing, BtSavedScript } from "./btTypes";

const SCRIPTS_KEY_PREFIX = "bt_scripts_v1_";
const DRAWINGS_KEY_PREFIX = "bt_drawings_v1_";

export async function getUserBtScripts(userId: string): Promise<BtSavedScript[]> {
  const custom = (await getSettingValue<BtSavedScript[]>(`${SCRIPTS_KEY_PREFIX}${userId}`)) || [];
  return [...BUILT_IN_BT_SCRIPTS, ...custom];
}

export async function saveUserBtScript(userId: string, script: Omit<BtSavedScript, "userId" | "createdAt" | "updatedAt"> & { id?: string }): Promise<BtSavedScript> {
  const key = `${SCRIPTS_KEY_PREFIX}${userId}`;
  const custom = (await getSettingValue<BtSavedScript[]>(key)) || [];
  const now = new Date().toISOString();
  const isUpdate = script.id && !script.id.startsWith("builtin_") && custom.some((s) => s.id === script.id);
  if (isUpdate) {
    const idx = custom.findIndex((s) => s.id === script.id);
    const updated: BtSavedScript = {
      ...custom[idx],
      name: script.name.trim() || custom[idx].name,
      description: script.description ?? custom[idx].description,
      language: script.language,
      code: script.code,
      defaultParams: script.defaultParams ?? custom[idx].defaultParams,
      updatedAt: now,
    };
    custom[idx] = updated;
    await setSettingValue(key, custom);
    return updated;
  }
  const created: BtSavedScript = {
    id: `bts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    userId,
    name: script.name.trim() || "Untitled Script",
    description: script.description || "",
    language: script.language,
    code: script.code,
    isBuiltIn: false,
    defaultParams: script.defaultParams,
    createdAt: now,
    updatedAt: now,
  };
  custom.unshift(created);
  await setSettingValue(key, custom.slice(0, 100));
  return created;
}

export async function deleteUserBtScript(userId: string, scriptId: string): Promise<boolean> {
  if (!scriptId || scriptId.startsWith("builtin_")) return false;
  const key = `${SCRIPTS_KEY_PREFIX}${userId}`;
  const custom = (await getSettingValue<BtSavedScript[]>(key)) || [];
  const next = custom.filter((s) => s.id !== scriptId);
  if (next.length === custom.length) return false;
  await setSettingValue(key, next);
  return true;
}

export async function getUserBtDrawings(userId: string, symbol: string): Promise<BtDrawing[]> {
  const sym = symbol.replace(/[^A-Za-z0-9._-]/g, "").toUpperCase() || "XAUUSD";
  return (await getSettingValue<BtDrawing[]>(`${DRAWINGS_KEY_PREFIX}${userId}_${sym}`)) || [];
}

export async function saveUserBtDrawings(userId: string, symbol: string, drawings: BtDrawing[]): Promise<BtDrawing[]> {
  const sym = symbol.replace(/[^A-Za-z0-9._-]/g, "").toUpperCase() || "XAUUSD";
  const cleaned = drawings.slice(0, 500);
  await setSettingValue(`${DRAWINGS_KEY_PREFIX}${userId}_${sym}`, cleaned);
  return cleaned;
}
