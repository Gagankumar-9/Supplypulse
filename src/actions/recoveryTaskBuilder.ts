import { ACTION_DEFAULTS, ASYNC_PIPELINE_DEFAULTS } from '../config/constants';
import type { BlastRadiusAssessment, EpicBlastImpact } from '../engine/types';
import type { AlternateVendorOption } from '../engine/whatIfTypes';
import type { JiraKey, Severity } from '../schemas/domain';

export interface RecoveryTaskSpec {
  readonly summary: string;
  readonly descriptionAdf: Record<string, unknown>;
  readonly labels: string[];
  readonly priorityName: 'Highest' | 'High' | 'Medium' | 'Low';
  readonly linkedEpicKey?: JiraKey;
}

/**
 * Extracts the Jira project key prefix from an issue key (e.g., SUP-101 -> SUP).
 */
export function extractProjectKeyFromIssueKey(issueKey: JiraKey): string {
  const dashIndex = issueKey.indexOf('-');
  return dashIndex > 0 ? issueKey.slice(0, dashIndex) : issueKey;
}

function severityToPriority(severity: Severity): 'Highest' | 'High' | 'Medium' | 'Low' {
  switch (severity) {
    case 'CRITICAL':
      return 'Highest';
    case 'HIGH':
      return 'High';
    case 'MEDIUM':
      return 'Medium';
    case 'LOW':
      return 'Low';
  }
}

function buildAdfDocument(
  paragraphs: ReadonlyArray<string>,
  bullets: ReadonlyArray<string>,
): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = paragraphs.map((text) => ({
    type: 'paragraph',
    content: [{ type: 'text', text }],
  }));

  if (bullets.length > 0) {
    content.push({
      type: 'bulletList',
      content: bullets.map((item) => ({
        type: 'listItem',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: item }],
          },
        ],
      })),
    });
  }

  return {
    version: 1,
    type: 'doc',
    content,
  };
}

function buildRecoveryLabels(): string[] {
  return [...ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS, 'supplypulse-mitigation'];
}

function buildVendorEscalationTask(
  assessment: BlastRadiusAssessment,
  selectedVendor: AlternateVendorOption | null | undefined,
  priorityName: 'Highest' | 'High' | 'Medium' | 'Low',
): RecoveryTaskSpec {
  if (selectedVendor) {
    return {
      summary: `[SupplyPulse] Expedite ${selectedVendor.partNumber} via ${selectedVendor.vendorName} (${selectedVendor.vendorKey}) for ${assessment.incidentKey}`,
      descriptionAdf: buildAdfDocument(
        [
          `Execute alternate supplier allocation for incident ${assessment.incidentKey} (${assessment.overallSeverity} severity, ${assessment.effectiveDelayDays}d disruption).`,
        ],
        [
          `Selected Alternate Vendor: ${selectedVendor.vendorName} (${selectedVendor.vendorKey})`,
          `Target BOM Part: ${selectedVendor.partNumber}`,
          `Expedited Lead Time: ${selectedVendor.expeditedLeadTimeDays} day(s) (standard: ${selectedVendor.leadTimeDays} day(s))`,
          `Expedite Freight Cost: $${selectedVendor.expediteFreightFlatUsd.toLocaleString('en-US')} | Unit Premium: $${selectedVendor.unitCostPremiumUsd.toLocaleString('en-US')}/unit`,
          `Daily Capacity: ${selectedVendor.capacityUnitsPerDay} units/day (${selectedVendor.qualificationStatus})`,
        ],
      ),
      labels: buildRecoveryLabels(),
      priorityName,
    };
  }

  const primaryPart = assessment.partImpacts[0];
  const partSummary = primaryPart
    ? `${primaryPart.partNumber} (supplier ${primaryPart.supplierKey})`
    : 'disrupted BOM parts';

  return {
    summary: `[SupplyPulse] Escalate primary supplier & qualify alternates for ${partSummary} (${assessment.incidentKey})`,
    descriptionAdf: buildAdfDocument(
      [
        `Source qualified alternate vendors and obtain binding recovery ETA from primary supplier for ${assessment.incidentKey}.`,
      ],
      [
        `Incident Severity: ${assessment.overallSeverity} (${assessment.effectiveDelayDays} day delay)`,
        `Impacted Parts Count: ${assessment.totalImpactedParts}`,
        `Total Revenue Exposure: $${assessment.totalRevenueAtRiskUsd.toLocaleString('en-US')}`,
      ],
    ),
    labels: buildRecoveryLabels(),
    priorityName,
  };
}

function buildStakeholderAlignmentTask(
  assessment: BlastRadiusAssessment,
  priorityName: 'Highest' | 'High' | 'Medium' | 'Low',
): RecoveryTaskSpec {
  return {
    summary: `[SupplyPulse] Align production buffer & war-room owners for ${assessment.incidentKey} ($${assessment.totalRevenueAtRiskUsd.toLocaleString('en-US')} at risk)`,
    descriptionAdf: buildAdfDocument(
      [
        `Coordinate inventory buffer allocation, war-room cadence, and executive communications for supply disruption ${assessment.incidentKey}.`,
      ],
      [
        `Units at Risk: ${assessment.totalUnitsAtRisk.toLocaleString('en-US')}`,
        `Revenue at Risk: $${assessment.totalRevenueAtRiskUsd.toLocaleString('en-US')}`,
        `Impacted Downstream Epics: ${assessment.totalImpactedEpics}`,
        `Composite Risk Score: ${assessment.overallRiskScore.compositeScore}/100`,
      ],
    ),
    labels: buildRecoveryLabels(),
    priorityName,
  };
}

function buildEpicRecoveryTask(
  incidentKey: JiraKey,
  epic: EpicBlastImpact,
): RecoveryTaskSpec {
  return {
    summary: `[SupplyPulse] Re-baseline schedule & mitigate ${epic.epicKey} (${epic.criticalPathDelayDays}d delay from ${incidentKey})`,
    descriptionAdf: buildAdfDocument(
      [
        `Mitigate critical-path schedule impact on Jira epic ${epic.epicKey} caused by upstream disruption ${incidentKey}.`,
      ],
      [
        `Blocking BOM Parts: ${epic.blockingPartNumbers.join(', ')}`,
        `Critical-Path Delay: ${epic.criticalPathDelayDays} day(s)`,
        `Epic Units at Risk: ${epic.unitsAtRisk.toLocaleString('en-US')}`,
        `Epic Revenue at Risk: $${epic.revenueAtRiskUsd.toLocaleString('en-US')}`,
      ],
    ),
    labels: buildRecoveryLabels(),
    priorityName: severityToPriority(epic.severity),
    linkedEpicKey: epic.epicKey,
  };
}

/**
 * Deterministically constructs prioritized Jira recovery task specs capped at
 * ACTION_DEFAULTS.MAX_RECOVERY_TASKS_PER_RUN with loop-prevention labels attached.
 */
export function buildRecoveryTaskPlan(params: {
  readonly assessment: BlastRadiusAssessment;
  readonly selectedVendor?: AlternateVendorOption | null;
  readonly maxTasks?: number;
}): RecoveryTaskSpec[] {
  const cap = Math.max(
    0,
    Math.min(
      params.maxTasks ?? ACTION_DEFAULTS.MAX_RECOVERY_TASKS_PER_RUN,
      ACTION_DEFAULTS.MAX_RECOVERY_TASKS_PER_RUN,
    ),
  );
  if (cap === 0) {
    return [];
  }

  const priorityName = severityToPriority(params.assessment.overallSeverity);
  const plan: RecoveryTaskSpec[] = [
    buildVendorEscalationTask(params.assessment, params.selectedVendor, priorityName),
  ];

  if (plan.length < cap) {
    plan.push(buildStakeholderAlignmentTask(params.assessment, priorityName));
  }

  for (const epic of params.assessment.epicImpacts) {
    if (plan.length >= cap) {
      break;
    }
    plan.push(buildEpicRecoveryTask(params.assessment.incidentKey, epic));
  }

  return plan;
}
