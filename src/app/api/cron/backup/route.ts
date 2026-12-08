import { NextRequest, NextResponse } from "next/server";
import { getLastBackup, runDailyBackup } from "@/lib/backup";
import { requireAdmin } from "@/lib/session";

export const dynamic = "force-dynamic";

function cronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) return false;
  const header =
    req.headers.get("x-cron-secret") ||
    (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return Boolean(header) && header === secret;
}

async function handle(req: NextRequest) {
  try {
    if (!cronAuthorized(req)) {
      const gate = await requireAdmin(req);
      if (!gate.ok) return gate.response;
    }
    const result = await runDailyBackup("cron");
    return NextResponse.json({ ...result, last: await getLastBackup() }, { status: result.ok ? 200 : 502 });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Backup failed" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
