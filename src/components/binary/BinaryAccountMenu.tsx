"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, LogOut, Settings, ShieldCheck } from "lucide-react";

interface Me {
  id: string;
  username: string;
  role: "ADMIN" | "USER";
  name: string;
}

export function BinaryAccountMenu() {
  const [me, setMe] = useState<Me | null>(null);
  const [journalHref, setJournalHref] = useState("/");

  useEffect(() => {
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data) => {
        if (data?.user) setMe(data.user);
      })
      .catch(() => {});
    if (window.location.hostname.startsWith("binary.")) {
      setJournalHref("https://trading.vibetools.digital");
    }
  }, []);

  const signOut = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {}
    window.location.href = "/login";
  };

  const linkClass =
    "px-2.5 py-2 rounded-xl bg-[#07090E] border border-cyan-500/20 hover:border-[#00F0FF] text-slate-300 hover:text-[#00F0FF] text-xs font-mono font-semibold flex items-center gap-1.5 transition-all shrink-0";

  return (
    <div className="flex items-center gap-1.5 shrink-0">
      {me?.role === "ADMIN" && (
        <>
          <Link href="/admin" className={linkClass} title="Manage users">
            <ShieldCheck className="w-3.5 h-3.5" />
            Admin
          </Link>
          <a href={journalHref} className={linkClass} title="Open the trading journal">
            <BookOpen className="w-3.5 h-3.5" />
            Journal
          </a>
        </>
      )}
      <Link href="/profile" className={linkClass} title="Your profile and account">
        <Settings className="w-3.5 h-3.5" />
        {me?.name?.split(" ")[0] || "Profile"}
      </Link>
      <button
        onClick={signOut}
        className="px-2.5 py-2 rounded-xl bg-[#07090E] border border-rose-500/25 hover:border-rose-400 text-slate-300 hover:text-rose-300 text-xs font-mono font-semibold flex items-center gap-1.5 transition-all shrink-0"
        title="Sign out"
      >
        <LogOut className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
