import type { IncidentSummaryRow, Severity } from '../types/controlTower';
import { formatCompactUsd, formatUnits, formatUsd } from '../utils/dashboardModel';

export interface IncidentBoardProps {
  readonly incidents: ReadonlyArray<IncidentSummaryRow>;
  readonly totalIncidentCount: number;
  readonly totalPortfolioRevenueUsd?: number;
  readonly selectedIncidentKey: string | null;
  readonly severityFilter: Severity | 'ALL';
  readonly searchQuery: string;
  readonly onSeverityFilterChange: (severity: Severity | 'ALL') => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSelectIncident: (incidentKey: string) => void;
  readonly onInspectGraph: (incidentKey: string) => void;
  readonly onCompareVendors: (incidentKey: string, partNumber?: string) => void;
  readonly onRecalculateIncident: (incidentKey: string) => void;
  readonly recalculatingKey: string | null;
  readonly onSeedDemo: () => void;
  readonly mutatingDemo: boolean;
  readonly loading: boolean;
}

const FILTER_OPTIONS: ReadonlyArray<{
  readonly value: Severity | 'ALL';
  readonly label: string;
}> = [
  { value: 'ALL', label: 'All' },
  { value: 'CRITICAL', label: 'Critical' },
  { value: 'HIGH', label: 'High' },
  { value: 'MEDIUM', label: 'Medium' },
];

const FRIENDLY_PART_NAMES: Readonly<Record<string, string>> = {
  'BOM-BAT-72V': '72V Battery Pack',
  'BOM-MCU-7740': 'Motor Controller MCU',
  'BOM-CHS-6061': 'Aluminum Chassis Frame',
};

const FRIENDLY_EPIC_NAMES: Readonly<Record<string, string>> = {
  'SUP-401': 'Urban EV Scooter Line A',
  'SUP-402': 'Cargo E-Bike Fleet Line B',
  'SUP-403': 'Delivery Fleet Chassis Line C',
};

const SEVERITY_BAR_HEX: Readonly<Record<Severity, string>> = {
  CRITICAL: '#DC2626',
  HIGH: '#D97706',
  MEDIUM: '#2563EB',
  LOW: '#059669',
};

function getFriendlyPartName(partNumber: string): string {
  return (
    FRIENDLY_PART_NAMES[partNumber] ??
    partNumber.replace(/^BOM-/, '').split('-').join(' ')
  );
}

export function IncidentBoard({
  incidents,
  totalIncidentCount,
  totalPortfolioRevenueUsd,
  selectedIncidentKey,
  severityFilter,
  searchQuery,
  onSeverityFilterChange,
  onSearchQueryChange,
  onSelectIncident,
  onInspectGraph,
  onCompareVendors,
  onRecalculateIncident,
  recalculatingKey,
  onSeedDemo,
  mutatingDemo,
  loading,
}: IncidentBoardProps) {
  if (loading && totalIncidentCount === 0) {
    return (
      <section className="sp-empty-card" aria-label="Loading disruptions">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="sp-skeleton" style={{ width: '100%', height: '72px' }} />
        ))}
      </section>
    );
  }

  if (totalIncidentCount === 0) {
    return (
      <section className="sp-empty-card" aria-label="Empty disruption workspace">
        <div className="sp-empty-icon-wrap" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path
              d="M3 12H7.2L9.8 5L14.2 19L16.8 12H21"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <h2 className="sp-empty-title">No supply disruptions tracked yet</h2>
        <p className="sp-empty-desc">
          Load the VoltDrive EV sample crisis to explore multi-part blast-radius dependencies,
          financial exposure, and backup vendor recovery ROI.
        </p>
        <button
          type="button"
          className="sp-btn sp-btn-primary"
          onClick={onSeedDemo}
          disabled={mutatingDemo}
        >
          {mutatingDemo ? 'Seeding VoltDrive Demo...' : 'Seed VoltDrive Demo'}
        </button>
      </section>
    );
  }

  const activeRow =
    incidents.find((item) => item.incidentKey === selectedIncidentKey) ??
    incidents[0] ??
    null;

  const portfolioBaselineUsd =
    totalPortfolioRevenueUsd && totalPortfolioRevenueUsd > 0
      ? totalPortfolioRevenueUsd
      : Math.max(
          1,
          incidents.reduce((sum, item) => sum + item.totalRevenueAtRiskUsd, 0),
        );

  const activePartNames = activeRow
    ? activeRow.partNumbers.map(getFriendlyPartName).join(', ')
    : '';
  const activeEpicCount = activeRow?.epicKeys.length ?? 0;
  const activeDailyExposure =
    activeRow && activeRow.maxDelayDays > 0
      ? Math.round(activeRow.totalRevenueAtRiskUsd / activeRow.maxDelayDays)
      : activeRow?.totalRevenueAtRiskUsd ?? 0;
  const activeRecalculating = activeRow ? recalculatingKey === activeRow.incidentKey : false;

  return (
    <section className="sp-triage-split" aria-label="Disruption queue and inspector">
      {/* Left Column (~56%): Visual Disruption Cards */}
      <div className="sp-triage-list-col">
        <div className="sp-triage-toolbar">
          <div className="sp-input-search-wrap">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
              <path
                d="M10.7 10.7L13.8 13.8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <input
              type="search"
              className="sp-input sp-input-with-icon"
              placeholder="Filter by key, part, or epic..."
              aria-label="Filter incidents by key, part, or epic"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
            />
          </div>

          <div className="sp-segmented" role="group" aria-label="Filter by urgency">
            {FILTER_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={`sp-seg-btn ${severityFilter === option.value ? 'sp-seg-btn-active' : ''}`}
                onClick={() => onSeverityFilterChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sp-card-stack" role="listbox" aria-label="Active disruption cards">
          {incidents.length === 0 ? (
            <div className="sp-empty-card">
              <h3 className="sp-empty-title">No matching disruptions</h3>
              <p className="sp-empty-desc">
                Clear your search or urgency filter to inspect all {totalIncidentCount} tracked
                disruptions.
              </p>
              <button
                type="button"
                className="sp-btn sp-btn-sm"
                onClick={() => {
                  onSeverityFilterChange('ALL');
                  onSearchQueryChange('');
                }}
              >
                Clear filters
              </button>
            </div>
          ) : (
            incidents.map((row) => {
              const isSelected = activeRow?.incidentKey === row.incidentKey;
              const friendlyPart = row.partNumbers.map(getFriendlyPartName).join(' + ');
              const epicCount = row.epicKeys.length;
              const dailyBurn =
                row.maxDelayDays > 0
                  ? Math.round(row.totalRevenueAtRiskUsd / row.maxDelayDays)
                  : 0;
              const sharePct = Math.max(
                4,
                Math.min(100, Math.round((row.totalRevenueAtRiskUsd / portfolioBaselineUsd) * 100)),
              );

              return (
                <button
                  key={row.incidentKey}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`sp-disruption-card ${
                    isSelected ? 'sp-disruption-card-selected' : ''
                  }`}
                  onClick={() => onSelectIncident(row.incidentKey)}
                >
                  <div className="sp-disruption-card-top">
                    <div className="sp-disruption-title-wrap">
                      <span className={`sp-lozenge sp-lozenge-${row.highestSeverity}`}>
                        {row.highestSeverity}
                      </span>
                      <span className="sp-key-chip sp-mono">{row.incidentKey}</span>
                      <span className="sp-disruption-title">{friendlyPart} Delay</span>
                    </div>

                    <div className="sp-disruption-amount-col sp-tabular">
                      <strong className="sp-disruption-amount">
                        {formatUsd(row.totalRevenueAtRiskUsd)}
                      </strong>
                      {dailyBurn > 0 ? (
                        <span className="sp-disruption-daily">
                          ({formatCompactUsd(dailyBurn)}/day)
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Visual Impact Chain */}
                  <div className="sp-impact-chain sp-tabular">
                    <span className="sp-chain-pill sp-chain-pill-delay">
                      {row.maxDelayDays}d delay
                    </span>
                    <span className="sp-chain-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="sp-chain-pill sp-mono">
                      {row.partNumbers.join(', ') || 'Unmapped'}
                    </span>
                    <span className="sp-chain-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="sp-chain-pill">
                      {epicCount} EV {epicCount === 1 ? 'Epic' : 'Epics'} stalled
                    </span>
                    <span className="sp-chain-arrow" aria-hidden="true">
                      →
                    </span>
                    <span className="sp-chain-pill sp-chain-pill-strong">
                      {formatUnits(row.totalUnitsAtRisk)} units
                    </span>
                  </div>

                  {/* Bottom proportional exposure bar */}
                  <div className="sp-exposure-track-row">
                    <div className="sp-exposure-track" aria-hidden="true">
                      <span
                        className="sp-exposure-fill"
                        style={{
                          width: `${sharePct}%`,
                          backgroundColor: SEVERITY_BAR_HEX[row.highestSeverity],
                        }}
                      />
                    </div>
                    <span className="sp-exposure-share sp-tabular">
                      {sharePct}% of total exposure
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column (~44%, sticky): Incident Brief & Next Steps */}
      <aside className="sp-brief-inspector" aria-label="Incident brief and next steps">
        {!activeRow ? (
          <div className="sp-empty-desc">Select a disruption card on the left to inspect its impact.</div>
        ) : (
          <>
            <div className="sp-brief-header">
              <div className="sp-brief-title-block">
                <span className="sp-key-chip sp-mono">{activeRow.incidentKey}</span>
                <h2 className="sp-brief-title">{activePartNames} Delay</h2>
              </div>
              <span className={`sp-lozenge sp-lozenge-${activeRow.highestSeverity}`}>
                {activeRow.highestSeverity}
              </span>
            </div>

            <div className={`sp-happening-box sp-happening-box-${activeRow.highestSeverity}`}>
              <span className="sp-happening-eyebrow">What&apos;s Happening</span>
              <p className="sp-happening-text sp-tabular">
                A {activeRow.maxDelayDays}-day supplier delay on the {activePartNames} is stalling{' '}
                {activeEpicCount} downstream EV factory{' '}
                {activeEpicCount === 1 ? 'epic' : 'epics'} (
                {formatUnits(activeRow.totalUnitsAtRisk)} units,{' '}
                {formatUsd(activeRow.totalRevenueAtRiskUsd)} at risk).
              </p>
            </div>

            <div className="sp-brief-metrics-grid">
              <div className="sp-brief-metric">
                <span className="sp-brief-metric-label">Peak Delay</span>
                <strong className="sp-brief-metric-val sp-tabular">
                  {activeRow.maxDelayDays} {activeRow.maxDelayDays === 1 ? 'day' : 'days'}
                </strong>
              </div>
              <div className="sp-brief-metric">
                <span className="sp-brief-metric-label">Units Stalled</span>
                <strong className="sp-brief-metric-val sp-tabular">
                  {formatUnits(activeRow.totalUnitsAtRisk)} units
                </strong>
              </div>
              <div className="sp-brief-metric">
                <span className="sp-brief-metric-label">Daily Exposure</span>
                <strong className="sp-brief-metric-val sp-tabular">
                  {formatUsd(activeDailyExposure)} / day
                </strong>
              </div>
              <div className="sp-brief-metric">
                <span className="sp-brief-metric-label">Affected Parts</span>
                <strong className="sp-brief-metric-val sp-tabular">
                  {activeRow.partNumbers.length}{' '}
                  {activeRow.partNumbers.length === 1 ? 'part' : 'parts'}
                </strong>
              </div>
            </div>

            <div className="sp-scope-section">
              <div className="sp-scope-group">
                <span className="sp-scope-label">Impacted BOM Part(s)</span>
                <div className="sp-scope-chips">
                  {activeRow.partNumbers.map((part) => (
                    <span key={part} className="sp-scope-chip sp-scope-chip-part">
                      <strong className="sp-mono">{part}</strong>
                      <span>{getFriendlyPartName(part)}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="sp-scope-group">
                <span className="sp-scope-label">Stalled Factory Epics</span>
                <div className="sp-scope-chips">
                  {activeRow.epicKeys.map((epic) => (
                    <span key={epic} className="sp-scope-chip sp-scope-chip-epic">
                      <strong className="sp-mono">{epic}</strong>
                      {FRIENDLY_EPIC_NAMES[epic] ? (
                        <span>{FRIENDLY_EPIC_NAMES[epic]}</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="sp-brief-actions">
              <button
                type="button"
                className="sp-btn sp-btn-primary sp-btn-full"
                onClick={() => onInspectGraph(activeRow.incidentKey)}
              >
                Trace Blast-Radius Map →
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-full"
                onClick={() =>
                  onCompareVendors(activeRow.incidentKey, activeRow.partNumbers[0])
                }
              >
                Simulate Backup Vendors &amp; ROI
              </button>
              <button
                type="button"
                className="sp-btn-link sp-brief-recalc-link"
                disabled={activeRecalculating}
                onClick={() => onRecalculateIncident(activeRow.incidentKey)}
              >
                {activeRecalculating ? 'Recalculating live impact...' : 'Recalculate live impact'}
              </button>
            </div>
          </>
        )}
      </aside>
    </section>
  );
}
