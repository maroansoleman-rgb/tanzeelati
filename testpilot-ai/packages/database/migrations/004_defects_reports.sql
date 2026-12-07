CREATE TABLE defects (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MEDIUM','LOW','INFORMATIONAL')),
  affected TEXT NOT NULL DEFAULT '',
  case_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN','IN_PROGRESS','RESOLVED','WONT_FIX')),
  suggested_fix TEXT NOT NULL DEFAULT '',
  root_cause_hint TEXT NOT NULL DEFAULT '',
  analysis_source TEXT NOT NULL DEFAULT 'rules',
  first_run_id TEXT,
  latest_run_id TEXT,
  first_detected_at TEXT NOT NULL,
  latest_detected_at TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  retest_result TEXT,
  retest_run_id TEXT,
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX idx_defects_project ON defects(project_id, severity, status);
CREATE TABLE defect_evidence (
  id TEXT PRIMARY KEY,
  defect_id TEXT NOT NULL REFERENCES defects(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  artifact_id TEXT REFERENCES test_artifacts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_evidence_defect ON defect_evidence(defect_id);
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  format TEXT NOT NULL CHECK (format IN ('html','pdf','json')),
  rel_path TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (run_id, format)
);
