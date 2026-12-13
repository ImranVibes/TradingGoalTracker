import { NextRequest, NextResponse } from "next/server";
import { getGoldSessionUser, issueGoldSessionCookie, requireGoldUser } from "@/lib/goldSession";
import { changeOwnGoldPassword, getGoldUserById, toPublicGoldUser } from "@/lib/goldUsers";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getGoldSessionUser(req);
  if (!user) {
    return NextResponse.json({ success: false, authenticated: false }, { status: 401 });
  }
  return NextResponse.json({
    success: true,
    authenticated: true,
    user: toPublicGoldUser(user),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireGoldUser(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  if (body.action === "change_password") {
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");
    const result = await changeOwnGoldPassword(auth.user.id, currentPassword, newPassword);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }
    const updated = await getGoldUserById(auth.user.id);
    const res = NextResponse.json({ success: true, message: "Password updated successfully." });
    if (updated) {
      await issueGoldSessionCookie(res, updated, req);
    }
    return res;
  }

  return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
}
