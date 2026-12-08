import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { extractClientIp } from "@/lib/auth";
import {
  createUser,
  findUserByReferralCode,
  generateUsername,
  recordAudit,
} from "@/lib/users";

export const dynamic = "force-dynamic";

// Signups are unauthenticated, so they get their own small per-IP budget.
const WINDOW_MS = 60 * 60_000;
const MAX_PER_WINDOW = 5;
const attempts = ((globalThis as any).__binaryRegisterAttempts ||= new Map<
  string,
  { count: number; resetAt: number }
>()) as Map<string, { count: number; resetAt: number }>;

function overBudget(ip: string): boolean {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  if (attempts.size > 5000) attempts.clear();
  return entry.count > MAX_PER_WINDOW;
}

const RegisterSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.string().min(5).max(160),
  username: z.string().max(32).optional(),
  password: z.string().min(8).max(128),
  referralCode: z.string().max(32).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = extractClientIp(req);
    if (overBudget(ip)) {
      return NextResponse.json(
        { success: false, error: "Too many sign-up attempts. Try again in an hour." },
        { status: 429 }
      );
    }

    const parsed = RegisterSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error:
            parsed.error.issues[0]?.message ||
            "Enter your name, email and a password of at least 8 characters.",
        },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const code = (data.referralCode || "").trim().toUpperCase();
    let referrer = null as Awaited<ReturnType<typeof findUserByReferralCode>>;
    if (code) {
      referrer = await findUserByReferralCode(code);
      if (!referrer) {
        return NextResponse.json(
          { success: false, error: "That referral code does not exist." },
          { status: 400 }
        );
      }
    }

    const username =
      (data.username || "").trim() || generateUsername(data.name || data.email.split("@")[0]);

    const user = await createUser({
      username,
      name: data.name,
      email: data.email,
      password: data.password,
      role: "USER",
      status: "PENDING",
      // Nothing is usable until an administrator approves the account.
      botAccess: false,
      referredBy: referrer?.referralCode || "",
      notes: referrer ? `Self-registered via ${referrer.username}` : "Self-registered",
    });

    await recordAudit({
      actorId: user.id,
      actorUsername: user.username,
      action: "USER_REGISTER",
      targetId: user.id,
      targetUsername: user.username,
      detail: referrer ? `pending approval · referral=${referrer.username}` : "pending approval",
    });

    return NextResponse.json({
      success: true,
      status: "PENDING",
      message:
        "Account created. An administrator has to approve it before you can sign in.",
      username: user.username,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Could not create the account." },
      { status: 400 }
    );
  }
}
