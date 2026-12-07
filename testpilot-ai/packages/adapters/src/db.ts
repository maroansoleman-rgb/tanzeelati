import type { Adapter } from "./index.ts";
import { mkCase } from "./index.ts";

export const sqlAdapter: Adapter = {
  id: "sql-database", name: "SQL schema (SQLite)",
  detect: (_c, a) => { const d = a.detections.find((x) => x.name === "SQL files"); return d ? { kind: "adapter", name: "sql-database", confidence: "high", evidence: d.evidence } : null; },
  capabilities: ["apply SQL files to a throw-away in-memory SQLite database", "primary key, foreign key and integrity checks"],
  requiredTools: [],
  environmentNotes: "Only SQLite-compatible SQL is validated, in memory. No external or production database is ever contacted; other dialects are NOT_RUN.",
  engines: ["db.sql-schema"],
  plan: () => [mkCase("db.sql-schema", "database", "SQL schema and migrations apply cleanly", "Applies all .sql files in path order to a clean in-memory SQLite database, then checks primary keys, foreign keys, indexes on foreign keys, seed-data integrity and PRAGMA integrity_check.", "Schema applies without errors and passes integrity checks.", "db.sql-schema", { risk: "MEDIUM", requires: { isolation: true } })],
};
