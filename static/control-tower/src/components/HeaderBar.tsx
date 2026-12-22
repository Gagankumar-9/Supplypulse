import { useEffect, useState } from 'react';
import type { ColorMode } from '../api/bridgeClient';
import type { ControlTowerTab, SystemHealthStatus } from '../types/controlTower';

export interface HeaderBarProps {
  readonly activeTab: ControlTowerTab;
  readonly onSelectTab: (tab: ControlTowerTab) => void;
  readonly onNavigateOperations: () => void;
  readonly healthStatus: SystemHealthStatus;
  readonly activeIncidentCount: number;
  readonly dlqDepth: number;
  readonly isPreviewMode: boolean;
  readonly colorMode: ColorMode;
  readonly onToggleColorMode: () => void;
  readonly loading: boolean;
  readonly mutatingDemo: boolean;
  readonly isSeeded: boolean;
  readonly onRefresh: () => void;
  readonly onOpenCommandPalette: () => void;
  readonly onSeedDemo: () => void;
  readonly onResetDemo: () => void;
}

const WORKFLOW_STEPS: ReadonlyArray<{
  readonly id: ControlTowerTab;
  readonly stepNumber: number;
  readonly label: string;
  readonly contextSubtitle: string;
}> = [
  {
    id: 'overview',
    stepNumber: 1,
    label: 'Active Risks',
    contextSubtitle:
      'See which supplier delays are stalling EV production lines and how much revenue is burning per day.',
  },
  {
    id: 'graph',
    stepNumber: 2,
    label: 'Blast-Radius Map',
    contextSubtitle:
      'Trace how a delayed supplier cascades through missing parts, Confluence BOM specs, and stalled Jira factory epics.',
  },
  {
    id: 'simulator',
    stepNumber: 3,
    label: 'Vendor Savings',
    contextSubtitle:
      'Adjust delay length, switch freight speed, and compare backup vendors by daily capacity and net expedite ROI.',
  },
  {
    id: 'audit',
    stepNumber: 4,
    label: 'Recovery & Health',
    contextSubtitle:
      'Monitor graph resilience, safely replay failed background syncs, export audit logs, and inspect Rovo & MCP tools.',
  },
];

export function HeaderBar({
  activeTab,
  onSelectTab,
  onNavigateOperations,
  healthStatus,
  activeIncidentCount,
  dlqDepth,
  isPreviewMode,
  colorMode,
  onToggleColorMode,
  loading,
  mutatingDemo,
  isSeeded,
  onRefresh,
  onOpenCommandPalette,
  onSeedDemo,
  onResetDemo,
}: HeaderBarProps) {
  const [confirmReset, setConfirmReset] = useState<boolean>(false);

  useEffect(() => {
    if (!isSeeded) {
      setConfirmReset(false);
    }
  }, [isSeeded]);

  const activeStep =
    WORKFLOW_STEPS.find((step) => step.id === activeTab) ?? WORKFLOW_STEPS[0];

  const statusTone =
    dlqDepth > 0
      ? 'DEGRADED'
      : healthStatus === 'HEALTHY'
        ? 'HEALTHY'
        : healthStatus;

  const statusText =
    dlqDepth > 0
      ? `${dlqDepth} ${dlqDepth === 1 ? 'Sync Retry Needed' : 'Sync Retries Needed'}`
      : healthStatus === 'HEALTHY'
        ? 'Systems Healthy'
        : healthStatus === 'DEGRADED'
          ? 'Backup Mode Active'
          : 'Action Required';

  return (
    <header className="sp-header-shell">
      <div className="sp-header-inner">
        {/* Top Utility Row */}
        <div className="sp-header-utility">
          <div className="sp-brand-group">
            <span className="sp-logo-badge" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 8H5.2L6.8 3.5L9.4 12.5L11 8H13.5"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="sp-brand-name">SupplyPulse</span>
            <span className="sp-brand-divider" aria-hidden="true" />
            <span className="sp-workspace-subtitle">VoltDrive EV Operations</span>
          </div>

          <div className="sp-header-actions">
            <button
              type="button"
              className="sp-search-pill"
              onClick={onOpenCommandPalette}
              aria-label="Open command search"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
                <path d="M10.7 10.7L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <span>Search incidents or parts...</span>
              <kbd className="sp-kbd">⌘K</kbd>
            </button>

            <button
              type="button"
              className={`sp-status-pill sp-status-pill-${statusTone}`}
              onClick={onNavigateOperations}
              title="Open Recovery & Health console"
            >
              <span className={`sp-dot-static sp-dot-${statusTone}`} aria-hidden="true" />
              <span>{statusText}</span>
            </button>

            {!isSeeded ? (
              <button
                type="button"
                className="sp-btn sp-btn-sm sp-btn-primary"
                onClick={onSeedDemo}
                disabled={mutatingDemo}
              >
                {mutatingDemo ? 'Seeding...' : 'Seed VoltDrive Demo'}
              </button>
            ) : !confirmReset ? (
              <button
                type="button"
                className="sp-btn sp-btn-sm"
                onClick={() => setConfirmReset(true)}
                disabled={mutatingDemo}
              >
                Reset Demo
              </button>
            ) : (
              <div className="sp-confirm-inline">
                <button
                  type="button"
                  className="sp-btn sp-btn-sm sp-btn-danger"
                  disabled={mutatingDemo}
                  onClick={() => {
                    setConfirmReset(false);
                    onResetDemo();
                  }}
                >
                  {mutatingDemo ? 'Resetting...' : 'Confirm Reset'}
                </button>
                <button
                  type="button"
                  className="sp-btn sp-btn-sm"
                  onClick={() => setConfirmReset(false)}
                  disabled={mutatingDemo}
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              className="sp-icon-btn"
              onClick={onRefresh}
              disabled={loading || mutatingDemo}
              aria-label="Refresh dashboard data"
              title="Refresh data"
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.2H10.8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {isPreviewMode ? (
              <button
                type="button"
                className="sp-icon-btn sp-theme-toggle"
                onClick={onToggleColorMode}
                aria-label="Toggle light or dark theme"
                title={colorMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {colorMode === 'dark' ? (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.5" />
                    <path
                      d="M8 1.5V3M8 13V14.5M1.5 8H3M13 8H14.5M3.4 3.4L4.5 4.5M11.5 11.5L12.6 12.6M12.6 3.4L11.5 4.5M4.5 11.5L3.4 12.6"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M13.3 9.9A5.5 5.5 0 0 1 6.1 2.7 5.5 5.5 0 1 0 13.3 9.9Z"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
                <span>{colorMode === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Bottom Workflow Stepper Row */}
        <nav className="sp-stepper-row" aria-label="SupplyPulse Workflow Steps">
          {WORKFLOW_STEPS.map((step, idx) => {
            const isActive = activeTab === step.id;
            const showIncidentCount = step.id === 'overview' && activeIncidentCount > 0;
            const showDlqCount = step.id === 'audit' && dlqDepth > 0;

            return (
              <div key={step.id} className="sp-stepper-item-wrap">
                {idx > 0 ? (
                  <span className="sp-step-chevron" aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                      <path
                        d="M6 3.5L10.5 8L6 12.5"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                ) : null}

                <button
                  type="button"
                  className={`sp-step-tab ${isActive ? 'sp-step-tab-active' : ''}`}
                  onClick={() => onSelectTab(step.id)}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <span className="sp-step-num sp-tabular">{step.stepNumber}</span>
                  <span className="sp-step-label">{step.label}</span>
                  {showIncidentCount ? (
                    <span className="sp-step-pill sp-tabular">{activeIncidentCount}</span>
                  ) : null}
                  {showDlqCount ? (
                    <span className="sp-step-pill sp-step-pill-warn sp-tabular">
                      {dlqDepth}
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}
        </nav>
      </div>

      {/* 1-Line Contextual Story Subtitle */}
      {activeStep ? (
        <div className="sp-context-bar">
          <div className="sp-context-inner">
            <span className="sp-context-step-tag sp-tabular">
              Step {activeStep.stepNumber} of 4 · {activeStep.label}
            </span>
            <span className="sp-context-text">{activeStep.contextSubtitle}</span>
          </div>
        </div>
      ) : null}
    </header>
  );
}
