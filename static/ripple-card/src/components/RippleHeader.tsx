import type { IssueRippleRole, Severity } from '../types/rippleCard';

export interface RippleHeaderProps {
  readonly issueKey: string;
  readonly role: IssueRippleRole;
  readonly roleBadgeLabel: string;
  readonly highestSeverity: Severity | null;
  readonly loading: boolean;
  readonly onRefresh: () => void;
}

const NATIVE_ROLE_TITLES: Readonly<Record<IssueRippleRole, string>> = {
  INCIDENT: 'Supplier Delay Incident',
  EPIC: 'Stalled Factory Epic',
  SUPPLIER: 'Supplier Node',
  UNMAPPED: 'No Supply Risk Mapped',
};

function renderRoleIcon(role: IssueRippleRole) {
  switch (role) {
    case 'INCIDENT':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M8 2.3L14.2 13H1.8L8 2.3Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M8 6.4V9.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="8" cy="11.2" r="0.8" fill="currentColor" />
        </svg>
      );
    case 'EPIC':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M2.5 13.2V6.8L6.5 9V6.8L10.5 9V3.5H13.5V13.2H2.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'SUPPLIER':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M2.2 5.4L8 2.2L13.8 5.4V10.6L8 13.8L2.2 10.6V5.4Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M2.2 5.4L8 8.6L13.8 5.4" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'UNMAPPED':
      return (
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M8 1.8L13.2 4V7.8C13.2 11 10.9 13.4 8 14.3C5.1 13.4 2.8 11 2.8 7.8V4L8 1.8Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M5.7 8.1L7.3 9.7L10.5 6.3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export function RippleHeader({
  issueKey,
  role,
  roleBadgeLabel,
  highestSeverity,
  loading,
  onRefresh,
}: RippleHeaderProps) {
  const displayTitle = NATIVE_ROLE_TITLES[role] ?? roleBadgeLabel;
  const iconToneClass = highestSeverity ? `rc-role-icon-${highestSeverity}` : '';

  return (
    <header className="rc-header-row">
      <div className="rc-header-left">
        <span className={`rc-role-icon ${iconToneClass}`} aria-hidden="true">
          {renderRoleIcon(role)}
        </span>

        <div className="rc-header-meta">
          <div className="rc-header-badges">
            {highestSeverity ? (
              <span className={`rc-lozenge rc-lozenge-${highestSeverity}`}>
                {highestSeverity}
              </span>
            ) : null}
            <span className="rc-issue-key rc-mono">{issueKey}</span>
          </div>
          <span className="rc-role-title">{displayTitle}</span>
        </div>
      </div>

      <button
        type="button"
        className="rc-icon-btn"
        aria-label="Refresh issue blast radius"
        title="Refresh"
        disabled={loading}
        onClick={onRefresh}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M13.5 8A5.5 5.5 0 1 1 11.9 4.1M13.5 2.5V5.5H10.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </header>
  );
}
