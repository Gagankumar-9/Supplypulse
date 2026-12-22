import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  runWhatIfSimulationBridge,
  triggerCreateRecoveryTasks,
} from '../api/bridgeClient';
import type {
  CreateRecoveryTasksResult,
  IncidentSummaryRow,
  ResolverFailure,
  WhatIfExecutiveReport,
  WhatIfScenarioInput,
} from '../types/controlTower';
import { formatCompactUsd, formatUnits, formatUsd } from '../utils/dashboardModel';
import {
  HEATMAP_DELAY_HORIZONS,
  buildRoiChartModel,
  buildSeverityHeatmap,
  clampSimulatorOverrides,
  getVerdictMeta,
} from '../utils/simulatorModel';

export interface WhatIfSimulatorProps {
  readonly incidents: ReadonlyArray<IncidentSummaryRow>;
  readonly selectedIncidentKey: string | null;
  readonly initialPartHint: string | null;
  readonly onSelectIncidentKey: (incidentKey: string) => void;
  readonly onMitigationSuccess: () => void;
  readonly onNotify: (message: string, tone?: 'success' | 'info') => void;
}

const SLIDER_MAX_DAYS = 21;

const BAR_SOLID_COLORS: Readonly<Record<string, string>> = {
  baseline: '#DC2626',
  mitigated: '#D97706',
  cost: '#7C3AED',
};

export function WhatIfSimulator({
  incidents,
  selectedIncidentKey,
  initialPartHint,
  onSelectIncidentKey,
  onMitigationSuccess,
  onNotify,
}: WhatIfSimulatorProps) {
  const activeIncidentKey =
    selectedIncidentKey ?? incidents[0]?.incidentKey ?? null;
  const activeIncidentSummary = useMemo(
    () => incidents.find((item) => item.incidentKey === activeIncidentKey) ?? null,
    [incidents, activeIncidentKey],
  );

  const [selectedPartNumber, setSelectedPartNumber] = useState<string>('');
  const [delayDays, setDelayDays] = useState<number>(
    activeIncidentSummary?.maxDelayDays ?? 11,
  );
  const [useExpeditedFreight, setUseExpeditedFreight] = useState<boolean>(true);
  const [selectedVendorKey, setSelectedVendorKey] = useState<string | null>(null);
  const [customFreightRaw, setCustomFreightRaw] = useState<string>('');
  const [customPremiumRaw, setCustomPremiumRaw] = useState<string>('');

  const [report, setReport] = useState<WhatIfExecutiveReport | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [failure, setFailure] = useState<ResolverFailure | null>(null);

  const [confirmTasks, setConfirmTasks] = useState<boolean>(false);
  const [creatingTasks, setCreatingTasks] = useState<boolean>(false);
  const [tasksFailure, setTasksFailure] = useState<ResolverFailure | null>(null);
  const [tasksResult, setTasksResult] = useState<CreateRecoveryTasksResult | null>(null);

  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    setSelectedVendorKey(null);
    setConfirmTasks(false);
    setTasksFailure(null);
    setTasksResult(null);
    setCustomFreightRaw('');
    setCustomPremiumRaw('');

    if (!activeIncidentSummary) {
      setSelectedPartNumber('');
      return;
    }

    setDelayDays(Math.min(365, Math.max(0, activeIncidentSummary.maxDelayDays)));
    if (
      initialPartHint &&
      activeIncidentSummary.partNumbers.includes(initialPartHint)
    ) {
      setSelectedPartNumber(initialPartHint);
    } else {
      setSelectedPartNumber(activeIncidentSummary.partNumbers[0] ?? '');
    }
  }, [activeIncidentKey, activeIncidentSummary, initialPartHint]);

  const overrideValidation = useMemo(
    () =>
      clampSimulatorOverrides({
        delayDays,
        customExpediteCostUsd: customFreightRaw,
        unitPremiumOverrideUsd: customPremiumRaw,
      }),
    [delayDays, customFreightRaw, customPremiumRaw],
  );

  const executeSimulation = useCallback(
    async (incidentKey: string, scenario: WhatIfScenarioInput) => {
      const seqId = requestSeqRef.current + 1;
      requestSeqRef.current = seqId;

      setLoading(true);
      setFailure(null);

      const res = await runWhatIfSimulationBridge(incidentKey, scenario);
      if (seqId !== requestSeqRef.current) {
        return;
      }

      setLoading(false);
      if (!res.ok) {
        setFailure(res);
        return;
      }
      setReport(res.data);
      setSelectedVendorKey((prev) => {
        if (prev && res.data.availableVendors.some((v) => v.vendorKey === prev)) {
          return prev;
        }
        return res.data.activeSimulation.selectedVendor?.vendorKey ?? null;
      });
    },
    [],
  );

  useEffect(() => {
    if (!activeIncidentKey || !overrideValidation.valid) {
      return;
    }

    const timer = window.setTimeout(() => {
      const scenario: WhatIfScenarioInput = {
        delayDaysOverride: overrideValidation.delayDays,
        ...(selectedPartNumber.length > 0 ? { partNumber: selectedPartNumber } : {}),
        ...(selectedVendorKey ? { targetVendorKey: selectedVendorKey } : {}),
        useExpeditedFreight,
        ...(overrideValidation.customExpediteCostUsd !== undefined
          ? { customExpediteCostUsd: overrideValidation.customExpediteCostUsd }
          : {}),
        ...(overrideValidation.unitPremiumOverrideUsd !== undefined
          ? { unitPremiumOverrideUsd: overrideValidation.unitPremiumOverrideUsd }
          : {}),
      };
      void executeSimulation(activeIncidentKey, scenario);
    }, 220);

    return () => window.clearTimeout(timer);
  }, [
    activeIncidentKey,
    overrideValidation,
    selectedPartNumber,
    selectedVendorKey,
    useExpeditedFreight,
    executeSimulation,
  ]);

  const activeSim = report?.activeSimulation ?? null;
  const roiModel = useMemo(
    () => (activeSim ? buildRoiChartModel(activeSim) : null),
    [activeSim],
  );
  const heatmapRows = useMemo(
    () =>
      report
        ? buildSeverityHeatmap({
            baseline: report.baseline,
            activeDelayDays: delayDays,
            horizons: HEATMAP_DELAY_HORIZONS,
          })
        : [],
    [report, delayDays],
  );

  const handleConfirmCreateTasks = async () => {
    if (!activeIncidentKey) {
      return;
    }
    setCreatingTasks(true);
    setTasksFailure(null);

    const res = await triggerCreateRecoveryTasks({
      incidentKey: activeIncidentKey,
      ...(activeSim?.selectedVendor?.vendorKey
        ? { targetVendorKey: activeSim.selectedVendor.vendorKey }
        : {}),
    });

    setCreatingTasks(false);
    setConfirmTasks(false);

    if (!res.ok) {
      setTasksFailure(res);
      return;
    }

    setTasksResult(res.data);
    onNotify(
      `Created ${res.data.createdCount} Jira recovery task(s) for ${activeIncidentKey}.`,
      'success',
    );
    onMitigationSuccess();
  };

  if (incidents.length === 0 || !activeIncidentKey) {
    return (
      <section className="sp-empty-card" aria-label="Vendor savings calculator empty">
        <h2 className="sp-empty-title">No disruption selected</h2>
        <p className="sp-empty-desc">
          Seed the VoltDrive demo in Active Risks to model expedite freight, partial-capacity
          coverage, and net savings across backup vendors.
        </p>
      </section>
    );
  }

  const baselineDays = activeIncidentSummary?.maxDelayDays ?? 11;
  const presetDays = [...new Set([5, baselineDays, 15, 21])].sort((a, b) => a - b);
  const sliderDisplayMax = Math.max(SLIDER_MAX_DAYS, delayDays);
  const verdictMeta = activeSim ? getVerdictMeta(activeSim.verdict) : null;
  const netPrefix = activeSim && activeSim.netSavingsUsd > 0 ? '+' : '';
  const verdictToneClass =
    !activeSim
      ? ''
      : activeSim.netSavingsUsd > 0
        ? 'sp-decision-positive'
        : activeSim.verdict === 'MARGINAL'
          ? 'sp-decision-marginal'
          : 'sp-decision-negative';

  const comparisonCeilingUsd = activeSim
    ? Math.max(
        1,
        activeSim.baselineRevenueAtRiskUsd,
        activeSim.mitigatedRevenueAtRiskUsd + activeSim.totalMitigationCostUsd,
      )
    : 1;
  const residualWidthPct = activeSim
    ? Math.round((activeSim.mitigatedRevenueAtRiskUsd / comparisonCeilingUsd) * 100)
    : 0;
  const switchCostWidthPct = activeSim
    ? Math.round((activeSim.totalMitigationCostUsd / comparisonCeilingUsd) * 100)
    : 0;

  return (
    <section className="sp-section-stack" aria-label="Vendor savings financial calculator">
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
        </div>
      ) : null}

      {/* Main 2-Column Stripe / Ramp Financial Calculator */}
      <div className="sp-sim-grid">
        {/* Left Panel (~380px): Scenario Builder Card */}
        <div className="sp-panel-card">
          <div className="sp-panel-head">
            <h2 className="sp-panel-title">Scenario Builder</h2>
            {loading ? <span className="sp-summary-sub">Calculating...</span> : null}
          </div>

          <label className="sp-field-group">
            Disruption Ticket
            <select
              className="sp-select sp-mono"
              value={activeIncidentKey}
              onChange={(e) => onSelectIncidentKey(e.target.value)}
            >
              {incidents.map((row) => (
                <option key={row.incidentKey} value={row.incidentKey}>
                  {row.incidentKey} · {row.highestSeverity} ({formatCompactUsd(row.totalRevenueAtRiskUsd)})
                </option>
              ))}
            </select>
          </label>

          {activeIncidentSummary && activeIncidentSummary.partNumbers.length > 0 ? (
            <label className="sp-field-group">
              Impacted Component
              <select
                className="sp-select sp-mono"
                value={selectedPartNumber}
                onChange={(e) => {
                  setSelectedVendorKey(null);
                  setSelectedPartNumber(e.target.value);
                }}
              >
                {activeIncidentSummary.partNumbers.map((part) => (
                  <option key={part} value={part}>
                    {part}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          {/* Interactive Delay Slider Card */}
          <div className="sp-slider-card">
            <div className="sp-slider-head">
              <span className="sp-kpi-label">Simulated Delay</span>
              <span className="sp-day-pill sp-tabular">
                {delayDays} {delayDays === 1 ? 'day' : 'days'}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={sliderDisplayMax}
              step={1}
              value={delayDays}
              aria-label="Simulated delay days"
              className="sp-range"
              onChange={(e) => setDelayDays(Number(e.target.value))}
            />

            <div className="sp-slider-presets">
              <div className="sp-preset-chips">
                {presetDays.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`sp-preset-chip sp-tabular ${
                      delayDays === preset ? 'sp-preset-chip-active' : ''
                    }`}
                    onClick={() => setDelayDays(preset)}
                  >
                    {preset}d{preset === baselineDays ? ' Base' : ''}
                  </button>
                ))}
              </div>
              <span className="sp-summary-sub sp-tabular">Baseline: {baselineDays}d</span>
            </div>
          </div>

          {/* Shipping Speed Segmented Control */}
          <div className="sp-field-group">
            <span>Shipping Speed</span>
            <div className="sp-segmented" style={{ width: '100%' }} role="group" aria-label="Shipping speed">
              <button
                type="button"
                className={`sp-seg-btn ${useExpeditedFreight ? 'sp-seg-btn-active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setUseExpeditedFreight(true)}
              >
                Expedited Air Freight
              </button>
              <button
                type="button"
                className={`sp-seg-btn ${!useExpeditedFreight ? 'sp-seg-btn-active' : ''}`}
                style={{ flex: 1 }}
                onClick={() => setUseExpeditedFreight(false)}
              >
                Standard Freight
              </button>
            </div>
          </div>

          {/* Ranked Backup Vendor Cards with Visual Capacity Bars */}
          <div className="sp-field-group">
            <span>Ranked Backup Vendors</span>
            {!report || report.rankedVendorOptions.length === 0 ? (
              <div className="sp-summary-sub">
                No qualified backup vendors mapped for {selectedPartNumber || activeIncidentKey}.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {report.rankedVendorOptions.map((option, rankIdx) => {
                  const vendor = option.selectedVendor;
                  if (!vendor) return null;
                  const isSelected = vendor.vendorKey === activeSim?.selectedVendor?.vendorKey;
                  const isBestRoi = rankIdx === 0 && option.netSavingsUsd > 0;
                  const lead = useExpeditedFreight
                    ? vendor.expeditedLeadTimeDays
                    : vendor.leadTimeDays;
                  const isFullCapacity = option.capacityCoveragePercent >= 100;
                  const savingsPrefix = option.netSavingsUsd >= 0 ? '+' : '';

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
                          <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--sp-text)' }}>
                            {vendor.vendorName}
                          </span>
                          {isBestRoi ? (
                            <span className="sp-lozenge sp-lozenge-success">Best ROI</span>
                          ) : null}
                        </div>

                        <strong
                          className="sp-tabular"
                          style={{
                            fontSize: '13px',
                            whiteSpace: 'nowrap',
                            color:
                              option.netSavingsUsd >= 0
                                ? 'var(--sp-low-text, var(--sp-low))'
                                : 'var(--sp-critical)',
                          }}
                        >
                          {savingsPrefix}
                          {formatCompactUsd(option.netSavingsUsd)}
                        </strong>
                      </div>

                      <div className="sp-summary-sub sp-tabular" style={{ paddingLeft: '22px' }}>
                        {lead}d {useExpeditedFreight ? 'expedite' : 'standard'} ·{' '}
                        {vendor.qualificationStatus}
                      </div>

                      <div className="sp-capacity-mini-row" style={{ paddingLeft: '22px' }}>
                        <div className="sp-capacity-mini-track" aria-hidden="true">
                          <span
                            className="sp-capacity-mini-fill"
                            style={{
                              width: `${option.capacityCoveragePercent}%`,
                              backgroundColor: isFullCapacity ? '#059669' : '#D97706',
                            }}
                          />
                        </div>
                        <span className="sp-capacity-mini-label sp-tabular">
                          {isFullCapacity
                            ? '100% coverage'
                            : `${option.capacityCoveragePercent}% partial`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <details className="sp-details">
            <summary>Custom Freight &amp; Unit Cost Overrides</summary>
            <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label className="sp-field-group">
                Custom expedite freight ($)
                <input
                  type="text"
                  inputMode="numeric"
                  className="sp-input"
                  placeholder="Catalog default"
                  value={customFreightRaw}
                  onChange={(e) => setCustomFreightRaw(e.target.value)}
                />
              </label>

              <label className="sp-field-group">
                Unit price premium ($/unit)
                <input
                  type="text"
                  inputMode="numeric"
                  className="sp-input"
                  placeholder="Catalog default"
                  value={customPremiumRaw}
                  onChange={(e) => setCustomPremiumRaw(e.target.value)}
                />
              </label>

              {!overrideValidation.valid && overrideValidation.error ? (
                <div style={{ color: 'var(--sp-critical)', fontSize: '12px' }}>
                  {overrideValidation.error}
                </div>
              ) : null}
            </div>
          </details>
        </div>

        {/* Right Panel (Fluid): Executive Recommendation & Visual ROI Breakdown */}
        <div className="sp-panel-card">
          {!activeSim || !roiModel || !verdictMeta ? (
            <div className="sp-skeleton" style={{ width: '100%', height: '360px' }} />
          ) : (
            <>
              {/* Decision Banner Card + Visual Before-vs-After Bar */}
              <div className={`sp-decision-banner ${verdictToneClass}`}>
                <div className="sp-decision-top">
                  <div>
                    <span className="sp-decision-eyebrow">{verdictMeta.label}</span>
                    <h2 className="sp-decision-headline sp-tabular">
                      Net Savings: {netPrefix}
                      {formatUsd(activeSim.netSavingsUsd)}
                      {activeSim.selectedVendor ? ` with ${activeSim.selectedVendor.vendorName}` : ''}
                    </h2>
                    <p className="sp-decision-sub sp-tabular">
                      {activeSim.selectedVendor
                        ? `Cuts delay by ${activeSim.daysSaved} ${
                            activeSim.daysSaved === 1 ? 'day' : 'days'
                          }${
                            activeSim.breakEvenDelayDays !== null
                              ? ` and pays for itself after ${activeSim.breakEvenDelayDays} delay days.`
                              : '.'
                          }`
                        : activeSim.rationale}
                    </p>
                  </div>
                </div>

                {/* Before vs After Horizontal Visual Comparison */}
                <div className="sp-compare-bars">
                  <div className="sp-compare-row">
                    <div className="sp-compare-label-row sp-tabular">
                      <span>Do Nothing (Baseline Risk)</span>
                      <strong>{formatUsd(activeSim.baselineRevenueAtRiskUsd)}</strong>
                    </div>
                    <div className="sp-compare-track">
                      <span
                        className="sp-compare-seg"
                        style={{
                          width: `${Math.round(
                            (activeSim.baselineRevenueAtRiskUsd / comparisonCeilingUsd) * 100,
                          )}%`,
                          backgroundColor: '#DC2626',
                        }}
                      />
                    </div>
                  </div>

                  <div className="sp-compare-row">
                    <div className="sp-compare-label-row sp-tabular">
                      <span>With Backup Vendor (Residual Risk + Switch Cost)</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        <strong>
                          {formatUsd(
                            activeSim.mitigatedRevenueAtRiskUsd + activeSim.totalMitigationCostUsd,
                          )}
                        </strong>
                        {activeSim.netSavingsUsd > 0 ? (
                          <span className="sp-lozenge sp-lozenge-success">
                            +{formatCompactUsd(activeSim.netSavingsUsd)} Saved
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className="sp-compare-track">
                      {residualWidthPct > 0 ? (
                        <span
                          className="sp-compare-seg"
                          style={{ width: `${residualWidthPct}%`, backgroundColor: '#D97706' }}
                          title={`Residual risk: ${formatUsd(activeSim.mitigatedRevenueAtRiskUsd)}`}
                        />
                      ) : null}
                      {switchCostWidthPct > 0 ? (
                        <span
                          className="sp-compare-seg"
                          style={{ width: `${switchCostWidthPct}%`, backgroundColor: '#7C3AED' }}
                          title={`Switch cost: ${formatUsd(activeSim.totalMitigationCostUsd)}`}
                        />
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 Clean KPI Tiles */}
              <div className="sp-inline-stats-4">
                <div className="sp-inline-stat-tile">
                  <span className="sp-kpi-label">Downtime Avoided</span>
                  <strong className="sp-tabular" style={{ fontSize: '16px', color: 'var(--sp-low-text, var(--sp-low))' }}>
                    {formatUsd(activeSim.avoidedDowntimeUsd)}
                  </strong>
                </div>
                <div className="sp-inline-stat-tile">
                  <span className="sp-kpi-label">Total Switch Cost</span>
                  <strong className="sp-tabular" style={{ fontSize: '16px' }}>
                    {formatUsd(activeSim.totalMitigationCostUsd)}
                  </strong>
                </div>
                <div className="sp-inline-stat-tile">
                  <span className="sp-kpi-label">Return on Investment</span>
                  <strong className="sp-tabular" style={{ fontSize: '16px' }}>
                    {activeSim.roiPercent}%
                  </strong>
                </div>
                <div className="sp-inline-stat-tile">
                  <span className="sp-kpi-label">Factory Units Saved</span>
                  <strong className="sp-tabular" style={{ fontSize: '16px' }}>
                    {formatUnits(activeSim.unitsSaved)} units
                  </strong>
                </div>
              </div>

              {/* Polished Pure SVG Financial Bar Chart */}
              <div className="sp-chart-box">
                <div className="sp-chart-head">
                  <strong>Financial Breakdown (USD)</strong>
                  <span className="sp-summary-sub sp-tabular">{roiModel.breakEvenLabel}</span>
                </div>

                <svg
                  viewBox="0 0 600 220"
                  style={{ width: '100%', height: 'auto', display: 'block' }}
                  role="img"
                  aria-label={`Financial ROI bar chart for ${activeIncidentKey}`}
                >
                  {[0.25, 0.5, 0.75, 1].map((fraction) => {
                    const y = Math.round(166 - fraction * 124);
                    return (
                      <line
                        key={fraction}
                        x1="24"
                        y1={y}
                        x2="576"
                        y2={y}
                        stroke="var(--sp-border-subtle)"
                        strokeWidth="1"
                      />
                    );
                  })}

                  <line
                    x1="24"
                    y1="166"
                    x2="576"
                    y2="166"
                    stroke="var(--sp-border-bold)"
                    strokeWidth="1"
                  />

                  {roiModel.bars.map((bar, idx) => {
                    const colCenter = 96 + idx * 136;
                    const barWidth = 68;
                    const barX = colCenter - barWidth / 2;
                    const maxBarHeight = bar.isNegative ? 26 : 124;
                    const barHeight = Math.max(
                      bar.amountUsd === 0 ? 2 : 6,
                      Math.round((bar.normalizedHeightPct / 100) * maxBarHeight),
                    );
                    const barY = bar.isNegative ? 166 : 166 - barHeight;
                    const valueY = bar.isNegative ? barY + barHeight + 14 : barY - 7;
                    const solidColor =
                      BAR_SOLID_COLORS[bar.id] ?? (bar.isNegative ? '#DC2626' : '#059669');

                    return (
                      <g key={bar.id}>
                        <rect
                          x={barX}
                          y={barY}
                          width={barWidth}
                          height={barHeight}
                          rx="6"
                          fill={solidColor}
                        />
                        <text
                          x={colCenter}
                          y={valueY}
                          textAnchor="middle"
                          fontSize="11.5"
                          fontWeight="700"
                          fill="var(--sp-text)"
                          className="sp-tabular"
                        >
                          {bar.isNegative ? '-' : ''}
                          {formatCompactUsd(Math.abs(bar.amountUsd))}
                        </text>
                        <text
                          x={colCenter}
                          y="198"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="600"
                          fill="var(--sp-text-subtle)"
                        >
                          {bar.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>

              {/* 2-Step Action Footer */}
              {activeSim.selectedVendor ? (
                <div className="sp-sim-footer">
                  {tasksFailure ? (
                    <div className="sp-banner" style={{ width: '100%' }} role="alert">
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
                      className="sp-btn sp-btn-primary"
                      disabled={creatingTasks}
                      onClick={() => {
                        setTasksFailure(null);
                        setConfirmTasks(true);
                      }}
                    >
                      {creatingTasks
                        ? 'Creating recovery tasks...'
                        : `Prepare Recovery Tasks with ${activeSim.selectedVendor.vendorName}`}
                    </button>
                  ) : (
                    <div className="sp-confirm-box" style={{ width: '100%' }}>
                      <span>
                        Confirm creating Jira recovery subtasks for {activeIncidentKey} targeting{' '}
                        {activeSim.selectedVendor.vendorKey}?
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
                    <div className="sp-toast" style={{ width: '100%' }}>
                      <span>
                        Created {tasksResult.createdCount} Jira recovery task(s) in{' '}
                        {tasksResult.projectKey}:{' '}
                        {tasksResult.createdTasks.map((t) => t.issueKey).join(', ')}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/* Bottom Full-Width Card: Delay Risk Forecast Heatmap */}
      <div className="sp-panel-card">
        <div className="sp-panel-head">
          <div>
            <h2 className="sp-panel-title">How Delay Length Escalates Factory Risk</h2>
            <p className="sp-summary-sub" style={{ margin: '2px 0 0' }}>
              Click any forecast block below to jump the simulator slider to that delay.
            </p>
          </div>
          <span className="sp-lozenge sp-lozenge-MEDIUM sp-tabular">Active: {delayDays}d</span>
        </div>

        {heatmapRows.length === 0 ? (
          <div className="sp-summary-sub">No impacted downstream epics to forecast.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="sp-heatmap-table" aria-label="Delay risk forecast matrix">
              <thead>
                <tr>
                  <th>Factory Epic</th>
                  {HEATMAP_DELAY_HORIZONS.map((horizon) => (
                    <th key={horizon} className="sp-tabular">
                      {horizon}d
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmapRows.map((row) => (
                  <tr key={row.epicKey}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <strong className="sp-mono">{row.epicKey}</strong>
                      <div className="sp-summary-sub sp-tabular">
                        {formatUsd(row.dailyRevenueRateUsd)}/day
                      </div>
                    </td>

                    {row.cells.map((cell) => (
                      <td key={`${row.epicKey}:${cell.delayDays}`}>
                        <button
                          type="button"
                          className={`sp-heatmap-cell-btn sp-heatmap-${cell.severity} ${
                            cell.isCurrentDelay ? 'sp-heatmap-cell-active' : ''
                          }`}
                          onClick={() => setDelayDays(cell.delayDays)}
                          aria-label={`${row.epicKey} at ${cell.delayDays} days: ${formatCompactUsd(cell.estimatedRevenueAtRiskUsd)}`}
                        >
                          <span className="sp-tabular">
                            {formatCompactUsd(cell.estimatedRevenueAtRiskUsd)}
                          </span>
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
