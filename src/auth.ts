import { resolveLoginBranch } from "./branch-gate";

export interface Env {
  DB: D1Database;
}

export type Role =
  | "admin" | "manager" | "pharmacist" | "cashier"
  | "stock_clerk" | "accountant" | "hr" | "verifier";

const SESSION_COOKIE = "pharmacore_session";
const CSRF_COOKIE = "pharmacore_csrf";
const TOKEN_TTL_SECONDS = 8 * 60 * 60;
const PBKDF2_ITERATIONS = 100_000;

const enc = new TextEncoder();

export interface SessionUser {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  role: Role;
  is_admin: boolean;
  branch_id: number | null;
}

export interface Session {
  user: SessionUser;
  tokenId: number;
  expiresAt: string;
}

interface UserRow {
  id: number;
  username: string;
  password: string;
  first_name: string;
  last_name: string;
  role: Role;
  is_superuser: number;
  is_active: number;
  branch_id: number | null;
}

interface SessionRow {
  token_id: number;
  expires_at: string;
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  role: Role;
  is_superuser: number;
  branch_id: number | null;
}

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  const merged = new Headers(headers);
  merged.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers: merged });
}

// ---------- encoding helpers ----------

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- passwords ----------
// Format: pbkdf2_sha256$<iterations>$<salt>$<hash b64>

async function derive(password: string, salt: string, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(salt), iterations, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt}$${toB64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, iter, salt, hashB64] = stored.split("$");
  if (algo !== "pbkdf2_sha256" || !iter || salt === undefined || !hashB64) return false;
  try {
    const actual = await derive(password, salt, Number(iter));
    return safeEqual(actual, fromB64(hashB64));
  } catch {
    return false;
  }
}

// ---------- cookies ----------

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return null;
}

function publicUser(u: SessionUser) {
  return {
    id: u.id,
    username: u.username,
    first_name: u.first_name,
    last_name: u.last_name,
    role: u.role,
    is_admin: u.is_admin,
    branch_id: u.branch_id,
  };
}

// ---------- sessions ----------

export async function resolveSession(request: Request, env: Env): Promise<Session | null> {
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return null;

  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    `SELECT t.id AS token_id, t.expires_at,
            u.id, u.username, u.first_name, u.last_name, u.role, u.is_superuser,
            COALESCE(t.branch_id, sp.branch_id,
              (SELECT b.id FROM branches b WHERE b.manager_id = u.id AND b.is_active = 1 ORDER BY b.id LIMIT 1)
            ) AS branch_id
       FROM api_tokens t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
      WHERE t.token_hash = ?
        AND t.revoked_at IS NULL
        AND t.expires_at > ?
        AND u.is_active = 1
        AND (sp.status IS NULL OR sp.status <> 'INACTIVE')`,
  )
    .bind(await sha256Hex(raw), now)
    .first<SessionRow>();

  if (!row) return null;

  await env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?")
    .bind(now, row.token_id)
    .run();

  return {
    tokenId: row.token_id,
    expiresAt: row.expires_at,
    user: {
      id: row.id,
      username: row.username,
      first_name: row.first_name,
      last_name: row.last_name,
      role: row.role,
      is_admin: row.is_superuser === 1 || row.role === "admin",
      branch_id: row.branch_id,
    },
  };
}

export function checkCsrf(request: Request): boolean {
  const cookie = readCookie(request, CSRF_COOKIE);
  const header = request.headers.get("X-CSRF-Token");
  if (!cookie || !header) return false;
  return safeEqual(enc.encode(cookie), enc.encode(header));
}

function sessionCookies(sessionValue: string, csrfValue: string, maxAge: number): string[] {
  return [
    `${SESSION_COOKIE}=${sessionValue}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`,
    `${CSRF_COOKIE}=${csrfValue}; Path=/; Secure; SameSite=Lax; Max-Age=${maxAge}`,
  ];
}

// ---------- handlers ----------

export async function handleLogin(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as
    | { username?: unknown; password?: unknown }
    | null;
  if (!body || typeof body.username !== "string" || typeof body.password !== "string") {
    return json({ detail: "Invalid request" }, 400);
  }

  const user = await env.DB.prepare(
    `SELECT u.id, u.username, u.password, u.first_name, u.last_name, u.role, u.is_superuser, u.is_active,
            sp.branch_id AS branch_id
       FROM users u
       LEFT JOIN staff_profiles sp ON sp.user_id = u.id
      WHERE u.username = ?`,
  )
    .bind(body.username)
    .first<UserRow>();

  // Same error for unknown user, wrong password, and inactive account.
  if (!user || user.is_active !== 1 || !(await verifyPassword(body.password, user.password))) {
    return json({ detail: "Invalid credentials" }, 401);
  }

  // The branch gate runs after the password check and before any session exists.
  const gate = await resolveLoginBranch(request, env, {
    id: user.id,
    role: user.role,
    is_superuser: user.is_superuser,
    branch_id: user.branch_id,
  });
  if (!gate) return json({ detail: "Unlock your branch first" }, 403);

  const raw = randomToken();
  const expires = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO api_tokens (user_id, name, prefix, token_hash, expires_at, branch_id) VALUES (?, 'web', ?, ?, ?, ?)",
  )
    .bind(user.id, raw.slice(0, 8), await sha256Hex(raw), expires, gate.branchId)
    .run();

  await env.DB.prepare("UPDATE users SET last_login = ? WHERE id = ?")
    .bind(new Date().toISOString(), user.id)
    .run();

  const csrf = randomToken();
  const headers = new Headers();
  for (const c of sessionCookies(raw, csrf, TOKEN_TTL_SECONDS)) headers.append("Set-Cookie", c);

  return json(
    {
      user: publicUser({
        id: user.id,
        username: user.username,
        first_name: user.first_name,
        last_name: user.last_name,
        role: user.role,
        is_admin: user.is_superuser === 1 || user.role === "admin",
        branch_id: gate.branchId,
      }),
      csrf_token: csrf,
      expires_at: expires,
    },
    200,
    headers,
  );
}

export async function handleMe(request: Request, session: Session): Promise<Response> {
  return json({
    user: publicUser(session.user),
    csrf_token: readCookie(request, CSRF_COOKIE),
    expires_at: session.expiresAt,
  });
}

export async function handleLogout(env: Env, session: Session): Promise<Response> {
  await env.DB.prepare("UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
    .bind(new Date().toISOString(), session.tokenId)
    .run();

  const headers = new Headers();
  for (const c of sessionCookies("", "", 0)) headers.append("Set-Cookie", c);
  return json({ detail: "Logged out" }, 200, headers);
}

// ---------- role check ----------

export function hasRole(session: Session, ...roles: Role[]): boolean {
  return session.user.is_admin || roles.includes(session.user.role);
}

export function canAccessBranch(session: Session, branchId: number): boolean {
  return session.user.is_admin || session.user.branch_id === branchId;
}