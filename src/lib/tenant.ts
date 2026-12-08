import { AsyncLocalStorage } from "async_hooks";

/**
 * Every binary bot tenant (user) owns its own config, engine state and demo account.
 * The original single-account install lives under the "default" tenant so its history
 * is preserved when the platform becomes multi-user.
 */
export const DEFAULT_TENANT = "default";

const storage = new AsyncLocalStorage<{ tenant: string }>();

export function sanitizeTenant(tenant: string | null | undefined): string {
  const clean = String(tenant || "").trim();
  if (!clean || clean === DEFAULT_TENANT) return DEFAULT_TENANT;
  const safe = clean.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return safe || DEFAULT_TENANT;
}

export function currentBinaryTenant(): string {
  return sanitizeTenant(storage.getStore()?.tenant);
}

export function runWithBinaryTenant<T>(tenant: string, fn: () => T): T {
  return storage.run({ tenant: sanitizeTenant(tenant) }, fn);
}

/** Storage keys stay identical for the legacy account so existing data keeps working. */
export function tenantKey(base: string, tenant: string = currentBinaryTenant()): string {
  const t = sanitizeTenant(tenant);
  return t === DEFAULT_TENANT ? base : `${base}__${t}`;
}
