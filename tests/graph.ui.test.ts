import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BlastRadiusAssessment,
  DependencyGraphResult,
  GraphEdge,
  GraphNode,
} from '../static/control-tower/src/types/controlTower';
import {
  computeLayeredGraphLayout,
  getNodeNeonStyle,
  traceConnectedSubgraph,
} from '../static/control-tower/src/utils/graphLayout';

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

describe('Prompt 14 — Neon Telemetry SVG Blast-Radius Graph & Layout', () => {
  it('assigns non-overlapping 4-column DAG geometry and cubic Bezier paths for all 6 node types', () => {
    const nodes: GraphNode[] = [
      {
        id: 'inc-1',
        ari: 'jira:issue:SUP-101',
        type: 'INCIDENT',
        key: 'SUP-101',
        label: '72V Cell Pack Shipment Delayed',
        metadata: { severity: 'CRITICAL' },
      },
      {
        id: 'sup-1',
        ari: 'supplypulse:supplier:SUPPLIER-CATL-01',
        type: 'SUPPLIER',
        key: 'SUPPLIER-CATL-01',
        label: 'CATL Primary Cell Fab',
        metadata: {},
      },
      {
        id: 'part-1',
        ari: 'supplypulse:part:BOM-BAT-72V',
        type: 'PART',
        key: 'BOM-BAT-72V',
        label: '72V Lithium-Ion Cell Pack',
        metadata: {},
      },
      {
        id: 'part-2',
        ari: 'supplypulse:part:BOM-MCU-7740',
        type: 'PART',
        key: 'BOM-MCU-7740',
        label: 'ARM Cortex-M7 IC',
        metadata: {},
      },
      {
        id: 'doc-1',
        ari: 'confluence:page:88001',
        type: 'BOM_DOC',
        key: 'AVL-BAT-72V',
        label: 'Cell Pack Spec & AVL',
        metadata: {},
      },
      {
        id: 'epic-1',
        ari: 'jira:issue:SUP-401',
        type: 'EPIC',
        key: 'SUP-401',
        label: 'Urban EV Scooter Line A',
        metadata: {},
      },
      {
        id: 'owner-1',
        ari: 'atlassian:user:ops-1',
        type: 'OWNER',
        key: 'OPS-LEAD',
        label: 'Supply Ops Commander',
        metadata: {},
      },
    ];

    const edges: GraphEdge[] = [
      { id: 'e1', fromId: 'inc-1', toId: 'part-1', relation: 'IMPACTS_PART' },
      { id: 'e2', fromId: 'sup-1', toId: 'part-1', relation: 'SUPPLIED_BY' },
      { id: 'e3', fromId: 'inc-1', toId: 'part-2', relation: 'IMPACTS_PART' },
      { id: 'e4', fromId: 'part-1', toId: 'doc-1', relation: 'DOCUMENTED_IN' },
      { id: 'e5', fromId: 'doc-1', toId: 'epic-1', relation: 'BLOCKS_EPIC' },
      { id: 'e6', fromId: 'doc-1', toId: 'owner-1', relation: 'OWNED_BY' },
    ];

    const graph: DependencyGraphResult = {
      incidentKey: 'SUP-101',
      incidentSummary: '72V Cell Pack Shipment Delayed',
      incidentStatus: 'In Progress',
      delayDays: 11,
      nodes,
      edges,
      bomDependencies: [],
      dataSource: 'TEAMWORK_GRAPH',
      cached: false,
      fetchedAt: '2026-12-17T00:00:00.000Z',
      latencyMs: 32,
    };

    const assessment: BlastRadiusAssessment = {
      incidentKey: 'SUP-101',
      incidentSummary: '72V Cell Pack Shipment Delayed',
      incidentStatus: 'In Progress',
      baseDelayDays: 11,
      effectiveDelayDays: 11,
      totalImpactedParts: 2,
      totalImpactedEpics: 1,
      totalUnitsAtRisk: 2035,
      totalRevenueAtRiskUsd: 415_800,
      overallSeverity: 'CRITICAL',
      overallRiskScore: {
        financialScore: 100,
        delayScore: 79,
        fanOutScore: 20,
        leadTimeRiskScore: 60,
        compositeScore: 79,
      },
      partImpacts: [
        {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          effectiveDelayDays: 11,
          impactedEpicKeys: ['SUP-401'],
          confluencePageIds: ['88001'],
          dailyUnitsAtRisk: 185,
          unitsAtRisk: 2035,
          revenueAtRiskUsd: 415_800,
          maxLeadTimeDays: 18,
          severity: 'CRITICAL',
          riskScore: {
            financialScore: 100,
            delayScore: 79,
            fanOutScore: 20,
            leadTimeRiskScore: 60,
            compositeScore: 79,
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
          severity: 'MEDIUM',
        },
      ],
      snapshots: [],
      dataSource: 'TEAMWORK_GRAPH',
      computedAt: '2026-12-17T00:00:00.000Z',
    };

    const layout = computeLayeredGraphLayout({ graph, assessment });

    expect(layout.columns.map((c) => c.index)).toEqual([0, 1, 2, 3]);
    expect(layout.nodes).toHaveLength(7);
    expect(layout.edges).toHaveLength(6);

    const colMap = new Map(layout.nodes.map((n) => [n.node.id, n.columnIndex]));
    expect(colMap.get('inc-1')).toBe(0);
    expect(colMap.get('sup-1')).toBe(0);
    expect(colMap.get('part-1')).toBe(1);
    expect(colMap.get('part-2')).toBe(1);
    expect(colMap.get('doc-1')).toBe(2);
    expect(colMap.get('epic-1')).toBe(3);
    expect(colMap.get('owner-1')).toBe(3);

    for (const edge of layout.edges) {
      expect(edge.pathD).toMatch(/^M \d+ \d+ C -?\d+ \d+, -?\d+ \d+, \d+ \d+$/);
      expect(edge.strokeHex).toMatch(/^#[0-9A-F]{6}$/i);
    }

    // Verify ZERO bounding-box overlaps between any pair of nodes
    for (let i = 0; i < layout.nodes.length; i += 1) {
      for (let j = i + 1; j < layout.nodes.length; j += 1) {
        const a = layout.nodes[i];
        const b = layout.nodes[j];
        if (a && b) {
          expect(boxesOverlap(a, b)).toBe(false);
        }
      }
    }
  });

  it('maps luminous neon colors deterministically by node type and severity', () => {
    expect(getNodeNeonStyle('INCIDENT', 'CRITICAL')).toMatchObject({
      accentHex: '#FF3B6B',
      glowFilterId: 'sp-glow-critical',
    });
    expect(getNodeNeonStyle('SUPPLIER', 'HIGH')).toMatchObject({
      accentHex: '#FFB020',
      glowFilterId: 'sp-glow-high',
    });
    expect(getNodeNeonStyle('PART', 'MEDIUM')).toMatchObject({
      accentHex: '#00E5FF',
      glowFilterId: 'sp-glow-cyan',
    });
    expect(getNodeNeonStyle('BOM_DOC', 'CRITICAL')).toMatchObject({
      accentHex: '#A855F7',
      glowFilterId: 'sp-glow-violet',
    });
    expect(getNodeNeonStyle('EPIC', 'MEDIUM')).toMatchObject({
      accentHex: '#00F5A0',
      glowFilterId: 'sp-glow-emerald',
    });
    expect(getNodeNeonStyle('OWNER')).toMatchObject({
      accentHex: '#38BDF8',
      glowFilterId: 'sp-glow-sky',
    });
  });

  it('traces upstream causes and downstream impacts cleanly while excluding sibling branches and cycles', () => {
    const nodes: GraphNode[] = [
      { id: 'inc-1', ari: 'a1', type: 'INCIDENT', key: 'SUP-101', label: 'Incident', metadata: {} },
      { id: 'sup-1', ari: 'a2', type: 'SUPPLIER', key: 'CATL', label: 'Supplier', metadata: {} },
      { id: 'part-1', ari: 'a3', type: 'PART', key: 'PART-1', label: 'Part 1', metadata: {} },
      { id: 'part-2', ari: 'a4', type: 'PART', key: 'PART-2', label: 'Sibling Part 2', metadata: {} },
      { id: 'doc-1', ari: 'a5', type: 'BOM_DOC', key: 'DOC-1', label: 'Doc 1', metadata: {} },
      { id: 'doc-2', ari: 'a6', type: 'BOM_DOC', key: 'DOC-2', label: 'Sibling Doc 2', metadata: {} },
      { id: 'epic-1', ari: 'a7', type: 'EPIC', key: 'SUP-401', label: 'Epic 1', metadata: {} },
      { id: 'owner-1', ari: 'a8', type: 'OWNER', key: 'OPS-1', label: 'Owner 1', metadata: {} },
    ];

    const edges: GraphEdge[] = [
      { id: 'e-inc-p1', fromId: 'inc-1', toId: 'part-1', relation: 'IMPACTS_PART' },
      { id: 'e-sup-p1', fromId: 'sup-1', toId: 'part-1', relation: 'SUPPLIED_BY' },
      { id: 'e-inc-p2', fromId: 'inc-1', toId: 'part-2', relation: 'IMPACTS_PART' },
      { id: 'e-p1-d1', fromId: 'part-1', toId: 'doc-1', relation: 'DOCUMENTED_IN' },
      { id: 'e-p2-d2', fromId: 'part-2', toId: 'doc-2', relation: 'DOCUMENTED_IN' },
      { id: 'e-d1-ep1', fromId: 'doc-1', toId: 'epic-1', relation: 'BLOCKS_EPIC' },
      { id: 'e-d1-own1', fromId: 'doc-1', toId: 'owner-1', relation: 'OWNED_BY' },
      // Cycle safety check: edge pointing back to part-1
      { id: 'e-cycle', fromId: 'epic-1', toId: 'part-1', relation: 'BLOCKS_EPIC' },
    ];

    const trace = traceConnectedSubgraph('part-1', nodes, edges);
    expect(trace.active).toBe(true);
    expect([...trace.highlightedNodeIds].sort()).toEqual([
      'doc-1',
      'epic-1',
      'inc-1',
      'owner-1',
      'part-1',
      'sup-1',
    ]);
    expect(trace.highlightedNodeIds.has('part-2')).toBe(false);
    expect(trace.highlightedNodeIds.has('doc-2')).toBe(false);
    expect(trace.highlightedEdgeIds.has('e-inc-p2')).toBe(false);
    expect(trace.highlightedEdgeIds.has('e-p2-d2')).toBe(false);

    const cleared = traceConnectedSubgraph(null, nodes, edges);
    expect(cleared.active).toBe(false);
    expect(cleared.highlightedNodeIds.size).toBe(nodes.length);
    expect(cleared.highlightedEdgeIds.size).toBe(edges.length);
  });

  it('handles empty graphs cleanly with finite layout geometry', () => {
    const emptyGraph: DependencyGraphResult = {
      incidentKey: 'SUP-999',
      incidentSummary: 'Unmapped incident',
      incidentStatus: 'Open',
      delayDays: 0,
      nodes: [],
      edges: [],
      bomDependencies: [],
      dataSource: 'KVS_HYBRID',
      cached: false,
      fetchedAt: '2026-12-17T00:00:00.000Z',
      latencyMs: 5,
    };

    const layout = computeLayeredGraphLayout({ graph: emptyGraph });
    expect(Number.isFinite(layout.width)).toBe(true);
    expect(Number.isFinite(layout.height)).toBe(true);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
    expect(layout.nodes).toHaveLength(0);
    expect(layout.edges).toHaveLength(0);
  });

  it('enforces strict Forge CSP compliance and zero stubs across graph files', () => {
    const targets = [
      path.resolve(process.cwd(), 'static/control-tower/src/utils/graphLayout.ts'),
      path.resolve(process.cwd(), 'static/control-tower/src/components/BlastRadiusGraph.tsx'),
      path.resolve(process.cwd(), 'static/control-tower/src/styles/controlTower.css'),
    ];

    for (const filePath of targets) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }
  });
});
