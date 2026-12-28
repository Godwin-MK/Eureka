import { json, type Env, type Session } from "./auth";

const MAX_LIMIT = 200;
const MAX_SEARCH = 100;
const MONEY = /^\d{1,10}(\.\d{1,2})?$/;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type ProductRow = {
  id: number;
  sku: string;
  name: string;
  generic_name: string;
  category_id: number | null;
  manufacturer_id: number | null;
  unit_id: number | null;
  barcode: string | null;
  strength: string;
  form: string;
  rx_required: number;
  is_active: number;
  reorder_level: number;
  selling_price: string;
  tax_rate: string;
  description: string;
  created_at: string;
  updated_at: string;
};

const PRODUCT_COLUMNS = `id, sku, name, generic_name, category_id, manufacturer_id, unit_id, barcode,
  strength, form, rx_required, is_active, reorder_level, selling_price, tax_rate, description,
  created_at, updated_at`;

const now = () => new Date().toISOString();

function serializeProduct(r: ProductRow) {
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    generic_name: r.generic_name,
    category_id: r.category_id,
    manufacturer_id: r.manufacturer_id,
    unit_id: r.unit_id,
    barcode: r.barcode,
    strength: r.strength,
    form: r.form,
    rx_required: r.rx_required === 1,
    is_active: r.is_active === 1,
    reorder_level: r.reorder_level,
    selling_price: r.selling_price,
    tax_rate: r.tax_rate,
    description: r.description,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function requireAdmin(session: Session): void {
  if (!session.user.is_admin) throw new HttpError(403, "Administrator only");
}

function requireBranch(session: Session): number {
  if (session.user.branch_id === null) throw new HttpError(400, "Choose a branch first");
  return session.user.branch_id;
}

function parseIntParam(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `Parameter must be an integer between ${min} and ${max}`);
  }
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

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new HttpError(400, `${field} must be text`);
  if (value.length > max) throw new HttpError(400, `${field} is too long`);
  return value.trim();
}

function optionalId(value: unknown, field: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new HttpError(400, `${field} must be a positive integer`);
  }
  return value;
}

function nonNegativeInt(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    throw new HttpError(400, `${field} must be a non-negative integer`);
  }
  return value;
}

function boolInt(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new HttpError(400, `${field} must be true or false`);
  return value ? 1 : 0;
}

function normalizeMoney(value: unknown, field: string, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  const text = typeof value === "number" ? value.toFixed(2) : typeof value === "string" ? value.trim() : "";
  if (!MONEY.test(text)) {
    throw new HttpError(400, `${field} must be a non-negative amount with at most 2 decimals`);
  }
  const [whole, cents = ""] = text.split(".");
  return `${whole}.${cents.padEnd(2, "0")}`;
}

function taxRate(value: unknown, fallback: string): string {
  const text = normalizeMoney(value, "tax_rate", fallback);
  if (Number(text) > 100) throw new HttpError(400, "tax_rate cannot exceed 100");
  return text;
}

async function findProduct(env: Env, id: number): Promise<ProductRow | null> {
  return env.DB.prepare(`SELECT ${PRODUCT_COLUMNS} FROM products WHERE id = ?`)
    .bind(id)
    .first<ProductRow>();
}

async function listProducts(url: URL, env: Env, session: Session): Promise<Response> {
  const branchId = requireBranch(session);
  const skip = parseIntParam(url.searchParams.get("skip"), 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = parseIntParam(url.searchParams.get("limit"), 50, 1, MAX_LIMIT);
  const search = (url.searchParams.get("search") ?? "").slice(0, MAX_SEARCH).trim();

  // Only products linked to this branch are listed.
  const where: string[] = ["products.id IN (SELECT product_id FROM branch_products WHERE branch_id = ?)"];
  const binds: unknown[] = [branchId];

  const isActive = url.searchParams.get("is_active");
  if (isActive === "true" || isActive === "false") {
    where.push("is_active = ?");
    binds.push(isActive === "true" ? 1 : 0);
  } else if (isActive !== null) {
    throw new HttpError(400, "is_active must be true or false");
  }

  const categoryId = url.searchParams.get("category_id");
  if (categoryId) {
    where.push("category_id = ?");
    binds.push(parseIntParam(categoryId, 0, 1, Number.MAX_SAFE_INTEGER));
  }

  if (search) {
    const term = `%${escapeLike(search)}%`;
    where.push(
      "(name LIKE ? ESCAPE '!' OR sku LIKE ? ESCAPE '!' OR generic_name LIKE ? ESCAPE '!' OR barcode LIKE ? ESCAPE '!')",
    );
    binds.push(term, term, term, term);
  }

  const clause = `WHERE ${where.join(" AND ")}`;

  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM products ${clause}`)
    .bind(...binds)
    .first<{ n: number }>();

  const rows = await env.DB.prepare(
    `SELECT ${PRODUCT_COLUMNS} FROM products ${clause} ORDER BY name, id LIMIT ? OFFSET ?`,
  )
    .bind(...binds, limit, skip)
    .all<ProductRow>();

  return json({
    count: count?.n ?? 0,
    skip,
    limit,
    items: rows.results.map(serializeProduct),
  });
}

async function getProduct(env: Env, id: number): Promise<Response> {
  const row = await findProduct(env, id);
  if (!row) throw new HttpError(404, "Not found");
  return json(serializeProduct(row));
}

async function createProduct(request: Request, env: Env, session: Session): Promise<Response> {
  requireAdmin(session);
  const branchId = requireBranch(session);
  const b = await readBody(request);

  const sku = optionalText(b.sku, "sku", 64);
  const name = optionalText(b.name, "name", 200);
  if (!sku) throw new HttpError(400, "sku is required");
  if (!name) throw new HttpError(400, "name is required");

  const result = await env.DB.prepare(
    `INSERT INTO products (sku, name, generic_name, category_id, manufacturer_id, unit_id, barcode,
       strength, form, rx_required, is_active, reorder_level, selling_price, tax_rate, description,
       created_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      sku,
      name,
      optionalText(b.generic_name, "generic_name", 200),
      optionalId(b.category_id, "category_id"),
      optionalId(b.manufacturer_id, "manufacturer_id"),
      optionalId(b.unit_id, "unit_id"),
      optionalText(b.barcode, "barcode", 64) || null,
      optionalText(b.strength, "strength", 80),
      optionalText(b.form, "form", 80),
      boolInt(b.rx_required, "rx_required", 0),
      boolInt(b.is_active, "is_active", 1),
      nonNegativeInt(b.reorder_level, "reorder_level", 10),
      normalizeMoney(b.selling_price, "selling_price", "0.00"),
      taxRate(b.tax_rate, "0.00"),
      optionalText(b.description, "description", 4000),
      session.user.id,
      now(),
    )
    .run();

  const productId = result.meta.last_row_id;
  // A new product belongs to the branch that created it.
  await env.DB.prepare("INSERT OR IGNORE INTO branch_products (branch_id, product_id) VALUES (?, ?)")
    .bind(branchId, productId)
    .run();

  const row = await findProduct(env, productId);
  if (!row) throw new HttpError(500, "Product was not saved");
  return json(serializeProduct(row), 201);
}

// Only keys in this map may be updated. Keys come from here, never from the
// request, so the SQL below cannot be steered by a client.
const UPDATERS = new Map<string, (value: unknown) => string | number | null>([
  ["sku", (v) => {
    const s = optionalText(v, "sku", 64);
    if (!s) throw new HttpError(400, "sku cannot be blank");
    return s;
  }],
  ["name", (v) => {
    const s = optionalText(v, "name", 200);
    if (!s) throw new HttpError(400, "name cannot be blank");
    return s;
  }],
  ["generic_name", (v) => optionalText(v, "generic_name", 200)],
  ["category_id", (v) => optionalId(v, "category_id")],
  ["manufacturer_id", (v) => optionalId(v, "manufacturer_id")],
  ["unit_id", (v) => optionalId(v, "unit_id")],
  ["barcode", (v) => optionalText(v, "barcode", 64) || null],
  ["strength", (v) => optionalText(v, "strength", 80)],
  ["form", (v) => optionalText(v, "form", 80)],
  ["rx_required", (v) => boolInt(v, "rx_required", 0)],
  ["is_active", (v) => boolInt(v, "is_active", 1)],
  ["reorder_level", (v) => nonNegativeInt(v, "reorder_level", 10)],
  ["selling_price", (v) => normalizeMoney(v, "selling_price", "0.00")],
  ["tax_rate", (v) => taxRate(v, "0.00")],
  ["description", (v) => optionalText(v, "description", 4000)],
]);

async function updateProduct(id: number, request: Request, env: Env, session: Session): Promise<Response> {
  requireAdmin(session);
  const existing = await findProduct(env, id);
  if (!existing) throw new HttpError(404, "Not found");

  const b = await readBody(request);
  const sets: string[] = [];
  const binds: (string | number | null)[] = [];

  for (const [key, value] of Object.entries(b)) {
    const convert = UPDATERS.get(key);
    if (!convert) throw new HttpError(400, `Unknown field: ${key}`);
    sets.push(`${key} = ?`);
    binds.push(convert(value));
  }
  if (sets.length === 0) throw new HttpError(400, "No fields to update");

  sets.push("updated_at = ?");
  binds.push(now());
  await env.DB.prepare(`UPDATE products SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...binds, id)
    .run();

  const row = await findProduct(env, id);
  if (!row) throw new HttpError(404, "Not found");
  return json(serializeProduct(row));
}

async function deactivateProduct(id: number, env: Env, session: Session): Promise<Response> {
  requireAdmin(session);
  // Products are retired, never deleted: stock and sale lines reference them.
  const result = await env.DB.prepare("UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?")
    .bind(now(), id)
    .run();
  if (result.meta.changes === 0) throw new HttpError(404, "Not found");
  return json({ deactivated: true, id });
}

function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ detail: err.message }, err.status);
  const message = err instanceof Error ? err.message : "";
  if (/UNIQUE constraint failed/.test(message)) {
    return json({ detail: "A product with this SKU or barcode already exists" }, 409);
  }
  if (/FOREIGN KEY constraint failed/.test(message)) {
    return json({ detail: "Category, manufacturer or unit does not exist" }, 400);
  }
  throw err;
}

/** Returns a Response for /api/catalog/products routes, or null if the path isn't ours. */
export async function handleCatalog(request: Request, env: Env, session: Session): Promise<Response | null> {
  const url = new URL(request.url);
  const match = /^\/api\/catalog\/products(?:\/(\d+))?$/.exec(url.pathname);
  if (!match) return null;

  const id = match[1] === undefined ? null : Number(match[1]);
  const method = request.method;

  try {
    if (id === null && method === "GET") return await listProducts(url, env, session);
    if (id === null && method === "POST") return await createProduct(request, env, session);
    if (id !== null && method === "GET") return await getProduct(env, id);
    if (id !== null && method === "PATCH") return await updateProduct(id, request, env, session);
    if (id !== null && method === "DELETE") return await deactivateProduct(id, env, session);
    return json({ detail: "Method not allowed" }, 405);
  } catch (err) {
    return errorResponse(err);
  }
}