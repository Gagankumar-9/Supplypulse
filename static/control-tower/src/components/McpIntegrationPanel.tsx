import { useState } from 'react';
import type { McpIntegrationInfo } from '../types/controlTower';
import { assertConfigSnippetSecretFree } from '../utils/operationsModel';

export interface McpIntegrationPanelProps {
  readonly mcpInfo: McpIntegrationInfo | null;
  readonly loading: boolean;
}

export function McpIntegrationPanel({
  mcpInfo,
  loading,
}: McpIntegrationPanelProps) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  if (loading && !mcpInfo) {
    return (
      <div className="sp-section-stack">
        <div className="sp-skeleton" style={{ height: '72px', width: '100%' }} />
        <div className="sp-skeleton" style={{ height: '180px', width: '100%' }} />
      </div>
    );
  }

  if (!mcpInfo) {
    return (
      <section className="sp-panel-card" aria-label="Rovo and MCP integration">
        <div className="sp-summary-sub">MCP integration metadata unavailable.</div>
      </section>
    );
  }

  const snippetSafe = assertConfigSnippetSecretFree(mcpInfo.clientConfigSnippet);

  const handleCopySnippet = async () => {
    if (!snippetSafe) {
      setCopyFeedback('Blocked copy: configuration snippet failed secret validation.');
      return;
    }

    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(mcpInfo.clientConfigSnippet);
        setCopyFeedback('Copied secret-free MCP client JSON configuration.');
        return;
      } catch {
        setCopyFeedback('Clipboard unavailable — expand Client Setup JSON below to copy manually.');
        return;
      }
    }

    setCopyFeedback('Expand Client Setup JSON below to copy manually.');
  };

  return (
    <section className="sp-panel-card" aria-label="Rovo and MCP AI integrations">
      {/* Intro Banner Card */}
      <div className="sp-mcp-intro">
        <div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <h3 className="sp-panel-title">
              Atlassian Rovo &amp; MCP Server (<span className="sp-mono">{mcpInfo.server.serverKey}</span>)
            </h3>
            <span className="sp-lozenge sp-lozenge-MEDIUM">api.asUser() OAuth 2.0</span>
          </div>
          <p className="sp-summary-sub" style={{ margin: '4px 0 0' }}>
            Atlassian Rovo Agents and external MCP clients (Claude, Cursor, VS Code Copilot) invoke
            SupplyPulse strictly under your signed-in Jira and Confluence permissions at{' '}
            <span className="sp-mono">{mcpInfo.server.endpointTemplate}</span>.
          </p>
        </div>

        <span className="sp-lozenge sp-tabular">
          {mcpInfo.totalRecentMcpCalls} recent MCP calls
        </span>
      </div>

      {/* 2x2 Elevated White AI Tool Cards */}
      <div className="sp-mcp-grid-2x2">
        {mcpInfo.tools.map((tool) => (
          <article key={tool.toolKey} className="sp-tool-card">
            <div className="sp-tool-card-head">
              <strong style={{ fontSize: '13.5px', color: 'var(--sp-text)' }}>
                {tool.displayName}
              </strong>
              <span
                className={`sp-lozenge ${
                  tool.requiresUserConfirmation ? 'sp-lozenge-HIGH' : 'sp-lozenge-MEDIUM'
                }`}
              >
                {tool.requiresUserConfirmation ? 'WRITE · 2-Step Confirm' : 'READ'}
              </span>
            </div>

            <p className="sp-detail-sentence" style={{ fontSize: '12.5px', margin: 0 }}>
              {tool.description}
            </p>

            <div className="sp-perm-chips">
              {tool.requiredPermissions.map((perm) => (
                <span key={perm} className="sp-perm-chip sp-mono">
                  {perm}
                </span>
              ))}
            </div>

            {tool.examplePrompt ? (
              <div className="sp-prompt-callout">
                <span className="sp-prompt-label">Example prompt</span>
                <span className="sp-prompt-text">&ldquo;{tool.examplePrompt}&rdquo;</span>
              </div>
            ) : null}
          </article>
        ))}
      </div>

      {/* Collapsible Secret-Free Client JSON Configuration */}
      <details className="sp-details">
        <summary style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>Client Setup JSON (Secret-Free)</span>
          <button
            type="button"
            className="sp-btn sp-btn-sm"
            disabled={!snippetSafe}
            onClick={(e) => {
              e.preventDefault();
              void handleCopySnippet();
            }}
          >
            Copy Config
          </button>
        </summary>

        <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {snippetSafe ? (
            <pre className="sp-code-pre">{mcpInfo.clientConfigSnippet}</pre>
          ) : (
            <div className="sp-banner" role="alert">
              <span className="sp-banner-title">
                Configuration snippet suppressed: credential pattern detected.
              </span>
            </div>
          )}

          {copyFeedback ? <span className="sp-summary-sub">{copyFeedback}</span> : null}
        </div>
      </details>

      {/* Compact Recent MCP Calls List */}
      {mcpInfo.recentMcpAuditCalls.length > 0 ? (
        <div className="sp-recent-mcp-box">
          <div className="sp-kpi-label" style={{ marginBottom: '6px' }}>
            Recent MCP Activity
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {mcpInfo.recentMcpAuditCalls.slice(0, 5).map((call, idx) => (
              <div
                key={`${call.actionName}:${call.createdAt}:${idx}`}
                className="sp-recent-mcp-row sp-mono"
              >
                <span>{call.actionName}</span>
                <span>{call.targetAri}</span>
                <span className="sp-lozenge sp-lozenge-success">{call.status}</span>
                <span className="sp-summary-sub">{call.createdAt}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
