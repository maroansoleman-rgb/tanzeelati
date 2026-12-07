import type { Adapter } from "./index.ts";
import { mkCase } from "./index.ts";

export const openapiAdapter: Adapter = {
  id: "openapi", name: "REST API / OpenAPI",
  detect: (_c, a) => (a.apiSpecs.length ? { kind: "adapter", name: "openapi", confidence: "high", evidence: a.apiSpecs } : null),
  capabilities: ["OpenAPI/Swagger document validation", "live contract tests against an explicitly authorized target (safe methods only)", "security header check on that target"],
  requiredTools: [],
  environmentNotes: "The API server itself is never started by TestPilot. Live tests need a base URL you control and explicit authorization; they only send GET/HEAD requests unless unsafe methods are enabled.",
  engines: ["api.openapi", "api.live", "api.headers"],
  plan(_c, a) {
    const spec = a.apiSpecs[0]!;
    return [
      mkCase("api.openapi", "api", "OpenAPI document is valid", "Validates structure: version, info, paths, operations, response definitions, unique operationIds and resolvable $refs.", "Document is structurally valid.", "api.openapi", { params: { spec } }),
      mkCase("api.live-contract", "api", "Live contract test (GET endpoints)", "Calls GET endpoints without path parameters on the authorized target and compares status code, content type and required JSON fields with the spec.", "Responses match the documented contract.", "api.live", { params: { spec }, requires: { network: true, targetUrl: true }, risk: "MEDIUM", preconditions: ["An authorized base URL is provided for the run"] }),
      mkCase("api.live-headers", "security", "Security headers on target", "Checks common security response headers on the authorized target.", "Recommended headers present.", "api.headers", { params: { spec }, requires: { network: true, targetUrl: true }, preconditions: ["An authorized base URL is provided for the run"] }),
    ];
  },
};
