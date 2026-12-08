import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getBinaryBotConfig, saveBinaryBotConfig } from "@/lib/binaryEngineRunner";
import {
  deleteCustomBinaryPreset,
  getBinaryPresetById,
  listBinaryPresets,
  saveCustomBinaryPreset,
} from "@/lib/binaryPresets";
import { withBinaryTenant } from "@/lib/binaryAuth";

export const dynamic = "force-dynamic";

const PresetActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save"),
    name: z.string().min(1).max(64),
    description: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal("apply"),
    presetId: z.string().min(1).max(80),
  }),
  z.object({
    action: z.literal("delete"),
    presetId: z.string().min(1).max(80),
  }),
]);

export async function GET(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const presets = await listBinaryPresets();
    return NextResponse.json({ success: true, presets });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load presets" },
      { status: 500 }
    );
  }
  });
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
  try {
    const body = await req.json();
    const parsed = PresetActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Invalid preset request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (data.action === "save") {
      const current = await getBinaryBotConfig();
      const preset = await saveCustomBinaryPreset(data.name, data.description || "", current);
      const presets = await listBinaryPresets();
      return NextResponse.json({ success: true, preset, presets });
    }

    if (data.action === "apply") {
      const preset = await getBinaryPresetById(data.presetId);
      if (!preset) {
        return NextResponse.json({ success: false, error: "Preset not found" }, { status: 404 });
      }
      const updated = await saveBinaryBotConfig({
        activeSymbol: preset.activeSymbol || preset.symbolConfigs[0]?.symbol || "R_100",
        activeTimeframe: preset.activeTimeframe || "5m",
        symbolConfigs: preset.symbolConfigs,
        executionMode: preset.executionMode,
        minConfidence: preset.minConfidence,
        calibrationMinWinRate: preset.calibrationMinWinRate,
        minPayoutPct: preset.minPayoutPct,
        allowedTimeframes: preset.allowedTimeframes,
        tradeMarketScope: preset.tradeMarketScope,
        autoSessionScope: preset.autoSessionScope,
      });
      return NextResponse.json({ success: true, applied: preset, config: updated });
    }

    if (data.action === "delete") {
      const removed = await deleteCustomBinaryPreset(data.presetId);
      if (!removed) {
        return NextResponse.json({ success: false, error: "Preset not found" }, { status: 404 });
      }
      const presets = await listBinaryPresets();
      return NextResponse.json({ success: true, presets });
    }

    return NextResponse.json({ success: false, error: "Unsupported action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Preset operation failed" },
      { status: 500 }
    );
  }
  });
}
