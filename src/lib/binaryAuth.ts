import { NextRequest, NextResponse } from "next/server";
import { requireBotAccess } from "./session";
import { runWithBinaryTenant } from "./tenant";

/**
 * Authenticates the request against the live user record, checks that the account
 * has bot access, then enters that user's isolated binary workspace for the handler.
 * All binary config, engine state and demo balances are keyed by that tenant.
 */
export async function withBinaryTenant(
  req: NextRequest,
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const gate = await requireBotAccess(req);
  if (!gate.ok) return gate.response;
  return runWithBinaryTenant(gate.user.tenantId, handler);
}
