import { NextRequest, NextResponse } from "next/server";
import { requireBotAccess } from "./session";
import { runWithBinaryTenant } from "./tenant";

/**
 * Quotex requests run in their own isolated workspace (`<user>__qx`).
 * Config, history, presets and optimizer results live apart from Deriv and Pocket Option.
 */
export async function withQuotexTenant(
  req: NextRequest,
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const gate = await requireBotAccess(req);
  if (!gate.ok) return gate.response;
  return runWithBinaryTenant(`${gate.user.tenantId}__qx`, handler);
}
