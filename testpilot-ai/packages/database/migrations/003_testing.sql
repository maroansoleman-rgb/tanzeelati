CREATE TABLE test_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','APPROVED')),
  created_at TEXT NOT NULL,
  approved_at TEXT
);
CREATE INDEX idx_plans_version ON test_plans(version_id, created_at DESC);
CREATE TABLE test_cases (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  preconditions TEXT NOT NULL DEFAULT '[]',
  steps TEXT NOT NULL DEFAULT '[]',
  expected TEXT NOT NULL,
  required_tools TEXT NOT NULL DEFAULT '[]',
  risk TEXT NOT NULL CHECK (risk IN ('LOW','MEDIUM','HIGH')),
  engine TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  requires TEXT NOT NULL DEFAULT '{}',
  support TEXT NOT NULL CHECK (support IN ('SUPPORTED','UNSUPPORTED')),
  unsupported_reason TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'NOT_RUN',
  UNIQUE (plan_id, key)
);
CREATE TABLE test_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version_id TEXT NOT NULL REFERENCES project_versions(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES test_plans(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('QUEUED','RUNNING','COMPLETED','CANCELLED','FAILED')),
  options TEXT NOT NULL DEFAULT '{}',
  environment TEXT NOT NULL DEFAULT '{}',
  current_test TEXT,
  total_cases INTEGER NOT NULL DEFAULT 0,
  finished_cases INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);
CREATE INDEX idx_runs_project ON test_runs(project_id, created_at DESC);
CREATE TABLE test_executions (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  case_id TEXT NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  case_key TEXT NOT NULL,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PASSED','FAILED','BLOCKED','SKIPPED','NOT_RUN','ERROR')),
  message TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  duration_ms INTEGER,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE (run_id, case_id)
);
CREATE INDEX idx_exec_run ON test_executions(run_id);
CREATE TABLE test_artifacts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  execution_id TEXT REFERENCES test_executions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  mime TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_artifacts_run ON test_artifacts(run_id);
CREATE TABLE run_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
  stream TEXT NOT NULL,
  line TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_logs_run ON run_logs(run_id, id);
