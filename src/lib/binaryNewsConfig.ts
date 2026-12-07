import { getSettingValue, setSettingValue } from "./db";

/**
 * Binary news policy. The calendar, impact classification and lockout maths are shared with the
 * gold bot, but the policy differs: binary strategies are largely synthetic and insensitive to
 * releases, so low impact never blocks unless explicitly opted in.
 */
export interface BinaryNewsRestrictions {
  enabled: boolean;
  /** Minutes of blackout before AND after a high-impact release. */
  highMins: number;
  /** Minutes of blackout before AND after a medium-impact release. */
  mediumMins: number;
  /** Only used when blockLowImpact is on. */
  lowMins: number;
  blockLowImpact: boolean;
  /** When true only USD (and ALL) releases are honoured, like the gold bot. */
  blockUsdOnly: boolean;
  /** Restrict blackouts to forex/metal symbols; synthetics, OTC and crypto keep trading. */
  forexSymbolsOnly: boolean;
  /** Substrings that must never be paused (comma separated, case-insensitive). */
  exemptSymbols: string;
}

export const BINARY_NEWS_KEY = "binary_news_restrictions_v1";

export const DEFAULT_BINARY_NEWS_RESTRICTIONS: BinaryNewsRestrictions = {
  enabled: true,
  highMins: 15,
  mediumMins: 10,
  lowMins: 5,
  blockLowImpact: false,
  blockUsdOnly: false,
  forexSymbolsOnly: true,
  exemptSymbols: "",
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export async function getBinaryNewsRestrictions(): Promise<BinaryNewsRestrictions> {
  const saved = await getSettingValue<Partial<BinaryNewsRestrictions>>(BINARY_NEWS_KEY);
  return { ...DEFAULT_BINARY_NEWS_RESTRICTIONS, ...(saved || {}) };
}

export async function saveBinaryNewsRestrictions(
  patch: Partial<BinaryNewsRestrictions>
): Promise<BinaryNewsRestrictions> {
  const cur = await getBinaryNewsRestrictions();
  const next: BinaryNewsRestrictions = { ...cur, ...patch };
  next.highMins = clampInt(next.highMins, 5, 60, 15);
  next.mediumMins = clampInt(next.mediumMins, 5, 60, 10);
  next.lowMins = clampInt(next.lowMins, 0, 60, 5);
  next.enabled = Boolean(next.enabled);
  next.blockLowImpact = Boolean(next.blockLowImpact);
  next.blockUsdOnly = Boolean(next.blockUsdOnly);
  next.forexSymbolsOnly = Boolean(next.forexSymbolsOnly);
  next.exemptSymbols = typeof next.exemptSymbols === "string" ? next.exemptSymbols : "";
  await setSettingValue(BINARY_NEWS_KEY, next);
  return next;
}