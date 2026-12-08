import { getSettingValue, setSettingValue } from "./db";
import { tenantKey } from "./tenant";
import type { LocalBinaryDemoState } from "./binaryDemoMath";

export * from "./binaryDemoMath";

export const LOCAL_BINARY_DEMO_KEY = "binary_local_demo_account_v1";

function createInitialLocalBinaryState(startingBalance = 100): LocalBinaryDemoState {
  const now = Date.now();
  return {
    startingBalance,
    balance: startingBalance,
    currency: "USD",
    openContracts: [],
    closedTrades: [],
    createdAt: now,
    updatedAt: now,
  };
}

export async function getLocalBinaryDemoAccount(): Promise<LocalBinaryDemoState> {
  const key = tenantKey(LOCAL_BINARY_DEMO_KEY);
  const saved = await getSettingValue<LocalBinaryDemoState>(key);
  if (!saved || typeof saved.balance !== "number") {
    const initial = createInitialLocalBinaryState(100);
    await setSettingValue(key, initial);
    return initial;
  }
  return {
    startingBalance: saved.startingBalance ?? 100,
    balance: saved.balance,
    currency: saved.currency || "USD",
    openContracts: Array.isArray(saved.openContracts) ? saved.openContracts : [],
    closedTrades: Array.isArray(saved.closedTrades) ? saved.closedTrades : [],
    createdAt: saved.createdAt || Date.now(),
    updatedAt: saved.updatedAt || Date.now(),
  };
}

export async function saveLocalBinaryDemoAccount(state: LocalBinaryDemoState): Promise<void> {
  state.updatedAt = Date.now();
  if (state.closedTrades.length > 250) {
    state.closedTrades = state.closedTrades.slice(0, 250);
  }
  await setSettingValue(tenantKey(LOCAL_BINARY_DEMO_KEY), state);
}

export async function resetLocalBinaryDemoAccount(startingBalance = 100): Promise<LocalBinaryDemoState> {
  const safeBalance = Math.min(Math.max(Number(startingBalance) || 100, 1), 1000000);
  const fresh = createInitialLocalBinaryState(safeBalance);
  await saveLocalBinaryDemoAccount(fresh);
  return fresh;
}
