// Persistence stand-in for the backtest process: the lab needs indicator maths,
// not stored settings.
export async function getSettingValue<T = unknown>(): Promise<T | null> {
  return null;
}
export async function setSettingValue(): Promise<void> {
  return;
}
export async function updateSettingValue<T = unknown>(_k: string, fn: (cur: T | null) => T): Promise<T> {
  return fn(null);
}
