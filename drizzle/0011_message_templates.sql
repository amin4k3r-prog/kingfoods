CREATE TABLE IF NOT EXISTS message_templates (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 100),
  category TEXT NOT NULL CHECK(category IN ('Cobrança','Crédito','Regularização','Outros')),
  body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 10000),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_message_templates_user_updated
  ON message_templates(user_id, updated_at DESC, id);
