import { useMemo, useState } from 'react';
import type {
  AuditSource,
  AuditStatus,
  MitigationAuditLog,
  StoredRecord,
} from '../types/controlTower';
import { buildSanitizedAuditCsv } from '../utils/operationsModel';

export interface AuditLogExplorerProps {
  readonly records: ReadonlyArray<StoredRecord<MitigationAuditLog>>;
  readonly nextCursor?: string;
  readonly loading: boolean;
  readonly onApplyServerFilters: (filters: {
    readonly source?: AuditSource;
    readonly targetAri?: string;
  }) => void;
  readonly onLoadMore: () => void;
}

const AUDIT_SOURCE_OPTIONS: ReadonlyArray<AuditSource | 'ALL'> = [
  'ALL',
  'CONTROL_TOWER',
  'RIPPLE_CARD',
  'ASYNC_QUEUE',
  'ROVO_AGENT',
  'ROVO_MCP',
];

const AUDIT_STATUS_OPTIONS: ReadonlyArray<AuditStatus | 'ALL'> = [
  'ALL',
  'SUCCESS',
  'DENIED',
  'FAILED',
];

const FRIENDLY_ACTION_LABELS: Readonly<Record<string, string>> = {
  CREATE_WAR_ROOM_PAGE: 'Confluence War-Room Created',
  CREATE_RECOVERY_TASKS: 'Jira Recovery Tasks Created',
  COMPUTE_BLAST_RADIUS: 'Blast Radius Recalculated',
  ANALYZE_BLAST_RADIUS: 'Rovo / MCP Blast Radius Analyzed',
  FIND_ALTERNATE_VENDORS: 'Alternate Vendors Queried',
  RETRY_DLQ_JOB: 'Failed Background Job Requeued',
  RETRY_DLQ_BATCH: 'Failed Background Batch Requeued',
  DISMISS_DLQ_JOB: 'Failed Background Job Dismissed',
  SEED_DEMO_SCENARIO: 'VoltDrive Demo Scenario Seeded',
  RESET_DEMO_SCENARIO: 'VoltDrive Demo Scenario Reset',
  ASYNC_RECALCULATION: 'Background Event Recalculated',
};

function getFriendlyActionLabel(actionName: string): string {
  const exact = FRIENDLY_ACTION_LABELS[actionName];
  if (exact) {
    return exact;
  }
  return actionName
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function AuditLogExplorer({
  records,
  nextCursor,
  loading,
  onApplyServerFilters,
  onLoadMore,
}: AuditLogExplorerProps) {
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [sourceFilter, setSourceFilter] = useState<AuditSource | 'ALL'>('ALL');
  const [targetAriInput, setTargetAriInput] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<AuditStatus | 'ALL'>('ALL');
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const visibleRecords = useMemo(() => {
    const cleanTarget = targetAriInput.trim().toLowerCase();
    return records.filter((entry) => {
      const log = entry.value;
      if (sourceFilter !== 'ALL' && log.source !== sourceFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && log.status !== statusFilter) {
        return false;
      }
      if (cleanTarget.length > 0 && !log.targetAri.toLowerCase().includes(cleanTarget)) {
        return false;
      }
      return true;
    });
  }, [records, sourceFilter, statusFilter, targetAriInput]);

  const handleServerQuery = () => {
    const cleanTarget = targetAriInput.trim();
    onApplyServerFilters({
      ...(sourceFilter !== 'ALL' ? { source: sourceFilter } : {}),
      ...(cleanTarget.length > 0 ? { targetAri: cleanTarget } : {}),
    });
  };

  const handleExportCsv = () => {
    const csv = buildSanitizedAuditCsv(visibleRecords);
    if (
      typeof document === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      setExportMessage('CSV export generated in memory.');
      return;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = 'supplypulse-audit-log.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
    setExportMessage(`Exported ${visibleRecords.length} PII-free audit row(s) to CSV.`);
  };

  return (
    <section className="sp-panel-card" aria-label="Immutable audit trail">
      <div className="sp-panel-head">
        <div>
          <h3 className="sp-panel-title">Immutable Audit Trail</h3>
          <p className="sp-summary-sub" style={{ margin: '2px 0 0' }}>
            Append-only, PII-free activity ledger across Control Tower, Ripple Card, Async Queue,
            and Rovo/MCP actions.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div className="sp-segmented" role="group" aria-label="Audit trail view mode">
            <button
              type="button"
              className={`sp-seg-btn ${viewMode === 'cards' ? 'sp-seg-btn-active' : ''}`}
              onClick={() => setViewMode('cards')}
            >
              Cards
            </button>
            <button
              type="button"
              className={`sp-seg-btn ${viewMode === 'table' ? 'sp-seg-btn-active' : ''}`}
              onClick={() => setViewMode('table')}
            >
              Table
            </button>
          </div>

          <button
            type="button"
            className="sp-btn sp-btn-sm"
            disabled={visibleRecords.length === 0}
            onClick={handleExportCsv}
          >
            Export Safe CSV
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
        <select
          className="sp-select"
          aria-label="Filter audit log by source"
          value={sourceFilter}
          onChange={(e) => {
            const nextSource = e.target.value as AuditSource | 'ALL';
            setSourceFilter(nextSource);
            onApplyServerFilters({
              ...(nextSource !== 'ALL' ? { source: nextSource } : {}),
              ...(targetAriInput.trim().length > 0
                ? { targetAri: targetAriInput.trim() }
                : {}),
            });
          }}
        >
          {AUDIT_SOURCE_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt === 'ALL' ? 'All sources' : opt}
            </option>
          ))}
        </select>

        <input
          type="text"
          className="sp-input sp-mono"
          style={{ flex: '1 1 200px' }}
          placeholder="Target ARI (e.g., jira:issue:SUP-101)..."
          aria-label="Filter audit log by target ARI"
          value={targetAriInput}
          onChange={(e) => setTargetAriInput(e.target.value)}
          maxLength={128}
        />

        <select
          className="sp-select"
          aria-label="Filter audit log by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as AuditStatus | 'ALL')}
        >
          {AUDIT_STATUS_OPTIONS.map((status) => (
            <option key={status} value={status}>
              {status === 'ALL' ? 'All statuses' : status}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="sp-btn sp-btn-sm"
          disabled={loading}
          onClick={handleServerQuery}
        >
          Apply
        </button>
      </div>

      {exportMessage ? (
        <div className="sp-toast">
          <span>{exportMessage}</span>
          <button
            type="button"
            className="sp-btn-link"
            onClick={() => setExportMessage(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {visibleRecords.length === 0 ? (
        <div style={{ padding: '18px 0', textAlign: 'center' }} className="sp-summary-sub">
          No audit entries match the selected filters.
        </div>
      ) : viewMode === 'cards' ? (
        <div className="sp-card-stack">
          {visibleRecords.map((entry) => {
            const log = entry.value;
            const statusTone =
              log.status === 'SUCCESS'
                ? 'HEALTHY'
                : log.status === 'DENIED'
                  ? 'DEGRADED'
                  : 'CRITICAL';
            const lozengeTone =
              log.status === 'SUCCESS'
                ? 'sp-lozenge-success'
                : log.status === 'DENIED'
                  ? 'sp-lozenge-HIGH'
                  : 'sp-lozenge-CRITICAL';

            return (
              <div key={entry.key} className="sp-activity-card">
                <div className="sp-activity-main">
                  <span className={`sp-dot-static sp-dot-${statusTone}`} aria-hidden="true" />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ fontSize: '13.5px', color: 'var(--sp-text)' }}>
                        {getFriendlyActionLabel(log.actionName)}
                      </strong>
                      <span className="sp-lozenge sp-mono">{log.source}</span>
                      <span className="sp-key-chip sp-mono">{log.targetAri}</span>
                    </div>
                    <div className="sp-summary-sub sp-mono" style={{ marginTop: '2px' }}>
                      {log.actionName}
                    </div>
                  </div>
                </div>

                <div className="sp-activity-meta">
                  <span className={`sp-lozenge ${lozengeTone}`}>{log.status}</span>
                  <span className="sp-summary-sub sp-mono">{log.createdAt}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Source</th>
                <th>Target</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((entry) => {
                const log = entry.value;
                const lozengeTone =
                  log.status === 'SUCCESS'
                    ? 'sp-lozenge-success'
                    : log.status === 'DENIED'
                      ? 'sp-lozenge-HIGH'
                      : 'sp-lozenge-CRITICAL';

                return (
                  <tr key={entry.key}>
                    <td className="sp-mono" style={{ fontSize: '12px', color: 'var(--sp-text-subtle)', whiteSpace: 'nowrap' }}>
                      {log.createdAt}
                    </td>
                    <td style={{ fontWeight: 600 }}>
                      <div>{getFriendlyActionLabel(log.actionName)}</div>
                      <div className="sp-mono sp-summary-sub">{log.actionName}</div>
                    </td>
                    <td className="sp-mono" style={{ fontSize: '12px' }}>
                      {log.source}
                    </td>
                    <td className="sp-mono" style={{ fontSize: '12px' }}>
                      {log.targetAri}
                    </td>
                    <td>
                      <span className={`sp-lozenge ${lozengeTone}`}>{log.status}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {nextCursor ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="sp-btn sp-btn-sm"
            disabled={loading}
            onClick={onLoadMore}
          >
            {loading ? 'Loading...' : 'Load more'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
