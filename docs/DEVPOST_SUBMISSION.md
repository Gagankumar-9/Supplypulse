# SupplyPulse — Codegeist / Devpost Submission Copy

Ready-to-paste submission package for **Codegeist 2026**. Every architectural count, metric, and security invariant below is verified directly against `manifest.yml`, `src/`, `static/`, and automated Vitest suites.

---

## Project Metadata

- **Project Name:** SupplyPulse
- **Tagline (132 / 140 chars):** Quantify supplier disruption blast radius across Jira and Confluence, simulate alternate vendor ROI, and launch zero-trust recovery.
- **Built With Tags:** `atlassian-forge`, `jira-cloud`, `confluence-cloud`, `atlassian-rovo`, `model-context-protocol`, `teamwork-graph`, `typescript`, `react`, `vite`, `vitest`, `zod`

---

## Inspiration

Hardware, electric-mobility, and industrial manufacturing organizations manage supplier delays in Jira or Jira Service Management while storing Bill-of-Materials (BOM) allocations and Approved Vendor Lists (AVLs) inside Confluence pages and running production schedules across downstream Jira Epics. When a Tier-1 battery pack or microcontroller shipment slips at customs, incident responders often lack an immediate answer to two board-level questions:

1. **Which downstream factory lines will actually stall — and what is the true daily margin at risk without double-counting shared lines?**
2. **Which pre-qualified alternate vendor delivers net-positive ROI once air-freight premiums and partial daily capacity constraints are factored in?**

SupplyPulse was built to answer both questions in under 10 seconds directly inside Atlassian Cloud — without moving a single byte of customer operational data to an external backend.

---

## What It Does

SupplyPulse embeds an end-to-end supply-chain risk control tower across **Jira Software**, **Jira Service Management**, **Confluence Cloud**, **Atlassian Rovo**, and **Atlassian Rovo MCP (`rovo:mcp`)**:

1. **Control Tower (`jira:projectPage`, 19 Resolver Endpoints):**
   - **Overview & Risk Queue:** KPI deck, severity-ranked incident table, `Cmd+K` / `Ctrl+K` Command Palette, and a **1-Click VoltDrive Demo Seeder & Safe Resetter**.
   - **Neon Telemetry Blast-Radius Graph + Slide-Over Detail Drawer:** Layered inline SVG DAG (`INCIDENT` -> `SUPPLIER` -> `PART` -> `BOM_DOC` -> `EPIC` -> `OWNER`) that highlights causal paths on node selection, displays filtered qualified alternate vendors (`RESTRICTED` excluded by default), and launches 2-step confirmed **Create Confluence War-Room Page** and **Create Jira Recovery Tasks** actions.
   - **What-If Delay & Partial-Capacity ROI Simulator:** Interactive delay slider (`0–365` days), expedited freight toggle, side-by-side vendor comparison with `capacityUnitsPerDay` coverage modeling (`VND-PANASONIC-JP` vs partial-capacity `VND-LG-KR`), break-even delay horizon detection, pure-SVG 4-bar ROI chart, and click-to-jump Severity Heatmap (`2..16` days).
   - **Audit & Health Console:** Live Teamwork Graph Circuit Breaker gauge, async queue funnel telemetry, Dead-Letter Queue (DLQ) manual replay/batch/dismiss console (`dlq-demo-voltdrive-001`), formula-safe CSV export of the immutable `mitigation-audit-log`, and secret-free `SupplyPulse MCP` registry setup.
2. **Embedded Jira Issue Panel (`jira:issuePanel`, 4 Resolver Endpoints):**
   - Automatically detects each ticket's supply-chain role (`INCIDENT`, `EPIC`, `SUPPLIER`, or `UNMAPPED`), summarizes critical-path exposure, exposes 1-click 2-step mitigation buttons, and surfaces collapsible ticket-level audit history.
3. **Atlassian Rovo Agent (`supplypulse-agent`) & Rovo MCP Server (`supplypulse-mcp`):**
   - Exposes 4 typed `api.asUser()` actions (`analyze-blast-radius`, `find-alternate-vendors`, `create-war-room-page`, `create-recovery-tasks`) governed by the read-first `SKILL.md` operational playbook.

---

## How We Built It

- **Forge Runtime & Manifest:** Native Atlassian Forge (`nodejs26.x`, `512` MB, `arm64`, `app.rovo.tag: supplypulse`), exporting all `8` handlers from `src/index.ts` across `2` Custom UI modules, `4` Rovo/MCP actions, `1` Jira issue trigger (`avi:jira:created:issue`, `avi:jira:updated:issue`), and `1` async queue consumer (`blast-radius-queue`).
- **Backend Core (`41` TypeScript modules in `src/`):** Strict Zod schemas (`src/schemas/`), `@forge/kvs` typed repositories for all `4` Custom Entities (`bom-dependencies`, `blast-radius-snapshots`, `mitigation-audit-log`, `dlq-jobs`), PII-free structured logger, `429 Retry-After` bounded backoff client, parameterized Teamwork Graph `customQuery` (`supplypulse-incident-lineage-v1`) + automatic Jira/Confluence REST fallback, critical-path financial & What-If ROI engines, SHA-256 idempotency locking (`idem:<sha256>`), DLQ recovery manager, and deterministic demo seeder.
- **Custom UI Engineering (`static/control-tower` & `static/ripple-card`):** React 18 + Vite 6 + TypeScript with `base: './'`, zero external charting/graph libraries, zero external fonts or CDNs, Atlassian dark/light design tokens alongside Neon Telemetry SVG glow filters, and chunk splitting keeping every production bundle well below `145 kB` (`react-vendor` `142.36 kB` max).
- **Automated Verification Harness:** Stateful in-memory Forge platform harness (`tests/helpers/forgeHarness.ts`) simulating `@forge/kvs` entity indexes and `FAIL_IF_EXISTS` key policies, `@forge/events` queues, Jira permissions/issues/links, Confluence pages, and Teamwork Graph failure modes.

---

## Challenges We Ran Into

1. **Preventing Multi-Part Financial Double-Counting:** If both `BOM-BAT-72V` (`SUP-101`) and `BOM-MCU-7740` (`SUP-102`) impact assembly line `SUP-401`, naively summing per-part losses exaggerates factory downtime. We engineered critical-path deduplication inside `src/engine/blastRadiusCalculator.ts` to take `Math.max` per stalled assembly epic before aggregating line-level units and USD margin exposure.
2. **Zero-Crash Teamwork Graph Degradation Without Weakening Auth:** Newly created Jira sandbox sites do not always have Teamwork Graph indexes populated immediately. We built a 3-state `CircuitBreaker` (`CLOSED` -> `OPEN` -> `HALF_OPEN`, cooldown `30,000` ms) that routes transient `5xx`/unindexed graph gaps into `restFallback.ts` while configuring `shouldTrip` to return `false` on `PermissionDeniedError` (HTTP `401`/`403`) so unauthorized callers fail closed immediately and never trigger fallback data paths.
3. **Eliminating Event-Driven Webhook Infinite Loops:** When `createRecoveryTasks` generates new Jira subtasks, Forge's `avi:jira:created:issue` trigger fires on those tasks. We resolved this deterministically by tagging auto-generated recovery tasks with `SELF_GENERATED_LABELS` (`['supplypulse-recovery', 'supplypulse-auto-generated']`), filtering them cleanly in `evaluateIssueEvent`, and backing queue claims with SHA-256 `idem:*` locks (`keyPolicy: 'FAIL_IF_EXISTS'`).
4. **Closing a Cross-Project IDOR Vector Caught by E2E Tests:** During full-stack testing in `tests/e2e.lifecycle.test.ts`, probing `listAuditLogs({ targetAri: 'jira:issue:SEC-777' })` revealed that ARI query filters needed explicit per-target authorization binding. We implemented `parseTargetAriAuthzBinding` in `src/resolvers/shared.ts` to validate strict `jira:issue:<KEY>` / `jira:project:<KEY>` syntax and enforce `BROWSE_PROJECTS` directly against the queried target.
5. **Preserving Strict Forge CSP While Keeping Local Previews Fast:** To enable rapid local UI inspection on `localhost:5173`/`5174` without shipping fixture data to Jira Cloud production users or triggering Vite chunk bloat, we isolated `localPreviewAdapter.ts` behind a dynamic `import('./localPreviewAdapter')` (`31.15 kB` lazy chunk) gated by top-level localhost checks and replaced external icon references with bundled `resource:ripple-card-ui;supplypulse-icon.svg`.

---

## Accomplishments We're Proud Of

- **Zero External Egress ("Runs on Atlassian"):** `0` `permissions.external.fetch` domains, `0` `https://` URLs in `manifest.yml`, `9/9` machine-verified OAuth scopes, and bundled SVG/CSS assets.
- **Full End-to-End Parity:** `19/19` Control Tower and `4/4` Ripple Card UI-to-backend resolver endpoints verified alongside `4/4` Rovo & MCP action keys (`manifest.yml` <-> `src/index.ts` <-> `mcpMetadata.ts` <-> `SKILL.md` <-> docs).
- **High-Confidence Automated Quality Gates:** `85+` automated Vitest tests (19 suites including 6 end-to-end stateful lifecycle scenarios), strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), `0` errors/warnings from `@forge/lint` (client-side mode), and clean single-command `npm run verify:all` execution.

---

## What We Learned & What's Next

- **What We Learned:** Building enterprise AI workflows on Forge requires treating LLM tools, UI query filters, and async event triggers as untrusted boundaries equally — combining `api.asUser()` user pass-through, strict Zod `.strict()` schemas, parameterized GraphQL queries, XML escaping, and immutable audit logging from day one.
- **What's Next:**
  - Multi-tier Tier-2 and Tier-3 sub-assembly BOM graph recursion beyond direct 1-hop dependencies.
  - Scheduled Forge cron executive risk digests and threshold alerts in Confluence.
  - Optional enterprise Forge Remote ERP webhook connectors for customers opting into live SAP/NetSuite inventory sync.

---

## 60-Second Judge Testing Guide (VoltDrive EV Scenario)

1. Open **SupplyPulse Control Tower** -> click **Seed Demo** (`KVS_ONLY` or `LIVE_JIRA_AND_KVS`).
2. Review the 3 seeded incidents totaling **$681,600** across snapshots:
   - `SUP-101` (`CRITICAL`): **72V Lithium-Ion Cell Pack** (`BOM-BAT-72V`, 11-day delay, `2,035` units, `$415,800`)
   - `SUP-102` (`HIGH`): **ARM Cortex-M7 Motor Controller IC** (`BOM-MCU-7740`, 6-day delay, `1,260` units, `$203,400`)
   - `SUP-103` (`MEDIUM`): **CNC 6061 Aluminum Chassis Extrusion** (`BOM-CHS-6061`, 4-day delay, `260` units, `$62,400`)
3. Open **Blast-Radius Graph** on `SUP-101`, click `BOM-BAT-72V`, and open the **Slide-Over Detail Drawer** (confirm `VND-UNQUAL-XX` `RESTRICTED` vendor is excluded by default).
4. Open **What-If Simulator** -> adjust delay slider, toggle expedite freight, and compare `VND-PANASONIC-JP` vs partial-capacity `VND-LG-KR` (`140`/day).
5. Open Jira issue `SUP-101` for the **Ripple Card** issue panel, check **Audit & Health** to replay/dismiss `dlq-demo-voltdrive-001` (`DEGRADED` -> `HEALTHY`) and download formula-safe CSV audit logs, or prompt **Rovo** / **MCP** using `SKILL.md`.
6. Click **Reset Demo** to remove VoltDrive test records safely while keeping the immutable `mitigation-audit-log` intact.
