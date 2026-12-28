"use client";

import React, { useState } from "react";
import { Info } from "lucide-react";

interface InfoTooltipProps {
  text: string;
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({ text }) => {
  const [open, setOpen] = useState(false);

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="text-slate-400 hover:text-amber-300 transition p-0.5 rounded focus:outline-none"
        aria-label={text}
      >
        <Info className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span className="gp-menu-panel absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-60 p-2.5 text-[11.5px] leading-relaxed text-slate-200 pointer-events-none">
          {text}
        </span>
      )}
    </span>
  );
};
