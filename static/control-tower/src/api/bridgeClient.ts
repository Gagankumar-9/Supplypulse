import type {
  AlternateVendorOption,
  AuditSource,
  BlastRadiusSnapshot,
  BomDependency,
  ComputeBlastRadiusResult,
  CreateRecoveryTasksResult,
  CreateWarRoomPageResult,
  DemoResetResult,
  DemoSeedManifest,
  DemoSeedMode,
  DemoSeedStatus,
  DependencyGraphResult,
  DlqBatchRetryResult,
  DlqDismissResult,
  DlqJob,
  DlqRetryResult,
  IncidentDetailResult,
  McpIntegrationInfo,
  MitigationAuditLog,
  PaginatedResponse,
  PaginatedResult,
  ResolverResponse,
  Severity,
  SystemHealthReport,
  WhatIfExecutiveReport,
  WhatIfScenarioInput,
} from '../types/controlTower';
import { isSafeAtlassianUrl } from '../utils/drawerModel';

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

export type ColorMode = 'light' | 'dark';

let bridgeModulePromise: Promise<typeof import('@forge/bridge')> | null = null;

async function loadForgeBridge(): Promise<typeof import('@forge/bridge')> {
  if (!bridgeModulePromise) {
    bridgeModulePromise = import('@forge/bridge');
  }
  return bridgeModulePromise;
}

/**
 * Enables Atlassian Design System theming inside Forge iframes and applies
 * a matching `data-color-mode` attribute on standalone local preview.
 */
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
    // Non-fatal fallback if running in a Forge runtime without theme bridge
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

/**
 * Invokes a `controlTowerResolver` endpoint over `@forge/bridge`.
 * Inside Jira Cloud iframes, ALWAYS invokes the real Forge backend untouched.
 * Standalone preview fixtures load lazily in a separate chunk solely on localhost top-level windows.
 */
export async function invokeControlTower<T>(
  endpoint: string,
  payload?: Record<string, unknown>,
): Promise<ResolverResponse<T>> {
  const safePayload = payload ?? {};
  if (isStandaloneLocalPreview()) {
    const { invokeLocalPreview } = await import('./localPreviewAdapter');
    return invokeLocalPreview<T>(endpoint, safePayload);
  }
  const { invoke } = await loadForgeBridge();
  const raw = await invoke<ResolverResponse<T>>(endpoint, safePayload);
  if (typeof raw === 'object' && raw !== null && 'body' in raw) {
    return (raw as { readonly body: ResolverResponse<T> }).body;
  }
  return raw;
}

export function fetchHealthTelemetry(): Promise<ResolverResponse<SystemHealthReport>> {
  return invokeControlTower<SystemHealthReport>('getHealthTelemetry', {});
}

export function fetchSnapshots(params?: {
  readonly severity?: Severity;
  readonly limit?: number;
}): Promise<ResolverResponse<PaginatedResult<BlastRadiusSnapshot>>> {
  return invokeControlTower<PaginatedResult<BlastRadiusSnapshot>>('listSnapshots', {
    ...(params?.severity !== undefined ? { severity: params.severity } : {}),
    limit: params?.limit ?? 100,
  });
}

export function fetchBomDependencies(params?: {
  readonly limit?: number;
}): Promise<ResolverResponse<PaginatedResult<BomDependency>>> {
  return invokeControlTower<PaginatedResult<BomDependency>>('listBomDependencies', {
    limit: params?.limit ?? 100,
  });
}

export function fetchDemoSeedStatus(): Promise<ResolverResponse<DemoSeedStatus>> {
  return invokeControlTower<DemoSeedStatus>('getDemoSeedStatus', {});
}

export function triggerSeedDemo(params?: {
  readonly mode?: DemoSeedMode;
  readonly projectKey?: string;
  readonly spaceKey?: string;
  readonly forceRecreate?: boolean;
}): Promise<ResolverResponse<DemoSeedManifest>> {
  return invokeControlTower<DemoSeedManifest>('seedDemoScenario', {
    mode: params?.mode ?? 'KVS_ONLY',
    ...(params?.projectKey !== undefined ? { projectKey: params.projectKey } : {}),
    ...(params?.spaceKey !== undefined ? { spaceKey: params.spaceKey } : {}),
    ...(params?.forceRecreate !== undefined ? { forceRecreate: params.forceRecreate } : {}),
  });
}

export function triggerResetDemo(): Promise<ResolverResponse<DemoResetResult>> {
  return invokeControlTower<DemoResetResult>('resetDemoScenario', {});
}

export function fetchIncidentGraph(
  incidentKey: string,
  bypassCache: boolean = false,
): Promise<ResolverResponse<DependencyGraphResult>> {
  return invokeControlTower<DependencyGraphResult>('getIncidentGraph', {
    incidentKey,
    bypassCache,
  });
}

export function triggerComputeBlastRadius(
  incidentKey: string,
  bypassCache: boolean = true,
): Promise<ResolverResponse<ComputeBlastRadiusResult>> {
  return invokeControlTower<ComputeBlastRadiusResult>('computeBlastRadius', {
    incidentKey,
    bypassCache,
    persist: true,
  });
}

export function fetchIncidentDetail(
  incidentKey: string,
): Promise<ResolverResponse<IncidentDetailResult>> {
  return invokeControlTower<IncidentDetailResult>('getIncidentDetail', { incidentKey });
}

export function fetchAlternateVendors(params: {
  readonly partNumber: string;
  readonly maxLeadTimeDays?: number;
  readonly includeRestricted?: boolean;
}): Promise<ResolverResponse<AlternateVendorOption[]>> {
  return invokeControlTower<AlternateVendorOption[]>('listAlternateVendors', {
    partNumber: params.partNumber,
    ...(params.maxLeadTimeDays !== undefined
      ? { maxLeadTimeDays: params.maxLeadTimeDays }
      : {}),
    ...(params.includeRestricted !== undefined
      ? { includeRestricted: params.includeRestricted }
      : {}),
  });
}

export function triggerCreateWarRoomPage(params: {
  readonly incidentKey: string;
  readonly spaceKey: string;
  readonly title?: string;
}): Promise<ResolverResponse<CreateWarRoomPageResult>> {
  return invokeControlTower<CreateWarRoomPageResult>('createWarRoomPage', {
    incidentKey: params.incidentKey,
    spaceKey: params.spaceKey,
    ...(params.title !== undefined ? { title: params.title } : {}),
  });
}

export function triggerCreateRecoveryTasks(params: {
  readonly incidentKey: string;
  readonly targetVendorKey?: string;
}): Promise<ResolverResponse<CreateRecoveryTasksResult>> {
  return invokeControlTower<CreateRecoveryTasksResult>('createRecoveryTasks', {
    incidentKey: params.incidentKey,
    ...(params.targetVendorKey !== undefined
      ? { targetVendorKey: params.targetVendorKey }
      : {}),
  });
}

export function runWhatIfSimulationBridge(
  incidentKey: string,
  scenario: WhatIfScenarioInput,
): Promise<ResolverResponse<WhatIfExecutiveReport>> {
  return invokeControlTower<WhatIfExecutiveReport>('simulateWhatIf', {
    incidentKey,
    ...(scenario.delayDaysOverride !== undefined
      ? { delayDaysOverride: scenario.delayDaysOverride }
      : {}),
    ...(scenario.partNumber !== undefined ? { partNumber: scenario.partNumber } : {}),
    ...(scenario.targetVendorKey !== undefined
      ? { targetVendorKey: scenario.targetVendorKey }
      : {}),
    ...(scenario.useExpeditedFreight !== undefined
      ? { useExpeditedFreight: scenario.useExpeditedFreight }
      : {}),
    ...(scenario.customExpediteCostUsd !== undefined
      ? { customExpediteCostUsd: scenario.customExpediteCostUsd }
      : {}),
    ...(scenario.unitPremiumOverrideUsd !== undefined
      ? { unitPremiumOverrideUsd: scenario.unitPremiumOverrideUsd }
      : {}),
    ...(scenario.bypassCache !== undefined ? { bypassCache: scenario.bypassCache } : {}),
  });
}

export function fetchAuditLogs(params?: {
  readonly source?: AuditSource | string;
  readonly targetAri?: string;
  readonly limit?: number;
  readonly cursor?: string;
}): Promise<ResolverResponse<PaginatedResponse<MitigationAuditLog>>> {
  const cleanSource = params?.source?.trim();
  const cleanTargetAri = params?.targetAri?.trim();
  const cleanCursor = params?.cursor?.trim();
  return invokeControlTower<PaginatedResponse<MitigationAuditLog>>('listAuditLogs', {
    ...(cleanSource && cleanSource.length > 0 ? { source: cleanSource } : {}),
    ...(cleanTargetAri && cleanTargetAri.length > 0 ? { targetAri: cleanTargetAri } : {}),
    limit: params?.limit ?? 50,
    ...(cleanCursor && cleanCursor.length > 0 ? { cursor: cleanCursor } : {}),
  });
}

export function fetchDlqJobs(params?: {
  readonly incidentKey?: string;
  readonly errorCode?: string;
  readonly limit?: number;
  readonly cursor?: string;
}): Promise<ResolverResponse<PaginatedResponse<DlqJob>>> {
  const cleanIncident = params?.incidentKey?.trim();
  const cleanError = params?.errorCode?.trim();
  const cleanCursor = params?.cursor?.trim();
  return invokeControlTower<PaginatedResponse<DlqJob>>('listDlqJobs', {
    ...(cleanIncident && cleanIncident.length > 0 ? { incidentKey: cleanIncident } : {}),
    ...(cleanError && cleanError.length > 0 ? { errorCode: cleanError } : {}),
    limit: params?.limit ?? 50,
    ...(cleanCursor && cleanCursor.length > 0 ? { cursor: cleanCursor } : {}),
  });
}

export function triggerRetryDlqJob(
  jobId: string,
): Promise<ResolverResponse<DlqRetryResult>> {
  return invokeControlTower<DlqRetryResult>('retryDlqJob', {
    jobId: jobId.trim(),
  });
}

export function triggerRetryDlqBatch(params?: {
  readonly incidentKey?: string;
  readonly errorCode?: string;
  readonly maxBatch?: number;
}): Promise<ResolverResponse<DlqBatchRetryResult>> {
  const cleanIncident = params?.incidentKey?.trim();
  const cleanError = params?.errorCode?.trim();
  return invokeControlTower<DlqBatchRetryResult>('retryDlqBatch', {
    ...(cleanIncident && cleanIncident.length > 0 ? { incidentKey: cleanIncident } : {}),
    ...(cleanError && cleanError.length > 0 ? { errorCode: cleanError } : {}),
    ...(params?.maxBatch !== undefined ? { maxBatch: params.maxBatch } : {}),
  });
}

export function triggerDismissDlqJob(
  jobId: string,
  reason: string,
): Promise<ResolverResponse<DlqDismissResult>> {
  return invokeControlTower<DlqDismissResult>('dismissDlqJob', {
    jobId: jobId.trim(),
    reason: reason.trim(),
  });
}

export function fetchMcpIntegrationInfo(
  recentLimit: number = 10,
): Promise<ResolverResponse<McpIntegrationInfo>> {
  return invokeControlTower<McpIntegrationInfo>('getMcpIntegrationInfo', {
    recentLimit,
  });
}

/**
 * Validates any Jira/Confluence URL against open-redirect & XSS schemes before
 * opening via `@forge/bridge` `router.open`. Returns false in standalone local preview.
 */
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
