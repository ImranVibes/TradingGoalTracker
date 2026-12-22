import { getSettingValue, setSettingValue } from "./db";
import { goldScopedKey } from "./goldTenant";

const AI_CONFIG_BASE_KEY = "gold_ai_providers_config_v1";

export interface GoldAiProvider {
  id: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  supportsVision: boolean;
  enabled: boolean;
  priority: number; // lower = tried first
  rateLimitPerMin: number; // 0 = unlimited
  dailyLimit: number; // 0 = unlimited
  cooldownUntil: number; // epoch ms
  requestsToday: number;
  dayKey: string; // YYYY-MM-DD UTC
  lastLatencyMs: number | null;
  lastStatus: number | null;
  lastError: string | null;
  lastUsedAt: number | null;
  totalCalls: number;
  totalFailures: number;
}

export interface GoldAiProviderPublic extends Omit<GoldAiProvider, "apiKey"> {
  hasKey: boolean;
  apiKeyMasked: string;
}

export interface GoldAiConfig {
  gateEnabled: boolean; // default FALSE so live trading is untouched until opted in
  failOpen: boolean; // true = allow trade if all AI providers fail/429
  minConfidence: number; // 0..100
  timeoutMs: number; // 2000..30000
  maxRetriesPerProvider: number; // 0..4
  providers: GoldAiProvider[];
}

export interface GoldAiConfigPublic extends Omit<GoldAiConfig, "providers"> {
  providers: GoldAiProviderPublic[];
}

export interface GoldAiPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
  rateLimitPerMin: number;
  dailyLimit: number;
  note: string;
}

export const GOLD_AI_PRESETS: GoldAiPreset[] = [
  {
    id: "quotum",
    label: "Quotum (Free Queue)",
    baseUrl: "https://api.quotum.org/v1",
    model: "officina-deepseek-v4-1-flash-1214-uncensored",
    supportsVision: false,
    rateLimitPerMin: 10,
    dailyLimit: 0,
    note: "Free DeepSeek V4.1 Flash (text-only; queue may return 429)",
  },
  {
    id: "groq",
    label: "Groq (Ultra-Fast)",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    supportsVision: false,
    rateLimitPerMin: 25,
    dailyLimit: 1000,
    note: "~200–400ms latency — best primary live trade gate",
  },
  {
    id: "gemini",
    label: "Google AI Studio (Gemini)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    supportsVision: true,
    rateLimitPerMin: 15,
    dailyLimit: 1000,
    note: "Supports chart screenshots (vision) + generous free tier",
  },
  {
    id: "openrouter",
    label: "OpenRouter (:free / paid)",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "deepseek/deepseek-chat-v3-0324:free",
    supportsVision: false,
    rateLimitPerMin: 15,
    dailyLimit: 50,
    note: "Access dozens of free or paid models with one key",
  },
  {
    id: "cerebras",
    label: "Cerebras (Fast Free)",
    baseUrl: "https://api.cerebras.ai/v1",
    model: "llama-3.3-70b",
    supportsVision: false,
    rateLimitPerMin: 25,
    dailyLimit: 1000,
    note: "Very fast inference with generous free daily tokens",
  },
  {
    id: "sambanova",
    label: "SambaNova Cloud",
    baseUrl: "https://api.sambanova.ai/v1",
    model: "Meta-Llama-3.3-70B-Instruct",
    supportsVision: false,
    rateLimitPerMin: 15,
    dailyLimit: 500,
    note: "Fast OpenAI-compatible open-weight inference",
  },
  {
    id: "openai",
    label: "OpenAI (ChatGPT)",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    supportsVision: true,
    rateLimitPerMin: 60,
    dailyLimit: 0,
    note: "Paid reliable fallback with screenshot (vision) support",
  },
  {
    id: "ollama",
    label: "Ollama (Local Unlimited)",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-vl:7b",
    supportsVision: true,
    rateLimitPerMin: 0,
    dailyLimit: 0,
    note: "Unlimited local inference (no API cost or rate limits)",
  },
];

export const DEFAULT_GOLD_AI_CONFIG: GoldAiConfig = {
  gateEnabled: false,
  failOpen: true,
  minConfidence: 65,
  timeoutMs: 12000,
  maxRetriesPerProvider: 2,
  providers: [],
};

// Sliding 60-second in-memory request timestamps per provider ID
const rpmWindow = new Map<string, number[]>();

function utcDayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function maskApiKey(key: string): string {
  const clean = (key || "").trim();
  if (!clean) return "";
  if (clean.length <= 8) return "••••" + clean.slice(-2);
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

/**
 * Validates OpenAI-compatible base URL strictly to prevent SSRF.
 * Allows HTTPS public hosts, or explicit localhost/127.0.0.1 for local Ollama.
 */
export function validateAiBaseUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return { ok: false, error: "Base URL is required" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Invalid Base URL format" };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    return { ok: false, error: "Only HTTPS URLs are allowed (or HTTP for localhost Ollama)" };
  }
  if (!isLocal) {
    // Block obvious internal / cloud metadata IP ranges
    const isPrivateIp =
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      host.startsWith("0.") ||
      host === "::1" ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    if (isPrivateIp) {
      return { ok: false, error: "Private or metadata IP addresses are blocked" };
    }
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, "") };
}

export async function getGoldAiConfig(userId?: string): Promise<GoldAiConfig> {
  const key = goldScopedKey(AI_CONFIG_BASE_KEY, userId);
  const saved = await getSettingValue<Partial<GoldAiConfig>>(key);
  if (!saved) return { ...DEFAULT_GOLD_AI_CONFIG, providers: [] };
  const providers = Array.isArray(saved.providers)
    ? saved.providers
        .filter((p) => p && typeof p.id === "string" && typeof p.baseUrl === "string")
        .map((p) => ({
          id: p.id,
          label: String(p.label || p.model || "Custom Provider").slice(0, 64),
          baseUrl: String(p.baseUrl).replace(/\/+$/, ""),
          apiKey: String(p.apiKey || ""),
          model: String(p.model || "").trim().slice(0, 140),
          supportsVision: Boolean(p.supportsVision),
          enabled: p.enabled !== false,
          priority: Number.isFinite(Number(p.priority)) ? Number(p.priority) : 10,
          rateLimitPerMin: Math.max(0, Math.min(600, Math.floor(Number(p.rateLimitPerMin) || 0))),
          dailyLimit: Math.max(0, Math.min(1000000, Math.floor(Number(p.dailyLimit) || 0))),
          cooldownUntil: Number(p.cooldownUntil) || 0,
          requestsToday: Number(p.requestsToday) || 0,
          dayKey: String(p.dayKey || utcDayKey()),
          lastLatencyMs: p.lastLatencyMs ?? null,
          lastStatus: p.lastStatus ?? null,
          lastError: p.lastError ? String(p.lastError).slice(0, 260) : null,
          lastUsedAt: p.lastUsedAt ?? null,
          totalCalls: Number(p.totalCalls) || 0,
          totalFailures: Number(p.totalFailures) || 0,
        }))
    : [];

  return {
    gateEnabled: Boolean(saved.gateEnabled),
    failOpen: saved.failOpen !== false,
    minConfidence: Math.max(0, Math.min(100, Math.round(Number(saved.minConfidence ?? 65)))),
    timeoutMs: Math.max(2000, Math.min(30000, Math.round(Number(saved.timeoutMs ?? 12000)))),
    maxRetriesPerProvider: Math.max(0, Math.min(4, Math.floor(Number(saved.maxRetriesPerProvider ?? 2)))),
    providers,
  };
}

export async function saveGoldAiConfig(cfg: GoldAiConfig, userId?: string): Promise<void> {
  const key = goldScopedKey(AI_CONFIG_BASE_KEY, userId);
  await setSettingValue(key, cfg);
}

export function sanitizeGoldAiConfigForClient(cfg: GoldAiConfig): GoldAiConfigPublic {
  const today = utcDayKey();
  return {
    gateEnabled: cfg.gateEnabled,
    failOpen: cfg.failOpen,
    minConfidence: cfg.minConfidence,
    timeoutMs: cfg.timeoutMs,
    maxRetriesPerProvider: cfg.maxRetriesPerProvider,
    providers: cfg.providers
      .slice()
      .sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label))
      .map(({ apiKey, ...rest }) => ({
        ...rest,
        requestsToday: rest.dayKey === today ? rest.requestsToday : 0,
        hasKey: Boolean(apiKey && apiKey.trim().length > 0),
        apiKeyMasked: maskApiKey(apiKey),
      })),
  };
}

function checkRpmAvailable(providerId: string, limitPerMin: number, now: number): boolean {
  if (limitPerMin <= 0) return true;
  const list = (rpmWindow.get(providerId) || []).filter((t) => now - t < 60_000);
  rpmWindow.set(providerId, list);
  return list.length < limitPerMin;
}

function recordRpmHit(providerId: string, now: number): void {
  const list = (rpmWindow.get(providerId) || []).filter((t) => now - t < 60_000);
  list.push(now);
  rpmWindow.set(providerId, list);
}

function parseRetryAfterMs(headerVal: string | null): number {
  if (!headerVal) return 0;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs > 0) return Math.min(10_000, secs * 1000);
  const dt = Date.parse(headerVal);
  if (Number.isFinite(dt)) return Math.min(10_000, Math.max(0, dt - Date.now()));
  return 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface GoldAiChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface GoldAiCallResult {
  ok: boolean;
  providerId?: string;
  providerLabel?: string;
  model?: string;
  content?: string;
  latencyMs?: number;
  status?: number;
  error?: string;
  attempts: Array<{ provider: string; status: number | null; error?: string; latencyMs: number }>;
}

/**
 * Calls a single OpenAI-compatible provider with timeout and bounded retries.
 */
async function callSingleProvider(
  provider: GoldAiProvider,
  messages: GoldAiChatMessage[],
  opts: { temperature?: number; maxTokens?: number; timeoutMs: number; maxRetries: number }
): Promise<{
  ok: boolean;
  content?: string;
  status: number | null;
  error?: string;
  latencyMs: number;
  cooldownMs: number;
}> {
  const v = validateAiBaseUrl(provider.baseUrl);
  if (!v.ok) {
    return { ok: false, status: null, error: v.error, latencyMs: 0, cooldownMs: 60_000 };
  }
  const hasImages = messages.some(
    (m) => Array.isArray(m.content) && m.content.some((c) => c.type === "image_url")
  );
  const normalizedMessages =
    hasImages && !provider.supportsVision
      ? messages.map((m) => ({
          role: m.role,
          content: Array.isArray(m.content)
            ? m.content
                .filter((c) => c.type === "text")
                .map((c) => (c as { type: "text"; text: string }).text)
                .join("\n")
            : m.content,
        }))
      : messages;

  const endpoint = `${v.url}/chat/completions`;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (provider.apiKey && provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  if (v.url.includes("openrouter.ai")) {
    headers["X-Title"] = "TradingGoalTracker Gold Bot";
  }

  let lastStatus: number | null = null;
  let lastError = "Unknown AI error";
  let totalLatency = 0;

  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      recordRpmHit(provider.id, t0);
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model: provider.model,
          messages: normalizedMessages,
          temperature: opts.temperature ?? 0,
          max_tokens: opts.maxTokens ?? 300,
        }),
      });
      totalLatency = Date.now() - t0;
      lastStatus = res.status;
      const rawText = await res.text();

      if (res.ok) {
        let json: any;
        try {
          json = JSON.parse(rawText);
        } catch {
          return {
            ok: false,
            status: res.status,
            error: "Invalid JSON response from provider",
            latencyMs: totalLatency,
            cooldownMs: 30_000,
          };
        }
        const content = String(json?.choices?.[0]?.message?.content ?? "").trim();
        if (!content) {
          return {
            ok: false,
            status: res.status,
            error: "Provider returned empty message content",
            latencyMs: totalLatency,
            cooldownMs: 15_000,
          };
        }
        return { ok: true, content, status: res.status, latencyMs: totalLatency, cooldownMs: 0 };
      }

      // Extract clean error message
      let parsedMsg = rawText.slice(0, 220);
      try {
        const ej = JSON.parse(rawText);
        parsedMsg = String(ej?.error?.message || ej?.message || parsedMsg).slice(0, 220);
      } catch {}
      lastError = `HTTP ${res.status}: ${parsedMsg}`;

      // Auth / bad request errors should not retry on the same key
      if (res.status === 401 || res.status === 403) {
        return { ok: false, status: res.status, error: lastError, latencyMs: totalLatency, cooldownMs: 10 * 60_000 };
      }
      if (res.status === 400 || res.status === 404) {
        return { ok: false, status: res.status, error: lastError, latencyMs: totalLatency, cooldownMs: 60_000 };
      }

      // 429 or 5xx: retry with backoff + jitter
      const isRetryable = res.status === 429 || res.status >= 500;
      if (isRetryable && attempt < opts.maxRetries) {
        const retryAfter = parseRetryAfterMs(res.headers.get("retry-after"));
        const backoff = Math.min(8000, 700 * Math.pow(2, attempt) + Math.floor(Math.random() * 400));
        await sleep(Math.max(retryAfter, backoff));
        continue;
      }
      const cooldownMs = res.status === 429 ? 60_000 : 30_000;
      return { ok: false, status: res.status, error: lastError, latencyMs: totalLatency, cooldownMs };
    } catch (e: any) {
      totalLatency = Date.now() - t0;
      const isAbort = e?.name === "AbortError";
      lastError = isAbort ? `Timeout after ${opts.timeoutMs}ms` : String(e?.message || "Network error").slice(0, 200);
      lastStatus = null;
      if (attempt < opts.maxRetries) {
        await sleep(600 * Math.pow(2, attempt) + Math.floor(Math.random() * 300));
        continue;
      }
      return { ok: false, status: null, error: lastError, latencyMs: totalLatency, cooldownMs: 30_000 };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: lastStatus, error: lastError, latencyMs: totalLatency, cooldownMs: 30_000 };
}

/**
 * Sends a chat completion request across enabled providers in priority order
 * with automatic rate-limit checks, retries, cooldowns, and failover.
 */
export async function callGoldAiWithFailover(
  messages: GoldAiChatMessage[],
  opts?: {
    userId?: string;
    onlyProviderId?: string;
    requireVision?: boolean;
    temperature?: number;
    maxTokens?: number;
  }
): Promise<GoldAiCallResult> {
  const cfg = await getGoldAiConfig(opts?.userId);
  const now = Date.now();
  const today = utcDayKey(now);
  const attempts: GoldAiCallResult["attempts"] = [];

  const pool = cfg.providers
    .filter((p) => (opts?.onlyProviderId ? p.id === opts.onlyProviderId : p.enabled))
    .filter((p) => (!opts?.requireVision || p.supportsVision))
    .sort((a, b) => a.priority - b.priority);

  if (pool.length === 0) {
    return {
      ok: false,
      error: opts?.onlyProviderId ? "Provider not found" : "No enabled AI providers configured",
      attempts,
    };
  }

  let dirty = false;
  let result: GoldAiCallResult | null = null;

  for (const p of pool) {
    // Reset daily counter on new UTC day
    if (p.dayKey !== today) {
      p.dayKey = today;
      p.requestsToday = 0;
      dirty = true;
    }

    // Skip cooldown providers unless explicitly testing a single provider
    if (!opts?.onlyProviderId && p.cooldownUntil > now) {
      const waitSec = Math.ceil((p.cooldownUntil - now) / 1000);
      attempts.push({ provider: p.label, status: p.lastStatus, error: `Cooldown (${waitSec}s left)`, latencyMs: 0 });
      continue;
    }
    if (!opts?.onlyProviderId && p.dailyLimit > 0 && p.requestsToday >= p.dailyLimit) {
      attempts.push({ provider: p.label, status: 429, error: `Daily limit reached (${p.dailyLimit})`, latencyMs: 0 });
      continue;
    }
    if (!opts?.onlyProviderId && !checkRpmAvailable(p.id, p.rateLimitPerMin, now)) {
      attempts.push({ provider: p.label, status: 429, error: `RPM cap (${p.rateLimitPerMin}/min)`, latencyMs: 0 });
      continue;
    }

    const res = await callSingleProvider(p, messages, {
      temperature: opts?.temperature ?? 0,
      maxTokens: opts?.maxTokens ?? 300,
      timeoutMs: cfg.timeoutMs,
      maxRetries: opts?.onlyProviderId ? 0 : cfg.maxRetriesPerProvider,
    });

    p.totalCalls += 1;
    p.requestsToday += 1;
    p.lastUsedAt = Date.now();
    p.lastLatencyMs = res.latencyMs;
    p.lastStatus = res.status;
    dirty = true;

    if (res.ok) {
      p.lastError = null;
      p.cooldownUntil = 0;
      attempts.push({ provider: p.label, status: res.status, latencyMs: res.latencyMs });
      result = {
        ok: true,
        providerId: p.id,
        providerLabel: p.label,
        model: p.model,
        content: res.content,
        latencyMs: res.latencyMs,
        status: res.status ?? 200,
        attempts,
      };
      break;
    } else {
      p.totalFailures += 1;
      p.lastError = res.error || "Request failed";
      if (!opts?.onlyProviderId) {
        p.cooldownUntil = Date.now() + res.cooldownMs;
      }
      attempts.push({ provider: p.label, status: res.status, error: res.error, latencyMs: res.latencyMs });
    }
  }

  if (dirty) {
    await saveGoldAiConfig(cfg, opts?.userId);
  }

  if (result) return result;
  const lastErr = attempts[attempts.length - 1]?.error || "All AI providers failed or are rate-limited";
  return { ok: false, error: lastErr, attempts };
}

export interface GoldAiTradeDecision {
  allow: boolean;
  decision: "TRADE" | "SKIP" | "BYPASS";
  confidence: number;
  reason: string;
  suggestedZone?: string;
  providerLabel?: string;
  model?: string;
  latencyMs?: number;
}

function parseTradeDecisionJson(raw: string): {
  decision: "TRADE" | "SKIP";
  confidence: number;
  reason: string;
  suggestedZone?: string;
} | null {
  const cleaned = raw.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const obj = JSON.parse(match[0]);
    const rawDec = String(obj?.decision || "").toUpperCase();
    const decision = rawDec === "TRADE" || rawDec === "BUY" || rawDec === "SELL" || rawDec === "YES" ? "TRADE" : "SKIP";
    const confidence = Math.max(0, Math.min(100, Math.round(Number(obj?.confidence ?? 50))));
    const reason = String(obj?.reason || "").slice(0, 220) || "No reason returned";
    const suggestedZone = obj?.suggestedZone ? String(obj.suggestedZone).slice(0, 80) : undefined;
    return { decision, confidence, reason, suggestedZone };
  } catch {
    return null;
  }
}

/**
 * Evaluates a forming Gold trade setup using the configured multi-provider AI pool.
 * If gateEnabled is false, returns BYPASS immediately with zero API calls.
 */
export async function evaluateHeadsUpWithAi(
  context: {
    symbol: string;
    side: "BUY" | "SELL";
    timeframe: string;
    strategy: string;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    session: string;
    indicatorsSummary: string;
    newsSummary?: string;
    imageDataUrl?: string;
  },
  userId?: string
): Promise<GoldAiTradeDecision> {
  const cfg = await getGoldAiConfig(userId);
  if (!cfg.gateEnabled) {
    return { allow: true, decision: "BYPASS", confidence: 100, reason: "AI gate disabled" };
  }

  const promptText = [
    `Analyze this forming ${context.symbol} (${context.timeframe}) ${context.side} trade setup.`,
    `Strategy: ${context.strategy} | Session: ${context.session}`,
    `Entry: ${context.entryPrice} | SL: ${context.stopLoss} | TP: ${context.takeProfit}`,
    `Indicators & Price Context: ${context.indicatorsSummary}`,
    context.newsSummary ? `Recent/Upcoming News: ${context.newsSummary}` : "News: None relevant within ±2h.",
    `Respond strictly as JSON ONLY (no markdown): {"decision":"TRADE"|"SKIP","confidence":0-100,"reason":"short reason","suggestedZone":"optional price zone"}`,
  ].join("\n");

  const userContent: string | ChatContentPart[] = context.imageDataUrl
    ? [
        { type: "text", text: promptText },
        { type: "image_url", image_url: { url: context.imageDataUrl } },
      ]
    : promptText;

  const res = await callGoldAiWithFailover(
    [
      {
        role: "system",
        content:
          "You are a quantitative XAU/USD trade analyst. Judge setups objectively based on structure, volatility, and risk/reward. Output valid JSON only.",
      },
      { role: "user", content: userContent },
    ],
    { userId, maxTokens: 220, temperature: 0 }
  );

  if (!res.ok || !res.content) {
    return {
      allow: cfg.failOpen,
      decision: "BYPASS",
      confidence: 0,
      reason: `AI unavailable (${res.error || "error"}) — ${cfg.failOpen ? "fail-open allowed" : "fail-closed blocked"}`,
    };
  }

  const parsed = parseTradeDecisionJson(res.content);
  if (!parsed) {
    return {
      allow: cfg.failOpen,
      decision: "BYPASS",
      confidence: 0,
      reason: `Unparseable AI reply — ${cfg.failOpen ? "fail-open allowed" : "fail-closed blocked"}`,
      providerLabel: res.providerLabel,
      model: res.model,
      latencyMs: res.latencyMs,
    };
  }

  const allow = parsed.decision === "TRADE" && parsed.confidence >= cfg.minConfidence;
  return {
    allow,
    decision: parsed.decision,
    confidence: parsed.confidence,
    reason: parsed.reason,
    suggestedZone: parsed.suggestedZone,
    providerLabel: res.providerLabel,
    model: res.model,
    latencyMs: res.latencyMs,
  };
}
