CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Chicago',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS people (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#2563eb',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  google_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  active BOOLEAN NOT NULL DEFAULT true,
  group_member BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS calendar_connections (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  account_email TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  expiry_date BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, provider, account_email)
);

CREATE TABLE IF NOT EXISTS calendar_sources (
  id UUID PRIMARY KEY,
  connection_id UUID NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
  provider_calendar_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  visible BOOLEAN NOT NULL DEFAULT true,
  sync_token TEXT,
  watch_channel_id TEXT,
  watch_resource_id TEXT,
  watch_channel_token TEXT,
  watch_expiration TIMESTAMPTZ,
  watch_supported BOOLEAN NOT NULL DEFAULT true,
  last_synced_at TIMESTAMPTZ,
  sync_error TEXT,
  UNIQUE (connection_id, provider_calendar_id)
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id UUID PRIMARY KEY,
  source_id UUID NOT NULL REFERENCES calendar_sources(id) ON DELETE CASCADE,
  provider_event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'confirmed',
  event_type TEXT NOT NULL DEFAULT 'default',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_id, provider_event_id)
);

CREATE TABLE IF NOT EXISTS task_templates (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  schedule_type TEXT NOT NULL CHECK (schedule_type IN ('once', 'daily', 'weekly', 'weekly_assignment', 'weekly_rotation', 'non_school_weekly')),
  due_date DATE,
  weekdays INTEGER[] NOT NULL DEFAULT '{}',
  assigned_person_ids UUID[] NOT NULL DEFAULT '{}',
  reward_cents INTEGER CHECK (reward_cents IS NULL OR reward_cents >= 0),
  required_people INTEGER NOT NULL DEFAULT 1 CHECK (required_people > 0),
  due_by TEXT,
  rotate_on INTEGER CHECK (rotate_on IS NULL OR rotate_on BETWEEN 0 AND 6),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_instances (
  id UUID PRIMARY KEY,
  template_id UUID NOT NULL REFERENCES task_templates(id) ON DELETE CASCADE,
  due_date DATE NOT NULL,
  assigned_person_id UUID REFERENCES people(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'skipped')),
  completed_at TIMESTAMPTZ,
  completed_by TEXT,
  paid_at TIMESTAMPTZ,
  paid_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (template_id, due_date)
);

CREATE TABLE IF NOT EXISTS task_instance_assignees (
  task_instance_id UUID NOT NULL REFERENCES task_instances(id) ON DELETE CASCADE,
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  signed_up_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (task_instance_id, person_id)
);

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

CREATE TABLE IF NOT EXISTS task_notes_documents (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS secret_santa_rounds (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS secret_santa_assignments (
  round_id UUID NOT NULL REFERENCES secret_santa_rounds(id) ON DELETE CASCADE,
  giver_id UUID NOT NULL REFERENCES users(id),
  recipient_id UUID NOT NULL REFERENCES users(id),
  PRIMARY KEY (round_id, giver_id),
  UNIQUE (round_id, recipient_id),
  CHECK (giver_id <> recipient_id)
);

INSERT INTO workspaces (id, name, timezone)
VALUES ('00000000-0000-0000-0000-000000000001', 'Family Hub', 'America/Chicago')
ON CONFLICT (id) DO NOTHING;

INSERT INTO people (id, workspace_id, name, color)
VALUES
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', 'Everyone', '#2563eb')
ON CONFLICT (id) DO NOTHING;
