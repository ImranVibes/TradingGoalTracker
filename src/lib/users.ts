import crypto from "crypto";
import { getSettingValue, setSettingValue } from "./db";
import { DEFAULT_TENANT } from "./tenant";

const USERS_KEY = "app_users_v1";
const AUDIT_KEY = "platform_audit_v1";

export type UserRole = "ADMIN" | "USER";
export type UserStatus = "ACTIVE" | "SUSPENDED" | "PENDING";

/**
 * Hard ceilings an administrator sets per member. The bot config is clamped to these on
 * every save and again at order time, so a crafted config request cannot exceed them.
 */
export interface UserRiskLimits {
  maxStakeUsd: number;
  maxDailyLossUsd: number;
  maxMartingaleSteps: number;
  maxOpenTrades: number;
}

export const DEFAULT_USER_LIMITS: UserRiskLimits = {
  maxStakeUsd: 25,
  maxDailyLossUsd: 100,
  maxMartingaleSteps: 3,
  maxOpenTrades: 5,
};

export function normalizeRiskLimits(raw: any): UserRiskLimits {
  const n = (v: any, fallback: number, min: number, max: number) => {
    const num = Number(v);
    return Number.isFinite(num) ? Math.min(Math.max(num, min), max) : fallback;
  };
  return {
    maxStakeUsd: n(raw?.maxStakeUsd, DEFAULT_USER_LIMITS.maxStakeUsd, 0.35, 5000),
    maxDailyLossUsd: n(raw?.maxDailyLossUsd, DEFAULT_USER_LIMITS.maxDailyLossUsd, 1, 50000),
    maxMartingaleSteps: Math.round(
      n(raw?.maxMartingaleSteps, DEFAULT_USER_LIMITS.maxMartingaleSteps, 1, 5)
    ),
    maxOpenTrades: Math.round(n(raw?.maxOpenTrades, DEFAULT_USER_LIMITS.maxOpenTrades, 1, 15)),
  };
}

export interface AppUser {
  id: string;
  username: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  /** Whether this account may use the binary trading bot. */
  botAccess: boolean;
  /** Isolated binary workspace: config, engine state and demo account key. */
  tenantId: string;
  passwordSalt: string;
  passwordHash: string;
  sessionVersion: number;
  referralCode: string;
  /** Referral code of the person who brought this user in. */
  referredBy: string;
  /** Server-enforced ceilings for this member's bot. */
  limits: UserRiskLimits;
  /** Set when a self-registration was approved or rejected. */
  reviewedAt: string | null;
  reviewedBy: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  loginCount: number;
  failedAttempts: number;
  lockedUntil: number | null;
}

export type PublicUser = Omit<
  AppUser,
  "passwordSalt" | "passwordHash" | "failedAttempts" | "lockedUntil" | "sessionVersion"
> & {
  locked: boolean;
  lockedUntil: string | null;
};

export interface UserInput {
  username: string;
  name?: string;
  email?: string;
  password: string;
  role?: UserRole;
  status?: UserStatus;
  botAccess?: boolean;
  referredBy?: string;
  limits?: Partial<UserRiskLimits>;
  notes?: string;
}

export interface UserPatch {
  username?: string;
  name?: string;
  email?: string;
  password?: string;
  role?: UserRole;
  status?: UserStatus;
  botAccess?: boolean;
  referredBy?: string;
  limits?: Partial<UserRiskLimits>;
  notes?: string;
}

export const MAX_USER_LOGIN_ATTEMPTS = 5;
export const USER_LOCK_MINUTES = 15;

const BOOTSTRAP_ADMIN_ID = "usr_admin";
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function nowIso(): string {
  return new Date().toISOString();
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const usedSalt = salt || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, usedSalt, 32).toString("hex");
  return { salt: usedSalt, hash };
}

function verifyPassword(password: string, salt: string, hash: string): boolean {
  try {
    const computed = Buffer.from(hashPassword(password, salt).hash, "hex");
    const expected = Buffer.from(hash, "hex");
    if (computed.length !== expected.length) return false;
    return crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

function makeId(): string {
  return `usr_${crypto.randomBytes(9).toString("hex")}`;
}

function makeReferralCode(): string {
  return crypto.randomBytes(5).toString("hex").toUpperCase();
}

function slugUsername(name: string): string {
  const base = String(name || "user")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 24);
  return base.length >= 3 ? base : `user${crypto.randomBytes(2).toString("hex")}`;
}

// Serialize read-modify-write cycles so two admins creating users at once cannot
// overwrite each other. The store is small; correctness matters more than throughput.
let writeChain: Promise<unknown> = Promise.resolve();
function withUserLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => undefined);
  return run;
}

function bootstrapAdminInput(): UserInput {
  return {
    username: process.env.ADMIN_USERNAME || "admin",
    name: process.env.ADMIN_NAME || "Administrator",
    email: process.env.ADMIN_EMAIL || "",
    password: process.env.ADMIN_PASSWORD || process.env.APP_PASSWORD || "8989",
    role: "ADMIN",
    status: "ACTIVE",
    botAccess: true,
    referredBy: "",
    notes: "Bootstrap administrator",
  };
}

function normalize(raw: any): AppUser {
  const now = nowIso();
  return {
    id: String(raw?.id || makeId()),
    username: String(raw?.username || "user"),
    email: String(raw?.email || ""),
    name: String(raw?.name || raw?.username || "User"),
    role: raw?.role === "ADMIN" ? "ADMIN" : "USER",
    status:
      raw?.status === "SUSPENDED"
        ? "SUSPENDED"
        : raw?.status === "PENDING"
        ? "PENDING"
        : "ACTIVE",
    botAccess: raw?.botAccess !== false,
    tenantId: String(raw?.tenantId || "").trim() || DEFAULT_TENANT,
    passwordSalt: String(raw?.passwordSalt || ""),
    passwordHash: String(raw?.passwordHash || ""),
    sessionVersion: Number.isFinite(Number(raw?.sessionVersion)) ? Number(raw.sessionVersion) : 1,
    referralCode: String(raw?.referralCode || makeReferralCode()),
    referredBy: String(raw?.referredBy || ""),
    limits: normalizeRiskLimits(raw?.limits),
    reviewedAt: raw?.reviewedAt || null,
    reviewedBy: String(raw?.reviewedBy || ""),
    notes: String(raw?.notes || ""),
    createdAt: raw?.createdAt || now,
    updatedAt: raw?.updatedAt || now,
    lastLoginAt: raw?.lastLoginAt || null,
    loginCount: Number(raw?.loginCount || 0),
    failedAttempts: Number(raw?.failedAttempts || 0),
    lockedUntil: raw?.lockedUntil ?? null,
  };
}

async function readUsers(): Promise<AppUser[]> {
  const stored = await getSettingValue<any[]>(USERS_KEY);
  if (!Array.isArray(stored) || stored.length === 0) return [];
  return stored.map(normalize);
}

async function writeUsers(users: AppUser[]): Promise<void> {
  await setSettingValue(USERS_KEY, users);
}

function buildUser(input: UserInput, existing: AppUser[]): AppUser {
  const username = input.username.trim();
  if (!USERNAME_RE.test(username)) {
    throw new Error("Username must be 3–32 characters (letters, numbers, dot, dash, underscore).");
  }
  const email = (input.email || "").trim();
  if (email && !EMAIL_RE.test(email)) {
    throw new Error("Enter a valid email address.");
  }
  if (input.password.length < 6 || input.password.length > 128) {
    throw new Error("Password must be between 6 and 128 characters.");
  }
  const lowerUser = username.toLowerCase();
  if (existing.some((u) => u.username.toLowerCase() === lowerUser)) {
    throw new Error("That username is already taken.");
  }
  const lowerEmail = email.toLowerCase();
  if (lowerEmail && existing.some((u) => u.email.toLowerCase() === lowerEmail)) {
    throw new Error("That email is already in use.");
  }

  const { salt, hash } = hashPassword(input.password);
  const id = makeId();
  const now = nowIso();
  return {
    id,
    username,
    email,
    name: (input.name || username).trim().slice(0, 80),
    role: input.role === "ADMIN" ? "ADMIN" : "USER",
    status:
      input.status === "SUSPENDED" ? "SUSPENDED" : input.status === "PENDING" ? "PENDING" : "ACTIVE",
    botAccess: input.botAccess !== false,
    // Each account gets a private binary workspace. The bootstrap admin keeps the
    // legacy "default" workspace so the historical demo account and trade log survive.
    tenantId: id === BOOTSTRAP_ADMIN_ID ? DEFAULT_TENANT : `t_${id.slice(4, 16)}`,
    passwordSalt: salt,
    passwordHash: hash,
    sessionVersion: 1,
    referralCode: makeReferralCode(),
    referredBy: (input.referredBy || "").trim().toUpperCase(),
    limits: normalizeRiskLimits(input.limits),
    reviewedAt: null,
    reviewedBy: "",
    notes: (input.notes || "").slice(0, 500),
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
    loginCount: 0,
    failedAttempts: 0,
    lockedUntil: null,
  };
}

function createBootstrapAdmin(existing: AppUser[]): AppUser {
  const input = bootstrapAdminInput();
  const { salt, hash } = hashPassword(input.password);
  const now = nowIso();
  const code = makeReferralCode();
  return {
    id: BOOTSTRAP_ADMIN_ID,
    username: input.username,
    email: input.email || "",
    name: input.name || "Administrator",
    role: "ADMIN",
    status: "ACTIVE",
    botAccess: true,
    tenantId: DEFAULT_TENANT,
    passwordSalt: salt,
    passwordHash: hash,
    sessionVersion: 1,
    referralCode: code,
    referredBy: "",
    limits: { ...DEFAULT_USER_LIMITS },
    reviewedAt: now,
    reviewedBy: "bootstrap",
    notes: "Bootstrap administrator",
    createdAt: now,
    updatedAt: now,
    lastLoginAt: null,
    loginCount: 0,
    failedAttempts: 0,
    lockedUntil: null,
  };
}

/**
 * Creates the first administrator on a fresh install and heals older stores.
 * The inner variant assumes the user lock is already held; calling the locking
 * variant from inside a locked section would wait on itself forever.
 */
async function ensureBootstrapAdminInner(): Promise<AppUser> {
  const users = await readUsers();
  const existing = users.find((u) => u.role === "ADMIN");
  if (existing) return existing;
  const admin = users.find((u) => u.id === BOOTSTRAP_ADMIN_ID) || createBootstrapAdmin(users);
  const next = users.some((u) => u.id === admin.id)
    ? users.map((u) => (u.id === admin.id ? { ...u, role: "ADMIN" as UserRole } : u))
    : [admin, ...users];
  await writeUsers(next);
  return next.find((u) => u.id === admin.id)!;
}

export async function ensureBootstrapAdmin(): Promise<AppUser> {
  return withUserLock(ensureBootstrapAdminInner);
}

export async function listUsers(): Promise<AppUser[]> {
  await ensureBootstrapAdmin();
  const users = await readUsers();
  return users.sort((a, b) => {
    if (a.role !== b.role) return a.role === "ADMIN" ? -1 : 1;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function getUserById(id: string): Promise<AppUser | null> {
  if (!id) return null;
  await ensureBootstrapAdmin();
  const users = await readUsers();
  return users.find((u) => u.id === id) || null;
}

export async function findUserByIdentifier(identifier: string): Promise<AppUser | null> {
  const lower = (identifier || "").trim().toLowerCase();
  if (!lower) return null;
  await ensureBootstrapAdmin();
  const users = await readUsers();
  return (
    users.find((u) => u.username.toLowerCase() === lower) ||
    (lower.includes("@") ? users.find((u) => u.email.toLowerCase() === lower) : null) ||
    null
  );
}

export async function createUser(input: UserInput): Promise<AppUser> {
  return withUserLock(async () => {
    await ensureBootstrapAdminInner();
    const users = await readUsers();
    const user = buildUser(input, users);
    await writeUsers([...users, user]);
    return user;
  });
}

export async function updateUser(
  id: string,
  patch: UserPatch
): Promise<{ ok: boolean; user?: AppUser; error?: string }> {
  return withUserLock(async () => {
    await ensureBootstrapAdminInner();
    const users = await readUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) return { ok: false, error: "User not found." };

    const current = users[idx];
    const next: AppUser = { ...current, updatedAt: nowIso() };

    if (patch.username !== undefined) {
      const username = patch.username.trim();
      if (!USERNAME_RE.test(username)) {
        return { ok: false, error: "Username must be 3–32 characters (letters, numbers, dot, dash, underscore)." };
      }
      if (users.some((u) => u.id !== id && u.username.toLowerCase() === username.toLowerCase())) {
        return { ok: false, error: "That username is already taken." };
      }
      next.username = username;
    }

    if (patch.email !== undefined) {
      const email = patch.email.trim();
      if (email && !EMAIL_RE.test(email)) return { ok: false, error: "Enter a valid email address." };
      if (email && users.some((u) => u.id !== id && u.email.toLowerCase() === email.toLowerCase())) {
        return { ok: false, error: "That email is already in use." };
      }
      next.email = email;
    }

    if (patch.name !== undefined) next.name = patch.name.trim().slice(0, 80) || next.username;
    if (patch.role !== undefined) {
      if (patch.role === "USER" && current.role === "ADMIN") {
        const admins = users.filter((u) => u.role === "ADMIN" && u.id !== id);
        if (admins.length === 0) return { ok: false, error: "Cannot demote the last remaining admin." };
      }
      next.role = patch.role === "ADMIN" ? "ADMIN" : "USER";
    }
    if (patch.status !== undefined) {
      if (patch.status === "SUSPENDED" && current.role === "ADMIN") {
        const admins = users.filter((u) => u.role === "ADMIN" && u.id !== id && u.status === "ACTIVE");
        if (admins.length === 0) return { ok: false, error: "Cannot suspend the last remaining admin." };
      }
      next.status =
        patch.status === "SUSPENDED"
          ? "SUSPENDED"
          : patch.status === "PENDING"
          ? "PENDING"
          : "ACTIVE";
      if (patch.status !== "PENDING") {
        next.reviewedAt = next.reviewedAt || nowIso();
        next.reviewedBy = next.reviewedBy || "admin";
      }
    }
    if (patch.botAccess !== undefined) next.botAccess = Boolean(patch.botAccess);
    if (patch.referredBy !== undefined) next.referredBy = patch.referredBy.trim().toUpperCase().slice(0, 32);
    if (patch.limits !== undefined) next.limits = normalizeRiskLimits({ ...next.limits, ...patch.limits });
    if (patch.notes !== undefined) next.notes = patch.notes.slice(0, 500);

    if (patch.password !== undefined) {
      if (patch.password.length < 6 || patch.password.length > 128) {
        return { ok: false, error: "Password must be between 6 and 128 characters." };
      }
      const { salt, hash } = hashPassword(patch.password);
      next.passwordSalt = salt;
      next.passwordHash = hash;
      next.sessionVersion = current.sessionVersion + 1;
      next.failedAttempts = 0;
      next.lockedUntil = null;
    }

    const copy = [...users];
    copy[idx] = next;
    await writeUsers(copy);
    return { ok: true, user: next };
  });
}

export async function deleteUser(id: string): Promise<{ ok: boolean; error?: string }> {
  return withUserLock(async () => {
    await ensureBootstrapAdminInner();
    const users = await readUsers();
    const target = users.find((u) => u.id === id);
    if (!target) return { ok: false, error: "User not found." };
    if (target.role === "ADMIN") {
      const otherAdmins = users.filter((u) => u.role === "ADMIN" && u.id !== id && u.status === "ACTIVE");
      if (otherAdmins.length === 0) return { ok: false, error: "Cannot delete the last remaining admin." };
    }
    await writeUsers(users.filter((u) => u.id !== id));
    return { ok: true };
  });
}

export interface AuthResult {
  ok: boolean;
  user?: AppUser;
  error?: string;
  locked?: boolean;
  retryAfterSeconds?: number;
  remainingAttempts?: number;
}

/**
 * Verifies a username/email + password pair. Per-account lockout complements the
 * per-IP lockout in the login route so guessing one account from many IPs still hits
 * a wall.
 */
export async function authenticateUser(identifier: string, password: string): Promise<AuthResult> {
  return withUserLock(async () => {
    await ensureBootstrapAdminInner();
    const users = await readUsers();
    const key = (identifier || "").trim().toLowerCase();
    const idx = users.findIndex(
      (u) => u.username.toLowerCase() === key || (!!u.email && u.email.toLowerCase() === key)
    );
    if (idx === -1 || !users[idx].passwordHash) {
      // Hash a dummy value so a missing username takes similar time to a wrong password.
      hashPassword(String(password || "x"), "00000000000000000000000000000000");
      return { ok: false, error: "Incorrect username or password." };
    }

    const user = users[idx];
    const now = Date.now();
    if (user.lockedUntil && user.lockedUntil > now) {
      return {
        ok: false,
        locked: true,
        retryAfterSeconds: Math.ceil((user.lockedUntil - now) / 1000),
        error: "Too many failed attempts on this account. Try again later.",
      };
    }
    if (user.status === "SUSPENDED") {
      return { ok: false, error: "This account has been suspended. Contact the administrator." };
    }
    if (user.status === "PENDING") {
      return {
        ok: false,
        error:
          "Your account is waiting for administrator approval. You can sign in as soon as it is approved.",
      };
    }

    if (!verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      const failedAttempts = user.failedAttempts + 1;
      const shouldLock = failedAttempts >= MAX_USER_LOGIN_ATTEMPTS;
      const lockedUntil = shouldLock ? now + USER_LOCK_MINUTES * 60_000 : null;
      const copy = [...users];
      copy[idx] = {
        ...user,
        failedAttempts: shouldLock ? 0 : failedAttempts,
        lockedUntil,
        updatedAt: nowIso(),
      };
      await writeUsers(copy);
      return {
        ok: false,
        locked: shouldLock,
        retryAfterSeconds: shouldLock ? USER_LOCK_MINUTES * 60 : 0,
        remainingAttempts: shouldLock ? 0 : Math.max(0, MAX_USER_LOGIN_ATTEMPTS - failedAttempts),
        error: shouldLock
          ? `Too many failed attempts. Account locked for ${USER_LOCK_MINUTES} minutes.`
          : `Incorrect username or password. ${Math.max(0, MAX_USER_LOGIN_ATTEMPTS - failedAttempts)} attempt(s) remaining.`,
      };
    }

    const copy = [...users];
    const refreshed: AppUser = {
      ...user,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: nowIso(),
      loginCount: user.loginCount + 1,
      updatedAt: nowIso(),
    };
    copy[idx] = refreshed;
    await writeUsers(copy);
    return { ok: true, user: refreshed };
  });
}

export async function changeOwnPassword(
  id: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string; user?: AppUser }> {
  const user = await getUserById(id);
  if (!user) return { ok: false, error: "User not found." };
  if (!verifyPassword(currentPassword, user.passwordSalt, user.passwordHash)) {
    return { ok: false, error: "Current password is incorrect." };
  }
  if (newPassword.length < 6 || newPassword.length > 128) {
    return { ok: false, error: "New password must be between 6 and 128 characters." };
  }
  const res = await updateUser(id, { password: newPassword });
  return res.ok ? { ok: true, user: res.user } : { ok: false, error: res.error };
}

export function toPublicUser(user: AppUser): PublicUser {
  const {
    passwordSalt: _salt,
    passwordHash: _hash,
    failedAttempts: _failed,
    lockedUntil,
    sessionVersion: _sv,
    ...rest
  } = user;
  return {
    ...rest,
    locked: Boolean(lockedUntil && lockedUntil > Date.now()),
    lockedUntil: lockedUntil ? new Date(lockedUntil).toISOString() : null,
  };
}

export function validUsername(username: string): boolean {
  return USERNAME_RE.test((username || "").trim());
}

export function generateUsername(name: string): string {
  return slugUsername(name);
}

export async function findUserByReferralCode(code: string): Promise<AppUser | null> {
  const key = (code || "").trim().toUpperCase();
  if (!key) return null;
  const users = await readUsers();
  return users.find((u) => u.referralCode.toUpperCase() === key) || null;
}

/** The owner of a binary workspace, whose limits every config save is clamped to. */
export async function getRiskLimitsForTenant(tenantId: string): Promise<UserRiskLimits> {
  const baseTenant = tenantId.replace(/__po$/, "");
  const users = await readUsers();
  const owner = users.find((u) => u.tenantId === baseTenant);
  return owner ? normalizeRiskLimits(owner.limits) : { ...DEFAULT_USER_LIMITS };
}

/** Tenants that should be scanned by the background bot worker (Deriv + Pocket Option workspaces). */
export async function listActiveBotTenants(): Promise<string[]> {
  const users = await listUsers();
  const tenants = new Set<string>();
  for (const u of users) {
    if (u.status === "ACTIVE" && u.botAccess) {
      tenants.add(u.tenantId);
      tenants.add(`${u.tenantId}__po`);
    }
  }
  tenants.add(DEFAULT_TENANT);
  tenants.add(`${DEFAULT_TENANT}__po`);
  return Array.from(tenants);
}

export interface AuditEntry {
  id: string;
  actorId: string;
  actorUsername: string;
  action: string;
  targetId?: string;
  targetUsername?: string;
  detail?: string;
  timestamp: string;
}

export async function recordAudit(entry: Omit<AuditEntry, "id" | "timestamp">): Promise<void> {
  try {
    const stored = (await getSettingValue<AuditEntry[]>(AUDIT_KEY)) || [];
    const next: AuditEntry[] = [
      {
        ...entry,
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        timestamp: nowIso(),
      },
      ...(Array.isArray(stored) ? stored : []),
    ].slice(0, 300);
    await setSettingValue(AUDIT_KEY, next);
  } catch {
    // Auditing must never break the operation it records.
  }
}

export async function listAudit(): Promise<AuditEntry[]> {
  const stored = await getSettingValue<AuditEntry[]>(AUDIT_KEY);
  return Array.isArray(stored) ? stored : [];
}
