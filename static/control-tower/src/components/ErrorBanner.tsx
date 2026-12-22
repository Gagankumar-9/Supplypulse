import type { ResolverFailure } from '../types/controlTower';

export interface ErrorBannerProps {
  readonly failure: ResolverFailure | null;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}

export function ErrorBanner({ failure, onRetry, onDismiss }: ErrorBannerProps) {
  if (!failure) {
    return null;
  }

  return (
    <div className="sp-banner" role="alert">
      <div className="sp-banner-body">
        <span className="sp-banner-title">
          [{failure.error.code}] {failure.error.message}
        </span>
        <span className="sp-banner-meta sp-mono">
          Handler: {failure.meta.handler} · Correlation ID: {failure.meta.correlationId}
        </span>
      </div>

      <div className="sp-actions-group">
        <button type="button" className="sp-btn sp-btn-sm" onClick={onRetry}>
          Retry
        </button>
        <button type="button" className="sp-btn sp-btn-sm" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

export interface FeedbackToastProps {
  readonly message: string | null;
  readonly onDismiss: () => void;
}

export function FeedbackToast({ message, onDismiss }: FeedbackToastProps) {
  if (!message) {
    return null;
  }

  return (
    <div className="sp-toast" role="status">
      <span>{message}</span>
      <button type="button" className="sp-btn sp-btn-sm" onClick={onDismiss}>
        Close
      </button>
    </div>
  );
}
