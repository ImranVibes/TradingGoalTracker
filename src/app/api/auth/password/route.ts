import { NextRequest, NextResponse } from "next/server";
import { changeOwnPassword } from "@/lib/users";
import { issueSessionCookie, requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const gate = await requireUser(req);
    if (!gate.ok) return gate.response;

    const body = await req.json().catch(() => ({}));
    const currentPassword = String(body.current_password || body.currentPassword || "");
    const newPassword = String(body.new_password || body.newPassword || "");

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { success: false, error: "Current password and new password are required." },
        { status: 400 }
      );
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      return NextResponse.json(
        { success: false, error: "New password must be between 6 and 128 characters." },
        { status: 400 }
      );
    }

    const result = await changeOwnPassword(gate.user.id, currentPassword, newPassword);
    if (!result.ok || !result.user) {
      return NextResponse.json({ success: false, error: result.error }, { status: 401 });
    }

    const res = NextResponse.json({
      success: true,
      message: "Password updated successfully.",
    });
    // Rotating the session version signs other devices out; re-issue this one.
    await issueSessionCookie(res, result.user, req);
    return res;
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
