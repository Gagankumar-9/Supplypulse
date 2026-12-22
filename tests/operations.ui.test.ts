import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMcpClientConfigSnippet } from '../src/actions/mcpMetadata';
import type {
  MitigationAuditLog,
  StoredRecord,
  SystemHealthReport,
} from '../static/control-tower/src/types/controlTower';
import {
  MAX_DLQ_BATCH_SIZE,
  assertConfigSnippetSecretFree,
  buildSanitizedAuditCsv,
  computeRingArcGeometry,
  escapeCsvCell,
  getAuditStatusNeonHex,
  getBreakerNeonToken,
  getHealthNeonToken,
  getMcpVerbNeonHex,
  summarizeHealthPosture,
  validateDismissReason,
  validateDlqBatchFilters,
} from '../static/control-tower/src/utils/operationsModel';

describe('Prompt 18 — Neon Operations Tab, DLQ Recovery, Audit CSV & MCP Registry', () => {
  it('neutralizes CSV formula triggers, escapes RFC-4180 quotes/commas, and strips actorAccountId PII', () => {
    expect(escapeCsvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(escapeCsvCell('+CMD|calc')).toBe(`"'+CMD|calc"`);
    expect(escapeCsvCell('-1+1')).toBe(`"'-1+1"`);
    expect(escapeCsvCell('@IMPORTXML')).toBe(`"'@IMPORTXML"`);
    expect(escapeCsvCell('\t=x')).toBe(`"'\t=x"`);
    expect(escapeCsvCell('\r=x')).toBe(`"'\r=x"`);
    expect(escapeCsvCell('hello "world", foo')).toBe('"hello ""world"", foo"');

    const records: StoredRecord<MitigationAuditLog>[] = [
      {
        key: 'audit:1',
        value: {
          actorAccountId: '712020:secret-pii-account-id',
          actionName: '=HYPERLINK("evil","click")',
          source: 'ROVO_MCP',
          targetAri: 'jira:issue:SUP-101, "critical"',
          status: 'SUCCESS',
          createdAt: '2026-12-16T10:00:00.000Z',
        },
      },
    ];

    const csv = buildSanitizedAuditCsv(records);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('createdAt,actionName,source,status,targetAri');
    expect(lines[1]).toContain(`"'=HYPERLINK(""evil"",""click"")"`);
    expect(lines[1]).toContain('"jira:issue:SUP-101, ""critical"""');
    expect(csv).not.toContain('712020:secret-pii-account-id');
    expect(csv).not.toContain('actorAccountId');
  });

  it('validates DLQ dismissal reasons and batch retry filters strictly', () => {
    expect(validateDismissReason('  ')).toMatchObject({ valid: false });
    expect(validateDismissReason('ab')).toMatchObject({ valid: false });
    expect(validateDismissReason('x'.repeat(201))).toMatchObject({ valid: false });
    expect(validateDismissReason('  Confirmed resolved via manual sync  ')).toEqual({
      valid: true,
      reason: 'Confirmed resolved via manual sync',
    });

    expect(
      validateDlqBatchFilters({
        incidentKey: 'sup-101',
        errorCode: 'UPSTREAM_UNAVAILABLE',
        maxBatch: MAX_DLQ_BATCH_SIZE,
      }),
    ).toEqual({
      valid: true,
      incidentKey: 'SUP-101',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      maxBatch: 10,
    });

    expect(
      validateDlqBatchFilters({
        incidentKey: 'bad_key',
        errorCode: '',
        maxBatch: 5,
      }).valid,
    ).toBe(false);

    expect(
      validateDlqBatchFilters({
        incidentKey: 'SUP-101',
        errorCode: '',
        maxBatch: 11,
      }).valid,
    ).toBe(false);

    expect(
      validateDlqBatchFilters({
        incidentKey: '',
        errorCode: '',
        maxBatch: 0,
      }).valid,
    ).toBe(false);
  });

  it('summarizes health posture across null/HEALTHY/DEGRADED/CRITICAL states and maps Prompt 14 neon tokens', () => {
    const nullPosture = summarizeHealthPosture(null);
    expect(nullPosture.overallStatus).toBe('UNKNOWN');
    expect(nullPosture.healthScorePct).toBe(0);
    expect(nullPosture.resolverErrorRatePct).toBe(0);
    expect(Number.isNaN(nullPosture.cacheHitRatePct)).toBe(false);

    const makeHealth = (
      status: SystemHealthReport['overallStatus'],
      dlqCount: number,
      totalCalls: number,
      errorCount: number,
    ): SystemHealthReport => ({
      overallStatus: status,
      healthReasons: [`State: ${status}`],
      telemetry: {
        totalCalls,
        successCount: totalCalls - errorCount,
        errorCount,
        avgDurationMs: 42,
        p95DurationMs: 115,
        lastErrorCode: errorCount > 0 ? 'UPSTREAM_UNAVAILABLE' : null,
        startedAt: '2026-12-16T09:00:00.000Z',
      },
      graphEngine: {
        circuitBreaker: {
          name: 'teamwork-graph',
          state: status === 'CRITICAL' ? 'OPEN' : status === 'DEGRADED' ? 'HALF_OPEN' : 'CLOSED',
          consecutiveFailures: status === 'CRITICAL' ? 3 : 0,
          failureThreshold: 3,
          totalTrips: status === 'CRITICAL' ? 1 : 0,
        },
        cache: {
          size: 5,
          maxEntries: 200,
          hits: 16,
          misses: 4,
          hitRate: 0.8,
        },
      },
      pipelineMetrics: {
        triggersReceived: 12,
        triggersEnqueued: 5,
        triggersIgnored: 7,
        jobsProcessed: 4,
        jobsDuplicateSkipped: 1,
        jobsRetried: 1,
        jobsDeadLettered: dlqCount,
        dlqManualRetries: 0,
        dlqDismissals: 0,
      },
      dlqSummary: {
        totalDeadLettered: dlqCount,
        affectedIncidentCount: dlqCount > 0 ? 1 : 0,
        byErrorCode: dlqCount > 0 ? { UPSTREAM_UNAVAILABLE: dlqCount } : {},
        oldestFailedAt: null,
        newestFailedAt: null,
      },
      storageCounts: {
        bomDependencies: 6,
        snapshots: 4,
        auditLogs: 9,
        dlqJobs: dlqCount,
      },
      securityPosture: {
        zeroExternalEgress: true,
        authMode: 'asUser',
        rbacEnforced: true,
        auditLogImmutable: true,
      },
    });

    const healthy = summarizeHealthPosture(makeHealth('HEALTHY', 0, 0, 0));
    expect(healthy.overallStatus).toBe('HEALTHY');
    expect(healthy.healthScorePct).toBe(100);
    expect(healthy.resolverErrorRatePct).toBe(0);
    expect(healthy.cacheHitRatePct).toBe(80);
    expect(healthy.securityBadges.every((b) => b.verified)).toBe(true);

    const degraded = summarizeHealthPosture(makeHealth('DEGRADED', 2, 10, 1));
    expect(degraded.overallStatus).toBe('DEGRADED');
    expect(degraded.dlqRatioPct).toBe(20);
    expect(degraded.resolverErrorRatePct).toBe(10);

    const critical = summarizeHealthPosture(makeHealth('CRITICAL', 12, 10, 5));
    expect(critical.overallStatus).toBe('CRITICAL');
    expect(critical.dlqRatioPct).toBe(100);
    expect(critical.healthScorePct).toBeLessThanOrEqual(42);

    expect(getHealthNeonToken('HEALTHY').accentHex).toBe('#00F5A0');
    expect(getHealthNeonToken('DEGRADED').accentHex).toBe('#FFB020');
    expect(getHealthNeonToken('CRITICAL').accentHex).toBe('#FF3B6B');
    expect(getHealthNeonToken('UNKNOWN').accentHex).toBe('#38BDF8');

    expect(getBreakerNeonToken('CLOSED').accentHex).toBe('#00F5A0');
    expect(getBreakerNeonToken('HALF_OPEN').accentHex).toBe('#FFB020');
    expect(getBreakerNeonToken('OPEN').accentHex).toBe('#FF3B6B');
    expect(getBreakerNeonToken('UNKNOWN').accentHex).toBe('#38BDF8');

    expect(getAuditStatusNeonHex('SUCCESS')).toBe('#00F5A0');
    expect(getAuditStatusNeonHex('DENIED')).toBe('#FFB020');
    expect(getAuditStatusNeonHex('FAILED')).toBe('#FF3B6B');
    expect(getAuditStatusNeonHex('OTHER')).toBe('#38BDF8');

    expect(getMcpVerbNeonHex('GET')).toBe('#00E5FF');
    expect(getMcpVerbNeonHex('CREATE')).toBe('#FFB020');

    expect(computeRingArcGeometry(-20, 36).clampedPct).toBe(0);
    expect(computeRingArcGeometry(150, 36).clampedPct).toBe(100);
    expect(computeRingArcGeometry(Number.NaN, 36).clampedPct).toBe(0);
    expect(computeRingArcGeometry(Number.POSITIVE_INFINITY, 36).clampedPct).toBe(0);
    const halfRing = computeRingArcGeometry(50, 36);
    expect(halfRing.clampedPct).toBe(50);
    expect(halfRing.dashOffset).toBeCloseTo(halfRing.circumference / 2, 2);
  });

  it('approves clean MCP config snippets and blocks Bearer, api_key, client_secret, and JWT leaks', () => {
    const cleanSnippet = buildMcpClientConfigSnippet('demo-uuid-1234');
    expect(assertConfigSnippetSecretFree(cleanSnippet)).toBe(true);

    expect(assertConfigSnippetSecretFree('{"headers":{"Authorization":"Bearer tok123"}}')).toBe(
      false,
    );
    expect(assertConfigSnippetSecretFree('{"api_key":"secret-val"}')).toBe(false);
    expect(assertConfigSnippetSecretFree('{"client_secret":"topsecret"}')).toBe(false);
    expect(
      assertConfigSnippetSecretFree(
        '{"token":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signature"}',
      ),
    ).toBe(false);
    expect(assertConfigSnippetSecretFree('')).toBe(false);
  });

  it('passes Forge CSP, zero-stub, and full 4-tab App integration audit', () => {
    const ctSrcRoot = path.resolve(process.cwd(), 'static/control-tower/src');
    const filesToAudit = [
      path.join(ctSrcRoot, 'utils/operationsModel.ts'),
      path.join(ctSrcRoot, 'components/SystemHealthPanel.tsx'),
      path.join(ctSrcRoot, 'components/DlqRecoveryPanel.tsx'),
      path.join(ctSrcRoot, 'components/AuditLogExplorer.tsx'),
      path.join(ctSrcRoot, 'components/McpIntegrationPanel.tsx'),
      path.join(ctSrcRoot, 'components/AuditHealthTab.tsx'),
    ];

    for (const filePath of filesToAudit) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|new\s+Function|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }

    const appTsx = fs.readFileSync(path.join(ctSrcRoot, 'App.tsx'), 'utf8');
    expect(appTsx).toContain('<AuditHealthTab');
    expect(appTsx).not.toContain('sp-tab-readiness-card');
  });
});
