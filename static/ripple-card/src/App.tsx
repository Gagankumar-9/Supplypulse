import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type ColorMode,
  fetchIssueAuditHistory,
  fetchIssueRippleContext,
  initAtlassianTheme,
  isStandaloneLocalPreview,
  setStandaloneColorMode,
} from './api/bridgeClient';
import { RippleAuditAccordion } from './components/RippleAuditAccordion';
import { RippleHeader } from './components/RippleHeader';
import { RippleImpactSummary } from './components/RippleImpactSummary';
import { RippleMitigationBar } from './components/RippleMitigationBar';
import type {
  IssueRippleContextResult,
  MitigationAuditLog,
  ResolverFailure,
} from './types/rippleCard';
import { buildRippleCardViewModel } from './utils/rippleModel';

const PREVIEW_TICKETS: ReadonlyArray<{ readonly key: string; readonly label: string }> = [
  { key: 'SUP-101', label: 'Battery Delay (SUP-101)' },
  { key: 'SUP-401', label: 'Stalled EV Epic (SUP-401)' },
  { key: 'SUPPLIER-CATL-01', label: 'Battery Supplier' },
  { key: 'GEN-900', label: 'Normal Ticket' },
];

export function App() {
  const [isPreviewMode] = useState<boolean>(() => isStandaloneLocalPreview());
  const [previewIssueKey, setPreviewIssueKey] = useState<string>('SUP-101');
  const [colorMode, setColorMode] = useState<ColorMode>('light');

  const [contextData, setContextData] = useState<IssueRippleContextResult | null>(null);
  const [auditLogs, setAuditLogs] = useState<MitigationAuditLog[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [failure, setFailure] = useState<ResolverFailure | null>(null);

  const requestSeqRef = useRef<number>(0);

  const loadRippleData = useCallback(async () => {
    const seqId = requestSeqRef.current + 1;
    requestSeqRef.current = seqId;

    setLoading(true);
    setFailure(null);

    const targetIssueKey = isPreviewMode ? previewIssueKey : undefined;

    const [ctxRes, auditRes] = await Promise.all([
      fetchIssueRippleContext(targetIssueKey),
      fetchIssueAuditHistory(targetIssueKey, 12),
    ]);

    if (seqId !== requestSeqRef.current) {
      return;
    }

    if (!ctxRes.ok) {
      setFailure(ctxRes);
      setContextData(null);
    } else {
      setContextData(ctxRes.data);
    }

    if (auditRes.ok) {
      setAuditLogs(auditRes.data.items.map((item) => item.value));
    } else {
      setAuditLogs([]);
      setFailure((prev) => prev ?? auditRes);
    }

    setLoading(false);
  }, [isPreviewMode, previewIssueKey]);

  useEffect(() => {
    void initAtlassianTheme().then((mode) => setColorMode(mode));
  }, []);

  useEffect(() => {
    void loadRippleData();
  }, [loadRippleData]);

  const viewModel = useMemo(() => {
    if (!contextData) {
      return null;
    }
    return buildRippleCardViewModel({
      context: contextData,
      auditLogs,
    });
  }, [contextData, auditLogs]);

  const handleToggleColorMode = () => {
    const next: ColorMode = colorMode === 'dark' ? 'light' : 'dark';
    setColorMode(next);
    setStandaloneColorMode(next);
  };

  const severityCardClass = viewModel?.highestSeverity
    ? `rc-card-${viewModel.highestSeverity}`
    : '';

  return (
    <main
      className={`rc-panel ${isPreviewMode ? 'rc-panel-preview' : ''}`}
      aria-label="SupplyPulse Issue Blast Radius Panel"
    >
      {isPreviewMode ? (
        <div className="rc-preview-bar" role="region" aria-label="Standalone Jira Ticket Preview Switcher">
          <div className="rc-preview-bar-top">
            <span className="rc-preview-bar-label">Preview Different Jira Tickets:</span>
            <button
              type="button"
              className="rc-icon-btn"
              onClick={handleToggleColorMode}
              aria-label="Toggle light or dark theme"
            >
              {colorMode === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
          <div className="rc-preview-pills">
            {PREVIEW_TICKETS.map((ticket) => {
              const isSelected = previewIssueKey === ticket.key;
              return (
                <button
                  key={ticket.key}
                  type="button"
                  className={`rc-preview-pill ${isSelected ? 'rc-preview-pill-active' : ''}`}
                  onClick={() => setPreviewIssueKey(ticket.key)}
                >
                  {ticket.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className={`rc-card ${severityCardClass}`}>
        <RippleHeader
          issueKey={viewModel?.issueKey ?? (isPreviewMode ? previewIssueKey : 'ACTIVE ISSUE')}
          role={viewModel?.role ?? 'UNMAPPED'}
          roleBadgeLabel={viewModel?.roleBadgeLabel ?? 'Loading...'}
          highestSeverity={viewModel?.highestSeverity ?? null}
          loading={loading}
          onRefresh={() => void loadRippleData()}
        />

        {failure ? (
          <div className="rc-banner" role="alert">
            <strong>
              [{failure.error.code}] {failure.error.message}
            </strong>
            <span className="rc-mono">Correlation ID: {failure.meta.correlationId}</span>
            <div>
              <button
                type="button"
                className="rc-btn"
                onClick={() => void loadRippleData()}
              >
                Retry
              </button>
            </div>
          </div>
        ) : null}

        {loading && !viewModel ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div className="rc-skeleton" style={{ width: '72%', height: '16px' }} />
            <div className="rc-skeleton" style={{ width: '100%', height: '72px' }} />
            <div className="rc-skeleton" style={{ width: '100%', height: '48px' }} />
          </div>
        ) : viewModel ? (
          <>
            <RippleImpactSummary viewModel={viewModel} />
            <RippleMitigationBar
              viewModel={viewModel}
              onActionSuccess={() => void loadRippleData()}
            />
            <RippleAuditAccordion auditLogs={viewModel.recentAuditLogs} />
          </>
        ) : null}
      </div>
    </main>
  );
}
