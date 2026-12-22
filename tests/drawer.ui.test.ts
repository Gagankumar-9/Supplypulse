import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BlastRadiusAssessment,
  DependencyGraphResult,
  GraphEdge,
  GraphNode,
  IncidentDetailResult,
} from '../static/control-tower/src/types/controlTower';
import {
  buildNodeDrawerViewModel,
  isSafeAtlassianUrl,
  validateWarRoomForm,
} from '../static/control-tower/src/utils/drawerModel';

describe('Prompt 15 — Slide-Over Node Detail Drawer View-Model & Security Guards', () => {
  const incidentNode: GraphNode = {
    id: 'inc-1',
    ari: 'jira:issue:SUP-101',
    type: 'INCIDENT',
    key: 'SUP-101',
    label: '72V Cell Pack Delay',
    metadata: {
      severity: 'CRITICAL',
      delayDays: 11,
      email: 'leak@example.com',
      apiKey: 'secret-value',
    },
  };

  const supplierNode: GraphNode = {
    id: 'sup-1',
    ari: 'supplypulse:supplier:SUPPLIER-CATL-01',
    type: 'SUPPLIER',
    key: 'SUPPLIER-CATL-01',
    label: 'CATL Cell Fab',
    metadata: { token: 'should-redact', region: 'APAC' },
  };

  const partNode: GraphNode = {
    id: 'part-1',
    ari: 'supplypulse:part:BOM-BAT-72V',
    type: 'PART',
    key: 'BOM-BAT-72V',
    label: '72V Lithium-Ion Cell Pack',
    metadata: { delayDays: 11 },
  };

  const docNode: GraphNode = {
    id: 'doc-1',
    ari: 'confluence:page:88001',
    type: 'BOM_DOC',
    key: 'AVL-BAT-72V',
    label: 'BOM-BAT-72V Spec & AVL',
    metadata: { pageId: '88001' },
  };

  const epicNode: GraphNode = {
    id: 'epic-1',
    ari: 'jira:issue:SUP-401',
    type: 'EPIC',
    key: 'SUP-401',
    label: 'Urban EV Scooter Line A',
    metadata: { dailyUnitRate: 120 },
  };

  const graph: DependencyGraphResult = {
    incidentKey: 'SUP-101',
    incidentSummary: '72V Cell Pack Delay',
    incidentStatus: 'In Progress',
    delayDays: 11,
    nodes: [incidentNode, supplierNode, partNode, docNode, epicNode],
    edges: [
      { id: 'e1', fromId: 'inc-1', toId: 'part-1', relation: 'IMPACTS_PART' },
      { id: 'e2', fromId: 'sup-1', toId: 'part-1', relation: 'SUPPLIED_BY' },
      { id: 'e3', fromId: 'part-1', toId: 'doc-1', relation: 'DOCUMENTED_IN' },
      { id: 'e4', fromId: 'doc-1', toId: 'epic-1', relation: 'BLOCKS_EPIC' },
    ] satisfies GraphEdge[],
    bomDependencies: [
      {
        partNumber: 'BOM-BAT-72V',
        supplierKey: 'SUPPLIER-CATL-01',
        confluencePageId: '88001',
        epicKey: 'SUP-401',
        dailyUnitRate: 120,
        unitMarginUsd: 185,
        leadTimeDays: 18,
      },
    ],
    dataSource: 'TEAMWORK_GRAPH',
    cached: false,
    fetchedAt: '2026-12-17T10:00:00.000Z',
    latencyMs: 24,
  };

  const assessment: BlastRadiusAssessment = {
    incidentKey: 'SUP-101',
    incidentSummary: '72V Cell Pack Delay',
    incidentStatus: 'In Progress',
    baseDelayDays: 11,
    effectiveDelayDays: 11,
    totalImpactedParts: 1,
    totalImpactedEpics: 1,
    totalUnitsAtRisk: 1320,
    totalRevenueAtRiskUsd: 244_200,
    overallSeverity: 'HIGH',
    overallRiskScore: {
      financialScore: 98,
      delayScore: 79,
      fanOutScore: 20,
      leadTimeRiskScore: 60,
      compositeScore: 74,
    },
    partImpacts: [
      {
        partNumber: 'BOM-BAT-72V',
        supplierKey: 'SUPPLIER-CATL-01',
        effectiveDelayDays: 11,
        impactedEpicKeys: ['SUP-401'],
        confluencePageIds: ['88001'],
        dailyUnitsAtRisk: 120,
        unitsAtRisk: 1320,
        revenueAtRiskUsd: 244_200,
        maxLeadTimeDays: 18,
        severity: 'HIGH',
        riskScore: {
          financialScore: 98,
          delayScore: 79,
          fanOutScore: 20,
          leadTimeRiskScore: 60,
          compositeScore: 74,
        },
      },
    ],
    epicImpacts: [
      {
        epicKey: 'SUP-401',
        blockingPartNumbers: ['BOM-BAT-72V'],
        criticalPathDelayDays: 11,
        unitsAtRisk: 1320,
        revenueAtRiskUsd: 244_200,
        severity: 'HIGH',
      },
    ],
    snapshots: [],
    dataSource: 'TEAMWORK_GRAPH',
    computedAt: '2026-12-17T10:00:00.000Z',
  };

  const detail: IncidentDetailResult = {
    incidentKey: 'SUP-101',
    snapshots: [],
    bomDependencies: [],
    auditLogs: Array.from({ length: 12 }, (_, idx) => ({
      key: `audit-${idx}`,
      value: {
        actionName: `ACTION_${String(idx + 1).padStart(2, '0')}`,
        source: 'CONTROL_TOWER' as const,
        targetAri: 'jira:issue:SUP-101',
        status: 'SUCCESS' as const,
        createdAt: `2026-12-17T10:${String(idx).padStart(2, '0')}:00.000Z`,
      },
    })),
    dlqJobs: [
      {
        key: 'dlq-1',
        value: {
          jobId: 'dlq-1',
          eventType: 'avi:jira:updated:issue',
          incidentKey: 'SUP-101',
          errorCode: 'UPSTREAM_UNAVAILABLE',
          retryCount: 2,
          failedAt: '2026-12-17T09:55:00.000Z',
        },
      },
    ],
    summary: {
      snapshotCount: 1,
      bomDependencyCount: 1,
      totalUnitsAtRisk: 1320,
      totalRevenueAtRiskUsd: 244_200,
      highestSeverity: 'HIGH',
      openDlqCount: 1,
    },
  };

  it('extracts causal neighbors, node-specific KPIs, sorted audit logs, and strips PII metadata cleanly', () => {
    const partVm = buildNodeDrawerViewModel({
      node: partNode,
      graph,
      assessment,
      detail,
    });
    expect(partVm.activePartNumber).toBe('BOM-BAT-72V');
    expect(partVm.upstreamNeighbors.map((n) => n.node.key)).toEqual([
      'SUP-101',
      'SUPPLIER-CATL-01',
    ]);
    expect(partVm.downstreamNeighbors.map((n) => n.node.key)).toEqual(['AVL-BAT-72V']);
    expect(partVm.kpis.some((k) => k.label === 'Daily Unit Rate' && k.value === '120 / day')).toBe(true);
    expect(partVm.recentAuditLogs).toHaveLength(8);
    expect(partVm.recentAuditLogs[0]?.actionName).toBe('ACTION_12');
    expect(partVm.recentAuditLogs[7]?.actionName).toBe('ACTION_05');
    expect(partVm.relatedDlqCount).toBe(1);

    const incidentVm = buildNodeDrawerViewModel({
      node: incidentNode,
      graph,
      assessment,
      detail,
    });
    expect(incidentVm.activePartNumber).toBe('BOM-BAT-72V');
    expect(incidentVm.kpis.some((k) => k.label === 'Composite Risk Score' && k.value === '74 / 100')).toBe(true);
    expect(incidentVm.metadataEntries.some((m) => m.key === 'email' || m.key === 'apiKey')).toBe(false);

    const epicVm = buildNodeDrawerViewModel({
      node: epicNode,
      graph,
      assessment,
      detail,
    });
    expect(epicVm.kpis.some((k) => k.label === 'Blocking Parts' && k.value === '1')).toBe(true);
    expect(epicVm.kpis.some((k) => k.label === 'Critical-Path Delay' && k.value === '11d')).toBe(true);
  });

  it('validates War-Room Confluence spaceKey and optional title bounds cleanly', () => {
    expect(validateWarRoomForm({ spaceKey: ' OPS ', title: '' })).toEqual({
      valid: true,
      spaceKey: 'OPS',
    });
    expect(validateWarRoomForm({ spaceKey: 'MFG_2026~1', title: 'EV War Room' })).toEqual({
      valid: true,
      spaceKey: 'MFG_2026~1',
      title: 'EV War Room',
    });

    expect(validateWarRoomForm({ spaceKey: '', title: '' }).valid).toBe(false);
    expect(validateWarRoomForm({ spaceKey: 'OPS/../../evil', title: '' }).valid).toBe(false);
    expect(validateWarRoomForm({ spaceKey: 'OPS', title: 'ab' }).valid).toBe(false);
    expect(validateWarRoomForm({ spaceKey: 'OPS', title: 'X'.repeat(201) }).valid).toBe(false);
  });

  it('blocks XSS schemes, open redirects, and third-party URLs in isSafeAtlassianUrl', () => {
    expect(isSafeAtlassianUrl('/browse/SUP-101')).toBe(true);
    expect(isSafeAtlassianUrl('/wiki/spaces/OPS/pages/99101')).toBe(true);
    expect(
      isSafeAtlassianUrl('https://voltdrive.atlassian.net/wiki/spaces/OPS/pages/99101'),
    ).toBe(true);

    expect(isSafeAtlassianUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeAtlassianUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeAtlassianUrl('//evil.com/wiki/spaces/OPS')).toBe(false);
    expect(isSafeAtlassianUrl('http://voltdrive.atlassian.net/wiki/spaces/OPS')).toBe(false);
    expect(isSafeAtlassianUrl('https://evil.example.com/atlassian.net')).toBe(false);
    expect(isSafeAtlassianUrl('https://user:pass@voltdrive.atlassian.net/wiki/x')).toBe(false);
  });

  it('enforces Forge CSP compliance and zero TODO/FIXME stubs across drawer modules', () => {
    const files = [
      path.resolve(process.cwd(), 'static/control-tower/src/utils/drawerModel.ts'),
      path.resolve(process.cwd(), 'static/control-tower/src/components/NodeDetailDrawer.tsx'),
    ];

    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }
  });
});
