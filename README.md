# SupplyPulse

> **Quantify supplier disruption blast radius across Jira and Confluence, simulate alternate vendor ROI, and launch zero-trust recovery.**

**Atlassian Forge Native · Runs on Atlassian · Zero External Egress · Jira + Confluence + Rovo + MCP**

---

## Live Forge Deployment & Submission Links

Follow [docs/DEPLOYMENT_RUNBOOK.md](docs/DEPLOYMENT_RUNBOOK.md) for live Atlassian Forge registration and installation (`forge register` -> `forge deploy` -> `forge install` -> `node scripts/preflight.mjs --strict-deploy`).

- **Atlassian Forge Installation Link (Jira + Confluence):** [Install SupplyPulse on Atlassian](https://developer.atlassian.com/console/install/1fcb3382-f960-4d50-b49d-fd8557b061fe?signature=AYABeCgrynODGB3RajXumjAIJuQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBbQzG9DF%2F3Ya3AX7mdMYLAQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNidTCPqmDly%2FKf8QQIBEIA7A8HYzGWNo91AIL%2B6yNKQDmEn39e%2FM2L0OBOLfvjBq3eAK0RErNtusGMy%2BtkGfcOEavQ8yK2M8zw%2BU%2FcAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGHaswS6aFuT9yX9AL%2BbFxjAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMJAJ%2FBH9UhwCGPf6bAgEQgDue9VNCLKZz0pMVSaGyMy4LCyejgbcY8tufPNSrm%2B0lAN6yIYImWrKMLePvJ60g1ykAiuywHwoFx4ZYFgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAaCjmsJo3lc7rjMQXiwwTL4AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyN5vgskpvQtGs8SrQCARCAO6GtNKRUo5MMuNGcSc720pbh0%2Bj1ANeb7w2e8XOIZ74vzscOI%2BXH%2F2xwYtCqblvLPmbCp96Mw9vc8E8UAgAAAAAMAAAQAAAAAAAAAAAAAAAAABgu%2FZAnplBu%2FQ%2F5RMLYGKH%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJUMe8lZ4ox7BkCdeG0%2B11SkJ6FvRTXU%2B5HlIK5uU8K1lcjqb7tXYNZIFdzvnVHGoG%2BF3MpTq2GoQt3%2BEbFTCcFt3c%3D&product=confluence&product=jira)
- **3-Minute Demo Video URL:** [https://youtu.be/bKxUNV1kUzY](https://youtu.be/bKxUNV1kUzY)
- **GitHub Repository URL:** [https://github.com/Gagankumar-9/Supplypulse](https://github.com/Gagankumar-9/Supplypulse)
- **Atlassian Rovo MCP Server Endpoint Pattern:** `https://mcp.atlassian.com/forge/<app-uuid>` (Live: `https://mcp.atlassian.com/forge/1fcb3382-f960-4d50-b49d-fd8557b061fe`)

---

## The Problem & Solution

When an upstream battery shipment stalls at port or a foundry places wafers on hold, the signal usually sits inside a Jira or Jira Service Management ticket disconnected from Confluence Bill-of-Materials (BOM) specs and factory assembly Epics. Engineering and procurement teams spend critical hours assembling spreadsheets manually while factory lines lose tens of thousands of dollars per day.

**SupplyPulse** eliminates that blind spot directly inside Atlassian Cloud:

- **Critical-Path Financial & Unit Exposure:** Traverses disruption incidents -> BOM components -> Confluence AVL specs -> downstream factory Epics using critical-path deduplication so concurrent stalls on the same line are never double-counted.
- **Neon Telemetry Blast-Radius Graph:** Renders a zoomable, CSP-safe inline SVG dependency DAG (`INCIDENT` -> `SUPPLIER` -> `PART` -> `BOM_DOC` -> `EPIC` -> `OWNER`) with animated causal path highlighting and a Slide-Over Detail Drawer.
- **Zero-Side-Effect What-If ROI Simulator:** Adjusts hypothetical delay horizons (`0–365` days), toggles expedited freight, models partial-capacity supplier coverage (`VND-LG-KR` vs `VND-PANASONIC-JP`), calculates break-even delays, and renders a pure-SVG ROI comparison chart and Severity Heatmap.
- **2-Step Confirmed Mitigation & Rovo/MCP Execution:** Creates XML-escaped Confluence Storage XHTML war-room pages (with Jira remote links) and loop-safe Jira recovery tasks (capped at `8` per run) across UI drawers, Ripple Card panels, **Atlassian Rovo Agent**, and **Atlassian Rovo MCP (`supplypulse-mcp`)**.

---

## Architecture Snapshot

```text
  Jira Project Page (Control Tower)   Jira Issue Panel (Ripple Card)   Rovo Agent & rovo:mcp
       19 Resolver Endpoints                4 Resolver Endpoints         4 Actions (GET / CREATE)
                 |                                   |                              |
                 +-------------------+---------------+------------------------------+
                                     v
           Zero-Trust Boundary (api.asUser() · Signed Context · Zod · RBAC + IDOR Guards)
                                     |
          +--------------------------+--------------------------+
          v                                                     v
   Graph Service (src/graph)                           Deterministic Engines (src/engine)
- Tenant+Actor ScopedTtlCache (60s / 200)           - Critical-Path Blast-Radius Math
- Teamwork Graph parameterized customQuery          - Read-Only What-If & Partial-Capacity ROI
- 3-State Circuit Breaker (403 fails closed)        - ReDoS-free Confluence AVL Parser
- Automatic Jira + Confluence REST Fallback         - XML-Escaped War Room & Recovery Tasks
          |                                                     |
          +--------------------------+--------------------------+
                                     v
             Async Ingestion & Self-Healing (src/events, api.asApp() scoped)
             Jira Issue Triggers -> SELF_GENERATED_LABELS Loop Guard -> SHA-256 idem:*
             -> @forge/events (blast-radius-queue) -> DLQ Manager & Unified Health Engine
                                     |
                                     v
       Atlassian Forge @forge/kvs (4 Custom Entities · 9 OAuth Scopes · 0 External Domains)
       bom-dependencies | blast-radius-snapshots | mitigation-audit-log | dlq-jobs
```

---

## Key Capabilities

| Surface / Capability | Key Highlights | Runtime Auth & Limits |
| --- | --- | --- |
| **Control Tower** (`jira:projectPage`) | 4 workspace tabs: Executive Overview + KPI Deck (`Cmd+K` palette), Neon Telemetry SVG Blast-Radius Graph + Detail Drawer, What-If ROI Simulator + Heatmap, Audit & Health (`dlq-demo-voltdrive-001` replay/dismiss + CSV export + MCP setup). | `api.asUser()`, `19` resolver endpoints, lazy preview adapter (`31.15 kB` localhost only) |
| **Embedded Ripple Card** (`jira:issuePanel`) | Auto-classifies ticket role (`INCIDENT`, `EPIC`, `SUPPLIER`, `UNMAPPED`), quantifies downstream units/USD exposure, runs 2-step War-Room & Recovery actions, and shows collapsible immutable audit logs. | `api.asUser()`, `4` resolver endpoints, max UI chunk `142.36 kB` |
| **Rovo Agent & MCP** (`rovo:agent`, `rovo:mcp`) | Exposes `analyze-blast-radius`, `find-alternate-vendors`, `create-war-room-page`, and `create-recovery-tasks` (`app.rovo.tag: supplypulse`), governed by the read-first `SKILL.md` triage playbook. | `api.asUser()`, arrays capped at `20` items (`mcpMeta`), explicit write confirmation |
| **1-Click VoltDrive Demo** (`src/seeder`) | Seeds `"VoltDrive Mobility — Q4 EV Fleet Disruption"` (`SUP-101` `$415,800`, `SUP-102` `$203,400`, `SUP-103` `$62,400`, combined `$681,600`, plus `dlq-demo-voltdrive-001`) in `KVS_ONLY` or `LIVE_JIRA_AND_KVS` mode, with manifest-scoped safe reset. | `api.asUser()` project/space RBAC check, preserves `mitigation-audit-log` |
| **Zero-Trust Security** (`src/security`) | Signed server `req.context` auth, per-target RBAC & `parseTargetAriAuthzBinding` IDOR checks, `429 Retry-After` backoff, PII-redacted JSON logging, append-only audit log, formula-safe CSV export. | `9` manifest scopes, `0` `permissions.external.fetch` domains, `0` external URLs |

---

## Local Development & Verification Commands

Install root and Custom UI workspace dependencies:

```bash
npm install
npm --prefix static/control-tower install
npm --prefix static/ripple-card install
```

Run the master release verification gate (all 5 checks in sequence):

```bash
npm run verify:all
```

Individual verification & build scripts:

| Command | Scope |
| --- | --- |
| `npm run typecheck` | Strict TypeScript (`tsc --noEmit`) across backend (`41` modules), tests, Control Tower, and Ripple Card |
| `npm test` | Full Vitest suite covering engine math, security/IDOR, UI geometry, Marketplace parity, release readiness, and stateful E2E workflows |
| `npm run build:ui` | Vite production builds (`base: './'`, CSP-compliant inline SVG, `0` chunks `>= 500 kB`) |
| `npm run preflight` | Automated security, CSP, zero-egress, secret scan, UI bundle, and doc presence check |
| `npm run verify:marketplace` | Machine-verifies 1:1 parity across `manifest.yml`, `9` OAuth scopes, `4` KVS entities, `4` Rovo/MCP tools, tagline `<= 140` chars, and zero placeholders |

Standalone local Custom UI previews (outside Jira iframes, using the isolated VoltDrive preview adapter):

```bash
# Control Tower (http://localhost:5173)
npm --prefix static/control-tower run dev

# Embedded Ripple Card (http://localhost:5174)
npm --prefix static/ripple-card run dev -- --port 5174
```

---

## Documentation Index & License

- [SKILL.md](SKILL.md) — Rovo Agent & MCP 4-Step Disruption Triage Playbook
- [docs/DEPLOYMENT_RUNBOOK.md](docs/DEPLOYMENT_RUNBOOK.md) — Forge registration, deployment, and live verification steps
- [docs/SECURITY_AND_PRIVACY.md](docs/SECURITY_AND_PRIVACY.md) — "Runs on Atlassian" Trust Pack, OAuth scope table (`9/9`), KVS inventory (`4/4`), and zero-trust controls
- [docs/TRUST_ARCHITECTURE.md](docs/TRUST_ARCHITECTURE.md) — End-to-end architecture, failure-mode degradation matrix, and bundle budgets
- [docs/MARKETPLACE_LISTING.md](docs/MARKETPLACE_LISTING.md) — Marketplace listing copy, 60-second VoltDrive evaluator guide, and screenshot checklist
- [docs/DEVPOST_SUBMISSION.md](docs/DEVPOST_SUBMISSION.md) — Complete Codegeist / Devpost submission narrative and architecture write-up
- [docs/DEMO_VIDEO_SCRIPT.md](docs/DEMO_VIDEO_SCRIPT.md) — Strictly timed 3-minute (180-second) demo recording script and production sheet
- [LICENSE](LICENSE) — MIT License (2026)