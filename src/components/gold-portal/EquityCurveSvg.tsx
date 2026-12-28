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
      <div className="h-[110px] rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-center justify-center text-xs text-slate-500">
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
  const strokeColor = isProfit ? "#57c793" : "#e8686e";
  const fillColor = isProfit ? "rgba(87, 199, 147, 0.16)" : "rgba(232, 104, 110, 0.16)";
  const baseLineY = pad + (1 - (startingBalance - minVal) / range) * (height - pad * 2);
  const areaD = `${pathD} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - pad + 1).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - pad + 1).toFixed(1)} Z`;
  const gradId = isProfit ? "gpEqFillUp" : "gpEqFillDown";

  return (
    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800/80">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2.5">
        <span className="font-semibold text-slate-200">{title}</span>
        <div className="flex items-center gap-3 font-mono">
          <span className="text-slate-500">Start: ${startingBalance.toFixed(2)}</span>
          <span className={`font-bold ${isProfit ? "text-emerald-400" : "text-rose-400"}`}>
            Now: ${lastEq.toFixed(2)}
          </span>
        </div>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" style={{ height }} role="img" aria-label={title}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fillColor} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </linearGradient>
        </defs>
        <line
          x1={pad}
          y1={baseLineY}
          x2={width - pad}
          y2={baseLineY}
          stroke="rgba(236, 224, 196, 0.2)"
          strokeDasharray="4 4"
        />
        <path d={areaD} fill={`url(#${gradId})`} stroke="none" />
        <path d={pathD} fill="none" stroke={strokeColor} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
        <circle
          cx={coords[coords.length - 1].x}
          cy={coords[coords.length - 1].y}
          r={3.4}
          fill={strokeColor}
          stroke="#0b0d11"
          strokeWidth={1.6}
        />
      </svg>
    </div>
  );
};
