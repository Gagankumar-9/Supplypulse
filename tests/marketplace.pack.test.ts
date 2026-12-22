import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MCP_TOOL_CONTRACTS } from '../src/actions/mcpMetadata';
import * as forgeEntrypoints from '../src/index';

const ROOT_DIR = path.resolve(__dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function extractManifestScopes(manifestRaw: string): string[] {
  const scopes: string[] = [];
  let inPermissions = false;
  let inScopes = false;

  for (const line of manifestRaw.split(/\r?\n/)) {
    if (/^permissions:\s*$/.test(line)) {
      inPermissions = true;
      inScopes = false;
      continue;
    }
    if (inPermissions && /^[^\s#]/.test(line)) {
      break;
    }
    if (inPermissions && /^\s{2}scopes:\s*$/.test(line)) {
      inScopes = true;
      continue;
    }
    if (inScopes) {
      if (/^\s{2}[a-zA-Z0-9_-]+:\s*$/.test(line)) {
        break;
      }
      const match = /^\s{4}-\s*([^\s#]+)\s*$/.exec(line);
      if (match?.[1]) {
        scopes.push(match[1]);
      }
    }
  }
  return scopes;
}

function extractManifestEntities(manifestRaw: string): string[] {
  const entities: string[] = [];
  let inEntities = false;

  for (const line of manifestRaw.split(/\r?\n/)) {
    if (/^\s{4}entities:\s*$/.test(line)) {
      inEntities = true;
      continue;
    }
    if (inEntities && /^[^\s#]/.test(line)) {
      break;
    }
    if (inEntities) {
      const match = /^\s{6}-\s*name:\s*([^\s#]+)\s*$/.exec(line);
      if (match?.[1]) {
        entities.push(match[1]);
      }
    }
  }
  return entities;
}

function extractManifestActions(manifestRaw: string): string[] {
  const actions: string[] = [];
  let inActionBlock = false;

  for (const line of manifestRaw.split(/\r?\n/)) {
    if (/^\s{2}action:\s*$/.test(line)) {
      inActionBlock = true;
      continue;
    }
    if (inActionBlock && (/^[^\s#]/.test(line) || /^\s{2}[a-zA-Z0-9:_-]+:\s*$/.test(line))) {
      break;
    }
    if (inActionBlock) {
      const match = /^\s{4}-\s*key:\s*([^\s#]+)\s*$/.exec(line);
      if (match?.[1]) {
        actions.push(match[1]);
      }
    }
  }
  return actions;
}

function extractSection(markdown: string, startHeading: RegExp, endHeading: RegExp): string {
  const startMatch = startHeading.exec(markdown);
  if (!startMatch) {
    return '';
  }
  const tail = markdown.slice(startMatch.index + startMatch[0].length);
  const endMatch = endHeading.exec(tail);
  return endMatch ? tail.slice(0, endMatch.index) : tail;
}

function extractTableFirstColumnCodes(sectionMarkdown: string): string[] {
  const out: string[] = [];
  for (const line of sectionMarkdown.split(/\r?\n/)) {
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line.trim());
    if (match?.[1]) {
      out.push(match[1].trim());
    }
  }
  return out;
}

describe('Atlassian Marketplace & Runs on Atlassian Trust Pack', () => {
  const requiredDocs = [
    'SKILL.md',
    'docs/DEPLOYMENT_RUNBOOK.md',
    'docs/SECURITY_AND_PRIVACY.md',
    'docs/TRUST_ARCHITECTURE.md',
    'docs/MARKETPLACE_LISTING.md',
  ] as const;

  it('contains all required trust, architecture, deployment, listing, and skill documents', () => {
    for (const relPath of requiredDocs) {
      const fullPath = path.join(ROOT_DIR, relPath);
      expect(fs.existsSync(fullPath), `${relPath} must exist`).toBe(true);
      expect(fs.readFileSync(fullPath, 'utf8').trim().length, `${relPath} must not be empty`).toBeGreaterThan(200);
    }
  });

  it('enforces strict zero external egress alignment between manifest.yml and SECURITY_AND_PRIVACY.md', () => {
    const manifestRaw = readRepoFile('manifest.yml');
    const securityDoc = readRepoFile('docs/SECURITY_AND_PRIVACY.md');

    expect(manifestRaw).not.toMatch(/^\s+fetch:/m);
    expect(manifestRaw.match(/https?:\/\/[^\s"'<>]+/gi)).toBeNull();
    expect(securityDoc).toContain('zero external egress');
    expect(securityDoc).toContain('permissions.external.fetch');
    expect(securityDoc).toContain('resource:ripple-card-ui;supplypulse-icon.svg');
  });

  it('documents 100% of manifest.yml OAuth scopes 1:1 in SECURITY_AND_PRIVACY.md', () => {
    const manifestScopes = extractManifestScopes(readRepoFile('manifest.yml'));
    const securityDoc = readRepoFile('docs/SECURITY_AND_PRIVACY.md');
    const scopeSection = extractSection(securityDoc, /^## 2\.[^\r\n]+/m, /^## 3\./m);
    const documentedScopes = extractTableFirstColumnCodes(scopeSection);

    expect(manifestScopes).toHaveLength(9);
    expect([...new Set(documentedScopes)].sort()).toEqual([...new Set(manifestScopes)].sort());
  });

  it('documents 100% of Custom Entities and Forge entrypoints accurately across security & architecture docs', () => {
    const manifestEntities = extractManifestEntities(readRepoFile('manifest.yml'));
    const securityDoc = readRepoFile('docs/SECURITY_AND_PRIVACY.md');
    const architectureDoc = readRepoFile('docs/TRUST_ARCHITECTURE.md');

    const entitySection = extractSection(securityDoc, /^### 3\.1[^\r\n]+/m, /^### 3\.2/m);
    const documentedEntities = extractTableFirstColumnCodes(entitySection);

    expect(manifestEntities).toHaveLength(4);
    expect([...new Set(documentedEntities)].sort()).toEqual([...new Set(manifestEntities)].sort());

    for (const entity of manifestEntities) {
      expect(architectureDoc).toContain(entity);
    }

    const exportedHandlers = Object.keys(forgeEntrypoints).sort();
    expect(exportedHandlers).toHaveLength(8);
    for (const handlerName of exportedHandlers) {
      expect(architectureDoc).toContain(`index.${handlerName}`);
    }
  });

  it('enforces 1:1 Rovo & MCP action key parity across manifest.yml, mcpMetadata.ts, SKILL.md, and MARKETPLACE_LISTING.md', () => {
    const manifestActions = extractManifestActions(readRepoFile('manifest.yml'));
    const mcpContractKeys = MCP_TOOL_CONTRACTS.map((c) => c.toolKey);
    const listingDoc = readRepoFile('docs/MARKETPLACE_LISTING.md');
    const skillDoc = readRepoFile('SKILL.md');

    const listingActionSection = extractSection(listingDoc, /^## 4\.[^\r\n]+/m, /^## 5\./m);
    const listingActions = extractTableFirstColumnCodes(listingActionSection);

    const skillActionSection = extractSection(skillDoc, /^## 2\.[^\r\n]+/m, /^## 3\./m);
    const skillActions = extractTableFirstColumnCodes(skillActionSection);

    expect(manifestActions).toHaveLength(4);
    expect([...manifestActions].sort()).toEqual([...mcpContractKeys].sort());
    expect([...manifestActions].sort()).toEqual([...listingActions].sort());
    expect([...manifestActions].sort()).toEqual([...skillActions].sort());
  });

  it('enforces <= 140 character Marketplace tagline and zero placeholder tokens across all docs', () => {
    const listingDoc = readRepoFile('docs/MARKETPLACE_LISTING.md');
    const taglineMatch = /^\*\*Tagline:\*\*\s*(.+)$/m.exec(listingDoc);
    const tagline = taglineMatch?.[1]?.trim() ?? '';

    expect(tagline.length).toBeGreaterThan(20);
    expect(tagline.length).toBeLessThanOrEqual(140);

    const placeholderRegex = /\b(?:TODO|FIXME|TBD|XXX|Lorem ipsum)\b/i;
    for (const relPath of requiredDocs) {
      const text = readRepoFile(relPath);
      expect(text, `${relPath} must not contain placeholder markers`).not.toMatch(placeholderRegex);
    }
  });

  it('passes automated CLI execution of scripts/verify-marketplace-pack.mjs', () => {
    const verifierPath = path.join(ROOT_DIR, 'scripts', 'verify-marketplace-pack.mjs');
    const stdout = execFileSync(process.execPath, [verifierPath], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });

    expect(stdout).toContain('Summary: 7 PASS, 0 FAIL');
  });
});
