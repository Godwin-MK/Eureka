-- Which branch each product belongs to. Products keep one shared definition;
-- this table decides which branches see it.

CREATE TABLE branch_products (
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (branch_id, product_id)
);
CREATE INDEX idx_branch_products_product ON branch_products(product_id);

-- A product with stock in a branch belongs to that branch.
INSERT OR IGNORE INTO branch_products (branch_id, product_id)
SELECT DISTINCT branch_id, product_id FROM stock_batches;

-- Products with no stock yet are kept by the first branch, so nothing disappears.
INSERT OR IGNORE INTO branch_products (branch_id, product_id)
SELECT (SELECT MIN(id) FROM branches), products.id
  FROM products
 WHERE NOT EXISTS (SELECT 1 FROM branch_products bp WHERE bp.product_id = products.id)
   AND EXISTS (SELECT 1 FROM branches);