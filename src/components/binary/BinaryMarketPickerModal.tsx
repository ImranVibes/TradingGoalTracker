"use client";

import React, { useState, useMemo } from "react";
import { X, Search, Check, Sliders, RefreshCw } from "lucide-react";
import type { DerivMarketSymbol } from "@/lib/derivClient";
import {
  ALL_BINARY_STRATEGIES,
  ALL_TIMEFRAMES,
  type BinaryStrategyId,
  type BinaryTimeframe,
} from "@/lib/binaryStrategy";
import type { SymbolBinaryConfig } from "@/lib/binaryEngineRunner";

interface BinaryMarketPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  allSymbols: DerivMarketSymbol[];
  symbolConfigs: SymbolBinaryConfig[];
  onSave: (updated: SymbolBinaryConfig[]) => Promise<void>;
  onRefreshSymbols: () => Promise<void>;
}

const CATEGORIES = ["All", "Synthetic", "Forex", "Commodities", "Crypto"] as const;

export function BinaryMarketPickerModal({
  isOpen,
  onClose,
  allSymbols,
  symbolConfigs,
  onSave,
  onRefreshSymbols,
}: BinaryMarketPickerModalProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All");
  const [draft, setDraft] = useState<SymbolBinaryConfig[]>(symbolConfigs);
  const [editingSymbol, setEditingSymbol] = useState<string | null>(
    symbolConfigs[0]?.symbol || null
  );
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setDraft(symbolConfigs);
      setEditingSymbol(symbolConfigs[0]?.symbol || null);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, symbolConfigs]);

  const filteredSymbols = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSymbols.filter((s) => {
      if (category !== "All" && s.category !== category) return false;
      if (q && !s.symbol.toLowerCase().includes(q) && !s.label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [allSymbols, category, search]);

  if (!isOpen) return null;

  const isSelected = (sym: string) => draft.some((d) => d.symbol === sym);

  const toggleSymbol = (symObj: DerivMarketSymbol) => {
    if (isSelected(symObj.symbol)) {
      if (draft.length <= 1) return; // keep at least 1
      const next = draft.filter((d) => d.symbol !== symObj.symbol);
      setDraft(next);
      if (editingSymbol === symObj.symbol) {
        setEditingSymbol(next[0]?.symbol || null);
      }
    } else {
      if (draft.length >= 150) return;
      const newEntry: SymbolBinaryConfig = {
        symbol: symObj.symbol,
        label: symObj.label,
        timeframes: ["1m", "3m"],
        enabledStrategies: ALL_BINARY_STRATEGIES.map((s) => s.id),
      };
      setDraft([...draft, newEntry]);
      setEditingSymbol(symObj.symbol);
    }
  };

  const activeEdit = draft.find((d) => d.symbol === editingSymbol) || draft[0];

  const toggleTf = (tf: BinaryTimeframe) => {
    if (!activeEdit) return;
    setDraft((prev) =>
      prev.map((d) => {
        if (d.symbol !== activeEdit.symbol) return d;
        const exists = d.timeframes.includes(tf);
        if (exists && d.timeframes.length <= 1) return d;
        return {
          ...d,
          timeframes: exists
            ? d.timeframes.filter((t) => t !== tf)
            : [...d.timeframes, tf],
        };
      })
    );
  };

  const toggleStrategy = (sid: BinaryStrategyId) => {
    if (!activeEdit) return;
    setDraft((prev) =>
      prev.map((d) => {
        if (d.symbol !== activeEdit.symbol) return d;
        const exists = d.enabledStrategies.includes(sid);
        if (exists && d.enabledStrategies.length <= 1) return d;
        return {
          ...d,
          enabledStrategies: exists
            ? d.enabledStrategies.filter((s) => s !== sid)
            : [...d.enabledStrategies, sid],
        };
      })
    );
  };

  const setExpiryOverride = (val: number) => {
    if (!activeEdit) return;
    setDraft((prev) =>
      prev.map((d) =>
        d.symbol === activeEdit.symbol ? { ...d, expiryCandlesOverride: val } : d
      )
    );
  };

  const handleSave = async () => {
    setSaving(true);
    await onSave(draft);
    setSaving(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-5xl bg-[#0D111A] border border-cyan-500/20 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-cyan-500/15 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#00F0FF]" />
              Multi-Market &amp; Timeframe Scanner Matrix ({draft.length}/150)
            </h3>
            <p className="text-xs text-slate-400">
              Select up to 150 Deriv markets and customize timeframes, expiry candles, and strategies per symbol.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={async () => {
                setRefreshing(true);
                await onRefreshSymbols();
                setRefreshing(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-800 text-xs text-cyan-300 border border-cyan-500/20 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Sync Deriv Symbols
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left: Searchable Symbol Picker */}
          <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-cyan-500/15 p-4 flex flex-col gap-3 overflow-hidden">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol (e.g. R_100, XAU, EURUSD, BTC)..."
                className="w-full bg-[#07090E] border border-cyan-500/20 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    category === cat
                      ? "bg-[#00F0FF]/20 text-[#00F0FF] border border-[#00F0FF]/40"
                      : "bg-[#07090E] text-slate-400 border border-white/5 hover:text-white"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 max-h-[340px]">
              {filteredSymbols.map((s) => {
                const active = isSelected(s.symbol);
                return (
                  <div
                    key={s.symbol}
                    onClick={() => toggleSymbol(s)}
                    className={`flex items-center justify-between px-3 py-2 rounded-xl border cursor-pointer transition-all ${
                      active
                        ? "bg-cyan-500/10 border-cyan-500/35 text-white"
                        : "bg-[#07090E]/80 border-white/5 text-slate-300 hover:border-white/15"
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold flex items-center gap-2">
                        <span>{s.label}</span>
                        <span className="font-mono text-[10px] text-cyan-400">{s.symbol}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {s.category} • ~{s.defaultPayoutPct}% payout
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                        active
                          ? "bg-[#00F0FF] border-[#00F0FF] text-slate-950"
                          : "border-slate-700"
                      }`}
                    >
                      {active && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Per-Symbol Matrix */}
          <div className="lg:col-span-6 p-4 flex flex-col gap-4 overflow-y-auto">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-2">
                Active Watchlist (Click to Configure)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {draft.map((d) => (
                  <button
                    key={d.symbol}
                    onClick={() => setEditingSymbol(d.symbol)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border transition-all ${
                      activeEdit?.symbol === d.symbol
                        ? "bg-[#00F0FF]/20 border-[#00F0FF] text-[#00F0FF]"
                        : "bg-[#07090E] border-white/10 text-slate-300 hover:text-white"
                    }`}
                  >
                    {d.symbol} ({d.timeframes.join(",")})
                  </button>
                ))}
              </div>
            </div>

            {activeEdit && (
              <div className="bg-[#07090E] border border-cyan-500/15 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold text-white font-mono">{activeEdit.symbol}</div>
                    <div className="text-[11px] text-slate-400">{activeEdit.label || "Deriv Market"}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-slate-400">Expiry Override (Candles):</label>
                    <select
                      value={activeEdit.expiryCandlesOverride || 0}
                      onChange={(e) => setExpiryOverride(Number(e.target.value))}
                      className="bg-[#0D111A] border border-white/15 rounded-lg px-2 py-1 text-xs text-white font-mono"
                    >
                      <option value={0}>Auto (Strategy Default)</option>
                      <option value={1}>1 Candle</option>
                      <option value={2}>2 Candles</option>
                      <option value={3}>3 Candles</option>
                      <option value={4}>4 Candles</option>
                      <option value={5}>5 Candles</option>
                    </select>
                  </div>
                </div>

                {/* Timeframes */}
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">Active Timeframes</div>
                  <div className="flex flex-wrap gap-2">
                    {ALL_TIMEFRAMES.map((tf) => {
                      const on = activeEdit.timeframes.includes(tf.id);
                      return (
                        <button
                          key={tf.id}
                          onClick={() => toggleTf(tf.id)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold border transition-all ${
                            on
                              ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300"
                              : "bg-[#0D111A] border-white/10 text-slate-400 hover:text-white"
                          }`}
                        >
                          {tf.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Strategies */}
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    Enabled Strategies for {activeEdit.symbol}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ALL_BINARY_STRATEGIES.map((st) => {
                      const on = activeEdit.enabledStrategies.includes(st.id);
                      return (
                        <button
                          key={st.id}
                          onClick={() => toggleStrategy(st.id)}
                          className={`p-2.5 rounded-xl border text-left transition-all ${
                            on
                              ? "bg-cyan-500/10 border-cyan-500/35 text-white"
                              : "bg-[#0D111A] border-white/5 text-slate-500"
                          }`}
                        >
                          <div className="text-xs font-bold flex items-center justify-between">
                            <span>{st.shortName}</span>
                            <span className="text-[10px] font-mono text-cyan-400">
                              {st.defaultExpiryCandles}c
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">{st.regimeFit}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-cyan-500/15 flex items-center justify-end gap-3 bg-[#07090E]/60">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#00F0FF] to-[#10B981] text-slate-950 text-xs font-bold hover:brightness-110 disabled:opacity-50"
          >
            {saving ? "Saving Matrix..." : "Save Multi-Market Config"}
          </button>
        </div>
      </div>
    </div>
  );
}
