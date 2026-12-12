-- Better Auth user ids are not UUIDs (they look like WKC6HGRw…). sales.imports
-- must store the verified member.userId as text. org_id stays uuid.

ALTER TABLE sales.imports
  ALTER COLUMN started_by TYPE text USING started_by::text;
