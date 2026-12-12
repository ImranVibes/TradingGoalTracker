import { NextRequest, NextResponse } from "next/server";
import { requireBotAccess } from "./session";
import { runWithBinaryTenant } from "./tenant";

export function isPocketOptionDeskRequest(req: NextRequest): boolean {
  return (
    req.headers.get("x-binary-desk") === "pocket_option" ||
    req.nextUrl.searchParams.get("desk") === "pocket_option"
  );
}

/**
 * Authenticates the request against the live user record, checks that the account
 * has bot access, then enters that user's isolated binary workspace for the handler.
 * Deriv and Pocket Option each own a completely separate workspace (settings, history,
 * matrix, presets, open contracts) while sharing the same strategy definitions.
 */
export async function withBinaryTenant(
  req: NextRequest,
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const gate = await requireBotAccess(req);
  if (!gate.ok) return gate.response;
  const tenant = isPocketOptionDeskRequest(req) ? `${gate.user.tenantId}__po` : gate.user.tenantId;
  return runWithBinaryTenant(tenant, handler);
}
