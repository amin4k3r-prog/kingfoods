-- Install the replacement before removing the original index. Existing
-- documents stay unique throughout the change, including concurrent writes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_tax_id_present
  ON customers(tax_id) WHERE tax_id <> '';
--> statement-breakpoint
DROP INDEX IF EXISTS idx_customers_tax_id_unique;
