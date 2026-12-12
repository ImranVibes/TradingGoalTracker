import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withBinaryTenant } from "@/lib/binaryAuth";
import {
  callPocketOptionBridge,
  loadPocketOptionConfig,
  maskSsid,
  savePocketOptionConfig,
} from "@/lib/pocketOptionBridge";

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
    const existing = loadPocketOptionConfig();
    const nextSsid = data.ssid !== undefined && data.ssid.trim() ? data.ssid.trim() : existing.ssid;
    const detectedMode = data.ssid?.trim() && data.autoDetectMode !== false ? detectModeFromSsid(nextSsid) : null;
    const nextMode = detectedMode ?? data.accountMode ?? existing.accountMode;
    const nextTournamentId =
      data.tournamentId !== undefined ? data.tournamentId.trim() : existing.tournamentId;

    const saved = savePocketOptionConfig({
      ssid: nextSsid,
      accountMode: nextMode,
      tournamentId: nextTournamentId,
      activeSymbol: data.activeSymbol ?? existing.activeSymbol,
      defaultStakeUsd: data.defaultStakeUsd ?? existing.defaultStakeUsd,
      defaultDurationSec: data.defaultDurationSec ?? existing.defaultDurationSec,
    });

    if (data.action === "save_prefs") {
      return NextResponse.json({
        ok: true,
        config: {
          accountMode: saved.accountMode,
          hasSsid: Boolean(saved.ssid),
          maskedSsid: maskSsid(saved.ssid),
          tournamentId: saved.tournamentId,
          activeSymbol: saved.activeSymbol,
          defaultStakeUsd: saved.defaultStakeUsd,
          defaultDurationSec: saved.defaultDurationSec,
        },
      });
    }

    if (!saved.ssid) {
      return NextResponse.json(
        { error: "Paste your Pocket Option SSID first." },
        { status: 400 }
      );
    }

    const endpoint = data.action === "switch_mode" ? "/switch-mode" : "/connect";
    const bridge = await callPocketOptionBridge<Record<string, unknown>>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        ssid: saved.ssid,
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

    return NextResponse.json(
      {
        ok: bridge.ok,
        saved: true,
        ...(bridgeError ? { error: bridgeError } : {}),
        config: {
          accountMode: saved.accountMode,
          hasSsid: Boolean(saved.ssid),
          maskedSsid: maskSsid(saved.ssid),
          tournamentId: saved.tournamentId,
          activeSymbol: saved.activeSymbol,
          defaultStakeUsd: saved.defaultStakeUsd,
          defaultDurationSec: saved.defaultDurationSec,
        },
        bridge: bridge.data,
      },
      { status: bridge.ok ? 200 : bridge.status }
    );
    } catch (err: any) {
      return NextResponse.json(
        { ok: false, error: err?.message || "Unexpected error connecting to Pocket Option" },
        { status: 500 }
      );
    }
  });
}
