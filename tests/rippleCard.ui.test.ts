import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  IssueRippleContextResult,
  MitigationAuditLog,
} from '../static/ripple-card/src/types/rippleCard';
import {
  buildRippleCardViewModel,
  isSafeAtlassianUrl,
  validateVendorKeyInput,
  validateWarRoomForm,
} from '../static/ripple-card/src/utils/rippleModel';

function walkDir(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    return entry.isDirectory() ? walkDir(fullPath) : [fullPath];
  });
}

describe('Prompt 17 — SupplyPulse Ripple Card Issue Panel Model, Security & CSP Audit', () => {
  const sampleAudits: MitigationAuditLog[] = Array.from({ length: 8 }, (_, idx) => ({
    actorAccountId: `pii-actor-${idx}`,
    actionName: `AUDIT_${idx + 1}`,
    source: 'RIPPLE_CARD',
    targetAri: 'jira:issue:SUP-101',
    status: 'SUCCESS',
    createdAt: `2026-12-17T10:0${idx}:00.000Z`,
  }));

  it('builds accurate view-models across INCIDENT, EPIC, SUPPLIER, and UNMAPPED roles', () => {
    const incidentCtx: IssueRippleContextResult = {
      issueKey: 'SUP-101',
      role: 'INCIDENT',
      snapshots: [
        {
          key: 'snap:SUP-101:BOM-BAT-72V',
          value: {
            incidentKey: 'SUP-101',
            partNumber: 'BOM-BAT-72V',
            severity: 'CRITICAL',
            delayDays: 11,
            unitsAtRisk: 2035,
            revenueAtRiskUsd: 415_800,
            computedAt: '2026-12-17T10:00:00.000Z',
          },
        },
      ],
      bomDependencies: [
        {
          key: 'bom:1',
          value: {
            partNumber: 'BOM-BAT-72V',
            supplierKey: 'SUPPLIER-CATL-01',
            confluencePageId: 'p1',
            epicKey: 'SUP-401',
            dailyUnitRate: 120,
            unitMarginUsd: 185,
            leadTimeDays: 18,
          },
        },
        {
          key: 'bom:2',
          value: {
            partNumber: 'BOM-BAT-72V',
            supplierKey: 'SUPPLIER-CATL-01',
            confluencePageId: 'p1',
            epicKey: 'SUP-402',
            dailyUnitRate: 65,
            unitMarginUsd: 240,
            leadTimeDays: 18,
          },
        },
      ],
      totalUnitsAtRisk: 2035,
      totalRevenueAtRiskUsd: 415_800,
      highestSeverity: 'CRITICAL',
    };

    const incVm = buildRippleCardViewModel({ context: incidentCtx, auditLogs: sampleAudits });
    expect(incVm.roleBadgeLabel).toBe('Disruption Incident');
    expect(incVm.highestSeverity).toBe('CRITICAL');
    expect(incVm.maxDelayDays).toBe(11);
    expect(incVm.impactedPartNumbers).toEqual(['BOM-BAT-72V']);
    expect(incVm.impactedEpicKeys).toEqual(['SUP-401', 'SUP-402']);
    expect(incVm.canTriggerMitigation).toBe(true);
    expect(incVm.mitigationIncidentKey).toBe('SUP-101');
    expect(incVm.recentAuditLogs).toHaveLength(6);
    expect(incVm.recentAuditLogs[0]?.actionName).toBe('AUDIT_8');
    expect(incVm.recentAuditLogs[0]?.actorAccountId).toBeUndefined();

    // EPIC role without persisted snapshots falls back cleanly to BOM lead-time projections
    const epicCtx: IssueRippleContextResult = {
      issueKey: 'SUP-401',
      role: 'EPIC',
      snapshots: [],
      bomDependencies: [
        {
          key: 'bom:epic:1',
          value: {
            partNumber: 'BOM-BAT-72V',
            supplierKey: 'SUPPLIER-CATL-01',
            confluencePageId: 'p1',
            epicKey: 'SUP-401',
            dailyUnitRate: 120,
            unitMarginUsd: 185,
            leadTimeDays: 10,
          },
        },
        {
          key: 'bom:epic:2',
          value: {
            partNumber: 'BOM-MCU-7740',
            supplierKey: 'SUPPLIER-STM-02',
            confluencePageId: 'p2',
            epicKey: 'SUP-401',
            dailyUnitRate: 50,
            unitMarginUsd: 100,
            leadTimeDays: 5,
          },
        },
      ],
      totalUnitsAtRisk: 0,
      totalRevenueAtRiskUsd: 0,
      highestSeverity: null,
    };

    const epicVm = buildRippleCardViewModel({ context: epicCtx, auditLogs: [] });
    expect(epicVm.roleBadgeLabel).toBe('Impacted Factory Epic');
    expect(epicVm.impactedPartNumbers).toEqual(['BOM-BAT-72V', 'BOM-MCU-7740']);
    expect(epicVm.rows).toHaveLength(2);
    expect(epicVm.rows[0]?.primaryKey).toBe('BOM-BAT-72V');
    expect(epicVm.totalRevenueAtRiskUsd).toBe(247_000);
    expect(epicVm.canTriggerMitigation).toBe(false);

    // SUPPLIER role with snapshot reference enables mitigation against highest-exposure incident
    const supplierCtx: IssueRippleContextResult = {
      issueKey: 'SUPPLIER-CATL-01',
      role: 'SUPPLIER',
      snapshots: incidentCtx.snapshots,
      bomDependencies: incidentCtx.bomDependencies,
      totalUnitsAtRisk: 2035,
      totalRevenueAtRiskUsd: 415_800,
      highestSeverity: 'CRITICAL',
    };
    const supVm = buildRippleCardViewModel({ context: supplierCtx, auditLogs: [] });
    expect(supVm.roleBadgeLabel).toBe('Supplier Node');
    expect(supVm.canTriggerMitigation).toBe(true);
    expect(supVm.mitigationIncidentKey).toBe('SUP-101');

    // UNMAPPED role stays quiet and disables mitigation
    const unmappedVm = buildRippleCardViewModel({
      context: {
        issueKey: 'GEN-900',
        role: 'UNMAPPED',
        snapshots: [],
        bomDependencies: [],
        totalUnitsAtRisk: 0,
        totalRevenueAtRiskUsd: 0,
        highestSeverity: null,
      },
      auditLogs: [],
    });
    expect(unmappedVm.roleBadgeLabel).toBe('No Disruption Mapped');
    expect(unmappedVm.canTriggerMitigation).toBe(false);
    expect(unmappedVm.mitigationIncidentKey).toBeNull();
    expect(unmappedVm.rows).toHaveLength(0);
  });

  it('validates War-Room inputs, optional vendor keys, and blocks unsafe URLs', () => {
    expect(validateWarRoomForm({ spaceKey: 'OPS', title: '' })).toEqual({
      valid: true,
      spaceKey: 'OPS',
    });
    expect(validateWarRoomForm({ spaceKey: '../bad', title: '' }).valid).toBe(false);
    expect(validateWarRoomForm({ spaceKey: 'OPS', title: 'hi' }).valid).toBe(false);

    expect(validateVendorKeyInput('')).toEqual({ valid: true });
    expect(validateVendorKeyInput(' VND-PANASONIC-JP ')).toEqual({
      valid: true,
      vendorKey: 'VND-PANASONIC-JP',
    });
    expect(validateVendorKeyInput('bad vendor!').valid).toBe(false);

    expect(isSafeAtlassianUrl('/browse/SUP-101')).toBe(true);
    expect(isSafeAtlassianUrl('/wiki/spaces/OPS/pages/101')).toBe(true);
    expect(
      isSafeAtlassianUrl('https://voltdrive.atlassian.net/wiki/spaces/OPS/pages/101'),
    ).toBe(true);

    expect(isSafeAtlassianUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeAtlassianUrl('data:text/html,x')).toBe(false);
    expect(isSafeAtlassianUrl('//evil.com/wiki')).toBe(false);
    expect(isSafeAtlassianUrl('http://voltdrive.atlassian.net/wiki')).toBe(false);
    expect(isSafeAtlassianUrl('https://evil.com@voltdrive.atlassian.net/wiki')).toBe(false);
    expect(isSafeAtlassianUrl('https://evil.example.com/wiki')).toBe(false);
  });

  it('enforces relative Vite base, vendor chunk splitting, Forge CSP compliance, and zero stubs', () => {
    const rcRoot = path.resolve(process.cwd(), 'static/ripple-card');
    const viteConfig = fs.readFileSync(path.join(rcRoot, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/base:\s*['"]\.\/['"]/);
    expect(viteConfig).toMatch(/manualChunks/);
    expect(viteConfig).toContain('react-vendor');
    expect(viteConfig).toContain('forge-bridge');

    const indexHtml = fs.readFileSync(path.join(rcRoot, 'index.html'), 'utf8');
    const sourceFiles = walkDir(path.join(rcRoot, 'src'));
    const contents = [indexHtml, ...sourceFiles.map((file) => fs.readFileSync(file, 'utf8'))];

    for (const content of contents) {
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }
  });
});
