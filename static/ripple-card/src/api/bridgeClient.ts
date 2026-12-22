import type {
  CreateRecoveryTasksResult,
  CreateWarRoomPageResult,
  IssueAuditHistoryResult,
  IssueRippleContextResult,
  MitigationAuditLog,
  ResolverMeta,
  ResolverResponse,
  StoredRecord,
} from '../types/rippleCard';
import { isSafeAtlassianUrl } from '../utils/rippleModel';

export type ColorMode = 'light' | 'dark';

/**
 * Returns true ONLY when running top-level in localhost / 127.0.0.1 outside Jira iframes.
 * Inside Jira Cloud iframes (`window.self !== window.top`), ALWAYS returns false.
 */
export function isStandaloneLocalPreview(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    if (window.self !== window.top) {
      return false;
    }
    const host = window.location.hostname;
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

let bridgeModulePromise: Promise<typeof import('@forge/bridge')> | null = null;

async function loadForgeBridge(): Promise<typeof import('@forge/bridge')> {
  if (!bridgeModulePromise) {
    bridgeModulePromise = import('@forge/bridge');
  }
  return bridgeModulePromise;
}

export async function initAtlassianTheme(): Promise<ColorMode> {
  if (isStandaloneLocalPreview()) {
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const mode: ColorMode = prefersDark ? 'dark' : 'light';
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-color-mode', mode);
    }
    return mode;
  }

  try {
    const { view } = await loadForgeBridge();
    await view.theme.enable();
  } catch {
    // Non-fatal fallback
  }
  const attr =
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-color-mode')
      : null;
  return attr === 'dark' ? 'dark' : 'light';
}

export function setStandaloneColorMode(mode: ColorMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-color-mode', mode);
  }
}

export async function openSafeAtlassianUrl(url: string): Promise<boolean> {
  if (!isSafeAtlassianUrl(url)) {
    return false;
  }
  if (isStandaloneLocalPreview()) {
    return false;
  }
  const { router } = await loadForgeBridge();
  await router.open(url);
  return true;
}

const PREVIEW_AUDIT_LOGS: StoredRecord<MitigationAuditLog>[] = [
  {
    key: 'audit:rc-101',
    value: {
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'ASYNC_QUEUE',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:05:00.000Z',
    },
  },
  {
    key: 'audit:rc-102',
    value: {
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'ASYNC_QUEUE',
      targetAri: 'jira:issue:SUP-102',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:04:00.000Z',
    },
  },
];

const PREVIEW_CONTEXTS: Readonly<Record<string, IssueRippleContextResult>> = {
  'SUP-101': {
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
          computedAt: '2026-12-16T10:05:00.000Z',
        },
      },
    ],
    bomDependencies: [
      {
        key: 'bom:BOM-BAT-72V:SUPPLIER-CATL-01:SUP-401',
        value: {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          confluencePageId: 'demo-avl-bat-72v',
          epicKey: 'SUP-401',
          dailyUnitRate: 120,
          unitMarginUsd: 185,
          leadTimeDays: 18,
        },
      },
      {
        key: 'bom:BOM-BAT-72V:SUPPLIER-CATL-01:SUP-402',
        value: {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          confluencePageId: 'demo-avl-bat-72v',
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
  },
  'SUP-401': {
    issueKey: 'SUP-401',
    role: 'EPIC',
    snapshots: [
      {
        key: 'snap:SUP-101:BOM-BAT-72V',
        value: {
          incidentKey: 'SUP-101',
          partNumber: 'BOM-BAT-72V',
          severity: 'CRITICAL',
          delayDays: 11,
          unitsAtRisk: 1320,
          revenueAtRiskUsd: 244_200,
          computedAt: '2026-12-16T10:05:00.000Z',
        },
      },
      {
        key: 'snap:SUP-102:BOM-MCU-7740',
        value: {
          incidentKey: 'SUP-102',
          partNumber: 'BOM-MCU-7740',
          severity: 'HIGH',
          delayDays: 6,
          unitsAtRisk: 720,
          revenueAtRiskUsd: 133_200,
          computedAt: '2026-12-16T10:04:00.000Z',
        },
      },
    ],
    bomDependencies: [
      {
        key: 'bom:BOM-BAT-72V:SUPPLIER-CATL-01:SUP-401',
        value: {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          confluencePageId: 'demo-avl-bat-72v',
          epicKey: 'SUP-401',
          dailyUnitRate: 120,
          unitMarginUsd: 185,
          leadTimeDays: 18,
        },
      },
      {
        key: 'bom:BOM-MCU-7740:SUPPLIER-STM-02:SUP-401',
        value: {
          partNumber: 'BOM-MCU-7740',
          supplierKey: 'SUPPLIER-STM-02',
          confluencePageId: 'demo-avl-mcu-7740',
          epicKey: 'SUP-401',
          dailyUnitRate: 120,
          unitMarginUsd: 185,
          leadTimeDays: 14,
        },
      },
    ],
    totalUnitsAtRisk: 2040,
    totalRevenueAtRiskUsd: 377_400,
    highestSeverity: 'CRITICAL',
  },
  'SUPPLIER-CATL-01': {
    issueKey: 'SUPPLIER-CATL-01',
    role: 'SUPPLIER',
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
          computedAt: '2026-12-16T10:05:00.000Z',
        },
      },
    ],
    bomDependencies: [
      {
        key: 'bom:BOM-BAT-72V:SUPPLIER-CATL-01:SUP-401',
        value: {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          confluencePageId: 'demo-avl-bat-72v',
          epicKey: 'SUP-401',
          dailyUnitRate: 120,
          unitMarginUsd: 185,
          leadTimeDays: 18,
        },
      },
      {
        key: 'bom:BOM-BAT-72V:SUPPLIER-CATL-01:SUP-402',
        value: {
          partNumber: 'BOM-BAT-72V',
          supplierKey: 'SUPPLIER-CATL-01',
          confluencePageId: 'demo-avl-bat-72v',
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
  },
  'GEN-900': {
    issueKey: 'GEN-900',
    role: 'UNMAPPED',
    snapshots: [],
    bomDependencies: [],
    totalUnitsAtRisk: 0,
    totalRevenueAtRiskUsd: 0,
    highestSeverity: null,
  },
};

function makePreviewMeta(handler: string): ResolverMeta {
  return {
    correlationId: `rc-preview-${Date.now().toString(36)}`,
    durationMs: 14,
    timestamp: new Date().toISOString(),
    handler,
  };
}

function handleLocalPreviewInvoke<T>(
  endpoint: string,
  payload: Record<string, unknown>,
): ResolverResponse<T> {
  const meta = makePreviewMeta(endpoint);

  if (endpoint === 'getIssueRippleContext') {
    const issueKey = String(payload.issueKey ?? 'SUP-101');
    const match = PREVIEW_CONTEXTS[issueKey] ?? {
      issueKey,
      role: 'UNMAPPED' as const,
      snapshots: [],
      bomDependencies: [],
      totalUnitsAtRisk: 0,
      totalRevenueAtRiskUsd: 0,
      highestSeverity: null,
    };
    return { ok: true, data: match as T, meta };
  }

  if (endpoint === 'getIssueAuditHistory') {
    const issueKey = String(payload.issueKey ?? 'SUP-101');
    const limit = typeof payload.limit === 'number' ? payload.limit : 20;
    const filtered = PREVIEW_AUDIT_LOGS.filter(
      (entry) =>
        entry.value.targetAri === `jira:issue:${issueKey}` ||
        (issueKey === 'SUP-401' && entry.value.targetAri === 'jira:issue:SUP-101') ||
        (issueKey === 'SUPPLIER-CATL-01' && entry.value.targetAri === 'jira:issue:SUP-101'),
    ).slice(0, limit);
    const result: IssueAuditHistoryResult = {
      issueKey,
      items: filtered,
    };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'createWarRoomPage') {
    const nowIso = new Date().toISOString();
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const spaceKey = String(payload.spaceKey ?? 'OPS');
    const pageId = String(99400 + PREVIEW_AUDIT_LOGS.length);
    const title =
      typeof payload.title === 'string' && payload.title.trim().length > 0
        ? payload.title.trim()
        : `[SupplyPulse War Room] ${incidentKey} — CRITICAL Supply Disruption`;

    PREVIEW_AUDIT_LOGS.unshift({
      key: `audit:rc:${nowIso}`,
      value: {
        actionName: 'CREATE_WAR_ROOM_PAGE',
        source: 'RIPPLE_CARD',
        targetAri: `jira:issue:${incidentKey}`,
        status: 'SUCCESS',
        createdAt: nowIso,
      },
    });

    const result: CreateWarRoomPageResult = {
      pageId,
      title,
      spaceKey,
      spaceId: `space-${spaceKey.toLowerCase()}`,
      webUrl: `/wiki/spaces/${spaceKey}/pages/${pageId}`,
      remoteLinkAttached: true,
      incidentKey,
      overallSeverity: 'CRITICAL',
      totalRevenueAtRiskUsd: 415_800,
    };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'createRecoveryTasks') {
    const nowIso = new Date().toISOString();
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const projectKey = incidentKey.split('-')[0] ?? 'SUP';
    const targetVendorKey =
      typeof payload.targetVendorKey === 'string' && payload.targetVendorKey.trim().length > 0
        ? payload.targetVendorKey.trim()
        : null;

    PREVIEW_AUDIT_LOGS.unshift({
      key: `audit:rc:rec:${nowIso}`,
      value: {
        actionName: 'CREATE_RECOVERY_TASKS',
        source: 'RIPPLE_CARD',
        targetAri: `jira:issue:${incidentKey}`,
        status: 'SUCCESS',
        createdAt: nowIso,
      },
    });

    const result: CreateRecoveryTasksResult = {
      incidentKey,
      projectKey,
      createdCount: 3,
      createdTasks: [
        {
          issueKey: `${projectKey}-851`,
          issueId: '18510',
          summary: targetVendorKey
            ? `[SupplyPulse] Expedite alternate supply via ${targetVendorKey} for ${incidentKey}`
            : `[SupplyPulse] Escalate supplier recovery ETA for ${incidentKey}`,
          priorityName: 'Highest',
          labels: ['supplypulse-recovery', 'supplypulse-auto-generated', 'supplypulse-mitigation'],
          linkedToIncident: true,
        },
        {
          issueKey: `${projectKey}-852`,
          issueId: '18511',
          summary: `[SupplyPulse] Align production buffer & war-room owners for ${incidentKey}`,
          priorityName: 'Highest',
          labels: ['supplypulse-recovery', 'supplypulse-auto-generated', 'supplypulse-mitigation'],
          linkedToIncident: true,
        },
        {
          issueKey: `${projectKey}-853`,
          issueId: '18512',
          summary: `[SupplyPulse] Re-baseline SUP-401 assembly schedule`,
          priorityName: 'Highest',
          labels: ['supplypulse-recovery', 'supplypulse-auto-generated', 'supplypulse-mitigation'],
          linkedToIncident: true,
          linkedEpicKey: 'SUP-401',
        },
      ],
      linkedVendorKey: targetVendorKey,
    };
    return { ok: true, data: result as T, meta };
  }

  return {
    ok: false,
    error: {
      code: 'NOT_FOUND',
      message: `Preview adapter has no mock for "${endpoint}".`,
      retryable: false,
      correlationId: meta.correlationId,
    },
    meta,
  };
}

export async function invokeRippleCard<T>(
  endpoint: string,
  payload?: Record<string, unknown>,
): Promise<ResolverResponse<T>> {
  const safePayload = payload ?? {};
  if (isStandaloneLocalPreview()) {
    return handleLocalPreviewInvoke<T>(endpoint, safePayload);
  }
  const { invoke } = await loadForgeBridge();
  const raw = await invoke<ResolverResponse<T>>(endpoint, safePayload);
  if (typeof raw === 'object' && raw !== null && 'body' in raw) {
    return (raw as { readonly body: ResolverResponse<T> }).body;
  }
  return raw;
}

export function fetchIssueRippleContext(
  issueKey?: string,
): Promise<ResolverResponse<IssueRippleContextResult>> {
  return invokeRippleCard<IssueRippleContextResult>('getIssueRippleContext', {
    ...(issueKey !== undefined ? { issueKey } : {}),
  });
}

export function fetchIssueAuditHistory(
  issueKey?: string,
  limit: number = 12,
): Promise<ResolverResponse<IssueAuditHistoryResult>> {
  return invokeRippleCard<IssueAuditHistoryResult>('getIssueAuditHistory', {
    ...(issueKey !== undefined ? { issueKey } : {}),
    limit,
  });
}

export function triggerRippleCreateWarRoom(params: {
  readonly incidentKey?: string;
  readonly spaceKey: string;
  readonly title?: string;
}): Promise<ResolverResponse<CreateWarRoomPageResult>> {
  return invokeRippleCard<CreateWarRoomPageResult>('createWarRoomPage', {
    ...(params.incidentKey !== undefined ? { incidentKey: params.incidentKey } : {}),
    spaceKey: params.spaceKey,
    ...(params.title !== undefined ? { title: params.title } : {}),
  });
}

export function triggerRippleCreateRecoveryTasks(params: {
  readonly incidentKey?: string;
  readonly targetVendorKey?: string;
}): Promise<ResolverResponse<CreateRecoveryTasksResult>> {
  return invokeRippleCard<CreateRecoveryTasksResult>('createRecoveryTasks', {
    ...(params.incidentKey !== undefined ? { incidentKey: params.incidentKey } : {}),
    ...(params.targetVendorKey !== undefined
      ? { targetVendorKey: params.targetVendorKey }
      : {}),
  });
}
