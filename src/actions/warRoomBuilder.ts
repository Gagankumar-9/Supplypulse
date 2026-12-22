import { ACTION_DEFAULTS } from '../config/constants';
import type { BlastRadiusAssessment } from '../engine/types';
import type { AlternateVendorOption } from '../engine/whatIfTypes';
import type { JiraKey, Severity } from '../schemas/domain';

const XML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/**
 * Escapes XML special characters so untrusted Jira/Confluence strings cannot break
 * or inject markup into Confluence Storage XHTML.
 */
export function escapeXml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => XML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Builds a deterministic, length-clamped War-Room Confluence page title.
 */
export function buildWarRoomTitle(params: {
  readonly incidentKey: JiraKey;
  readonly overallSeverity: Severity;
  readonly customTitle?: string;
}): string {
  const trimmedCustom = params.customTitle?.trim();
  const rawTitle =
    trimmedCustom !== undefined && trimmedCustom.length > 0
      ? trimmedCustom
      : `[SupplyPulse War Room] ${params.incidentKey} — ${params.overallSeverity} Supply Disruption`;

  return rawTitle.slice(0, ACTION_DEFAULTS.MAX_WAR_ROOM_TITLE_LENGTH).trim();
}

function formatUsd(amount: number): string {
  return `$${Math.trunc(amount).toLocaleString('en-US')}`;
}

function renderImpactBannerTable(assessment: BlastRadiusAssessment): string {
  const sourceLabel = assessment.degradedReason
    ? `${assessment.dataSource} (${assessment.degradedReason})`
    : assessment.dataSource;

  const rows: ReadonlyArray<readonly [string, string]> = [
    ['Incident', `${assessment.incidentKey} — ${assessment.incidentSummary}`],
    ['Severity', assessment.overallSeverity],
    ['Effective Delay (Days)', String(assessment.effectiveDelayDays)],
    ['Units at Risk', assessment.totalUnitsAtRisk.toLocaleString('en-US')],
    ['Revenue at Risk (USD)', formatUsd(assessment.totalRevenueAtRiskUsd)],
    ['Composite Risk Score', `${assessment.overallRiskScore.compositeScore} / 100`],
    ['Data Source', sourceLabel],
  ];

  const rowHtml = rows
    .map(
      ([label, value]) =>
        `<tr><th>${escapeXml(label)}</th><td>${escapeXml(value)}</td></tr>`,
    )
    .join('');

  return `<h2>Executive Impact Summary</h2><table><tbody>${rowHtml}</tbody></table>`;
}

function renderImpactedPartsTable(assessment: BlastRadiusAssessment): string {
  if (assessment.partImpacts.length === 0) {
    return '<h2>Impacted BOM Parts &amp; Downstream Epics</h2><p>No mapped BOM dependencies were found for this incident.</p>';
  }

  const bodyRows = assessment.partImpacts
    .map((part) => {
      const epics = part.impactedEpicKeys.length > 0 ? part.impactedEpicKeys.join(', ') : 'None';
      return (
        '<tr>' +
        `<td>${escapeXml(part.partNumber)}</td>` +
        `<td>${escapeXml(part.supplierKey)}</td>` +
        `<td>${escapeXml(epics)}</td>` +
        `<td>${escapeXml(part.unitsAtRisk.toLocaleString('en-US'))}</td>` +
        `<td>${escapeXml(formatUsd(part.revenueAtRiskUsd))}</td>` +
        `<td>${escapeXml(part.severity)}</td>` +
        '</tr>'
      );
    })
    .join('');

  return (
    '<h2>Impacted BOM Parts &amp; Downstream Epics</h2>' +
    '<table><thead><tr>' +
    '<th>Part Number</th>' +
    '<th>Supplier Key</th>' +
    '<th>Impacted Epics</th>' +
    '<th>Units at Risk</th>' +
    '<th>Revenue at Risk (USD)</th>' +
    '<th>Severity</th>' +
    `</tr></thead><tbody>${bodyRows}</tbody></table>`
  );
}

function renderAlternateVendorsTable(alternateVendors: ReadonlyArray<AlternateVendorOption>): string {
  const topVendors = alternateVendors.slice(0, 5);
  if (topVendors.length === 0) {
    return '<h2>Qualified Alternate Vendors</h2><p>No qualified alternate vendors found in Confluence AVL or BOM catalog.</p>';
  }

  const bodyRows = topVendors
    .map(
      (vendor) =>
        '<tr>' +
        `<td>${escapeXml(vendor.vendorName)}</td>` +
        `<td>${escapeXml(vendor.vendorKey)}</td>` +
        `<td>${escapeXml(String(vendor.expeditedLeadTimeDays))}</td>` +
        `<td>${escapeXml(formatUsd(vendor.expediteFreightFlatUsd))}</td>` +
        `<td>${escapeXml(formatUsd(vendor.unitCostPremiumUsd))}</td>` +
        `<td>${escapeXml(String(vendor.capacityUnitsPerDay))}</td>` +
        `<td>${escapeXml(vendor.qualificationStatus)}</td>` +
        '</tr>',
    )
    .join('');

  return (
    '<h2>Qualified Alternate Vendors (Top 5)</h2>' +
    '<table><thead><tr>' +
    '<th>Vendor Name</th>' +
    '<th>Vendor Key</th>' +
    '<th>Expedited Lead Time (Days)</th>' +
    '<th>Expedite Freight (USD)</th>' +
    '<th>Unit Premium (USD)</th>' +
    '<th>Capacity (Units/Day)</th>' +
    '<th>Qualification Status</th>' +
    `</tr></thead><tbody>${bodyRows}</tbody></table>`
  );
}

function renderMitigationChecklist(
  assessment: BlastRadiusAssessment,
  alternateVendors: ReadonlyArray<AlternateVendorOption>,
): string {
  const leadPart = assessment.partImpacts[0]?.partNumber ?? 'impacted BOM parts';
  const topVendor = alternateVendors[0];
  const vendorStep = topVendor
    ? `Procurement: Issue expedited PO / allocation hold with ${topVendor.vendorName} (${topVendor.vendorKey}) for ${leadPart} (${topVendor.expeditedLeadTimeDays}d expedited lead time).`
    : `Procurement: Escalate primary supplier recovery ETA and qualify alternate vendors for ${leadPart}.`;

  const checklistItems = [
    vendorStep,
    `Engineering: Validate substitute component compatibility and safety-stock coverage across ${assessment.totalImpactedEpics} downstream Jira epic(s).`,
    `Program Management: Re-baseline critical-path schedules for ${assessment.incidentKey} (${assessment.effectiveDelayDays}d delay) and track Jira recovery tasks.`,
    `Executive Sign-Off: Approve mitigation budget against ${formatUsd(assessment.totalRevenueAtRiskUsd)} modeled revenue exposure.`,
  ];

  const tasksXml = checklistItems
    .map(
      (text, idx) =>
        `<ac:task><ac:task-id>${idx + 1}</ac:task-id><ac:task-status>incomplete</ac:task-status><ac:task-body>${escapeXml(text)}</ac:task-body></ac:task>`,
    )
    .join('');

  return `<h2>Mitigation Action Checklist</h2><ac:task-list>${tasksXml}</ac:task-list>`;
}

/**
 * Generates Confluence Storage Format XHTML summarizing blast radius, parts,
 * alternate vendors, and mitigation tasks with strict XML entity escaping.
 */
export function buildWarRoomStorageXhtml(params: {
  readonly assessment: BlastRadiusAssessment;
  readonly alternateVendors: ReadonlyArray<AlternateVendorOption>;
  readonly generatedAt: string;
  readonly correlationId: string;
}): string {
  const banner = renderImpactBannerTable(params.assessment);
  const partsTable = renderImpactedPartsTable(params.assessment);
  const vendorsTable = renderAlternateVendorsTable(params.alternateVendors);
  const checklist = renderMitigationChecklist(params.assessment, params.alternateVendors);
  const footer =
    '<hr />' +
    `<p><em>Generated by SupplyPulse at ${escapeXml(params.generatedAt)} | Correlation ID: ${escapeXml(params.correlationId)}</em></p>`;

  return `${banner}${partsTable}${vendorsTable}${checklist}${footer}`;
}
