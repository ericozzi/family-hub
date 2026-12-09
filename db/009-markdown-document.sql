CREATE TABLE IF NOT EXISTS markdown_documents (
  workspace_id UUID PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  content TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

INSERT INTO markdown_documents (workspace_id, content)
VALUES ('00000000-0000-0000-0000-000000000001', '')
ON CONFLICT (workspace_id) DO NOTHING;
