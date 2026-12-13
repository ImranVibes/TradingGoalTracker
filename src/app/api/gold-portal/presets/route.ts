import { NextRequest, NextResponse } from "next/server";
import { requireGoldUser } from "@/lib/goldSession";
import { deleteGoldPreset, listGoldPresets, saveGoldPreset } from "@/lib/goldPresets";
import { getGoldPortalConfig, saveGoldPortalConfig } from "@/lib/goldEngine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const presets = await listGoldPresets(auth.user.id);
    return NextResponse.json({ success: true, presets });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load presets" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldUser(req);
    if (!auth.ok) return auth.response;
    const body = await req.json();

    if (body.action === "save") {
      const current = await getGoldPortalConfig(auth.user.id);
      const presets = await saveGoldPreset(
        {
          id: typeof body.id === "string" ? body.id : undefined,
          name: String(body.name || "").trim(),
          note: typeof body.note === "string" ? body.note.slice(0, 140) : undefined,
          config: {
            timeframe: body.config?.timeframe ?? current.timeframe,
            enabledTimeframes: body.config?.enabledTimeframes ?? current.enabledTimeframes,
            enabledStrategies: body.config?.enabledStrategies ?? current.enabledStrategies,
            strategiesByTimeframe: body.config?.strategiesByTimeframe ?? current.strategiesByTimeframe,
            minConfirmingStrategies: body.config?.minConfirmingStrategies ?? current.minConfirmingStrategies ?? 1,
            frequency: body.config?.frequency ?? current.frequency,
            riskPerTradePct: body.config?.riskPerTradePct ?? current.riskPerTradePct,
            defaultRrRatio: body.config?.defaultRrRatio ?? current.defaultRrRatio,
            atrSlMultiplier: body.config?.atrSlMultiplier ?? current.atrSlMultiplier,
            cooldownMinutes: body.config?.cooldownMinutes ?? current.cooldownMinutes,
            skipDeadChop: body.config?.skipDeadChop ?? current.skipDeadChop,
          },
        },
        auth.user.id
      );
      return NextResponse.json({ success: true, presets });
    }

    if (body.action === "load") {
      const id = String(body.id || "");
      const presets = await listGoldPresets(auth.user.id);
      const found = presets.find((p) => p.id === id);
      if (!found) {
        return NextResponse.json({ success: false, error: "Preset not found" }, { status: 404 });
      }
      const updated = await saveGoldPortalConfig(
        {
          ...found.config,
        },
        auth.user.id
      );
      return NextResponse.json({ success: true, preset: found, config: updated });
    }

    if (body.action === "delete") {
      const id = String(body.id || "");
      const presets = await deleteGoldPreset(id, auth.user.id);
      return NextResponse.json({ success: true, presets });
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Preset operation failed" },
      { status: 500 }
    );
  }
}
