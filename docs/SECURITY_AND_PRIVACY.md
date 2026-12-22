# SupplyPulse — Security, Privacy & "Runs on Atlassian" Trust Pack

This document provides the complete technical security, privacy, OAuth scope, data inventory, and zero-trust architecture specification for **SupplyPulse (Codegeist 2026)** on **Atlassian Forge**. Every control and schema below corresponds directly to the production codebase (`manifest.yml`, `src/`, and `static/`).

---

## 1. "Runs on Atlassian" & Zero External Egress Guarantee

SupplyPulse is engineered for **zero external egress**:

- **Zero Egress Declarations in `manifest.yml`:** `manifest.yml` declares **zero `permissions.external.fetch` domains**, zero external backend APIs, and zero third-party webhooks or analytics collectors.
- **Zero External Assets or URLs:** Both Custom UI applications (`static/control-tower` and `static/ripple-card`) compile with Vite `base: './'`, bundle zero external CDN scripts, zero external stylesheets, zero external web fonts (using the native system/Atlassian font stack `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`), and inline SVG visualizations only. The `jira:issuePanel` module icon uses the bundled Forge resource `resource:ripple-card-ui;supplypulse-icon.svg`.
- **Atlassian Cloud Compute & Storage Only:** All serverless compute runs inside Atlassian Forge (`nodejs26.x`, `512` MB, `arm64`), and all application state persists inside tenant-isolated Forge storage (`@forge/kvs`). Customer Jira issues, Confluence specifications, and BOM records remain strictly inside Atlassian's cloud boundary and inherit Jira/Confluence Cloud data residency.
- **Rovo MCP Endpoint Note:** `MCP_SERVER_METADATA.endpointTemplate` (`https://mcp.atlassian.com/forge/<app-uuid>`) in `src/actions/mcpMetadata.ts` documents Atlassian's managed Forge MCP gateway address for external MCP clients (`Claude Desktop`, `Cursor`, `VS Code Copilot`). SupplyPulse itself never initiates outbound HTTP calls outside Atlassian APIs.

---

## 2. Complete OAuth Scope Justification (`manifest.yml`)

Every permission listed under `permissions.scopes` in `manifest.yml` (9 total) is listed verbatim below with its exact runtime auth context and feature justification:

| Scope | Access Level | Auth Context (`api.asUser` vs `api.asApp`) | Exact SupplyPulse Codebase Justification |
| --- | --- | --- | --- |
| `storage:app` | Read / Write | Forge `@forge/kvs` (tenant-isolated per installation) | Stores and queries the 4 Custom Entities (`bom-dependencies`, `blast-radius-snapshots`, `mitigation-audit-log`, `dlq-jobs`) and auxiliary keys (`idem:*`, `avl:*`, `demo-seed-manifest:*`) in `src/storage/repositories.ts`, `src/events/idempotency.ts`, `src/engine/vendorCatalog.ts`, and `src/seeder/demoSeeder.ts`. |
| `read:jira-work` | Read | `api.asUser()` (UI resolvers, actions, graph/simulator) & `api.asApp()` (trigger/queue consumer) | Reads Jira disruption incidents and linked epics (`GET /rest/api/3/issue/...`), checks caller permissions (`GET /rest/api/3/mypermissions`) in `src/security/rbac.ts`, resolves incident remote links (`src/resolvers/controlTower.ts`), and builds Jira dependency fallback graphs (`src/graph/restFallback.ts`). |
| `write:jira-work` | Write | `api.asUser()` only (mitigation actions & live Jira demo seeder) | Attaches remote links from disruption incidents to Confluence war-room pages (`POST /rest/api/3/issue/{key}/remotelink`), creates prioritized recovery tasks and `Relates` issue links (`src/actions/handlers.ts`), and optionally creates VoltDrive demo Jira issues/epics in `LIVE_JIRA_AND_KVS` mode (`src/seeder/demoSeeder.ts`). |
| `read:jira-user` | Read | `api.asUser()` (REST graph owner lookup) & Forge signed `context` | Resolves Jira issue assignee/owner graph nodes (`OWNED_BY`) in `src/graph/restFallback.ts` without logging or storing user PII (`emailAddress`, `displayName`) in persistent storage or logs. |
| `read:confluence-content.all` | Read | `api.asUser()` only (AVL vendor catalog, graph fallback, RBAC space guard) | Validates user space read access (`GET /wiki/api/v2/spaces` in `src/security/rbac.ts`), reads Confluence BOM specification and Approved Vendor List pages (`GET /wiki/api/v2/pages/{id}`), and extracts `AVL_VENDOR` rows cleanly (`src/engine/vendorCatalog.ts`). |
| `write:confluence-content` | Write | `api.asUser()` only (war-room creation & optional live demo seeder) | Publishes XML-escaped Confluence Storage XHTML war-room pages (`POST /wiki/api/v2/pages` in `src/actions/handlers.ts`) and optionally seeds demo AVL pages in `LIVE_JIRA_AND_KVS` mode (`src/seeder/demoSeeder.ts`). |
| `read:graph:issue:jira` | Read | `api.asUser()` only (`src/graph/twgClient.ts`) | Executes parameterized Teamwork Graph `customQuery` (`supplypulse-incident-lineage-v1`) to traverse Jira incident-to-epic dependency lineage. |
| `read:graph:page:confluence` | Read | `api.asUser()` only (`src/graph/twgClient.ts`) | Executes parameterized Teamwork Graph `customQuery` to retrieve Confluence BOM specification nodes linked to disrupted parts. |
| `read:graph:user:atlassian` | Read | `api.asUser()` only (`src/graph/twgClient.ts`) | Retrieves `OWNER` nodes linked to disrupted parts and factory epics within Teamwork Graph lineage queries. |

---

## 3. Data Inventory, Storage Schema & Retention Policy

### 3.1 Forge Custom Entities (`storage.entities` in `manifest.yml`)

| Entity Name | Attributes & Types | Indexes | PII Stored? | Retention & Deletion Behavior |
| --- | --- | --- | --- | --- |
| `bom-dependencies` | `partNumber` (string), `supplierKey` (string), `confluencePageId` (string), `epicKey` (string), `dailyUnitRate` (integer), `unitMarginUsd` (integer), `leadTimeDays` (integer) | `by-part` (`partNumber`), `by-supplier` (`supplierKey`), `by-epic` (`epicKey`) | **None** | Retained per Jira site; demo rows tracked in `demo-seed-manifest:<cloudId>` are cleanly removed by `resetDemoScenario` without affecting non-demo rows. Purged by Forge upon app uninstall. |
| `blast-radius-snapshots` | `incidentKey` (string), `partNumber` (string), `severity` (string), `delayDays` (integer), `unitsAtRisk` (integer), `revenueAtRiskUsd` (integer), `computedAt` (string) | `by-incident` (`incidentKey`), `by-severity` (`severity`) | **None** | Computed on incident calculation or async event processing; demo snapshots are deleted safely by `resetDemoScenario`. Purged by Forge upon app uninstall. |
| `mitigation-audit-log` | `actorAccountId` (string), `actionName` (string), `source` (string), `targetAri` (string), `status` (string), `createdAt` (string) | `by-target` (`targetAri`), `by-source` (`source`) | **None** (opaque Atlassian `accountId` only; no emails or display names) | **Immutable append-only** (`mitigationAuditLogRepo` exposes only `append`, `findByTarget`, `findBySource`, `listRecent` — zero delete or update methods). Never deleted by `resetDemoScenario`. Purged by Forge upon app uninstall. |
| `dlq-jobs` | `jobId` (string), `eventType` (string), `incidentKey` (string), `errorCode` (string), `retryCount` (integer), `failedAt` (string) | `by-incident` (`incidentKey`), `by-error` (`errorCode`) | **None** | Persisted only when async queue retries exhaust (`>= 3`) or encounter non-retryable errors. Removed individually via RBAC-guarded `retryDlqJob` / `dismissDlqJob`, or safely cleaned for demo entries by `resetDemoScenario`. |

### 3.2 Auxiliary KVS Key Prefixes

| Key Prefix | Schema & Purpose | TTL / Lifecycle |
| --- | --- | --- |
| `idem:<sha256>` | SHA-256 canonical event lock & completion receipt (`idempotencyKey`, `incidentKey`, `status`, `jobId`, `updatedAt`, `expiresAt`) created via `keyPolicy: 'FAIL_IF_EXISTS'` in `src/events/idempotency.ts`. | `IN_PROGRESS` lock TTL: **300,000 ms (5 min)** (enables stale-lock recovery); `COMPLETED` receipt TTL: **86,400,000 ms (24 h)**. |
| `avl:<PART_NUMBER>:catalog` | Cached/seeded `AlternateVendorOption[]` catalog parsed or seeded for fast alternate vendor lookup (`src/engine/vendorCatalog.ts`, `src/seeder/demoSeeder.ts`). | Retained per part number; demo catalog keys are cleaned safely during `resetDemoScenario` when no non-demo parts conflict. |
| `demo-seed-manifest:<cloudId>` | Tracks VoltDrive demo keys seeded into KVS (and optional live Jira/Confluence keys) for manifest-scoped rollback (`src/seeder/demoSeeder.ts`). | Deleted cleanly upon completion of `resetDemoScenario`. |

---

## 4. Zero-Trust Security Controls Implemented in Code

1. **Signed Server-Side Identity & Tenant Binding (Zero Spoofing):**
   - UI resolvers (`extractContextInfo` in `src/resolvers/router.ts`) and Rovo/MCP actions (`extractActionContext` in `src/actions/actionContext.ts`) extract `accountId` and `cloudId` strictly from Forge's cryptographically signed `req.context` / `forgeContext`. Payload-supplied `accountId` or `cloudId` fields are ignored and rejected under strict Zod validation.
2. **Fail-Closed RBAC & Cross-Project IDOR Protection:**
   - Every resolver enforces per-target permissions via `assertJiraPermissions` and `assertConfluenceSpaceAccess` (`src/security/rbac.ts`).
   - ARI filters passed to `listAuditLogs` are bound via `parseTargetAriAuthzBinding` (`src/resolvers/shared.ts`), which validates strict `jira:issue:<KEY>` / `jira:project:<KEY>` patterns (rejecting malformed or traversal-like ARIs with `ValidationError`) and verifies `BROWSE_PROJECTS` on that exact issue/project.
   - `retryDlqJob` and `dismissDlqJob` (`src/events/dlqManager.ts`) enforce `BROWSE_PROJECTS` + `EDIT_ISSUES` per job against `record.value.incidentKey` before requeuing or dismissing; `retryDlqBatch` evaluates per-job RBAC independently and isolates unauthorized items in `failed[]` without aborting authorized jobs.
3. **Tenant- and Actor-Isolated Caching & Fail-Closed Circuit Breaker:**
   - `ScopedTtlCache` (`src/graph/cache.ts`) mandates scoped cache keys `${cloudId}:${authMode}:${actorAccountId}:${key}` (default TTL `60,000` ms, bounded max `200` entries), eliminating cross-tenant or cross-user cache leaks.
   - `CircuitBreaker` (`src/graph/circuitBreaker.ts`) explicitly returns `shouldTrip(err) === false` for `PermissionDeniedError` (HTTP `401`/`403`) and `ValidationError` (HTTP `400`). Unauthorized requests fail closed immediately and never trip the circuit breaker or fall back to another data path.
4. **Injection, XSS, Open-Redirect & Formula-Injection Defenses:**
   - **No Cypher/Query String Interpolation:** `src/graph/twgClient.ts` uses a static parameterized GraphQL document (`TWG_LINEAGE_CUSTOM_QUERY`) with `$queryKey` and `$params` variables.
   - **XML Entity Escaping:** `escapeXml` (`src/actions/warRoomBuilder.ts`) escapes `&`, `<`, `>`, `"`, `'` on all dynamic incident summaries, part numbers, supplier keys, and vendor names before producing Confluence Storage XHTML.
   - **ReDoS-Free Confluence Parsing:** `parseConfluenceAvlVendors` (`src/engine/vendorCatalog.ts`) scans HTML using linear tag-boundary indexing (`indexOf`) capped at `MAX_AVL_BODY_CHARS = 200_000` instead of vulnerable nested regular expressions.
   - **Open-Redirect Protection:** `isSafeAtlassianUrl` blocks non-HTTPS origins, `javascript:` / `data:` URIs, embedded credentials, backslashes, control characters, protocol-relative URLs (`//`), and non-Atlassian domains outside relative `/browse/...`, `/wiki/...`, and `https://*.atlassian.net`.
   - **Spreadsheet CSV Formula Neutralization:** Audit log CSV exports in the Control Tower UI use RFC-4180 escaping (`escapeCsvCell` in `static/control-tower/src/utils/operationsModel.ts`) that neutralizes cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading `'` and strips `actorAccountId` from CSV output.
5. **PII-Free Structured Logging & Event Loop Prevention:**
   - `redactPii` (`src/security/logger.ts`) recursively redacts sensitive keys (`email`, `emailAddress`, `displayName`, `password`, `secret`, `token`, `authorization`, `cookie`, `apiKey`, `api_key`, `phone`, `ssn`, `address`) and inline patterns (`[REDACTED_EMAIL]`, `Bearer [REDACTED]`, `[REDACTED_JWT]`), truncates strings >`500` chars, and caps object recursion depth at `6`.
   - Created Jira recovery tasks and seeded demo issues carry `SELF_GENERATED_LABELS` (`['supplypulse-recovery', 'supplypulse-auto-generated']`), preventing trigger-queue-trigger feedback loops (`src/events/issueTrigger.ts`).
   - What-If simulation (`simulateWhatIf` and `delayDaysOverride` previews) is strictly read-only with zero mutations to Jira, Confluence, or KVS snapshots.

---

## 5. Authentication Boundary Matrix (`api.asUser` vs `api.asApp`)

| Execution Surface | Forge Auth Mode | Rationale & Enforced Boundary |
| --- | --- | --- |
| **Control Tower UI (`controlTowerResolver` — 19 endpoints)** | `api.asUser()` | Runs strictly under the interactive Jira user's OAuth session; enforces per-issue/project RBAC, Confluence space checks, and `asUser` Teamwork Graph permissions. |
| **Ripple Card Issue Panel (`rippleCardResolver` — 4 endpoints)** | `api.asUser()` | Enforces caller `BROWSE_PROJECTS` on the active Jira issue and Confluence/Jira permissions on 1-click war-room and recovery task creation. |
| **Rovo Agent Actions & `rovo:mcp` Tools (4 actions)** | `api.asUser()` | OAuth 2.0 user pass-through prevents privilege escalation from Rovo Chat or external MCP clients (`analyze-blast-radius`, `find-alternate-vendors`, `create-war-room-page`, `create-recovery-tasks`). `CREATE` actions require explicit user confirmation in `SKILL.md` and `McpToolContract`. |
| **Demo Scenario Seeder & Resetter** | `api.asUser()` | `seedDemoScenario` enforces project/space write access (`CREATE_ISSUES` / Confluence space access in live mode); `resetDemoScenario` restricts deletions strictly to manifest-tracked demo keys. |
| **Jira Issue Trigger (`onIssueEvent`) & Queue Consumer (`processBlastRadiusJob`)** | `api.asApp()` | Background Atlassian event delivery has no interactive user session. Execution is strictly read-only toward Jira REST (`mypermissions`-independent system read of disruption metadata + KVS snapshot recomputation), gated by `SELF_GENERATED_LABELS` loop prevention and SHA-256 `idem:*` locks. Never creates Jira issues or Confluence pages. |
