# SupplyPulse — 3-Minute Codegeist Demo Video Script & Production Sheet

Target Runtime: **3 minutes 00 seconds (`180` seconds)** · Pacing: **~135–150 words per minute** · Visual Aesthetic: **Atlassian Dark / Neon Telemetry**

---

## 1. Pre-Recording & Environment Checklist

1. **Pre-Flight Gate:** Run `npm run verify:all` before launching the capture and verify `0` failures across `typecheck`, `build:ui`, `test`, `preflight`, and `verify:marketplace`.
2. **Display Settings:** Record cleanly at `1920x1080` (30fps or 60fps) with browser zoom at exact `100%`, bookmarks bar hidden, and dark mode active (`data-color-mode="dark"`) for crisp Neon Telemetry SVG contrast.
3. **Clean Initial State:** Start from an empty Jira workspace / unseeded Control Tower (run **Reset Demo** beforehand if previously seeded) so the **1-Click VoltDrive Demo Seeder** populates KPIs live on camera and **Audit & Health** visibly transitions from `DEGRADED` to `HEALTHY` during DLQ recovery.
4. **Audio Hygiene:** Disable desktop notifications; keep cursor movements deliberate when hovering KPI cards, SVG graph nodes, and 2-step confirmation banners.

---

## 2. Beat-by-Beat Timed Script (`0:00` – `3:00`)

| Time Window | Scene Title | Screen / View to Record | On-Screen Actions & Clicks | Spoken Narration |
| --- | --- | --- | --- | --- |
| `0:00 – 0:25` | **The Hook** | Split or quick transition from a raw Jira supplier-delay ticket to **SupplyPulse Control Tower** header & architecture badge | Show a Jira supplier incident ticket, then open **SupplyPulse Control Tower** (`jira:projectPage`) highlighting zero external egress (`Runs on Atlassian`). | "When a battery pack stalls at customs or a microcontroller hits a foundry hold, that warning sits silently inside a Jira ticket while factory lines bleed revenue. Engineering shouldn't have to stitch spreadsheets together to know what's burning. Meet **SupplyPulse**: an Atlassian Forge native blast-radius and recovery engine linking Jira, Confluence, Rovo, and MCP — running 100% inside Atlassian Cloud with zero external data egress." |
| `0:25 – 0:55` | **Control Tower & 1-Click Seeder** | Control Tower — **Overview** tab (`activeTab: 'overview'`) | Click **Seed VoltDrive Demo**, wait briefly for KPI cards to animate (`$681,600` across `SUP-101`, `SUP-102`, `SUP-103`), highlight the `DEGRADED` DLQ alert banner, then press `Cmd+K` / `Ctrl+K` to open and navigate via the Command Palette. | "Watch how fast teams go from zero to full operational visibility. With one click on the VoltDrive EV disruption seeder, SupplyPulse populates three live severity tiers across our KVS Custom Entities — exposing **$415,800** on `SUP-101` alone and **$681,600** total revenue at risk across assembly lines, alongside a live `DEGRADED` health alert from an unresolved dead-letter job. Everything is keyboard-accessible via `Cmd+K`." |
| `0:55 – 1:30` | **Neon Telemetry Graph & Slide-Over Drawer** | Control Tower — **Blast-Radius Graph** tab (`activeTab: 'graph'`) + **Slide-Over Detail Drawer** | Select `SUP-101`, toggle Neon Telemetry view if needed, click BOM node `BOM-BAT-72V` to illuminate upstream `SUPPLIER-CATL-01` and downstream factory Epics (`SUP-401`, `SUP-402`), open the Detail Drawer, scroll past filtered qualified vendors (noting `RESTRICTED` exclusion), and trigger 2-step confirmed **Create Confluence War-Room Page**. | "Switching to the Blast-Radius Graph for `SUP-101`, SupplyPulse pulls Teamwork Graph lineage — with a 3-state circuit breaker and automatic REST fallback — into a pure inline-SVG Neon Telemetry DAG. Clicking `BOM-BAT-72V` illuminates every impacted factory Epic without double-counting shared lines. In the Slide-Over Drawer, responders inspect pre-qualified suppliers — while `RESTRICTED` brokers are filtered out by default — and spin up an XML-escaped Confluence War-Room page with one confirmed click." |
| `1:30 – 2:00` | **What-If Delay Simulator & Severity Heatmap** | Control Tower — **What-If Simulator** tab (`activeTab: 'simulator'`) | Drag the **Delay Horizon** slider from `11` to `14` days, toggle **Expedited Freight**, compare `VND-PANASONIC-JP` vs partial-capacity `VND-LG-KR`, click a cell on the `2..16`-day Severity Heatmap to inspect break-even economics, and execute 2-step confirmed **Create Recovery Tasks**. | "Next, procurement opens the read-only **What-If Simulator**. Dragging the delay slider and toggling air expedite freight models partial daily capacity coverage for `VND-LG-KR` versus `VND-PANASONIC-JP` side by side — showing avoided downtime, mitigation cost, and exact break-even delay on a pure-SVG ROI chart and Severity Heatmap. Once the numbers check out, we generate loop-safe Jira recovery tasks under strict user RBAC." |
| `2:00 – 2:25` | **Embedded Ripple Card & Rovo / Atlassian MCP** | Jira Issue View (`SUP-101`) showing **SupplyPulse Blast Radius** right-hand panel (`jira:issuePanel`) + `SKILL.md` / MCP overview | Open ticket `SUP-101`, scroll the compact **Ripple Card** (role badge, USD/unit exposure strip, collapsible audit history), and show Rovo Agent / `rovo:mcp` tool roster (`analyze-blast-radius`, `find-alternate-vendors`, `create-war-room-page`, `create-recovery-tasks`). | "Engineers triage directly on the ticket through the embedded **Ripple Card**, which auto-detects incident or Epic roles and surfaces exposure and recovery history inline. And every workflow extends cleanly to **Rovo Chat** and external **Atlassian MCP** clients like Claude Desktop and Cursor via `supplypulse-mcp`, governed by `SKILL.md`'s confirmation-before-write playbook under `api.asUser()`." |
| `2:25 – 3:00` | **Audit & Health, DLQ Replay & Zero-Egress Close** | Control Tower — **Audit & Health** tab (`activeTab: 'audit'`) | Point to the green **Closed** Circuit Breaker gauge & async funnel counters, expand `dlq-demo-voltdrive-001`, run 2-step confirmed **Dismiss** or **Retry** watching status flip `DEGRADED -> HEALTHY`, click **Export Sanitized CSV**, and zoom on the **Zero External Egress / Runs on Atlassian** badges. | "Finally, in **Audit & Health**, platform teams monitor circuit breaker state, SHA-256 idempotent queue throughput, and Dead-Letter Queue jobs. Resolving `dlq-demo-voltdrive-001` flips system health back to green `HEALTHY`, while every mitigation stays recorded in our append-only audit log with formula-safe CSV export. With zero external fetch permissions and strict `api.asUser()` pass-through, SupplyPulse runs 100% inside Atlassian Cloud." |

---

## 3. Backup Offline Recording Path

If capturing Custom UI walkthrough footage locally prior to live Forge tenant screen recording:

1. Start both Vite standalone preview servers in separate terminals (isolated from production Jira bundles via lazy `localPreviewAdapter.ts` dynamic imports):
   ```bash
   # Terminal 1 — Control Tower UI (http://localhost:5173)
   npm --prefix static/control-tower run dev

   # Terminal 2 — Embedded Ripple Card UI (http://localhost:5174)
   npm --prefix static/ripple-card run dev -- --port 5174
   ```
2. Record Control Tower beats (`0:00`–`2:00` and `2:25`–`3:00`) at `http://localhost:5173` and Embedded Ripple Card beats (`2:00`–`2:25`) at `http://localhost:5174`.
3. Note in your live Forge environment (`forge deploy` + `forge install`), switching between Control Tower and Jira Issue View captures live `api.asUser()` Teamwork Graph, Jira, and Confluence mutations identically without any preview banner.
