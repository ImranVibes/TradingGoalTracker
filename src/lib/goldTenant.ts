import { GOLD_ADMIN_ID } from "./goldUsers";

/**
 * Returns a tenant-isolated setting key for Gold Trading data.
 * For the fixed Admin (`gu_admin_imran`), preserves the existing legacy key so none
 * of the owner's existing configs, connections, presets, or demo trades are lost.
 * For every other user, prefixes with `gold_u_<userId>::`.
 */
export function goldScopedKey(baseKey: string, userId?: string | null): string {
  const uid = (userId || GOLD_ADMIN_ID).trim();
  if (!uid || uid === GOLD_ADMIN_ID) {
    return baseKey;
  }
  return `gold_u_${uid}::${baseKey}`;
}

export function isGoldAdminId(userId?: string | null): boolean {
  return !userId || userId === GOLD_ADMIN_ID;
}
