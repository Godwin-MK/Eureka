import { json, sha256Hex, type Env, type Session } from "./auth";
import { MAX_CHARS, analyse, type ValidRow } from "./drug-import";

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const MAX_LIMIT = 200;
const MAX_SEARCH = 100;
const MAX_PREVIEW_ROWS = 20;

type DrugRow = {
  id: number;
  sku: string;
  name: string;
  selling_price: string;
  quantity: number;
  expiry_date: string | null;
  buying_price: string | null;
};

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

function requireAdmin(session: Session): void {
  if (!session.user.is_admin) throw new HttpError(403, "Only the owner can import drugs");
}

function requireBranch(session: Session): number {
  if (session.user.branch_id === null) throw new HttpError(400, "Choose a branch first");
  return session.user.branch_id;
}

function intParam(url: URL, name: string, fallback: number, min: number, max: number): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${name} is out of range`);
  return n;
}

function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (c) => `!${c}`);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Invalid request");
  }
  return body as Record<string, unknown>;
}

function importPayload(b: Record<string, unknown>): { content: string; filename: string } {
  if (typeof b.content !== "string" || b.content.trim() === "") {
    throw new HttpError(400, "The file is empty");
  }
  if (b.content.length > MAX_CHARS) throw new HttpError(400, "The file is too large");
  const filename = typeof b.filename === "string" ? b.filename.slice(0, 255) : "";
  return { content: b.content, filename };
}

function previewRow(row: ValidRow) {
  return {
    line: row.line,
    name: row.name,
    sku: row.sku,
    quantity: row.quantity,
    buying_price: row.buying_price,
    selling_price: row.selling_price,
    expiry_date: row.expiry_date,
  };
}

async function previewImport(request: Request, env: Env, session: Session): Promise<Response> {
  requireAdmin(session);
  const { content, filename } = importPayload(await readBody(request));
  const result = analyse(content, today());
  const branchId = session.user.branch_id;

  let fatal = result.fatal;
  let alreadyImported = false;
  if (branchId === null) {
    fatal = fatal ?? "Choose a branch before importing drugs.";
  } else {
    const hash = await sha256Hex(content);
    const existing = await env.DB.prepare("SELECT id FROM imports WHERE branch_id = ? AND file_hash = ?")
      .bind(branchId, hash)
      .first<{ id: number }>();
    alreadyImported = existing !== null;
  }

  return json({
    filename,
    fatal,
    total: result.total,
    valid_count: result.valid.length,
    error_count: result.errors.length,
    errors: result.errors,
    already_imported: alreadyImported,
    rows: result.valid.slice(0, MAX_PREVIEW_ROWS).map(previewRow),
  });
}

async function commitImport(request: Request, env: Env, session: Session): Promise<Response> {
  requireAdmin(session);
  const branchId = requireBranch(session);
  const { content, filename } = importPayload(await readBody(request));
  const result = analyse(content, today());
  if (result.fatal || result.errors.length > 0 || result.valid.length === 0) {
    throw new HttpError(400, "The file needs fixing before it can be imported");
  }

  const fileHash = await sha256Hex(content);
  const stamp = fileHash.slice(0, 8);

  // The whole import is one D1 batch, so it succeeds or fails as a unit.
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      "INSERT INTO imports (branch_id, file_hash, filename, row_count, created_by) VALUES (?, ?, ?, ?, ?)",
    ).bind(branchId, fileHash, filename, result.valid.length, session.user.id),
  ];

  for (const row of result.valid) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO products (sku, name, selling_price, is_active, created_by, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)
         ON CONFLICT(sku) DO UPDATE SET
           name = excluded.name,
           selling_price = excluded.selling_price,
           is_active = 1,
           updated_at = excluded.updated_at`,
      ).bind(row.sku, row.name, row.selling_price, session.user.id, now()),
    );
    // The product now belongs to this branch, so other branches don't see it.
    statements.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO branch_products (branch_id, product_id) VALUES (?, (SELECT id FROM products WHERE sku = ?))",
      ).bind(branchId, row.sku),
    );
    statements.push(
      env.DB.prepare(
        `INSERT INTO stock_batches
           (product_id, branch_id, import_id, batch_number, expiry_date, quantity, unit_cost, created_by)
         VALUES (
           (SELECT id FROM products WHERE sku = ?),
           ?,
           (SELECT id FROM imports WHERE branch_id = ? AND file_hash = ?),
           ?, ?, ?, ?, ?)`,
      ).bind(
        row.sku,
        branchId,
        branchId,
        fileHash,
        `${stamp}-${row.line}`,
        row.expiry_date,
        row.quantity,
        row.buying_price,
        session.user.id,
      ),
    );
  }

  try {
    await env.DB.batch(statements);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint failed: imports/.test(message)) {
      throw new HttpError(409, "This file has already been imported into this branch");
    }
    throw err;
  }
  return json({ imported: result.valid.length, filename }, 201);
}

async function listDrugs(url: URL, env: Env, session: Session): Promise<Response> {
  const branchId = requireBranch(session);
  const skip = intParam(url, "skip", 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = intParam(url, "limit", 50, 1, MAX_LIMIT);
  const search = (url.searchParams.get("search") ?? "").trim().slice(0, MAX_SEARCH);

  // Only products linked to this branch are listed.
  const where = [
    "p.is_active = 1",
    "p.id IN (SELECT product_id FROM branch_products WHERE branch_id = ?)",
  ];
  const whereBinds: unknown[] = [branchId];
  if (search) {
    const term = `%${escapeLike(search)}%`;
    where.push("(p.name LIKE ? ESCAPE '!' OR p.sku LIKE ? ESCAPE '!')");
    whereBinds.push(term, term);
  }
  const clause = where.join(" AND ");

  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM products p WHERE ${clause}`)
    .bind(...whereBinds)
    .first<{ n: number }>();

  const result = await env.DB.prepare(
    `SELECT p.id, p.sku, p.name, p.selling_price,
            COALESCE((SELECT SUM(b.quantity) FROM stock_batches b
                       WHERE b.product_id = p.id AND b.branch_id = ?), 0) AS quantity,
            (SELECT MIN(b.expiry_date) FROM stock_batches b
              WHERE b.product_id = p.id AND b.branch_id = ? AND b.quantity > 0) AS expiry_date,
            (SELECT b.unit_cost FROM stock_batches b
              WHERE b.product_id = p.id AND b.branch_id = ? AND b.quantity > 0
              ORDER BY b.expiry_date, b.id LIMIT 1) AS buying_price
       FROM products p
      WHERE ${clause}
      ORDER BY p.name, p.id
      LIMIT ? OFFSET ?`,
  )
    .bind(branchId, branchId, branchId, ...whereBinds, limit, skip)
    .all<DrugRow>();

  const isOwner = session.user.is_admin;
  return json({
    count: count?.n ?? 0,
    skip,
    limit,
    items: result.results.map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      selling_price: row.selling_price,
      quantity: Number(row.quantity),
      expiry_date: row.expiry_date,
      // Buying prices are owner-only and are never sent to other roles.
      ...(isOwner ? { buying_price: row.buying_price } : {}),
    })),
  });
}

function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ detail: err.message }, err.status);
  throw err;
}

/** Drug list and import routes. Returns null for paths that aren't drug routes. */
export async function handleDrugs(request: Request, env: Env, session: Session): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  if (path !== "/api/drugs" && path !== "/api/drugs/import" && path !== "/api/drugs/import/preview") {
    return null;
  }

  try {
    if (path === "/api/drugs" && method === "GET") return await listDrugs(url, env, session);
    if (path === "/api/drugs/import/preview" && method === "POST") {
      return await previewImport(request, env, session);
    }
    if (path === "/api/drugs/import" && method === "POST") {
      return await commitImport(request, env, session);
    }
    return json({ detail: "Method not allowed" }, 405);
  } catch (err) {
    return errorResponse(err);
  }
}