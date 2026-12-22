# SupplyPulse — Forge Registration & Deployment Runbook

Production release runbook for **SupplyPulse (Codegeist 2026)** on **Atlassian Forge** (`nodejs26.x`, `arm64`, Runs on Atlassian / zero external egress).

---

## 1. Prerequisites

1. **Node.js Runtime:** Node 20 LTS or Node 22 LTS (manage cleanly via `nvm use 22` or `nvm-windows`).
2. **Atlassian Forge CLI:**
   ```bash
   npm install -g @forge/cli
   forge --version
   ```
3. **Atlassian Cloud Developer Site:**
   - Dedicated Jira Software / JSM + Confluence Cloud developer sandbox site.
   - Rovo Agent and Atlassian Rovo MCP (`rovo:mcp`) enabled on the target developer site.

---

## 2. One-Time App Registration

1. Authenticate Forge CLI with your Atlassian developer API token:
   ```bash
   forge login
   ```
2. Register the SupplyPulse app from the `supplypulse/` root directory:
   ```bash
   cd supplypulse
   forge register
   ```
3. Confirm `manifest.yml` updates `app.id` from `ari:cloud:ecosystem::app/REPLACE_WITH_FORGE_REGISTER_UUID` to your live `ari:cloud:ecosystem::app/<uuid>`.

---

## 3. Pre-Deploy Security & Quality Gate

Run the complete verification gate before every deployment:

```bash
npm ci
npm --prefix static/control-tower ci
npm --prefix static/ripple-card ci
npm run typecheck && npm test && npm run build:ui && npm run preflight && forge lint
```

To enforce strict live-deploy checks (registered UUID + Forge CLI present):

```bash
node scripts/preflight.mjs --strict-deploy
```

---

## 4. Deploy & Install (Development and Production)

### Development Environment
```bash
forge deploy -e development
forge install --product jira -e development
forge install --product confluence -e development
```

### Production Environment
```bash
forge deploy -e production
forge install --upgrade --product jira -e production
forge install --upgrade --product confluence -e production
```

> **Note:** SupplyPulse uses `api.asUser()` pass-through authorization across UI resolvers, Rovo Actions, and Rovo MCP tools (`api.asApp()` is restricted strictly to background queue/trigger handlers). Ensure test users hold the appropriate Jira project and Confluence space permissions.

---

## 5. Post-Install Live Verification Checklist

1. **Control Tower (`jira:projectPage`):**
   - Open any Jira Software project -> **SupplyPulse Control Tower**.
   - Click **Seed Demo** (`VoltDrive Mobility — Q4 EV Fleet Disruption`) in **Overview & Risk Queue**.
   - Inspect **Blast-Radius Graph** (`SUP-101` Neon Telemetry DAG) -> click a node to open the **Slide-Over Detail Drawer** and verify alternate vendors (`BOM-BAT-72V`).
   - Open **What-If Simulator** -> adjust delay days, toggle expedited freight, and compare partial-capacity `VND-LG-KR` vs `VND-PANASONIC-JP`.
   - Open **Audit & Health** -> inspect circuit breaker state, pipeline funnel, DLQ recovery actions (`dlq-demo-voltdrive-001`), formula-safe audit CSV export, and **MCP Server** tool contract registry.
2. **Ripple Card (`jira:issuePanel`):**
   - Open Jira ticket `SUP-101` -> confirm **SupplyPulse Blast Radius** panel renders USD exposure, stalled units, 2-step **Create War-Room Page**, 2-step **Create Recovery Tasks**, and immutable audit accordion.
3. **Rovo Agent & Rovo MCP Verification:**
   - Open Rovo chat and run `@SupplyPulse Analyze the blast radius for SUP-101` or test prompts from `SKILL.md`.
   - Verify external MCP clients using the site's server URL (`https://mcp.atlassian.com/forge/<app-uuid>`) and secret-free OAuth 2.0 template shown under **Audit & Health -> MCP Server**.
4. **Zero-Egress Verification:**
   - Open Browser DevTools -> Network tab on both **Control Tower** and **Ripple Card** views; confirm **zero outbound requests** to external domains or third-party CDNs (Atlassian Forge CSP & Runs-on-Atlassian compliance).
5. **Clean Demo Teardown (Optional):**
   - Click **Reset Demo** in Control Tower (2-step confirm) to delete demo KVS records while preserving production BOMs, Jira/Confluence artifacts, and immutable audit logs.
