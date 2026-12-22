import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type ColorMode,
  fetchBomDependencies,
  fetchDemoSeedStatus,
  fetchHealthTelemetry,
  fetchSnapshots,
  initAtlassianTheme,
  isStandaloneLocalPreview,
  setStandaloneColorMode,
  triggerComputeBlastRadius,
  triggerResetDemo,
  triggerSeedDemo,
} from './api/bridgeClient';
import { AuditHealthTab } from './components/AuditHealthTab';
import { BlastRadiusGraph } from './components/BlastRadiusGraph';
import { CommandPalette } from './components/CommandPalette';
import { ErrorBanner, FeedbackToast } from './components/ErrorBanner';
import { HeaderBar } from './components/HeaderBar';
import { IncidentBoard } from './components/IncidentBoard';
import { KpiDeck } from './components/KpiDeck';
import { WhatIfSimulator } from './components/WhatIfSimulator';
import type {
  BlastRadiusSnapshot,
  BomDependency,
  CommandPaletteItem,
  ControlTowerTab,
  DemoSeedStatus,
  GraphNode,
  ResolverFailure,
  Severity,
  SystemHealthReport,
} from './types/controlTower';
import {
  aggregateSnapshotsToIncidents,
  buildCommandPaletteItems,
  computeExecutiveKpis,
  filterIncidents,
  formatUsd,
} from './utils/dashboardModel';

export function App() {
  const [activeTab, setActiveTab] = useState<ControlTowerTab>('overview');
  const [colorMode, setColorMode] = useState<ColorMode>('light');
  const [isPreviewMode] = useState<boolean>(() => isStandaloneLocalPreview());

  const [health, setHealth] = useState<SystemHealthReport | null>(null);
  const [snapshots, setSnapshots] = useState<BlastRadiusSnapshot[]>([]);
  const [boms, setBoms] = useState<BomDependency[]>([]);
  const [seedStatus, setSeedStatus] = useState<DemoSeedStatus | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [mutatingDemo, setMutatingDemo] = useState<boolean>(false);
  const [recalculatingKey, setRecalculatingKey] = useState<string | null>(null);

  const [failure, setFailure] = useState<ResolverFailure | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] = useState<Severity | 'ALL'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedIncidentKey, setSelectedIncidentKey] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [simulatorPartHint, setSimulatorPartHint] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);

  useEffect(() => {
    setSelectedNode(null);
  }, [selectedIncidentKey]);

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setFailure(null);

    const [healthRes, snapshotsRes, bomsRes, seedRes] = await Promise.all([
      fetchHealthTelemetry(),
      fetchSnapshots({ limit: 100 }),
      fetchBomDependencies({ limit: 100 }),
      fetchDemoSeedStatus(),
    ]);

    if (!healthRes.ok) {
      setFailure(healthRes);
    } else {
      setHealth(healthRes.data);
    }

    if (!snapshotsRes.ok) {
      setFailure((prev) => prev ?? snapshotsRes);
    } else {
      setSnapshots(snapshotsRes.data.items.map((entry) => entry.value));
    }

    if (!bomsRes.ok) {
      setFailure((prev) => prev ?? bomsRes);
    } else {
      setBoms(bomsRes.data.items.map((entry) => entry.value));
    }

    if (seedRes.ok) {
      setSeedStatus(seedRes.data);
    } else {
      setFailure((prev) => prev ?? seedRes);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void initAtlassianTheme().then((mode) => setColorMode(mode));
    void loadDashboardData();
  }, [loadDashboardData]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const incidents = useMemo(
    () => aggregateSnapshotsToIncidents(snapshots, boms),
    [snapshots, boms],
  );

  useEffect(() => {
    if (incidents.length === 0) {
      setSelectedIncidentKey(null);
      return;
    }
    const stillExists =
      selectedIncidentKey !== null &&
      incidents.some((item) => item.incidentKey === selectedIncidentKey);
    if (!stillExists) {
      const first = incidents[0];
      if (first) {
        setSelectedIncidentKey(first.incidentKey);
      }
    }
  }, [incidents, selectedIncidentKey]);

  const kpis = useMemo(
    () => computeExecutiveKpis(incidents, health),
    [incidents, health],
  );

  const filteredIncidents = useMemo(
    () => filterIncidents(incidents, { severity: severityFilter, query: searchQuery }),
    [incidents, severityFilter, searchQuery],
  );

  const isSeeded = seedStatus?.seeded ?? false;

  const paletteItems = useMemo(
    () => buildCommandPaletteItems(incidents, activeTab, isSeeded),
    [incidents, activeTab, isSeeded],
  );

  const handleToggleColorMode = () => {
    const next: ColorMode = colorMode === 'dark' ? 'light' : 'dark';
    setColorMode(next);
    setStandaloneColorMode(next);
  };

  const handleToggleKpiSeverity = (sev: Severity) => {
    setSeverityFilter((prev) => (prev === sev ? 'ALL' : sev));
    setActiveTab('overview');
  };

  const handleSeedDemo = useCallback(async () => {
    setMutatingDemo(true);
    setFailure(null);
    const res = await triggerSeedDemo({ mode: 'KVS_ONLY' });
    setMutatingDemo(false);

    if (!res.ok) {
      setFailure(res);
      return;
    }
    setToastMessage(
      `Loaded VoltDrive sample data (${res.data.summary.incidentCount} disruptions, ${formatUsd(res.data.summary.totalRevenueAtRiskUsd)} exposure).`,
    );
    await loadDashboardData();
  }, [loadDashboardData]);

  const handleResetDemo = useCallback(async () => {
    setMutatingDemo(true);
    setFailure(null);
    const res = await triggerResetDemo();
    setMutatingDemo(false);

    if (!res.ok) {
      setFailure(res);
      return;
    }
    setToastMessage(
      `Cleared ${res.data.deletedCounts.snapshots} sample snapshot(s) and ${res.data.deletedCounts.bom} BOM row(s).`,
    );
    await loadDashboardData();
  }, [loadDashboardData]);

  const handleRecalculateIncident = useCallback(
    async (incidentKey: string) => {
      setRecalculatingKey(incidentKey);
      setFailure(null);
      const res = await triggerComputeBlastRadius(incidentKey, true);
      setRecalculatingKey(null);

      if (!res.ok) {
        setFailure(res);
        return;
      }
      setToastMessage(
        `Recalculated ${incidentKey}: ${res.data.assessment.overallSeverity} (${formatUsd(res.data.assessment.totalRevenueAtRiskUsd)}).`,
      );
      await loadDashboardData();
    },
    [loadDashboardData],
  );

  const handleInspectGraph = useCallback((incidentKey: string) => {
    setSelectedIncidentKey(incidentKey);
    setActiveTab('graph');
  }, []);

  const handleOpenSimulator = useCallback(
    (incidentKey: string, partNumber?: string) => {
      setSelectedIncidentKey(incidentKey);
      setSimulatorPartHint(partNumber ?? null);
      setActiveTab('simulator');
    },
    [],
  );

  const handlePaletteSelect = (item: CommandPaletteItem) => {
    setPaletteOpen(false);
    if (item.kind === 'INCIDENT') {
      const incidentKey = item.id.replace('incident:', '');
      setSelectedIncidentKey(incidentKey);
      setActiveTab('graph');
      return;
    }
    if (item.kind === 'PART') {
      const partNumber = item.id.replace('part:', '');
      setSearchQuery(partNumber);
      setActiveTab('overview');
      return;
    }
    if (item.kind === 'TAB') {
      const tab = item.id.replace('tab:', '') as ControlTowerTab;
      setActiveTab(tab);
      return;
    }
    if (item.id === 'action:refresh') {
      void loadDashboardData();
      return;
    }
    if (item.id === 'action:seed-demo') {
      void handleSeedDemo();
      return;
    }
    if (item.id === 'action:reset-demo') {
      void handleResetDemo();
    }
  };

  return (
    <div className="sp-shell">
      <HeaderBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNavigateOperations={() => setActiveTab('audit')}
        healthStatus={kpis.overallStatus}
        activeIncidentCount={kpis.activeIncidentCount}
        dlqDepth={kpis.dlqDepth}
        isPreviewMode={isPreviewMode}
        colorMode={colorMode}
        onToggleColorMode={handleToggleColorMode}
        loading={loading}
        mutatingDemo={mutatingDemo}
        isSeeded={isSeeded}
        onRefresh={() => void loadDashboardData()}
        onOpenCommandPalette={() => setPaletteOpen(true)}
        onSeedDemo={() => void handleSeedDemo()}
        onResetDemo={() => void handleResetDemo()}
      />

      <main className="sp-container">
        <ErrorBanner
          failure={failure}
          onRetry={() => void loadDashboardData()}
          onDismiss={() => setFailure(null)}
        />

        <FeedbackToast
          message={toastMessage}
          onDismiss={() => setToastMessage(null)}
        />

        {activeTab === 'overview' ? (
          <>
            <KpiDeck
              kpis={kpis}
              incidents={incidents}
              loading={loading}
              activeSeverityFilter={severityFilter}
              onToggleSeverityFilter={handleToggleKpiSeverity}
              onNavigateOperations={() => setActiveTab('audit')}
            />
            <IncidentBoard
              incidents={filteredIncidents}
              totalIncidentCount={incidents.length}
              totalPortfolioRevenueUsd={kpis.totalRevenueAtRiskUsd}
              selectedIncidentKey={selectedIncidentKey}
              severityFilter={severityFilter}
              searchQuery={searchQuery}
              onSeverityFilterChange={setSeverityFilter}
              onSearchQueryChange={setSearchQuery}
              onSelectIncident={setSelectedIncidentKey}
              onInspectGraph={handleInspectGraph}
              onCompareVendors={handleOpenSimulator}
              onRecalculateIncident={(key) => void handleRecalculateIncident(key)}
              recalculatingKey={recalculatingKey}
              onSeedDemo={() => void handleSeedDemo()}
              mutatingDemo={mutatingDemo}
              loading={loading}
            />
          </>
        ) : activeTab === 'graph' ? (
          <BlastRadiusGraph
            incidents={incidents}
            selectedIncidentKey={selectedIncidentKey}
            onSelectIncidentKey={setSelectedIncidentKey}
            selectedNode={selectedNode}
            onSelectNode={setSelectedNode}
            onOpenSimulator={handleOpenSimulator}
            onMitigationSuccess={() => void loadDashboardData()}
            onNotify={(message) => setToastMessage(message)}
          />
        ) : activeTab === 'simulator' ? (
          <WhatIfSimulator
            incidents={incidents}
            selectedIncidentKey={selectedIncidentKey}
            initialPartHint={simulatorPartHint}
            onSelectIncidentKey={setSelectedIncidentKey}
            onMitigationSuccess={() => void loadDashboardData()}
            onNotify={(message) => setToastMessage(message)}
          />
        ) : (
          <AuditHealthTab
            initialHealth={health}
            onDataMutated={loadDashboardData}
            onNotify={(message) => setToastMessage(message)}
          />
        )}
      </main>

      <CommandPalette
        open={paletteOpen}
        items={paletteItems}
        onClose={() => setPaletteOpen(false)}
        onSelectItem={handlePaletteSelect}
      />
    </div>
  );
}
