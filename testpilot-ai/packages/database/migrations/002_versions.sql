CREATE TABLE project_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  archive_name TEXT NOT NULL,
  archive_size INTEGER NOT NULL,
  archive_sha256 TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  total_bytes INTEGER NOT NULL,
  skipped_secret_count INTEGER NOT NULL DEFAULT 0,
  skipped_other_count INTEGER NOT NULL DEFAULT 0,
  analysis_json TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, version_number)
);
CREATE INDEX idx_versions_project ON project_versions(project_id, version_number DESC);
CREATE TABLE uploaded_files (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  UNIQUE (version_id, path)
);
CREATE TABLE detected_technologies (
  id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
  evidence TEXT NOT NULL DEFAULT '[]',
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_tech_version ON detected_technologies(version_id);
