CREATE TABLE IF NOT EXISTS task_templates (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('once', 'daily', 'weekly')),
  due_date DATE,
  weekdays INTEGER[] NOT NULL DEFAULT '{}',
  assigned_person_ids UUID[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE task_templates DROP CONSTRAINT IF EXISTS task_templates_schedule_type_check;
ALTER TABLE task_templates
  ADD CONSTRAINT task_templates_schedule_type_check
  CHECK (schedule_type IN ('once', 'daily', 'weekly', 'weekly_assignment', 'weekly_rotation', 'non_school_weekly'));

CREATE TABLE IF NOT EXISTS task_instances (
  id UUID PRIMARY KEY,
  template_id UUID NOT NULL REFERENCES task_templates(id) ON DELETE CASCADE,
  due_date DATE NOT NULL,
  assigned_person_id UUID REFERENCES people(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'skipped')),
  completed_at TIMESTAMPTZ,
  completed_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (template_id, due_date)
);
