import type { IncidentSummaryRow, Severity } from '../types/controlTower';
import {
  type ExecutiveKpis,
  formatCompactUsd,
  formatUnits,
  formatUsd,
} from '../utils/dashboardModel';

export interface KpiDeckProps {
  readonly kpis: ExecutiveKpis;
  readonly incidents?: ReadonlyArray<IncidentSummaryRow>;
  readonly loading: boolean;
  readonly activeSeverityFilter: Severity | 'ALL';
  readonly onToggleSeverityFilter: (severity: Severity) => void;
  readonly onNavigateOperations?: () => void;
}

const URGENCY_TIERS: ReadonlyArray<{
  readonly severity: Severity;
  readonly label: string;
  readonly colorHex: string;
}> = [
  { severity: 'CRITICAL', label: 'Critical', colorHex: '#DC2626' },
  { severity: 'HIGH', label: 'High', colorHex: '#D97706' },
  { severity: 'MEDIUM', label: 'Medium', colorHex: '#2563EB' },
];

export function KpiDeck({
  kpis,
  incidents = [],
  loading,
  activeSeverityFilter,
  onToggleSeverityFilter,
  onNavigateOperations,
}: KpiDeckProps) {
  if (loading && kpis.activeIncidentCount === 0) {
    return (
      <section className="sp-kpi-grid" aria-label="Loading summary metrics">
        {[0, 1, 2, 3].map((slot) => (
          <div key={slot} className="sp-kpi-card">
            <div className="sp-skeleton" style={{ width: '52%', height: '14px' }} />
            <div className="sp-skeleton" style={{ width: '68%', height: '28px' }} />
            <div className="sp-skeleton" style={{ width: '85%', height: '12px' }} />
          </div>
        ))}
      </section>
    );
  }

  const dailyBurnUsd = incidents.reduce((sum, row) => {
    if (row.maxDelayDays <= 0) {
      return sum;
    }
    return sum + Math.round(row.totalRevenueAtRiskUsd / row.maxDelayDays);
  }, 0);

  const fallbackDailyBurn =
    dailyBurnUsd > 0
      ? dailyBurnUsd
      : kpis.maxDelayDays > 0
        ? Math.round(kpis.totalRevenueAtRiskUsd / kpis.maxDelayDays)
        : 0;

  const uniqueEpicCount = new Set(incidents.flatMap((row) => row.epicKeys)).size;
  const totalRev = Math.max(1, kpis.totalRevenueAtRiskUsd);

  const critPct = Math.round((kpis.revenueBySeverity.CRITICAL / totalRev) * 100);
  const highPct = Math.round((kpis.revenueBySeverity.HIGH / totalRev) * 100);
  const medPct = Math.max(0, 100 - critPct - highPct);

  const syncHealthy = kpis.dlqDepth === 0 && kpis.overallStatus === 'HEALTHY';

  return (
    <section className="sp-kpi-grid" aria-label="Executive supply exposure metrics">
      {/* Card 1: Revenue at Risk + Stacked Exposure Bar */}
      <article className="sp-kpi-card">
        <div className="sp-kpi-top">
          <span className="sp-kpi-label">Total Revenue at Risk</span>
          <span className="sp-kpi-icon sp-kpi-icon-critical" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 1.8V14.2M11 4.4C11 3.3 9.7 2.6 8 2.6C6.3 2.6 5 3.4 5 4.6C5 5.8 6.1 6.4 8 6.8C9.9 7.2 11 7.9 11 9.4C11 10.7 9.7 11.6 8 11.6C6.2 11.6 4.8 10.8 4.8 9.6"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </span>
        </div>

        <div className="sp-kpi-hero-row">
          <strong className="sp-kpi-value sp-tabular">
            {formatUsd(kpis.totalRevenueAtRiskUsd)}
          </strong>
          {fallbackDailyBurn > 0 ? (
            <span className="sp-kpi-chip sp-kpi-chip-danger sp-tabular">
              ~{formatCompactUsd(fallbackDailyBurn)}/day burn
            </span>
          ) : null}
        </div>

        <div className="sp-stacked-bar-wrap">
          <div className="sp-stacked-bar" aria-label="Revenue exposure share by severity">
            {kpis.revenueBySeverity.CRITICAL > 0 ? (
              <span
                className="sp-stacked-seg"
                style={{ width: `${critPct}%`, backgroundColor: '#DC2626' }}
                title={`Critical: ${formatUsd(kpis.revenueBySeverity.CRITICAL)}`}
              />
            ) : null}
            {kpis.revenueBySeverity.HIGH > 0 ? (
              <span
                className="sp-stacked-seg"
                style={{ width: `${highPct}%`, backgroundColor: '#D97706' }}
                title={`High: ${formatUsd(kpis.revenueBySeverity.HIGH)}`}
              />
            ) : null}
            {kpis.revenueBySeverity.MEDIUM + kpis.revenueBySeverity.LOW > 0 ? (
              <span
                className="sp-stacked-seg"
                style={{ width: `${medPct}%`, backgroundColor: '#2563EB' }}
                title={`Medium & Low: ${formatUsd(
                  kpis.revenueBySeverity.MEDIUM + kpis.revenueBySeverity.LOW,
                )}`}
              />
            ) : null}
          </div>
          <div className="sp-stacked-legend sp-tabular">
            <span>
              <i style={{ backgroundColor: '#DC2626' }} /> Crit {critPct}%
            </span>
            <span>
              <i style={{ backgroundColor: '#D97706' }} /> High {highPct}%
            </span>
            <span>
              <i style={{ backgroundColor: '#2563EB' }} /> Med {medPct}%
            </span>
          </div>
        </div>
      </article>

      {/* Card 2: Stalled Factory Output */}
      <article className="sp-kpi-card">
        <div className="sp-kpi-top">
          <span className="sp-kpi-label">Stalled Factory Output</span>
          <span className="sp-kpi-icon sp-kpi-icon-high" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.2 5.4L8 2.2L13.8 5.4V10.6L8 13.8L2.2 10.6V5.4Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path d="M2.2 5.4L8 8.6L13.8 5.4M8 8.6V13.8" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </span>
        </div>

        <div className="sp-kpi-hero-row">
          <strong className="sp-kpi-value sp-tabular">
            {formatUnits(kpis.totalUnitsAtRisk)} units
          </strong>
          {kpis.maxDelayDays > 0 ? (
            <span className="sp-kpi-chip sp-kpi-chip-warn sp-tabular">
              Up to {kpis.maxDelayDays}d delay
            </span>
          ) : null}
        </div>

        <p className="sp-kpi-footnote sp-tabular">
          Across {uniqueEpicCount || kpis.uniquePartCount} EV assembly{' '}
          {(uniqueEpicCount || kpis.uniquePartCount) === 1 ? 'line' : 'lines'} ·{' '}
          {kpis.uniquePartCount} delayed{' '}
          {kpis.uniquePartCount === 1 ? 'part' : 'parts'}
        </p>
      </article>

      {/* Card 3: Disruptions by Urgency */}
      <article className="sp-kpi-card">
        <div className="sp-kpi-top">
          <span className="sp-kpi-label">Disruptions by Urgency</span>
          <span className="sp-kpi-icon sp-kpi-icon-accent" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 2.3L14.2 13H1.8L8 2.3Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path d="M8 6.4V9.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <circle cx="8" cy="11.2" r="0.8" fill="currentColor" />
            </svg>
          </span>
        </div>

        <div className="sp-kpi-hero-row">
          <strong className="sp-kpi-value sp-tabular">
            {kpis.activeIncidentCount} Active
          </strong>
          {activeSeverityFilter !== 'ALL' ? (
            <span className="sp-kpi-chip sp-kpi-chip-info">
              Filtered: {activeSeverityFilter}
            </span>
          ) : null}
        </div>

        <div className="sp-urgency-pills" role="group" aria-label="Quick filter by urgency">
          {URGENCY_TIERS.map((tier) => {
            const count = kpis.severityCounts[tier.severity];
            const isActive = activeSeverityFilter === tier.severity;
            return (
              <button
                key={tier.severity}
                type="button"
                className={`sp-urgency-mini-pill sp-tabular ${
                  isActive ? 'sp-urgency-mini-pill-active' : ''
                }`}
                onClick={() => onToggleSeverityFilter(tier.severity)}
                aria-pressed={isActive}
              >
                <span
                  className="sp-urgency-mini-dot"
                  style={{ backgroundColor: tier.colorHex }}
                  aria-hidden="true"
                />
                <span>
                  {count} {tier.label}
                </span>
              </button>
            );
          })}
        </div>
      </article>

      {/* Card 4: Platform & Sync Health */}
      <article className="sp-kpi-card">
        <div className="sp-kpi-top">
          <span className="sp-kpi-label">Platform &amp; Sync Health</span>
          <span
            className={`sp-kpi-icon ${
              syncHealthy ? 'sp-kpi-icon-success' : 'sp-kpi-icon-high'
            }`}
            aria-hidden="true"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M8 1.8L13.2 4V7.8C13.2 11 10.9 13.4 8 14.3C5.1 13.4 2.8 11 2.8 7.8V4L8 1.8Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M5.7 8.1L7.3 9.7L10.5 6.3"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </div>

        <div className="sp-kpi-hero-row">
          <strong className="sp-kpi-value sp-kpi-value-compact sp-tabular">
            {kpis.dlqDepth > 0
              ? `${kpis.dlqDepth} ${kpis.dlqDepth === 1 ? 'Retry Queued' : 'Retries Queued'}`
              : syncHealthy
                ? 'All Syncs Healthy'
                : 'Backup Mode Active'}
          </strong>
          {onNavigateOperations && kpis.dlqDepth > 0 ? (
            <button
              type="button"
              className="sp-btn-link sp-tabular"
              onClick={onNavigateOperations}
            >
              Review queue →
            </button>
          ) : null}
        </div>

        <p className="sp-kpi-footnote">
          Jira · Confluence · Rovo · Zero external egress
        </p>
      </article>
    </section>
  );
}
