/** Shared domain constants and types. No runtime dependencies. */

/** Honest execution statuses. A test is PASSED only if it really ran and passed. */
export const TEST_STATUSES = ["PASSED", "FAILED", "BLOCKED", "SKIPPED", "NOT_RUN", "ERROR"] as const;
export type TestStatus = (typeof TEST_STATUSES)[number];

export const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const DEFECT_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "WONT_FIX"] as const;
export type DefectStatus = (typeof DEFECT_STATUSES)[number];

export const ROLES = ["admin", "user"] as const;
export type Role = (typeof ROLES)[number];

export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];

export const AUTH_MODES = ["password", "local"] as const;
export type AuthMode = (typeof AUTH_MODES)[number];

export const LIMITS = {
  projectNameMax: 80,
  projectDescriptionMax: 1000,
  usernameMin: 3,
  usernameMax: 32,
  passwordMin: 10,
  passwordMax: 128,
  pageSizeMax: 100,
  pageSizeDefault: 20,
} as const;

export interface PublicUser { id: string; username: string; role: Role }
export interface ProjectDTO { id: string; name: string; description: string; createdAt: string; updatedAt: string }
export interface Page<T> { items: T[]; total: number; page: number; pageSize: number }

/** A metric whose subsystem is not implemented yet is `null`, never a made-up number. */
export interface DashboardSummary {
  totalProjects: number;
  totalTestRuns: number;
  passedTests: number;
  failedTests: number;
  criticalDefects: number;
  recentRuns: { runId: string; projectName: string; createdAt: string; counts: Record<string, number> }[];
  recentProjects: ProjectDTO[];
  recentActivity: { id: string; action: string; createdAt: string }[];
}

export interface ApiErrorBody { error: { code: string; message: string } }
