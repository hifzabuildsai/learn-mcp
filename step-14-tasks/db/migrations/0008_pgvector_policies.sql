-- pgvector in the same Neon database, under the same forced RLS as sales rows.
-- Embeddings are 1,024 dimensions to match @cf/baai/bge-m3 (book field guide F4).

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE sales.products
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS description_embedding vector(1024);

UPDATE sales.products SET description = CASE name
  WHEN 'Thermal receipt roll' THEN 'Paper roll for printing till receipts at the checkout counter.'
  WHEN 'Inventory labels' THEN 'Adhesive labels for marking shelves, bins and stock counts in the warehouse.'
  WHEN 'Barcode scanner' THEN 'Handheld scanner that reads product barcodes at the till or on the shop floor.'
  WHEN 'POS terminal' THEN 'Point of sale terminal for taking card and cash payments at the counter.'
  WHEN 'Shop display stand' THEN 'Floor stand for displaying packaged goods at the front of the shop.'
  ELSE 'Stockroom catalog product.'
END
WHERE org_id = '11111111-1111-4111-8111-111111111111' AND description IS NULL;

CREATE TABLE sales.policy_documents (
  org_id uuid NOT NULL,
  document_id uuid NOT NULL,
  title text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id),
  UNIQUE (org_id, title),
  CHECK (length(btrim(title)) > 0)
);

CREATE TABLE sales.policy_passages (
  org_id uuid NOT NULL,
  passage_id uuid NOT NULL,
  document_id uuid NOT NULL,
  line integer NOT NULL,
  content text NOT NULL,
  embedding vector(1024) NOT NULL,
  PRIMARY KEY (org_id, passage_id),
  UNIQUE (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id) REFERENCES sales.policy_documents (org_id, document_id) ON DELETE CASCADE,
  CHECK (line > 0),
  CHECK (length(btrim(content)) > 0)
);

ALTER TABLE sales.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.policy_documents;
CREATE POLICY tenant_isolation ON sales.policy_documents
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

ALTER TABLE sales.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.policy_passages;
CREATE POLICY tenant_isolation ON sales.policy_passages
  FOR ALL
  USING (org_id::text = current_setting('app.tenant_id', true))
  WITH CHECK (org_id::text = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_passages TO stockroom_connector;
REVOKE TRUNCATE ON sales.policy_documents FROM stockroom_connector, PUBLIC;
REVOKE TRUNCATE ON sales.policy_passages FROM stockroom_connector, PUBLIC;

-- HNSW helps once the table is large. At demo size EXPLAIN often still chooses a
-- sequential scan, which is exact and fast. The index is here so it is used later.
CREATE INDEX policy_passages_embedding_hnsw
  ON sales.policy_passages
  USING hnsw (embedding vector_cosine_ops);

CREATE INDEX products_description_embedding_hnsw
  ON sales.products
  USING hnsw (description_embedding vector_cosine_ops)
  WHERE description_embedding IS NOT NULL;
