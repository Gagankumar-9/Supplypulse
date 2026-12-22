import { resolveIncidentGraph } from '../graph/graphService';
import type { JiraKey } from '../schemas/domain';
import { ResourceNotFoundError } from '../security/errors';
import { createLogger } from '../security/logger';
import { calculateBlastRadius } from './blastRadiusCalculator';
import { resolveAlternateVendorsForPart } from './vendorCatalog';
import { compareVendorScenarios, simulateWhatIfScenario } from './whatIfSimulator';
import type {
  AlternateVendorOption,
  WhatIfExecutiveReport,
  WhatIfScenarioInput,
} from './whatIfTypes';

export async function findQualifiedAlternateVendors(params: {
  readonly partNumber: string;
  readonly maxLeadTimeDays?: number;
  readonly includeRestricted?: boolean;
  readonly authMode?: 'asUser' | 'asApp';
  readonly correlationId?: string;
}): Promise<AlternateVendorOption[]> {
  const logger = createLogger('what-if-service', params.correlationId);
  const vendors = await resolveAlternateVendorsForPart(params);
  logger.info('alternate_vendors_resolved', {
    partNumber: params.partNumber.trim().toUpperCase(),
    vendorCount: vendors.length,
    includeRestricted: params.includeRestricted === true,
  });
  return vendors;
}

/**
 * Runs a strictly read-only What-If delay & alternate-vendor ROI simulation.
 * Never persists snapshots or mutates Jira/Confluence state.
 */
export async function runWhatIfSimulation(params: {
  readonly incidentKey: JiraKey;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly scenario: WhatIfScenarioInput;
  readonly bypassCache?: boolean;
  readonly correlationId?: string;
}): Promise<WhatIfExecutiveReport> {
  const logger = createLogger('what-if-service', params.correlationId);

  const graph = await resolveIncidentGraph({
    incidentKey: params.incidentKey,
    cloudId: params.cloudId,
    actorAccountId: params.actorAccountId,
    authMode: 'asUser',
    ...(params.bypassCache !== undefined ? { bypassCache: params.bypassCache } : {}),
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  const baseline = calculateBlastRadius({ graph });

  const targetPartNumber =
    params.scenario.partNumber?.trim().toUpperCase() ??
    baseline.partImpacts[0]?.partNumber;

  const availableVendors =
    targetPartNumber !== undefined
      ? await resolveAlternateVendorsForPart({
          partNumber: targetPartNumber,
          bomDependencies: graph.bomDependencies,
          authMode: 'asUser',
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        })
      : [];

  const scenarioWithoutVendor: Omit<WhatIfScenarioInput, 'targetVendorKey'> = {
    ...(params.scenario.delayDaysOverride !== undefined
      ? { delayDaysOverride: params.scenario.delayDaysOverride }
      : {}),
    ...(targetPartNumber !== undefined ? { partNumber: targetPartNumber } : {}),
    ...(params.scenario.useExpeditedFreight !== undefined
      ? { useExpeditedFreight: params.scenario.useExpeditedFreight }
      : {}),
    ...(params.scenario.customExpediteCostUsd !== undefined
      ? { customExpediteCostUsd: params.scenario.customExpediteCostUsd }
      : {}),
    ...(params.scenario.unitPremiumOverrideUsd !== undefined
      ? { unitPremiumOverrideUsd: params.scenario.unitPremiumOverrideUsd }
      : {}),
  };

  const rankedVendorOptions = compareVendorScenarios({
    graph,
    baseline,
    vendors: availableVendors,
    scenario: scenarioWithoutVendor,
  });

  let selectedVendor: AlternateVendorOption | null = null;
  if (params.scenario.targetVendorKey !== undefined) {
    const matched = availableVendors.find(
      (vendor) => vendor.vendorKey === params.scenario.targetVendorKey,
    );
    if (!matched) {
      throw new ResourceNotFoundError(
        `Alternate vendor '${params.scenario.targetVendorKey}' was not found for part '${targetPartNumber ?? 'UNKNOWN'}'.`,
        {
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
          details: {
            incidentKey: params.incidentKey,
            targetVendorKey: params.scenario.targetVendorKey,
          },
        },
      );
    }
    selectedVendor = matched;
  } else if (params.scenario.useExpeditedFreight !== undefined) {
    selectedVendor = rankedVendorOptions[0]?.selectedVendor ?? null;
  }

  const activeSimulation = simulateWhatIfScenario({
    graph,
    baseline,
    scenario: {
      ...params.scenario,
      ...(targetPartNumber !== undefined ? { partNumber: targetPartNumber } : {}),
    },
    vendor: selectedVendor,
  });

  logger.info('what_if_simulation_completed', {
    incidentKey: params.incidentKey,
    targetPartNumber: targetPartNumber ?? null,
    selectedVendorKey: selectedVendor?.vendorKey ?? null,
    netSavingsUsd: activeSimulation.netSavingsUsd,
    roiPercent: activeSimulation.roiPercent,
    verdict: activeSimulation.verdict,
  });

  return {
    incidentKey: params.incidentKey,
    baseline,
    activeSimulation,
    rankedVendorOptions,
    availableVendors,
  };
}
