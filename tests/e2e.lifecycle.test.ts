import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@forge/kvs', async () => {
  const { getTestHarness } = await import('./helpers/forgeHarness');
  return getTestHarness().kvs.createModuleExport();
});

vi.mock('@forge/events', async () => {
  const { getTestHarness } = await import('./helpers/forgeHarness');
  return getTestHarness().queue.createEventsModule();
});

vi.mock('@forge/api', async () => {
  const { getTestHarness } = await import('./helpers/forgeHarness');
  return getTestHarness().router.createApiModule();
});

import { GRAPH_DEFAULTS } from '../src/config/constants';
import type { BlastRadiusAssessment } from '../src/engine/types';
import type { WhatIfExecutiveReport } from '../src/engine/whatIfTypes';
import { resetPipelineMetrics } from '../src/events/pipelineMetrics';
import type { QueueJobResult } from '../src/events/types';
import { resetGraphEngineState } from '../src/graph/graphService';
import type { DependencyGraphResult } from '../src/graph/types';
import * as rootIndex from '../src/index';
import type { ResolverResponse } from '../src/resolvers/router';
import { resetTelemetry } from '../src/resolvers/telemetry';
import type { JiraKey } from '../src/schemas/domain';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';
import {
  createActionContext,
  createResolverRequest,
  getTestHarness,
} from './helpers/forgeHarness';

const harness = getTestHarness();

function unwrapSuccess<T>(res: ResolverResponse<T>): T {
  expect(res.ok).toBe(true);
  if (!res.ok) {
    throw new Error(`Expected ResolverSuccess, got failure [${res.error.code}]: ${res.error.message}`);
  }
  return res.data;
}

describe('Prompt 19 — Full-Stack End-to-End Lifecycle & Security Verification', () => {
  beforeEach(() => {
    harness.resetAll();
    resetGraphEngineState();
    resetPipelineMetrics();
    resetTelemetry();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('Scenario 1: VoltDrive full demo lifecycle (Seed -> Graph -> Blast Radius -> What-If -> Safe Reset)', async () => {
    // Seed an unrelated production record BEFORE demo seeding to prove safe reset isolation
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-PROD-999',
      supplierKey: 'SUPPLIER-PROD-ONLY',
      confluencePageId: '99001',
      epicKey: 'PROD-500',
      dailyUnitRate: 40,
      unitMarginUsd: 150,
      leadTimeDays: 10,
    });
    await blastRadiusSnapshotRepo.upsert({
      incidentKey: 'PROD-500',
      partNumber: 'BOM-PROD-999',
      severity: 'LOW',
      delayDays: 2,
      unitsAtRisk: 80,
      revenueAtRiskUsd: 12_000,
      computedAt: '2026-12-10T08:00:00.000Z',
    });

    // Seed matching Jira issue & TWG graph lineage for SUP-101
    harness.router.seedIssue({
      key: 'SUP-101',
      fields: {
        summary: '72V Lithium-Ion Cell Pack Shipment Delayed 11 Days (Port Congestion)',
        status: { name: 'In Progress' },
        labels: ['supplier-delay', 'supplypulse-demo', 'part:BOM-BAT-72V', 'delay-days:11'],
      },
    });
    harness.router.setGraphBehavior(
      {
        mode: 'HEALTHY',
        incidentSummary: '72V Lithium-Ion Cell Pack Shipment Delayed 11 Days (Port Congestion)',
        incidentStatus: 'In Progress',
        delayDays: 11,
        nodes: [
          {
            id: 'incident:SUP-101',
            ari: 'ari:cloud:jira:cloud-e2e-1:issue/SUP-101',
            type: 'INCIDENT',
            key: 'SUP-101',
            label: '72V Lithium-Ion Cell Pack Shipment Delayed 11 Days',
            metadata: { status: 'In Progress', delayDays: 11 },
          },
          {
            id: 'part:BOM-BAT-72V',
            ari: 'ari:cloud:supplypulse:cloud-e2e-1:part/BOM-BAT-72V',
            type: 'PART',
            key: 'BOM-BAT-72V',
            label: 'BOM-BAT-72V',
            metadata: { partNumber: 'BOM-BAT-72V' },
          },
        ],
        edges: [
          {
            id: 'edge:incident:SUP-101:IMPACTS_PART:part:BOM-BAT-72V',
            fromId: 'incident:SUP-101',
            toId: 'part:BOM-BAT-72V',
            relation: 'IMPACTS_PART',
          },
        ],
      },
      'SUP-101',
    );

    const seedRes = await harness.invokeResolver<ResolverResponse<{ summary: { incidentCount: number } }>>(
      rootIndex.controlTowerResolver,
      'seedDemoScenario',
      createResolverRequest('acc-admin', 'cloud-e2e-1', { mode: 'KVS_ONLY' }, { projectKey: 'SUP' }),
    );
    expect(unwrapSuccess(seedRes).summary.incidentCount).toBe(3);

    const statusRes = await harness.invokeResolver<ResolverResponse<{ seeded: boolean }>>(
      rootIndex.controlTowerResolver,
      'getDemoSeedStatus',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {}),
    );
    expect(unwrapSuccess(statusRes).seeded).toBe(true);

    const healthRes = await harness.invokeResolver<ResolverResponse<{ overallStatus: string; dlqSummary: { totalDeadLettered: number } }>>(
      rootIndex.controlTowerResolver,
      'getHealthTelemetry',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {}),
    );
    const health = unwrapSuccess(healthRes);
    expect(health.overallStatus).toBe('DEGRADED');
    expect(health.dlqSummary.totalDeadLettered).toBe(1);

    const graphRes = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
      rootIndex.controlTowerResolver,
      'getIncidentGraph',
      createResolverRequest('acc-admin', 'cloud-e2e-1', { incidentKey: 'SUP-101' }),
    );
    const graphData = unwrapSuccess(graphRes);
    expect(graphData.dataSource).toBe('TEAMWORK_GRAPH');
    expect(graphData.bomDependencies.length).toBe(2);

    const liveComputeRes = await harness.invokeResolver<ResolverResponse<{ assessment: BlastRadiusAssessment; persistedCount: number }>>(
      rootIndex.controlTowerResolver,
      'computeBlastRadius',
      createResolverRequest('acc-admin', 'cloud-e2e-1', { incidentKey: 'SUP-101' }),
    );
    const liveAssessment = unwrapSuccess(liveComputeRes).assessment;
    expect(liveAssessment.effectiveDelayDays).toBe(11);
    expect(liveAssessment.totalUnitsAtRisk).toBe(2035);

    const previewComputeRes = await harness.invokeResolver<ResolverResponse<{ assessment: BlastRadiusAssessment; persistedCount: number }>>(
      rootIndex.controlTowerResolver,
      'computeBlastRadius',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {
        incidentKey: 'SUP-101',
        delayDaysOverride: 15,
      }),
    );
    const previewData = unwrapSuccess(previewComputeRes);
    expect(previewData.assessment.effectiveDelayDays).toBe(15);
    expect(previewData.assessment.totalUnitsAtRisk).toBe(2775);
    expect(previewData.persistedCount).toBe(0);

    // Confirm override did NOT mutate live KVS snapshot
    const storedSup101 = await blastRadiusSnapshotRepo.findByIncident('SUP-101');
    expect(storedSup101.items[0]?.value.delayDays).toBe(11);

    const vendorsRes = await harness.invokeResolver<
      ResolverResponse<Array<{ vendorKey: string; qualificationStatus: string; source: string }>>
    >(
      rootIndex.controlTowerResolver,
      'listAlternateVendors',
      createResolverRequest('acc-admin', 'cloud-e2e-1', { partNumber: 'BOM-BAT-72V' }),
    );
    const vendors = unwrapSuccess(vendorsRes);
    const avlVendors = vendors.filter((v) => v.source === 'CONFLUENCE_AVL');
    expect(avlVendors).toHaveLength(3);
    expect(vendors).toHaveLength(4);
    expect(vendors.some((v) => v.vendorKey === 'VND-UNQUAL-XX')).toBe(false);

    const simPartialRes = await harness.invokeResolver<ResolverResponse<WhatIfExecutiveReport>>(
      rootIndex.controlTowerResolver,
      'simulateWhatIf',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {
        incidentKey: 'SUP-101',
        partNumber: 'BOM-BAT-72V',
        targetVendorKey: 'VND-LG-KR',
        useExpeditedFreight: true,
      }),
    );
    const simFullRes = await harness.invokeResolver<ResolverResponse<WhatIfExecutiveReport>>(
      rootIndex.controlTowerResolver,
      'simulateWhatIf',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {
        incidentKey: 'SUP-101',
        partNumber: 'BOM-BAT-72V',
        targetVendorKey: 'VND-PANASONIC-JP',
        useExpeditedFreight: true,
      }),
    );
    const partialReport = unwrapSuccess(simPartialRes);
    const fullReport = unwrapSuccess(simFullRes);
    expect(partialReport.activeSimulation.capacityCoveragePercent).toBeLessThan(100);
    expect(fullReport.activeSimulation.capacityCoveragePercent).toBe(100);

    const resetRes = await harness.invokeResolver<ResolverResponse<{ reset: boolean }>>(
      rootIndex.controlTowerResolver,
      'resetDemoScenario',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {}, { projectKey: 'SUP' }),
    );
    expect(unwrapSuccess(resetRes).reset).toBe(true);

    const postResetStatus = await harness.invokeResolver<ResolverResponse<{ seeded: boolean }>>(
      rootIndex.controlTowerResolver,
      'getDemoSeedStatus',
      createResolverRequest('acc-admin', 'cloud-e2e-1', {}),
    );
    expect(unwrapSuccess(postResetStatus).seeded).toBe(false);

    // Production records remain untouched and immutable audit logs preserve both SEED and RESET
    const remainingProdBom = await bomDependencyRepo.findByEpic('PROD-500');
    const remainingProdSnap = await blastRadiusSnapshotRepo.findByIncident('PROD-500');
    expect(remainingProdBom.items).toHaveLength(1);
    expect(remainingProdSnap.items).toHaveLength(1);
    expect((await blastRadiusSnapshotRepo.findByIncident('SUP-101')).items).toHaveLength(0);

    const auditLogs = harness.kvs.getEntityRows<{ actionName: string }>('mitigation-audit-log');
    expect(auditLogs.some((a) => a.value.actionName === 'SEED_DEMO_SCENARIO')).toBe(true);
    expect(auditLogs.some((a) => a.value.actionName === 'RESET_DEMO_SCENARIO')).toBe(true);
  });

  it('Scenario 2: Event-driven pipeline, idempotency dedup, and recovery-task loop immunity', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-BAT-72V',
      supplierKey: 'SUPPLIER-CATL-01',
      confluencePageId: '9001',
      epicKey: 'SUP-401',
      dailyUnitRate: 120,
      unitMarginUsd: 185,
      leadTimeDays: 18,
    });
    harness.router.seedIssue({
      key: 'SUP-501',
      fields: {
        summary: 'Port congestion holding BOM-BAT-72V batteries',
        status: { name: 'Open' },
        labels: ['supplier-delay', 'part:BOM-BAT-72V', 'delay-days:9'],
      },
    });

    const triggerRes = await rootIndex.onIssueEvent(
      {
        eventType: 'avi:jira:created:issue',
        cloudId: 'cloud-e2e-2',
        issue: {
          key: 'SUP-501',
          fields: {
            summary: 'Port congestion holding BOM-BAT-72V batteries',
            status: { name: 'Open' },
            labels: ['supplier-delay', 'part:BOM-BAT-72V', 'delay-days:9'],
          },
        },
      },
      { cloudId: 'cloud-e2e-2' },
    );

    expect(triggerRes.status).toBe('ENQUEUED');
    expect(harness.queue.size()).toBe(1);

    const queuedJobs = harness.queue.drain();
    expect(queuedJobs).toHaveLength(1);
    const firstJob = queuedJobs[0]!;

    const consume1: QueueJobResult = await rootIndex.processBlastRadiusJob({
      body: firstJob.body,
      jobId: firstJob.jobId,
      context: { retryContext: { retryCount: 0 } },
    });
    expect(consume1.status).toBe('PROCESSED');
    expect(consume1.persistedSnapshots).toBe(1);

    const snaps = await blastRadiusSnapshotRepo.findByIncident('SUP-501');
    expect(snaps.items).toHaveLength(1);
    expect(snaps.items[0]?.value.delayDays).toBe(9);
    expect(snaps.items[0]?.value.unitsAtRisk).toBe(1080);

    // Re-deliver identical queued job -> idempotency skips without duplicate mutation
    const consume2: QueueJobResult = await rootIndex.processBlastRadiusJob({
      body: firstJob.body,
      jobId: firstJob.jobId,
      context: { retryContext: { retryCount: 0 } },
    });
    expect(consume2.status).toBe('DUPLICATE_SKIPPED');

    // Create recovery tasks on SUP-501 and feed every newly created Jira issue back into onIssueEvent
    const recoveryRes = await harness.invokeAction(
      rootIndex.createRecoveryTasks,
      { incidentKey: 'SUP-501' },
      createActionContext('acc-admin', 'cloud-e2e-2', 'supplypulse-agent'),
    );
    expect(recoveryRes.ok).toBe(true);
    expect(harness.router.createdIssues.length).toBeGreaterThan(0);

    for (const created of harness.router.createdIssues) {
      const loopCheck = await rootIndex.onIssueEvent(
        {
          eventType: 'avi:jira:created:issue',
          cloudId: 'cloud-e2e-2',
          issue: {
            key: created.key,
            fields: created.fields,
          },
        },
        { cloudId: 'cloud-e2e-2' },
      );
      expect(loopCheck).toEqual({
        status: 'IGNORED',
        reason: 'SELF_GENERATED_RECOVERY_ISSUE',
      });
    }

    expect(harness.queue.size()).toBe(0);
  });

  it(
    'Scenario 3: Teamwork Graph 503 trips Circuit Breaker OPEN -> REST Fallback -> HALF_OPEN -> CLOSED recovery',
    { timeout: 15_000 },
    async () => {
      vi.useFakeTimers({ toFake: ['Date'] });

      await bomDependencyRepo.upsert({
        partNumber: 'BOM-BAT-72V',
        supplierKey: 'SUPPLIER-CATL-01',
        confluencePageId: '9001',
        epicKey: 'SUP-401',
        dailyUnitRate: 120,
        unitMarginUsd: 185,
        leadTimeDays: 18,
      });
      harness.router.seedIssue({
        key: 'SUP-101',
        fields: {
          summary: 'Battery container hold',
          status: { name: 'Open' },
          labels: ['supplier-delay', 'part:BOM-BAT-72V', 'delay-days:11'],
        },
      });
      harness.router.setGraphBehavior({
        mode: 'ERROR',
        status: 503,
        message: 'Teamwork Graph unavailable',
      });

      // 3 uncached failures trip circuit breaker to OPEN while returning graceful REST fallback
      for (let i = 1; i <= 3; i += 1) {
        const res = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
          rootIndex.controlTowerResolver,
          'getIncidentGraph',
          createResolverRequest('acc-admin', 'cloud-e2e-3', {
            incidentKey: 'SUP-101',
            bypassCache: true,
          }),
        );
        const graph = unwrapSuccess(res);
        expect(graph.dataSource).toBe('REST_FALLBACK');
        if (i === 3) {
          expect(graph.degradedReason).toBe('TWG_CIRCUIT_OPEN');
        }
      }

      const openHealthRes = await harness.invokeResolver<
        ResolverResponse<{ overallStatus: string; graphEngine: { circuitBreaker: { state: string } } }>
      >(
        rootIndex.controlTowerResolver,
        'getHealthTelemetry',
        createResolverRequest('acc-admin', 'cloud-e2e-3', {}),
      );
      const openHealth = unwrapSuccess(openHealthRes);
      expect(openHealth.graphEngine.circuitBreaker.state).toBe('OPEN');
      expect(openHealth.overallStatus).toBe('CRITICAL');

      const graphCallsBeforeOpenProbe = harness.router.outboundCalls.filter(
        (c) => c.path === '/gateway/api/graphql',
      ).length;

      // While OPEN, calls short-circuit TWG and serve REST_FALLBACK immediately
      const shortCircuitedRes = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
        rootIndex.controlTowerResolver,
        'getIncidentGraph',
        createResolverRequest('acc-admin', 'cloud-e2e-3', {
          incidentKey: 'SUP-101',
          bypassCache: true,
        }),
      );
      expect(unwrapSuccess(shortCircuitedRes).dataSource).toBe('REST_FALLBACK');
      const graphCallsAfterOpenProbe = harness.router.outboundCalls.filter(
        (c) => c.path === '/gateway/api/graphql',
      ).length;
      expect(graphCallsAfterOpenProbe).toBe(graphCallsBeforeOpenProbe);

      // Advance system clock past cooldown and restore healthy Teamwork Graph
      vi.setSystemTime(Date.now() + GRAPH_DEFAULTS.CB_COOLDOWN_MS + 500);
      harness.router.setGraphBehavior({
        mode: 'HEALTHY',
        incidentSummary: 'Battery container hold',
        incidentStatus: 'Open',
        delayDays: 11,
        nodes: [
          {
            id: 'incident:SUP-101',
            ari: 'ari:cloud:jira:cloud-e2e-3:issue/SUP-101',
            type: 'INCIDENT',
            key: 'SUP-101',
            label: 'Battery container hold',
            metadata: { delayDays: 11 },
          },
          {
            id: 'part:BOM-BAT-72V',
            ari: 'ari:cloud:supplypulse:cloud-e2e-3:part/BOM-BAT-72V',
            type: 'PART',
            key: 'BOM-BAT-72V',
            label: 'BOM-BAT-72V',
            metadata: {},
          },
        ],
        edges: [
          {
            id: 'edge:sup101:part',
            fromId: 'incident:SUP-101',
            toId: 'part:BOM-BAT-72V',
            relation: 'IMPACTS_PART',
          },
        ],
      });

      const recoveredRes = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
        rootIndex.controlTowerResolver,
        'getIncidentGraph',
        createResolverRequest('acc-admin', 'cloud-e2e-3', {
          incidentKey: 'SUP-101',
          bypassCache: true,
        }),
      );
      expect(unwrapSuccess(recoveredRes).dataSource).toBe('TEAMWORK_GRAPH');

      const closedHealthRes = await harness.invokeResolver<
        ResolverResponse<{ overallStatus: string; graphEngine: { circuitBreaker: { state: string } } }>
      >(
        rootIndex.controlTowerResolver,
        'getHealthTelemetry',
        createResolverRequest('acc-admin', 'cloud-e2e-3', {}),
      );
      expect(unwrapSuccess(closedHealthRes).graphEngine.circuitBreaker.state).toBe('CLOSED');
    },
  );

  it(
    'Scenario 4: DLQ exhaustion -> RBAC-isolated batch retry -> queue recovery -> HEALTHY transition',
    { timeout: 15_000 },
    async () => {
      await bomDependencyRepo.upsert({
        partNumber: 'BOM-MCU-7740',
        supplierKey: 'SUPPLIER-STM-02',
        confluencePageId: '9002',
        epicKey: 'SUP-401',
        dailyUnitRate: 100,
        unitMarginUsd: 150,
        leadTimeDays: 10,
      });

      // Make Jira transiently 503 on SUP-601 while consuming at retryCount === 3 (exhausted)
      harness.router.setIssueHttpStatusOverride('SUP-601', 503, 'Jira maintenance window');

      const triggerSup601 = await rootIndex.onIssueEvent(
        {
          eventType: 'avi:jira:created:issue',
          cloudId: 'cloud-e2e-4',
          issue: {
            key: 'SUP-601',
            fields: {
              summary: 'MCU fab stoppage',
              labels: ['supplier-delay', 'part:BOM-MCU-7740', 'delay-days:5'],
            },
          },
        },
        { cloudId: 'cloud-e2e-4' },
      );
      expect(triggerSup601.status).toBe('ENQUEUED');
      const drainedSup601 = harness.queue.drain()[0]!;

      const dlqOutcome = await rootIndex.processBlastRadiusJob({
        body: drainedSup601.body,
        jobId: drainedSup601.jobId,
        context: { retryContext: { retryCount: 3 } },
      });
      expect(dlqOutcome).toEqual({
        status: 'DEAD_LETTERED',
        jobId: drainedSup601.jobId,
        incidentKey: 'SUP-601',
        errorCode: 'UPSTREAM_UNAVAILABLE',
      });

      // Enqueue a second DLQ job on restricted SEC-999 where acc-admin lacks EDIT_ISSUES
      await dlqJobRepo.enqueue({
        jobId: 'dlq-sec-999',
        eventType: 'avi:jira:updated:issue',
        incidentKey: 'SEC-999',
        errorCode: 'UPSTREAM_UNAVAILABLE',
        retryCount: 1,
        failedAt: '2026-12-16T10:15:00.000Z',
      });
      harness.router.denyPermissions('acc-admin', 'SEC-999', ['BROWSE_PROJECTS']);

      const degradedHealthRes = await harness.invokeResolver<
        ResolverResponse<{ overallStatus: string; dlqSummary: { totalDeadLettered: number } }>
      >(
        rootIndex.controlTowerResolver,
        'getHealthTelemetry',
        createResolverRequest('acc-admin', 'cloud-e2e-4', {}),
      );
      const degradedHealth = unwrapSuccess(degradedHealthRes);
      expect(degradedHealth.overallStatus).toBe('DEGRADED');
      expect(degradedHealth.dlqSummary.totalDeadLettered).toBe(2);

      // Run batch retry as acc-admin -> SUP-601 succeeds, SEC-999 fails with PERMISSION_DENIED and stays in KVS
      const batchRes = await harness.invokeResolver<
        ResolverResponse<{
          requestedCount: number;
          succeeded: Array<{ incidentKey: string }>;
          failed: Array<{ jobId: string; incidentKey: string; errorCode: string }>;
        }>
      >(
        rootIndex.controlTowerResolver,
        'retryDlqBatch',
        createResolverRequest('acc-admin', 'cloud-e2e-4', { maxBatch: 10 }),
      );
      const batchData = unwrapSuccess(batchRes);
      expect(batchData.requestedCount).toBe(2);
      expect(batchData.succeeded.map((s) => s.incidentKey)).toEqual(['SUP-601']);
      expect(batchData.failed).toEqual([
        expect.objectContaining({
          jobId: 'dlq-sec-999',
          incidentKey: 'SEC-999',
          errorCode: 'PERMISSION_DENIED',
        }),
      ]);
      expect((await dlqJobRepo.getByJobId('dlq-sec-999'))?.value.incidentKey).toBe('SEC-999');

      // Recover SUP-601 Jira REST endpoint and drain/process the requeued job
      harness.router.clearIssueHttpStatusOverride('SUP-601');
      harness.router.seedIssue({
        key: 'SUP-601',
        fields: {
          summary: 'MCU fab stoppage',
          status: { name: 'In Progress' },
          labels: ['supplier-delay', 'part:BOM-MCU-7740', 'delay-days:5'],
        },
      });
      const requeued = harness.queue.drain()[0]!;
      expect(requeued).toBeDefined();
      const replayOutcome = await rootIndex.processBlastRadiusJob({
        body: requeued.body,
        jobId: requeued.jobId,
        context: { retryContext: { retryCount: 0 } },
      });
      expect(replayOutcome.status).toBe('PROCESSED');
      expect(replayOutcome.persistedSnapshots).toBe(1);
      expect((await blastRadiusSnapshotRepo.findByIncident('SUP-601')).items).toHaveLength(1);

      // Verify acc-admin (who lacks EDIT_ISSUES on SEC-999) also fails closed on single dismissDlqJob
      const deniedDismissRes = await harness.invokeResolver<ResolverResponse<{ jobId: string }>>(
        rootIndex.controlTowerResolver,
        'dismissDlqJob',
        createResolverRequest('acc-admin', 'cloud-e2e-4', {
          jobId: 'dlq-sec-999',
          reason: 'Unauthorized dismiss attempt on SEC-999',
        }),
      );
      expect(deniedDismissRes.ok).toBe(false);
      if (!deniedDismissRes.ok) {
        expect(deniedDismissRes.error.code).toBe('PERMISSION_DENIED');
      }

      // Dismiss dlq-sec-999 as authorized superadmin on site + SEC-999 and verify DEGRADED -> HEALTHY transition once queue clears
      harness.router.grantPermissions('acc-superadmin', '*', [
        'BROWSE_PROJECTS',
        'EDIT_ISSUES',
      ]);
      harness.router.grantPermissions('acc-superadmin', 'SEC-999', [
        'BROWSE_PROJECTS',
        'EDIT_ISSUES',
      ]);
      const dismissRes = await harness.invokeResolver<ResolverResponse<{ jobId: string }>>(
        rootIndex.controlTowerResolver,
        'dismissDlqJob',
        createResolverRequest('acc-superadmin', 'cloud-e2e-4', {
          jobId: 'dlq-sec-999',
          reason: 'Escalated manually to security incident owner',
        }),
      );
      expect(unwrapSuccess(dismissRes).jobId).toBe('dlq-sec-999');

      const healthyRes = await harness.invokeResolver<
        ResolverResponse<{ overallStatus: string; dlqSummary: { totalDeadLettered: number } }>
      >(
        rootIndex.controlTowerResolver,
        'getHealthTelemetry',
        createResolverRequest('acc-admin', 'cloud-e2e-4', {}),
      );
      const healthy = unwrapSuccess(healthyRes);
      expect(healthy.dlqSummary.totalDeadLettered).toBe(0);
      expect(healthy.overallStatus).toBe('HEALTHY');
    },
  );

  it('Scenario 5: Rovo MCP end-to-end tool chain, XHTML XSS escaping, PII suppression & bounded payload', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-BAT-72V',
      supplierKey: 'SUPPLIER-CATL-01',
      confluencePageId: '9101',
      epicKey: 'SUP-401',
      dailyUnitRate: 120,
      unitMarginUsd: 185,
      leadTimeDays: 18,
    });
    harness.router.seedConfluencePage({
      id: '9101',
      title: 'BOM-BAT-72V Approved Vendors',
      spaceId: 'space-ops-1',
      spaceKey: 'OPS',
      storageValue:
        '<p>AVL_VENDOR | VND-ALT-FAST | Panasonic Rapid | BOM-BAT-72V | 6 | 2 | 12 | 8500 | 200 | APPROVED | APAC</p>',
    });

    const xssSummary = 'Port congestion <script>alert("xss")</script> & quarantine';
    harness.router.seedIssue({
      key: 'SUP-701',
      fields: {
        summary: xssSummary,
        status: { name: 'Critical' },
        labels: ['supplier-delay', 'part:BOM-BAT-72V', 'delay-days:10'],
      },
    });

    const mcpCtx = createActionContext('acc-mcp', 'cloud-e2e-5', 'supplypulse-mcp');

    const analyzeRes = await harness.invokeAction(
      rootIndex.analyzeBlastRadius,
      { incidentKey: 'SUP-701' },
      mcpCtx,
    );
    expect(analyzeRes.ok).toBe(true);
    expect(analyzeRes.source).toBe('ROVO_MCP');
    if (analyzeRes.ok) {
      expect(analyzeRes.mcpMeta?.toolKey).toBe('analyze-blast-radius');
      expect(analyzeRes.mcpMeta?.auditSource).toBe('ROVO_MCP');
      expect(analyzeRes.mcpMeta?.requiresUserConfirmation).toBe(false);
    }

    const vendorRes = await harness.invokeAction(
      rootIndex.findAlternateVendors,
      { partNumber: 'BOM-BAT-72V', maxLeadTimeDays: 10 },
      mcpCtx,
    );
    expect(vendorRes.ok).toBe(true);
    expect(vendorRes.source).toBe('ROVO_MCP');
    if (vendorRes.ok) {
      expect(vendorRes.mcpMeta?.toolKey).toBe('find-alternate-vendors');
      const payloadData = vendorRes.data as {
        totalQualified: number;
        vendors: Array<{ vendorKey: string; source: string }>;
      };
      expect(payloadData.vendors.filter((v) => v.source === 'CONFLUENCE_AVL').map((v) => v.vendorKey)).toEqual([
        'VND-ALT-FAST',
      ]);
      expect(payloadData.totalQualified).toBe(2);
    }

    const warRoomRes = await harness.invokeAction(
      rootIndex.createWarRoomPage,
      { incidentKey: 'SUP-701', spaceKey: 'OPS' },
      mcpCtx,
    );
    expect(warRoomRes.ok).toBe(true);
    expect(warRoomRes.source).toBe('ROVO_MCP');
    if (warRoomRes.ok) {
      expect(warRoomRes.mcpMeta?.requiresUserConfirmation).toBe(true);
      expect((warRoomRes.data as { remoteLinkAttached: boolean }).remoteLinkAttached).toBe(true);
    }

    const createdPage = harness.router.createdPages[0]!;
    expect(createdPage.storageValue).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(createdPage.storageValue).not.toContain('<script>');

    const tasksRes = await harness.invokeAction(
      rootIndex.createRecoveryTasks,
      { incidentKey: 'SUP-701', targetVendorKey: 'VND-ALT-FAST' },
      mcpCtx,
    );
    expect(tasksRes.ok).toBe(true);
    expect(tasksRes.source).toBe('ROVO_MCP');
    if (tasksRes.ok) {
      expect(tasksRes.mcpMeta?.toolKey).toBe('create-recovery-tasks');
      expect((tasksRes.data as { createdCount: number }).createdCount).toBeGreaterThanOrEqual(2);
    }

    const mcpInfoRes = await harness.invokeResolver<
      ResolverResponse<{
        totalRecentMcpCalls: number;
        recentMcpAuditCalls: Array<Record<string, unknown>>;
      }>
    >(
      rootIndex.controlTowerResolver,
      'getMcpIntegrationInfo',
      createResolverRequest('acc-admin', 'cloud-e2e-5', { recentLimit: 10 }),
    );
    const mcpInfo = unwrapSuccess(mcpInfoRes);
    // 4 actions -> 6 ROVO_MCP audit entries (analyzeBlastRadius + findAlternateVendors + WarRoom recompute & write + Recovery recompute & write)
    expect(mcpInfo.totalRecentMcpCalls).toBe(6);
    const mcpActions = mcpInfo.recentMcpAuditCalls.map((c) => c['actionName']);
    expect(mcpActions).toContain('COMPUTE_BLAST_RADIUS');
    expect(mcpActions).toContain('FIND_ALTERNATE_VENDORS');
    expect(mcpActions).toContain('CREATE_WAR_ROOM_PAGE');
    expect(mcpActions).toContain('CREATE_RECOVERY_TASKS');
    for (const entry of mcpInfo.recentMcpAuditCalls) {
      expect(entry).not.toHaveProperty('actorAccountId');
    }

    // Prove boundMcpPayload truncates > 20 items while keeping aggregate scalars exact
    for (let i = 1; i <= 22; i += 1) {
      await bomDependencyRepo.upsert({
        partNumber: 'BOM-SCALE-22',
        supplierKey: 'SUPPLIER-SCALE',
        confluencePageId: '9101',
        epicKey: `SC-${100 + i}` as JiraKey,
        dailyUnitRate: 10,
        unitMarginUsd: 50,
        leadTimeDays: 7,
      });
    }
    harness.router.seedIssue({
      key: 'SUP-702',
      fields: {
        summary: 'High fan-out disruption',
        labels: ['supplier-delay', 'part:BOM-SCALE-22', 'delay-days:5'],
      },
    });
    const scaledRes = await harness.invokeAction(
      rootIndex.analyzeBlastRadius,
      { incidentKey: 'SUP-702' },
      mcpCtx,
    );
    expect(scaledRes.ok).toBe(true);
    if (scaledRes.ok) {
      expect(scaledRes.mcpMeta?.truncated).toBe(true);
      expect(scaledRes.mcpMeta?.truncatedFields).toContain('assessment.epicImpacts');
      const data = scaledRes.data as { assessment: BlastRadiusAssessment };
      expect(data.assessment.epicImpacts).toHaveLength(20);
      expect(data.assessment.totalImpactedEpics).toBe(22);
    }
  });

  it('Scenario 6: Zero-trust tenant isolation, 403 fail-closed matrix, audit probe & 1:1 UI/backend parity', async () => {
    // 1. Cross-tenant cache isolation
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-BAT-72V',
      supplierKey: 'SUPPLIER-CATL-01',
      confluencePageId: '9001',
      epicKey: 'SUP-401',
      dailyUnitRate: 120,
      unitMarginUsd: 185,
      leadTimeDays: 18,
    });
    harness.router.setGraphBehavior(
      {
        mode: 'HEALTHY',
        incidentSummary: 'Tenant A confidential disruption',
        incidentStatus: 'Open',
        delayDays: 7,
        nodes: [
          {
            id: 'incident:SUP-101',
            ari: 'ari:cloud:jira:cloud-A:issue/SUP-101',
            type: 'INCIDENT',
            key: 'SUP-101',
            label: 'Tenant A confidential disruption',
            metadata: { delayDays: 7 },
          },
          {
            id: 'part:BOM-BAT-72V',
            ari: 'ari:cloud:supplypulse:cloud-A:part/BOM-BAT-72V',
            type: 'PART',
            key: 'BOM-BAT-72V',
            label: 'BOM-BAT-72V',
            metadata: {},
          },
        ],
        edges: [
          {
            id: 'edge:sup101:part',
            fromId: 'incident:SUP-101',
            toId: 'part:BOM-BAT-72V',
            relation: 'IMPACTS_PART',
          },
        ],
      },
      'SUP-101',
    );

    const cloudARes = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
      rootIndex.controlTowerResolver,
      'getIncidentGraph',
      createResolverRequest('acc-admin', 'cloud-A', { incidentKey: 'SUP-101' }),
    );
    expect(unwrapSuccess(cloudARes).incidentSummary).toBe('Tenant A confidential disruption');

    // Switch TWG off for SUP-101 (cloud-B has no Jira issue SUP-101) -> cloud-B must NOT receive cloud-A's cached graph
    harness.router.setGraphBehavior({ mode: 'EMPTY' }, 'SUP-101');
    const cloudBRes = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
      rootIndex.controlTowerResolver,
      'getIncidentGraph',
      createResolverRequest('acc-admin', 'cloud-B', { incidentKey: 'SUP-101' }),
    );
    expect(cloudBRes.ok).toBe(false);
    if (!cloudBRes.ok) {
      expect(cloudBRes.error.code).toBe('NOT_FOUND');
    }

    // 2. Strict 403 AuthZ matrix on SEC-777 + TWG 403 non-tripping guarantee
    harness.router.grantPermissions('acc-limited', '*', ['BROWSE_PROJECTS']);
    harness.router.denyPermissions('acc-limited', 'SEC-777', []);
    harness.router.seedIssue({
      key: 'SEC-777',
      fields: { summary: 'Restricted executive incident', labels: ['supplier-delay'] },
    });
    await mitigationAuditLogRepo.append({
      actorAccountId: 'acc-admin',
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'CONTROL_TOWER',
      targetAri: 'jira:issue:SEC-777',
      status: 'SUCCESS',
      createdAt: '2026-12-16T12:00:00.000Z',
    });

    resetGraphEngineState();
    const callsBeforeForbidden = harness.router.outboundCalls.length;

    const deniedEndpoints: Array<[string, Record<string, unknown>]> = [
      ['getIncidentGraph', { incidentKey: 'SEC-777' }],
      ['getIncidentDetail', { incidentKey: 'SEC-777' }],
      ['computeBlastRadius', { incidentKey: 'SEC-777' }],
      ['simulateWhatIf', { incidentKey: 'SEC-777' }],
      ['createWarRoomPage', { incidentKey: 'SEC-777', spaceKey: 'OPS' }],
      ['createRecoveryTasks', { incidentKey: 'SEC-777' }],
    ];
    for (const [fnKey, payload] of deniedEndpoints) {
      const r = await harness.invokeResolver<ResolverResponse<unknown>>(
        rootIndex.controlTowerResolver,
        fnKey,
        createResolverRequest('acc-limited', 'cloud-sec', payload),
      );
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe('PERMISSION_DENIED');
      }
    }

    const deniedRipple = await harness.invokeResolver<ResolverResponse<unknown>>(
      rootIndex.rippleCardResolver,
      'getIssueRippleContext',
      createResolverRequest('acc-limited', 'cloud-sec', { issueKey: 'SEC-777' }),
    );
    expect(deniedRipple.ok).toBe(false);
    if (!deniedRipple.ok) {
      expect(deniedRipple.error.code).toBe('PERMISSION_DENIED');
    }

    const deniedAction = await harness.invokeAction(
      rootIndex.createRecoveryTasks,
      { incidentKey: 'SEC-777' },
      createActionContext('acc-limited', 'cloud-sec', 'supplypulse-agent'),
    );
    expect(deniedAction.ok).toBe(false);
    if (!deniedAction.ok) {
      expect(deniedAction.error.code).toBe('PERMISSION_DENIED');
    }

    // Verify no circuit breaker trips and no REST fallback leaked on TWG 403
    const callsAfterForbidden = harness.router.outboundCalls.slice(callsBeforeForbidden);
    expect(callsAfterForbidden.some((c) => c.path.includes('/rest/api/3/issue/SEC-777'))).toBe(false);

    // Explicitly verify TWG 403 does not trigger REST fallback or trip breaker even if caller directly calls resolveIncidentGraph
    harness.router.setGraphBehavior(
      { mode: 'GRAPHQL_ERROR', statusCode: 403, message: 'Forbidden' },
      'SUP-101',
    );
    harness.router.grantPermissions('acc-limited', 'SUP-101', ['BROWSE_PROJECTS']);
    const twg403Res = await harness.invokeResolver<ResolverResponse<DependencyGraphResult>>(
      rootIndex.controlTowerResolver,
      'getIncidentGraph',
      createResolverRequest('acc-limited', 'cloud-sec', { incidentKey: 'SUP-101' }),
    );
    expect(twg403Res.ok).toBe(false);
    if (!twg403Res.ok) {
      expect(twg403Res.error.code).toBe('PERMISSION_DENIED');
    }
    const secHealth = unwrapSuccess(
      await harness.invokeResolver<
        ResolverResponse<{ graphEngine: { circuitBreaker: { state: string; totalTrips: number } } }>
      >(
        rootIndex.controlTowerResolver,
        'getHealthTelemetry',
        createResolverRequest('acc-admin', 'cloud-sec', {}),
      ),
    );
    expect(secHealth.graphEngine.circuitBreaker.state).toBe('CLOSED');
    expect(secHealth.graphEngine.circuitBreaker.totalTrips).toBe(0);

    // 3. Audit Log Per-Target IDOR Defense (Hardened in Prompt 20)
    const auditProbeRes = await harness.invokeResolver<
      ResolverResponse<{ items: Array<{ value: { targetAri: string } }> }>
    >(
      rootIndex.controlTowerResolver,
      'listAuditLogs',
      createResolverRequest('acc-limited', 'cloud-sec', { targetAri: 'jira:issue:SEC-777' }),
    );
    expect(auditProbeRes.ok).toBe(false);
    if (!auditProbeRes.ok) {
      expect(auditProbeRes.error.code).toBe('PERMISSION_DENIED');
    }

    // 4. 1:1 UI-to-Backend Resolver Endpoint Parity
    const ctBridgeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'static/control-tower/src/api/bridgeClient.ts'),
      'utf8',
    );
    const rcBridgeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'static/ripple-card/src/api/bridgeClient.ts'),
      'utf8',
    );
    const ctResolverSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/resolvers/controlTower.ts'),
      'utf8',
    );
    const rcResolverSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/resolvers/rippleCard.ts'),
      'utf8',
    );

    const extractCalls = (srcText: string, fnName: string): string[] => {
      const regex = new RegExp(`\\b${fnName}<[^;()]+>\\(\\s*'([^']+)'`, 'g');
      const keys = new Set<string>();
      for (const m of srcText.matchAll(regex)) {
        if (m[1]) keys.add(m[1]);
      }
      return [...keys].sort();
    };
    const extractDefined = (srcText: string): string[] => {
      const keys = new Set<string>();
      for (const m of srcText.matchAll(/resolver\.define\('([^']+)'/g)) {
        if (m[1]) keys.add(m[1]);
      }
      return [...keys].sort();
    };

    const ctInvoked = extractCalls(ctBridgeSrc, 'invokeControlTower');
    const ctDefined = extractDefined(ctResolverSrc);
    expect(ctDefined).toHaveLength(19);
    expect(ctInvoked).toEqual(ctDefined);

    const rcInvoked = extractCalls(rcBridgeSrc, 'invokeRippleCard');
    const rcDefined = extractDefined(rcResolverSrc);
    expect(rcDefined).toHaveLength(4);
    expect(rcInvoked).toEqual(rcDefined);

    // Dynamically confirm every invoked UI endpoint resolves inside the compiled Forge Resolver closures on src/index.ts
    for (const endpointKey of ctInvoked) {
      const resp = await harness.invokeResolver<ResolverResponse<unknown>>(
        rootIndex.controlTowerResolver,
        endpointKey,
        createResolverRequest(undefined, undefined, {}),
      );
      expect(resp.meta.handler).toBe(endpointKey);
      expect(resp.ok).toBe(false);
    }
    for (const endpointKey of rcInvoked) {
      const resp = await harness.invokeResolver<ResolverResponse<unknown>>(
        rootIndex.rippleCardResolver,
        endpointKey,
        createResolverRequest(undefined, undefined, {}),
      );
      expect(resp.meta.handler).toBe(endpointKey);
      expect(resp.ok).toBe(false);
    }
    await expect(
      harness.invokeResolver(
        rootIndex.controlTowerResolver,
        'nonExistentEndpoint',
        createResolverRequest('acc-admin', 'cloud-sec', {}),
      ),
    ).rejects.toThrow("Resolver has no definition for 'nonExistentEndpoint'");

    // 5. Manifest zero-egress permissions audit
    const manifestRaw = fs.readFileSync(path.resolve(process.cwd(), 'manifest.yml'), 'utf8');
    expect(manifestRaw).not.toMatch(/\bexternal:\s*\n\s+fetch:/i);
    expect(manifestRaw).not.toContain('permissions.external.fetch');
  });
});
