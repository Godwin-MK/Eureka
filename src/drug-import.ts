export const MAX_ROWS = 100;
export const MAX_CHARS = 1_000_000;
export const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
export const QUANTITY = /^[1-9]\d{0,6}$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const COLUMNS = ["name", "sku", "quantity", "buying_price", "selling_price", "expiry_date"] as const;

export type Column = (typeof COLUMNS)[number];
export type RowError = { line: number; message: string };
export type ValidRow = {
  line: number;
  name: string;
  sku: string;
  quantity: number;
  buying_price: string;
  selling_price: string;
  expiry_date: string;
};
export type Analysis = { fatal: string | null; total: number; valid: ValidRow[]; errors: RowError[] };

/** Splits CSV text into rows of cells. Handles quotes, CRLF and a leading BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeHeader(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function money(value: string): string {
  const [whole, cents = ""] = value.split(".");
  return `${whole}.${cents.padEnd(2, "0")}`;
}

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Checks every row. Problems are returned, not thrown, so the preview can show
 * them all at once. A file-level problem (missing columns, too many rows) is
 * returned as `fatal`.
 */
export function analyse(content: string, today: string): Analysis {
  const empty = { total: 0, valid: [] as ValidRow[], errors: [] as RowError[] };
  const rows = parseCsv(content);
  if (rows.length < 2) {
    return { fatal: "The file needs a header row and at least one drug.", ...empty };
  }

  const found = new Map<string, number>();
  rows[0].forEach((cell, index) => found.set(normalizeHeader(cell), index));
  const missing = COLUMNS.filter((column) => !found.has(column));
  if (missing.length > 0) {
    return { fatal: `The header row is missing: ${missing.join(", ")}.`, ...empty };
  }
  const at = Object.fromEntries(
    COLUMNS.map((column) => [column, found.get(column) ?? -1]),
  ) as Record<Column, number>;

  const valid: ValidRow[] = [];
  const errors: RowError[] = [];
  const firstLine = new Map<string, number>();
  let total = 0;

  rows.slice(1).forEach((cells, index) => {
    const line = index + 2;
    const value = (column: Column) => (cells[at[column]] ?? "").trim();
    if (COLUMNS.every((column) => value(column) === "")) return; // blank line

    total += 1;
    const name = value("name");
    const sku = value("sku");
    const quantity = value("quantity");
    const buying = value("buying_price");
    const selling = value("selling_price");
    const expiry = value("expiry_date");
    const problems: string[] = [];

    if (!name) problems.push("name is required");
    else if (name.length > 200) problems.push("name is too long");

    if (!sku) problems.push("sku is required");
    else if (sku.length > 64) problems.push("sku is too long");
    else if (firstLine.has(sku)) problems.push(`sku also appears on line ${firstLine.get(sku)}`);
    else firstLine.set(sku, line);

    if (!QUANTITY.test(quantity)) problems.push("quantity must be a whole number above zero");
    if (!MONEY.test(buying)) problems.push("buying price must look like 50.00");
    if (!MONEY.test(selling)) problems.push("selling price must look like 120.00");

    if (!DATE.test(expiry) || !isRealDate(expiry)) {
      problems.push("expiry date must be YYYY-MM-DD");
    } else if (expiry < today) {
      problems.push(`expiry date ${expiry} has already passed`);
    }

    if (problems.length > 0) {
      errors.push({ line, message: problems.join("; ") });
      return;
    }
    valid.push({
      line,
      name,
      sku,
      quantity: Number(quantity),
      buying_price: money(buying),
      selling_price: money(selling),
      expiry_date: expiry,
    });
  });

  if (total === 0) return { fatal: "The file has no drugs in it.", ...empty };
  if (total > MAX_ROWS) {
    return { fatal: `Import at most ${MAX_ROWS} drugs per file. This file has ${total}.`, total, valid: [], errors: [] };
  }
  return { fatal: null, total, valid, errors };
}