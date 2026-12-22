import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withQuotexTenant } from "@/lib/quotexAuth";
import {
  callQuotexBridge,
  getQxSsidForMode,
  loadQuotexConfigAsync,
  saveQuotexConfigAsync,
  toQxConfigView,
  type QuotexAccountMode,
} from "@/lib/quotexBridge";

export const dynamic = "force-dynamic";

const ConnectSchema = z.object({
  action: z.enum(["connect", "switch_mode", "save_prefs"]).optional().default("connect"),
  ssid: z.string().max(8000).optional(),
  accountMode: z.enum(["DEMO", "REAL"]).optional(),
  activeSymbol: z.string().regex(/^[A-Za-z0-9_]{3,20}$/).optional(),
  defaultStakeUsd: z.number().min(1).max(20000).optional(),
  defaultDurationSec: z.number().int().min(5).max(14400).optional(),
  minPayoutPct: z.number().min(50).max(100).optional(),
  includeOtc: z.boolean().optional(),
  monitorPairs: z.array(z.string().regex(/^[A-Za-z0-9_]{3,20}$/)).max(16).optional(),
});

export async function POST(req: NextRequest) {
  return withQuotexTenant(req, async () => {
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
    const existing = await loadQuotexConfigAsync();
    const pastedSsid = (data.ssid || "").trim();
    const nextMode: QuotexAccountMode = data.accountMode ?? existing.accountMode;

    const saved = await saveQuotexConfigAsync({
      accountMode: nextMode,
      ssid: pastedSsid || getQxSsidForMode(existing, nextMode),
      activeSymbol: data.activeSymbol ?? existing.activeSymbol,
      defaultStakeUsd: data.defaultStakeUsd ?? existing.defaultStakeUsd,
      defaultDurationSec: data.defaultDurationSec ?? existing.defaultDurationSec,
      minPayoutPct: data.minPayoutPct ?? existing.minPayoutPct,
      includeOtc: data.includeOtc ?? existing.includeOtc,
      monitorPairs: data.monitorPairs ?? existing.monitorPairs,
    });

    // Saving preferences only (no bridge action).
    if (data.action === "save_prefs") {
      return NextResponse.json({ ok: true, config: toQxConfigView(saved) });
    }

    const activeSsid = getQxSsidForMode(saved, nextMode);
    if (!activeSsid) {
      // Mode switched but no SSID for it yet: leave the bridge as is.
      return NextResponse.json({
        ok: true,
        switchedOnly: true,
        config: toQxConfigView(saved),
      });
    }

    if (data.action === "switch_mode" && pastedSsid) {
      await saveQuotexConfigAsync({ ssid: pastedSsid, accountMode: nextMode });
    }

    // If bridge is already connected in this mode with this SSID we still call /connect:
    // it re-validates the session and returns fresh balance / assets.
    const bridge = await callQuotexBridge<Record<string, any>>("/connect", {
      method: "POST",
      body: JSON.stringify({ ssid: activeSsid, accountMode: nextMode }),
      signal: AbortSignal.timeout(60000),
    });
    const freshConfig = await loadQuotexConfigAsync();
    if (!bridge.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: bridge.data?.error || `Quotex bridge connect failed (${bridge.status})`,
          config: toQxConfigView(freshConfig),
          bridge: bridge.data,
          saved: true,
        },
        { status: 400 }
      );
    }
    return NextResponse.json({
      ok: true,
      config: toQxConfigView(freshConfig),
      bridge: bridge.data,
    });
  });
}
