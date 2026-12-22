import type { SystemHealthReport } from '../types/controlTower';
import { formatUnits } from '../utils/dashboardModel';
import { summarizeHealthPosture } from '../utils/operationsModel';

export interface SystemHealthPanelProps {
  readonly health: SystemHealthReport | null;
  readonly loading: boolean;
}

export function SystemHealthPanel({
  health,
  loading,
}: SystemHealthPanelProps) {
  const posture = summarizeHealthPosture(health);

  if (loading && !health) {
    return (
      <div className="sp-section-stack">
        <div className="sp-skeleton" style={{ height: '56px', width: '100%' }} />
        <div className="sp-skeleton" style={{ height: '124px', width: '100%' }} />
      </div>
    );
  }

  const statusTone =
    posture.overallStatus === 'CRITICAL'
      ? 'CRITICAL'
      : posture.overallStatus === 'DEGRADED'
        ? 'DEGRADED'
        : 'HEALTHY';

  const bannerHeadline =
    posture.overallStatus === 'HEALTHY'
      ? 'All Systems Operational'
      : posture.overallStatus === 'DEGRADED'
        ? `${posture.dlqDepth} Background ${
            posture.dlqDepth === 1 ? 'Job Needs Attention' : 'Jobs Need Attention'
          }`
        : `Service Intervention Required — ${posture.healthReasons[0] ?? 'Check telemetry'}`;

  const cacheMeterPct = Math.min(100, Math.max(0, posture.cacheHitRatePct));
  const dlqMeterPct = Math.min(100, Math.max(0, posture.dlqRatioPct));

  return (
    <section className="sp-section-stack" aria-label="System health and telemetry">
      {/* Status Banner + Trust Pill Strip */}
      <div className={`sp-ops-status-banner sp-status-${statusTone}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span className={`sp-dot-static sp-dot-${statusTone}`} aria-hidden="true" />
          <strong style={{ fontSize: '14px' }}>{bannerHeadline}</strong>
        </div>

        <div className="sp-trust-pills">
          <span className="sp-trust-pill">Runs on Atlassian</span>
          <span className="sp-trust-pill">Zero External Egress</span>
          <span className="sp-trust-pill sp-mono">api.asUser() RBAC</span>
        </div>
      </div>

      {/* 4 Telemetry Cards with Horizontal Progress Meters & Event Funnel */}
      <div className="sp-health-grid-4">
        {/* Card 1: Graph Resilience */}
        <article className="sp-health-card">
          <div className="sp-health-card-top">
            <span className="sp-kpi-label">Graph Resilience</span>
            <span
              className={`sp-lozenge ${
                posture.circuitBreaker.state === 'CLOSED'
                  ? 'sp-lozenge-success'
                  : posture.circuitBreaker.state === 'HALF_OPEN'
                    ? 'sp-lozenge-HIGH'
                    : 'sp-lozenge-CRITICAL'
              } sp-mono`}
            >
              {posture.circuitBreaker.state}
            </span>
          </div>

          <strong className="sp-health-big sp-tabular">{cacheMeterPct}% cache hit</strong>

          <div className="sp-progress-bar" aria-hidden="true">
            <span
              className="sp-progress-fill"
              style={{ width: `${cacheMeterPct}%`, backgroundColor: '#059669' }}
            />
          </div>

          <span className="sp-summary-sub sp-tabular">
            {posture.circuitBreaker.consecutiveFailures} / {posture.circuitBreaker.failureThreshold} breaker failures
          </span>
        </article>

        {/* Card 2: Async Event Pipeline Funnel */}
        <article className="sp-health-card">
          <div className="sp-health-card-top">
            <span className="sp-kpi-label">Async Event Pipeline</span>
            <span className="sp-lozenge sp-lozenge-MEDIUM">Queue</span>
          </div>

          <div className="sp-pipeline-flow sp-tabular">
            <div className="sp-pipeline-node">
              <strong>{formatUnits(posture.pipelineFunnel.triggersReceived)}</strong>
              <span>Received</span>
            </div>
            <span className="sp-chain-arrow" aria-hidden="true">
              →
            </span>
            <div className="sp-pipeline-node">
              <strong>{formatUnits(posture.pipelineFunnel.triggersEnqueued)}</strong>
              <span>Queued</span>
            </div>
            <span className="sp-chain-arrow" aria-hidden="true">
              →
            </span>
            <div className="sp-pipeline-node">
              <strong>{formatUnits(posture.pipelineFunnel.jobsProcessed)}</strong>
              <span>Processed</span>
            </div>
          </div>

          <span className="sp-summary-sub sp-tabular">
            {posture.pipelineFunnel.dlqManualRetries} manual replay ·{' '}
            {posture.pipelineFunnel.dlqDismissals} dismissed
          </span>
        </article>

        {/* Card 3: Dead-Letter Retry Queue */}
        <article className="sp-health-card">
          <div className="sp-health-card-top">
            <span className="sp-kpi-label">Dead-Letter Retry Queue</span>
            <span
              className={`sp-lozenge ${
                posture.dlqDepth > 0 ? 'sp-lozenge-HIGH' : 'sp-lozenge-success'
              }`}
            >
              {posture.dlqDepth > 0 ? 'Action Needed' : 'Clear'}
            </span>
          </div>

          <strong className="sp-health-big sp-tabular">
            {posture.dlqDepth} / 10 threshold
          </strong>

          <div className="sp-progress-bar" aria-hidden="true">
            <span
              className="sp-progress-fill"
              style={{
                width: `${dlqMeterPct}%`,
                backgroundColor: posture.dlqDepth >= 10 ? '#DC2626' : '#D97706',
              }}
            />
          </div>

          <span className="sp-summary-sub sp-tabular">
            {posture.affectedIncidentCount} affected{' '}
            {posture.affectedIncidentCount === 1 ? 'incident' : 'incidents'}
          </span>
        </article>

        {/* Card 4: Resolver Speed & KVS Storage */}
        <article className="sp-health-card">
          <div className="sp-health-card-top">
            <span className="sp-kpi-label">Resolver Speed &amp; Storage</span>
            <span className="sp-lozenge">@forge/kvs</span>
          </div>

          <strong className="sp-health-big sp-tabular">
            {posture.resolverP95Ms} ms p95
          </strong>

          <div className="sp-storage-pills sp-tabular">
            <span>{formatUnits(posture.storageCounts.bomDependencies)} BOM</span>
            <span>{formatUnits(posture.storageCounts.snapshots)} Snapshots</span>
            <span>{formatUnits(posture.storageCounts.auditLogs)} Logs</span>
          </div>

          <span className="sp-summary-sub sp-tabular">
            {posture.resolverErrorRatePct}% resolver error rate ·{' '}
            {formatUnits(posture.resolverTotalCalls)} calls
          </span>
        </article>
      </div>
    </section>
  );
}
