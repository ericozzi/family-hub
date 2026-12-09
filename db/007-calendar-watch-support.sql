ALTER TABLE calendar_sources
  ADD COLUMN IF NOT EXISTS watch_supported BOOLEAN NOT NULL DEFAULT true;
