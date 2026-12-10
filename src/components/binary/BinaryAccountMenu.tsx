"use client";

import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, LayoutDashboard, LogOut, Settings, ShieldCheck, User } from "lucide-react";

interface Me {
  id: string;
  username: string;
  role: "ADMIN" | "USER";
  name: string;
}

interface BinaryAccountMenuProps {
  onOpenSettings?: () => void;
}

function getInitials(name?: string, username?: string): string {
  const source = (name || username || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function BinaryAccountMenu({ onOpenSettings }: BinaryAccountMenuProps) {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (data?.user) setMe(data.user);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const signOut = async () => {
    setOpen(false);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    window.location.href = "/login";
  };

  const handleSettings = () => {
    setOpen(false);
    if (onOpenSettings) {
      onOpenSettings();
      return;
    }
    window.location.href = "/binary-trading?tab=settings";
  };

  const initials = getInitials(me?.name, me?.username);
  const isAdmin = me?.role === "ADMIN";

  return (
    <div ref={containerRef} className="relative flex items-center shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        title={me ? `${me.name} (@${me.username})` : "Account menu"}
        className={`group inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF]/70 ${
          open
            ? "bg-[#0F172A] border-[#00F0FF]/60 shadow-[0_0_20px_rgba(0,240,255,0.18)]"
            : "bg-[#07090E] border-[rgba(56,189,248,0.22)] hover:border-[#00F0FF]/50 hover:bg-[#0D1322]"
        }`}
      >
        <span className="relative flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-sky-500/25 to-cyan-500/15 border border-cyan-400/35 text-[11px] font-bold tracking-tight text-cyan-200">
          {me ? initials : <User className="w-3.5 h-3.5 text-cyan-300" />}
          <span
            className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border border-[#07090E] ${
              isAdmin ? "bg-sky-400" : "bg-emerald-400"
            }`}
          />
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 group-hover:text-cyan-300 transition-transform duration-150 ${
            open ? "rotate-180 text-cyan-300" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Account options"
          className="absolute right-0 top-full mt-2.5 w-64 rounded-2xl bg-[#0B101B]/95 backdrop-blur-xl border border-slate-700/80 shadow-[0_24px_60px_rgba(0,0,0,0.75)] z-50 overflow-hidden"
        >
          {/* User Identity Header */}
          <div className="px-4 py-3 border-b border-slate-800/90 bg-slate-900/40">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {me?.name || "Account"}
                </p>
                <p className="text-[11px] text-slate-400 font-mono truncate">
                  @{me?.username || "user"}
                </p>
              </div>
              <span
                className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  isAdmin
                    ? "bg-sky-500/15 text-sky-300 border-sky-500/30"
                    : "bg-slate-800 text-slate-300 border-slate-700"
                }`}
              >
                {isAdmin ? "Admin" : "Member"}
              </span>
            </div>
          </div>

          {/* Menu Actions */}
          <div className="p-1.5 space-y-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                window.location.href = "/";
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer text-left"
            >
              <LayoutDashboard className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Main Workspace</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                window.location.href = "/profile";
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer text-left"
            >
              <User className="w-4 h-4 text-sky-400 shrink-0" />
              <span>My Profile</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={handleSettings}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 hover:text-white hover:bg-slate-800/80 transition-colors cursor-pointer text-left"
            >
              <Settings className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>Settings</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  window.location.href = "/admin";
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-sky-300 hover:text-sky-200 bg-sky-500/5 hover:bg-sky-500/15 border border-sky-500/15 transition-colors cursor-pointer text-left"
              >
                <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Admin Panel</span>
              </button>
            )}
          </div>

          <div className="border-t border-slate-800/90 p-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={signOut}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-rose-300 hover:text-rose-200 hover:bg-rose-500/10 transition-colors cursor-pointer text-left"
            >
              <LogOut className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
