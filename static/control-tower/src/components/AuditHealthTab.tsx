import { useCallback, useEffect, useState } from 'react';
import {
  fetchAuditLogs,
  fetchDlqJobs,
  fetchHealthTelemetry,
  fetchMcpIntegrationInfo,
} from '../api/bridgeClient';
import type {
  AuditSource,
  DlqJob,
  McpIntegrationInfo,
  MitigationAuditLog,
  ResolverFailure,
  StoredRecord,
  SystemHealthReport,
} from '../types/controlTower';
import { AuditLogExplorer } from './AuditLogExplorer';
import { DlqRecoveryPanel } from './DlqRecoveryPanel';
import { McpIntegrationPanel } from './McpIntegrationPanel';
import { SystemHealthPanel } from './SystemHealthPanel';

export interface AuditHealthTabProps {
  readonly initialHealth: SystemHealthReport | null;
  readonly onDataMutated: () => Promise<void> | void;
  readonly onNotify: (message: string) => void;
}

type OperationsSubView = 'overview' | 'health' | 'dlq' | 'audit' | 'mcp';

export function AuditHealthTab({
  initialHealth,
  onDataMutated,
  onNotify,
}: AuditHealthTabProps) {
  const [subView, setSubView] = useState<OperationsSubView>('overview');

  const [health, setHealth] = useState<SystemHealthReport | null>(initialHealth);
  const [dlqJobs, setDlqJobs] = useState<StoredRecord<DlqJob>[]>([]);
  const [dlqCursor, setDlqCursor] = useState<string | undefined>(undefined);
  const [dlqFilters, setDlqFilters] = useState<{
    readonly incidentKey?: string;
    readonly errorCode?: string;
  }>({});

  const [auditRecords, setAuditRecords] = useState<StoredRecord<MitigationAuditLog>[]>([]);
  const [auditCursor, setAuditCursor] = useState<string | undefined>(undefined);
  const [auditFilters, setAuditFilters] = useState<{
    readonly source?: AuditSource;
    readonly targetAri?: string;
  }>({});

  const [mcpInfo, setMcpInfo] = useState<McpIntegrationInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [failure, setFailure] = useState<ResolverFailure | null>(null);

  useEffect(() => {
    if (initialHealth) {
      setHealth((prev) => prev ?? initialHealth);
    }
  }, [initialHealth]);

  const loadAllOperationsData = useCallback(async () => {
    setLoading(true);
    setFailure(null);

    const [healthRes, dlqRes, auditRes, mcpRes] = await Promise.all([
      fetchHealthTelemetry(),
      fetchDlqJobs({ ...dlqFilters, limit: 50 }),
      fetchAuditLogs({ ...auditFilters, limit: 50 }),
      fetchMcpIntegrationInfo(10),
    ]);

    if (healthRes.ok) {
      setHealth(healthRes.data);
    } else {
      setFailure(healthRes);
    }

    if (dlqRes.ok) {
      setDlqJobs([...dlqRes.data.items]);
      setDlqCursor(dlqRes.data.nextCursor);
    } else {
      setFailure((prev) => prev ?? dlqRes);
    }

    if (auditRes.ok) {
      setAuditRecords([...auditRes.data.items]);
      setAuditCursor(auditRes.data.nextCursor);
    } else {
      setFailure((prev) => prev ?? auditRes);
    }

    if (mcpRes.ok) {
      setMcpInfo(mcpRes.data);
    } else {
      setFailure((prev) => prev ?? mcpRes);
    }

    setLoading(false);
  }, [auditFilters, dlqFilters]);

  useEffect(() => {
    void loadAllOperationsData();
  }, [loadAllOperationsData]);

  const handleLoadMoreDlq = async () => {
    if (!dlqCursor) {
      return;
    }
    const res = await fetchDlqJobs({ ...dlqFilters, cursor: dlqCursor, limit: 50 });
    if (!res.ok) {
      setFailure(res);
      return;
    }
    setDlqJobs((prev) => [...prev, ...res.data.items]);
    setDlqCursor(res.data.nextCursor);
  };

  const handleLoadMoreAudit = async () => {
    if (!auditCursor) {
      return;
    }
    const res = await fetchAuditLogs({ ...auditFilters, cursor: auditCursor, limit: 50 });
    if (!res.ok) {
      setFailure(res);
      return;
    }
    setAuditRecords((prev) => [...prev, ...res.data.items]);
    setAuditCursor(res.data.nextCursor);
  };

  const handleCrossPanelMutation = async (message: string) => {
    onNotify(message);
    await Promise.all([loadAllOperationsData(), onDataMutated()]);
  };

  const subTabs: ReadonlyArray<{ readonly id: OperationsSubView; readonly label: string }> = [
    { id: 'overview', label: 'All Sections' },
    { id: 'health', label: 'System Health' },
    { id: 'dlq', label: `Retry Queue (${dlqJobs.length})` },
    { id: 'audit', label: 'Audit Trail' },
    { id: 'mcp', label: 'Rovo & MCP AI' },
  ];

  return (
    <div className="sp-section-stack">
      <div className="sp-ops-subnav">
        <div className="sp-segmented" role="tablist" aria-label="Operations workspaces">
          {subTabs.map((tab) => {
            const active = subView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`sp-seg-btn ${active ? 'sp-seg-btn-active' : ''}`}
                onClick={() => setSubView(tab.id)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="sp-btn sp-btn-sm"
          disabled={loading}
          onClick={() => void loadAllOperationsData()}
        >
          {loading ? 'Refreshing...' : 'Refresh Telemetry'}
        </button>
      </div>

      {failure ? (
        <div className="sp-banner" role="alert">
          <div className="sp-banner-body">
            <span className="sp-banner-title">
              [{failure.error.code}] {failure.error.message}
            </span>
            <span className="sp-banner-meta sp-mono">
              Correlation ID: {failure.meta.correlationId}
            </span>
          </div>
          <button
            type="button"
            className="sp-btn sp-btn-sm"
            onClick={() => void loadAllOperationsData()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {subView === 'overview' ? (
        <div className="sp-section-stack">
          <SystemHealthPanel health={health} loading={loading} />
          <DlqRecoveryPanel
            jobs={dlqJobs}
            {...(dlqCursor !== undefined ? { nextCursor: dlqCursor } : {})}
            loading={loading}
            onApplyFilters={(filters) => setDlqFilters(filters)}
            onLoadMore={() => void handleLoadMoreDlq()}
            onMutated={handleCrossPanelMutation}
          />
          <AuditLogExplorer
            records={auditRecords}
            {...(auditCursor !== undefined ? { nextCursor: auditCursor } : {})}
            loading={loading}
            onApplyServerFilters={(filters) => setAuditFilters(filters)}
            onLoadMore={() => void handleLoadMoreAudit()}
          />
          <McpIntegrationPanel mcpInfo={mcpInfo} loading={loading} />
        </div>
      ) : subView === 'health' ? (
        <SystemHealthPanel health={health} loading={loading} />
      ) : subView === 'dlq' ? (
        <DlqRecoveryPanel
          jobs={dlqJobs}
          {...(dlqCursor !== undefined ? { nextCursor: dlqCursor } : {})}
          loading={loading}
          onApplyFilters={(filters) => setDlqFilters(filters)}
          onLoadMore={() => void handleLoadMoreDlq()}
          onMutated={handleCrossPanelMutation}
        />
      ) : subView === 'audit' ? (
        <AuditLogExplorer
          records={auditRecords}
          {...(auditCursor !== undefined ? { nextCursor: auditCursor } : {})}
          loading={loading}
          onApplyServerFilters={(filters) => setAuditFilters(filters)}
          onLoadMore={() => void handleLoadMoreAudit()}
        />
      ) : (
        <McpIntegrationPanel mcpInfo={mcpInfo} loading={loading} />
      )}
    </div>
  );
}
