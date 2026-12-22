import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAlternateVendors,
  fetchIncidentDetail,
  openSafeAtlassianUrl,
  triggerCreateRecoveryTasks,
  triggerCreateWarRoomPage,
} from '../api/bridgeClient';
import type {
  AlternateVendorOption,
  BlastRadiusAssessment,
  CreateRecoveryTasksResult,
  CreateWarRoomPageResult,
  DependencyGraphResult,
  GraphNode,
  GraphNodeType,
  IncidentDetailResult,
  ResolverFailure,
} from '../types/controlTower';
import { formatUnits, formatUsd } from '../utils/dashboardModel';
import {
  buildNodeDrawerViewModel,
  isSafeAtlassianUrl,
  validateWarRoomForm,
} from '../utils/drawerModel';

export interface NodeDetailDrawerProps {
  readonly node: GraphNode | null;
  readonly incidentKey: string | null;
  readonly graph: DependencyGraphResult | null;
  readonly assessment: BlastRadiusAssessment | null;
  readonly onClose: () => void;
  readonly onSelectNode: (node: GraphNode) => void;
  readonly onOpenSimulator: (incidentKey: string, partNumber?: string) => void;
  readonly onMitigationSuccess: () => void;
  readonly onNotify: (message: string, tone?: 'success' | 'info') => void;
}

const CATEGORY_COLORS: Readonly<Record<GraphNodeType, string>> = {
  INCIDENT: '#DC2626',
  SUPPLIER: '#D97706',
  PART: '#2563EB',
  BOM_DOC: '#7C3AED',
  EPIC: '#059669',
  OWNER: '#0284C7',
};

export function NodeDetailDrawer({
  node,
  incidentKey,
  graph,
  assessment,
  onClose,
  onSelectNode,
  onOpenSimulator,
  onMitigationSuccess,
  onNotify,
}: NodeDetailDrawerProps) {
  const [detail, setDetail] = useState<IncidentDetailResult | null>(null);
  const [vendors, setVendors] = useState<AlternateVendorOption[]>([]);
  const [loadingContext, setLoadingContext] = useState<boolean>(false);
  const [contextError, setContextError] = useState<ResolverFailure | null>(null);

  const [selectedVendorKey, setSelectedVendorKey] = useState<string | null>(null);

  // War-Room form state
  const [spaceKey, setSpaceKey] = useState<string>('OPS');
  const [warRoomTitle, setWarRoomTitle] = useState<string>('');
  const [warRoomFormError, setWarRoomFormError] = useState<string | null>(null);
  const [confirmWarRoom, setConfirmWarRoom] = useState<boolean>(false);
  const [creatingWarRoom, setCreatingWarRoom] = useState<boolean>(false);
  const [warRoomFailure, setWarRoomFailure] = useState<ResolverFailure | null>(null);
  const [warRoomResult, setWarRoomResult] = useState<CreateWarRoomPageResult | null>(null);

  // Recovery tasks state
  const [confirmTasks, setConfirmTasks] = useState<boolean>(false);
  const [creatingTasks, setCreatingTasks] = useState<boolean>(false);
  const [tasksFailure, setTasksFailure] = useState<ResolverFailure | null>(null);
  const [tasksResult, setTasksResult] = useState<CreateRecoveryTasksResult | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  const viewModel = useMemo(() => {
    if (!node || !graph) {
      return null;
    }
    return buildNodeDrawerViewModel({ node, graph, assessment, detail });
  }, [node, graph, assessment, detail]);

  const activePartNumber = viewModel?.activePartNumber ?? null;

  const refreshDetail = useCallback(async (targetIncidentKey: string) => {
    const detailRes = await fetchIncidentDetail(targetIncidentKey);
    if (detailRes.ok) {
      setDetail(detailRes.data);
    } else {
      setContextError(detailRes);
    }
  }, []);

  useEffect(() => {
    if (!node || !incidentKey) {
      return;
    }

    setConfirmWarRoom(false);
    setConfirmTasks(false);
    setWarRoomFormError(null);
    setWarRoomFailure(null);
    setTasksFailure(null);
    closeBtnRef.current?.focus();

    let cancelled = false;
    setLoadingContext(true);
    setContextError(null);

    const loadDrawerData = async () => {
      const [detailRes, vendorsRes] = await Promise.all([
        fetchIncidentDetail(incidentKey),
        activePartNumber
          ? fetchAlternateVendors({ partNumber: activePartNumber })
          : Promise.resolve(null),
      ]);

      if (cancelled) {
        return;
      }

      if (detailRes.ok) {
        setDetail(detailRes.data);
      } else {
        setContextError(detailRes);
      }

      if (vendorsRes && vendorsRes.ok) {
        setVendors(vendorsRes.data);
        setSelectedVendorKey((prev) => {
          if (prev && vendorsRes.data.some((v) => v.vendorKey === prev)) {
            return prev;
          }
          return vendorsRes.data[0]?.vendorKey ?? null;
        });
      } else if (vendorsRes && !vendorsRes.ok) {
        setVendors([]);
        setSelectedVendorKey(null);
        setContextError((prev) => prev ?? vendorsRes);
      } else {
        setVendors([]);
        setSelectedVendorKey(null);
      }

      setLoadingContext(false);
    };

    void loadDrawerData();

    return () => {
      cancelled = true;
    };
  }, [node?.id, incidentKey, activePartNumber]);

  useEffect(() => {
    if (!node) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [node, onClose]);

  const dailyDemandForPart = useMemo(() => {
    if (!activePartNumber) {
      return 0;
    }
    const match = assessment?.partImpacts.find((p) => p.partNumber === activePartNumber);
    if (match) {
      return match.dailyUnitsAtRisk;
    }
    return (graph?.bomDependencies ?? [])
      .filter((d) => d.partNumber === activePartNumber)
      .reduce((sum, d) => sum + d.dailyUnitRate, 0);
  }, [activePartNumber, assessment, graph?.bomDependencies]);

  if (!node || !incidentKey || !graph || !viewModel) {
    return null;
  }

  const accentHex = CATEGORY_COLORS[node.type];
  const topVendors = vendors.slice(0, 4);
  const unitsText =
    viewModel.kpis.find((k) => k.label.toLowerCase().includes('unit'))?.value ?? 'tracked';
  const revenueText =
    viewModel.kpis.find((k) => k.label.toLowerCase().includes('revenue'))?.value ?? 'measured';
  const epicCount =
    assessment?.totalImpactedEpics ?? Math.max(1, viewModel.downstreamNeighbors.length);

  const summarySentence =
    node.type === 'EPIC'
      ? `${node.key} faces ${revenueText} revenue exposure (${unitsText} stalled) due to upstream missing components.`
      : node.type === 'BOM_DOC'
        ? `This Confluence BOM specification tracks engineering tolerances and pre-qualified backup vendors for ${activePartNumber ?? incidentKey}.`
        : node.type === 'SUPPLIER'
          ? `Supplier delay at ${node.key} interrupts ${activePartNumber ?? 'mapped parts'} and threatens ${epicCount} downstream ${epicCount === 1 ? 'epic' : 'epics'}.`
          : `${unitsText} (${revenueText}) affected across ${epicCount} downstream factory ${epicCount === 1 ? 'epic' : 'epics'}.`;

  const handlePrepareWarRoom = () => {
    const check = validateWarRoomForm({ spaceKey, title: warRoomTitle });
    if (!check.valid) {
      setWarRoomFormError(check.error ?? 'Invalid War-Room parameters.');
      setConfirmWarRoom(false);
      return;
    }
    setWarRoomFormError(null);
    setWarRoomFailure(null);
    setConfirmWarRoom(true);
  };

  const handleConfirmWarRoom = async () => {
    const check = validateWarRoomForm({ spaceKey, title: warRoomTitle });
    if (!check.valid) {
      setWarRoomFormError(check.error ?? 'Invalid War-Room parameters.');
      setConfirmWarRoom(false);
      return;
    }

    setCreatingWarRoom(true);
    setWarRoomFailure(null);
    const res = await triggerCreateWarRoomPage({
      incidentKey,
      spaceKey: check.spaceKey,
      ...(check.title !== undefined ? { title: check.title } : {}),
    });
    setCreatingWarRoom(false);
    setConfirmWarRoom(false);

    if (!res.ok) {
      setWarRoomFailure(res);
      return;
    }

    setWarRoomResult(res.data);
    onNotify(`Created Confluence War-Room page #${res.data.pageId}.`, 'success');
    await refreshDetail(incidentKey);
    onMitigationSuccess();
  };

  const handleConfirmCreateTasks = async () => {
    setCreatingTasks(true);
    setTasksFailure(null);
    const res = await triggerCreateRecoveryTasks({
      incidentKey,
      ...(selectedVendorKey ? { targetVendorKey: selectedVendorKey } : {}),
    });
    setCreatingTasks(false);
    setConfirmTasks(false);

    if (!res.ok) {
      setTasksFailure(res);
      return;
    }

    setTasksResult(res.data);
    onNotify(
      `Created ${res.data.createdCount} Jira recovery task(s) in ${res.data.projectKey}.`,
      'success',
    );
    await refreshDetail(incidentKey);
    onMitigationSuccess();
  };

  const handleOpenWarRoomUrl = async (webUrl: string) => {
    const opened = await openSafeAtlassianUrl(webUrl);
    if (!opened) {
      onNotify(
        isSafeAtlassianUrl(webUrl)
          ? `Verified Confluence URL (${webUrl}). Direct opening applies inside Jira Cloud.`
          : 'Blocked unsafe or unrecognized Confluence URL.',
        'info',
      );
    }
  };

  return (
    <div className="sp-drawer-backdrop" onClick={onClose}>
      <aside
        className="sp-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sp-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sp-drawer-accent-bar" style={{ backgroundColor: accentHex }} />

        {/* 1. Header */}
        <header className="sp-drawer-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span className="sp-lozenge">{node.type}</span>
              {viewModel.severity ? (
                <span className={`sp-lozenge sp-lozenge-${viewModel.severity}`}>
                  {viewModel.severity}
                </span>
              ) : null}
            </div>
            <h2 id="sp-drawer-title" className="sp-drawer-title sp-mono">
              {node.key}
            </h2>
            <p className="sp-drawer-subtitle">{node.label}</p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            className="sp-icon-btn"
            aria-label="Close detail drawer"
            onClick={onClose}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M3.5 3.5L12.5 12.5M12.5 3.5L3.5 12.5"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        <div className="sp-drawer-body">
          {contextError ? (
            <div className="sp-banner" role="alert">
              <div className="sp-banner-body">
                <span className="sp-banner-title">
                  [{contextError.error.code}] {contextError.error.message}
                </span>
                <span className="sp-banner-meta sp-mono">
                  Correlation ID: {contextError.meta.correlationId}
                </span>
              </div>
            </div>
          ) : null}

          {/* 2. Plain-English "Why this matters" + 2x2 KPI tiles */}
          <section className="sp-drawer-section" aria-label="Node summary metrics">
            <div className="sp-why-box">
              <span className="sp-happening-eyebrow">Why This Matters</span>
              <p className="sp-happening-text sp-tabular">{summarySentence}</p>
            </div>

            <div className="sp-drawer-metrics-2x2">
              {viewModel.kpis.slice(0, 4).map((item) => (
                <div key={item.label} className="sp-drawer-metric-cell">
                  <span className="sp-kpi-label">{item.label}</span>
                  <strong className="sp-tabular" style={{ fontSize: '15px' }}>
                    {item.value}
                  </strong>
                </div>
              ))}
            </div>
          </section>

          {/* 3. Visual Causal Lineage */}
          <section className="sp-drawer-section" aria-label="Causal lineage">
            <h3 className="sp-drawer-section-title">Causal Lineage</h3>
            <div className="sp-lineage-columns">
              <div>
                <div className="sp-summary-sub" style={{ marginBottom: '6px' }}>
                  ↑ Caused By (Upstream · {viewModel.upstreamNeighbors.length})
                </div>
                {viewModel.upstreamNeighbors.length === 0 ? (
                  <span className="sp-summary-sub">Root trigger node</span>
                ) : (
                  <div className="sp-lineage-chip-list">
                    {viewModel.upstreamNeighbors.map((link) => (
                      <button
                        key={`up:${link.node.id}:${link.relation}`}
                        type="button"
                        className="sp-lineage-card"
                        onClick={() => onSelectNode(link.node)}
                      >
                        <span className="sp-lozenge">{link.node.type}</span>
                        <span className="sp-mono" style={{ fontWeight: 600 }}>
                          {link.node.key}
                        </span>
                        <span className="sp-chain-arrow" aria-hidden="true">
                          ↗
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="sp-summary-sub" style={{ marginBottom: '6px' }}>
                  → Impacts (Downstream · {viewModel.downstreamNeighbors.length})
                </div>
                {viewModel.downstreamNeighbors.length === 0 ? (
                  <span className="sp-summary-sub">Terminal factory node</span>
                ) : (
                  <div className="sp-lineage-chip-list">
                    {viewModel.downstreamNeighbors.map((link) => (
                      <button
                        key={`down:${link.node.id}:${link.relation}`}
                        type="button"
                        className="sp-lineage-card"
                        onClick={() => onSelectNode(link.node)}
                      >
                        <span className="sp-lozenge">{link.node.type}</span>
                        <span className="sp-mono" style={{ fontWeight: 600 }}>
                          {link.node.key}
                        </span>
                        <span className="sp-chain-arrow" aria-hidden="true">
                          →
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 4. Qualified Backup Vendors Mini-Cards */}
          <section className="sp-drawer-section" aria-label="Qualified backup vendors">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="sp-drawer-section-title">
                Backup Vendors {activePartNumber ? `(${activePartNumber})` : ''}
              </h3>
              <button
                type="button"
                className="sp-btn-link"
                onClick={() => onOpenSimulator(incidentKey, activePartNumber ?? undefined)}
              >
                Compare in Savings Simulator →
              </button>
            </div>

            {loadingContext && topVendors.length === 0 ? (
              <div className="sp-skeleton" style={{ width: '100%', height: '64px' }} />
            ) : topVendors.length === 0 ? (
              <div className="sp-summary-sub">
                No qualified backup vendors mapped for {activePartNumber ?? incidentKey}.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {topVendors.map((vendor) => {
                  const isSelected = vendor.vendorKey === selectedVendorKey;
                  const coveragePct =
                    dailyDemandForPart > 0
                      ? Math.min(100, Math.round((vendor.capacityUnitsPerDay / dailyDemandForPart) * 100))
                      : 100;
                  const isFullCapacity = coveragePct >= 100;

                  return (
                    <button
                      key={vendor.vendorKey}
                      type="button"
                      className={`sp-vendor-mini-card ${
                        isSelected ? 'sp-vendor-mini-card-selected' : ''
                      }`}
                      onClick={() => setSelectedVendorKey(vendor.vendorKey)}
                    >
                      <div className="sp-vendor-mini-top">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <span className="sp-radio-circle" aria-hidden="true">
                            {isSelected ? <span className="sp-radio-dot" /> : null}
                          </span>
                          <span style={{ fontSize: '13px', fontWeight: 600 }}>
                            {vendor.vendorName}
                          </span>
                        </div>
                        <span className="sp-lozenge">{vendor.qualificationStatus}</span>
                      </div>

                      <div className="sp-summary-sub sp-tabular" style={{ paddingLeft: '22px' }}>
                        {vendor.expeditedLeadTimeDays}d expedite · +{formatUsd(vendor.unitCostPremiumUsd)}/unit ·{' '}
                        {formatUsd(vendor.expediteFreightFlatUsd)} freight
                      </div>

                      <div className="sp-capacity-mini-row" style={{ paddingLeft: '22px' }}>
                        <div className="sp-capacity-mini-track" aria-hidden="true">
                          <span
                            className="sp-capacity-mini-fill"
                            style={{
                              width: `${coveragePct}%`,
                              backgroundColor: isFullCapacity ? '#059669' : '#D97706',
                            }}
                          />
                        </div>
                        <span className="sp-capacity-mini-label sp-tabular">
                          {isFullCapacity
                            ? `100% full (${formatUnits(vendor.capacityUnitsPerDay)}/d)`
                            : `${coveragePct}% partial (${formatUnits(vendor.capacityUnitsPerDay)}/d)`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 5. 2-Step Recovery Actions */}
          <section className="sp-drawer-section" aria-label="Recovery actions">
            <h3 className="sp-drawer-section-title">Launch Recovery</h3>

            <div className="sp-action-card">
              <div style={{ fontSize: '13px', fontWeight: 600 }}>
                Create Confluence War-Room Page
              </div>

              <label className="sp-field-group">
                Confluence space key
                <input
                  type="text"
                  className="sp-input"
                  value={spaceKey}
                  onChange={(e) => setSpaceKey(e.target.value)}
                  placeholder="OPS"
                />
              </label>

              <label className="sp-field-group">
                Page title (optional)
                <input
                  type="text"
                  className="sp-input"
                  value={warRoomTitle}
                  onChange={(e) => setWarRoomTitle(e.target.value)}
                  placeholder={`[SupplyPulse War Room] ${incidentKey}`}
                />
              </label>

              {warRoomFormError ? (
                <div style={{ color: 'var(--sp-critical)', fontSize: '12px', fontWeight: 500 }}>
                  {warRoomFormError}
                </div>
              ) : null}

              {warRoomFailure ? (
                <div className="sp-banner" role="alert">
                  <div className="sp-banner-body">
                    <span className="sp-banner-title">
                      [{warRoomFailure.error.code}] {warRoomFailure.error.message}
                    </span>
                    <span className="sp-banner-meta sp-mono">
                      Correlation ID: {warRoomFailure.meta.correlationId}
                    </span>
                  </div>
                </div>
              ) : null}

              {!confirmWarRoom ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-sm sp-btn-primary"
                  disabled={creatingWarRoom}
                  onClick={handlePrepareWarRoom}
                >
                  {creatingWarRoom ? 'Creating...' : 'Create Confluence War-Room Page'}
                </button>
              ) : (
                <div className="sp-confirm-box">
                  <span>
                    Create Confluence War-Room page in space &quot;{spaceKey.trim()}&quot;?
                  </span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      className="sp-btn sp-btn-sm sp-btn-primary"
                      disabled={creatingWarRoom}
                      onClick={() => void handleConfirmWarRoom()}
                    >
                      {creatingWarRoom ? 'Creating...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      className="sp-btn sp-btn-sm"
                      disabled={creatingWarRoom}
                      onClick={() => setConfirmWarRoom(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {warRoomResult ? (
                <div className="sp-toast" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <span>
                    Created page #{warRoomResult.pageId} ({warRoomResult.title})
                  </span>
                  <button
                    type="button"
                    className="sp-btn sp-btn-sm"
                    disabled={!isSafeAtlassianUrl(warRoomResult.webUrl)}
                    onClick={() => void handleOpenWarRoomUrl(warRoomResult.webUrl)}
                  >
                    Open page
                  </button>
                </div>
              ) : null}
            </div>

            <div className="sp-action-card">
              <div style={{ fontSize: '13px', fontWeight: 600 }}>Create Jira Recovery Tasks</div>
              <div className="sp-summary-sub">
                Target vendor:{' '}
                <span className="sp-mono">{selectedVendorKey ?? 'General sourcing'}</span>
              </div>

              {tasksFailure ? (
                <div className="sp-banner" role="alert">
                  <div className="sp-banner-body">
                    <span className="sp-banner-title">
                      [{tasksFailure.error.code}] {tasksFailure.error.message}
                    </span>
                    <span className="sp-banner-meta sp-mono">
                      Correlation ID: {tasksFailure.meta.correlationId}
                    </span>
                  </div>
                </div>
              ) : null}

              {!confirmTasks ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-sm sp-btn-primary"
                  disabled={creatingTasks}
                  onClick={() => {
                    setTasksFailure(null);
                    setConfirmTasks(true);
                  }}
                >
                  {creatingTasks ? 'Creating...' : 'Create Jira Recovery Tasks'}
                </button>
              ) : (
                <div className="sp-confirm-box">
                  <span>
                    Create Jira recovery tasks for {incidentKey} using your account permissions?
                  </span>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                      type="button"
                      className="sp-btn sp-btn-sm sp-btn-primary"
                      disabled={creatingTasks}
                      onClick={() => void handleConfirmCreateTasks()}
                    >
                      {creatingTasks ? 'Creating...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      className="sp-btn sp-btn-sm"
                      disabled={creatingTasks}
                      onClick={() => setConfirmTasks(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {tasksResult ? (
                <div className="sp-toast" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                  <span>
                    Created {tasksResult.createdCount} recovery task(s) in {tasksResult.projectKey}:{' '}
                    {tasksResult.createdTasks.map((t) => t.issueKey).join(', ')}
                  </span>
                </div>
              ) : null}
            </div>
          </section>

          {/* 6. Collapsible Recent Activity & Technical Details */}
          <details className="sp-details">
            <summary>Recent Activity ({viewModel.recentAuditLogs.length})</summary>
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {viewModel.recentAuditLogs.length === 0 ? (
                <span className="sp-summary-sub">No activity recorded for this incident yet.</span>
              ) : (
                viewModel.recentAuditLogs.map((entry, idx) => (
                  <div
                    key={`${entry.actionName}:${entry.createdAt}:${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '6px 0',
                      borderBottom: '1px solid var(--sp-border-subtle)',
                    }}
                  >
                    <div>
                      <div className="sp-mono" style={{ fontWeight: 600 }}>
                        {entry.actionName}
                      </div>
                      <div className="sp-summary-sub sp-mono">
                        {entry.source} · {entry.createdAt}
                      </div>
                    </div>
                    <span
                      className={`sp-lozenge ${
                        entry.status === 'SUCCESS' ? 'sp-lozenge-success' : 'sp-lozenge-CRITICAL'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </details>

          <details className="sp-details">
            <summary>Technical Details (ARI &amp; Metadata)</summary>
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div className="sp-mono">ARI: {node.ari}</div>
              {viewModel.metadataEntries.map((entry) => (
                <div key={entry.key} className="sp-mono">
                  {entry.key}: {entry.value}
                </div>
              ))}
            </div>
          </details>
        </div>
      </aside>
    </div>
  );
}
