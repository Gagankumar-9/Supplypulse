import { route } from '@forge/api';
import type { AuditSource } from '../schemas/domain';
import { mitigationAuditLogRepo } from '../storage/repositories';
import { PermissionDeniedError, ResourceNotFoundError, normalizeError } from './errors';
import { createLogger } from './logger';
import { resilientConfluenceAsUser, resilientJiraAsUser } from './resilientClient';

export type JiraPermissionKey =
  | 'BROWSE_PROJECTS'
  | 'CREATE_ISSUES'
  | 'EDIT_ISSUES'
  | 'ADD_COMMENTS'
  | 'LINK_ISSUES';

interface JiraMyPermissionsResponse {
  readonly permissions?: Readonly<
    Record<
      string,
      {
        readonly id?: string;
        readonly key?: string;
        readonly havePermission?: boolean;
      }
    >
  >;
}

interface ConfluenceSpacesV2Response {
  readonly results?: ReadonlyArray<{
    readonly id: string;
    readonly key: string;
    readonly name: string;
  }>;
}

async function recordDeniedAudit(params: {
  readonly actorAccountId: string;
  readonly actionName: string;
  readonly source: AuditSource;
  readonly targetAri: string;
  readonly correlationId?: string;
}): Promise<void> {
  const logger = createLogger('rbac', params.correlationId);
  try {
    await mitigationAuditLogRepo.append({
      actorAccountId: params.actorAccountId,
      actionName: params.actionName,
      source: params.source,
      targetAri: params.targetAri,
      status: 'DENIED',
      createdAt: new Date().toISOString(),
    });
  } catch (auditErr) {
    logger.warn('rbac_denied_audit_write_failed', {
      actionName: params.actionName,
      source: params.source,
      targetAri: params.targetAri,
      reason: auditErr instanceof Error ? auditErr.message : 'unknown_error',
    });
  }
}

export function requireActorAccountId(
  accountId: string | undefined,
  actionName: string,
  source: AuditSource,
  correlationId?: string,
): string {
  const trimmed = typeof accountId === 'string' ? accountId.trim() : '';
  if (trimmed.length === 0) {
    const logger = createLogger('rbac', correlationId);
    logger.warn('missing_actor_account_id', { actionName, source });
    throw new PermissionDeniedError(
      `Missing authenticated Atlassian user context for ${actionName}.`,
      {
        ...(correlationId !== undefined ? { correlationId } : {}),
        details: { actionName, source },
      },
    );
  }
  return trimmed;
}

export async function assertJiraPermissions(params: {
  readonly required: ReadonlyArray<JiraPermissionKey>;
  readonly projectKey?: string;
  readonly issueKey?: string;
  readonly actorAccountId: string;
  readonly actionName: string;
  readonly source: AuditSource;
  readonly targetAri: string;
  readonly correlationId?: string;
}): Promise<void> {
  const logger = createLogger('rbac', params.correlationId);
  if (params.required.length === 0) {
    return;
  }

  const queryParams = new URLSearchParams({
    permissions: params.required.join(','),
  });
  if (params.projectKey !== undefined && params.projectKey.trim().length > 0) {
    queryParams.set('projectKey', params.projectKey.trim());
  }
  if (params.issueKey !== undefined && params.issueKey.trim().length > 0) {
    queryParams.set('issueKey', params.issueKey.trim());
  }

  let permissionsMap: JiraMyPermissionsResponse['permissions'];
  try {
    const response = await resilientJiraAsUser<JiraMyPermissionsResponse>(
      route`/rest/api/3/mypermissions?${queryParams}`,
      undefined,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        operationName: 'rbac_jira_mypermissions',
      },
    );
    permissionsMap = response.data.permissions;
  } catch (err) {
    const normalized = normalizeError(err, params.correlationId);
    if (normalized instanceof PermissionDeniedError) {
      await recordDeniedAudit(params);
    }
    throw normalized;
  }

  const missing = params.required.filter(
    (permKey) => permissionsMap?.[permKey]?.havePermission !== true,
  );

  if (missing.length > 0) {
    logger.warn('jira_permissions_denied', {
      actionName: params.actionName,
      source: params.source,
      missingPermissions: missing,
      ...(params.projectKey !== undefined ? { projectKey: params.projectKey } : {}),
      ...(params.issueKey !== undefined ? { issueKey: params.issueKey } : {}),
    });

    await recordDeniedAudit(params);

    throw new PermissionDeniedError(
      `Missing required Jira permission(s): ${missing.join(', ')}.`,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        details: { missingPermissions: missing, actionName: params.actionName },
      },
    );
  }
}

export async function assertConfluenceSpaceAccess(params: {
  readonly spaceKey: string;
  readonly actorAccountId: string;
  readonly actionName: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<{ spaceId: string; spaceKey: string; name: string }> {
  const logger = createLogger('rbac', params.correlationId);
  const trimmedKey = params.spaceKey.trim();
  const targetAri = `ari:cloud:confluence::space/${trimmedKey}`;

  const queryParams = new URLSearchParams({ keys: trimmedKey });

  let spacesResponse: ConfluenceSpacesV2Response;
  try {
    const response = await resilientConfluenceAsUser<ConfluenceSpacesV2Response>(
      route`/wiki/api/v2/spaces?${queryParams}`,
      undefined,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        operationName: 'rbac_confluence_space_access',
      },
    );
    spacesResponse = response.data;
  } catch (err) {
    const normalized = normalizeError(err, params.correlationId);
    if (normalized instanceof PermissionDeniedError) {
      await recordDeniedAudit({
        actorAccountId: params.actorAccountId,
        actionName: params.actionName,
        source: params.source,
        targetAri,
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
      });
    }
    throw normalized;
  }

  const matchedSpace = spacesResponse.results?.find((space) => space.key === trimmedKey);
  if (!matchedSpace) {
    logger.warn('confluence_space_inaccessible_or_missing', {
      actionName: params.actionName,
      source: params.source,
      spaceKey: trimmedKey,
    });

    await recordDeniedAudit({
      actorAccountId: params.actorAccountId,
      actionName: params.actionName,
      source: params.source,
      targetAri,
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });

    throw new ResourceNotFoundError(
      `Confluence space '${trimmedKey}' was not found or is not accessible.`,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        details: { spaceKey: trimmedKey, actionName: params.actionName },
      },
    );
  }

  return {
    spaceId: matchedSpace.id,
    spaceKey: matchedSpace.key,
    name: matchedSpace.name,
  };
}
