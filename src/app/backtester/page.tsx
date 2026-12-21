"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  BarChart2,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  Grid,
  LogOut,
  Minus,
  MousePointer2,
  MoveVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Ruler,
  Save,
  Shield,
  Sliders,
  Square,
  StepForward,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  Upload,
  Zap,
} from "lucide-react";
import { BtChart } from "@/components/backtester/BtChart";
import { BT_SYMBOL_CATALOG } from "@/lib/btSymbols";
import {
  BT_BROKER_PROFILES,
  BT_TIMEFRAMES,
  type BtCandle,
  type BtComboRow,
  type BtDataStatus,
  type BtDrawing,
  type BtDrawingType,
  type BtHeatmapCell,
  type BtInputDef,
  type BtLanguage,
  type BtRunResult,
  type BtSavedScript,
  type BtSweepSpec,
  type BtTimeframe,
} from "@/lib/btTypes";

const RANGE_PRESETS: Array<{ label: string; seconds: number | null }> = [
  { label: "6h", seconds: 6 * 3600 },
  { label: "1d", seconds: 86400 },
  { label: "2d", seconds: 2 * 86400 },
  { label: "3d", seconds: 3 * 86400 },
  { label: "5d", seconds: 5 * 86400 },
  { label: "1w", seconds: 7 * 86400 },
  { label: "15d", seconds: 15 * 86400 },
  { label: "1mo", seconds: 30 * 86400 },
  { label: "2mo", seconds: 60 * 86400 },
  { label: "3mo", seconds: 90 * 86400 },
  { label: "5mo", seconds: 150 * 86400 },
  { label: "6mo", seconds: 180 * 86400 },
  { label: "10mo", seconds: 300 * 86400 },
  { label: "1y", seconds: 365 * 86400 },
  { label: "2y", seconds: 2 * 365 * 86400 },
  { label: "3y", seconds: 3 * 365 * 86400 },
  { label: "5y", seconds: 5 * 365 * 86400 },
  { label: "10y", seconds: 10 * 365 * 86400 },
  { label: "Max", seconds: null },
];

function parsePineInputsClient(code: string): BtInputDef[] {
  const defs: BtInputDef[] = [];
  const seen = new Set<string>();
  const re =
    /(\w+)\s*=\s*input\.(int|float|bool|string)\s*\(\s*("[^"]*"|'[^']*'|[^,\)]+)\s*(?:,\s*["']([^"']*)["'])?([^\n)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    const key = m[1];
    if (seen.has(key)) continue;
    seen.add(key);
    const type = m[2] as "int" | "float" | "bool" | "string";
    const rawDef = m[3].trim();
    const label = (m[4] || key).trim();
    const rest = m[5] || "";
    let defaultValue: number | boolean | string = rawDef;
    if (type === "bool") defaultValue = rawDef === "true";
    else if (type === "int") defaultValue = Number.parseInt(rawDef, 10) || 0;
    else if (type === "float") defaultValue = Number.parseFloat(rawDef) || 0;
    else defaultValue = rawDef.replace(/^["']|["']$/g, "");
    const minM = rest.match(/minval\s*=\s*(-?\d+(?:\.\d+)?)/);
    const maxM = rest.match(/maxval\s*=\s*(-?\d+(?:\.\d+)?)/);
    const stepM = rest.match(/step\s*=\s*(\d+(?:\.\d+)?)/);
    const grpM = rest.match(/group\s*=\s*["']([^"']*)["']/);
    const optsM = rest.match(/options\s*=\s*\[([^\]]+)\]/);
    defs.push({
      key,
      label,
      type,
      defaultValue,
      min: minM ? Number(minM[1]) : undefined,
      max: maxM ? Number(maxM[1]) : undefined,
      step: stepM ? Number(stepM[1]) : type === "float" ? 0.1 : type === "int" ? 1 : undefined,
      options: optsM ? optsM[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean) : undefined,
      group: grpM ? grpM[1] : undefined,
    });
  }
  return defs;
}

function formatDateShort(ts: number | null): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toISOString().slice(0, 16).replace("T", " ");
}

export default function BacktesterPage() {
  const [symbol, setSymbol] = useState("XAUUSD");
  const [cachedSymbols, setCachedSymbols] = useState<Array<{ symbol: string; sizeBytes: number; daysOld: number; permanent: boolean }>>([]);
  const [timeframe, setTimeframe] = useState<BtTimeframe>("5m");
  const [rangeLabel, setRangeLabel] = useState("Max");
  const [customNum, setCustomNum] = useState("30");
  const [customUnit, setCustomUnit] = useState<"h" | "d" | "mo" | "y">("d");
  const [user, setUser] = useState<any>(null);

  // Data
  const [dataStatus, setDataStatus] = useState<BtDataStatus | null>(null);
  const [candles, setCandles] = useState<BtCandle[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Scripts
  const [scripts, setScripts] = useState<BtSavedScript[]>([]);
  const [activeScriptId, setActiveScriptId] = useState<string>("");
  const [scriptName, setScriptName] = useState("Elite Algo 13 | Non-Repainting");
  const [language, setLanguage] = useState<BtLanguage>("PINE");
  const [code, setCode] = useState("");

  // Inputs & Optimizer
  const [inputs, setInputs] = useState<Record<string, number | boolean | string>>({});
  const [sweeps, setSweeps] = useState<Record<string, BtSweepSpec>>({});
  const [initialBalance, setInitialBalance] = useState(100);
  const [lotSize, setLotSize] = useState(0.01);
  const [brokerProfileId, setBrokerProfileId] = useState("axi_premium");
  const [isOosSplitPct, setIsOosSplitPct] = useState(70);
  const [newsFilterEnabled, setNewsFilterEnabled] = useState(true);
  const [lossStreakPauseEnabled, setLossStreakPauseEnabled] = useState(true);
  const [lossStreakPauseAfter, setLossStreakPauseAfter] = useState(3);
  const [lossStreakPauseHours, setLossStreakPauseHours] = useState(4);
  const [optRankBy, setOptRankBy] = useState<"oosPf" | "oosNet" | "overallNet" | "overallPf">("oosPf");
  const [optMinTrades, setOptMinTrades] = useState(10);
  const [optMaxCombos, setOptMaxCombos] = useState(15000);
  const [optProgress, setOptProgress] = useState<{
    tested: number;
    targetCombos: number;
    totalPlanned: number;
    pct: number;
    elapsedMs: number;
    etaMs: number;
    ratePerSec: number;
    samplingMode: "exact" | "random";
    best: {
      oosPf: number;
      oosNet: number;
      overallNet: number;
      trades: number;
      params: Record<string, number | boolean | string>;
    } | null;
  } | null>(null);
  const optAbortRef = useRef<AbortController | null>(null);

  // Results
  const [running, setRunning] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [result, setResult] = useState<BtRunResult | null>(null);
  const [optRows, setOptRows] = useState<BtComboRow[]>([]);
  const [optMeta, setOptMeta] = useState<{
    symbol: string;
    timeframe: string;
    rangeLabel: string;
    totalPlanned: number;
    tested: number;
    capped: boolean;
    cancelled?: boolean;
    samplingMode?: "exact" | "random";
    durationMs: number;
  } | null>(null);
  const [heatmap, setHeatmap] = useState<{ xKey: string; yKey: string; cells: BtHeatmapCell[] } | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);

  // Layout
  const [rightTab, setRightTab] = useState<"script" | "inputs" | "data">("inputs");
  const [showVisualInputs, setShowVisualInputs] = useState(false);
  const [bottomTab, setBottomTab] = useState<"summary" | "equity" | "trades" | "combos" | "heatmap">("summary");
  const [bottomOpen, setBottomOpen] = useState(true);
  const [focusTime, setFocusTime] = useState<number | null>(null);

  // Drawings
  const [drawings, setDrawings] = useState<BtDrawing[]>([]);
  const [activeTool, setActiveTool] = useState<"select" | BtDrawingType>("select");
  const [drawColor, setDrawColor] = useState("#38bdf8");
  const [drawTfScope, setDrawTfScope] = useState<"ALL" | "CURRENT">("ALL");

  // Bar-by-bar Replay Mode
  const [replayOn, setReplayOn] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIdx, setReplayIdx] = useState<number>(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 5 | 20 | 100>(5);
  const replayTimerRef = useRef<any>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 4500);
  }, []);

  const inputDefs = useMemo<BtInputDef[]>(() => {
    if (language === "PINE" || language === "MQL5") return parsePineInputsClient(code);
    if (language === "JS") {
      return [
        { key: "sens", label: "Sensitivity / Factor", type: "float", defaultValue: 1.8, min: 0.5, max: 6, step: 0.1 },
        { key: "atrLen", label: "ATR Period", type: "int", defaultValue: 14, min: 1, max: 100, step: 1 },
        { key: "slMult", label: "SL ATR Mult", type: "float", defaultValue: 1.5, min: 0.5, max: 5, step: 0.25 },
        { key: "rr", label: "TP R:R Ratio", type: "float", defaultValue: 2.0, min: 1.0, max: 5, step: 0.5 },
        { key: "showEma", label: "Show 200 EMA", type: "bool", defaultValue: true },
      ];
    }
    return [
      { key: "fast", label: "Fast EMA", type: "int", defaultValue: 9, min: 2, max: 50, step: 1 },
      { key: "slow", label: "Slow EMA", type: "int", defaultValue: 21, min: 5, max: 150, step: 1 },
      { key: "rr", label: "TP R:R Ratio", type: "float", defaultValue: 2.0, min: 1, max: 5, step: 0.5 },
    ];
  }, [code, language]);

  // Seed defaults & prune stale keys from previous scripts whenever inputDefs change
  useEffect(() => {
    setInputs((prev) => {
      const next: Record<string, number | boolean | string> = {};
      for (const d of inputDefs) {
        next[d.key] = prev[d.key] !== undefined ? prev[d.key] : d.defaultValue;
      }
      return next;
    });
  }, [inputDefs]);

  const isVisualInput = (d: BtInputDef): boolean => {
    if (d.group && /visual/i.test(d.group)) return true;
    return /^(show|plot|enableMomentum)|color$/i.test(d.key) || /\bshow\b|\bcolor\b/i.test(d.label);
  };

  const getOptionCount = useCallback((d: BtInputDef): number => {
    const sp = sweeps[d.key];
    if (!sp?.enabled) return 1;
    if (sp.values && sp.values.length > 0) return sp.values.length;
    if (d.type === "bool") return 2;
    if (d.type === "string" && d.options?.length) return d.options.length;
    if (d.type === "int" || d.type === "float") {
      const mn = Number(sp.min ?? d.min ?? d.defaultValue);
      const mx = Number(sp.max ?? d.max ?? d.defaultValue);
      const st = Math.max(d.type === "int" ? 1 : 0.01, Number(sp.step ?? d.step ?? 1));
      return Math.max(1, Math.min(400, Math.floor((mx - mn) / st + 1e-9) + 1));
    }
    return 1;
  }, [sweeps]);

  const comboBreakdown = useMemo(() => {
    const parts: Array<{ label: string; count: number }> = [];
    let total = 1;
    for (const d of inputDefs) {
      const cnt = getOptionCount(d);
      if (cnt > 1) {
        parts.push({ label: d.label.split(" ")[0], count: cnt });
        total *= cnt;
      }
    }
    return { total, parts };
  }, [inputDefs, getOptionCount]);

  const comboCount = comboBreakdown.total;

  const getFromTime = useCallback((): number | undefined => {
    const end = dataStatus?.toTime || Math.floor(Date.now() / 1000);
    if (rangeLabel === "Max") return undefined;
    if (rangeLabel === "Custom") {
      const n = Math.max(1, Number(customNum) || 30);
      const sec = customUnit === "h" ? 3600 : customUnit === "d" ? 86400 : customUnit === "mo" ? 30 * 86400 : 365 * 86400;
      return end - n * sec;
    }
    const p = RANGE_PRESETS.find((r) => r.label === rangeLabel);
    return p?.seconds ? end - p.seconds : undefined;
  }, [dataStatus?.toTime, rangeLabel, customNum, customUnit]);

  const loadCandles = useCallback(async (tf: BtTimeframe) => {
    const from = getFromTime();
    const qs = new URLSearchParams({ symbol, candles: "1", tf, limit: "3000" });
    if (from) qs.set("from", String(from));
    const r = await fetch(`/api/bt/data?${qs.toString()}`);
    if (!r.ok) return;
    const d = await r.json();
    if (d.status) setDataStatus(d.status);
    if (Array.isArray(d.candles)) setCandles(d.candles);
  }, [symbol, getFromTime]);

  // Initial mount load ONLY (prevents symbol switch from resetting active script/timeframe!)
  useEffect(() => {
    (async () => {
      const [meR, scR, drR, daR] = await Promise.all([
        fetch("/api/gold-auth/me").then((r) => r.json()).catch(() => null),
        fetch("/api/bt/scripts").then((r) => r.json()).catch(() => null),
        fetch(`/api/bt/drawings?symbol=XAUUSD`).then((r) => r.json()).catch(() => null),
        fetch(`/api/bt/data?symbol=XAUUSD&candles=1&tf=5m&limit=2500`).then((r) => r.json()).catch(() => null),
      ]);
      if (meR?.user) setUser(meR.user);
      if (scR?.scripts?.length) {
        setScripts(scR.scripts);
        const first = scR.scripts[0];
        setActiveScriptId(first.id);
        setScriptName(first.name);
        setLanguage(first.language);
        setCode(first.code);
        if (first.defaultParams) setInputs(first.defaultParams);
      }
      if (Array.isArray(drR?.drawings)) setDrawings(drR.drawings);
      if (daR?.status) setDataStatus(daR.status);
      if (Array.isArray(daR?.cachedSymbols)) setCachedSymbols(daR.cachedSymbols);
      if (Array.isArray(daR?.candles)) setCandles(daR.candles);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reload candles whenever timeframe or range changes
  useEffect(() => {
    if (!dataStatus || dataStatus.candleCount === 0) return;
    loadCandles(timeframe);
  }, [timeframe, rangeLabel, dataStatus?.candleCount, loadCandles]);

  // Replay timer
  useEffect(() => {
    if (!replayOn || !replayPlaying) {
      if (replayTimerRef.current) clearInterval(replayTimerRef.current);
      return;
    }
    const intervalMs = Math.max(25, Math.floor(800 / replaySpeed));
    replayTimerRef.current = setInterval(() => {
      setReplayIdx((idx) => {
        if (idx >= candles.length - 1) {
          setReplayPlaying(false);
          return idx;
        }
        return idx + 1;
      });
    }, intervalMs);
    return () => { if (replayTimerRef.current) clearInterval(replayTimerRef.current); };
  }, [replayOn, replayPlaying, replaySpeed, candles.length]);

  const handleSwitchSymbol = async (nextSym: string) => {
    const clean = nextSym.trim().toUpperCase();
    if (!clean || clean === symbol) return;
    setSymbol(clean);
    setResult(null);
    setOptRows([]);
    setCandles([]);
    try {
      const drR = await fetch(`/api/bt/drawings?symbol=${clean}`).then((r) => r.json()).catch(() => null);
      if (Array.isArray(drR?.drawings)) setDrawings(drR.drawings);
      const chk = await fetch(`/api/bt/data?symbol=${clean}&candles=1&tf=${timeframe}&limit=2500`).then((r) => r.json()).catch(() => null);
      if (chk?.status) setDataStatus(chk.status);
      if (Array.isArray(chk?.cachedSymbols)) setCachedSymbols(chk.cachedSymbols);
      if (Array.isArray(chk?.candles) && chk.candles.length > 0) {
        setCandles(chk.candles);
      } else {
        // Auto-download when switching to a symbol that isn't cached yet
        setSyncing(true);
        showToast(true, `Downloading ${clean} historical data…`);
        const sR = await fetch("/api/bt/data", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "sync", symbol: clean, days: 29 }),
        }).then((r) => r.json());
        if (sR?.success) {
          setDataStatus(sR.status);
          if (Array.isArray(sR.cachedSymbols)) setCachedSymbols(sR.cachedSymbols);
          showToast(true, sR.note || `Downloaded ${clean}.`);
          const reload = await fetch(`/api/bt/data?symbol=${clean}&candles=1&tf=${timeframe}&limit=2500`).then((r) => r.json()).catch(() => null);
          if (Array.isArray(reload?.candles)) setCandles(reload.candles);
        } else {
          showToast(false, sR?.error || `Failed to download ${clean}`);
        }
        setSyncing(false);
      }
    } catch {
      setSyncing(false);
    }
  };

  const handleCleanupUnused = async () => {
    try {
      const r = await fetch("/api/bt/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cleanup", maxAgeDays: 7 }),
      }).then((x) => x.json());
      if (r?.success) {
        if (Array.isArray(r.cachedSymbols)) setCachedSymbols(r.cachedSymbols);
        showToast(true, r.note || "Cleanup complete.");
      }
    } catch {
      showToast(false, "Cleanup failed.");
    }
  };

  const handleSyncData = async () => {
    setSyncing(true);
    try {
      const r = await fetch("/api/bt/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sync", symbol, days: 29 }),
      });
      const d = await r.json();
      if (d.success) {
        setDataStatus(d.status);
        showToast(true, d.note || "Synced latest data.");
        await loadCandles(timeframe);
      } else {
        showToast(false, d.error || "Sync failed");
      }
    } catch (e: any) {
      showToast(false, e?.message || "Sync failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleUploadCsv = async (file: File) => {
    setSyncing(true);
    try {
      const text = await file.text();
      const r = await fetch("/api/bt/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upload", symbol, text, source: `CSV: ${file.name}` }),
      });
      const d = await r.json();
      if (d.success) {
        setDataStatus(d.status);
        showToast(true, d.note);
        await loadCandles(timeframe);
      } else {
        showToast(false, d.error || "Upload failed");
      }
    } catch (e: any) {
      showToast(false, e?.message || "Upload failed");
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveScript = async (saveAsNew = false) => {
    try {
      const r = await fetch("/api/bt/scripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: saveAsNew || activeScriptId.startsWith("builtin_") ? undefined : activeScriptId,
          name: scriptName,
          language,
          code,
          defaultParams: inputs,
        }),
      });
      const d = await r.json();
      if (d.success && d.script) {
        const listR = await fetch("/api/bt/scripts").then((x) => x.json());
        if (listR?.scripts) setScripts(listR.scripts);
        setActiveScriptId(d.script.id);
        showToast(true, `Saved "${d.script.name}"`);
      } else {
        showToast(false, d.error || "Could not save script");
      }
    } catch (e: any) {
      showToast(false, e?.message || "Could not save script");
    }
  };

  const handleDeleteScript = async () => {
    if (!activeScriptId || activeScriptId.startsWith("builtin_")) return;
    await fetch(`/api/bt/scripts?id=${activeScriptId}`, { method: "DELETE" });
    const listR = await fetch("/api/bt/scripts").then((x) => x.json());
    if (listR?.scripts) {
      setScripts(listR.scripts);
      const first = listR.scripts[0];
      if (first) {
        setActiveScriptId(first.id);
        setScriptName(first.name);
        setLanguage(first.language);
        setCode(first.code);
      }
    }
    showToast(true, "Script deleted.");
  };

  const runOptions = useMemo(() => ({
    initialBalance,
    lotSize,
    brokerProfileId,
    isOosSplitPct,
    newsFilterEnabled,
    newsHighMins: 45,
    newsMedMins: 15,
    lossStreakPauseEnabled,
    lossStreakPauseAfter,
    lossStreakPauseHours,
  }), [initialBalance, lotSize, brokerProfileId, isOosSplitPct, newsFilterEnabled, lossStreakPauseEnabled, lossStreakPauseAfter, lossStreakPauseHours]);

  const handleRunBacktest = async (overrideInputs?: Record<string, number | boolean | string>) => {
    setRunning(true);
    try {
      const endpoint = language === "PYTHON" ? "/api/bt/run-python" : "/api/bt/run";
      const r = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "single",
          symbol,
          timeframe,
          fromTime: getFromTime(),
          language,
          code,
          inputs: overrideInputs || inputs,
          options: runOptions,
        }),
      });
      const d = await r.json();
      if (d.result?.ok) {
        setResult(d.result);
        if (Array.isArray(d.candles)) setCandles(d.candles);
        setBottomTab("summary");
        setBottomOpen(true);
        showToast(true, `Done in ${d.result.durationMs}ms • ${d.result.overall.trades} trades • Net ${d.result.overall.netProfit >= 0 ? "+" : ""}$${d.result.overall.netProfit.toFixed(2)}`);
      } else {
        showToast(false, d.error || d.result?.error || "Backtest failed");
      }
    } catch (e: any) {
      showToast(false, e?.message || "Backtest failed");
    } finally {
      setRunning(false);
    }
  };

  const handleStopOptimize = () => {
    optAbortRef.current?.abort();
  };

  const handleRunOptimize = async () => {
    if (language === "PYTHON") {
      showToast(false, "Grid optimizer runs on Pine/JS/MQL5 scripts for speed.");
      return;
    }
    const isAdmin = user?.role === "ADMIN";
    const maxLimit = isAdmin ? 250000 : 10000;
    const requestedMax = Math.min(maxLimit, Math.max(100, optMaxCombos));

    optAbortRef.current?.abort();
    const controller = new AbortController();
    optAbortRef.current = controller;

    setOptimizing(true);
    setOptProgress({
      tested: 0,
      targetCombos: Math.min(comboCount, requestedMax),
      totalPlanned: comboCount,
      pct: 0,
      elapsedMs: 0,
      etaMs: 0,
      ratePerSec: 0,
      samplingMode: comboCount > requestedMax ? "random" : "exact",
      best: null,
    });
    setBottomTab("combos");
    setBottomOpen(true);

    try {
      const r = await fetch("/api/bt/optimize-stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          symbol,
          timeframe,
          fromTime: getFromTime(),
          language,
          code,
          inputDefs,
          inputs,
          sweeps,
          options: runOptions,
          minTrades: optMinTrades,
          rankBy: optRankBy,
          maxCombos: requestedMax,
        }),
      });

      if (!r.ok || !r.body) {
        const errJson = await r.json().catch(() => ({}));
        showToast(false, errJson.error || "Optimization failed");
        return;
      }

      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finished = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.type === "start") {
              setOptProgress((prev) => ({
                tested: prev?.tested ?? 0,
                targetCombos: msg.targetCombos,
                totalPlanned: msg.totalPlanned,
                pct: 0,
                elapsedMs: 0,
                etaMs: 0,
                ratePerSec: 0,
                samplingMode: msg.samplingMode,
                best: null,
              }));
            } else if (msg.type === "progress") {
              setOptProgress({
                tested: msg.tested,
                targetCombos: msg.targetCombos,
                totalPlanned: msg.totalPlanned,
                pct: msg.pct,
                elapsedMs: msg.elapsedMs,
                etaMs: msg.etaMs,
                ratePerSec: msg.ratePerSec,
                samplingMode: msg.samplingMode,
                best: msg.best,
              });
            } else if (msg.type === "done" && msg.success) {
              finished = true;
              setOptRows(msg.top || []);
              setHeatmap(msg.heatmap || null);
              setOptMeta({
                symbol,
                timeframe,
                rangeLabel,
                totalPlanned: msg.totalPlanned,
                tested: msg.tested,
                capped: msg.capped,
                cancelled: msg.cancelled,
                samplingMode: msg.samplingMode,
                durationMs: msg.durationMs,
              });
              const modeTxt = msg.samplingMode === "random" ? " (smart-sampled)" : " (exact grid)";
              const stopTxt = msg.cancelled ? " — stopped early" : "";
              showToast(
                true,
                `Tested ${msg.tested.toLocaleString()}/${msg.totalPlanned.toLocaleString()} combos${modeTxt} in ${(msg.durationMs / 1000).toFixed(1)}s${stopTxt}`
              );
            }
          } catch {
            // Skip malformed chunk
          }
        }
      }

      if (!finished && controller.signal.aborted) {
        showToast(true, "Optimization stopped.");
      }
    } catch (e: any) {
      if (e?.name === "AbortError") {
        showToast(true, "Optimization stopped — best results kept if received.");
      } else {
        showToast(false, e?.message || "Optimization failed");
      }
    } finally {
      setOptimizing(false);
      setOptProgress(null);
      optAbortRef.current = null;
    }
  };

  const handleAddDrawing = async (d: BtDrawing) => {
    const next = [...drawings, d];
    setDrawings(next);
    setActiveTool("select");
    await fetch("/api/bt/drawings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol, drawings: next }),
    }).catch(() => {});
  };

  const handleUndoDrawing = async () => {
    if (drawings.length === 0) return;
    const next = drawings.slice(0, -1);
    setDrawings(next);
    await fetch("/api/bt/drawings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol, drawings: next }),
    }).catch(() => {});
  };

  const handleClearDrawings = async () => {
    setDrawings([]);
    await fetch("/api/bt/drawings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ symbol, drawings: [] }),
    }).catch(() => {});
  };

  const handleExportToGoldPortal = async (params: Record<string, number | boolean | string>) => {
    try {
      const r = await fetch("/api/gold-portal/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeframe,
          exportedFromBacktester: { scriptName, params, exportedAt: new Date().toISOString() },
        }),
      });
      if (r.ok) showToast(true, `Exported ${timeframe} settings to Gold Portal.`);
      else showToast(false, "Export failed — check Gold Portal session.");
    } catch {
      showToast(false, "Export failed.");
    }
  };

  const visibleCandles = useMemo(
    () => (replayOn && replayIdx > 0 ? candles.slice(0, replayIdx + 1) : candles),
    [candles, replayOn, replayIdx]
  );

  // Equity SVG helper
  const eqPath = useMemo(() => {
    const pts = result?.equityCurve || [];
    if (pts.length < 2) return null;
    const w = 720, h = 130;
    const vals = pts.map((p) => p.equity);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const rng = Math.max(1, max - min);
    const line = pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * w;
        const y = h - 8 - ((p.equity - min) / rng) * (h - 16);
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    const color = pts[pts.length - 1].equity >= pts[0].equity ? "#10b981" : "#f43f5e";
    return { line, color, min, max, w, h };
  }, [result?.equityCurve]);

  // Heatmap axes
  const heatmapGrid = useMemo(() => {
    if (!heatmap || heatmap.cells.length === 0) return null;
    const xs = Array.from(new Set(heatmap.cells.map((c) => String(c.xVal)))).sort((a, b) => Number(a) - Number(b));
    const ys = Array.from(new Set(heatmap.cells.map((c) => String(c.yVal)))).sort((a, b) => Number(a) - Number(b));
    const map = new Map<string, BtHeatmapCell>();
    for (const c of heatmap.cells) map.set(`${c.xVal}|${c.yVal}`, c);
    return { xKey: heatmap.xKey, yKey: heatmap.yKey, xs: xs.slice(0, 20), ys: ys.slice(0, 16), map };
  }, [heatmap]);

  return (
    <div className="h-screen w-screen bg-[#070b13] text-slate-100 flex flex-col overflow-hidden text-xs">
      {/* Top TradingView-style Toolbar */}
      <header className="h-12 shrink-0 bg-[#0b101b] border-b border-slate-800/90 px-3 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center shadow shadow-sky-500/20">
            <BarChart2 className="w-4 h-4 text-white" />
          </div>
          <div className="font-bold tracking-tight text-sm text-white flex items-center gap-1.5">
            Backtester
            <select
              value={symbol}
              onChange={(e) => handleSwitchSymbol(e.target.value)}
              className="bg-slate-900 border border-sky-500/40 rounded-md px-2 py-0.5 text-[11px] font-mono text-sky-300 font-semibold"
              title="Switch Asset (Metals, Forex, Crypto, Indices)"
            >
              {(["Metals", "Forex", "Crypto", "Indices"] as const).map((cat) => (
                <optgroup key={cat} label={cat}>
                  {BT_SYMBOL_CATALOG.filter((s) => s.category === cat).map((s) => (
                    <option key={s.symbol} value={s.symbol}>{s.symbol} — {s.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="h-5 w-px bg-slate-800 mx-1" />
          {/* Timeframe pills */}
          <div className="flex items-center gap-0.5 bg-slate-900/80 p-0.5 rounded-lg border border-slate-800">
            {["1m","2m","3m","4m","5m","6m","7m","9m","10m","12m","13m","14m","15m","30m","1h","4h","1d"].map((tf) => (
              <button
                key={tf}
                onClick={() => setTimeframe(tf as BtTimeframe)}
                className={`px-1.5 py-1 rounded text-[11px] font-mono transition ${
                  timeframe === tf ? "bg-sky-500/25 text-sky-300 font-bold" : "text-slate-400 hover:text-white"
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
          {/* Range picker */}
          <select
            value={rangeLabel}
            onChange={(e) => setRangeLabel(e.target.value)}
            className="bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200"
          >
            {RANGE_PRESETS.map((p) => (
              <option key={p.label} value={p.label}>Range: {p.label}</option>
            ))}
            <option value="Custom">Custom…</option>
          </select>
          {rangeLabel === "Custom" && (
            <div className="flex items-center gap-1">
              <input value={customNum} onChange={(e) => setCustomNum(e.target.value)} className="w-12 bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-[11px]" />
              <select value={customUnit} onChange={(e) => setCustomUnit(e.target.value as any)} className="bg-slate-900 border border-slate-700 rounded px-1 py-1 text-[11px]">
                <option value="h">Hours</option>
                <option value="d">Days</option>
                <option value="mo">Months</option>
                <option value="y">Years</option>
              </select>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Replay controls */}
          <button
            onClick={() => {
              if (!replayOn) {
                setReplayOn(true);
                setReplayIdx(Math.max(50, Math.floor(candles.length * 0.6)));
                setReplayPlaying(false);
              } else {
                setReplayOn(false);
                setReplayPlaying(false);
              }
            }}
            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 ${
              replayOn ? "bg-amber-500/20 border-amber-500/50 text-amber-300" : "bg-slate-900 border-slate-800 text-slate-300 hover:text-white"
            }`}
          >
            <Zap className="w-3 h-3" /> Replay
          </button>
          {replayOn && (
            <>
              <button onClick={() => setReplayPlaying((p) => !p)} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700">
                {replayPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <button onClick={() => setReplayIdx((i) => Math.min(candles.length - 1, i + 1))} className="p-1.5 rounded bg-slate-800 hover:bg-slate-700">
                <StepForward className="w-3 h-3" />
              </button>
              <select value={replaySpeed} onChange={(e) => setReplaySpeed(Number(e.target.value) as any)} className="bg-slate-900 border border-slate-700 rounded px-1 py-1 text-[10px]">
                <option value={1}>1×</option>
                <option value={5}>5×</option>
                <option value={20}>20×</option>
                <option value={100}>100×</option>
              </select>
            </>
          )}

          <button
            onClick={handleSyncData}
            disabled={syncing}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} /> Sync Data
          </button>

          <button
            onClick={() => handleRunBacktest()}
            disabled={running}
            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold flex items-center gap-1 disabled:opacity-50"
          >
            <Play className="w-3 h-3 fill-current" /> {running ? "Running…" : "Run Backtest"}
          </button>

          {user?.role === "ADMIN" && (
            <a href="/gold-admin" className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white flex items-center gap-1" title="Admin Panel">
              <Shield className="w-3.5 h-3.5 text-amber-400" />
            </a>
          )}
          <button
            onClick={async () => {
              await fetch("/api/gold-auth/logout", { method: "POST" });
              window.location.href = "/gold-login";
            }}
            className="px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-300"
            title="Sign Out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Drawing Tool Rail */}
        <aside className="w-11 shrink-0 bg-[#0b101b] border-r border-slate-800/90 py-2 flex flex-col items-center gap-1">
          {([
            { id: "select", icon: MousePointer2, label: "Select / Pan" },
            { id: "trendline", icon: TrendingUp, label: "Trendline" },
            { id: "hline", icon: Minus, label: "Horizontal Line" },
            { id: "vline", icon: MoveVertical, label: "Vertical Line" },
            { id: "rect", icon: Square, label: "Zone / Rectangle" },
            { id: "fib", icon: Activity, label: "Fib Retracement" },
            { id: "ruler", icon: Ruler, label: "Measure Ruler" },
            { id: "text", icon: Type, label: "Text Note" },
          ] as const).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTool(t.id)}
                title={t.label}
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition ${
                  activeTool === t.id ? "bg-sky-500/25 text-sky-300 border border-sky-500/50" : "text-slate-400 hover:text-white hover:bg-slate-800/70"
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
          <div className="w-6 h-px bg-slate-800 my-1" />
          <input type="color" value={drawColor} onChange={(e) => setDrawColor(e.target.value)} className="w-6 h-6 rounded border border-slate-700 bg-transparent cursor-pointer" title="Drawing Color" />
          <button
            onClick={() => setDrawTfScope((s) => (s === "ALL" ? "CURRENT" : "ALL"))}
            title="Visibility: All TFs or Current TF only"
            className={`px-1 py-0.5 rounded text-[9px] font-mono border ${drawTfScope === "ALL" ? "border-sky-500/40 text-sky-300" : "border-amber-500/40 text-amber-300"}`}
          >
            {drawTfScope === "ALL" ? "ALL" : timeframe}
          </button>
          <button onClick={handleUndoDrawing} title="Undo last drawing" className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800/70">
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={handleClearDrawings} title="Clear all drawings" className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-rose-400 hover:bg-slate-800/70">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </aside>

        {/* Center Chart + Bottom Drawer */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 min-h-0 relative">
            {candles.length === 0 ? (
              <div className="w-full h-full flex flex-col items-center justify-center bg-[#0a0e17] text-slate-400 gap-3">
                <Database className="w-10 h-10 text-slate-600" />
                <div className="text-sm font-semibold text-slate-200">No XAUUSD candles loaded yet</div>
                <p className="text-xs text-slate-400 max-w-md text-center">
                  Click <strong className="text-sky-300">Sync Data</strong> to pull the latest 1m bars immediately, or open the <strong className="text-sky-300">Data</strong> tab to upload a Dukascopy / HistData / MT5 CSV (up to 23 years).
                </p>
                <button onClick={handleSyncData} disabled={syncing} className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold">
                  {syncing ? "Syncing…" : "Sync Latest XAUUSD Data"}
                </button>
              </div>
            ) : (
              <BtChart
                candles={visibleCandles}
                timeframe={timeframe}
                symbol={symbol}
                plots={result?.plots || []}
                hlines={result?.hlines || []}
                markers={result?.markers || []}
                barColors={result?.barColors || []}
                drawings={drawings}
                activeTool={activeTool}
                drawColor={drawColor}
                drawTfScope={drawTfScope}
                focusTime={focusTime}
                onAddDrawing={handleAddDrawing}
                onUpdateDrawings={(next) => {
                  setDrawings(next);
                  fetch("/api/bt/drawings", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ symbol, drawings: next }),
                  }).catch(() => {});
                }}
              />
            )}
            {visibleCandles.length > 0 && (
              <div className="absolute top-2 left-2 z-20 pointer-events-none flex flex-wrap items-center gap-2 bg-[#0b101b]/80 backdrop-blur-sm border border-slate-800/80 rounded-md px-2.5 py-1 font-mono text-[10px]">
                <span className="font-bold text-white">{symbol} • {timeframe}</span>
                {(() => {
                  const last = visibleCandles[visibleCandles.length - 1];
                  const up = last.close >= last.open;
                  return (
                    <span className={up ? "text-emerald-400" : "text-rose-400"}>
                      O {last.open.toFixed(2)} H {last.high.toFixed(2)} L {last.low.toFixed(2)} C {last.close.toFixed(2)}
                    </span>
                  );
                })()}
                <span className="text-sky-300 border-l border-slate-700 pl-2">{scriptName}</span>
                {result && (result.timeframe !== timeframe || result.symbol !== symbol) && (
                  <span className="text-amber-300 bg-amber-500/15 px-1.5 rounded">
                    Showing {result.symbol}/{result.timeframe} result — click Run
                  </span>
                )}
              </div>
            )}
            {result?.warnings && result.warnings.length > 0 && (
              <div className="absolute top-10 left-2 z-20 bg-amber-950/90 border border-amber-500/40 text-amber-200 px-2.5 py-1 rounded text-[10px] max-w-md">
                {result.warnings[0]}
              </div>
            )}
          </div>

          {/* Bottom Collapsible Strategy Tester Drawer */}
          <div className={`border-t border-slate-800/90 bg-[#0b101b] flex flex-col ${bottomOpen ? "h-64" : "h-9"} transition-all shrink-0`}>
            <div className="h-9 px-3 flex items-center justify-between border-b border-slate-800/70 shrink-0">
              <div className="flex items-center gap-1">
                {([
                  { id: "summary", label: "Summary" },
                  { id: "equity", label: "Balance & Drawdown" },
                  { id: "trades", label: `Trades (${result?.trades.length ?? 0})` },
                  { id: "combos", label: `Results (${optRows.length})` },
                  { id: "heatmap", label: "Heatmap" },
                ] as const).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => { setBottomTab(t.id); setBottomOpen(true); }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                      bottomTab === t.id ? "bg-slate-800 text-sky-300" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button onClick={() => setBottomOpen((o) => !o)} className="text-slate-400 hover:text-white p-1">
                {bottomOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
              </button>
            </div>

            {bottomOpen && (
              <div className="flex-1 overflow-auto p-3">
                {bottomTab === "summary" && (
                  !result ? (
                    <div className="text-slate-500 text-xs">Run a backtest to view Overall, In-Sample, and Blind Out-of-Sample KPIs.</div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                      {([
                        { title: `ALL TRADES (${result.symbol} • ${result.timeframe})`, m: result.overall, cls: "border-slate-700" },
                        { title: `TRAINING / PAST (${isOosSplitPct}%)`, m: result.inSample, cls: "border-sky-500/40" },
                        { title: `BLIND TEST / NEW (${100 - isOosSplitPct}%)`, m: result.outOfSample, cls: "border-emerald-500/40" },
                      ]).map(({ title, m, cls }) => (
                        <div key={title} className={`rounded-lg bg-slate-900/70 border ${cls} p-3`}>
                          <div className="text-[10px] font-bold text-slate-400 mb-2">{title}</div>
                          <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                            <div>
                              <div className="text-slate-500 text-[10px]">Net PnL</div>
                              <div className={`font-bold ${m.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                {m.netProfit >= 0 ? "+" : ""}${m.netProfit.toFixed(2)}
                              </div>
                            </div>
                            <div>
                              <div className="text-slate-500 text-[10px]">Profit Factor</div>
                              <div className="font-bold text-white">{m.profitFactor.toFixed(2)}</div>
                            </div>
                            <div>
                              <div className="text-slate-500 text-[10px]">Win Rate</div>
                              <div className="font-bold text-sky-300">{m.winRate.toFixed(1)}%</div>
                            </div>
                            <div>
                              <div className="text-slate-500 text-[10px]">Trades</div>
                              <div>{m.trades} ({m.wins}W/{m.losses}L)</div>
                            </div>
                            <div>
                              <div className="text-slate-500 text-[10px]">Max DD</div>
                              <div className="text-rose-300">${m.maxDrawdown.toFixed(2)} ({m.maxDrawdownPct.toFixed(1)}%)</div>
                            </div>
                            <div>
                              <div className="text-slate-500 text-[10px]">L-Streak</div>
                              <div>{m.maxLossStreak}</div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}

                {bottomTab === "equity" && (
                  eqPath ? (
                    <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-3">
                      <div className="flex justify-between text-[10px] text-slate-400 mb-1 font-mono">
                        <span>Min: ${eqPath.min.toFixed(2)}</span>
                        <span>Equity Curve ({result?.equityCurve.length} pts)</span>
                        <span>Max: ${eqPath.max.toFixed(2)}</span>
                      </div>
                      <svg viewBox={`0 0 ${eqPath.w} ${eqPath.h}`} className="w-full h-36">
                        <path d={eqPath.line} fill="none" stroke={eqPath.color} strokeWidth={2} />
                      </svg>
                    </div>
                  ) : (
                    <div className="text-slate-500">Run a backtest to plot the equity curve.</div>
                  )
                )}

                {bottomTab === "trades" && (
                  <div className="space-y-2">
                    {(result?.trades?.length || 0) > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const rows = [
                              ["ID","Side","Segment","EntryTime","ExitTime","EntryPrice","ExitPrice","SL","TP1","ExitType","R","MFE_R","MAE_R","NetPnL"].join(","),
                              ...(result?.trades || []).map((t) => [
                                t.id, t.side, t.segment,
                                new Date(t.entryTime * 1000).toISOString(),
                                new Date(t.exitTime * 1000).toISOString(),
                                t.entryPrice, t.exitPrice, t.sl, t.tp1, t.exitType,
                                t.rMultiple, t.mfeR, t.maeR, t.netPnl,
                              ].join(",")),
                            ].join("\n");
                            const blob = new Blob([rows], { type: "text/csv;charset=utf-8;" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${result?.symbol}_${result?.timeframe}_trades.csv`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-semibold"
                        >
                          Export Trades CSV
                        </button>
                      </div>
                    )}
                    <table className="w-full text-left font-mono text-[11px]">
                    <thead className="text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="py-1 pr-2">#</th>
                        <th className="py-1 pr-2">Side</th>
                        <th className="py-1 pr-2">Seg</th>
                        <th className="py-1 pr-2">Entry</th>
                        <th className="py-1 pr-2">Exit</th>
                        <th className="py-1 pr-2">SL / TP</th>
                        <th className="py-1 pr-2">Tag</th>
                        <th className="py-1 pr-2">R</th>
                        <th className="py-1 text-right">Net PnL</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(result?.trades || []).slice(0, 200).map((t) => (
                        <tr
                          key={t.id}
                          onClick={() => setFocusTime(t.entryTime)}
                          className="border-b border-slate-900 hover:bg-slate-800/60 cursor-pointer"
                        >
                          <td className="py-1 pr-2 text-slate-500">{t.id}</td>
                          <td className={`py-1 pr-2 font-bold ${t.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>{t.side}</td>
                          <td className="py-1 pr-2"><span className={`px-1 rounded text-[9px] ${t.segment === "OOS" ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-700 text-slate-300"}`}>{t.segment}</span></td>
                          <td className="py-1 pr-2">${t.entryPrice.toFixed(2)} <span className="text-slate-500 text-[9px]">{formatDateShort(t.entryTime)}</span></td>
                          <td className="py-1 pr-2">${t.exitPrice.toFixed(2)}</td>
                          <td className="py-1 pr-2 text-slate-400">${t.sl.toFixed(2)} / ${t.tp1.toFixed(2)}</td>
                          <td className="py-1 pr-2">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              t.exitType === "SL" ? "bg-rose-500/20 text-rose-300" :
                              t.exitType === "BE" ? "bg-sky-500/20 text-sky-300" :
                              "bg-emerald-500/20 text-emerald-300"
                            }`}>{t.exitType}</span>
                          </td>
                          <td className="py-1 pr-2">{t.rMultiple.toFixed(2)}R</td>
                          <td className={`py-1 text-right font-bold ${t.netPnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            {t.netPnl >= 0 ? "+" : ""}${t.netPnl.toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    </table>
                  </div>
                )}

                {bottomTab === "combos" && (
                  <div>
                    {optimizing && optProgress && (
                      <div className="mb-3 rounded-lg border border-indigo-500/40 bg-indigo-950/30 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-indigo-200">
                            {optProgress.samplingMode === "random" ? "Smart-Sampling" : "Testing Exact Grid"}{" "}
                            <span className="font-mono text-white">
                              {optProgress.tested.toLocaleString()} / {optProgress.targetCombos.toLocaleString()}
                            </span>{" "}
                            <span className="text-indigo-300 font-mono">({optProgress.pct.toFixed(1)}%)</span>
                          </span>
                          <div className="flex items-center gap-2 font-mono text-[10px] text-slate-300">
                            <span>{optProgress.ratePerSec.toLocaleString()}/s</span>
                            {optProgress.etaMs > 0 && <span>ETA {(optProgress.etaMs / 1000).toFixed(0)}s</span>}
                            <button
                              type="button"
                              onClick={handleStopOptimize}
                              className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 font-sans font-semibold"
                            >
                              Stop
                            </button>
                          </div>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-900 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-200"
                            style={{ width: `${Math.min(100, Math.max(2, optProgress.pct))}%` }}
                          />
                        </div>
                        {optProgress.best && (
                          <div className="text-[10px] text-emerald-300 font-mono truncate">
                            Best so far: Blind PF {optProgress.best.oosPf.toFixed(2)} • Blind{" "}
                            {optProgress.best.oosNet >= 0 ? "+" : ""}${optProgress.best.oosNet.toFixed(2)} • Total{" "}
                            {optProgress.best.overallNet >= 0 ? "+" : ""}${optProgress.best.overallNet.toFixed(2)} (
                            {optProgress.best.trades} trd)
                          </div>
                        )}
                      </div>
                    )}
                    {optMeta && (
                      <div className="text-[11px] text-slate-400 mb-2">
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono mr-2">{optMeta.symbol} • {optMeta.timeframe} • {optMeta.rangeLabel}</span>
                        Tested <strong className="text-white">{optMeta.tested.toLocaleString()}</strong> / {optMeta.totalPlanned.toLocaleString()} combos in {(optMeta.durationMs / 1000).toFixed(1)}s — click any row to view its balance &amp; drawdown graph
                        {optMeta.capped && (
                          <span className="text-amber-300 ml-2">
                            ({optMeta.samplingMode === "random" ? "smart-sampled across all ranges" : "capped"})
                          </span>
                        )}
                        {optMeta.cancelled && <span className="text-rose-300 ml-2">(stopped early)</span>}
                      </div>
                    )}
                    <table className="w-full text-left font-mono text-[11px]">
                      <thead className="text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-1 pr-2">Parameters</th>
                          <th className="py-1 pr-2">Trd</th>
                          <th className="py-1 pr-2">WR</th>
                          <th className="py-1 pr-2">Total PF</th>
                          <th className="py-1 pr-2">Blind PF</th>
                          <th className="py-1 pr-2">Blind Profit</th>
                          <th className="py-1 pr-2">Max DD</th>
                          <th className="py-1 text-right">Graph</th>
                        </tr>
                      </thead>
                      <tbody>
                        {optRows.slice(0, 60).map((r, i) => (
                          <tr
                            key={i}
                            onClick={async () => {
                              setInputs(r.params);
                              await handleRunBacktest(r.params);
                              setBottomTab("equity");
                            }}
                            className="border-b border-slate-900 hover:bg-slate-800/50 cursor-pointer"
                          >
                            <td className="py-1 pr-2 text-slate-300 truncate max-w-[260px]">
                              {Object.entries(r.params).map(([k, v]) => `${k}=${v}`).join(", ")}
                            </td>
                            <td className="py-1 pr-2">{r.overall.trades}</td>
                            <td className="py-1 pr-2">{r.overall.winRate.toFixed(1)}%</td>
                            <td className="py-1 pr-2">{r.overall.profitFactor.toFixed(2)}</td>
                            <td className="py-1 pr-2 font-bold text-sky-300">{r.outOfSample.profitFactor.toFixed(2)}</td>
                            <td className={`py-1 pr-2 font-bold ${r.outOfSample.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              {r.outOfSample.netProfit >= 0 ? "+" : ""}${r.outOfSample.netProfit.toFixed(2)}
                            </td>
                            <td className="py-1 pr-2 text-rose-300">${r.overall.maxDrawdown.toFixed(2)}</td>
                            <td className="py-1 text-right whitespace-nowrap">
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px]">View Curve</span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {bottomTab === "heatmap" && (
                  heatmapGrid ? (
                    <div className="overflow-auto">
                      <div className="text-[11px] text-slate-400 mb-2">
                        2D Heatmap (OOS Net PnL): <strong className="text-sky-300">{heatmapGrid.xKey}</strong> (cols) × <strong className="text-sky-300">{heatmapGrid.yKey}</strong> (rows)
                      </div>
                      <table className="border-collapse font-mono text-[10px]">
                        <thead>
                          <tr>
                            <th className="p-1 text-slate-500">{heatmapGrid.yKey}\{heatmapGrid.xKey}</th>
                            {heatmapGrid.xs.map((x) => <th key={x} className="p-1 text-slate-300">{x}</th>)}
                          </tr>
                        </thead>
                        <tbody>
                          {heatmapGrid.ys.map((y) => (
                            <tr key={y}>
                              <td className="p-1 text-slate-300 font-bold">{y}</td>
                              {heatmapGrid.xs.map((x) => {
                                const c = heatmapGrid.map.get(`${x}|${y}`);
                                if (!c) return <td key={x} className="p-1 bg-slate-900 text-slate-600">—</td>;
                                const bg = c.oosNet > 0
                                  ? `rgba(16, 185, 129, ${Math.min(0.75, 0.15 + Math.abs(c.oosNet) / 150)})`
                                  : `rgba(244, 63, 94, ${Math.min(0.75, 0.15 + Math.abs(c.oosNet) / 150)})`;
                                return (
                                  <td key={x} style={{ backgroundColor: bg }} className="p-1.5 text-center border border-slate-950 text-white" title={`OOS PF: ${c.oosPf} | WR: ${c.winRate}% | Trades: ${c.trades}`}>
                                    {c.oosNet >= 0 ? "+" : ""}{c.oosNet.toFixed(0)}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="text-slate-500">Enable Sweep on at least 2 inputs and run the Optimizer to view the 2D Heatmap.</div>
                  )
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right Tabbed Inspector */}
        <aside className="w-80 xl:w-96 shrink-0 border-l border-slate-800/90 bg-[#0b101b] flex flex-col min-h-0">
          <div className="h-10 grid grid-cols-3 border-b border-slate-800/90 shrink-0">
            {([
              { id: "inputs", label: "Settings", icon: Sliders },
              { id: "script", label: "Script", icon: Code2 },
              { id: "data", label: "Data", icon: Database },
            ] as const).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  onClick={() => setRightTab(t.id)}
                  className={`flex items-center justify-center gap-1.5 text-[11px] font-semibold border-b-2 transition ${
                    rightTab === t.id ? "border-sky-400 text-sky-300 bg-slate-900/50" : "border-transparent text-slate-400 hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-auto p-3 space-y-3 min-h-0">
            {rightTab === "script" && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-400 uppercase font-bold">
                    <span className="flex items-center gap-1"><Bookmark className="w-3 h-3" /> Saved Scripts</span>
                    <button
                      onClick={() => {
                        setActiveScriptId("");
                        setScriptName("New Custom Script");
                        setCode("// Paste Pine Script v5/v6, JS, or Python here\n");
                      }}
                      className="text-sky-400 hover:text-sky-300 flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> New
                    </button>
                  </div>
                  <select
                    value={activeScriptId}
                    onChange={(e) => {
                      const s = scripts.find((x) => x.id === e.target.value);
                      if (!s) return;
                      setActiveScriptId(s.id);
                      setScriptName(s.name);
                      setLanguage(s.language);
                      setCode(s.code);
                      if (s.defaultParams) setInputs(s.defaultParams);
                    }}
                    className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-200"
                  >
                    {scripts.map((s) => (
                      <option key={s.id} value={s.id}>[{s.language}] {s.name}{s.isBuiltIn ? " (Built-in)" : ""}</option>
                    ))}
                  </select>
                </div>

                <div className="flex gap-1.5">
                  <input
                    value={scriptName}
                    onChange={(e) => setScriptName(e.target.value)}
                    className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 text-slate-100"
                    placeholder="Script name"
                  />
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as BtLanguage)}
                    className="bg-slate-900 border border-slate-800 rounded-lg px-2 py-1.5 font-mono text-sky-300"
                  >
                    <option value="PINE">Pine</option>
                    <option value="JS">JS</option>
                    <option value="PYTHON">Python</option>
                    <option value="MQL5">MQL5</option>
                  </select>
                </div>

                <textarea
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  spellCheck={false}
                  className="w-full h-80 bg-[#070b13] border border-slate-800 rounded-lg p-2.5 font-mono text-[11px] leading-relaxed text-emerald-200 focus:outline-none focus:border-sky-500/60"
                />

                <div className="flex gap-1.5">
                  <button onClick={() => handleSaveScript(false)} className="flex-1 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-200 font-semibold flex items-center justify-center gap-1">
                    <Save className="w-3.5 h-3.5" /> Save
                  </button>
                  <button onClick={() => handleSaveScript(true)} className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold">
                    Copy
                  </button>
                  {activeScriptId && !activeScriptId.startsWith("builtin_") && (
                    <button onClick={handleDeleteScript} className="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </>
            )}

            {rightTab === "inputs" && (
              <>
                <div className="rounded-lg bg-slate-900/70 border border-sky-500/35 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-sky-300 uppercase">Active Indicator</span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[9px] font-bold">{language}</span>
                  </div>
                  <select
                    value={activeScriptId}
                    onChange={(e) => {
                      const s = scripts.find((x) => x.id === e.target.value);
                      if (!s) return;
                      setActiveScriptId(s.id);
                      setScriptName(s.name);
                      setLanguage(s.language);
                      setCode(s.code);
                      if (s.defaultParams) setInputs(s.defaultParams);
                      setSweeps({});
                      setResult(null);
                      setOptRows([]);
                    }}
                    className="w-full bg-[#070b13] border border-slate-800 rounded px-2 py-1.5 text-white font-semibold text-[11px]"
                  >
                    {scripts.map((s) => (
                      <option key={s.id} value={s.id}>{s.name} [{s.language}]</option>
                    ))}
                  </select>
                </div>

                <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 space-y-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Asset, Timeframe &amp; Data Range</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="text-[10px] text-slate-400">Timeframe
                      <select value={timeframe} onChange={(e) => setTimeframe(e.target.value as BtTimeframe)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-2 py-1 text-white font-mono">
                        {BT_TIMEFRAMES.map((tf) => <option key={tf} value={tf}>{tf}</option>)}
                      </select>
                    </label>
                    <label className="text-[10px] text-slate-400">Data Range
                      <select value={rangeLabel} onChange={(e) => setRangeLabel(e.target.value)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-2 py-1 text-white">
                        {RANGE_PRESETS.map((p) => <option key={p.label} value={p.label}>{p.label === "Max" ? "All Available (Max)" : `Last ${p.label}`}</option>)}
                        <option value="Custom">Custom…</option>
                      </select>
                    </label>
                  </div>
                  {rangeLabel === "Custom" && (
                    <div className="flex items-center gap-1.5">
                      <input type="number" min={1} value={customNum} onChange={(e) => setCustomNum(e.target.value)} className="flex-1 bg-[#070b13] border border-slate-700 rounded px-2 py-1 text-white font-mono" />
                      <select value={customUnit} onChange={(e) => setCustomUnit(e.target.value as any)} className="bg-[#070b13] border border-slate-700 rounded px-2 py-1 text-white">
                        <option value="h">Hours</option>
                        <option value="d">Days</option>
                        <option value="mo">Months</option>
                        <option value="y">Years</option>
                      </select>
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500 font-mono">
                    Testing <strong className="text-sky-300">{symbol}</strong> ({candles.length.toLocaleString()} {timeframe} bars loaded)
                  </div>
                </div>

                <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 space-y-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Broker Cost &amp; Risk</div>
                  <select value={brokerProfileId} onChange={(e) => setBrokerProfileId(e.target.value)} className="w-full bg-[#070b13] border border-slate-800 rounded px-2 py-1">
                    {BT_BROKER_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="text-[10px] text-slate-400">Bal ($)
                      <input type="number" value={initialBalance} onChange={(e) => setInitialBalance(Number(e.target.value) || 100)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1.5 py-1 text-white" />
                    </label>
                    <label className="text-[10px] text-slate-400">Lot
                      <input type="number" step="0.01" value={lotSize} onChange={(e) => setLotSize(Number(e.target.value) || 0.01)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1.5 py-1 text-white" />
                    </label>
                    <label className="text-[10px] text-slate-400" title="First % is training data; remaining % is hidden blind test">Train %
                      <input type="number" min={20} max={90} value={isOosSplitPct} onChange={(e) => setIsOosSplitPct(Number(e.target.value) || 70)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1.5 py-1 text-white" />
                    </label>
                  </div>
                  <div className="text-[9.5px] text-slate-500">
                    First {isOosSplitPct}% = Training (past), last {100 - isOosSplitPct}% = Blind Test (future check).
                  </div>
                  <div className="flex items-center justify-between text-[11px] pt-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={newsFilterEnabled} onChange={(e) => setNewsFilterEnabled(e.target.checked)} />
                      USD News Filter (±45m/15m)
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[11px]">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={lossStreakPauseEnabled} onChange={(e) => setLossStreakPauseEnabled(e.target.checked)} />
                      Pause after
                    </label>
                    <input type="number" min={1} max={10} value={lossStreakPauseAfter} onChange={(e) => setLossStreakPauseAfter(Number(e.target.value) || 3)} className="w-10 bg-[#070b13] border border-slate-800 rounded px-1 py-0.5 text-center" />
                    <span className="text-slate-400">L →</span>
                    <input type="number" min={1} max={24} value={lossStreakPauseHours} onChange={(e) => setLossStreakPauseHours(Number(e.target.value) || 4)} className="w-10 bg-[#070b13] border border-slate-800 rounded px-1 py-0.5 text-center" />
                    <span className="text-slate-400">h</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-400 uppercase">Indicator Settings</span>
                    <span className="text-[10px] font-mono text-sky-300">{comboCount.toLocaleString()} combos</span>
                  </div>
                  {(() => {
                    const signalInputs = inputDefs.filter((d) => !isVisualInput(d));
                    const visualInputs = inputDefs.filter((d) => isVisualInput(d));
                    const shown = showVisualInputs ? [...signalInputs, ...visualInputs] : signalInputs;
                    return (
                      <>
                        {shown.map((d) => {
                          const sp = sweeps[d.key];
                          const cnt = getOptionCount(d);
                          const selectedVals = sp?.values && sp.values.length > 0
                            ? sp.values
                            : d.type === "bool"
                              ? [true, false]
                              : d.options || [];
                          const toggleVal = (val: string | boolean) => {
                            const exists = selectedVals.includes(val);
                            const next = exists
                              ? selectedVals.filter((x) => x !== val)
                              : [...selectedVals, val];
                            if (next.length === 0) return;
                            setSweeps((prev) => ({
                              ...prev,
                              [d.key]: { enabled: next.length > 1, values: next },
                            }));
                            if (next.length === 1) {
                              setInputs((p) => ({ ...p, [d.key]: next[0] }));
                            }
                          };

                          return (
                            <div key={d.key} className={`rounded-lg border p-2.5 space-y-2 transition ${sp?.enabled ? "bg-sky-950/25 border-sky-500/40" : "bg-slate-900/60 border-slate-800"}`}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-100 truncate">
                                  {d.label}
                                  {cnt > 1 && <span className="ml-1.5 text-[10px] font-mono text-sky-300">({cnt})</span>}
                                </span>
                                <label className="flex items-center gap-1 text-[10px] text-sky-300 cursor-pointer shrink-0 select-none">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(sp?.enabled)}
                                    onChange={(e) => {
                                      const on = e.target.checked;
                                      setSweeps((prev) => ({
                                        ...prev,
                                        [d.key]: d.type === "bool"
                                          ? { enabled: on, values: on ? [true, false] : [Boolean(inputs[d.key])] }
                                          : d.type === "string" && d.options
                                            ? { enabled: on, values: on ? [...d.options] : [String(inputs[d.key] ?? d.defaultValue)] }
                                            : {
                                                enabled: on,
                                                min: d.min ?? Number(d.defaultValue),
                                                max: d.max ?? Number(d.defaultValue),
                                                step: d.step ?? 1,
                                              },
                                      }));
                                    }}
                                  />
                                  Test multiple
                                </label>
                              </div>

                              {!sp?.enabled ? (
                                d.type === "bool" ? (
                                  <div className="flex gap-1.5">
                                    {([true, false] as const).map((v) => (
                                      <button
                                        key={String(v)}
                                        type="button"
                                        onClick={() => setInputs((p) => ({ ...p, [d.key]: v }))}
                                        className={`flex-1 py-1 rounded text-[10px] font-semibold border transition ${
                                          Boolean(inputs[d.key]) === v
                                            ? "bg-sky-500/20 border-sky-500/50 text-sky-200"
                                            : "bg-[#070b13] border-slate-800 text-slate-400 hover:text-white"
                                        }`}
                                      >
                                        {v ? "ON" : "OFF"}
                                      </button>
                                    ))}
                                  </div>
                                ) : d.type === "string" && d.options ? (
                                  <select
                                    value={String(inputs[d.key] ?? d.defaultValue)}
                                    onChange={(e) => setInputs((p) => ({ ...p, [d.key]: e.target.value }))}
                                    className="w-full bg-[#070b13] border border-slate-800 rounded px-2 py-1 text-slate-100"
                                  >
                                    {d.options.map((o) => <option key={o} value={o}>{o}</option>)}
                                  </select>
                                ) : (
                                  <input
                                    type="number"
                                    step={d.step ?? 0.1}
                                    value={Number(inputs[d.key] ?? d.defaultValue)}
                                    onChange={(e) => setInputs((p) => ({ ...p, [d.key]: d.type === "int" ? Math.round(Number(e.target.value)) : Number(e.target.value) }))}
                                    className="w-full bg-[#070b13] border border-slate-800 rounded px-2 py-1 font-mono text-white"
                                  />
                                )
                              ) : (d.type === "int" || d.type === "float") ? (
                                <div className="grid grid-cols-3 gap-1.5">
                                  <label className="text-[9px] text-slate-400">From
                                    <input type="number" value={sp.min ?? ""} onChange={(e) => setSweeps((p) => ({ ...p, [d.key]: { ...p[d.key], min: Number(e.target.value) } }))} className="w-full mt-0.5 bg-[#070b13] border border-slate-700 rounded px-1.5 py-1 font-mono text-[10px] text-white" />
                                  </label>
                                  <label className="text-[9px] text-slate-400">To
                                    <input type="number" value={sp.max ?? ""} onChange={(e) => setSweeps((p) => ({ ...p, [d.key]: { ...p[d.key], max: Number(e.target.value) } }))} className="w-full mt-0.5 bg-[#070b13] border border-slate-700 rounded px-1.5 py-1 font-mono text-[10px] text-white" />
                                  </label>
                                  <label className="text-[9px] text-slate-400">Step
                                    <input type="number" step="0.01" value={sp.step ?? ""} onChange={(e) => setSweeps((p) => ({ ...p, [d.key]: { ...p[d.key], step: Number(e.target.value) } }))} className="w-full mt-0.5 bg-[#070b13] border border-slate-700 rounded px-1.5 py-1 font-mono text-[10px] text-white" />
                                  </label>
                                </div>
                              ) : d.type === "bool" ? (
                                <div className="flex gap-1.5">
                                  {([true, false] as const).map((v) => {
                                    const active = selectedVals.includes(v);
                                    return (
                                      <button
                                        key={String(v)}
                                        type="button"
                                        onClick={() => toggleVal(v)}
                                        className={`flex-1 py-1 rounded text-[10px] font-semibold border transition ${
                                          active ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-200" : "bg-[#070b13] border-slate-800 text-slate-500"
                                        }`}
                                      >
                                        {active ? "✓ " : ""}{v ? "ON" : "OFF"}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {(d.options || []).map((o) => {
                                    const active = selectedVals.includes(o);
                                    return (
                                      <button
                                        key={o}
                                        type="button"
                                        onClick={() => toggleVal(o)}
                                        className={`px-2 py-1 rounded text-[10px] font-semibold border transition ${
                                          active ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-200" : "bg-[#070b13] border-slate-800 text-slate-500"
                                        }`}
                                      >
                                        {active ? "✓ " : ""}{o}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {visualInputs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowVisualInputs((v) => !v)}
                            className="w-full py-1 text-[10px] text-slate-500 hover:text-slate-300 border border-dashed border-slate-800 rounded-lg"
                          >
                            {showVisualInputs ? "Hide" : "Show"} visual-only settings ({visualInputs.length})
                          </button>
                        )}
                      </>
                    );
                  })()}
                </div>

                {comboBreakdown.parts.length > 0 && (
                  <div className="rounded-lg bg-sky-950/30 border border-sky-500/30 px-2.5 py-1.5 font-mono text-[10px] text-sky-200">
                    {comboBreakdown.parts.map((p) => `${p.count} (${p.label})`).join(" × ")} = <strong>{comboBreakdown.total.toLocaleString()}</strong> combos
                  </div>
                )}

                <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="text-[10px] text-slate-400">Sort Results By
                      <select value={optRankBy} onChange={(e) => setOptRankBy(e.target.value as any)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1 py-1 text-white">
                        <option value="oosPf">Blind Test Profit Factor</option>
                        <option value="oosNet">Blind Test Profit ($)</option>
                        <option value="overallPf">Total Profit Factor</option>
                        <option value="overallNet">Total Profit ($)</option>
                      </select>
                    </label>
                    <label className="text-[10px] text-slate-400">Min Trades
                      <input type="number" value={optMinTrades} onChange={(e) => setOptMinTrades(Number(e.target.value) || 0)} className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1.5 py-1 text-white" />
                    </label>
                  </div>
                  <label className="block text-[10px] text-slate-400">Max Combos per Run
                    <select
                      value={optMaxCombos}
                      onChange={(e) => setOptMaxCombos(Number(e.target.value))}
                      className="w-full mt-0.5 bg-[#070b13] border border-slate-800 rounded px-1.5 py-1 text-white font-mono"
                    >
                      <option value={1000}>1,000 (~2s)</option>
                      <option value={5000}>5,000 (~11s)</option>
                      <option value={15000}>15,000 (~33s)</option>
                      {user?.role === "ADMIN" ? (
                        <>
                          <option value={50000}>50,000 (~2m)</option>
                          <option value={100000}>100,000 (~4m)</option>
                          <option value={250000}>250,000 (~9m)</option>
                        </>
                      ) : (
                        <option value={10000}>10,000 (~22s)</option>
                      )}
                    </select>
                  </label>
                  {comboCount > optMaxCombos && (
                    <div className="rounded bg-amber-500/10 border border-amber-500/30 px-2 py-1 text-[10px] text-amber-200 leading-snug">
                      Total grid is <strong>{comboCount.toLocaleString()}</strong> combos. Will{" "}
                      <strong>smart-sample {optMaxCombos.toLocaleString()}</strong> evenly across all enabled ranges (reduce ranges/steps for an exact 100% test).
                    </div>
                  )}
                  {optimizing && optProgress && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[10px] font-mono text-indigo-200">
                        <span>{optProgress.tested.toLocaleString()} / {optProgress.targetCombos.toLocaleString()} ({optProgress.pct.toFixed(1)}%)</span>
                        <span>{optProgress.etaMs > 0 ? `ETA ${(optProgress.etaMs / 1000).toFixed(0)}s` : `${optProgress.ratePerSec}/s`}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all duration-200"
                          style={{ width: `${Math.min(100, Math.max(2, optProgress.pct))}%` }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="flex gap-1.5">
                    <button
                      onClick={handleRunOptimize}
                      disabled={optimizing}
                      className="flex-1 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Grid className="w-3.5 h-3.5" />{" "}
                      {optimizing
                        ? `Running (${optProgress?.pct.toFixed(0) ?? 0}%)…`
                        : `Run Optimizer (${Math.min(comboCount, optMaxCombos).toLocaleString()})`}
                    </button>
                    {optimizing && (
                      <button
                        type="button"
                        onClick={handleStopOptimize}
                        className="px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 font-bold"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {rightTab === "data" && (
              <div className="space-y-3">
                <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-3 space-y-1.5 font-mono text-[11px]">
                  <div className="text-[10px] font-bold text-slate-400 uppercase font-sans mb-1">{symbol} Archive</div>
                  <div className="flex justify-between"><span className="text-slate-400">Source</span><span className="text-sky-300">{dataStatus?.source || "—"}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">1m Candles</span><span>{(dataStatus?.candleCount || 0).toLocaleString()}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Months</span><span>{dataStatus?.months || 0}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">From</span><span>{formatDateShort(dataStatus?.fromTime ?? null)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">To</span><span>{formatDateShort(dataStatus?.toTime ?? null)}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Repaired Bars</span><span className="text-amber-300">{dataStatus?.badCandlesRepaired || 0}</span></div>
                  <div className="flex justify-between"><span className="text-slate-400">Bad Gaps</span><span className={dataStatus?.gapsDetected ? "text-rose-400" : "text-emerald-400"}>{dataStatus?.gapsDetected || 0}</span></div>
                </div>
                <button
                  onClick={handleSyncData}
                  disabled={syncing}
                  className="w-full py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} /> Sync Latest Candles
                </button>
                <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-400 uppercase">Cached Assets (7d Auto-Clean)</span>
                    <button onClick={handleCleanupUnused} className="text-[10px] text-amber-300 hover:text-amber-200 font-semibold">
                      Clean &gt;7d
                    </button>
                  </div>
                  <div className="space-y-1 max-h-36 overflow-auto font-mono text-[10px]">
                    {cachedSymbols.length === 0 ? (
                      <div className="text-slate-500">No cached assets yet.</div>
                    ) : cachedSymbols.map((cs) => (
                      <div key={cs.symbol} className="flex items-center justify-between py-0.5 border-b border-slate-800/50">
                        <span className="text-slate-200">{cs.symbol}</span>
                        <span className="text-slate-400">{(cs.sizeBytes / 1024 / 1024).toFixed(2)} MB</span>
                        {cs.permanent ? (
                          <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 text-[9px]">Permanent</span>
                        ) : (
                          <span className="text-slate-500">{cs.daysOld}d old</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-900/60 border border-dashed border-slate-700 p-3 text-center space-y-2">
                  <Upload className="w-5 h-5 text-slate-400 mx-auto" />
                  <div className="text-[11px] text-slate-300 font-semibold">Import Dukascopy / HistData / MT5 1m CSV</div>
                  <div className="text-[10px] text-slate-500">Extend archive up to 17–23 years from a single spot source with automatic validation.</div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.txt,.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadCsv(f);
                      e.target.value = "";
                    }}
                  />
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
                  >
                    Choose CSV / JSON File
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Toast */}
      {toast && (
        <div className={`fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-lg border text-xs font-semibold shadow-xl ${
          toast.ok ? "bg-emerald-950/95 border-emerald-500/50 text-emerald-200" : "bg-rose-950/95 border-rose-500/50 text-rose-200"
        }`}>
          {toast.text}
        </div>
      )}
    </div>
  );
}
