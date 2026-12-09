"use client";

import React, { useEffect, useState } from "react";
import { LogOut, Settings, ShieldCheck } from "lucide-react";

interface Me {
  id: string;
  username: string;
  role: "ADMIN" | "USER";
  name: string;
}

export function BinaryAccountMenu() {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data) => {
        if (data?.user) setMe(data.user);
      })
      .catch(() => {});
  }, []);

  const signOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    window.location.href = "/login";
  };

  return (
    <div
      className="relative flex items-center gap-2"
      style={{ flexDirection: "column", alignItems: "flex-end" }}
    >
      <div
        onClick={() => setOpen((o) => !o)}
        className="relative inline-flex py-2 px-4 rounded-xl bg-[#07090E] border border-[var(--border,rgba(56,189,248,0.14))] hover:border-[#00F0FF] text-slate-300 hover:text-[#00F0FF] text-xs font-mono font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00F0FF] focus-visible:ring-offset-2"
        style={{ flexShrink: 0 }}
      >
        <Settings className="w-3.5 h-3.5 mr-1.5" />
        {me?.name?.split(" ")[0] || "Profile"}
        <svg
          className="w-3 h-3 absolute right-1.5 top-1/2 -translate-y-0.5 transition-transform"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path d="M9 5l7 7-7 7" />
        </svg>
      </div>

      {me && open && (
        <div
          className="absolute right-0 mt-2 w-max max-h-64 overflow-hidden rounded-2xl bg-[#07090E] border border-[var(--border,rgba(56,189,248,0.14))] shadow-2xl z-20"
          role="menu"
          aria-label="User profile menu"
        >
          {/* My Profile item */}
          <div
            role="menuitem"
            tabIndex={0}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-transparent hover:border-cyan-500 hover:text-[#00F0FF] transition-colors"
            onClick={() => {
              window.location.href = "/profile";
              setOpen(false);
            }}
          >
            <Settings className="w-3.5 h-3.5 mr-1.5" />
            My Profile
          </div>

          {/* Admin Panel item - only for admins */}
          {me?.role === "ADMIN" && (
            <div
              role="menuitem"
              tabIndex={0}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-rose-500/20 bg-rose-500/5 text-rose-300 hover:border-rose-400 transition-colors"
              onClick={() => {
                window.location.href = "/admin";
                setOpen(false);
              }}
            >
              <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />
              Admin Panel
            </div>
          )}

          {/* Divider when admin */}
          {me?.role === "ADMIN" && (
            <div role="separator" className="my-0.5 h-[0.5px] bg-[rgba(56,189,248,0.1)]" />
          )}

          {/* Log Out item - always visible */}
          <div
            role="menuitem"
            tabIndex={0}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-transparent hover:border-cyan-500 hover:text-[#00F0FF] transition-colors text-xs font-medium"
            onClick={() => signOut()}
          >
            <LogOut className="w-3.5 h-3.5 mr-1.5" />
            Log Out
          </div>
        </div>
      )}
    </div>
  );
}