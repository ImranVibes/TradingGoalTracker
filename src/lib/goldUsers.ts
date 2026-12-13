import crypto from "crypto";
import { execGoldQuery, getSettingValue, setSettingValue, updateSettingValue } from "./db";

const GOLD_USERS_KEY = "gold_users_v1";
const GOLD_AUDIT_KEY = "gold_admin_audit_v1";
const GOLD_SSO_NONCES_KEY = "gold_sso_nonces_v1";

export const GOLD_ADMIN_ID = "gu_admin_imran";
export const GOLD_ADMIN_EMAIL = (process.env.GOLD_ADMIN_EMAIL || "imran42633@gmail.com").trim().toLowerCase();
const GOLD_ADMIN_DEFAULT_PASS = process.env.GOLD_ADMIN_PASSWORD || "ImranHacked123@#";

export type GoldUserRole = "ADMIN" | "USER";
export type GoldUserStatus = "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export interface GoldUser {
  id: string;
  name: string;
  email: string;
  username: string;
  passwordHash: string;
  passwordSalt: string;
  role: GoldUserRole;
  status: GoldUserStatus;
  sessionVersion: number;
  failedAttempts: number;
  lockedUntil: number | null;
  approvedAt: string | null;
  approvedBy: string | null;
  lastLoginAt: string | null;
  loginCount: number;
  adminNotes: string;
  createdAt: string;
  updatedAt: string;
}

export type PublicGoldUser = Omit<
  GoldUser,
  "passwordHash" | "passwordSalt" | "failedAttempts" | "lockedUntil" | "sessionVersion"
> & {
  locked: boolean;
  lockedUntil: string | null;
};

export function toPublicGoldUser(u: GoldUser): PublicGoldUser {
  const locked = Boolean(u.lockedUntil && u.lockedUntil > Date.now());
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    username: u.username,
    role: u.role,
    status: u.status,
    approvedAt: u.approvedAt,
    approvedBy: u.approvedBy,
    lastLoginAt: u.lastLoginAt,
    loginCount: u.loginCount,
    adminNotes: u.adminNotes,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
    locked,
    lockedUntil: locked && u.lockedUntil ? new Date(u.lockedUntil).toISOString() : null,
  };
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const s = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, s, 64).toString("hex");
  return { salt: s, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validateGoldPasswordStrength(password: string): string | null {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (password.length > 128) {
    return "Password must be 128 characters or fewer.";
  }
  return null;
}

function mapPgRow(r: any): GoldUser {
  return {
    id: String(r.id),
    name: String(r.name || ""),
    email: String(r.email || "").toLowerCase(),
    username: String(r.username || "").toLowerCase(),
    passwordHash: String(r.password_hash),
    passwordSalt: String(r.password_salt),
    role: (r.role === "ADMIN" ? "ADMIN" : "USER") as GoldUserRole,
    status: (["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"].includes(r.status) ? r.status : "PENDING") as GoldUserStatus,
    sessionVersion: Number(r.session_version || 1),
    failedAttempts: Number(r.failed_attempts || 0),
    lockedUntil: r.locked_until != null ? Number(r.locked_until) : null,
    approvedAt: r.approved_at ? new Date(r.approved_at).toISOString() : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
    loginCount: Number(r.login_count || 0),
    adminNotes: String(r.admin_notes || ""),
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

async function readFallbackUsers(): Promise<GoldUser[]> {
  const raw = await getSettingValue(GOLD_USERS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeFallbackUsers(users: GoldUser[]): Promise<void> {
  await setSettingValue(GOLD_USERS_KEY, JSON.stringify(users));
}

async function upsertGoldUserStorage(u: GoldUser): Promise<void> {
  const rows = await execGoldQuery(
    `INSERT INTO gold_users (
      id, name, email, username, password_hash, password_salt, role, status,
      session_version, failed_attempts, locked_until, approved_at, approved_by,
      last_login_at, login_count, admin_notes, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name,
      email = EXCLUDED.email,
      username = EXCLUDED.username,
      password_hash = EXCLUDED.password_hash,
      password_salt = EXCLUDED.password_salt,
      role = EXCLUDED.role,
      status = EXCLUDED.status,
      session_version = EXCLUDED.session_version,
      failed_attempts = EXCLUDED.failed_attempts,
      locked_until = EXCLUDED.locked_until,
      approved_at = EXCLUDED.approved_at,
      approved_by = EXCLUDED.approved_by,
      last_login_at = EXCLUDED.last_login_at,
      login_count = EXCLUDED.login_count,
      admin_notes = EXCLUDED.admin_notes,
      updated_at = EXCLUDED.updated_at`,
    [
      u.id,
      u.name,
      u.email.toLowerCase(),
      u.username.toLowerCase(),
      u.passwordHash,
      u.passwordSalt,
      u.role,
      u.status,
      u.sessionVersion,
      u.failedAttempts,
      u.lockedUntil,
      u.approvedAt,
      u.approvedBy,
      u.lastLoginAt,
      u.loginCount,
      u.adminNotes,
      u.createdAt,
      u.updatedAt,
    ]
  );

  if (rows === null) {
    await updateSettingValue(GOLD_USERS_KEY, (raw) => {
      let list: GoldUser[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) list = parsed;
        } catch {}
      }
      const idx = list.findIndex((x) => x.id === u.id);
      if (idx >= 0) list[idx] = u;
      else list.push(u);
      return JSON.stringify(list);
    });
  }
}

export async function ensureGoldAdmin(): Promise<GoldUser> {
  const existing = await getGoldUserById(GOLD_ADMIN_ID);
  if (existing) {
    if (existing.role !== "ADMIN" || existing.status !== "ACTIVE") {
      existing.role = "ADMIN";
      existing.status = "ACTIVE";
      existing.updatedAt = new Date().toISOString();
      await upsertGoldUserStorage(existing);
    }
    return existing;
  }

  const now = new Date().toISOString();
  const { salt, hash } = hashPassword(GOLD_ADMIN_DEFAULT_PASS);
  const admin: GoldUser = {
    id: GOLD_ADMIN_ID,
    name: "Imran (Admin)",
    email: GOLD_ADMIN_EMAIL,
    username: "imran_admin",
    passwordHash: hash,
    passwordSalt: salt,
    role: "ADMIN",
    status: "ACTIVE",
    sessionVersion: 1,
    failedAttempts: 0,
    lockedUntil: null,
    approvedAt: now,
    approvedBy: "system",
    lastLoginAt: null,
    loginCount: 0,
    adminNotes: "Platform Owner",
    createdAt: now,
    updatedAt: now,
  };
  await upsertGoldUserStorage(admin);
  return admin;
}

export async function listGoldUsers(): Promise<GoldUser[]> {
  const rows = await execGoldQuery(`SELECT * FROM gold_users ORDER BY created_at DESC`);
  if (rows !== null) {
    return rows.map(mapPgRow);
  }
  return readFallbackUsers();
}

export async function getGoldUserById(id: string): Promise<GoldUser | null> {
  if (!id) return null;
  const rows = await execGoldQuery(`SELECT * FROM gold_users WHERE id = $1 LIMIT 1`, [id]);
  if (rows !== null) {
    return rows[0] ? mapPgRow(rows[0]) : null;
  }
  const list = await readFallbackUsers();
  return list.find((u) => u.id === id) || null;
}

export async function getGoldUserByIdentifier(identifier: string): Promise<GoldUser | null> {
  const clean = String(identifier || "").trim().toLowerCase();
  if (!clean) return null;
  const rows = await execGoldQuery(
    `SELECT * FROM gold_users WHERE lower(email) = $1 OR lower(username) = $1 LIMIT 1`,
    [clean]
  );
  if (rows !== null) {
    return rows[0] ? mapPgRow(rows[0]) : null;
  }
  const list = await readFallbackUsers();
  return list.find((u) => u.email.toLowerCase() === clean || u.username.toLowerCase() === clean) || null;
}

export async function appendGoldAdminAudit(entry: {
  actorUserId: string;
  targetUserId?: string;
  action: string;
  details?: Record<string, any>;
  ip?: string;
}): Promise<void> {
  const rows = await execGoldQuery(
    `INSERT INTO gold_admin_audit_logs (actor_user_id, target_user_id, action, details, ip)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [
      entry.actorUserId,
      entry.targetUserId || null,
      entry.action,
      JSON.stringify(entry.details || {}),
      entry.ip || "",
    ]
  );
  if (rows === null) {
    await updateSettingValue(GOLD_AUDIT_KEY, (raw) => {
      let arr: any[] = [];
      if (raw) {
        try {
          const p = JSON.parse(raw);
          if (Array.isArray(p)) arr = p;
        } catch {}
      }
      arr.unshift({ ...entry, createdAt: new Date().toISOString() });
      return JSON.stringify(arr.slice(0, 250));
    });
  }
}

export async function registerGoldUser(input: {
  name: string;
  email: string;
  username: string;
  password: string;
  ip?: string;
}): Promise<{ ok: true; user: PublicGoldUser } | { ok: false; error: string }> {
  await ensureGoldAdmin();

  const name = String(input.name || "").trim().slice(0, 100);
  const email = String(input.email || "").trim().toLowerCase().slice(0, 160);
  const username = String(input.username || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "")
    .slice(0, 40);

  if (!name || name.length < 2) return { ok: false, error: "Full name is required (min 2 chars)." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Valid email is required." };
  if (!username || username.length < 3) {
    return { ok: false, error: "Username must be at least 3 alphanumeric/underscore characters." };
  }

  const pwErr = validateGoldPasswordStrength(input.password);
  if (pwErr) return { ok: false, error: pwErr };

  const existingEmail = await getGoldUserByIdentifier(email);
  if (existingEmail) return { ok: false, error: "An account with this email already exists." };
  const existingUser = await getGoldUserByIdentifier(username);
  if (existingUser) return { ok: false, error: "This username is already taken." };

  const now = new Date().toISOString();
  const { salt, hash } = hashPassword(input.password);
  const user: GoldUser = {
    id: `gu_${crypto.randomBytes(10).toString("hex")}`,
    name,
    email,
    username,
    passwordHash: hash,
    passwordSalt: salt,
    role: "USER", // Forced server-side
    status: "PENDING", // Requires admin approval before login
    sessionVersion: 1,
    failedAttempts: 0,
    lockedUntil: null,
    approvedAt: null,
    approvedBy: null,
    lastLoginAt: null,
    loginCount: 0,
    adminNotes: "",
    createdAt: now,
    updatedAt: now,
  };

  await upsertGoldUserStorage(user);
  await appendGoldAdminAudit({
    actorUserId: user.id,
    targetUserId: user.id,
    action: "USER_REGISTERED_PENDING",
    details: { email: user.email, username: user.username },
    ip: input.ip,
  });

  return { ok: true, user: toPublicGoldUser(user) };
}

export async function adminCreateGoldUser(input: {
  actorId: string;
  name: string;
  email: string;
  username: string;
  password: string;
  status?: GoldUserStatus;
  notes?: string;
}): Promise<{ ok: true; user: PublicGoldUser } | { ok: false; error: string }> {
  await ensureGoldAdmin();

  const name = String(input.name || "").trim().slice(0, 100);
  const email = String(input.email || "").trim().toLowerCase().slice(0, 160);
  const username = String(input.username || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, "")
    .slice(0, 40);

  if (!name || name.length < 2) return { ok: false, error: "Name is required." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Valid email is required." };
  if (!username || username.length < 3) return { ok: false, error: "Username must be at least 3 chars." };

  const pwErr = validateGoldPasswordStrength(input.password);
  if (pwErr) return { ok: false, error: pwErr };

  if (await getGoldUserByIdentifier(email)) return { ok: false, error: "Email already in use." };
  if (await getGoldUserByIdentifier(username)) return { ok: false, error: "Username already in use." };

  const now = new Date().toISOString();
  const { salt, hash } = hashPassword(input.password);
  const status: GoldUserStatus =
    input.status && ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"].includes(input.status)
      ? input.status
      : "ACTIVE";

  const user: GoldUser = {
    id: `gu_${crypto.randomBytes(10).toString("hex")}`,
    name,
    email,
    username,
    passwordHash: hash,
    passwordSalt: salt,
    role: "USER",
    status,
    sessionVersion: 1,
    failedAttempts: 0,
    lockedUntil: null,
    approvedAt: status === "ACTIVE" ? now : null,
    approvedBy: status === "ACTIVE" ? input.actorId : null,
    lastLoginAt: null,
    loginCount: 0,
    adminNotes: String(input.notes || "").slice(0, 500),
    createdAt: now,
    updatedAt: now,
  };

  await upsertGoldUserStorage(user);
  await appendGoldAdminAudit({
    actorUserId: input.actorId,
    targetUserId: user.id,
    action: "ADMIN_CREATED_USER",
    details: { email: user.email, status: user.status },
  });
  return { ok: true, user: toPublicGoldUser(user) };
}

export async function authenticateGoldUser(
  identifier: string,
  password: string,
  ip = ""
): Promise<
  | { ok: true; user: GoldUser }
  | { ok: false; code: "INVALID" | "LOCKED" | "PENDING" | "SUSPENDED" | "REJECTED"; error: string; statusCode: number }
> {
  await ensureGoldAdmin();
  const user = await getGoldUserByIdentifier(identifier);
  if (!user) {
    return { ok: false, code: "INVALID", error: "Invalid email/username or password.", statusCode: 401 };
  }

  const nowMs = Date.now();
  if (user.lockedUntil && user.lockedUntil > nowMs) {
    const mins = Math.ceil((user.lockedUntil - nowMs) / 60_000);
    return {
      ok: false,
      code: "LOCKED",
      error: `Too many failed attempts. Try again in ${mins} minute(s).`,
      statusCode: 429,
    };
  }

  const validPw = verifyPassword(password, user.passwordSalt, user.passwordHash);
  if (!validPw) {
    const nextFails = (user.failedAttempts || 0) + 1;
    const lockedUntil = nextFails >= 5 ? nowMs + 15 * 60 * 1000 : null;
    user.failedAttempts = nextFails;
    user.lockedUntil = lockedUntil;
    user.updatedAt = new Date().toISOString();
    await upsertGoldUserStorage(user);
    await appendGoldAdminAudit({
      actorUserId: user.id,
      targetUserId: user.id,
      action: lockedUntil ? "LOGIN_LOCKED_BRUTE_FORCE" : "LOGIN_FAILED",
      details: { attempts: nextFails },
      ip,
    });
    return { ok: false, code: "INVALID", error: "Invalid email/username or password.", statusCode: 401 };
  }

  if (user.status === "PENDING") {
    return {
      ok: false,
      code: "PENDING",
      error: "Your account is not logged in because it is awaiting Admin approval.",
      statusCode: 403,
    };
  }
  if (user.status === "REJECTED") {
    return {
      ok: false,
      code: "REJECTED",
      error: "Your registration request was declined by the administrator.",
      statusCode: 403,
    };
  }
  if (user.status === "SUSPENDED") {
    return {
      ok: false,
      code: "SUSPENDED",
      error: "Your account has been suspended by the administrator.",
      statusCode: 403,
    };
  }

  user.failedAttempts = 0;
  user.lockedUntil = null;
  user.lastLoginAt = new Date().toISOString();
  user.loginCount = (user.loginCount || 0) + 1;
  user.updatedAt = user.lastLoginAt;
  await upsertGoldUserStorage(user);

  return { ok: true, user };
}

export async function updateGoldUserByAdmin(
  actorId: string,
  targetUserId: string,
  patch: {
    name?: string;
    email?: string;
    username?: string;
    status?: GoldUserStatus;
    newPassword?: string;
    adminNotes?: string;
    unlock?: boolean;
  }
): Promise<{ ok: true; user: PublicGoldUser } | { ok: false; error: string }> {
  const user = await getGoldUserById(targetUserId);
  if (!user) return { ok: false, error: "User not found." };

  const now = new Date().toISOString();
  if (patch.name !== undefined) {
    const clean = String(patch.name).trim().slice(0, 100);
    if (clean.length < 2) return { ok: false, error: "Name must be at least 2 characters." };
    user.name = clean;
  }
  if (patch.email !== undefined) {
    const clean = String(patch.email).trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { ok: false, error: "Invalid email." };
    const dup = await getGoldUserByIdentifier(clean);
    if (dup && dup.id !== user.id) return { ok: false, error: "Email already in use." };
    user.email = clean;
  }
  if (patch.username !== undefined) {
    const clean = String(patch.username).trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "").slice(0, 40);
    if (clean.length < 3) return { ok: false, error: "Username must be at least 3 chars." };
    const dup = await getGoldUserByIdentifier(clean);
    if (dup && dup.id !== user.id) return { ok: false, error: "Username already in use." };
    user.username = clean;
  }
  if (patch.status !== undefined && user.id !== GOLD_ADMIN_ID) {
    if (!["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"].includes(patch.status)) {
      return { ok: false, error: "Invalid status." };
    }
    user.status = patch.status;
    if (patch.status === "ACTIVE" && !user.approvedAt) {
      user.approvedAt = now;
      user.approvedBy = actorId;
    }
    if (patch.status !== "ACTIVE") {
      user.sessionVersion += 1;
    }
  }
  if (patch.newPassword) {
    const pwErr = validateGoldPasswordStrength(patch.newPassword);
    if (pwErr) return { ok: false, error: pwErr };
    const { salt, hash } = hashPassword(patch.newPassword);
    user.passwordSalt = salt;
    user.passwordHash = hash;
    user.sessionVersion += 1;
  }
  if (patch.adminNotes !== undefined) {
    user.adminNotes = String(patch.adminNotes).slice(0, 500);
  }
  if (patch.unlock) {
    user.failedAttempts = 0;
    user.lockedUntil = null;
  }
  user.updatedAt = now;
  await upsertGoldUserStorage(user);
  await appendGoldAdminAudit({
    actorUserId: actorId,
    targetUserId: user.id,
    action: "ADMIN_UPDATED_USER",
    details: {
      status: patch.status,
      passwordChanged: Boolean(patch.newPassword),
      unlocked: Boolean(patch.unlock),
    },
  });
  return { ok: true, user: toPublicGoldUser(user) };
}

export async function changeOwnGoldPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = await getGoldUserById(userId);
  if (!user) return { ok: false, error: "User not found." };
  if (!verifyPassword(currentPassword, user.passwordSalt, user.passwordHash)) {
    return { ok: false, error: "Current password is incorrect." };
  }
  const pwErr = validateGoldPasswordStrength(newPassword);
  if (pwErr) return { ok: false, error: pwErr };

  const { salt, hash } = hashPassword(newPassword);
  user.passwordSalt = salt;
  user.passwordHash = hash;
  user.sessionVersion += 1;
  user.updatedAt = new Date().toISOString();
  await upsertGoldUserStorage(user);
  return { ok: true };
}

export async function deleteGoldUserByAdmin(
  actorId: string,
  targetUserId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (targetUserId === GOLD_ADMIN_ID) {
    return { ok: false, error: "Cannot delete the primary platform administrator." };
  }
  const user = await getGoldUserById(targetUserId);
  if (!user) return { ok: false, error: "User not found." };

  const rows = await execGoldQuery(`DELETE FROM gold_users WHERE id = $1`, [targetUserId]);
  if (rows === null) {
    const list = await readFallbackUsers();
    await writeFallbackUsers(list.filter((u) => u.id !== targetUserId));
  }
  await appendGoldAdminAudit({
    actorUserId: actorId,
    targetUserId,
    action: "ADMIN_DELETED_USER",
    details: { email: user.email, username: user.username },
  });
  return { ok: true };
}

// ---------- In-Memory IP Rate Limiter for Auth ----------
const gAuth = globalThis as unknown as {
  __goldAuthRateMap?: Map<string, number[]>;
  __goldSsoUsedNonces?: Map<string, number>;
};
if (!gAuth.__goldAuthRateMap) gAuth.__goldAuthRateMap = new Map();
if (!gAuth.__goldSsoUsedNonces) gAuth.__goldSsoUsedNonces = new Map();

export function checkGoldAuthRateLimit(ip: string, maxRequests = 15, windowMs = 10 * 60 * 1000): boolean {
  const key = ip || "unknown";
  const now = Date.now();
  const map = gAuth.__goldAuthRateMap!;
  if (map.size > 1000) map.clear();
  const arr = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= maxRequests) {
    map.set(key, arr);
    return false;
  }
  arr.push(now);
  map.set(key, arr);
  return true;
}

// ---------- Short-lived Single-Use SSO Handoff for Journal Admin Sidebar ----------
function getSsoSecret(): string {
  return (
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    `${process.env.DATABASE_URL || "trading_goal_tracker_local"}::gold_sso_handoff_v1`
  );
}

export function createGoldSsoCode(): string {
  const payload = {
    sub: GOLD_ADMIN_ID,
    nonce: crypto.randomBytes(16).toString("hex"),
    exp: Date.now() + 90_000, // 90 seconds
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", getSsoSecret()).update(b64).digest("base64url");
  return `${b64}.${sig}`;
}

export async function consumeGoldSsoCode(code: string): Promise<GoldUser | null> {
  if (!code || !code.includes(".")) return null;
  try {
    const [b64, sig] = code.split(".");
    if (!b64 || !sig) return null;
    const expectedSig = crypto.createHmac("sha256", getSsoSecret()).update(b64).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
    if (!payload || payload.sub !== GOLD_ADMIN_ID || !payload.nonce || typeof payload.exp !== "number") {
      return null;
    }
    if (Date.now() > payload.exp) return null;

    const used = gAuth.__goldSsoUsedNonces!;
    const now = Date.now();
    for (const [k, exp] of Array.from(used.entries())) {
      if (exp < now) used.delete(k);
    }
    if (used.has(payload.nonce)) return null;
    used.set(payload.nonce, payload.exp);

    // Also persist used nonce briefly in settings so multi-worker deployments reject replay
    await updateSettingValue(GOLD_SSO_NONCES_KEY, (raw) => {
      let mapObj: Record<string, number> = {};
      if (raw) {
        try {
          mapObj = JSON.parse(raw) || {};
        } catch {}
      }
      for (const k of Object.keys(mapObj)) {
        if (mapObj[k] < now) delete mapObj[k];
      }
      mapObj[payload.nonce] = payload.exp;
      return JSON.stringify(mapObj);
    }).catch(() => {});

    return await ensureGoldAdmin();
  } catch {
    return null;
  }
}
