ALTER TABLE task_templates DROP CONSTRAINT IF EXISTS task_templates_schedule_type_check;
ALTER TABLE task_templates
  ADD CONSTRAINT task_templates_schedule_type_check
  CHECK (schedule_type IN ('once', 'daily', 'weekly', 'weekly_assignment', 'weekly_rotation', 'non_school_weekly'));
