import { NextRequest, NextResponse } from "next/server";
import { requireGoldAdmin } from "@/lib/goldSession";
import {
  GOLD_AI_PRESETS,
  callGoldAiWithFailover,
  getGoldAiConfig,
  sanitizeGoldAiConfigForClient,
  saveGoldAiConfig,
  validateAiBaseUrl,
  type GoldAiProvider,
} from "@/lib/goldAiProviders";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const cfg = await getGoldAiConfig(auth.user?.id);
    return NextResponse.json({
      success: true,
      config: sanitizeGoldAiConfigForClient(cfg),
      presets: GOLD_AI_PRESETS,
    });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message || "Failed to load AI provider settings" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireGoldAdmin(req);
    if (!auth.ok) return auth.response;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid JSON body" }, { status: 400 });
    }

    const userId = auth.user?.id;
    const action = String(body.action || "");
    const cfg = await getGoldAiConfig(userId);

    if (action === "save_settings") {
      if (typeof body.gateEnabled === "boolean") cfg.gateEnabled = body.gateEnabled;
      if (typeof body.failOpen === "boolean") cfg.failOpen = body.failOpen;
      if (body.minConfidence !== undefined) {
        cfg.minConfidence = Math.max(0, Math.min(100, Math.round(Number(body.minConfidence) || 65)));
      }
      if (body.timeoutMs !== undefined) {
        cfg.timeoutMs = Math.max(2000, Math.min(30000, Math.round(Number(body.timeoutMs) || 12000)));
      }
      if (body.maxRetriesPerProvider !== undefined) {
        cfg.maxRetriesPerProvider = Math.max(0, Math.min(4, Math.floor(Number(body.maxRetriesPerProvider) || 0)));
      }
      await saveGoldAiConfig(cfg, userId);
      return NextResponse.json({ success: true, config: sanitizeGoldAiConfigForClient(cfg) });
    }

    if (action === "upsert_provider") {
      const p = body.provider || {};
      const urlCheck = validateAiBaseUrl(String(p.baseUrl || ""));
      if (!urlCheck.ok) {
        return NextResponse.json({ success: false, error: urlCheck.error }, { status: 400 });
      }
      const model = String(p.model || "").trim().slice(0, 140);
      if (!model) {
        return NextResponse.json({ success: false, error: "Model name is required" }, { status: 400 });
      }
      const label = String(p.label || model).trim().slice(0, 64);
      const id = String(p.id || "").trim() || `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existingIdx = cfg.providers.findIndex((x) => x.id === id);
      const incomingKey = typeof p.apiKey === "string" ? p.apiKey.trim() : "";

      if (existingIdx >= 0) {
        const prev = cfg.providers[existingIdx];
        cfg.providers[existingIdx] = {
          ...prev,
          label,
          baseUrl: urlCheck.url,
          model,
          apiKey: incomingKey || prev.apiKey, // keep saved key if edit leaves it blank
          supportsVision: Boolean(p.supportsVision),
          enabled: p.enabled !== false,
          priority: Math.max(1, Math.min(999, Math.floor(Number(p.priority ?? prev.priority) || 10))),
          rateLimitPerMin: Math.max(0, Math.min(600, Math.floor(Number(p.rateLimitPerMin ?? prev.rateLimitPerMin) || 0))),
          dailyLimit: Math.max(0, Math.min(1000000, Math.floor(Number(p.dailyLimit ?? prev.dailyLimit) || 0))),
          cooldownUntil: 0,
        };
      } else {
        const next: GoldAiProvider = {
          id,
          label,
          baseUrl: urlCheck.url,
          apiKey: incomingKey,
          model,
          supportsVision: Boolean(p.supportsVision),
          enabled: p.enabled !== false,
          priority: Math.max(1, Math.min(999, Math.floor(Number(p.priority ?? cfg.providers.length * 10 + 10) || 10))),
          rateLimitPerMin: Math.max(0, Math.min(600, Math.floor(Number(p.rateLimitPerMin) || 0))),
          dailyLimit: Math.max(0, Math.min(1000000, Math.floor(Number(p.dailyLimit) || 0))),
          cooldownUntil: 0,
          requestsToday: 0,
          dayKey: new Date().toISOString().slice(0, 10),
          lastLatencyMs: null,
          lastStatus: null,
          lastError: null,
          lastUsedAt: null,
          totalCalls: 0,
          totalFailures: 0,
        };
        cfg.providers.push(next);
      }

      await saveGoldAiConfig(cfg, userId);
      return NextResponse.json({ success: true, config: sanitizeGoldAiConfigForClient(cfg) });
    }

    if (action === "toggle_provider") {
      const id = String(body.id || "");
      const target = cfg.providers.find((x) => x.id === id);
      if (!target) return NextResponse.json({ success: false, error: "Provider not found" }, { status: 404 });
      target.enabled = Boolean(body.enabled);
      await saveGoldAiConfig(cfg, userId);
      return NextResponse.json({ success: true, config: sanitizeGoldAiConfigForClient(cfg) });
    }

    if (action === "delete_provider") {
      const id = String(body.id || "");
      cfg.providers = cfg.providers.filter((x) => x.id !== id);
      await saveGoldAiConfig(cfg, userId);
      return NextResponse.json({ success: true, config: sanitizeGoldAiConfigForClient(cfg) });
    }

    if (action === "reset_cooldown") {
      const id = String(body.id || "");
      const target = cfg.providers.find((x) => x.id === id);
      if (target) {
        target.cooldownUntil = 0;
        target.lastError = null;
        await saveGoldAiConfig(cfg, userId);
      }
      return NextResponse.json({ success: true, config: sanitizeGoldAiConfigForClient(cfg) });
    }

    if (action === "test_provider" || action === "test_failover") {
      const testResult = await callGoldAiWithFailover(
        [{ role: "user", content: 'Reply strictly with JSON: {"ok":true,"note":"ready"}' }],
        {
          userId,
          onlyProviderId: action === "test_provider" ? String(body.id || "") : undefined,
          maxTokens: 60,
          temperature: 0,
        }
      );
      const refreshed = await getGoldAiConfig(userId);
      return NextResponse.json({
        success: true,
        testResult,
        config: sanitizeGoldAiConfigForClient(refreshed),
      });
    }

    return NextResponse.json({ success: false, error: `Unknown action: ${action}` }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message || "AI provider request failed" },
      { status: 500 }
    );
  }
}
