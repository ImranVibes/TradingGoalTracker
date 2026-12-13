import { NextResponse } from "next/server";
import { checkConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const dbStatus = await checkConnection(true);
  return NextResponse.json(
    {
      status: dbStatus.isPostgres ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      database: dbStatus,
    },
    { status: dbStatus.isPostgres ? 200 : 503 }
  );
}
