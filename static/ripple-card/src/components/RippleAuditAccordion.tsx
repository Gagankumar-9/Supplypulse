import { useState } from 'react';
import type { MitigationAuditLog } from '../types/rippleCard';

export interface RippleAuditAccordionProps {
  readonly auditLogs: ReadonlyArray<MitigationAuditLog>;
}

const FRIENDLY_ACTIONS: Readonly<Record<string, string>> = {
  CREATE_WAR_ROOM_PAGE: 'Confluence War-Room Created',
  CREATE_RECOVERY_TASKS: 'Jira Recovery Tasks Created',
  COMPUTE_BLAST_RADIUS: 'Blast Radius Computed',
  ANALYZE_BLAST_RADIUS: 'Rovo Blast Analysis Run',
  ASYNC_RECALCULATION: 'Background Event Processed',
};

function friendlyAction(actionName: string): string {
  return (
    FRIENDLY_ACTIONS[actionName] ??
    actionName
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ')
  );
}

export function RippleAuditAccordion({ auditLogs }: RippleAuditAccordionProps) {
  const [expanded, setExpanded] = useState<boolean>(false);

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '4px' }} aria-label="Activity log">
      <button
        type="button"
        className="rc-disclosure-btn"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span>Activity log ({auditLogs.length})</span>
        <span>{expanded ? 'Hide' : 'Show'}</span>
      </button>

      {expanded ? (
        auditLogs.length === 0 ? (
          <div style={{ fontSize: '11.5px', color: 'var(--rc-text-subtle)', padding: '4px 0' }}>
            No activity recorded for this issue yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {auditLogs.map((entry, idx) => (
              <div key={`${entry.actionName}:${entry.createdAt}:${idx}`} className="rc-audit-row">
                <div className="rc-audit-left">
                  <span
                    className="rc-audit-dot"
                    style={{
                      backgroundColor: entry.status === 'SUCCESS' ? '#059669' : '#DC2626',
                    }}
                    aria-hidden="true"
                  />
                  <div>
                    <div style={{ fontWeight: 600 }}>{friendlyAction(entry.actionName)}</div>
                    <div
                      className="rc-mono"
                      style={{ color: 'var(--rc-text-subtle)', fontSize: '10.5px' }}
                    >
                      {entry.source} · {entry.createdAt}
                    </div>
                  </div>
                </div>
                <span
                  className={`rc-lozenge ${
                    entry.status === 'SUCCESS' ? 'rc-lozenge-success' : 'rc-lozenge-CRITICAL'
                  }`}
                >
                  {entry.status}
                </span>
              </div>
            ))}
          </div>
        )
      ) : null}
    </section>
  );
}
