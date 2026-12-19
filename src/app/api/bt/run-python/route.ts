import { NextRequest, NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { requireGoldUser } from "@/lib/goldSession";
import { loadCandlesRange, resampleCandles } from "@/lib/btDataStore";
import { simulateSignals } from "@/lib/btEngine";
import { BT_TIMEFRAMES, type BtRunOptions, type BtTimeframe } from "@/lib/btTypes";

export const dynamic = "force-dynamic";

const BLOCKED_PY_RE = /\b(import\s+os|from\s+os|import\s+sys|from\s+sys|import\s+subprocess|from\s+subprocess|import\s+socket|import\s+urllib|import\s+requests|import\s+shutil|import\s+pathlib|__import__|eval\s*\(|exec\s*\(|open\s*\()\b/i;

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });

  try {
    const body = await req.json();
    const code = String(body.code || "");
    if (!code.trim()) return NextResponse.json({ success: false, error: "Python script is empty" }, { status: 400 });
    if (BLOCKED_PY_RE.test(code)) {
      return NextResponse.json({ success: false, error: "Blocked unsafe Python import/call (os, sys, subprocess, socket, requests, open, eval, exec are disallowed)." }, { status: 400 });
    }

    const symbol = String(body.symbol || "XAUUSD").toUpperCase();
    const tfRaw = String(body.timeframe || "5m") as BtTimeframe;
    const timeframe: BtTimeframe = BT_TIMEFRAMES.includes(tfRaw) ? tfRaw : "5m";
    const fromTime = body.fromTime ? Number(body.fromTime) : undefined;
    const toTime = body.toTime ? Number(body.toTime) : undefined;
    const inputs = body.inputs && typeof body.inputs === "object" ? body.inputs : {};

    const raw1m = loadCandlesRange(symbol, fromTime, toTime);
    const candles = resampleCandles(raw1m, timeframe).slice(-5000);
    if (candles.length < 20) {
      return NextResponse.json({ success: false, error: "Not enough candles. Sync data first." }, { status: 400 });
    }

    const opts: BtRunOptions = {
      initialBalance: Math.max(10, Number(body.options?.initialBalance ?? 100)),
      lotSize: Math.max(0.01, Number(body.options?.lotSize ?? 0.01)),
      brokerProfileId: String(body.options?.brokerProfileId ?? "axi_premium"),
      isOosSplitPct: Number(body.options?.isOosSplitPct ?? 70),
      newsFilterEnabled: Boolean(body.options?.newsFilterEnabled ?? false),
      newsHighMins: Number(body.options?.newsHighMins ?? 45),
      newsMedMins: Number(body.options?.newsMedMins ?? 15),
      lossStreakPauseEnabled: Boolean(body.options?.lossStreakPauseEnabled ?? false),
      lossStreakPauseAfter: Number(body.options?.lossStreakPauseAfter ?? 3),
      lossStreakPauseHours: Number(body.options?.lossStreakPauseHours ?? 4),
    };

    const wrapper = [
      "import json, sys, math",
      "payload = json.loads(sys.stdin.read())",
      "candles = payload['candles']",
      "inputs = payload['inputs']",
      "result = {}",
      code,
      "print(json.dumps(result))",
    ].join("\n");

    const startMs = Date.now();
    const out = await new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
      const pyBin = process.platform === "win32" ? "python" : "python3";
      const child = spawn(pyBin, ["-I", "-c", wrapper], {
        stdio: ["pipe", "pipe", "pipe"],
        env: { NODE_ENV: process.env.NODE_ENV || "production" },
      });
      let stdout = "", stderr = "";
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        resolve({ ok: false, stdout, stderr: "Python execution timed out (15s limit)" });
      }, 15000);
      child.stdout.on("data", (d) => { stdout += d.toString(); if (stdout.length > 5_000_000) child.kill("SIGKILL"); });
      child.stderr.on("data", (d) => { stderr += d.toString(); });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ ok: false, stdout: "", stderr: `Python runtime unavailable on server: ${err.message}` });
      });
      child.on("close", (codeExit) => {
        clearTimeout(timer);
        resolve({ ok: codeExit === 0, stdout, stderr });
      });
      child.stdin.write(JSON.stringify({ candles, inputs }));
      child.stdin.end();
    });

    if (!out.ok) {
      return NextResponse.json({ success: false, error: out.stderr || "Python script error" }, { status: 400 });
    }

    const parsed = JSON.parse(out.stdout || "{}");
    const signals = Array.isArray(parsed.signals) ? parsed.signals.map((s: any) => ({
      i: Number(s.i),
      side: s.side === "SELL" ? "SELL" as const : "BUY" as const,
      slDist: Number(s.slDist || 3),
      tp1Dist: Number(s.tpDist || s.tp1Dist || 6),
      tp1Pct: 100,
      comment: String(s.comment || "Python Signal"),
    })) : [];

    const result = simulateSignals(
      candles,
      {
        signals,
        plots: Array.isArray(parsed.plots) ? parsed.plots : [],
        fills: Array.isArray(parsed.fills) ? parsed.fills : [],
        hlines: Array.isArray(parsed.hlines) ? parsed.hlines : [],
        markers: Array.isArray(parsed.markers) ? parsed.markers : [],
        labels: Array.isArray(parsed.labels) ? parsed.labels : [],
        barColors: [],
        warnings: [],
        showAreas: true,
      },
      opts,
      symbol,
      timeframe,
      "PYTHON",
      true,
      startMs
    );

    return NextResponse.json({ success: true, mode: "single", result, candles: candles.slice(-2500) });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Python runner failed" }, { status: 500 });
  }
}
