ALTER TABLE task_templates
  ADD COLUMN IF NOT EXISTS due_by TEXT,
  ADD COLUMN IF NOT EXISTS rotate_on INTEGER;

ALTER TABLE task_templates
  DROP CONSTRAINT IF EXISTS task_templates_rotate_on_check;

ALTER TABLE task_templates
  ADD CONSTRAINT task_templates_rotate_on_check
  CHECK (rotate_on IS NULL OR rotate_on BETWEEN 0 AND 6);
