import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import * as rootIndex from '../src/index';
import type { ResolverResponse } from '../src/resolvers/router';
import { parseTargetAriAuthzBinding } from '../src/resolvers/shared';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { ValidationError } from '../src/security/errors';
import { mitigationAuditLogRepo } from '../src/storage/repositories';
import { createResolverRequest, getTestHarness } from './helpers/forgeHarness';

const harness = getTestHarness();

describe('Prompt 20 — Security Hardening, Lazy Bridge Isolation & Preflight Readiness', () => {
  beforeEach(() => {
    harness.resetAll();
    resetTelemetry();
  });

  it('strictly validates Jira issue/project ARIs in parseTargetAriAuthzBinding and rejects malformed keys', () => {
    expect(
      parseTargetAriAuthzBinding('jira:issue:SUP-101', { projectKey: 'OPS', cloudId: 'c1' }),
    ).toEqual({
      issueKey: 'SUP-101',
      targetAri: 'jira:issue:SUP-101',
    });

    expect(
      parseTargetAriAuthzBinding('jira:project:MFG', { projectKey: 'OPS', cloudId: 'c1' }),
    ).toEqual({
      projectKey: 'MFG',
      targetAri: 'jira:project:MFG',
    });

    expect(() =>
      parseTargetAriAuthzBinding('jira:issue:SUP-101/../../etc', { cloudId: 'c1' }),
    ).toThrow(ValidationError);
    expect(() =>
      parseTargetAriAuthzBinding('jira:issue:bad-key', { cloudId: 'c1' }),
    ).toThrow(ValidationError);
    expect(() =>
      parseTargetAriAuthzBinding('jira:project:invalid-proj!', { cloudId: 'c1' }),
    ).toThrow(ValidationError);

    expect(
      parseTargetAriAuthzBinding('supplypulse:part:BOM-BAT-72V', {
        projectKey: 'SUP',
        cloudId: 'c1',
      }),
    ).toEqual({
      projectKey: 'SUP',
      targetAri: 'supplypulse:part:BOM-BAT-72V',
    });

    expect(
      parseTargetAriAuthzBinding('confluence:page:101', {
        issueKey: 'SUP-101',
        cloudId: 'c1',
      }),
    ).toEqual({
      issueKey: 'SUP-101',
      targetAri: 'confluence:page:101',
    });

    expect(parseTargetAriAuthzBinding(undefined, { cloudId: 'c-tenant' })).toEqual({
      targetAri: 'jira:site:c-tenant',
    });
  });

  it('closes listAuditLogs cross-project IDOR on jira:issue:* and jira:project:* filters', async () => {
    await mitigationAuditLogRepo.append({
      actorAccountId: 'acc-admin',
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'CONTROL_TOWER',
      targetAri: 'jira:issue:SEC-777',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:00:00.000Z',
    });
    await mitigationAuditLogRepo.append({
      actorAccountId: 'acc-admin',
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'CONTROL_TOWER',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:05:00.000Z',
    });

    // Limited user can browse site & SUP-101, but is explicitly denied SEC project and SEC-777
    harness.router.grantPermissions('acc-limited', '*', ['BROWSE_PROJECTS']);
    harness.router.grantPermissions('acc-limited', 'SUP-101', ['BROWSE_PROJECTS']);
    harness.router.denyPermissions('acc-limited', 'SEC', []);
    harness.router.denyPermissions('acc-limited', 'SEC-777', []);

    const kvsSpy = vi.spyOn(mitigationAuditLogRepo, 'findByTarget');

    const deniedIssueRes = await harness.invokeResolver<ResolverResponse<unknown>>(
      rootIndex.controlTowerResolver,
      'listAuditLogs',
      createResolverRequest('acc-limited', 'cloud-sec', { targetAri: 'jira:issue:SEC-777' }),
    );
    expect(deniedIssueRes.ok).toBe(false);
    if (!deniedIssueRes.ok) {
      expect(deniedIssueRes.error.code).toBe('PERMISSION_DENIED');
    }

    const deniedProjectRes = await harness.invokeResolver<ResolverResponse<unknown>>(
      rootIndex.controlTowerResolver,
      'listAuditLogs',
      createResolverRequest('acc-limited', 'cloud-sec', { targetAri: 'jira:project:SEC' }),
    );
    expect(deniedProjectRes.ok).toBe(false);
    if (!deniedProjectRes.ok) {
      expect(deniedProjectRes.error.code).toBe('PERMISSION_DENIED');
    }

    expect(kvsSpy).not.toHaveBeenCalled();

    const traversalRes = await harness.invokeResolver<ResolverResponse<unknown>>(
      rootIndex.controlTowerResolver,
      'listAuditLogs',
      createResolverRequest('acc-limited', 'cloud-sec', {
        targetAri: 'jira:issue:SUP-101/../../etc',
      }),
    );
    expect(traversalRes.ok).toBe(false);
    if (!traversalRes.ok) {
      expect(traversalRes.error.code).toBe('VALIDATION_ERROR');
    }

    const allowedRes = await harness.invokeResolver<
      ResolverResponse<{ items: Array<{ value: { targetAri: string } }> }>
    >(
      rootIndex.controlTowerResolver,
      'listAuditLogs',
      createResolverRequest('acc-limited', 'cloud-sec', { targetAri: 'jira:issue:SUP-101' }),
    );
    expect(allowedRes.ok).toBe(true);
    if (allowedRes.ok) {
      expect(allowedRes.data.items).toHaveLength(1);
      expect(allowedRes.data.items[0]?.value.targetAri).toBe('jira:issue:SUP-101');
    }
  });

  it('keeps production bridgeClient lean, dynamically lazy-loading localPreviewAdapter on localhost only', () => {
    const bridgePath = path.resolve(
      process.cwd(),
      'static/control-tower/src/api/bridgeClient.ts',
    );
    const bridgeSrc = fs.readFileSync(bridgePath, 'utf8');
    const lineCount = bridgeSrc.split(/\r?\n/).length;

    expect(lineCount).toBeLessThan(450);
    expect(bridgeSrc).toContain("import('./localPreviewAdapter')");
    expect(bridgeSrc).not.toMatch(/PREVIEW_VENDORS_BY_PART|PREVIEW_INITIAL_DLQ|dlq-demo-voltdrive-001/);
    expect(bridgeSrc).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML|https?:\/\//i);
  });

  it(
    'passes automated security, CSP, bundle, and Forge manifest preflight checks',
    { timeout: 15_000 },
    () => {
      const output = execFileSync(process.execPath, ['scripts/preflight.mjs'], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });

      expect(output).toContain('0 FAIL');
      expect(output).toContain('Manifest Zero-Egress');
      expect(output).toContain('UI Bundles & CSP Integrity');
      expect(output).toContain('localPreviewAdapter-');
    },
  );
});
