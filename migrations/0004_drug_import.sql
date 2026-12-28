-- Drug import: one record per imported file per branch, and stock batches that
-- hold quantity, expiry and buying price for each received line. Buying price is
-- stored on the batch, which is the valued cost source, as in LuciCorp.

CREATE TABLE imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  file_hash TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (branch_id, file_hash)
);

CREATE TABLE stock_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  import_id INTEGER REFERENCES imports(id) ON DELETE RESTRICT,
  batch_number TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  unit_cost TEXT NOT NULL DEFAULT '0.00',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (product_id, branch_id, batch_number)
);

CREATE INDEX idx_stock_batches_branch_product ON stock_batches(branch_id, product_id);
CREATE INDEX idx_stock_batches_expiry ON stock_batches(expiry_date);