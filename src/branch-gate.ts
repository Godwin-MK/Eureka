/**
 * Branch access rules used by login. Kept free of imports from auth.ts so
 * auth.ts can depend on it without a cycle.
 */

type DbEnv = { DB: D1Database };

export const BRANCH_COOKIE = "pharmacore_branch";
export const UNLOCK_TTL_SECONDS = 15 * 60;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_SECONDS = 15 * 60;

export type LoginUser = {
  id: number;
  role: string;
  is_superuser: number;
  branch_id: number | null;
};

export function readBranchCookie(request: Request): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === BRANCH_COOKIE) return rest.join("=");
  }
  return null;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Decides whether this user may sign in now.
 * - An owner with no active branch may sign in to finish setup (branchId null).
 * - Otherwise a live branch unlock is required: staff must unlock their own
 *   branch, and an owner must unlock one of their own branches.
 * Returns null when access is denied.
 */
export async function resolveLoginBranch(
  request: Request,
  env: DbEnv,
  user: LoginUser,
): Promise<{ branchId: number | null } | null> {
  const isOwner = user.role === "admin" || user.is_superuser === 1;

  if (isOwner) {
    const active = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM branches WHERE owner_id = ? AND status = 'active'",
    )
      .bind(user.id)
      .first<{ n: number }>();
    if ((active?.n ?? 0) === 0) return { branchId: null };
  }

  const raw = readBranchCookie(request);
  if (!raw) return null;

  const row = await env.DB.prepare(
    `SELECT b.id, b.owner_id
       FROM branch_unlocks u
       JOIN branches b ON b.id = u.branch_id
      WHERE u.token_hash = ? AND u.expires_at > ? AND b.status = 'active'`,
  )
    .bind(await sha256Hex(raw), new Date().toISOString())
    .first<{ id: number; owner_id: number | null }>();
  if (!row) return null;

  if (isOwner) return row.owner_id === user.id ? { branchId: row.id } : null;
  return row.id === user.branch_id ? { branchId: row.id } : null;
}