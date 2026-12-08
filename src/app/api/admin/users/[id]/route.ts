import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { deleteUser, getUserById, recordAudit, toPublicUser, updateUser } from "@/lib/users";

export const dynamic = "force-dynamic";

const UpdateUserSchema = z
  .object({
    username: z.string().min(3).max(32).optional(),
    name: z.string().max(80).optional(),
    email: z.string().max(160).optional(),
    password: z.string().min(6).max(128).optional(),
    role: z.enum(["ADMIN", "USER"]).optional(),
    status: z.enum(["ACTIVE", "SUSPENDED", "PENDING"]).optional(),
    botAccess: z.boolean().optional(),
    referredBy: z.string().max(32).optional(),
    notes: z.string().max(500).optional(),
    limits: z
      .object({
        maxStakeUsd: z.number().min(0.35).max(5000).optional(),
        maxDailyLossUsd: z.number().min(1).max(50000).optional(),
        maxMartingaleSteps: z.number().min(1).max(5).optional(),
        maxOpenTrades: z.number().min(1).max(15).optional(),
      })
      .optional(),
  })
  .strict();

export async function PATCH(req: NextRequest, ctx: { params: { id: string } }) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  try {
    const id = String(ctx.params?.id || "");
    const parsed = UpdateUserSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Invalid update" },
        { status: 400 }
      );
    }

    const target = await getUserById(id);
    if (!target) {
      return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
    }

    // An admin cannot strip their own privileges or lock themselves out.
    if (id === gate.user.id) {
      if (parsed.data.role && parsed.data.role !== "ADMIN") {
        return NextResponse.json(
          { success: false, error: "You cannot remove your own admin role." },
          { status: 400 }
        );
      }
      if (parsed.data.status && parsed.data.status !== "ACTIVE") {
        return NextResponse.json(
          { success: false, error: "You cannot suspend your own account." },
          { status: 400 }
        );
      }
      if (parsed.data.botAccess === false) {
        return NextResponse.json(
          { success: false, error: "You cannot remove your own bot access." },
          { status: 400 }
        );
      }
    }

    const result = await updateUser(id, parsed.data);
    if (!result.ok || !result.user) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    const changed = Object.keys(parsed.data)
      .filter((k) => k !== "password")
      .join(", ");
    await recordAudit({
      actorId: gate.user.id,
      actorUsername: gate.user.username,
      action: parsed.data.password ? "USER_UPDATE_PASSWORD" : "USER_UPDATE",
      targetId: id,
      targetUsername: result.user.username,
      detail: parsed.data.password ? `${changed}${changed ? ", " : ""}password changed` : changed,
    });

    return NextResponse.json({ success: true, user: toPublicUser(result.user) });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update user" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest, ctx: { params: { id: string } }) {
  const gate = await requireAdmin(req);
  if (!gate.ok) return gate.response;

  try {
    const id = String(ctx.params?.id || "");
    if (id === gate.user.id) {
      return NextResponse.json(
        { success: false, error: "You cannot delete your own account." },
        { status: 400 }
      );
    }
    const target = await getUserById(id);
    if (!target) {
      return NextResponse.json({ success: false, error: "User not found" }, { status: 404 });
    }

    const result = await deleteUser(id);
    if (!result.ok) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    await recordAudit({
      actorId: gate.user.id,
      actorUsername: gate.user.username,
      action: "USER_DELETE",
      targetId: id,
      targetUsername: target.username,
      detail: "Account removed",
    });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to delete user" },
      { status: 500 }
    );
  }
}
