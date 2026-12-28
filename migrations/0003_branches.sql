-- Branch setup, branch passwords, the owner's multi-branch flag, and
-- branch-scoped sessions. Branch rows created before this are drafts.

ALTER TABLE users ADD COLUMN multi_branch INTEGER NOT NULL DEFAULT 0
  CHECK (multi_branch IN (0, 1));

ALTER TABLE branches ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE branches ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'
  CHECK (status IN ('draft', 'active'));
ALTER TABLE branches ADD COLUMN setup_step TEXT NOT NULL DEFAULT 'details'
  CHECK (setup_step IN ('details', 'password', 'done'));
ALTER TABLE branches ADD COLUMN password_hash TEXT;
ALTER TABLE branches ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0
  CHECK (failed_attempts >= 0);
ALTER TABLE branches ADD COLUMN locked_until TEXT;

CREATE INDEX idx_branches_owner_status ON branches(owner_id, status);

-- Sessions remember which branch they were opened for.
ALTER TABLE api_tokens ADD COLUMN branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL;

-- Short-lived proof that a branch password was entered in this browser.
-- Only the SHA-256 of the cookie value is stored.
CREATE TABLE branch_unlocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_branch_unlocks_expires ON branch_unlocks(expires_at);