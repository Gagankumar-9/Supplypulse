import { escapeXml } from '../actions/warRoomBuilder';
import { calculateBlastRadius } from '../engine/blastRadiusCalculator';
import type { BlastRadiusAssessment } from '../engine/types';
import type { AlternateVendorOption } from '../engine/whatIfTypes';
import type { DependencyGraphResult } from '../graph/types';
import type {
  BlastRadiusSnapshot,
  BomDependency,
  DlqJob,
  JiraKey,
} from '../schemas/domain';
import { ValidationError } from '../security/errors';

export const DEMO_SCENARIO_ID = 'voltdrive-q4-ev-disruption-v1' as const;
export const DEMO_SEED_MANIFEST_KEY_PREFIX = 'demo-seed-manifest:' as const;
export const DEFAULT_DEMO_PROJECT_KEY = 'SUP' as const;

export type DemoEpicSlot = 'LINE_A' | 'LINE_B' | 'LINE_C';
export type DemoIncidentTier = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export interface DemoEpicSpec {
  readonly slot: DemoEpicSlot;
  readonly key: JiraKey;
  readonly summary: string;
  readonly description: string;
}

export interface DemoConfluencePageSpec {
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly pageId: string;
  readonly title: string;
  readonly storageXhtml: string;
}

export interface DemoIncidentSpec {
  readonly tier: DemoIncidentTier;
  readonly incidentKey: JiraKey;
  readonly summary: string;
  readonly description: string;
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly confluencePageId: string;
  readonly delayDays: number;
  readonly labels: ReadonlyArray<string>;
  readonly linkedEpicKeys: ReadonlyArray<JiraKey>;
  readonly assessment: BlastRadiusAssessment;
}

export interface DemoScenarioBlueprint {
  readonly scenarioId: string;
  readonly scenarioName: string;
  readonly projectKey: string;
  readonly generatedAt: string;
  readonly epics: ReadonlyArray<DemoEpicSpec>;
  readonly incidents: ReadonlyArray<DemoIncidentSpec>;
  readonly bomDependencies: ReadonlyArray<BomDependency>;
  readonly snapshots: ReadonlyArray<BlastRadiusSnapshot>;
  readonly vendorsByPart: Readonly<Record<string, ReadonlyArray<AlternateVendorOption>>>;
  readonly confluencePages: ReadonlyArray<DemoConfluencePageSpec>;
  readonly dlqJob: DlqJob;
  readonly totalRevenueAtRiskUsd: number;
}

interface RawEpicTemplate {
  readonly slot: DemoEpicSlot;
  readonly suffixNumber: number;
  readonly summary: string;
  readonly description: string;
}

interface RawBomLineTemplate {
  readonly epicSlot: DemoEpicSlot;
  readonly dailyUnitRate: number;
  readonly unitMarginUsd: number;
  readonly leadTimeDays: number;
}

interface RawVendorTemplate {
  readonly vendorKey: string;
  readonly vendorName: string;
  readonly leadTimeDays: number;
  readonly expeditedLeadTimeDays: number;
  readonly unitCostPremiumUsd: number;
  readonly expediteFreightFlatUsd: number;
  readonly capacityUnitsPerDay: number;
  readonly qualificationStatus: AlternateVendorOption['qualificationStatus'];
  readonly region: string;
}

interface RawIncidentTemplate {
  readonly tier: DemoIncidentTier;
  readonly suffixNumber: number;
  readonly summary: string;
  readonly description: string;
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly defaultPageId: string;
  readonly pageTitle: string;
  readonly delayDays: number;
  readonly labels: ReadonlyArray<string>;
  readonly bomLines: ReadonlyArray<RawBomLineTemplate>;
  readonly vendors: ReadonlyArray<RawVendorTemplate>;
}

const DEMO_EPICS: ReadonlyArray<RawEpicTemplate> = [
  {
    slot: 'LINE_A',
    suffixNumber: 401,
    summary: 'Urban EV Scooter Assembly Line A — Q4 Production',
    description: 'High-volume assembly line for VoltDrive Urban EV Scooter fleet (120 units/day).',
  },
  {
    slot: 'LINE_B',
    suffixNumber: 402,
    summary: 'Cargo E-Bike Fleet Line B — Commercial Delivery',
    description: 'Commercial last-mile cargo e-bike assembly line (65 units/day).',
  },
  {
    slot: 'LINE_C',
    suffixNumber: 403,
    summary: 'Smart Telemetry Pod Line C — Connected IoT',
    description: 'Telematics & BMS telemetry module assembly line (90 units/day).',
  },
];

const DEMO_INCIDENTS: ReadonlyArray<RawIncidentTemplate> = [
  {
    tier: 'CRITICAL',
    suffixNumber: 101,
    summary: '72V Lithium-Ion Cell Pack Shipment Delayed 11 Days (Port Congestion)',
    description:
      'Primary ocean freight container holding BOM-BAT-72V cells from SUPPLIER-CATL-01 is held at port customs. Estimated 11-day assembly impact.',
    partNumber: 'BOM-BAT-72V',
    supplierKey: 'SUPPLIER-CATL-01',
    defaultPageId: 'demo-avl-bat-72v',
    pageTitle: '[VoltDrive BOM & AVL] BOM-BAT-72V — 72V Lithium-Ion Cell Pack',
    delayDays: 11,
    labels: ['supplier-delay', 'supplypulse-demo', 'part:BOM-BAT-72V', 'delay-days:11'],
    bomLines: [
      { epicSlot: 'LINE_A', dailyUnitRate: 120, unitMarginUsd: 185, leadTimeDays: 18 },
      { epicSlot: 'LINE_B', dailyUnitRate: 65, unitMarginUsd: 240, leadTimeDays: 18 },
    ],
    vendors: [
      {
        vendorKey: 'VND-PANASONIC-JP',
        vendorName: 'Panasonic Energy Japan',
        leadTimeDays: 6,
        expeditedLeadTimeDays: 3,
        unitCostPremiumUsd: 14,
        expediteFreightFlatUsd: 9500,
        capacityUnitsPerDay: 185,
        qualificationStatus: 'APPROVED',
        region: 'APAC',
      },
      {
        vendorKey: 'VND-LG-KR',
        vendorName: 'LG Energy Solution Korea',
        leadTimeDays: 7,
        expeditedLeadTimeDays: 4,
        unitCostPremiumUsd: 11,
        expediteFreightFlatUsd: 7200,
        capacityUnitsPerDay: 140,
        qualificationStatus: 'APPROVED',
        region: 'APAC',
      },
      {
        vendorKey: 'VND-BYD-VN',
        vendorName: 'BYD Battery Vietnam',
        leadTimeDays: 8,
        expeditedLeadTimeDays: 5,
        unitCostPremiumUsd: 8,
        expediteFreightFlatUsd: 6000,
        capacityUnitsPerDay: 200,
        qualificationStatus: 'CONDITIONAL',
        region: 'APAC',
      },
      {
        vendorKey: 'VND-UNQUAL-XX',
        vendorName: 'Unqualified Spot Cell Broker',
        leadTimeDays: 4,
        expeditedLeadTimeDays: 2,
        unitCostPremiumUsd: 3,
        expediteFreightFlatUsd: 4000,
        capacityUnitsPerDay: 250,
        qualificationStatus: 'RESTRICTED',
        region: 'EMEA',
      },
    ],
  },
  {
    tier: 'HIGH',
    suffixNumber: 102,
    summary: 'ARM Cortex-M7 Motor Controller IC Shortage (6-Day Wafer Fab Hold)',
    description:
      'Foundry quality hold on BOM-MCU-7740 silicon wafers supplied by SUPPLIER-STM-02 introduces a 6-day delivery gap.',
    partNumber: 'BOM-MCU-7740',
    supplierKey: 'SUPPLIER-STM-02',
    defaultPageId: 'demo-avl-mcu-7740',
    pageTitle: '[VoltDrive BOM & AVL] BOM-MCU-7740 — ARM Cortex-M7 Motor Controller IC',
    delayDays: 6,
    labels: ['supplier-delay', 'supplypulse-demo', 'part:BOM-MCU-7740', 'delay-days:6'],
    bomLines: [
      { epicSlot: 'LINE_A', dailyUnitRate: 120, unitMarginUsd: 185, leadTimeDays: 14 },
      { epicSlot: 'LINE_C', dailyUnitRate: 90, unitMarginUsd: 130, leadTimeDays: 14 },
    ],
    vendors: [
      {
        vendorKey: 'VND-NXP-NL',
        vendorName: 'NXP Semiconductors Eindhoven',
        leadTimeDays: 5,
        expeditedLeadTimeDays: 2,
        unitCostPremiumUsd: 9,
        expediteFreightFlatUsd: 5500,
        capacityUnitsPerDay: 220,
        qualificationStatus: 'APPROVED',
        region: 'EMEA',
      },
      {
        vendorKey: 'VND-TI-US',
        vendorName: 'Texas Instruments Dallas Fab',
        leadTimeDays: 6,
        expeditedLeadTimeDays: 3,
        unitCostPremiumUsd: 7,
        expediteFreightFlatUsd: 4800,
        capacityUnitsPerDay: 160,
        qualificationStatus: 'APPROVED',
        region: 'NA',
      },
    ],
  },
  {
    tier: 'MEDIUM',
    suffixNumber: 103,
    summary: 'CNC 6061 Aluminum Chassis Extrusion Quality Hold (4-Day Rework)',
    description:
      'Incoming inspection flagged anodizing tolerance drift on BOM-CHS-6061 frames from SUPPLIER-ALCOA-03 requiring 4-day rework.',
    partNumber: 'BOM-CHS-6061',
    supplierKey: 'SUPPLIER-ALCOA-03',
    defaultPageId: 'demo-avl-chs-6061',
    pageTitle: '[VoltDrive BOM & AVL] BOM-CHS-6061 — CNC 6061 Aluminum Chassis',
    delayDays: 4,
    labels: ['quality-hold', 'supplypulse-demo', 'part:BOM-CHS-6061', 'delay-days:4'],
    bomLines: [
      { epicSlot: 'LINE_B', dailyUnitRate: 65, unitMarginUsd: 240, leadTimeDays: 9 },
    ],
    vendors: [
      {
        vendorKey: 'VND-HYDRO-NO',
        vendorName: 'Hydro Extrusions Norway',
        leadTimeDays: 4,
        expeditedLeadTimeDays: 2,
        unitCostPremiumUsd: 6,
        expediteFreightFlatUsd: 3200,
        capacityUnitsPerDay: 100,
        qualificationStatus: 'APPROVED',
        region: 'EMEA',
      },
      {
        vendorKey: 'VND-KAISER-US',
        vendorName: 'Kaiser Aluminum Precision US',
        leadTimeDays: 5,
        expeditedLeadTimeDays: 3,
        unitCostPremiumUsd: 4,
        expediteFreightFlatUsd: 2500,
        capacityUnitsPerDay: 80,
        qualificationStatus: 'CONDITIONAL',
        region: 'NA',
      },
    ],
  },
];

const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,9}$/;

/**
 * Validates and normalizes a Jira project key prefix for demo records.
 */
export function normalizeDemoProjectKey(rawProjectKey?: string): string {
  const candidate = (rawProjectKey ?? DEFAULT_DEMO_PROJECT_KEY).trim().toUpperCase();
  if (!PROJECT_KEY_PATTERN.test(candidate)) {
    throw new ValidationError(
      `Invalid projectKey "${candidate}". Expected 2-10 uppercase alphanumeric/underscore characters starting with a letter.`,
    );
  }
  return candidate;
}

/**
 * Renders Confluence Storage Format XHTML containing both a visual Approved Vendor List
 * table and exact `AVL_VENDOR | ...` marker lines parsed by vendorCatalog.ts.
 */
export function buildDemoConfluenceAvlXhtml(params: {
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly title: string;
  readonly bomDependencies: ReadonlyArray<BomDependency>;
  readonly vendors: ReadonlyArray<AlternateVendorOption>;
  readonly generatedAt: string;
}): string {
  const bomRows = params.bomDependencies
    .map(
      (dep) =>
        '<tr>' +
        `<td>${escapeXml(dep.partNumber)}</td>` +
        `<td>${escapeXml(dep.supplierKey)}</td>` +
        `<td>${escapeXml(dep.epicKey)}</td>` +
        `<td>${escapeXml(String(dep.dailyUnitRate))}</td>` +
        `<td>${escapeXml(`$${dep.unitMarginUsd}`)}</td>` +
        `<td>${escapeXml(String(dep.leadTimeDays))}</td>` +
        '</tr>',
    )
    .join('');

  const vendorTableRows = params.vendors
    .map(
      (vendor) =>
        '<tr>' +
        `<td>${escapeXml(vendor.vendorKey)}</td>` +
        `<td>${escapeXml(vendor.vendorName)}</td>` +
        `<td>${escapeXml(vendor.partNumber)}</td>` +
        `<td>${escapeXml(String(vendor.leadTimeDays))}</td>` +
        `<td>${escapeXml(String(vendor.expeditedLeadTimeDays))}</td>` +
        `<td>${escapeXml(String(vendor.unitCostPremiumUsd))}</td>` +
        `<td>${escapeXml(String(vendor.expediteFreightFlatUsd))}</td>` +
        `<td>${escapeXml(String(vendor.capacityUnitsPerDay))}</td>` +
        `<td>${escapeXml(vendor.qualificationStatus)}</td>` +
        `<td>${escapeXml(vendor.region)}</td>` +
        '</tr>',
    )
    .join('');

  const avlMarkers = params.vendors
    .map((vendor) => {
      const line = [
        'AVL_VENDOR',
        vendor.vendorKey,
        vendor.vendorName,
        vendor.partNumber,
        vendor.leadTimeDays,
        vendor.expeditedLeadTimeDays,
        vendor.unitCostPremiumUsd,
        vendor.expediteFreightFlatUsd,
        vendor.capacityUnitsPerDay,
        vendor.qualificationStatus,
        vendor.region,
      ].join(' | ');
      return `<p><code>${escapeXml(line)}</code></p>`;
    })
    .join('');

  return (
    `<h1>${escapeXml(params.title)}</h1>` +
    `<p><strong>Scenario:</strong> VoltDrive Mobility — Q4 EV Fleet Disruption | <strong>Primary Supplier:</strong> ${escapeXml(params.supplierKey)}</p>` +
    '<h2>Bill-of-Materials Line Allocations</h2>' +
    '<table><thead><tr><th>Part Number</th><th>Primary Supplier</th><th>Assembly Epic</th><th>Daily Units</th><th>Unit Margin</th><th>Lead Time (Days)</th></tr></thead>' +
    `<tbody>${bomRows}</tbody></table>` +
    '<h2>Approved Vendor List (AVL)</h2>' +
    '<table><thead><tr><th>Vendor Key</th><th>Vendor Name</th><th>Part Number</th><th>Lead Days</th><th>Expedited Days</th><th>Unit Premium (USD)</th><th>Expedite Freight (USD)</th><th>Daily Capacity</th><th>Status</th><th>Region</th></tr></thead>' +
    `<tbody>${vendorTableRows}</tbody></table>` +
    `<h3>Machine-Readable AVL Feed</h3>${avlMarkers}` +
    `<p><em>Seeded by SupplyPulse Demo Engine at ${escapeXml(params.generatedAt)}</em></p>`
  );
}

/**
 * Pure deterministic builder for the VoltDrive EV disruption scenario.
 * Computes all BlastRadiusSnapshots directly via calculateBlastRadius() so
 * seeded KPIs match live calculations 1:1.
 */
export function buildDemoScenarioBlueprint(params?: {
  readonly projectKey?: string;
  readonly confluencePageIds?: Readonly<Partial<Record<string, string>>>;
  readonly epicKeyOverrides?: Readonly<Partial<Record<DemoEpicSlot, JiraKey>>>;
  readonly incidentKeyOverrides?: Readonly<Partial<Record<DemoIncidentTier, JiraKey>>>;
  readonly generatedAt?: string;
}): DemoScenarioBlueprint {
  const projectKey = normalizeDemoProjectKey(params?.projectKey);
  const generatedAt = params?.generatedAt ?? new Date().toISOString();

  const epics: DemoEpicSpec[] = DEMO_EPICS.map((tpl) => ({
    slot: tpl.slot,
    key: params?.epicKeyOverrides?.[tpl.slot] ?? (`${projectKey}-${tpl.suffixNumber}` as JiraKey),
    summary: tpl.summary,
    description: tpl.description,
  }));

  const epicKeyBySlot = new Map<DemoEpicSlot, JiraKey>(
    epics.map((epic) => [epic.slot, epic.key]),
  );

  const bomDependencies: BomDependency[] = [];
  const snapshots: BlastRadiusSnapshot[] = [];
  const vendorsByPart: Record<string, AlternateVendorOption[]> = {};
  const confluencePages: DemoConfluencePageSpec[] = [];
  const incidents: DemoIncidentSpec[] = [];

  for (const tpl of DEMO_INCIDENTS) {
    const pageId = params?.confluencePageIds?.[tpl.partNumber] ?? tpl.defaultPageId;
    const incidentKey =
      params?.incidentKeyOverrides?.[tpl.tier] ??
      (`${projectKey}-${tpl.suffixNumber}` as JiraKey);

    const incidentBomDeps: BomDependency[] = tpl.bomLines.map((line) => {
      const epicKey = epicKeyBySlot.get(line.epicSlot);
      if (!epicKey) {
        throw new ValidationError(`Missing epic mapping for slot ${line.epicSlot}.`);
      }
      return {
        partNumber: tpl.partNumber,
        supplierKey: tpl.supplierKey,
        confluencePageId: pageId,
        epicKey,
        dailyUnitRate: line.dailyUnitRate,
        unitMarginUsd: line.unitMarginUsd,
        leadTimeDays: line.leadTimeDays,
      };
    });

    bomDependencies.push(...incidentBomDeps);

    const syntheticGraph: DependencyGraphResult = {
      incidentKey,
      incidentSummary: tpl.summary,
      incidentStatus: 'Open',
      delayDays: tpl.delayDays,
      nodes: [
        {
          id: `incident:${incidentKey}`,
          ari: `jira:issue:${incidentKey}`,
          type: 'INCIDENT',
          key: incidentKey,
          label: tpl.summary,
          metadata: { delayDays: tpl.delayDays },
        },
        {
          id: `part:${tpl.partNumber}`,
          ari: `supplypulse:part:${tpl.partNumber}`,
          type: 'PART',
          key: tpl.partNumber,
          label: tpl.partNumber,
          metadata: { supplierKey: tpl.supplierKey },
        },
      ],
      edges: [
        {
          id: `edge:${incidentKey}->${tpl.partNumber}`,
          fromId: `incident:${incidentKey}`,
          toId: `part:${tpl.partNumber}`,
          relation: 'IMPACTS_PART',
        },
      ],
      bomDependencies: incidentBomDeps,
      dataSource: 'KVS_HYBRID',
      cached: false,
      fetchedAt: generatedAt,
      latencyMs: 1,
    };

    const assessment = calculateBlastRadius({
      graph: syntheticGraph,
      computedAt: generatedAt,
    });
    snapshots.push(...assessment.snapshots);

    const partVendors: AlternateVendorOption[] = tpl.vendors.map((v) => ({
      vendorKey: v.vendorKey,
      vendorName: v.vendorName,
      partNumber: tpl.partNumber,
      leadTimeDays: v.leadTimeDays,
      expeditedLeadTimeDays: v.expeditedLeadTimeDays,
      unitCostPremiumUsd: v.unitCostPremiumUsd,
      expediteFreightFlatUsd: v.expediteFreightFlatUsd,
      capacityUnitsPerDay: v.capacityUnitsPerDay,
      qualificationStatus: v.qualificationStatus,
      region: v.region,
      source: 'CONFLUENCE_AVL',
      confluencePageId: pageId,
    }));
    vendorsByPart[tpl.partNumber] = partVendors;

    const storageXhtml = buildDemoConfluenceAvlXhtml({
      partNumber: tpl.partNumber,
      supplierKey: tpl.supplierKey,
      title: tpl.pageTitle,
      bomDependencies: incidentBomDeps,
      vendors: partVendors,
      generatedAt,
    });

    confluencePages.push({
      partNumber: tpl.partNumber,
      supplierKey: tpl.supplierKey,
      pageId,
      title: tpl.pageTitle,
      storageXhtml,
    });

    incidents.push({
      tier: tpl.tier,
      incidentKey,
      summary: tpl.summary,
      description: tpl.description,
      partNumber: tpl.partNumber,
      supplierKey: tpl.supplierKey,
      confluencePageId: pageId,
      delayDays: tpl.delayDays,
      labels: [...tpl.labels],
      linkedEpicKeys: incidentBomDeps.map((d) => d.epicKey),
      assessment,
    });
  }

  const highIncident = incidents.find((i) => i.tier === 'HIGH') ?? incidents[0];
  const dlqJob: DlqJob = {
    jobId: 'dlq-demo-voltdrive-001',
    eventType: 'avi:jira:updated:issue',
    incidentKey: highIncident?.incidentKey ?? (`${projectKey}-102` as JiraKey),
    errorCode: 'UPSTREAM_UNAVAILABLE',
    retryCount: 3,
    failedAt: generatedAt,
  };

  const totalRevenueAtRiskUsd = incidents.reduce(
    (sum, item) => sum + item.assessment.totalRevenueAtRiskUsd,
    0,
  );

  return {
    scenarioId: DEMO_SCENARIO_ID,
    scenarioName: 'VoltDrive Mobility — Q4 EV Fleet Disruption',
    projectKey,
    generatedAt,
    epics,
    incidents,
    bomDependencies,
    snapshots,
    vendorsByPart,
    confluencePages,
    dlqJob,
    totalRevenueAtRiskUsd,
  };
}
