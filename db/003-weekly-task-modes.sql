ALTER TABLE task_templates DROP CONSTRAINT IF EXISTS task_templates_schedule_type_check;
ALTER TABLE task_templates
  ADD CONSTRAINT task_templates_schedule_type_check
  CHECK (schedule_type IN ('once', 'daily', 'weekly', 'weekly_assignment', 'non_school_weekly'));

ALTER TABLE task_templates
  ADD COLUMN IF NOT EXISTS reward_cents INTEGER CHECK (reward_cents IS NULL OR reward_cents >= 0),
  ADD COLUMN IF NOT EXISTS required_people INTEGER NOT NULL DEFAULT 1 CHECK (required_people > 0);

CREATE TABLE IF NOT EXISTS task_instance_assignees (
  task_instance_id UUID NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  signed_up_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (task_instance_id, person_id)
);
