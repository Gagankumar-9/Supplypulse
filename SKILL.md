# SupplyPulse Agent & MCP Operating Guide

## 1. Overview & Grounding Rules

SupplyPulse is an Atlassian Forge supply-chain disruption and blast-radius engine connecting **Jira / Jira Service Management** disruption incidents -> **Confluence Bill-of-Materials (BOM) & Approved Vendor List (AVL)** pages -> **downstream Jira Epics**, quantified unit/revenue exposure, and cross-product mitigation actions.

### Strict Operating Invariants
- **Zero Hallucination / Grounded Outputs Only:** Never fabricate Jira issue keys, part numbers, supplier names, units at risk, USD revenue exposure, lead times, or vendor pricing. Always ground every metric, severity classification (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), and supplier recommendation in live responses returned by SupplyPulse tools.
- **Zero External Egress:** SupplyPulse declares no `permissions.external.fetch` egress scopes. All Jira, Confluence, Teamwork Graph, and KVS operations execute inside Atlassian Cloud.
- **Bounded MCP Context Payloads:** External MCP clients (`rovo:mcp`) receive responses with arrays capped at 20 items (`truncated` / `truncatedFields` flags in `mcpMeta`) while preserving aggregate KPI totals accurately.

---

## 2. Available MCP Tools (`rovo:mcp` / `rovo:agent`)

All four tools run under `api.asUser()` (zero-trust user pass-through) so the caller can only read and write Jira issues and Confluence spaces they are authorized to access.

| Tool Key | `actionVerb` | Required Inputs | Optional Inputs | Required RBAC Permissions |
| --- | --- | --- | --- | --- |
| `analyze-blast-radius` | `GET` (read-only) | `incidentKey` (string, e.g. `SUP-101`) | `delayDaysOverride` (integer `0..365`, read-only preview) | `BROWSE_PROJECTS` on target Jira issue |
| `find-alternate-vendors` | `GET` (read-only) | `partNumber` (string, e.g. `BOM-MCU-7740`) | `maxLeadTimeDays` (positive integer) | `BROWSE_PROJECTS` + Confluence AVL page read as user |
| `create-war-room-page` | `CREATE` (mutating) | `incidentKey` (string), `spaceKey` (string, e.g. `OPS`) | `title` (string, max 200 chars) | Jira `BROWSE_PROJECTS` + Confluence space read & page create as user |
| `create-recovery-tasks` | `CREATE` (mutating) | `incidentKey` (string) | `targetVendorKey` (string) | Jira `BROWSE_PROJECTS` + `CREATE_ISSUES` in target project |

---

## 3. Standard Operating Procedure (4-Step Disruption Triage Playbook)

Follow this sequence strictly when triaging any supply disruption incident:

1. **Step 1 — Quantify Blast Radius (`analyze-blast-radius`):**
   - Always call `analyze-blast-radius` first with `{ incidentKey }`.
   - Use `delayDaysOverride` when exploring hypothetical delay extensions without modifying stored live snapshots.
   - Report overall severity, composite risk score, critical-path units at risk, revenue at risk (USD), impacted BOM parts, and impacted Jira epics verbatim from `data.assessment`.

2. **Step 2 — Evaluate Alternate Suppliers (`find-alternate-vendors`):**
   - For the highest-exposure `partNumber` returned in Step 1, call `find-alternate-vendors` (optionally filtering with `maxLeadTimeDays`).
   - Compare expedited lead time, flat air/expedite freight cost (USD), unit cost premium (USD), daily capacity, qualification status (`APPROVED` / `CONDITIONAL` — `RESTRICTED` suppliers are excluded), and region.

3. **Step 3 — Present Findings & Require Explicit Human Confirmation Before Any Write:**
   - **MANDATORY CONFIRMATION GATE:** Never invoke `create-war-room-page` or `create-recovery-tasks` autonomously without explicit human confirmation.
   - Summarize the quantified exposure and recommended alternate vendor(s), then ask the user to confirm the target Confluence `spaceKey` (for war-room creation) and/or `targetVendorKey` (for Jira recovery tasks).

4. **Step 4 — Execute Approved Mitigation (`create-war-room-page` & `create-recovery-tasks`):**
   - Only after explicit approval, call `create-war-room-page` (`{ incidentKey, spaceKey, title? }`) to publish an XML-escaped Confluence Storage XHTML war-room page and attach a Jira remote link to the incident.
   - Call `create-recovery-tasks` (`{ incidentKey, targetVendorKey? }`) to create prioritized Jira recovery subtasks (hard-capped at **8 tasks per run**) linked to the incident and top impacted epics.
   - Every created task automatically receives the loop-prevention labels `supplypulse-recovery` and `supplypulse-auto-generated` so the async Jira trigger ignores self-generated tasks.

---

## 4. Error Handling & Security Guardrails

Every action executes inside Atlassian Forge using `api.asUser()` OAuth 2.0 user pass-through and logs outcomes (zero PII) to the immutable `mitigation-audit-log` Custom Entity.

- **`PERMISSION_DENIED` (HTTP 403):** Missing Forge actor/tenant context or the signed-in user lacks Jira (`BROWSE_PROJECTS`, `CREATE_ISSUES`) or Confluence space permissions. Inform the user which permission/resource is blocked and do not retry or attempt workarounds.
- **`VALIDATION_ERROR` (HTTP 400):** Malformed `incidentKey`, invalid `spaceKey`, out-of-range integer (`delayDaysOverride` outside `0..365`), or unexpected payload keys. Correct the arguments cleanly and re-prompt if needed.
- **`NOT_FOUND` (HTTP 404):** Incident key, Confluence space, or requested qualified `targetVendorKey` was not found. Confirm the exact key with the user.
- **`RATE_LIMITED` (HTTP 429) / `UPSTREAM_UNAVAILABLE` (HTTP 503):** SupplyPulse automatically retries transient upstream failures within bounded `Retry-After` budgets and degrades Teamwork Graph queries to Jira/Confluence REST fallback. If still exhausted (`retryable: true`), report the `correlationId` and advise retrying shortly.

---

## 5. Ready-to-Use Demo Prompts

Paste any of the prompts below into **Rovo Chat**, **Claude Desktop**, **Cursor**, or **VS Code Copilot** connected to `SupplyPulse MCP`:

1. **Incident Blast-Radius Triage:**
   > Analyze the blast radius for Jira incident `SUP-101`. Break down impacted BOM parts, affected Jira epics, critical-path units at risk, USD revenue exposure, and overall severity.

2. **What-If Delay & Vendor Tradeoff Lookup:**
   > Run a 14-day what-if blast-radius preview for `SUP-101` (`delayDaysOverride: 14`), then find qualified alternate vendors for the top impacted BOM part with a lead time under 10 days.

3. **Executive War-Room Provisioning (With Confirmation):**
   > Review `SUP-101` blast radius and top alternate vendors, propose creating a Confluence war-room page in space `OPS`, and wait for my confirmation before calling `create-war-room-page`.

4. **End-to-End Mitigation Plan Execution:**
   > Once confirmed, create the Confluence war-room page in space `OPS` and generate prioritized Jira recovery tasks for `SUP-101` using the fastest qualified alternate vendor.
