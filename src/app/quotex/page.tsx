"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { QuotexTerminal } from "@/components/quotex/QuotexTerminal";

/**
 * Dedicated Quotex trading route. Separate workspace from Deriv (/binary-trading)
 * and Pocket Option (/pocket-option).
 */
export default function QuotexPage() {
  const router = useRouter();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth_error")) {
      window.history.replaceState({}, "", "/quotex");
    }
  }, []);

  return <QuotexTerminal onExit={() => router.push("/binary-trading")} />;
}
