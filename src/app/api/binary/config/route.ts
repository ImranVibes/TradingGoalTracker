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

export const dynamic = "force-dynamic";

const ConfigUpdateSchema = z.object({
  action: z.enum(["save", "test_connection", "disconnect_deriv"]).optional(),
  accountMode: z.enum(["LOCAL", "DERIV"]).optional(),
  derivAppId: z.string().max(32).optional(),
  derivApiToken: z.string().max(256).optional(),
  autoTradeEnabled: z.boolean().optional(),
  symbol: z.string().min(2).max(24).optional(),
  expiryMinutes: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5)]).optional(),
  strategy: z
    .enum(["AUTO_ENSEMBLE", "SNAPBACK_REVERSAL", "MOMENTUM_SURGE", "SQUEEZE_BREAKOUT"])
    .optional(),
  stakeUsd: z.number().min(1).max(10000).optional(),
  stakeMode: z.enum(["FIXED", "CAPPED_MARTINGALE"]).optional(),
  martingaleMaxSteps: z.number().int().min(1).max(4).optional(),
  minConfidence: z.number().min(50).max(95).optional(),
  maxConcurrentTrades: z.number().int().min(1).max(5).optional(),
  cooldownSeconds: z.number().int().min(10).max(600).optional(),
  maxDailyLossUsd: z.number().min(10).max(100000).optional(),
  maxDailyProfitUsd: z.number().min(10).max(100000).optional(),
  maxConsecutiveLosses: z.number().int().min(1).max(15).optional(),
});

export async function POST(req: NextRequest) {
  try {
    startBinaryBackgroundWorker();
    const raw = await req.json();
    const parsed = ConfigUpdateSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid configuration payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const current = await getBinaryBotConfig();

    if (data.action === "disconnect_deriv") {
      const updated = await saveBinaryBotConfig({
        derivApiToken: "",
        derivAccountInfo: null,
        accountMode: "LOCAL",
        autoTradeEnabled: false,
      });
      return NextResponse.json({
        success: true,
        config: {
          ...updated,
          derivApiToken: "",
          hasDerivToken: false,
        },
      });
    }

    // Ignore masked placeholder token if user didn't re-type it
    const incomingToken =
      data.derivApiToken !== undefined && !data.derivApiToken.startsWith("••••")
        ? data.derivApiToken.trim()
        : undefined;

    const appIdToUse = (data.derivAppId ?? current.derivAppId).trim() || DEFAULT_DERIV_APP_ID;
    const tokenToUse = incomingToken !== undefined ? incomingToken : current.derivApiToken;

    if (data.action === "test_connection") {
      if (!tokenToUse) {
        return NextResponse.json(
          { success: false, error: "Please enter your Deriv API Token first." },
          { status: 400 }
        );
      }
      const accountInfo = await verifyDerivCredentials(appIdToUse, tokenToUse);
      const updated = await saveBinaryBotConfig({
        ...data,
        derivAppId: appIdToUse,
        derivApiToken: tokenToUse,
        derivAccountInfo: accountInfo,
      });

      const state = await getBinaryEngineState();
      state.activityLog.unshift({
        id: `conn_${Date.now()}`,
        timestamp: Date.now(),
        level: "INFO",
        message: `Connected Deriv ${accountInfo.isVirtual ? "Demo" : "Real"} account ${accountInfo.loginid} (${accountInfo.currency} ${accountInfo.balance.toFixed(2)})`,
      });
      await saveBinaryEngineState(state);

      return NextResponse.json({
        success: true,
        accountInfo,
        config: {
          ...updated,
          derivApiToken: maskApiToken(updated.derivApiToken),
          hasDerivToken: Boolean(updated.derivApiToken),
        },
      });
    }

    // Regular save: if a new token was provided, also verify it automatically
    let verifiedInfo = current.derivAccountInfo;
    if (incomingToken && incomingToken.length > 4) {
      verifiedInfo = await verifyDerivCredentials(appIdToUse, incomingToken);
    }

    if (data.accountMode === "DERIV" && !tokenToUse) {
      return NextResponse.json(
        { success: false, error: "Connect a Deriv API Token before switching to Deriv Account mode." },
        { status: 400 }
      );
    }

    const updated = await saveBinaryBotConfig({
      accountMode: data.accountMode ?? current.accountMode,
      derivAppId: appIdToUse,
      derivApiToken: tokenToUse,
      derivAccountInfo: verifiedInfo,
      autoTradeEnabled: data.autoTradeEnabled ?? current.autoTradeEnabled,
      symbol: data.symbol ?? current.symbol,
      expiryMinutes: data.expiryMinutes ?? current.expiryMinutes,
      strategy: data.strategy ?? current.strategy,
      stakeUsd: data.stakeUsd ?? current.stakeUsd,
      stakeMode: data.stakeMode ?? current.stakeMode,
      martingaleMaxSteps: data.martingaleMaxSteps ?? current.martingaleMaxSteps,
      minConfidence: data.minConfidence ?? current.minConfidence,
      maxConcurrentTrades: data.maxConcurrentTrades ?? current.maxConcurrentTrades,
      cooldownSeconds: data.cooldownSeconds ?? current.cooldownSeconds,
      maxDailyLossUsd: data.maxDailyLossUsd ?? current.maxDailyLossUsd,
      maxDailyProfitUsd: data.maxDailyProfitUsd ?? current.maxDailyProfitUsd,
      maxConsecutiveLosses: data.maxConsecutiveLosses ?? current.maxConsecutiveLosses,
    });

    return NextResponse.json({
      success: true,
      config: {
        ...updated,
        derivApiToken: maskApiToken(updated.derivApiToken),
        hasDerivToken: Boolean(updated.derivApiToken),
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update binary configuration" },
      { status: 500 }
    );
  }
}
