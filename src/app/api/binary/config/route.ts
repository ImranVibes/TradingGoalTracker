import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getBinaryBotConfig,
  getBinaryEngineState,
  maskApiToken,
  saveBinaryBotConfig,
  saveBinaryEngineState,
  startBinaryBackgroundWorker,
} from "@/lib/binaryEngineRunner";
import { DEFAULT_DERIV_APP_ID, verifyDerivCredentials } from "@/lib/derivClient";
import { sendBinaryTelegramMessage } from "@/lib/binaryTelegram";
import type { BinaryStrategyId, BinaryTimeframe } from "@/lib/binaryStrategy";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const TimeframeEnum = z.enum([
  "1m", "2m", "3m", "4m", "5m", "6m", "7m", "8m", "9m", "10m", "15m", "1h",
]);

const SymbolConfigSchema = z.object({
  symbol: z.string().min(2).max(32),
  label: z.string().optional(),
  timeframes: z.array(TimeframeEnum),
  expiryCandlesOverride: z.number().int().min(0).max(15).optional(),
  enabledStrategies: z.array(z.string()),
  strategiesByTimeframe: z.record(z.string(), z.array(z.string())).optional(),
  bypassPayoutFilter: z.boolean().optional(),
});

const ConfigUpdateSchema = z.object({
  action: z
    .enum(["save", "test_demo", "test_real", "disconnect_demo", "disconnect_real", "test_telegram"])
    .optional(),
  accountMode: z.enum(["LOCAL", "DERIV_DEMO", "DERIV_REAL", "POCKET_OPTION"]).optional(),
  derivAppId: z.string().max(32).optional(),
  derivDemoToken: z.string().max(256).optional(),
  derivRealToken: z.string().max(256).optional(),
  virtualBankrollCapUsd: z.number().min(0).max(1000000).optional(),

  autoTradeEnabled: z.boolean().optional(),
  executionMode: z.enum(["OR_MODE", "CONFLUENCE_MODE"]).optional(),
  activeSymbol: z.string().min(2).max(32).optional(),
  activeTimeframe: TimeframeEnum.optional(),
  symbolConfigs: z.array(SymbolConfigSchema).max(150).optional(),
  disabledStrategies: z.array(z.string()).optional(),

  stakeMode: z.enum(["FIXED", "RISK_PCT", "MTG_CAPITAL"]).optional(),
  stakeUsd: z.number().min(0.35).max(10000).optional(),
  riskPct: z.number().min(0.2).max(25).optional(),
  minConfidence: z.number().min(50).max(98).optional(),
  maxConcurrentTrades: z.number().int().min(1).max(15).optional(),
  maxTradesPerSymbol: z.number().int().min(1).max(5).optional(),
  cooldownSeconds: z.number().int().min(5).max(600).optional(),

  martingaleEnabled: z.boolean().optional(),
  martingaleMultiplier: z.number().min(1.1).max(5).optional(),
  martingaleMaxSteps: z.number().int().min(1).max(8).optional(),
  martingaleScope: z.enum(["GLOBAL", "PER_SYMBOL"]).optional(),
  martingaleMinConfidence: z.number().min(50).max(98).optional(),
  martingaleCapitalMinPayoutPct: z.number().min(50).max(95).optional(),
  maxSingleStakeUsd: z.number().min(0.35).max(50000).optional(),

  dailyStopLossType: z.enum(["USD", "PCT"]).optional(),
  dailyStopLossValue: z.number().min(1).max(100000).optional(),
  dailyTakeProfitType: z.enum(["USD", "PCT"]).optional(),
  dailyTakeProfitValue: z.number().min(1).max(100000).optional(),
  trailingProfitLockEnabled: z.boolean().optional(),
  trailingProfitTriggerUsd: z.number().min(1).max(100000).optional(),
  trailingProfitLockPct: z.number().min(10).max(95).optional(),
  newsBlackoutEnabled: z.boolean().optional(),
  newsBlackoutMins: z.number().int().min(5).max(60).optional(),

  autoPruneEnabled: z.boolean().optional(),
  autoPruneMinWinRate: z.number().min(30).max(85).optional(),
  autoPruneWindow: z.number().int().min(5).max(100).optional(),

  calibrationMinWinRate: z.number().min(45).max(85).optional(),
  minPayoutPct: z.number().min(50).max(95).optional(),
  allowedTimeframes: z.array(TimeframeEnum).min(1).optional(),
  tradeMarketScope: z.enum(["ALL", "FOREX", "OTC", "CRYPTO", "COMMODITIES"]).optional(),
  autoSessionScope: z.boolean().optional(),
  tradingSessions: z.array(z.enum(["ASIA", "LONDON", "NEW_YORK"])).min(1).max(3).optional(),

  telegramEnabled: z.boolean().optional(),
  telegramBotToken: z.string().max(256).optional(),
  telegramChatId: z.string().max(64).optional(),
});

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    const config = await getBinaryBotConfig();
    return NextResponse.json({
      success: true,
      config: {
        ...config,
        derivDemoToken: maskApiToken(config.derivDemoToken),
        derivRealToken: maskApiToken(config.derivRealToken),
        hasDemoToken: Boolean(config.derivDemoToken),
        hasRealToken: Boolean(config.derivRealToken),
      },
    });
  });
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    startBinaryBackgroundWorker();
    const raw = await req.json();
    const parsed = ConfigUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid configuration" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const current = await getBinaryBotConfig();

    if (data.action === "test_telegram") {
      const botToken = (data.telegramBotToken ?? current.telegramBotToken).trim();
      const chatId = (data.telegramChatId ?? current.telegramChatId).trim();
      const res = await sendBinaryTelegramMessage(
        botToken,
        chatId,
        "✅ <b>Binary AI Neural Command</b>\nTelegram error &amp; trade alerts connected successfully!"
      );
      if (!res.ok) {
        return NextResponse.json({ success: false, error: res.error || "Telegram test failed" }, { status: 400 });
      }
      return NextResponse.json({ success: true });
    }

    if (data.action === "disconnect_demo") {
      const updated = await saveBinaryBotConfig({
        derivDemoToken: "",
        derivDemoAccountInfo: null,
        accountMode: current.accountMode === "DERIV_DEMO" ? "LOCAL" : current.accountMode,
        autoTradeEnabled: current.accountMode === "DERIV_DEMO" ? false : current.autoTradeEnabled,
      });
      return NextResponse.json({
        success: true,
        config: {
          ...updated,
          derivDemoToken: "",
          derivRealToken: maskApiToken(updated.derivRealToken),
          hasDemoToken: false,
          hasRealToken: Boolean(updated.derivRealToken),
        },
      });
    }

    if (data.action === "disconnect_real") {
      const updated = await saveBinaryBotConfig({
        derivRealToken: "",
        derivRealAccountInfo: null,
        accountMode: current.accountMode === "DERIV_REAL" ? "LOCAL" : current.accountMode,
        autoTradeEnabled: current.accountMode === "DERIV_REAL" ? false : current.autoTradeEnabled,
      });
      return NextResponse.json({
        success: true,
        config: {
          ...updated,
          derivDemoToken: maskApiToken(updated.derivDemoToken),
          derivRealToken: "",
          hasDemoToken: Boolean(updated.derivDemoToken),
          hasRealToken: false,
        },
      });
    }

    const appIdToUse = (data.derivAppId ?? current.derivAppId).trim() || DEFAULT_DERIV_APP_ID;
    const incomingDemo =
      data.derivDemoToken !== undefined && !data.derivDemoToken.startsWith("••••")
        ? data.derivDemoToken.trim()
        : undefined;
    const incomingReal =
      data.derivRealToken !== undefined && !data.derivRealToken.startsWith("••••")
        ? data.derivRealToken.trim()
        : undefined;

    const demoToken = incomingDemo !== undefined ? incomingDemo : current.derivDemoToken;
    const realToken = incomingReal !== undefined ? incomingReal : current.derivRealToken;

    if (data.action === "test_demo" || data.action === "test_real") {
      const isDemo = data.action === "test_demo";
      const tokenToTest = isDemo ? demoToken : realToken;
      if (!tokenToTest) {
        return NextResponse.json(
          { success: false, error: `Please enter your Deriv ${isDemo ? "Demo" : "Real"} API Token first.` },
          { status: 400 }
        );
      }
      const accountInfo = await verifyDerivCredentials(appIdToUse, tokenToTest);
      const patch: any = {
        derivAppId: appIdToUse,
        ...(isDemo
          ? { derivDemoToken: tokenToTest, derivDemoAccountInfo: accountInfo }
          : { derivRealToken: tokenToTest, derivRealAccountInfo: accountInfo }),
      };
      if (data.accountMode) patch.accountMode = data.accountMode;
      if (data.autoTradeEnabled !== undefined) patch.autoTradeEnabled = data.autoTradeEnabled;

      const updated = await saveBinaryBotConfig(patch);
      const state = await getBinaryEngineState();
      state.activityLog.unshift({
        id: `conn_${Date.now()}`,
        timestamp: Date.now(),
        level: "INFO",
        message: `Connected Deriv ${accountInfo.isVirtual ? "Demo" : "Real"} (${accountInfo.loginid}) • ${accountInfo.currency} ${accountInfo.balance.toFixed(2)}`,
      });
      await saveBinaryEngineState(state);

      return NextResponse.json({
        success: true,
        accountInfo,
        config: {
          ...updated,
          derivDemoToken: maskApiToken(updated.derivDemoToken),
          derivRealToken: maskApiToken(updated.derivRealToken),
          hasDemoToken: Boolean(updated.derivDemoToken),
          hasRealToken: Boolean(updated.derivRealToken),
        },
      });
    }

    // Regular save
    let demoInfo = current.derivDemoAccountInfo;
    let realInfo = current.derivRealAccountInfo;
    if (incomingDemo && incomingDemo.length > 4) {
      demoInfo = await verifyDerivCredentials(appIdToUse, incomingDemo);
    }
    if (incomingReal && incomingReal.length > 4) {
      realInfo = await verifyDerivCredentials(appIdToUse, incomingReal);
    }

    if (data.accountMode === "DERIV_DEMO" && !demoToken) {
      return NextResponse.json(
        { success: false, error: "Connect a Deriv Demo (VRTC) API Token first." },
        { status: 400 }
      );
    }
    if (data.accountMode === "DERIV_REAL" && !realToken) {
      return NextResponse.json(
        { success: false, error: "Connect a Deriv Real (CR) API Token first." },
        { status: 400 }
      );
    }

    const updated = await saveBinaryBotConfig({
      accountMode: data.accountMode ?? current.accountMode,
      derivAppId: appIdToUse,
      derivDemoToken: demoToken,
      derivRealToken: realToken,
      derivDemoAccountInfo: demoInfo,
      derivRealAccountInfo: realInfo,
      virtualBankrollCapUsd: data.virtualBankrollCapUsd ?? current.virtualBankrollCapUsd,
      autoTradeEnabled: data.autoTradeEnabled ?? current.autoTradeEnabled,
      executionMode: data.executionMode ?? current.executionMode,
      activeSymbol: data.activeSymbol ?? current.activeSymbol,
      activeTimeframe: (data.activeTimeframe as BinaryTimeframe) ?? current.activeTimeframe,
      symbolConfigs: data.symbolConfigs
        ? data.symbolConfigs.map((s) => ({
            ...s,
            enabledStrategies: s.enabledStrategies as BinaryStrategyId[],
            strategiesByTimeframe: s.strategiesByTimeframe as
              | Partial<Record<BinaryTimeframe, BinaryStrategyId[]>>
              | undefined,
          }))
        : current.symbolConfigs,
      disabledStrategies: data.disabledStrategies
        ? (data.disabledStrategies as BinaryStrategyId[])
        : current.disabledStrategies,
      stakeMode: data.stakeMode ?? current.stakeMode,
      stakeUsd: data.stakeUsd ?? current.stakeUsd,
      riskPct: data.riskPct ?? current.riskPct,
      minConfidence: data.minConfidence ?? current.minConfidence,
      maxConcurrentTrades: data.maxConcurrentTrades ?? current.maxConcurrentTrades,
      maxTradesPerSymbol: data.maxTradesPerSymbol ?? current.maxTradesPerSymbol,
      cooldownSeconds: data.cooldownSeconds ?? current.cooldownSeconds,
      martingaleEnabled: data.martingaleEnabled ?? current.martingaleEnabled,
      martingaleMultiplier: data.martingaleMultiplier ?? current.martingaleMultiplier,
      martingaleMaxSteps: data.martingaleMaxSteps ?? current.martingaleMaxSteps,
      martingaleScope: data.martingaleScope ?? current.martingaleScope,
      martingaleMinConfidence: data.martingaleMinConfidence ?? current.martingaleMinConfidence,
      maxSingleStakeUsd: data.maxSingleStakeUsd ?? current.maxSingleStakeUsd,
      dailyStopLossType: data.dailyStopLossType ?? current.dailyStopLossType,
      dailyStopLossValue: data.dailyStopLossValue ?? current.dailyStopLossValue,
      dailyTakeProfitType: data.dailyTakeProfitType ?? current.dailyTakeProfitType,
      dailyTakeProfitValue: data.dailyTakeProfitValue ?? current.dailyTakeProfitValue,
      trailingProfitLockEnabled: data.trailingProfitLockEnabled ?? current.trailingProfitLockEnabled,
      trailingProfitTriggerUsd: data.trailingProfitTriggerUsd ?? current.trailingProfitTriggerUsd,
      trailingProfitLockPct: data.trailingProfitLockPct ?? current.trailingProfitLockPct,
      newsBlackoutEnabled: data.newsBlackoutEnabled ?? current.newsBlackoutEnabled,
      newsBlackoutMins: data.newsBlackoutMins ?? current.newsBlackoutMins,
      autoPruneEnabled: data.autoPruneEnabled ?? current.autoPruneEnabled,
      autoPruneMinWinRate: data.autoPruneMinWinRate ?? current.autoPruneMinWinRate,
      autoPruneWindow: data.autoPruneWindow ?? current.autoPruneWindow,
      calibrationMinWinRate: data.calibrationMinWinRate ?? current.calibrationMinWinRate,
      minPayoutPct: data.minPayoutPct ?? current.minPayoutPct,
      allowedTimeframes: data.allowedTimeframes ?? current.allowedTimeframes,
      tradeMarketScope: data.tradeMarketScope ?? current.tradeMarketScope,
      autoSessionScope: data.autoSessionScope ?? current.autoSessionScope,
      tradingSessions: data.tradingSessions ?? current.tradingSessions,
      telegramEnabled: data.telegramEnabled ?? current.telegramEnabled,
      telegramBotToken: data.telegramBotToken !== undefined ? data.telegramBotToken.trim() : current.telegramBotToken,
      telegramChatId: data.telegramChatId !== undefined ? data.telegramChatId.trim() : current.telegramChatId,
    });

    return NextResponse.json({
      success: true,
      config: {
        ...updated,
        derivDemoToken: maskApiToken(updated.derivDemoToken),
        derivRealToken: maskApiToken(updated.derivRealToken),
        hasDemoToken: Boolean(updated.derivDemoToken),
        hasRealToken: Boolean(updated.derivRealToken),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update binary configuration" },
      { status: 500 }
    );
  }
  });
}
