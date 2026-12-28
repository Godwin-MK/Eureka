import { hashPassword, json, randomToken, sha256Hex, verifyPassword, type Env, type Session } from "./auth";
import { BRANCH_COOKIE, LOCKOUT_SECONDS, MAX_FAILED_ATTEMPTS, UNLOCK_TTL_SECONDS } from "./branch-gate";

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type BranchRow = {
  id: number;
  code: string;
  name: string;
  address: string;
  phone: string;
  email: string;
  owner_id: number | null;
  status: string;
  setup_step: string;
  password_hash: string | null;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
};

const COLUMNS = `id, code, name, address, phone, email, owner_id, status, setup_step, password_hash,
  failed_attempts, locked_until, created_at, updated_at`;

const BRANCH_FIELDS: Record<string, number> = { code: 32, name: 160, address: 2000, phone: 40, email: 120 };
const REQUIRED = new Set(["code", "name"]);
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 128;

const now = () => new Date().toISOString();

function serializeBranch(b: BranchRow) {
  return {
    id: b.id,
    code: b.code,
    name: b.name,
    address: b.address,
    phone: b.phone,
    email: b.email,
    owner_id: b.owner_id,
    status: b.status,
    setup_step: b.setup_step,
    has_password: b.password_hash !== null,
    locked: b.locked_until !== null && b.locked_until > now(),
    created_at: b.created_at,
    updated_at: b.updated_at,
  };
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Invalid request");
  }
  return body as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, `${field} must be text`);
  if (value.length > max) throw new HttpError(400, `${field} is too long`);
  return value.trim();
}

function requireOwner(session: Session): void {
  if (!session.user.is_admin) throw new HttpError(403, "Only the owner can manage branches");
}

async function ownedBranch(env: Env, id: number, session: Session): Promise<BranchRow> {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM branches WHERE id = ? AND owner_id = ?`)
    .bind(id, session.user.id)
    .first<BranchRow>();
  if (!row) throw new HttpError(404, "Not found");
  return row;
}

async function listBranches(env: Env, session: Session): Promise<Response> {
  const isOwner = session.user.is_admin;
  const owner = await env.DB.prepare("SELECT multi_branch FROM users WHERE id = ?")
    .bind(session.user.id)
    .first<{ multi_branch: number }>();
  const multi = (owner?.multi_branch ?? 0) === 1;

  let items: BranchRow[];
  if (isOwner) {
    const result = await env.DB.prepare(`SELECT ${COLUMNS} FROM branches WHERE owner_id = ? ORDER BY code`)
      .bind(session.user.id)
      .all<BranchRow>();
    items = result.results;
  } else {
    // Staff see only the branch their credentials belong to.
    const row = session.user.branch_id === null
      ? null
      : await env.DB.prepare(`SELECT ${COLUMNS} FROM branches WHERE id = ?`)
          .bind(session.user.branch_id)
          .first<BranchRow>();
    items = row ? [row] : [];
  }

  return json({
    multi_branch: multi,
    can_switch: isOwner && multi,
    setup_pending: items.some((b) => b.status === "draft"),
    current_branch_id: session.user.branch_id,
    items: items.map(serializeBranch),
  });
}

async function createBranch(request: Request, env: Env, session: Session): Promise<Response> {
  requireOwner(session);
  const b = await readBody(request);
  const code = text(b.code, "code", 32);
  const name = text(b.name, "name", 160);
  if (!code) throw new HttpError(400, "code is required");
  if (!name) throw new HttpError(400, "name is required");

  // New branches start as drafts: not visible to staff until password is set.
  const created = await env.DB.prepare(
    `INSERT INTO branches (code, name, address, phone, email, owner_id, status, setup_step, is_active, created_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'draft', 'details', 0, ?, ?)`,
  )
    .bind(
      code,
      name,
      text(b.address, "address", 2000),
      text(b.phone, "phone", 40),
      text(b.email, "email", 120),
      session.user.id,
      session.user.id,
      now(),
    )
    .run();

  // A second branch sets the owner's multi-branch flag, which reopens setup.
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM branches WHERE owner_id = ?")
    .bind(session.user.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= 2) {
    await env.DB.prepare("UPDATE users SET multi_branch = 1 WHERE id = ?").bind(session.user.id).run();
  }

  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM branches WHERE id = ?`)
    .bind(created.meta.last_row_id)
    .first<BranchRow>();
  if (!row) throw new HttpError(500, "Branch was not saved");
  return json(serializeBranch(row), 201);
}

async function updateBranch(id: number, request: Request, env: Env, session: Session): Promise<Response> {
  requireOwner(session);
  const existing = await ownedBranch(env, id, session);
  const b = await readBody(request);

  const sets: string[] = [];
  const binds: (string | number)[] = [];
  for (const [field, max] of Object.entries(BRANCH_FIELDS)) {
    if (!(field in b)) continue;
    const value = text(b[field], field, max);
    if (REQUIRED.has(field) && !value) throw new HttpError(400, `${field} cannot be blank`);
    sets.push(`${field} = ?`);
    binds.push(value);
  }
  if (sets.length === 0) throw new HttpError(400, "No fields to update");

  // Saving details is draft progress. The next step is the password until one is set.
  sets.push("setup_step = ?", "updated_at = ?");
  binds.push(existing.password_hash ? "done" : "password", now());

  await env.DB.prepare(`UPDATE branches SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...binds, id)
    .run();
  return json(serializeBranch(await ownedBranch(env, id, session)));
}

async function setBranchPassword(id: number, request: Request, env: Env, session: Session): Promise<Response> {
  requireOwner(session);
  const existing = await ownedBranch(env, id, session);
  const b = await readBody(request);
  const password = typeof b.password === "string" ? b.password : "";
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new HttpError(400, `Password must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters`);
  }
  if (!existing.code || !existing.name) throw new HttpError(400, "Save the branch details first");

  // Setting a password completes setup and makes the branch enterable.
  await env.DB.prepare(
    `UPDATE branches
        SET password_hash = ?, failed_attempts = 0, locked_until = NULL,
            status = 'active', setup_step = 'done', is_active = 1, updated_at = ?
      WHERE id = ?`,
  )
    .bind(await hashPassword(password), now(), id)
    .run();
  return json(serializeBranch(await ownedBranch(env, id, session)));
}

/**
 * Checks a branch password, with a lockout counter kept in D1 so the count
 * survives across Worker instances. Unknown, inactive and wrong-owner branches
 * get the same message, so the response reveals nothing about other branches.
 */
async function checkBranchPassword(env: Env, code: string, password: string, ownerId: number | null): Promise<BranchRow> {
  const denied = new HttpError(401, "Invalid branch code or password");
  const branch = await env.DB.prepare(`SELECT ${COLUMNS} FROM branches WHERE code = ?`)
    .bind(code)
    .first<BranchRow>();
  if (!branch || branch.status !== "active" || !branch.password_hash) throw denied;
  if (ownerId !== null && branch.owner_id !== ownerId) throw denied;
  if (branch.locked_until && branch.locked_until > now()) {
    throw new HttpError(429, "Too many attempts. Try again later.");
  }

  if (!(await verifyPassword(password, branch.password_hash))) {
    const lockUntil = new Date(Date.now() + LOCKOUT_SECONDS * 1000).toISOString();
    // The counter is incremented in one statement, so simultaneous failures are all counted.
    await env.DB.prepare(
      `UPDATE branches
          SET failed_attempts = failed_attempts + 1,
              locked_until = CASE WHEN failed_attempts + 1 >= ? THEN ? ELSE locked_until END,
              updated_at = ?
        WHERE id = ?`,
    )
      .bind(MAX_FAILED_ATTEMPTS, lockUntil, now(), branch.id)
      .run();
    throw denied;
  }

  await env.DB.prepare("UPDATE branches SET failed_attempts = 0, locked_until = NULL WHERE id = ?")
    .bind(branch.id)
    .run();
  return branch;
}

async function switchBranch(request: Request, env: Env, session: Session): Promise<Response> {
  requireOwner(session);
  const owner = await env.DB.prepare("SELECT multi_branch FROM users WHERE id = ?")
    .bind(session.user.id)
    .first<{ multi_branch: number }>();
  if ((owner?.multi_branch ?? 0) !== 1) {
    throw new HttpError(403, "Switching is only available to owners with more than one branch");
  }

  const b = await readBody(request);
  const code = text(b.code, "code", 32);
  const password = typeof b.password === "string" ? b.password : "";
  if (!code || !password) throw new HttpError(400, "Branch code and password are required");

  const branch = await checkBranchPassword(env, code, password, session.user.id);
  await env.DB.prepare("UPDATE api_tokens SET branch_id = ? WHERE id = ?")
    .bind(branch.id, session.tokenId)
    .run();
  return json({ branch: { id: branch.id, code: branch.code, name: branch.name } });
}

function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ detail: err.message }, err.status);
  const message = err instanceof Error ? err.message : "";
  if (/UNIQUE constraint failed/.test(message)) {
    return json({ detail: "A branch with this code already exists" }, 409);
  }
  throw err;
}

/** Public: enters a branch by code and password, and sets the unlock cookie. */
export async function handleBranchUnlock(request: Request, env: Env): Promise<Response> {
  try {
    const b = await readBody(request);
    const code = text(b.code, "code", 32);
    const password = typeof b.password === "string" ? b.password : "";
    if (!code || !password) throw new HttpError(400, "Branch code and password are required");

    const branch = await checkBranchPassword(env, code, password, null);

    const raw = randomToken();
    const expires = new Date(Date.now() + UNLOCK_TTL_SECONDS * 1000).toISOString();
    await env.DB.prepare("DELETE FROM branch_unlocks WHERE expires_at <= ?").bind(now()).run();
    await env.DB.prepare("INSERT INTO branch_unlocks (branch_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(branch.id, await sha256Hex(raw), expires)
      .run();

    const headers = new Headers();
    headers.append(
      "Set-Cookie",
      `${BRANCH_COOKIE}=${raw}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${UNLOCK_TTL_SECONDS}`,
    );
    return json({ branch: { id: branch.id, code: branch.code, name: branch.name } }, 200, headers);
  } catch (err) {
    return errorResponse(err);
  }
}

/** Authenticated: branch list, creation, editing, passwords and owner switching. */
export async function handleBranches(request: Request, env: Env, session: Session): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  const method = request.method;
  const isList = path === "/api/branches";
  const isSwitch = path === "/api/branches/switch";
  const item = /^\/api\/branches\/(\d+)(\/password)?$/.exec(path);
  if (!isList && !isSwitch && !item) return null;

  try {
    if (isList && method === "GET") return await listBranches(env, session);
    if (isList && method === "POST") return await createBranch(request, env, session);
    if (isSwitch && method === "POST") return await switchBranch(request, env, session);
    if (item && !item[2] && method === "PATCH") {
      return await updateBranch(Number(item[1]), request, env, session);
    }
    if (item && item[2] && method === "POST") {
      return await setBranchPassword(Number(item[1]), request, env, session);
    }
    return json({ detail: "Method not allowed" }, 405);
  } catch (err) {
    return errorResponse(err);
  }
}