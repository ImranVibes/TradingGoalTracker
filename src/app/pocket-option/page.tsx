"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PocketOptionTerminal } from "@/components/binary/PocketOptionTerminal";

/**
 * Permanent Pocket Option trading route (spec §2.1).
 *
 * The terminal used to live behind a React state flag on /binary-trading: switching to it never
 * changed the URL, so a refresh dropped the user back on the Deriv dashboard and the desk could
 * not be opened directly. This page IS the destination — it survives refresh, direct opens, new
 * tabs and restarts like any other route.
 */
export default function PocketOptionPage() {
  const router = useRouter();

  // Session-expired handling from middleware: /pocket-option?auth_error=... mirrors the
  // /binary-trading pattern so the user is told why they landed on the login instead of silently.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth_error")) {
      window.history.replaceState({}, "", "/pocket-option");
    }
  }, []);

  return <PocketOptionTerminal onExitPocketOption={() => router.push("/binary-trading")} />;
}
