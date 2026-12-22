# SupplyPulse — System Trust & Resilience Architecture

This document details the runtime architecture, failure-mode degradation strategy, and performance/resource discipline of **SupplyPulse** across all Atlassian Forge compute, storage, UI, event, Rovo, and MCP surfaces.

---

## 1. End-to-End Architecture Overview

SupplyPulse exports **8 Forge runtime handlers** from `src/index.ts`, wiring two Custom UIs (`19` Control Tower endpoints + `4` Ripple Card endpoints), `4` Rovo Agent / `rovo:mcp` actions, and an asynchronous Jira event pipeline over `@forge/kvs`:

```text
+---------------------------------------------------------------------------------------------------+
|                                   ATLASSIAN CLOUD BOUNDARY (ZERO EGRESS)                          |
|                                                                                                   |
|  [Jira Project Page]               [Jira Issue Panel]             [Rovo Chat / Atlassian MCP]     |
|  Control Tower Custom UI           Ripple Card Custom UI          supplypulse-agent / rovo:mcp    |
|  (static/control-tower)            (static/ripple-card)           4 Action Verbs (GET / CREATE)   |
|  19 Resolver Endpoints             4 Resolver Endpoints           api.asUser() Pass-Through       |
|           |                                 |                                |                    |
|           +----------------+----------------+--------------------------------+                    |
|                            v                                                                      |
|           +--------------------------------------------------------------------+                  |
|           |   Zero-Trust Router & Action Boundary (src/resolvers, src/actions)  |                  |
|           |   - Signed context (accountId, cloudId)   - Strict Zod validation  |                  |
|           |   - Per-target RBAC & IDOR (parseTargetAriAuthzBinding)            |                  |
|           |   - PII-free JSON logger & bounded telemetry ring buffer (100)     |                  |
|           +---------------------------------+----------------------------------+                  |
|                                             |                                                     |
|     +---------------------------------------+----------------------------------------+            |
|     v                                                                                v            |
|  +------------------------------------------+   +---------------------------------------------+   |
|  | Resilient Graph Service (src/graph)      |   | Deterministic Engines & Actions (src/engine)|   |
|  | 1. Tenant+Actor ScopedTtlCache (60s/200) |   | - BlastRadiusCalculator (critical-path math)|   |
|  | 2. TWG customQuery (parameterized GQL)   |   | - WhatIfSimulator (read-only ROI & break-   |   |
|  | 3. 3-State CircuitBreaker (3 fail / 30s) |   |   even delay modeling, zero side effects)   |   |
|  |    * 401/403 NEVER trips or falls back   |   | - ReDoS-free Confluence AVL Parser          |   |
|  | 4. Jira + Confluence REST Fallback       |   | - XML-escaped War Room XHTML Builder        |   |
|  +--------------------+---------------------+   | - Jira Recovery Task Creator (<=8 + labels) |   |
|                       |                         +----------------------+----------------------+   |
|                       +------------------------+-----------------------+                          |
|                                                |                                                  |
|  +---------------------------------------------+-----------------------------------------------+  |
|  | Event-Driven Async Pipeline (src/events, api.asApp() scoped)                                |  |
|  | Jira Triggers (created/updated) -> Loop Guard (SELF_GENERATED_LABELS) -> SHA-256 idem:*     |  |
|  | -> @forge/events (blast-radius-queue) -> processBlastRadiusJob -> max 3 retries             |  |
|  | -> DlqManager (getDlqHealthSummary, retryDlqJob, retryDlqBatch, dismissDlqJob)              |  |
|  +---------------------------------------------+-----------------------------------------------+  |
|                                                |                                                  |
|                                                v                                                  |
|  +---------------------------------------------------------------------------------------------+  |
|  | Atlassian Forge KVS (@forge/kvs) & Atlassian Product APIs                                   |  |
|  | Entities: bom-dependencies | blast-radius-snapshots | mitigation-audit-log | dlq-jobs    |  |
|  | Auxiliary Keys: idem:<sha256> | avl:<part>:catalog | demo-seed-manifest:<cloudId>          |  |
|  | APIs: Jira REST v3 | Confluence REST v2 | Teamwork Graph customQuery (with 429 Retry-After)|  |
|  +---------------------------------------------------------------------------------------------+  |
+---------------------------------------------------------------------------------------------------+
```

### Handler Export Parity (`src/index.ts` & `manifest.yml`)

| Forge Function Key | Exported Symbol (`src/index.ts`) | Forge Module Type | Auth Model |
| --- | --- | --- | --- |
| `control-tower-resolver` | `index.controlTowerResolver` | `jira:projectPage` resolver (`19` endpoints) | `api.asUser()` |
| `ripple-card-resolver` | `index.rippleCardResolver` | `jira:issuePanel` resolver (`4` endpoints) | `api.asUser()` |
| `analyze-blast-radius-fn` | `index.analyzeBlastRadius` | `action` (`GET`, Rovo Agent & MCP) | `api.asUser()` |
| `find-alt-vendors-fn` | `index.findAlternateVendors` | `action` (`GET`, Rovo Agent & MCP) | `api.asUser()` |
| `create-war-room-page-fn` | `index.createWarRoomPage` | `action` (`CREATE`, Rovo Agent & MCP) | `api.asUser()` |
| `create-recovery-fn` | `index.createRecoveryTasks` | `action` (`CREATE`, Rovo Agent & MCP) | `api.asUser()` |
| `on-issue-event` | `index.onIssueEvent` | `trigger` (`avi:jira:created:issue`, `avi:jira:updated:issue`) | `api.asApp()` |
| `blast-radius-job-fn` | `index.processBlastRadiusJob` | `consumer` (`blast-radius-queue`) | `api.asApp()` |

---

## 2. Failure-Mode & Graceful Degradation Matrix

| Failure Condition | Implemented Detection & Recovery Mechanism | User / System Impact | Security Guarantee |
| --- | --- | --- | --- |
| **Teamwork Graph Unavailable or Returns `5xx` / Empty Lineage** | `withRetry` retries transient upstream failures (`maxAttempts: 3`). After `3` consecutive tripping failures, `CircuitBreaker` transitions `CLOSED` -> `OPEN` for `30,000` ms cooldown, then `HALF_OPEN` probe. Traffic seamlessly falls back to `restFallback.ts` (`dataSource: 'REST_FALLBACK'` or `'KVS_HYBRID'`). | Blast-radius graphs and KPI calculations remain fully operational with a transparent `degradedReason` badge. | No fallback without explicit graph/rest KVS provenance; scoped cache remains tenant+actor isolated. |
| **Unauthorized User (`401` / `403` / Missing RBAC)** | Pre-flight `assertJiraPermissions` / `assertConfluenceSpaceAccess` / `parseTargetAriAuthzBinding` or upstream `403` produces `PermissionDeniedError`. `CircuitBreaker.shouldTrip` returns `false` on `PermissionDeniedError` and `ValidationError`. | Request fails closed cleanly with structured `{ ok: false, error: { code: 'PERMISSION_DENIED' } }`. | **Never** trips the circuit breaker, **never** falls back to another cache/app scope, and logs `DENIED` audit entry. |
| **Atlassian API `429 Too Many Requests`** | `parseRetryAfterHeaderMs` (`atlassianClient.ts`) parses numeric seconds or HTTP-date headers; `withRetry` sleeps up to remaining wait budget (`maxTotalWaitMs: 7_000`, `maxDelayMs: 3_000`, full-jitter exponential backoff from `300` ms). Fails fast if `retryAfterMs > remainingBudgetMs`. | Absorbs transient rate spikes without blocking Forge execution limits. | Bounded wall-clock wait guarantees Forge timeout compliance and returns `retryAfterMs` safely if exhausted. |
| **Async Queue Job Exhausts Retries or Hits Non-Retryable Error** | After `MAX_QUEUE_RETRIES` (`3`) or non-retryable failure (`src/events/queueConsumer.ts`), releases the `idem:*` lock, writes a `DlqJob` to `dlq-jobs`, appends `FAILED` to `mitigation-audit-log`, and increments telemetry. Admins inspect via `getHealthTelemetry` (`DEGRADED` if `dlqDepth > 0`; `CRITICAL` if `dlqDepth >= 10`) and recover via `retryDlqJob`, `retryDlqBatch`, or `dismissDlqJob`. | Zero silent data loss; health badge warns operators immediately and supports 2-step confirmed replay (`maxBatch: 10`, max `10` manual retries). | `retryDlqJob` / `dismissDlqJob` verify caller `BROWSE_PROJECTS` + `EDIT_ISSUES` on each job's `incidentKey`; `retryDlqBatch` isolates denied jobs individually. |
| **Duplicate Forge Event / Queue Delivery** | `computeEventIdempotencyKey` hashes canonical `(cloudId, incidentKey, eventType, summary, status, labels, partHints, delayDaysHint, issueUpdatedAt)` into SHA-256; `claimIdempotencyKey` performs atomic `kvs.set(..., { keyPolicy: 'FAIL_IF_EXISTS' })`. | Duplicate deliveries within 24h return `DUPLICATE_SKIPPED` with zero duplicate snapshot writes or redundant Jira calls. | Expired `IN_PROGRESS` locks (>300s) recover automatically to prevent worker crash deadlocks. |
| **Self-Triggered Jira Webhook Recursion** | `evaluateIssueEvent` (`src/events/issueTrigger.ts`) rejects issues created/updated with `SELF_GENERATED_LABELS` (`['supplypulse-recovery', 'supplypulse-auto-generated']`) unless disruption indicators dictate evaluation. | Recovery tasks generated by `createRecoveryTasks` do not re-trigger cascading queue jobs. | Eliminates self-amplifying Jira webhook/event storms. |
| **Malformed LLM / External MCP Payload** | `runSafeAction` (`src/actions/actionContext.ts`) validates inputs with strict Zod schemas; `boundMcpPayload` caps arrays at `20` items and summaries at `1200` chars (`truncated` / `truncatedFields` metadata). | Action fails safely with `VALIDATION_ERROR` and human-readable remediation without crashing Rovo/MCP clients. | Strict schema enforcement blocks unexpected fields, invalid `JiraKey` formats, and oversized inputs. |

---

## 3. Performance, Bundle & Resource Discipline

### 3.1 Forge Function Compute Profile
- **Runtime:** `nodejs26.x`, **`512` MB** memory, **`arm64`** (`manifest.yml`).
- **Warm-Container Bounded Memory:**
  - Control Tower telemetry ring buffer capped at **100** recent calls (`10` recent error entries) in `src/resolvers/telemetry.ts`.
  - Async pipeline event ring buffer capped at **50** recent events in `src/events/pipelineMetrics.ts`.
  - Graph `ScopedTtlCache` capped at **200** entries (`60,000` ms default TTL) with oldest-entry eviction on overflow (`src/graph/cache.ts`).
  - Write caps enforced in code: `MAX_RECOVERY_TASKS_PER_RUN = 8`, `MAX_DLQ_BATCH_SIZE = 10`, `MAX_WAR_ROOM_TITLE_LENGTH = 200`, `MAX_AVL_BODY_CHARS = 200,000`, `MAX_MCP_ARRAY_ITEMS = 20`.

### 3.2 Production Custom UI Bundle Sizes (Verified Vite Build)
Both UI packages split `react-vendor` (`react`, `react-dom`) and `forge-bridge` (`@forge/bridge`) via Vite `manualChunks` with zero chunks exceeding Vite's 500 kB warning limit:

- **`static/control-tower/dist`:**
  - `react-vendor`: `142.36 kB`
  - Main Control Tower bundle: `130.66 kB`
  - `forge-bridge`: `70.46 kB`
  - Stylesheet (`controlTower` + tokens): `36.77 kB`
  - `localPreviewAdapter` (dynamic lazy chunk loaded **only** on top-level `localhost` / `127.0.0.1` preview, never downloaded in Jira Cloud): `31.15 kB`
  - Entry chunk / HTML: `30.05 kB` JS + `0.58 kB` HTML
- **`static/ripple-card/dist`:**
  - `react-vendor`: `142.36 kB`
  - `forge-bridge`: `70.45 kB`
  - Shared/main chunks: `28.19 kB` + `30.05 kB`
  - Stylesheet (`rippleCard` + tokens): `15.17 kB` + `0.58 kB` HTML

---

## 4. Automated Verification & Release Gate

Every release of SupplyPulse is verified through automated, deterministic gates wired in `package.json`:

1. `npm run typecheck` — Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals`, `noUnusedParameters`) across backend, tests, Control Tower UI, and Ripple Card UI.
2. `npm test` — Full Vitest unit, security, geometry/UI model, Marketplace pack parity, and stateful Forge E2E lifecycle suite (`tests/e2e.lifecycle.test.ts`).
3. `npm run build:ui` — Vite production builds for both `static/control-tower` and `static/ripple-card` verifying zero 500 kB chunk warnings.
4. `npm run preflight` — Automated security, CSP, zero-egress, secret/CDN hygiene, and release-documentation check (`scripts/preflight.mjs`).
5. `npm run verify:marketplace` — Automated 1:1 scope, Custom Entity, Rovo/MCP action, tagline length, and zero-placeholder verification (`scripts/verify-marketplace-pack.mjs`).
6. `forge lint` — Official Atlassian Forge manifest and resource linter.
