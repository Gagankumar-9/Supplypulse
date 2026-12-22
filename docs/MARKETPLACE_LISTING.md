# SupplyPulse — Atlassian Marketplace Listing Copy & Evaluator Guide

**App Name:** SupplyPulse — AI Supply-Chain Blast Radius & Risk Control Tower

**Tagline:** Quantify supplier disruption blast radius across Jira and Confluence, simulate alternate vendor ROI, and launch zero-trust recovery.

*(Tagline character count: 132 characters — strictly within the 140-character Atlassian Marketplace limit.)*

---

## 1. Marketplace Descriptions

### Short Summary (Atlassian Marketplace Card)
Turn Jira supplier disruption alerts into quantified BOM blast-radius graphs, What-If vendor ROI models, and zero-trust Rovo/MCP mitigation plans — 100% inside Atlassian Forge with zero external egress.

### Full Marketplace Listing Description
When a critical component delays at port or hits a foundry hold, engineering, procurement, and Incident Management teams waste hours manually cross-referencing spreadsheets to answer two urgent questions: **Which assembly lines are about to stall, and what will it cost per day?**

**SupplyPulse** brings real-time supply-chain blast-radius intelligence directly inside **Jira Software**, **Jira Service Management**, **Confluence Cloud**, **Atlassian Rovo**, and **Atlassian Rovo MCP (`rovo:mcp`)**:

- **Cross-Product Lineage Without External Data Egress:** Connects Jira disruption tickets to Confluence Bill-of-Materials (BOM) and Approved Vendor List (AVL) pages and downstream factory Jira Epics using Teamwork Graph (`customQuery`) with automatic Jira/Confluence REST fallback and `@forge/kvs` persistence.
- **Critical-Path Financial & Unit Risk Engine:** Prevents double-counting when multiple parts stall the same assembly epic, delivering exact critical-path `unitsAtRisk`, `revenueAtRiskUsd`, weighted `0–100` composite risk scores, and deterministic severity tiers (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`).
- **Interactive Neon Telemetry Dependency Graph:** Visualizes causal disruption propagation across `INCIDENT` -> `SUPPLIER` -> `PART` -> `BOM_DOC` -> `EPIC` -> `OWNER` layers in pure CSP-safe inline SVG with animated blast-path highlighting and a Slide-Over Detail Drawer.
- **Zero-Side-Effect What-If Delay Simulator:** Adjust delay horizons, toggle expedited freight, model partial-capacity coverage (`capacityUnitsPerDay`), compute break-even delay thresholds, and inspect ranked alternate suppliers without touching live Jira or Confluence records.
- **Rovo Agent & `rovo:mcp` Actions (`api.asUser()`):** Invoke `analyze-blast-radius`, `find-alternate-vendors`, `create-war-room-page`, and `create-recovery-tasks` from Rovo Chat or MCP clients (`Claude Desktop`, `Cursor`, `VS Code Copilot`) with strict OAuth user pass-through, XML escaping, explicit confirmation on writes, and an immutable append-only audit log.

---

## 2. Top 5 Feature Highlight Cards

1. **Critical-Path Blast-Radius Math (Zero Double-Counting)**
   Calculates per-part and per-epic critical-path delays across concurrent stalls so executives see accurate `unitsAtRisk` and integer USD financial exposure alongside weighted risk breakdowns (`45%` financial, `25%` delay, `20%` epic fan-out, `10%` lead-time risk).
2. **Neon Telemetry SVG Blast-Radius Graph & Slide-Over Drawer**
   Click any node in the layered DAG to illuminate upstream triggers and downstream factory epics, inspect qualification-filtered alternate vendors (automatically excluding `RESTRICTED` suppliers by default), and review immutable audit history.
3. **Interactive What-If Delay Simulator & Severity Heatmap**
   Compare qualified alternate suppliers (`APPROVED`, `CONDITIONAL`) across standard vs. expedited lead time, flat expedite freight, unit cost premiums, partial daily capacity coverage, and break-even delay horizons (`2..16` days).
4. **Rovo Agent + Atlassian Rovo MCP Server (`rovo:mcp`)**
   Pre-configured `supplypulse-agent` and `supplypulse-mcp` endpoints expose bounded (`max 20` array items), schema-validated tools with a strict read-first triage playbook (`SKILL.md`) and 2-step user confirmation before writing Confluence war rooms or Jira recovery tasks.
5. **"Runs on Atlassian" Zero-Trust & Self-Healing Operations**
   Zero external egress (`0` external fetch permissions), signed Forge context authentication, RBAC + cross-project IDOR enforcement, `429 Retry-After` backoff, SHA-256 idempotent async queue processing, and an interactive Dead-Letter Queue (DLQ) replay console.

---

## 3. 60-Second Codegeist Judge & Evaluator Quick-Start Guide

Evaluate SupplyPulse immediately using the built-in **"VoltDrive Mobility — Q4 EV Fleet Disruption"** 1-click dataset:

1. **Launch & Seed (10 seconds):**
   - Open any Jira project sidebar -> **SupplyPulse Control Tower** (`jira:projectPage`).
   - Click **Seed Demo** (`KVS_ONLY` for instant sandbox data, or `LIVE_JIRA_AND_KVS` to also generate live Jira issues/epics and Confluence AVL pages).
   - The Executive Risk Board populates **3 multi-tier incidents** totaling **$681,600** across persisted blast-radius snapshots (`3,555` snapshot units at risk):
     - **`SUP-101` (`CRITICAL`, `$415,800` / `2,035` units):** *72V Lithium-Ion Cell Pack Shipment Delayed 11 Days* (`BOM-BAT-72V` -> `SUP-401`, `SUP-402`).
     - **`SUP-102` (`HIGH`, `$203,400` / `1,260` units):** *ARM Cortex-M7 Motor Controller IC Shortage* (`BOM-MCU-7740` -> `SUP-401`, `SUP-403`).
     - **`SUP-103` (`MEDIUM`, `$62,400` / `260` units):** *CNC 6061 Aluminum Chassis Extrusion Quality Hold* (`BOM-CHS-6061` -> `SUP-402`).
2. **Trace the Blast Graph & Drawer (15 seconds):**
   - Switch to **Blast-Radius Graph** on `SUP-101` and click `BOM-BAT-72V` to highlight causal edges in Neon Telemetry mode.
   - Inspect the **Slide-Over Detail Drawer** to view qualified alternate vendors (`VND-PANASONIC-JP`, partial-capacity `VND-LG-KR`, `VND-BYD-VN`) while `VND-UNQUAL-XX` (`RESTRICTED`) is filtered out by default.
3. **Run What-If Vendor ROI Simulation (15 seconds):**
   - Switch to **What-If Simulator**, adjust the delay slider or toggle **Expedited Freight**, and compare net savings, capacity coverage %, break-even delay days, and the pure-SVG ROI bar chart + severity heatmap.
   - Trigger **Create Recovery Tasks** (2-step confirmed; hard-capped at `8` tasks and tagged with loop-prevention labels).
4. **Inspect Issue Panel, DLQ Recovery & Rovo MCP (20 seconds):**
   - Open Jira issue `SUP-101` or epic `SUP-401` to inspect the compact **SupplyPulse Blast Radius** issue panel (`jira:issuePanel`).
   - Open **Audit & Health** in Control Tower to replay or dismiss sample DLQ job `dlq-demo-voltdrive-001`, export a formula-safe CSV from `mitigation-audit-log`, and copy the secret-free `SupplyPulse MCP` config snippet (with prompts from [SKILL.md](../SKILL.md)).
   - Click **Reset Demo** whenever ready to remove all VoltDrive seed records cleanly while leaving production data and audit logs intact.

---

## 4. Rovo Agent & MCP Tools Reference (`rovo:agent` + `rovo:mcp`)

| Action Key (`manifest.yml`) | Verb | Purpose | Requires Confirmation |
| --- | --- | --- | --- |
| `analyze-blast-radius` | `GET` | Compute downstream BOM dependencies, impacted epics, units at risk, and USD exposure for an incident (`incidentKey`, optional `delayDaysOverride`). | No (Read-Only) |
| `find-alternate-vendors` | `GET` | Search qualified alternate suppliers and lead-time/margin tradeoffs for a BOM part (`partNumber`, optional `maxLeadTimeDays`). | No (Read-Only) |
| `create-war-room-page` | `CREATE` | Create an XML-escaped Confluence Storage XHTML war-room page in `spaceKey` and attach a Jira remote link to `incidentKey`. | Yes |
| `create-recovery-tasks` | `CREATE` | Create up to `8` loop-safe Jira recovery subtasks linked to `incidentKey` and top impacted epics (`optional targetVendorKey`). | Yes |

---

## 5. Marketplace Submission Screenshot Checklist (5 Recommended Captures, 1280x800)

1. **Executive Control Tower Overview (`jira:projectPage`):** Light or Dark mode showing KPI deck (`$681,600` demo exposure), multi-tier Incident Risk Board (`CRITICAL` / `HIGH` / `MEDIUM`), and `Seed Demo` / `Reset Demo` toolbar.
2. **Neon Telemetry Blast-Radius Graph + Slide-Over Detail Drawer:** Highlighted causal path for `SUP-101` (`BOM-BAT-72V` -> `SUP-401` & `SUP-402`) with open Detail Drawer showing qualified alternate vendors and 2-step mitigation buttons.
3. **What-If Delay Simulator & Pure-SVG ROI Heatmap:** Side-by-side vendor comparison showing `VND-PANASONIC-JP` vs partial-capacity `VND-LG-KR`, interactive delay slider, 4-bar pure-SVG ROI chart, and `2..16` day severity matrix.
4. **Embedded Ripple Card Jira Issue Panel (`jira:issuePanel`):** Compact Jira right-hand panel on `SUP-101` or `SUP-401` displaying role badge, USD/unit exposure strip, 1-click War Room & Recovery buttons, and collapsible audit trail.
5. **Audit & Health Console (`activeTab: 'audit'`):** Luminous Neon Telemetry system health gauge, closed Teamwork Graph Circuit Breaker status, `dlq-demo-voltdrive-001` replay/dismiss panel, formula-safe CSV audit export, and secret-free `SupplyPulse MCP` registry card.
