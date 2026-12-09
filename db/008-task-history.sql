CREATE TABLE IF NOT EXISTS task_history (
  id UUID PRIMARY KEY,
  task_instance_id UUID NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('status_changed', 'reassigned', 'signed_up', 'withdrew')),
  actor TEXT,
  previous_status TEXT,
  new_status TEXT,
  previous_assigned_person_id UUID REFERENCES people(id) ON DELETE SET NULL,
  new_assigned_person_id UUID REFERENCES people(id) ON DELETE SET NULL,
  person_id UUID REFERENCES people(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
