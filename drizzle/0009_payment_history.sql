-- One row per installment. A synchronized title can leave cards entirely.
CREATE TABLE IF NOT EXISTS payment_history (
  document TEXT PRIMARY KEY NOT NULL,
  customer_id TEXT,
  customer TEXT,
  due TEXT NOT NULL,
  issue_date TEXT,
  amount INTEGER NOT NULL,
  last_seen_on TEXT,
  closed_on TEXT,
  paid_on TEXT,
  status TEXT NOT NULL CHECK(status IN ('open','estimated','pending','confirmed','excluded')),
  updated_at TEXT NOT NULL,
  CHECK ((paid_on IS NOT NULL) = (status IN ('estimated','confirmed'))),
  CHECK ((closed_on IS NULL) = (status = 'open'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_payment_history_customer ON payment_history(customer_id,status,closed_on,due);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_payment_history_document ON payment_history(document COLLATE NOCASE);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_payment_history_pending ON payment_history(customer_id) WHERE status='pending';
--> statement-breakpoint
-- Seed only currently open documents. No payment is inferred for past deletions.
-- The operational records date from 2026, when São Paulo is UTC-3.
INSERT OR IGNORE INTO payment_history
  (document,customer_id,customer,due,issue_date,amount,last_seen_on,status,updated_at)
SELECT c.document,c.customer_id,COALESCE(c.customer,u.name),c.due,c.issue_date,c.amount,
       CASE WHEN c.created <= a.at THEN date(a.at,'-3 hours') END,
       'open',strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM cards c LEFT JOIN customers u ON u.id=c.customer_id
CROSS JOIN (SELECT MAX(occurred_at) AS at FROM audit_events WHERE action='import_titles') a
WHERE c.kind='title' AND c.paid=0 AND c.archived_at IS NULL AND c.document IS NOT NULL;
