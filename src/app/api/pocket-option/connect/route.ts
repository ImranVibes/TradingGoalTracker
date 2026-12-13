import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withBinaryTenant } from "@/lib/binaryAuth";
import {
  callPocketOptionBridge,
  getSsidForMode,
  loadPocketOptionConfigAsync,
  savePocketOptionConfigAsync,
  toPoConfigView,
} from "@/lib/pocketOptionBridge";
import { notifyPocketOptionError } from "@/lib/binaryTelegram";

export const dynamic = "force-dynamic";

const ConnectSchema = z.object({
  action: z.enum(["connect", "switch_mode", "save_prefs"]).optional().default("connect"),
  ssid: z.string().max(4000).optional(),
  accountMode: z.enum(["DEMO", "REAL", "TOURNAMENT"]).optional(),
  autoDetectMode: z.boolean().optional(),
  tournamentId: z.string().max(64).optional(),
  activeSymbol: z.string().regex(/^[#A-Za-z0-9_/-]{3,24}$/).optional(),
  defaultStakeUsd: z.number().min(1).max(20000).optional(),
  defaultDurationSec: z.number().int().min(5).max(14400).optional(),
});

function detectModeFromSsid(rawSsid: string): "DEMO" | "REAL" | "TOURNAMENT" | null {
  const s = (rawSsid || "").trim();
  if (!s.startsWith('42["auth",') || !s.endsWith("]")) return null;
  try {
    const inner = s.slice('42["auth",'.length, -1);
    const parsed = JSON.parse(inner);
    if (!parsed || typeof parsed !== "object") return null;
    if (
      Number(parsed.isTournament) === 1 ||
      parsed.tournamentId ||
      (typeof parsed.currentUrl === "string" && parsed.currentUrl.toLowerCase().includes("tournament"))
    ) {
      return "TOURNAMENT";
    }
    if (Number(parsed.isDemo) === 1) return "DEMO";
    if (Number(parsed.isDemo) === 0) return "REAL";
  } catch {
    // ignore malformed auth JSON
  }
  return null;
}

export async function POST(req: NextRequest) {
  return withBinaryTenant(req, async () => {
    try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = ConnectSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid request payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const existing = await loadPocketOptionConfigAsync();
    const pastedSsid = data.ssid?.trim() || "";
    const detectedMode =
      pastedSsid && data.autoDetectMode !== false ? detectModeFromSsid(pastedSsid) : null;
    const nextMode = data.action === "switch_mode"
      ? (data.accountMode ?? existing.accountMode)
      : (detectedMode ?? data.accountMode ?? existing.accountMode);

    const nextSsidForMode = pastedSsid || getSsidForMode(existing, nextMode);
    const nextTournamentId =
      data.tournamentId !== undefined ? data.tournamentId.trim() : existing.tournamentId;

    const saved = await savePocketOptionConfigAsync({
      accountMode: nextMode,
      ssid: nextSsidForMode,
      ssids: {
        ...existing.ssids,
        ...(pastedSsid ? { [nextMode]: pastedSsid } : {}),
      },
      tournamentId: nextTournamentId,
      activeSymbol: data.activeSymbol ?? existing.activeSymbol,
      defaultStakeUsd: data.defaultStakeUsd ?? existing.defaultStakeUsd,
      defaultDurationSec: data.defaultDurationSec ?? existing.defaultDurationSec,
    });

    if (data.action === "save_prefs") {
      return NextResponse.json({
        ok: true,
        saved: true,
        config: toPoConfigView(saved),
      });
    }

    if (!nextSsidForMode) {
      if (data.action === "switch_mode") {
        return NextResponse.json({
          ok: true,
          switchedOnly: true,
          config: toPoConfigView(saved),
          bridge: null,
        });
      }
      return NextResponse.json(
        { error: `Paste your ${nextMode} Pocket Option SSID first.`, config: toPoConfigView(saved) },
        { status: 400 }
      );
    }

    const endpoint = data.action === "switch_mode" ? "/switch-mode" : "/connect";
    const bridge = await callPocketOptionBridge<Record<string, unknown>>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        ssid: nextSsidForMode,
        accountMode: saved.accountMode,
        tournamentId: saved.tournamentId || undefined,
      }),
    });

    const bridgeError =
      !bridge.ok && typeof bridge.data?.error === "string"
        ? bridge.data.error
        : !bridge.ok
          ? "Pocket Option bridge connection failed"
          : undefined;

    if (bridgeError) {
      void notifyPocketOptionError(`SSID Connect (${saved.accountMode})`, bridgeError);
    }

    return NextResponse.json(
      {
        ok: bridge.ok,
        saved: true,
        ...(bridgeError ? { error: bridgeError } : {}),
        config: toPoConfigView(saved),
        bridge: bridge.data,
      },
      { status: bridge.ok ? 200 : bridge.status }
    );
    } catch (err: any) {
      const errMsg = err?.message || "Unexpected error connecting to Pocket Option";
      void notifyPocketOptionError("SSID Connect Exception", errMsg);
      return NextResponse.json(
        { ok: false, error: errMsg },
        { status: 500 }
      );
    }
  });
}
