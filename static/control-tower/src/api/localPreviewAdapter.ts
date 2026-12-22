import type {
  AlternateVendorOption,
  BlastRadiusAssessment,
  BlastRadiusSnapshot,
  BomDependency,
  ComputeBlastRadiusResult,
  CreateRecoveryTasksResult,
  CreateWarRoomPageResult,
  DemoResetResult,
  DemoSeedManifest,
  DemoSeedStatus,
  DependencyGraphResult,
  DlqBatchRetryResult,
  DlqDismissResult,
  DlqJob,
  DlqRetryResult,
  GraphEdge,
  GraphNode,
  IncidentDetailResult,
  McpIntegrationInfo,
  McpToolContract,
  MitigationAuditLog,
  PaginatedResponse,
  PaginatedResult,
  RecommendationVerdict,
  ResolverMeta,
  ResolverResponse,
  Severity,
  StoredRecord,
  SystemHealthReport,
  WhatIfExecutiveReport,
  WhatIfScenarioInput,
  WhatIfSimulationResult,
} from '../types/controlTower';

interface PreviewState {
  seeded: boolean;
  snapshots: BlastRadiusSnapshot[];
  boms: BomDependency[];
  auditLogs: StoredRecord<MitigationAuditLog>[];
  dlqJobs: StoredRecord<DlqJob>[];
  manifest: DemoSeedManifest | null;
  dlqManualRetries: number;
  dlqDismissals: number;
  jobsProcessed: number;
}

const PREVIEW_BOMS: BomDependency[] = [
  {
    partNumber: 'BOM-BAT-72V',
    supplierKey: 'SUPPLIER-CATL-01',
    confluencePageId: 'demo-avl-bat-72v',
    epicKey: 'SUP-401',
    dailyUnitRate: 120,
    unitMarginUsd: 185,
    leadTimeDays: 18,
  },
  {
    partNumber: 'BOM-BAT-72V',
    supplierKey: 'SUPPLIER-CATL-01',
    confluencePageId: 'demo-avl-bat-72v',
    epicKey: 'SUP-402',
    dailyUnitRate: 65,
    unitMarginUsd: 240,
    leadTimeDays: 18,
  },
  {
    partNumber: 'BOM-MCU-7740',
    supplierKey: 'SUPPLIER-STM-02',
    confluencePageId: 'demo-avl-mcu-7740',
    epicKey: 'SUP-401',
    dailyUnitRate: 120,
    unitMarginUsd: 185,
    leadTimeDays: 14,
  },
  {
    partNumber: 'BOM-MCU-7740',
    supplierKey: 'SUPPLIER-STM-02',
    confluencePageId: 'demo-avl-mcu-7740',
    epicKey: 'SUP-403',
    dailyUnitRate: 90,
    unitMarginUsd: 130,
    leadTimeDays: 14,
  },
  {
    partNumber: 'BOM-CHS-6061',
    supplierKey: 'SUPPLIER-ALCOA-03',
    confluencePageId: 'demo-avl-chs-6061',
    epicKey: 'SUP-402',
    dailyUnitRate: 65,
    unitMarginUsd: 240,
    leadTimeDays: 9,
  },
];

const PREVIEW_SNAPSHOTS: BlastRadiusSnapshot[] = [
  {
    incidentKey: 'SUP-101',
    partNumber: 'BOM-BAT-72V',
    severity: 'CRITICAL',
    delayDays: 11,
    unitsAtRisk: 2035,
    revenueAtRiskUsd: 415_800,
    computedAt: '2026-12-16T10:00:00.000Z',
  },
  {
    incidentKey: 'SUP-102',
    partNumber: 'BOM-MCU-7740',
    severity: 'HIGH',
    delayDays: 6,
    unitsAtRisk: 1260,
    revenueAtRiskUsd: 203_400,
    computedAt: '2026-12-16T10:00:00.000Z',
  },
  {
    incidentKey: 'SUP-103',
    partNumber: 'BOM-CHS-6061',
    severity: 'MEDIUM',
    delayDays: 4,
    unitsAtRisk: 260,
    revenueAtRiskUsd: 62_400,
    computedAt: '2026-12-16T10:00:00.000Z',
  },
];

function createPreviewManifest(nowIso: string): DemoSeedManifest {
  return {
    scenarioId: 'voltdrive-q4-ev-disruption-v1',
    cloudId: 'local-preview',
    mode: 'KVS_ONLY',
    projectKey: 'SUP',
    seededAt: nowIso,
    seededByAccountId: 'preview-user',
    alreadySeeded: false,
    summary: {
      incidentCount: 3,
      bomCount: 5,
      snapshotCount: 3,
      vendorCount: 8,
      dlqCount: 1,
      totalRevenueAtRiskUsd: 681_600,
    },
  };
}

const PREVIEW_VENDORS_BY_PART: Readonly<Record<string, AlternateVendorOption[]>> = {
  'BOM-BAT-72V': [
    {
      vendorKey: 'VND-PANASONIC-JP',
      vendorName: 'Panasonic Energy Japan',
      partNumber: 'BOM-BAT-72V',
      leadTimeDays: 6,
      expeditedLeadTimeDays: 3,
      unitCostPremiumUsd: 14,
      expediteFreightFlatUsd: 9500,
      capacityUnitsPerDay: 185,
      qualificationStatus: 'APPROVED',
      region: 'APAC',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-bat-72v',
    },
    {
      vendorKey: 'VND-LG-KR',
      vendorName: 'LG Energy Solution Korea',
      partNumber: 'BOM-BAT-72V',
      leadTimeDays: 7,
      expeditedLeadTimeDays: 4,
      unitCostPremiumUsd: 11,
      expediteFreightFlatUsd: 7200,
      capacityUnitsPerDay: 140,
      qualificationStatus: 'APPROVED',
      region: 'APAC',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-bat-72v',
    },
    {
      vendorKey: 'VND-BYD-VN',
      vendorName: 'BYD Battery Vietnam',
      partNumber: 'BOM-BAT-72V',
      leadTimeDays: 8,
      expeditedLeadTimeDays: 5,
      unitCostPremiumUsd: 8,
      expediteFreightFlatUsd: 6000,
      capacityUnitsPerDay: 200,
      qualificationStatus: 'CONDITIONAL',
      region: 'APAC',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-bat-72v',
    },
  ],
  'BOM-MCU-7740': [
    {
      vendorKey: 'VND-NXP-NL',
      vendorName: 'NXP Semiconductors Eindhoven',
      partNumber: 'BOM-MCU-7740',
      leadTimeDays: 5,
      expeditedLeadTimeDays: 2,
      unitCostPremiumUsd: 9,
      expediteFreightFlatUsd: 5500,
      capacityUnitsPerDay: 220,
      qualificationStatus: 'APPROVED',
      region: 'EMEA',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-mcu-7740',
    },
    {
      vendorKey: 'VND-TI-US',
      vendorName: 'Texas Instruments Dallas Fab',
      partNumber: 'BOM-MCU-7740',
      leadTimeDays: 6,
      expeditedLeadTimeDays: 3,
      unitCostPremiumUsd: 7,
      expediteFreightFlatUsd: 4800,
      capacityUnitsPerDay: 160,
      qualificationStatus: 'APPROVED',
      region: 'NA',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-mcu-7740',
    },
  ],
  'BOM-CHS-6061': [
    {
      vendorKey: 'VND-HYDRO-NO',
      vendorName: 'Hydro Extrusions Norway',
      partNumber: 'BOM-CHS-6061',
      leadTimeDays: 4,
      expeditedLeadTimeDays: 2,
      unitCostPremiumUsd: 6,
      expediteFreightFlatUsd: 3200,
      capacityUnitsPerDay: 100,
      qualificationStatus: 'APPROVED',
      region: 'EMEA',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-chs-6061',
    },
    {
      vendorKey: 'VND-KAISER-US',
      vendorName: 'Kaiser Aluminum Precision US',
      partNumber: 'BOM-CHS-6061',
      leadTimeDays: 5,
      expeditedLeadTimeDays: 3,
      unitCostPremiumUsd: 4,
      expediteFreightFlatUsd: 2500,
      capacityUnitsPerDay: 80,
      qualificationStatus: 'CONDITIONAL',
      region: 'NA',
      source: 'CONFLUENCE_AVL',
      confluencePageId: 'demo-avl-chs-6061',
    },
  ],
};

const PREVIEW_INITIAL_DLQ: StoredRecord<DlqJob>[] = [
  {
    key: 'dlq:dlq-demo-voltdrive-001',
    value: {
      jobId: 'dlq-demo-voltdrive-001',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SUP-102',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 3,
      failedAt: '2026-12-16T10:00:00.000Z',
    },
  },
];

const PREVIEW_INITIAL_AUDITS: StoredRecord<MitigationAuditLog>[] = [
  {
    key: 'audit:preview-seed',
    value: {
      actionName: 'SEED_DEMO_SCENARIO',
      source: 'CONTROL_TOWER',
      targetAri: 'supplypulse:demo:local-preview',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:00:00.000Z',
    },
  },
  {
    key: 'audit:preview-101',
    value: {
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: 'ASYNC_QUEUE',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:00:05.000Z',
    },
  },
  {
    key: 'audit:preview-ripple',
    value: {
      actionName: 'GET_ISSUE_RIPPLE_CONTEXT',
      source: 'RIPPLE_CARD',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:01:12.000Z',
    },
  },
  {
    key: 'audit:preview-rovo-agent',
    value: {
      actionName: 'FIND_ALTERNATE_VENDORS',
      source: 'ROVO_AGENT',
      targetAri: 'supplypulse:part:BOM-BAT-72V',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:02:18.000Z',
    },
  },
  {
    key: 'audit:preview-rovo-mcp',
    value: {
      actionName: 'ANALYZE_BLAST_RADIUS',
      source: 'ROVO_MCP',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:03:45.000Z',
    },
  },
  {
    key: 'audit:preview-mcp-vendors',
    value: {
      actionName: 'FIND_ALTERNATE_VENDORS',
      source: 'ROVO_MCP',
      targetAri: 'supplypulse:part:BOM-MCU-7740',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:04:10.000Z',
    },
  },
];

const previewState: PreviewState = {
  seeded: true,
  snapshots: [...PREVIEW_SNAPSHOTS],
  boms: [...PREVIEW_BOMS],
  auditLogs: [...PREVIEW_INITIAL_AUDITS],
  dlqJobs: [...PREVIEW_INITIAL_DLQ],
  manifest: createPreviewManifest('2026-12-16T10:00:00.000Z'),
  dlqManualRetries: 0,
  dlqDismissals: 0,
  jobsProcessed: 3,
};

function makePreviewMeta(handler: string): ResolverMeta {
  return {
    correlationId: `preview-${Date.now().toString(36)}`,
    durationMs: 12,
    timestamp: new Date().toISOString(),
    handler,
  };
}

function buildPreviewMcpEndpoint(appUuidToken: string): string {
  return ['https:', '', 'mcp.atlassian.com', 'forge', appUuidToken].join('/');
}

const PREVIEW_MCP_TOOLS: ReadonlyArray<McpToolContract> = [
  {
    toolKey: 'analyze-blast-radius',
    handlerExport: 'analyzeBlastRadius',
    displayName: 'Analyze Blast Radius',
    actionVerb: 'GET',
    readOnly: true,
    requiresUserConfirmation: false,
    requiredPermissions: ['BROWSE_PROJECTS (Jira issue)'],
    description:
      'Compute downstream BOM dependencies, impacted epics, units at risk, and revenue at risk for a Jira disruption incident.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key of the supply disruption incident (e.g., SUP-101).',
      },
      {
        name: 'delayDaysOverride',
        type: 'integer',
        required: false,
        description: 'Optional what-if delay duration in days to override the incident default.',
      },
    ],
    examplePrompt:
      'Analyze the blast radius for Jira incident SUP-101 and report impacted parts, epics, units at risk, and USD exposure.',
  },
  {
    toolKey: 'find-alternate-vendors',
    handlerExport: 'findAlternateVendors',
    displayName: 'Find Alternate Vendors',
    actionVerb: 'GET',
    readOnly: true,
    requiresUserConfirmation: false,
    requiredPermissions: ['BROWSE_PROJECTS (Jira project/site)', 'Confluence page read as user'],
    description:
      'Search qualified alternate suppliers and lead-time/margin tradeoffs for a given BOM part number.',
    inputFields: [
      {
        name: 'partNumber',
        type: 'string',
        required: true,
        description: 'Bill-of-Materials part number experiencing disruption (e.g., BOM-MCU-7740).',
      },
      {
        name: 'maxLeadTimeDays',
        type: 'integer',
        required: false,
        description: 'Optional maximum acceptable supplier lead time in days.',
      },
    ],
    examplePrompt:
      'Find qualified alternate vendors for BOM-MCU-7740 with a maximum lead time of 10 days.',
  },
  {
    toolKey: 'create-war-room-page',
    handlerExport: 'createWarRoomPage',
    displayName: 'Create War Room Page',
    actionVerb: 'CREATE',
    readOnly: false,
    requiresUserConfirmation: true,
    requiredPermissions: [
      'BROWSE_PROJECTS (Jira issue)',
      'Confluence space read & page create as user',
    ],
    description:
      'Create a structured Confluence war-room coordination page summarizing blast radius and mitigation owners.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key for the disruption incident.',
      },
      {
        name: 'spaceKey',
        type: 'string',
        required: true,
        description: 'Target Confluence space key where the war-room page will be created.',
      },
      {
        name: 'title',
        type: 'string',
        required: false,
        description: 'Optional custom title for the Confluence war-room page.',
      },
    ],
    examplePrompt:
      'Create a Confluence war-room page in space OPS summarizing the blast radius and alternate vendors for SUP-101.',
  },
  {
    toolKey: 'create-recovery-tasks',
    handlerExport: 'createRecoveryTasks',
    displayName: 'Create Recovery Tasks',
    actionVerb: 'CREATE',
    readOnly: false,
    requiresUserConfirmation: true,
    requiredPermissions: ['BROWSE_PROJECTS (Jira issue)', 'CREATE_ISSUES (Jira project)'],
    description:
      'Create prioritized Jira recovery subtasks linked to a disruption incident and impacted downstream epics.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key for the parent disruption incident.',
      },
      {
        name: 'targetVendorKey',
        type: 'string',
        required: false,
        description: 'Optional selected alternate supplier key to include in recovery task details.',
      },
    ],
    examplePrompt:
      'Create Jira recovery tasks for SUP-101 targeting alternate vendor VENDOR-ALT-FAST.',
  },
];

function buildPreviewHealth(): SystemHealthReport {
  const dlqCount = previewState.dlqJobs.length;
  const byErrorCode: Record<string, number> = {};
  let oldestFailedAt: string | null = null;
  let newestFailedAt: string | null = null;
  const incidentSet = new Set<string>();

  for (const job of previewState.dlqJobs) {
    incidentSet.add(job.value.incidentKey);
    byErrorCode[job.value.errorCode] = (byErrorCode[job.value.errorCode] ?? 0) + 1;
    if (oldestFailedAt === null || job.value.failedAt < oldestFailedAt) {
      oldestFailedAt = job.value.failedAt;
    }
    if (newestFailedAt === null || job.value.failedAt > newestFailedAt) {
      newestFailedAt = job.value.failedAt;
    }
  }

  return {
    overallStatus: dlqCount >= 10 ? 'CRITICAL' : dlqCount > 0 ? 'DEGRADED' : 'HEALTHY',
    healthReasons:
      dlqCount > 0
        ? [`DLQ contains ${dlqCount} pending dead-letter job(s).`]
        : ['All subsystems operating within nominal thresholds.'],
    telemetry: {
      totalCalls: 28 + previewState.dlqManualRetries + previewState.dlqDismissals,
      successCount: 28 + previewState.dlqManualRetries + previewState.dlqDismissals,
      errorCount: 0,
      avgDurationMs: 42,
      p95DurationMs: 118,
      lastErrorCode: null,
      recentErrors: [],
      startedAt: '2026-12-16T09:50:00.000Z',
    },
    graphEngine: {
      circuitBreaker: {
        name: 'teamwork-graph',
        state: 'CLOSED',
        consecutiveFailures: 0,
        failureThreshold: 3,
        cooldownMs: 30_000,
        openedAt: null,
        lastFailureAt: null,
        lastErrorCode: null,
        totalTrips: 0,
      },
      cache: {
        size: previewState.snapshots.length,
        maxEntries: 200,
        hits: 14,
        misses: 3,
        evictions: 0,
        hitRate: 0.82,
      },
    },
    pipelineMetrics: {
      triggersReceived: 9,
      triggersEnqueued: 3,
      triggersIgnored: 6,
      jobsProcessed: previewState.jobsProcessed,
      jobsDuplicateSkipped: 1,
      jobsRetried: 1,
      jobsDeadLettered: 1,
      dlqManualRetries: previewState.dlqManualRetries,
      dlqDismissals: previewState.dlqDismissals,
      lastProcessedAt: '2026-12-16T10:03:45.000Z',
      lastDeadLetterAt: dlqCount > 0 ? '2026-12-16T10:00:00.000Z' : null,
      recentEvents: [],
    },
    dlqSummary: {
      totalDeadLettered: dlqCount,
      affectedIncidentCount: incidentSet.size,
      byErrorCode,
      oldestFailedAt,
      newestFailedAt,
    },
    storageCounts: {
      bomDependencies: previewState.boms.length,
      snapshots: previewState.snapshots.length,
      auditLogs: previewState.auditLogs.length,
      dlqJobs: dlqCount,
    },
    securityPosture: {
      zeroExternalEgress: true,
      authMode: 'asUser',
      rbacEnforced: true,
      auditLogImmutable: true,
    },
    runtime: {
      zeroExternalEgress: true,
      authMode: 'asUser',
      rbacEnforced: true,
    },
  };
}

function buildPreviewScenarioDetail(
  incidentKey: string,
  bypassCache: boolean,
): { readonly graph: DependencyGraphResult; readonly assessment: BlastRadiusAssessment } {
  const nowIso = new Date().toISOString();
  const presets: Readonly<
    Record<
      string,
      {
        readonly summary: string;
        readonly severity: Severity;
        readonly delayDays: number;
        readonly partNumber: string;
        readonly partLabel: string;
        readonly supplierKey: string;
        readonly supplierLabel: string;
        readonly pageId: string;
        readonly pageTitle: string;
        readonly ownerKey: string;
        readonly ownerLabel: string;
        readonly epics: ReadonlyArray<{
          readonly key: string;
          readonly label: string;
          readonly dailyUnits: number;
          readonly unitMargin: number;
          readonly leadTimeDays: number;
        }>;
      }
    >
  > = {
    'SUP-101': {
      summary: '72V Lithium-Ion Cell Pack Shipment Delayed 11 Days (Port Congestion)',
      severity: 'CRITICAL',
      delayDays: 11,
      partNumber: 'BOM-BAT-72V',
      partLabel: '72V Lithium-Ion Cell Pack',
      supplierKey: 'SUPPLIER-CATL-01',
      supplierLabel: 'CATL Primary Cell Fab',
      pageId: 'demo-avl-bat-72v',
      pageTitle: 'BOM-BAT-72V Approved Vendor Spec',
      ownerKey: 'OPS-LEAD',
      ownerLabel: 'Supply Operations Lead',
      epics: [
        {
          key: 'SUP-401',
          label: 'Urban EV Scooter Assembly Line A',
          dailyUnits: 120,
          unitMargin: 185,
          leadTimeDays: 18,
        },
        {
          key: 'SUP-402',
          label: 'Cargo E-Bike Fleet Line B',
          dailyUnits: 65,
          unitMargin: 240,
          leadTimeDays: 18,
        },
      ],
    },
    'SUP-102': {
      summary: 'ARM Cortex-M7 Motor Controller IC Shortage (6-Day Wafer Fab Hold)',
      severity: 'HIGH',
      delayDays: 6,
      partNumber: 'BOM-MCU-7740',
      partLabel: 'ARM Cortex-M7 Motor Controller IC',
      supplierKey: 'SUPPLIER-STM-02',
      supplierLabel: 'STMicro Wafer Foundry',
      pageId: 'demo-avl-mcu-7740',
      pageTitle: 'BOM-MCU-7740 Approved Vendor Spec',
      ownerKey: 'EE-LEAD',
      ownerLabel: 'Silicon Engineering Lead',
      epics: [
        {
          key: 'SUP-401',
          label: 'Urban EV Scooter Assembly Line A',
          dailyUnits: 120,
          unitMargin: 185,
          leadTimeDays: 14,
        },
        {
          key: 'SUP-403',
          label: 'Smart Telemetry Pod Line C',
          dailyUnits: 90,
          unitMargin: 130,
          leadTimeDays: 14,
        },
      ],
    },
    'SUP-103': {
      summary: 'CNC 6061 Aluminum Chassis Extrusion Quality Hold (4-Day Rework)',
      severity: 'MEDIUM',
      delayDays: 4,
      partNumber: 'BOM-CHS-6061',
      partLabel: 'CNC 6061 Aluminum Chassis',
      supplierKey: 'SUPPLIER-ALCOA-03',
      supplierLabel: 'Alcoa Precision Extrusions',
      pageId: 'demo-avl-chs-6061',
      pageTitle: 'BOM-CHS-6061 Approved Vendor Spec',
      ownerKey: 'QA-LEAD',
      ownerLabel: 'Chassis Quality Lead',
      epics: [
        {
          key: 'SUP-402',
          label: 'Cargo E-Bike Fleet Line B',
          dailyUnits: 65,
          unitMargin: 240,
          leadTimeDays: 9,
        },
      ],
    },
  };

  const preset = presets[incidentKey];
  if (!preset || !previewState.seeded) {
    const emptyGraph: DependencyGraphResult = {
      incidentKey,
      incidentSummary: `Supply disruption incident ${incidentKey}`,
      incidentStatus: 'Open',
      delayDays: 3,
      nodes: [
        {
          id: `incident:${incidentKey}`,
          ari: `jira:issue:${incidentKey}`,
          type: 'INCIDENT',
          key: incidentKey,
          label: `Supply disruption incident ${incidentKey}`,
          metadata: { status: 'Open' },
        },
      ],
      edges: [],
      bomDependencies: [],
      dataSource: 'KVS_HYBRID',
      cached: !bypassCache,
      fetchedAt: nowIso,
      latencyMs: 18,
      degradedReason: 'TWG_UNINDEXED',
    };
    const emptyAssessment: BlastRadiusAssessment = {
      incidentKey,
      incidentSummary: emptyGraph.incidentSummary,
      incidentStatus: 'Open',
      baseDelayDays: 3,
      effectiveDelayDays: 3,
      totalImpactedParts: 0,
      totalImpactedEpics: 0,
      totalUnitsAtRisk: 0,
      totalRevenueAtRiskUsd: 0,
      overallSeverity: 'LOW',
      overallRiskScore: {
        financialScore: 0,
        delayScore: 21,
        fanOutScore: 0,
        leadTimeRiskScore: 0,
        compositeScore: 5,
      },
      partImpacts: [],
      epicImpacts: [],
      snapshots: [],
      dataSource: 'KVS_HYBRID',
      computedAt: nowIso,
    };
    return { graph: emptyGraph, assessment: emptyAssessment };
  }

  const bomDeps: BomDependency[] = preset.epics.map((ep) => ({
    partNumber: preset.partNumber,
    supplierKey: preset.supplierKey,
    confluencePageId: preset.pageId,
    epicKey: ep.key,
    dailyUnitRate: ep.dailyUnits,
    unitMarginUsd: ep.unitMargin,
    leadTimeDays: ep.leadTimeDays,
  }));

  const incidentId = `incident:${incidentKey}`;
  const supplierId = `supplier:${preset.supplierKey}`;
  const partId = `part:${preset.partNumber}`;
  const docId = `bom_doc:${preset.pageId}`;
  const ownerId = `owner:${preset.ownerKey}`;

  const nodes: GraphNode[] = [
    {
      id: incidentId,
      ari: `jira:issue:${incidentKey}`,
      type: 'INCIDENT',
      key: incidentKey,
      label: preset.summary,
      metadata: { severity: preset.severity, delayDays: preset.delayDays, status: 'Open' },
    },
    {
      id: supplierId,
      ari: `supplypulse:supplier:${preset.supplierKey}`,
      type: 'SUPPLIER',
      key: preset.supplierKey,
      label: preset.supplierLabel,
      metadata: { partNumber: preset.partNumber, delayDays: preset.delayDays },
    },
    {
      id: partId,
      ari: `supplypulse:part:${preset.partNumber}`,
      type: 'PART',
      key: preset.partNumber,
      label: preset.partLabel,
      metadata: { supplierKey: preset.supplierKey, delayDays: preset.delayDays },
    },
    {
      id: docId,
      ari: `confluence:page:${preset.pageId}`,
      type: 'BOM_DOC',
      key: `AVL-${preset.partNumber}`,
      label: preset.pageTitle,
      metadata: { pageId: preset.pageId, partNumber: preset.partNumber },
    },
    {
      id: ownerId,
      ari: `atlassian:user:${preset.ownerKey}`,
      type: 'OWNER',
      key: preset.ownerKey,
      label: preset.ownerLabel,
      metadata: { role: 'Mitigation Commander' },
    },
  ];

  const edges: GraphEdge[] = [
    { id: `e:${incidentId}->${partId}`, fromId: incidentId, toId: partId, relation: 'IMPACTS_PART' },
    { id: `e:${supplierId}->${partId}`, fromId: supplierId, toId: partId, relation: 'SUPPLIED_BY' },
    { id: `e:${partId}->${docId}`, fromId: partId, toId: docId, relation: 'DOCUMENTED_IN' },
    { id: `e:${docId}->${ownerId}`, fromId: docId, toId: ownerId, relation: 'OWNED_BY' },
  ];

  let totalDailyUnits = 0;
  let totalDailyRev = 0;
  const maxLeadTime = Math.max(...preset.epics.map((ep) => ep.leadTimeDays));

  const epicImpacts = preset.epics.map((ep) => {
    totalDailyUnits += ep.dailyUnits;
    const epDailyRev = ep.dailyUnits * ep.unitMargin;
    totalDailyRev += epDailyRev;
    const epUnits = ep.dailyUnits * preset.delayDays;
    const epRev = epDailyRev * preset.delayDays;
    const epicNodeId = `epic:${ep.key}`;

    nodes.push({
      id: epicNodeId,
      ari: `jira:issue:${ep.key}`,
      type: 'EPIC',
      key: ep.key,
      label: ep.label,
      metadata: { dailyUnitRate: ep.dailyUnits, unitMarginUsd: ep.unitMargin },
    });
    edges.push({
      id: `e:${docId}->${epicNodeId}`,
      fromId: docId,
      toId: epicNodeId,
      relation: 'BLOCKS_EPIC',
    });

    return {
      epicKey: ep.key,
      blockingPartNumbers: [preset.partNumber],
      criticalPathDelayDays: preset.delayDays,
      unitsAtRisk: epUnits,
      revenueAtRiskUsd: epRev,
      severity: preset.severity,
    };
  });

  const totalUnitsAtRisk = totalDailyUnits * preset.delayDays;
  const totalRevenueAtRiskUsd = totalDailyRev * preset.delayDays;

  const financialScore = Math.min(100, Math.round((totalRevenueAtRiskUsd / 250_000) * 100));
  const delayScore = Math.min(100, Math.round((preset.delayDays / 14) * 100));
  const fanOutScore = Math.min(100, Math.round((epicImpacts.length / 5) * 100));
  const leadTimeRiskScore = Math.min(100, Math.round((maxLeadTime / 30) * 100));
  const compositeScore = Math.round(
    financialScore * 0.45 +
      delayScore * 0.25 +
      fanOutScore * 0.2 +
      leadTimeRiskScore * 0.1,
  );

  const riskScore = {
    financialScore,
    delayScore,
    fanOutScore,
    leadTimeRiskScore,
    compositeScore,
  };

  const graph: DependencyGraphResult = {
    incidentKey,
    incidentSummary: preset.summary,
    incidentStatus: 'In Progress',
    delayDays: preset.delayDays,
    nodes,
    edges,
    bomDependencies: bomDeps,
    dataSource: 'TEAMWORK_GRAPH',
    cached: !bypassCache,
    fetchedAt: nowIso,
    latencyMs: bypassCache ? 48 : 9,
  };

  const assessment: BlastRadiusAssessment = {
    incidentKey,
    incidentSummary: preset.summary,
    incidentStatus: 'In Progress',
    baseDelayDays: preset.delayDays,
    effectiveDelayDays: preset.delayDays,
    totalImpactedParts: 1,
    totalImpactedEpics: epicImpacts.length,
    totalUnitsAtRisk,
    totalRevenueAtRiskUsd,
    overallSeverity: preset.severity,
    overallRiskScore: riskScore,
    partImpacts: [
      {
        partNumber: preset.partNumber,
        supplierKey: preset.supplierKey,
        effectiveDelayDays: preset.delayDays,
        impactedEpicKeys: preset.epics.map((e) => e.key),
        confluencePageIds: [preset.pageId],
        dailyUnitsAtRisk: totalDailyUnits,
        unitsAtRisk: totalUnitsAtRisk,
        revenueAtRiskUsd: totalRevenueAtRiskUsd,
        maxLeadTimeDays: maxLeadTime,
        severity: preset.severity,
        riskScore,
      },
    ],
    epicImpacts,
    snapshots: [
      {
        incidentKey,
        partNumber: preset.partNumber,
        severity: preset.severity,
        delayDays: preset.delayDays,
        unitsAtRisk: totalUnitsAtRisk,
        revenueAtRiskUsd: totalRevenueAtRiskUsd,
        computedAt: nowIso,
      },
    ],
    dataSource: 'TEAMWORK_GRAPH',
    computedAt: nowIso,
  };

  return { graph, assessment };
}

function buildPreviewSimulationForVendor(params: {
  readonly graph: DependencyGraphResult;
  readonly baseline: BlastRadiusAssessment;
  readonly targetPartNumber: string | null;
  readonly delayDaysOverride?: number;
  readonly useExpeditedFreight: boolean;
  readonly customExpediteCostUsd?: number;
  readonly unitPremiumOverrideUsd?: number;
  readonly vendor: AlternateVendorOption | null;
}): WhatIfSimulationResult {
  const nowIso = new Date().toISOString();
  const baseDelay = params.delayDaysOverride ?? params.baseline.effectiveDelayDays;
  const partBoms = params.targetPartNumber
    ? params.graph.bomDependencies.filter((d) => d.partNumber === params.targetPartNumber)
    : params.graph.bomDependencies;

  const dailyUnits = partBoms.reduce((s, d) => s + d.dailyUnitRate, 0);
  const dailyMarginUsd = partBoms.reduce((s, d) => s + d.dailyUnitRate * d.unitMarginUsd, 0);
  const effectiveBaselineUnits = dailyUnits * baseDelay;
  const effectiveBaselineRev = dailyMarginUsd * baseDelay;

  const classifyRev = (rev: number, d: number): Severity => {
    if (d === 0 || rev === 0) return 'LOW';
    if (rev >= 250_000 || d >= 14) return 'CRITICAL';
    if (rev >= 100_000 || d >= 7) return 'HIGH';
    if (rev >= 25_000 || d >= 3) return 'MEDIUM';
    return 'LOW';
  };
  const effectiveBaselineSeverity = classifyRev(effectiveBaselineRev, baseDelay);

  const vendor = params.vendor;
  if (!vendor) {
    return {
      incidentKey: params.graph.incidentKey,
      targetPartNumber: params.targetPartNumber,
      selectedVendor: null,
      useExpeditedFreight: params.useExpeditedFreight,
      baselineDelayDays: baseDelay,
      mitigatedDelayDays: baseDelay,
      daysSaved: 0,
      capacityCoveragePercent: 100,
      baselineUnitsAtRisk: effectiveBaselineUnits,
      mitigatedUnitsAtRisk: effectiveBaselineUnits,
      unitsSaved: 0,
      baselineRevenueAtRiskUsd: effectiveBaselineRev,
      mitigatedRevenueAtRiskUsd: effectiveBaselineRev,
      avoidedDowntimeUsd: 0,
      expediteFreightCostUsd: 0,
      unitPremiumCostUsd: 0,
      totalMitigationCostUsd: 0,
      netSavingsUsd: 0,
      roiPercent: 0,
      breakEvenDelayDays: null,
      baselineSeverity: params.baseline.overallSeverity,
      mitigatedSeverity: effectiveBaselineSeverity,
      verdict: baseDelay > params.baseline.effectiveDelayDays ? 'NOT_RECOMMENDED' : 'MARGINAL',
      rationale: `Delay slider evaluated at ${baseDelay}d (${effectiveBaselineUnits.toLocaleString('en-US')} units / $${effectiveBaselineRev.toLocaleString('en-US')} exposure) with no alternate vendor selected.`,
      computedAt: nowIso,
    };
  }

  const vendorLead = params.useExpeditedFreight
    ? vendor.expeditedLeadTimeDays
    : vendor.leadTimeDays;
  const mitigatedDelayDays = Math.min(baseDelay, vendorLead);
  const daysSaved = Math.max(0, baseDelay - mitigatedDelayDays);
  const capacityCoveragePercent =
    dailyUnits === 0 ? 100 : Math.min(100, Math.round((vendor.capacityUnitsPerDay / dailyUnits) * 100));

  const coveredDailyUnits = Math.min(dailyUnits, vendor.capacityUnitsPerDay);
  const coveredDailyMargin =
    dailyUnits === 0 ? 0 : Math.round((dailyMarginUsd * coveredDailyUnits) / dailyUnits);

  const unitsSaved = Math.min(effectiveBaselineUnits, coveredDailyUnits * daysSaved);
  const mitigatedUnitsAtRisk = Math.max(0, effectiveBaselineUnits - unitsSaved);
  const avoidedDowntimeUsd = Math.min(effectiveBaselineRev, coveredDailyMargin * daysSaved);
  const mitigatedRevenueAtRiskUsd = Math.max(0, effectiveBaselineRev - avoidedDowntimeUsd);

  const expediteFreightCostUsd = params.useExpeditedFreight
    ? (params.customExpediteCostUsd ?? vendor.expediteFreightFlatUsd)
    : 0;
  const effectiveUnitPrem = params.unitPremiumOverrideUsd ?? vendor.unitCostPremiumUsd;
  const unitPremiumCostUsd = unitsSaved * effectiveUnitPrem;
  const totalMitigationCostUsd = expediteFreightCostUsd + unitPremiumCostUsd;
  const netSavingsUsd = avoidedDowntimeUsd - totalMitigationCostUsd;
  const roiPercent =
    totalMitigationCostUsd === 0
      ? avoidedDowntimeUsd > 0
        ? 1000
        : 0
      : Math.max(-100, Math.min(10_000, Math.round((netSavingsUsd / totalMitigationCostUsd) * 100)));

  let breakEvenDelayDays: number | null = null;
  if (coveredDailyUnits > 0 && coveredDailyMargin > 0) {
    for (let d = vendorLead + 1; d <= 365; d += 1) {
      const savedDays = d - vendorLead;
      const avoided = coveredDailyMargin * savedDays;
      const cost = expediteFreightCostUsd + coveredDailyUnits * savedDays * effectiveUnitPrem;
      if (avoided - cost > 0) {
        breakEvenDelayDays = d;
        break;
      }
    }
  }

  let verdict: RecommendationVerdict = 'NOT_RECOMMENDED';
  if (netSavingsUsd > 0 && roiPercent >= 150 && daysSaved >= 2) {
    verdict = 'STRONGLY_RECOMMENDED';
  } else if (netSavingsUsd > 0 && daysSaved >= 1) {
    verdict = 'RECOMMENDED';
  } else if (netSavingsUsd >= -5_000 && daysSaved >= 1) {
    verdict = 'MARGINAL';
  }

  return {
    incidentKey: params.graph.incidentKey,
    targetPartNumber: params.targetPartNumber,
    selectedVendor: vendor,
    useExpeditedFreight: params.useExpeditedFreight,
    baselineDelayDays: baseDelay,
    mitigatedDelayDays,
    daysSaved,
    capacityCoveragePercent,
    baselineUnitsAtRisk: effectiveBaselineUnits,
    mitigatedUnitsAtRisk,
    unitsSaved,
    baselineRevenueAtRiskUsd: effectiveBaselineRev,
    mitigatedRevenueAtRiskUsd,
    avoidedDowntimeUsd,
    expediteFreightCostUsd,
    unitPremiumCostUsd,
    totalMitigationCostUsd,
    netSavingsUsd,
    roiPercent,
    breakEvenDelayDays,
    baselineSeverity: effectiveBaselineSeverity,
    mitigatedSeverity: classifyRev(mitigatedRevenueAtRiskUsd, mitigatedDelayDays),
    verdict,
    rationale: `${vendor.vendorName} (${vendor.vendorKey}) cuts delay from ${baseDelay}d to ${mitigatedDelayDays}d at ${capacityCoveragePercent}% daily capacity, saving ${unitsSaved.toLocaleString('en-US')} units and avoiding $${avoidedDowntimeUsd.toLocaleString('en-US')} downtime for $${totalMitigationCostUsd.toLocaleString('en-US')} cost (net $${netSavingsUsd.toLocaleString('en-US')}, ROI ${roiPercent}%).`,
    computedAt: nowIso,
  };
}

function buildPreviewWhatIfReport(
  incidentKey: string,
  scenario: WhatIfScenarioInput,
): WhatIfExecutiveReport {
  const { graph, assessment } = buildPreviewScenarioDetail(
    incidentKey,
    Boolean(scenario.bypassCache),
  );
  const targetPartNumber =
    (scenario.partNumber?.trim().toUpperCase() || assessment.partImpacts[0]?.partNumber) ?? null;
  const availableVendors = targetPartNumber
    ? [...(PREVIEW_VENDORS_BY_PART[targetPartNumber] ?? [])]
    : [];
  const useExpeditedFreight = scenario.useExpeditedFreight ?? true;

  const rankedVendorOptions = availableVendors
    .map((vendor) =>
      buildPreviewSimulationForVendor({
        graph,
        baseline: assessment,
        targetPartNumber,
        ...(scenario.delayDaysOverride !== undefined
          ? { delayDaysOverride: scenario.delayDaysOverride }
          : {}),
        useExpeditedFreight,
        ...(scenario.customExpediteCostUsd !== undefined
          ? { customExpediteCostUsd: scenario.customExpediteCostUsd }
          : {}),
        ...(scenario.unitPremiumOverrideUsd !== undefined
          ? { unitPremiumOverrideUsd: scenario.unitPremiumOverrideUsd }
          : {}),
        vendor,
      }),
    )
    .sort((a, b) => {
      if (b.netSavingsUsd !== a.netSavingsUsd) {
        return b.netSavingsUsd - a.netSavingsUsd;
      }
      if (a.mitigatedDelayDays !== b.mitigatedDelayDays) {
        return a.mitigatedDelayDays - b.mitigatedDelayDays;
      }
      return (a.selectedVendor?.vendorKey ?? '').localeCompare(b.selectedVendor?.vendorKey ?? '');
    });

  const matchedVendor = scenario.targetVendorKey
    ? availableVendors.find((v) => v.vendorKey === scenario.targetVendorKey) ?? null
    : scenario.useExpeditedFreight !== undefined
      ? rankedVendorOptions[0]?.selectedVendor ?? null
      : null;

  const activeSimulation = buildPreviewSimulationForVendor({
    graph,
    baseline: assessment,
    targetPartNumber,
    ...(scenario.delayDaysOverride !== undefined
      ? { delayDaysOverride: scenario.delayDaysOverride }
      : {}),
    useExpeditedFreight,
    ...(scenario.customExpediteCostUsd !== undefined
      ? { customExpediteCostUsd: scenario.customExpediteCostUsd }
      : {}),
    ...(scenario.unitPremiumOverrideUsd !== undefined
      ? { unitPremiumOverrideUsd: scenario.unitPremiumOverrideUsd }
      : {}),
    vendor: matchedVendor,
  });

  return {
    incidentKey,
    baseline: assessment,
    activeSimulation,
    rankedVendorOptions,
    availableVendors,
  };
}

/**
 * Standalone localhost preview router. Dynamically imported ONLY when running
 * outside Jira Cloud iframes on localhost / 127.0.0.1.
 */
export function invokeLocalPreview<T>(
  endpoint: string,
  payload: Record<string, unknown>,
): ResolverResponse<T> {
  const meta = makePreviewMeta(endpoint);

  if (endpoint === 'getHealthTelemetry') {
    return { ok: true, data: buildPreviewHealth() as T, meta };
  }

  if (endpoint === 'listSnapshots') {
    const sevFilter = payload.severity as Severity | undefined;
    const filtered = sevFilter
      ? previewState.snapshots.filter((s) => s.severity === sevFilter)
      : previewState.snapshots;
    const items: StoredRecord<BlastRadiusSnapshot>[] = filtered.map((value) => ({
      key: `snap:${value.incidentKey}:${value.partNumber}`,
      value,
    }));
    const result: PaginatedResult<BlastRadiusSnapshot> = { items };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'listBomDependencies') {
    const items: StoredRecord<BomDependency>[] = previewState.boms.map((value) => ({
      key: `bom:${value.partNumber}:${value.supplierKey}:${value.epicKey}`,
      value,
    }));
    const result: PaginatedResult<BomDependency> = { items };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'getDemoSeedStatus') {
    const status: DemoSeedStatus = {
      seeded: previewState.seeded,
      manifest: previewState.manifest,
      scenarioId: 'voltdrive-q4-ev-disruption-v1',
    };
    return { ok: true, data: status as T, meta };
  }

  if (endpoint === 'seedDemoScenario') {
    const nowIso = new Date().toISOString();
    previewState.seeded = true;
    previewState.snapshots = PREVIEW_SNAPSHOTS.map((s) => ({ ...s, computedAt: nowIso }));
    previewState.boms = [...PREVIEW_BOMS];
    previewState.dlqJobs = [...PREVIEW_INITIAL_DLQ];
    previewState.manifest = createPreviewManifest(nowIso);
    previewState.auditLogs.push({
      key: `audit:${nowIso}:seed`,
      value: {
        actionName: 'SEED_DEMO_SCENARIO',
        source: 'CONTROL_TOWER',
        targetAri: 'supplypulse:demo:local-preview',
        status: 'SUCCESS',
        createdAt: nowIso,
      },
    });
    return { ok: true, data: previewState.manifest as T, meta };
  }

  if (endpoint === 'resetDemoScenario') {
    const nowIso = new Date().toISOString();
    const deleted: DemoResetResult = {
      reset: previewState.seeded,
      deletedCounts: {
        bom: previewState.boms.length,
        snapshots: previewState.snapshots.length,
        avl: previewState.seeded ? 3 : 0,
        dlq: previewState.dlqJobs.length,
      },
      untouchedAtlassianEntities: { jiraIssues: 0, confluencePages: 0 },
      resetAt: nowIso,
    };
    previewState.seeded = false;
    previewState.snapshots = [];
    previewState.boms = [];
    previewState.dlqJobs = [];
    previewState.manifest = null;
    previewState.auditLogs.push({
      key: `audit:${nowIso}:reset`,
      value: {
        actionName: 'RESET_DEMO_SCENARIO',
        source: 'CONTROL_TOWER',
        targetAri: 'supplypulse:demo:local-preview',
        status: 'SUCCESS',
        createdAt: nowIso,
      },
    });
    return { ok: true, data: deleted as T, meta };
  }

  if (endpoint === 'getIncidentGraph') {
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const bypassCache = Boolean(payload.bypassCache);
    const { graph } = buildPreviewScenarioDetail(incidentKey, bypassCache);
    return { ok: true, data: graph as T, meta };
  }

  if (endpoint === 'computeBlastRadius') {
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const bypassCache = Boolean(payload.bypassCache);
    const { graph, assessment } = buildPreviewScenarioDetail(incidentKey, bypassCache);
    previewState.snapshots = previewState.snapshots.map((s) =>
      s.incidentKey === incidentKey ? { ...s, computedAt: assessment.computedAt } : s,
    );
    const result: ComputeBlastRadiusResult = {
      assessment,
      graph,
      persistedCount: assessment.snapshots.length,
    };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'getIncidentDetail') {
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const matchingSnaps = previewState.snapshots
      .filter((s) => s.incidentKey === incidentKey)
      .map((value) => ({ key: `snap:${value.incidentKey}:${value.partNumber}`, value }));
    const partSet = new Set(matchingSnaps.map((s) => s.value.partNumber));
    const matchingBoms = previewState.boms
      .filter((b) => partSet.has(b.partNumber))
      .map((value) => ({
        key: `bom:${value.partNumber}:${value.supplierKey}:${value.epicKey}`,
        value,
      }));
    const matchingAudits = previewState.auditLogs.filter(
      (a) =>
        a.value.targetAri === `jira:issue:${incidentKey}` ||
        a.value.targetAri.startsWith('confluence:page:'),
    );
    const matchingDlqs = previewState.dlqJobs.filter(
      (d) => d.value.incidentKey === incidentKey,
    );
    const totalUnitsAtRisk = matchingSnaps.reduce((s, r) => s + r.value.unitsAtRisk, 0);
    const totalRevenueAtRiskUsd = matchingSnaps.reduce(
      (s, r) => s + r.value.revenueAtRiskUsd,
      0,
    );
    const highestSeverity = matchingSnaps[0]?.value.severity ?? null;

    const detail: IncidentDetailResult = {
      incidentKey,
      snapshots: matchingSnaps,
      bomDependencies: matchingBoms,
      auditLogs: matchingAudits,
      dlqJobs: matchingDlqs,
      summary: {
        snapshotCount: matchingSnaps.length,
        bomDependencyCount: matchingBoms.length,
        totalUnitsAtRisk,
        totalRevenueAtRiskUsd,
        highestSeverity,
        openDlqCount: matchingDlqs.length,
      },
    };
    return { ok: true, data: detail as T, meta };
  }

  if (endpoint === 'listAlternateVendors') {
    const partNumber = String(payload.partNumber ?? '').trim().toUpperCase();
    const vendors = [...(PREVIEW_VENDORS_BY_PART[partNumber] ?? [])];
    return { ok: true, data: vendors as T, meta };
  }

  if (endpoint === 'createWarRoomPage') {
    const nowIso = new Date().toISOString();
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const spaceKey = String(payload.spaceKey ?? 'OPS');
    const { assessment } = buildPreviewScenarioDetail(incidentKey, false);
    const pageId = String(99000 + previewState.auditLogs.length);
    const title =
      typeof payload.title === 'string' && payload.title.trim().length > 0
        ? payload.title.trim()
        : `[SupplyPulse War Room] ${incidentKey} — ${assessment.overallSeverity} Supply Disruption`;

    previewState.auditLogs.push({
      key: `audit:${nowIso}:warroom:${pageId}`,
      value: {
        actionName: 'CREATE_WAR_ROOM_PAGE',
        source: 'CONTROL_TOWER',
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
      overallSeverity: assessment.overallSeverity,
      totalRevenueAtRiskUsd: assessment.totalRevenueAtRiskUsd,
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
    const { assessment } = buildPreviewScenarioDetail(incidentKey, false);

    const createdTasks = [
      {
        issueKey: `${projectKey}-801`,
        issueId: '18001',
        summary: targetVendorKey
          ? `[SupplyPulse] Expedite alternate allocation via ${targetVendorKey} for ${incidentKey}`
          : `[SupplyPulse] Escalate primary supplier & qualify alternates for ${incidentKey}`,
        priorityName: assessment.overallSeverity === 'CRITICAL' ? 'Highest' : 'High',
        labels: ['supplypulse-recovery', 'supplypulse-auto-generated', 'supplypulse-mitigation'],
        linkedToIncident: true,
      },
      ...assessment.epicImpacts.slice(0, 6).map((epic, idx) => ({
        issueKey: `${projectKey}-${802 + idx}`,
        issueId: String(18002 + idx),
        summary: `[SupplyPulse] Re-baseline schedule for ${epic.epicKey} (${epic.criticalPathDelayDays}d delay)`,
        priorityName: assessment.overallSeverity === 'CRITICAL' ? 'Highest' : 'High',
        labels: ['supplypulse-recovery', 'supplypulse-auto-generated', 'supplypulse-mitigation'],
        linkedToIncident: true,
        linkedEpicKey: epic.epicKey,
      })),
    ];

    previewState.auditLogs.push({
      key: `audit:${nowIso}:recovery:${incidentKey}`,
      value: {
        actionName: 'CREATE_RECOVERY_TASKS',
        source: 'CONTROL_TOWER',
        targetAri: `jira:issue:${incidentKey}`,
        status: 'SUCCESS',
        createdAt: nowIso,
      },
    });

    const result: CreateRecoveryTasksResult = {
      incidentKey,
      projectKey,
      createdCount: createdTasks.length,
      createdTasks,
      linkedVendorKey: targetVendorKey,
    };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'simulateWhatIf') {
    const incidentKey = String(payload.incidentKey ?? 'SUP-101');
    const scenario: WhatIfScenarioInput = {
      ...(typeof payload.delayDaysOverride === 'number'
        ? { delayDaysOverride: payload.delayDaysOverride }
        : {}),
      ...(typeof payload.partNumber === 'string' ? { partNumber: payload.partNumber } : {}),
      ...(typeof payload.targetVendorKey === 'string'
        ? { targetVendorKey: payload.targetVendorKey }
        : {}),
      ...(typeof payload.useExpeditedFreight === 'boolean'
        ? { useExpeditedFreight: payload.useExpeditedFreight }
        : {}),
      ...(typeof payload.customExpediteCostUsd === 'number'
        ? { customExpediteCostUsd: payload.customExpediteCostUsd }
        : {}),
      ...(typeof payload.unitPremiumOverrideUsd === 'number'
        ? { unitPremiumOverrideUsd: payload.unitPremiumOverrideUsd }
        : {}),
      ...(typeof payload.bypassCache === 'boolean' ? { bypassCache: payload.bypassCache } : {}),
    };
    return {
      ok: true,
      data: buildPreviewWhatIfReport(incidentKey, scenario) as T,
      meta,
    };
  }

  if (endpoint === 'listAuditLogs') {
    const sourceFilter = typeof payload.source === 'string' ? payload.source.trim() : '';
    const targetFilter = typeof payload.targetAri === 'string' ? payload.targetAri.trim() : '';
    const rawLimit = typeof payload.limit === 'number' ? Math.trunc(payload.limit) : 50;
    const limit = Math.min(100, Math.max(1, rawLimit));
    const offsetRaw = typeof payload.cursor === 'string' ? Number.parseInt(payload.cursor, 10) : 0;
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;

    let filtered = [...previewState.auditLogs].reverse();
    if (sourceFilter.length > 0) {
      filtered = filtered.filter((item) => item.value.source === sourceFilter);
    } else if (targetFilter.length > 0) {
      filtered = filtered.filter((item) => item.value.targetAri === targetFilter);
    }

    const pageItems = filtered.slice(offset, offset + limit);
    const hasMore = offset + limit < filtered.length;
    const result: PaginatedResponse<MitigationAuditLog> = hasMore
      ? { items: pageItems, nextCursor: String(offset + limit) }
      : { items: pageItems };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'listDlqJobs') {
    const incidentFilter =
      typeof payload.incidentKey === 'string' ? payload.incidentKey.trim() : '';
    const errorFilter = typeof payload.errorCode === 'string' ? payload.errorCode.trim() : '';
    const rawLimit = typeof payload.limit === 'number' ? Math.trunc(payload.limit) : 50;
    const limit = Math.min(100, Math.max(1, rawLimit));
    const offsetRaw = typeof payload.cursor === 'string' ? Number.parseInt(payload.cursor, 10) : 0;
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;

    let filtered = [...previewState.dlqJobs];
    if (incidentFilter.length > 0) {
      filtered = filtered.filter((item) => item.value.incidentKey === incidentFilter);
    } else if (errorFilter.length > 0) {
      filtered = filtered.filter((item) => item.value.errorCode === errorFilter);
    }

    const pageItems = filtered.slice(offset, offset + limit);
    const hasMore = offset + limit < filtered.length;
    const result: PaginatedResponse<DlqJob> = hasMore
      ? { items: pageItems, nextCursor: String(offset + limit) }
      : { items: pageItems };
    return { ok: true, data: result as T, meta };
  }

  if (endpoint === 'retryDlqJob') {
    const jobId = String(payload.jobId ?? '').trim();
    const index = previewState.dlqJobs.findIndex((item) => item.value.jobId === jobId);
    if (index === -1) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `DLQ job '${jobId}' was not found.`,
          retryable: false,
          correlationId: meta.correlationId,
        },
        meta,
      };
    }

    const target = previewState.dlqJobs[index]!;
    if (target.value.retryCount >= 10) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message:
            'Maximum manual retry limit reached for this DLQ job; inspect or dismiss it instead.',
          retryable: false,
          correlationId: meta.correlationId,
        },
        meta,
      };
    }

    const requeuedAt = new Date().toISOString();
    const newJobId = `preview-requeue-${Date.now().toString(36)}`;
    previewState.dlqJobs.splice(index, 1);
    previewState.dlqManualRetries += 1;
    previewState.jobsProcessed += 1;
    previewState.auditLogs.push({
      key: `audit:${requeuedAt}:retry-${target.value.jobId}`,
      value: {
        actionName: 'RETRY_DLQ_JOB',
        source: 'CONTROL_TOWER',
        targetAri: `jira:issue:${target.value.incidentKey}`,
        status: 'SUCCESS',
        createdAt: requeuedAt,
      },
    });

    const retryResult: DlqRetryResult = {
      oldJobId: target.value.jobId,
      newJobId,
      incidentKey: target.value.incidentKey,
      idempotencyKey: 'preview000000000000000000000000000000000000000000000000000000001',
      attemptHint: target.value.retryCount + 1,
      requeuedAt,
    };
    return { ok: true, data: retryResult as T, meta };
  }

  if (endpoint === 'retryDlqBatch') {
    const incidentFilter =
      typeof payload.incidentKey === 'string' ? payload.incidentKey.trim() : '';
    const errorFilter = typeof payload.errorCode === 'string' ? payload.errorCode.trim() : '';
    const rawMax = typeof payload.maxBatch === 'number' ? Math.trunc(payload.maxBatch) : 10;
    const maxBatch = Math.min(10, Math.max(1, rawMax));

    let candidates = [...previewState.dlqJobs];
    if (incidentFilter.length > 0) {
      candidates = candidates.filter((item) => item.value.incidentKey === incidentFilter);
    } else if (errorFilter.length > 0) {
      candidates = candidates.filter((item) => item.value.errorCode === errorFilter);
    }
    candidates = candidates.slice(0, maxBatch);

    const succeeded: DlqRetryResult[] = [];
    const failed: DlqBatchRetryResult['failed'] = [];

    for (const candidate of candidates) {
      if (candidate.value.retryCount >= 10) {
        failed.push({
          jobId: candidate.value.jobId,
          incidentKey: candidate.value.incidentKey,
          errorCode: 'VALIDATION_ERROR',
          message:
            'Maximum manual retry limit reached for this DLQ job; inspect or dismiss it instead.',
        });
        continue;
      }

      const requeuedAt = new Date().toISOString();
      const idx = previewState.dlqJobs.findIndex(
        (entry) => entry.value.jobId === candidate.value.jobId,
      );
      if (idx !== -1) {
        previewState.dlqJobs.splice(idx, 1);
      }
      previewState.dlqManualRetries += 1;
      previewState.jobsProcessed += 1;
      previewState.auditLogs.push({
        key: `audit:${requeuedAt}:batch-${candidate.value.jobId}`,
        value: {
          actionName: 'RETRY_DLQ_JOB',
          source: 'CONTROL_TOWER',
          targetAri: `jira:issue:${candidate.value.incidentKey}`,
          status: 'SUCCESS',
          createdAt: requeuedAt,
        },
      });
      succeeded.push({
        oldJobId: candidate.value.jobId,
        newJobId: `preview-batch-${Date.now().toString(36)}`,
        incidentKey: candidate.value.incidentKey,
        idempotencyKey: 'preview000000000000000000000000000000000000000000000000000000002',
        attemptHint: candidate.value.retryCount + 1,
        requeuedAt,
      });
    }

    const batchResult: DlqBatchRetryResult = {
      requestedCount: candidates.length,
      succeeded,
      failed,
    };
    return { ok: true, data: batchResult as T, meta };
  }

  if (endpoint === 'dismissDlqJob') {
    const jobId = String(payload.jobId ?? '').trim();
    const reason = String(payload.reason ?? '').trim();
    if (reason.length < 3 || reason.length > 200) {
      return {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dismissal reason must be between 3 and 200 characters.',
          retryable: false,
          correlationId: meta.correlationId,
        },
        meta,
      };
    }

    const index = previewState.dlqJobs.findIndex((item) => item.value.jobId === jobId);
    if (index === -1) {
      return {
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `DLQ job '${jobId}' was not found.`,
          retryable: false,
          correlationId: meta.correlationId,
        },
        meta,
      };
    }

    const target = previewState.dlqJobs[index]!;
    const dismissedAt = new Date().toISOString();
    previewState.dlqJobs.splice(index, 1);
    previewState.dlqDismissals += 1;
    previewState.auditLogs.push({
      key: `audit:${dismissedAt}:dismiss-${target.value.jobId}`,
      value: {
        actionName: 'DISMISS_DLQ_JOB',
        source: 'CONTROL_TOWER',
        targetAri: `jira:issue:${target.value.incidentKey}`,
        status: 'SUCCESS',
        createdAt: dismissedAt,
      },
    });

    const dismissResult: DlqDismissResult = {
      jobId: target.value.jobId,
      incidentKey: target.value.incidentKey,
      dismissedAt,
    };
    return { ok: true, data: dismissResult as T, meta };
  }

  if (endpoint === 'getMcpIntegrationInfo') {
    const rawLimit =
      typeof payload.recentLimit === 'number' ? Math.trunc(payload.recentLimit) : 10;
    const recentLimit = Math.min(25, Math.max(1, rawLimit));

    const recentMcpAuditCalls = [...previewState.auditLogs]
      .reverse()
      .filter((record) => record.value.source === 'ROVO_MCP')
      .slice(0, recentLimit)
      .map((record) => ({
        actionName: record.value.actionName,
        targetAri: record.value.targetAri,
        status: record.value.status,
        createdAt: record.value.createdAt,
        source: 'ROVO_MCP' as const,
      }));

    const configSnippet = JSON.stringify(
      {
        mcpServers: {
          supplypulse: {
            name: 'SupplyPulse MCP',
            url: buildPreviewMcpEndpoint('REPLACE_WITH_FORGE_APP_UUID'),
            transport: 'streamable-http',
            auth: {
              mode: 'oauth2-atlassian-cloud',
              note: 'Authenticate interactively via Atlassian OAuth 2.0 (no static API keys or tokens).',
            },
          },
        },
      },
      null,
      2,
    );

    const mcpInfo: McpIntegrationInfo = {
      server: {
        serverKey: 'supplypulse-mcp',
        serverName: 'SupplyPulse MCP',
        rovoTag: 'supplypulse',
        endpointTemplate: buildPreviewMcpEndpoint('<app-uuid>'),
        authModel: 'OAuth 2.0 / api.asUser() Zero-Trust Pass-Through',
        zeroExternalEgress: true,
      },
      tools: PREVIEW_MCP_TOOLS,
      recentMcpAuditCalls,
      totalRecentMcpCalls: recentMcpAuditCalls.length,
      clientConfigSnippet: configSnippet,
    };
    return { ok: true, data: mcpInfo as T, meta };
  }

  return {
    ok: false,
    error: {
      code: 'NOT_FOUND',
      message: `Preview adapter has no mock for endpoint "${endpoint}".`,
      retryable: false,
      correlationId: meta.correlationId,
    },
    meta,
  };
}
