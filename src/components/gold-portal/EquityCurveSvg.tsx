"use client";

import React from "react";

interface EquityPoint {
  label?: string;
  equity: number;
}

interface EquityCurveSvgProps {
  points: EquityPoint[];
  startingBalance: number;
  title?: string;
  height?: number;
}

export const EquityCurveSvg: React.FC<EquityCurveSvgProps> = ({
  points,
  startingBalance,
  title = "Equity Curve",
  height = 140,
}) => {
  if (!points || points.length < 2) {
    return (
      <div className="h-[110px] rounded-lg bg-slate-950/60 border border-slate-800/80 flex items-center justify-center text-xs text-slate-500">
        Not enough closed trades to plot {title.toLowerCase()}.
      </div>
    );
  }

  const width = 640;
  const pad = 16;
  const values = points.map((p) => p.equity);
  const minVal = Math.min(...values, startingBalance);
  const maxVal = Math.max(...values, startingBalance);
  const range = Math.max(1, maxVal - minVal);

  const coords = points.map((p, i) => {
    const x = pad + (i / (points.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (p.equity - minVal) / range) * (height - pad * 2);
    return { x, y, equity: p.equity };
  });

  const pathD = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");

  const lastEq = values[values.length - 1];
  const isProfit = lastEq >= startingBalance;
  const strokeColor = isProfit ? "#10b981" : "#ef4444";
  const baseLineY = pad + (1 - (startingBalance - minVal) / range) * (height - pad * 2);

  return (
    <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800/80">
      <div className="flex items-center justify-between text-xs mb-2">
        <span className="font-semibold text-slate-300">{title}</span>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-slate-400">Start: ${startingBalance.toFixed(2)}</span>
          <span className={`font-bold ${isProfit ? "text-emerald-400" : "text-rose-400"}`}>
            Current: ${lastEq.toFixed(2)}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }}>
        <line
          x1={pad}
          y1={baseLineY}
          x2={width - pad}
          y2={baseLineY}
          stroke="rgba(148,163,184,0.25)"
          strokeDasharray="4 4"
        />
        <path d={pathD} fill="none" stroke={strokeColor} strokeWidth={2.2} strokeLinejoin="round" />
      </svg>
    </div>
  );
};
