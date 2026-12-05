import { getSettingValue, setSettingValue } from "./db";
import type { BinaryBotConfig, SymbolBinaryConfig } from "./binaryEngineRunner";
import type { BinaryExecutionMode, BinaryStrategyId, BinaryTimeframe } from "./binaryStrategy";

export interface BinaryTradingPreset {
  id: string;
  name: string;
  description: string;
  isBuiltIn: boolean;
  activeSymbol: string;
  activeTimeframe: BinaryTimeframe;
  symbolConfigs: SymbolBinaryConfig[];
  executionMode: BinaryExecutionMode;
  minConfidence: number;
  calibrationMinWinRate: number;
  minPayoutPct: number;
  allowedTimeframes: BinaryTimeframe[];
  tradeMarketScope: BinaryBotConfig["tradeMarketScope"];
  autoSessionScope: boolean;
  createdAt: number;
}

const BINARY_PRESETS_KEY = "binary_trading_presets_v1";

/**
 * Built-in Winning Preset (80-100%) derived from live Deriv backtest sweep
 * across 73 Rise/Fall eligible symbols. Forex & Metals use 15m minimum expiry
 * to comply with Deriv Rise/Fall duration rules.
 */
export const WINNING_PRESET_ELITE: BinaryTradingPreset = {
  id: "winning_preset_80_100",
  name: "Winning Preset (80–100%)",
  description:
    "14 live-verified 80–100% win-rate setups across Synthetics, OTC Indices, Crypto, and 15m Forex/Metals.",
  isBuiltIn: true,
  activeSymbol: "R_100",
  activeTimeframe: "5m",
  executionMode: "OR_MODE",
  minConfidence: 76,
  calibrationMinWinRate: 75,
  minPayoutPct: 80,
  allowedTimeframes: ["1m", "5m", "15m"],
  tradeMarketScope: "ALL",
  autoSessionScope: false,
  createdAt: 1764900000000,
  symbolConfigs: [
    {
      symbol: "R_100",
      label: "Volatility 100 Index",
      timeframes: ["1m", "5m"],
      enabledStrategies: ["FVG_ENGULFING", "TRIPLE_EXHAUSTION"],
      strategiesByTimeframe: {
        "5m": ["FVG_ENGULFING"],
        "1m": ["TRIPLE_EXHAUSTION"],
      },
    },
    {
      symbol: "OTC_SX5E",
      label: "Euro 50 Index (OTC)",
      timeframes: ["5m"],
      enabledStrategies: ["FVG_ENGULFING"],
      strategiesByTimeframe: { "5m": ["FVG_ENGULFING"] },
    },
    {
      symbol: "OTC_N225",
      label: "Japan 225 (OTC)",
      timeframes: ["1m", "5m"],
      enabledStrategies: ["VWAP_EMA_PULLBACK", "STOCH_RSI_SNAP"],
      strategiesByTimeframe: {
        "1m": ["VWAP_EMA_PULLBACK"],
        "5m": ["STOCH_RSI_SNAP"],
      },
    },
    {
      symbol: "JD10",
      label: "Jump 10 Index",
      timeframes: ["1m"],
      enabledStrategies: ["VWAP_EMA_PULLBACK"],
      strategiesByTimeframe: { "1m": ["VWAP_EMA_PULLBACK"] },
    },
    {
      symbol: "cryBTCUSD",
      label: "BTC/USD",
      timeframes: ["5m"],
      enabledStrategies: ["TRIPLE_EXHAUSTION", "VWAP_EMA_PULLBACK"],
      strategiesByTimeframe: { "5m": ["TRIPLE_EXHAUSTION", "VWAP_EMA_PULLBACK"] },
    },
    {
      symbol: "OTC_AS51",
      label: "Australia 200 (OTC)",
      timeframes: ["1m"],
      enabledStrategies: ["VWAP_EMA_PULLBACK"],
      strategiesByTimeframe: { "1m": ["VWAP_EMA_PULLBACK"] },
    },
    {
      symbol: "RDBEAR",
      label: "Bear Market Index",
      timeframes: ["5m"],
      enabledStrategies: ["BB_EXTREME_SNAPBACK"],
      strategiesByTimeframe: { "5m": ["BB_EXTREME_SNAPBACK"] },
    },
    {
      symbol: "frxXAGUSD",
      label: "Silver/USD",
      timeframes: ["15m"],
      enabledStrategies: ["PINBAR_REJECTION", "TRIPLE_EXHAUSTION", "ORDER_BLOCK_SWEEP"],
      strategiesByTimeframe: {
        "15m": ["PINBAR_REJECTION", "TRIPLE_EXHAUSTION", "ORDER_BLOCK_SWEEP"],
      },
    },
    {
      symbol: "frxEURJPY",
      label: "EUR/JPY",
      timeframes: ["15m"],
      enabledStrategies: ["MACD_ZERO_CROSS"],
      strategiesByTimeframe: { "15m": ["MACD_ZERO_CROSS"] },
    },
    {
      symbol: "frxXAUUSD",
      label: "Gold/USD",
      timeframes: ["15m"],
      enabledStrategies: ["TRIPLE_EXHAUSTION"],
      strategiesByTimeframe: { "15m": ["TRIPLE_EXHAUSTION"] },
    },
    {
      symbol: "frxAUDNZD",
      label: "AUD/NZD",
      timeframes: ["15m"],
      enabledStrategies: ["BB_EXTREME_SNAPBACK"],
      strategiesByTimeframe: { "15m": ["BB_EXTREME_SNAPBACK"] },
    },
    {
      symbol: "frxEURCAD",
      label: "EUR/CAD",
      timeframes: ["15m"],
      enabledStrategies: ["TRIPLE_EXHAUSTION"],
      strategiesByTimeframe: { "15m": ["TRIPLE_EXHAUSTION"] },
    },
    {
      symbol: "frxAUDCAD",
      label: "AUD/CAD",
      timeframes: ["15m"],
      enabledStrategies: ["BB_EXTREME_SNAPBACK", "SQUEEZE_POP"],
      strategiesByTimeframe: { "15m": ["BB_EXTREME_SNAPBACK", "SQUEEZE_POP"] },
    },
    {
      symbol: "frxGBPUSD",
      label: "GBP/USD",
      timeframes: ["15m"],
      enabledStrategies: ["ORDER_BLOCK_SWEEP"],
      strategiesByTimeframe: { "15m": ["ORDER_BLOCK_SWEEP"] },
    },
  ],
};

function sanitizePreset(raw: BinaryTradingPreset): BinaryTradingPreset {
  return {
    ...raw,
    symbolConfigs: (raw.symbolConfigs || []).map((sc) => ({
      ...sc,
      enabledStrategies: [...(sc.enabledStrategies || [])] as BinaryStrategyId[],
      strategiesByTimeframe: sc.strategiesByTimeframe
        ? { ...sc.strategiesByTimeframe }
        : undefined,
      timeframes: [...(sc.timeframes || [])] as BinaryTimeframe[],
    })),
    allowedTimeframes: [...(raw.allowedTimeframes || ["1m", "5m"])] as BinaryTimeframe[],
  };
}

export async function listBinaryPresets(): Promise<BinaryTradingPreset[]> {
  const custom = (await getSettingValue<BinaryTradingPreset[]>(BINARY_PRESETS_KEY)) || [];
  return [WINNING_PRESET_ELITE, ...custom.filter((p) => p.id !== WINNING_PRESET_ELITE.id)];
}

export async function saveCustomBinaryPreset(
  name: string,
  description: string,
  config: BinaryBotConfig
): Promise<BinaryTradingPreset> {
  const cleanName = name.trim().slice(0, 64);
  if (!cleanName) {
    throw new Error("Preset name is required");
  }
  const existing = (await getSettingValue<BinaryTradingPreset[]>(BINARY_PRESETS_KEY)) || [];
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const id = `preset_${slug || "custom"}_${Date.now().toString(36)}`;

  const preset: BinaryTradingPreset = sanitizePreset({
    id,
    name: cleanName,
    description:
      description.trim().slice(0, 200) ||
      `${config.symbolConfigs.length} charts • ${config.allowedTimeframes.join("/")} • ${config.tradeMarketScope}`,
    isBuiltIn: false,
    activeSymbol: config.activeSymbol,
    activeTimeframe: config.activeTimeframe,
    symbolConfigs: config.symbolConfigs,
    executionMode: config.executionMode,
    minConfidence: config.minConfidence,
    calibrationMinWinRate: config.calibrationMinWinRate,
    minPayoutPct: config.minPayoutPct,
    allowedTimeframes: config.allowedTimeframes,
    tradeMarketScope: config.tradeMarketScope,
    autoSessionScope: config.autoSessionScope,
    createdAt: Date.now(),
  });

  const next = [preset, ...existing.filter((p) => p.name.toLowerCase() !== cleanName.toLowerCase())];
  await setSettingValue(BINARY_PRESETS_KEY, next);
  return preset;
}

export async function deleteCustomBinaryPreset(presetId: string): Promise<boolean> {
  if (presetId === WINNING_PRESET_ELITE.id) {
    throw new Error("Built-in Winning Preset cannot be deleted");
  }
  const existing = (await getSettingValue<BinaryTradingPreset[]>(BINARY_PRESETS_KEY)) || [];
  const next = existing.filter((p) => p.id !== presetId);
  if (next.length === existing.length) return false;
  await setSettingValue(BINARY_PRESETS_KEY, next);
  return true;
}

export async function getBinaryPresetById(presetId: string): Promise<BinaryTradingPreset | null> {
  const all = await listBinaryPresets();
  const found = all.find((p) => p.id === presetId);
  return found ? sanitizePreset(found) : null;
}
