import type { Severity } from '../types/rippleCard';
import {
  type RippleCardViewModel,
  formatCompactUsd,
  formatUnits,
  formatUsd,
} from '../utils/rippleModel';

export interface RippleImpactSummaryProps {
  readonly viewModel: RippleCardViewModel;
}

const FRIENDLY_PART_NAMES: Readonly<Record<string, string>> = {
  'BOM-BAT-72V': '72V Battery Pack',
  'BOM-MCU-7740': 'Motor Controller MCU',
  'BOM-CHS-6061': 'Aluminum Chassis Frame',
};

const BAR_COLORS: Readonly<Record<Severity, string>> = {
  CRITICAL: '#DC2626',
  HIGH: '#D97706',
  MEDIUM: '#2563EB',
  LOW: '#059669',
};

function getFriendlyPartLabel(partNumber: string): string {
  return FRIENDLY_PART_NAMES[partNumber] ?? partNumber;
}

export function RippleImpactSummary({ viewModel }: RippleImpactSummaryProps) {
  if (viewModel.role === 'UNMAPPED') {
    return (
      <section className="rc-unmapped-box" aria-label="Unmapped issue status">
        No supply-chain BOM disruption is linked to this Jira issue.
      </section>
    );
  }

  const maxRowRevenue = Math.max(
    1,
    ...viewModel.rows.map((r) => r.revenueAtRiskUsd ?? 0),
  );
  const partSummary =
    viewModel.impactedPartNumbers.length > 0
      ? viewModel.impactedPartNumbers.map(getFriendlyPartLabel).join(', ')
      : 'Mapped BOM component';
  const epicCount = viewModel.impactedEpicKeys.length;
  const barHex = viewModel.highestSeverity
    ? BAR_COLORS[viewModel.highestSeverity]
    : '#2563EB';

  return (
    <section
      style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}
      aria-label="Issue blast radius metrics"
    >
      {/* Visual Story Strip */}
      <div className="rc-story-strip rc-tabular">
        <span className="rc-story-chip rc-story-chip-warn">{viewModel.maxDelayDays}d Delay</span>
        <span className="rc-story-arrow" aria-hidden="true">
          →
        </span>
        <span className="rc-story-chip">{partSummary}</span>
        {epicCount > 0 ? (
          <>
            <span className="rc-story-arrow" aria-hidden="true">
              →
            </span>
            <span className="rc-story-chip">
              {epicCount} EV {epicCount === 1 ? 'Epic' : 'Epics'} Stalled
            </span>
          </>
        ) : null}
      </div>

      {/* 3 Crisp Tinted KPI Tiles */}
      <div className="rc-kpi-strip-3">
        <div className="rc-kpi-tile rc-kpi-tile-risk">
          <span className="rc-kpi-label">Revenue</span>
          <strong
            className="rc-kpi-val rc-tabular"
            title={formatUsd(viewModel.totalRevenueAtRiskUsd)}
          >
            {formatCompactUsd(viewModel.totalRevenueAtRiskUsd)} at risk
          </strong>
        </div>

        <div className="rc-kpi-tile rc-kpi-tile-info">
          <span className="rc-kpi-label">Stalled Output</span>
          <strong className="rc-kpi-val rc-tabular">
            {formatUnits(viewModel.totalUnitsAtRisk)} units
          </strong>
        </div>

        <div className="rc-kpi-tile rc-kpi-tile-warn">
          <span className="rc-kpi-label">Peak Delay</span>
          <strong className="rc-kpi-val rc-tabular">
            {viewModel.maxDelayDays} {viewModel.maxDelayDays === 1 ? 'day' : 'days'} late
          </strong>
        </div>
      </div>

      {/* Impacted Items Cards with Proportional Mini Exposure Bars */}
      {viewModel.rows.length > 0 ? (
        <div className="rc-items-stack">
          {viewModel.rows.map((row) => {
            const sharePct =
              row.revenueAtRiskUsd !== undefined
                ? Math.max(8, Math.round((row.revenueAtRiskUsd / maxRowRevenue) * 100))
                : 0;
            const rowHex = row.severity ? BAR_COLORS[row.severity] : barHex;

            return (
              <div key={row.id} className="rc-item-card">
                <div className="rc-item-card-top">
                  <div className="rc-item-left">
                    <span className="rc-mono" style={{ fontWeight: 700, fontSize: '12px' }}>
                      {row.primaryKey}
                    </span>
                    <span className="rc-item-sub">{row.secondaryLabel}</span>
                  </div>

                  {row.revenueAtRiskUsd !== undefined ? (
                    <span
                      className="rc-item-amount rc-tabular"
                      title={formatUsd(row.revenueAtRiskUsd)}
                    >
                      {formatCompactUsd(row.revenueAtRiskUsd)}
                    </span>
                  ) : null}
                </div>

                {row.revenueAtRiskUsd !== undefined ? (
                  <div className="rc-mini-bar-track" aria-hidden="true">
                    <span
                      className="rc-mini-bar-fill"
                      style={{ width: `${sharePct}%`, backgroundColor: rowHex }}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
