-- Tasks: a report may span more than one calendar year (size confirm), and a
-- cancelled task must stop the Workflow without looking like a publish.

ALTER TABLE sales.reports
  ADD COLUMN IF NOT EXISTS through_year integer;

UPDATE sales.reports
SET through_year = year
WHERE through_year IS NULL;

ALTER TABLE sales.reports
  ALTER COLUMN through_year SET NOT NULL;

ALTER TABLE sales.reports
  DROP CONSTRAINT IF EXISTS reports_through_year_check;

ALTER TABLE sales.reports
  ADD CONSTRAINT reports_through_year_check
  CHECK (through_year BETWEEN 2000 AND 2100 AND through_year >= year);

ALTER TABLE sales.reports
  DROP CONSTRAINT IF EXISTS reports_status_check;

ALTER TABLE sales.reports
  ADD CONSTRAINT reports_status_check
  CHECK (status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed', 'cancelled'));
