import { useState } from 'react';
import {
  triggerDismissDlqJob,
  triggerRetryDlqBatch,
  triggerRetryDlqJob,
} from '../api/bridgeClient';
import type {
  DlqBatchRetryResult,
  DlqJob,
  ResolverFailure,
  StoredRecord,
} from '../types/controlTower';
import {
  MAX_DLQ_BATCH_SIZE,
  MAX_DLQ_MANUAL_RETRIES,
  validateDismissReason,
  validateDlqBatchFilters,
} from '../utils/operationsModel';

export interface DlqRecoveryPanelProps {
  readonly jobs: ReadonlyArray<StoredRecord<DlqJob>>;
  readonly nextCursor?: string;
  readonly loading: boolean;
  readonly onApplyFilters: (filters: {
    readonly incidentKey?: string;
    readonly errorCode?: string;
  }) => void;
  readonly onLoadMore: () => void;
  readonly onMutated: (message: string) => Promise<void> | void;
}

const FRIENDLY_ERROR_LABELS: Readonly<Record<string, string>> = {
  UPSTREAM_UNAVAILABLE: 'Jira / Confluence Temporary Timeout',
  RATE_LIMITED: 'Atlassian API Rate Limit (429)',
  PERMISSION_DENIED: 'Missing Project Permission',
  STORAGE_ERROR: 'Temporary KVS Storage Contention',
  VALIDATION_ERROR: 'Payload Validation Error',
};

export function DlqRecoveryPanel({
  jobs,
  nextCursor,
  loading,
  onApplyFilters,
  onLoadMore,
  onMutated,
}: DlqRecoveryPanelProps) {
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [incidentFilter, setIncidentFilter] = useState<string>('');
  const [errorCodeFilter, setErrorCodeFilter] = useState<string>('');
  const [maxBatch, setMaxBatch] = useState<number>(MAX_DLQ_BATCH_SIZE);
  const [filterError, setFilterError] = useState<string | null>(null);

  const [confirmBatch, setConfirmBatch] = useState<boolean>(false);
  const [batchSubmitting, setBatchSubmitting] = useState<boolean>(false);
  const [batchResult, setBatchResult] = useState<DlqBatchRetryResult | null>(null);

  const [confirmRetryJobId, setConfirmRetryJobId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const [dismissJobId, setDismissJobId] = useState<string | null>(null);
  const [dismissReason, setDismissReason] = useState<string>('');
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [confirmDismiss, setConfirmDismiss] = useState<boolean>(false);
  const [dismissSubmitting, setDismissSubmitting] = useState<boolean>(false);

  const [actionFailure, setActionFailure] = useState<ResolverFailure | null>(null);

  const handleApplyFilters = () => {
    const check = validateDlqBatchFilters({
      incidentKey: incidentFilter,
      errorCode: errorCodeFilter,
      maxBatch,
    });
    if (!check.valid) {
      setFilterError(check.error ?? 'Invalid filter criteria.');
      return;
    }
    setFilterError(null);
    setConfirmBatch(false);
    onApplyFilters({
      ...(check.incidentKey !== undefined ? { incidentKey: check.incidentKey } : {}),
      ...(check.errorCode !== undefined ? { errorCode: check.errorCode } : {}),
    });
  };

  const handlePrepareBatchRetry = () => {
    const check = validateDlqBatchFilters({
      incidentKey: incidentFilter,
      errorCode: errorCodeFilter,
      maxBatch,
    });
    if (!check.valid) {
      setFilterError(check.error ?? 'Invalid batch retry parameters.');
      setConfirmBatch(false);
      return;
    }
    setFilterError(null);
    setActionFailure(null);
    setConfirmBatch(true);
  };

  const handleConfirmBatchRetry = async () => {
    const check = validateDlqBatchFilters({
      incidentKey: incidentFilter,
      errorCode: errorCodeFilter,
      maxBatch,
    });
    if (!check.valid) {
      setFilterError(check.error ?? 'Invalid batch retry parameters.');
      setConfirmBatch(false);
      return;
    }

    setBatchSubmitting(true);
    setActionFailure(null);
    const res = await triggerRetryDlqBatch({
      ...(check.incidentKey !== undefined ? { incidentKey: check.incidentKey } : {}),
      ...(check.errorCode !== undefined ? { errorCode: check.errorCode } : {}),
      maxBatch: check.maxBatch,
    });
    setBatchSubmitting(false);
    setConfirmBatch(false);

    if (!res.ok) {
      setActionFailure(res);
      return;
    }

    setBatchResult(res.data);
    await onMutated(
      `Batch retry processed ${res.data.requestedCount} job(s): ${res.data.succeeded.length} requeued, ${res.data.failed.length} failed.`,
    );
  };

  const handleConfirmRowRetry = async (jobId: string) => {
    setRetryingJobId(jobId);
    setActionFailure(null);
    const res = await triggerRetryDlqJob(jobId);
    setRetryingJobId(null);
    setConfirmRetryJobId(null);

    if (!res.ok) {
      setActionFailure(res);
      return;
    }

    await onMutated(
      `Requeued job ${res.data.oldJobId} for ${res.data.incidentKey} (attempt #${res.data.attemptHint}).`,
    );
  };

  const handlePrepareDismiss = (jobId: string) => {
    setDismissJobId(jobId);
    setDismissReason('');
    setDismissError(null);
    setConfirmDismiss(false);
    setConfirmRetryJobId(null);
  };

  const handleValidateDismiss = () => {
    const check = validateDismissReason(dismissReason);
    if (!check.valid) {
      setDismissError(check.error ?? 'Enter a dismissal reason (3-200 chars).');
      setConfirmDismiss(false);
      return;
    }
    setDismissError(null);
    setConfirmDismiss(true);
  };

  const handleConfirmDismiss = async (jobId: string) => {
    const check = validateDismissReason(dismissReason);
    if (!check.valid) {
      setDismissError(check.error ?? 'Enter a dismissal reason (3-200 chars).');
      setConfirmDismiss(false);
      return;
    }

    setDismissSubmitting(true);
    setActionFailure(null);
    const res = await triggerDismissDlqJob(jobId, check.reason);
    setDismissSubmitting(false);

    if (!res.ok) {
      setActionFailure(res);
      return;
    }

    setDismissJobId(null);
    setDismissReason('');
    setConfirmDismiss(false);
    await onMutated(`Dismissed job ${res.data.jobId} for ${res.data.incidentKey}.`);
  };

  return (
    <section className="sp-panel-card" aria-label="Dead-letter retry queue">
      <div className="sp-panel-head">
        <div>
          <h3 className="sp-panel-title">Dead-Letter Retry Queue</h3>
          <p className="sp-summary-sub" style={{ margin: '2px 0 0' }}>
            If Jira or Confluence briefly times out during an automated update, failed jobs land here
            for safe admin replay.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
          <div className="sp-segmented" role="group" aria-label="Retry queue view mode">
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
        </div>
      </div>

      {/* Filter & Batch Bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
        <input
          type="text"
          className="sp-input sp-mono"
          style={{ width: '130px' }}
          placeholder="Incident key..."
          aria-label="Filter retry queue by incident key"
          value={incidentFilter}
          onChange={(e) => setIncidentFilter(e.target.value)}
          maxLength={32}
        />

        <input
          type="text"
          className="sp-input sp-mono"
          style={{ width: '180px' }}
          placeholder="Error code..."
          aria-label="Filter retry queue by error code"
          value={errorCodeFilter}
          onChange={(e) => setErrorCodeFilter(e.target.value)}
          maxLength={64}
        />

        <input
          type="number"
          min={1}
          max={MAX_DLQ_BATCH_SIZE}
          className="sp-input sp-tabular"
          style={{ width: '72px' }}
          aria-label="Batch retry limit"
          value={maxBatch}
          onChange={(e) => {
            const parsed = Number.parseInt(e.target.value, 10);
            setMaxBatch(Number.isFinite(parsed) ? parsed : 1);
          }}
        />

        <button
          type="button"
          className="sp-btn sp-btn-sm"
          disabled={loading}
          onClick={handleApplyFilters}
        >
          Apply Filters
        </button>

        {jobs.length > 0 ? (
          !confirmBatch ? (
            <button
              type="button"
              className="sp-btn sp-btn-sm sp-btn-primary"
              disabled={batchSubmitting || loading}
              onClick={handlePrepareBatchRetry}
            >
              Retry Filtered Batch
            </button>
          ) : (
            <div className="sp-confirm-inline">
              <button
                type="button"
                className="sp-btn sp-btn-sm sp-btn-primary"
                disabled={batchSubmitting}
                onClick={() => void handleConfirmBatchRetry()}
              >
                {batchSubmitting ? 'Retrying...' : `Confirm (max ${maxBatch})`}
              </button>
              <button
                type="button"
                className="sp-btn sp-btn-sm"
                disabled={batchSubmitting}
                onClick={() => setConfirmBatch(false)}
              >
                Cancel
              </button>
            </div>
          )
        ) : null}
      </div>

      {filterError ? (
        <div className="sp-banner" role="alert">
          <span className="sp-banner-title">{filterError}</span>
        </div>
      ) : null}

      {actionFailure ? (
        <div className="sp-banner" role="alert">
          <div className="sp-banner-body">
            <span className="sp-banner-title">
              [{actionFailure.error.code}] {actionFailure.error.message}
            </span>
            <span className="sp-banner-meta sp-mono">
              Correlation ID: {actionFailure.meta.correlationId}
            </span>
          </div>
          <button
            type="button"
            className="sp-btn sp-btn-sm"
            onClick={() => setActionFailure(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {batchResult ? (
        <div className="sp-toast" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
            <span>
              Batch replay complete: {batchResult.succeeded.length} succeeded,{' '}
              {batchResult.failed.length} failed.
            </span>
            <button
              type="button"
              className="sp-btn-link"
              onClick={() => setBatchResult(null)}
            >
              Close
            </button>
          </div>
          {batchResult.failed.map((failItem) => (
            <div key={failItem.jobId} style={{ fontSize: '12px' }}>
              <span className="sp-mono">{failItem.incidentKey}</span> ({failItem.errorCode}):{' '}
              {failItem.message}
            </div>
          ))}
        </div>
      ) : null}

      {jobs.length === 0 ? (
        <div style={{ padding: '18px 0', textAlign: 'center' }} className="sp-summary-sub">
          No failed background jobs awaiting retry.
        </div>
      ) : viewMode === 'table' ? (
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                <th>Job ID</th>
                <th>Incident</th>
                <th>Error</th>
                <th>Retries</th>
                <th>Failed At</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((record) => {
                const job = record.value;
                const stormCapped = job.retryCount >= MAX_DLQ_MANUAL_RETRIES;
                return (
                  <tr key={record.key}>
                    <td className="sp-mono">{job.jobId}</td>
                    <td className="sp-mono" style={{ fontWeight: 600 }}>
                      {job.incidentKey}
                    </td>
                    <td>
                      <span className="sp-lozenge sp-lozenge-HIGH">{job.errorCode}</span>
                    </td>
                    <td className="sp-tabular">
                      {job.retryCount} / {MAX_DLQ_MANUAL_RETRIES}
                    </td>
                    <td className="sp-mono">{job.failedAt}</td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        {confirmRetryJobId === job.jobId ? (
                          <>
                            <button
                              type="button"
                              className="sp-btn sp-btn-sm sp-btn-primary"
                              disabled={retryingJobId === job.jobId}
                              onClick={() => void handleConfirmRowRetry(job.jobId)}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="sp-btn sp-btn-sm"
                              onClick={() => setConfirmRetryJobId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="sp-btn sp-btn-sm"
                            disabled={stormCapped || retryingJobId !== null}
                            onClick={() => setConfirmRetryJobId(job.jobId)}
                          >
                            Retry Job
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="sp-card-stack">
          {jobs.map((record) => {
            const job = record.value;
            const stormCapped = job.retryCount >= MAX_DLQ_MANUAL_RETRIES;
            const retryPct = Math.min(
              100,
              Math.round((job.retryCount / MAX_DLQ_MANUAL_RETRIES) * 100),
            );
            const friendlyError = FRIENDLY_ERROR_LABELS[job.errorCode] ?? job.errorCode;
            const isDismissingThis = dismissJobId === job.jobId;

            return (
              <div key={record.key} className="sp-dlq-card">
                <div className="sp-dlq-card-main">
                  <div className="sp-dlq-badges">
                    <span className="sp-key-chip sp-mono">{job.incidentKey}</span>
                    <span className="sp-lozenge sp-lozenge-HIGH">{friendlyError}</span>
                    <span className="sp-summary-sub sp-mono">{job.jobId}</span>
                  </div>

                  <div className="sp-dlq-progress-row sp-tabular">
                    <span>
                      {job.retryCount} of {MAX_DLQ_MANUAL_RETRIES} retries
                    </span>
                    <div className="sp-capacity-mini-track" style={{ width: '110px' }} aria-hidden="true">
                      <span
                        className="sp-capacity-mini-fill"
                        style={{
                          width: `${retryPct}%`,
                          backgroundColor: stormCapped ? '#DC2626' : '#D97706',
                        }}
                      />
                    </div>
                    <span className="sp-summary-sub sp-mono">Failed: {job.failedAt}</span>
                  </div>
                </div>

                <div className="sp-dlq-actions">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {confirmRetryJobId === job.jobId ? (
                      <>
                        <button
                          type="button"
                          className="sp-btn sp-btn-sm sp-btn-primary"
                          disabled={retryingJobId === job.jobId}
                          onClick={() => void handleConfirmRowRetry(job.jobId)}
                        >
                          {retryingJobId === job.jobId ? 'Retrying...' : 'Confirm Retry'}
                        </button>
                        <button
                          type="button"
                          className="sp-btn sp-btn-sm"
                          disabled={retryingJobId === job.jobId}
                          onClick={() => setConfirmRetryJobId(null)}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="sp-btn sp-btn-sm sp-btn-primary"
                        disabled={stormCapped || retryingJobId !== null}
                        onClick={() => {
                          setConfirmRetryJobId(job.jobId);
                          setDismissJobId(null);
                        }}
                      >
                        {stormCapped ? 'Retry Cap Reached' : 'Retry Job'}
                      </button>
                    )}

                    {!isDismissingThis ? (
                      <button
                        type="button"
                        className="sp-btn sp-btn-sm"
                        disabled={dismissSubmitting}
                        onClick={() => handlePrepareDismiss(job.jobId)}
                      >
                        Dismiss
                      </button>
                    ) : null}
                  </div>

                  {isDismissingThis ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                      <input
                        type="text"
                        className="sp-input"
                        style={{ width: '210px' }}
                        placeholder="Dismissal reason (3-200 chars)"
                        value={dismissReason}
                        maxLength={200}
                        onChange={(e) => {
                          setDismissReason(e.target.value);
                          setConfirmDismiss(false);
                        }}
                      />
                      {!confirmDismiss ? (
                        <button
                          type="button"
                          className="sp-btn sp-btn-sm sp-btn-danger"
                          onClick={handleValidateDismiss}
                        >
                          Review
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="sp-btn sp-btn-sm sp-btn-danger"
                          disabled={dismissSubmitting}
                          onClick={() => void handleConfirmDismiss(job.jobId)}
                        >
                          {dismissSubmitting ? 'Dismissing...' : 'Confirm'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="sp-btn sp-btn-sm"
                        disabled={dismissSubmitting}
                        onClick={() => {
                          setDismissJobId(null);
                          setDismissError(null);
                          setConfirmDismiss(false);
                        }}
                      >
                        Cancel
                      </button>
                      {dismissError ? (
                        <span style={{ color: 'var(--sp-critical)', fontSize: '11.5px', width: '100%' }}>
                          {dismissError}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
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
            Load more
          </button>
        </div>
      ) : null}
    </section>
  );
}
