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
