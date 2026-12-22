import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const REQUIRED_DOCS = [
  'README.md',
  'LICENSE',
  'SKILL.md',
  'docs/DEPLOYMENT_RUNBOOK.md',
  'docs/SECURITY_AND_PRIVACY.md',
  'docs/TRUST_ARCHITECTURE.md',
  'docs/MARKETPLACE_LISTING.md',
  'docs/DEVPOST_SUBMISSION.md',
  'docs/DEMO_VIDEO_SCRIPT.md',
];

const PLACEHOLDER_REGEX = /\b(?:TODO|FIXME|TBD|XXX|Lorem ipsum)\b/i;

const results = [];

function recordResult(check, status, details) {
  results.push({ check, status, details });
}

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function parseManifestTruth(manifestRaw) {
  const lines = manifestRaw.split(/\r?\n/);

  const scopes = [];
  let inPermissions = false;
  let inScopes = false;
  let hasExternalFetch = false;

  for (const line of lines) {
    if (/^permissions:\s*$/.test(line)) {
      inPermissions = true;
      inScopes = false;
      continue;
    }
    if (inPermissions && /^[^\s#]/.test(line)) {
      inPermissions = false;
      inScopes = false;
    }
    if (inPermissions) {
      if (/^\s{2}external:\s*$/.test(line) || /^\s+fetch:\s*$/.test(line)) {
        hasExternalFetch = true;
      }
      if (/^\s{2}scopes:\s*$/.test(line)) {
        inScopes = true;
        continue;
      }
      if (/^\s{2}[a-zA-Z0-9_-]+:\s*$/.test(line) && !/^\s{2}scopes:/.test(line)) {
        inScopes = false;
      }
      if (inScopes) {
        const match = /^\s{4}-\s*([^\s#]+)\s*$/.exec(line);
        if (match?.[1]) {
          scopes.push(match[1]);
        }
      }
    }
  }

  const entities = [];
  let inStorage = false;
  let inEntities = false;
  for (const line of lines) {
    if (/^\s{2}storage:\s*$/.test(line)) {
      inStorage = true;
      inEntities = false;
      continue;
    }
    if (inStorage && /^[^\s#]/.test(line)) {
      inStorage = false;
      inEntities = false;
    }
    if (inStorage) {
      if (/^\s{4}entities:\s*$/.test(line)) {
        inEntities = true;
        continue;
      }
      if (inEntities) {
        const match = /^\s{6}-\s*name:\s*([^\s#]+)\s*$/.exec(line);
        if (match?.[1]) {
          entities.push(match[1]);
        }
      }
    }
  }

  const actions = [];
  let inModules = false;
  let inActionModule = false;
  for (const line of lines) {
    if (/^modules:\s*$/.test(line)) {
      inModules = true;
      inActionModule = false;
      continue;
    }
    if (inModules && /^[^\s#]/.test(line)) {
      inModules = false;
      inActionModule = false;
    }
    if (inModules) {
      if (/^\s{2}action:\s*$/.test(line)) {
        inActionModule = true;
        continue;
      }
      if (/^\s{2}[a-zA-Z0-9:_-]+:\s*$/.test(line) && !/^\s{2}action:/.test(line)) {
        inActionModule = false;
      }
      if (inActionModule) {
        const match = /^\s{4}-\s*key:\s*([^\s#]+)\s*$/.exec(line);
        if (match?.[1]) {
          actions.push(match[1]);
        }
      }
    }
  }

  const externalHttpsMatches = manifestRaw.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];

  return {
    scopes,
    entities,
    actions,
    hasExternalFetch,
    externalHttpsMatches,
  };
}

function extractFirstColumnCodeValues(sectionMarkdown) {
  const values = [];
  for (const line of sectionMarkdown.split(/\r?\n/)) {
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line.trim());
    if (match?.[1]) {
      values.push(match[1].trim());
    }
  }
  return values;
}

function extractSection(markdown, headingRegex, nextHeadingRegex) {
  const startMatch = headingRegex.exec(markdown);
  if (!startMatch) {
    return '';
  }
  const afterStart = markdown.slice(startMatch.index + startMatch[0].length);
  const endMatch = nextHeadingRegex.exec(afterStart);
  return endMatch ? afterStart.slice(0, endMatch.index) : afterStart;
}

function setsEqual(expected, actual) {
  const expSet = new Set(expected);
  const actSet = new Set(actual);
  const missing = [...expSet].filter((item) => !actSet.has(item));
  const extra = [...actSet].filter((item) => !expSet.has(item));
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

function main() {
  // 1. Check presence & zero placeholders across all required docs
  const missingDocs = [];
  const placeholderHits = [];

  for (const relPath of REQUIRED_DOCS) {
    const fullPath = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(fullPath)) {
      missingDocs.push(`${relPath} (missing)`);
      continue;
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    if (content.trim().length === 0) {
      missingDocs.push(`${relPath} (empty)`);
      continue;
    }
    const match = PLACEHOLDER_REGEX.exec(content);
    if (match) {
      placeholderHits.push(`${relPath} matched "${match[0]}"`);
    }
  }

  if (missingDocs.length > 0) {
    recordResult('Required Documentation', 'FAIL', missingDocs.join(', '));
  } else {
    recordResult('Required Documentation', 'PASS', `All ${REQUIRED_DOCS.length} documents present and non-empty.`);
  }

  if (placeholderHits.length > 0) {
    recordResult('Zero Placeholders', 'FAIL', placeholderHits.join('; '));
  } else {
    recordResult('Zero Placeholders', 'PASS', 'Zero TODO/FIXME/TBD/XXX/Lorem ipsum tokens across docs and SKILL.md.');
  }

  const manifestRaw = readUtf8('manifest.yml');
  const manifest = parseManifestTruth(manifestRaw);

  // 2. Zero External Egress Verification
  if (manifest.hasExternalFetch || manifest.externalHttpsMatches.length > 0) {
    recordResult(
      'Zero External Egress',
      'FAIL',
      `Detected external fetch (${String(manifest.hasExternalFetch)}) or URLs (${manifest.externalHttpsMatches.join(', ')}) in manifest.yml`,
    );
  } else {
    const secDoc = fs.existsSync(path.join(ROOT_DIR, 'docs/SECURITY_AND_PRIVACY.md'))
      ? readUtf8('docs/SECURITY_AND_PRIVACY.md')
      : '';
    const assertsZeroEgress =
      secDoc.includes('zero external egress') && secDoc.includes('permissions.external.fetch');
    if (assertsZeroEgress) {
      recordResult('Zero External Egress', 'PASS', 'manifest.yml has 0 external domains/URLs; SECURITY_AND_PRIVACY.md matches.');
    } else {
      recordResult('Zero External Egress', 'FAIL', 'SECURITY_AND_PRIVACY.md missing explicit zero external egress statement.');
    }
  }

  // 3. Scope 1:1 Parity (manifest.yml <-> docs/SECURITY_AND_PRIVACY.md)
  if (fs.existsSync(path.join(ROOT_DIR, 'docs/SECURITY_AND_PRIVACY.md'))) {
    const secDoc = readUtf8('docs/SECURITY_AND_PRIVACY.md');
    const scopeSection = extractSection(secDoc, /^## 2\.[^\r\n]+/m, /^## 3\./m);
    const documentedScopes = extractFirstColumnCodeValues(scopeSection);
    const parity = setsEqual(manifest.scopes, documentedScopes);

    if (manifest.scopes.length > 0 && parity.ok) {
      recordResult(
        'OAuth Scope Parity',
        'PASS',
        `${manifest.scopes.length}/${manifest.scopes.length} manifest.yml scopes documented 1:1 in SECURITY_AND_PRIVACY.md.`,
      );
    } else {
      recordResult(
        'OAuth Scope Parity',
        'FAIL',
        `Mismatch — missing: [${parity.missing.join(', ')}], extra: [${parity.extra.join(', ')}]`,
      );
    }
  }

  // 4. Custom Entity 1:1 Parity (manifest.yml <-> docs/SECURITY_AND_PRIVACY.md & TRUST_ARCHITECTURE.md)
  if (
    fs.existsSync(path.join(ROOT_DIR, 'docs/SECURITY_AND_PRIVACY.md')) &&
    fs.existsSync(path.join(ROOT_DIR, 'docs/TRUST_ARCHITECTURE.md'))
  ) {
    const secDoc = readUtf8('docs/SECURITY_AND_PRIVACY.md');
    const archDoc = readUtf8('docs/TRUST_ARCHITECTURE.md');
    const entitySection = extractSection(secDoc, /^### 3\.1[^\r\n]+/m, /^### 3\.2/m);
    const documentedEntities = extractFirstColumnCodeValues(entitySection);
    const secParity = setsEqual(manifest.entities, documentedEntities);
    const missingInArch = manifest.entities.filter((entity) => !archDoc.includes(entity));

    if (manifest.entities.length > 0 && secParity.ok && missingInArch.length === 0) {
      recordResult(
        'KVS Entity Parity',
        'PASS',
        `${manifest.entities.length}/${manifest.entities.length} Custom Entities match across manifest.yml, SECURITY_AND_PRIVACY.md, and TRUST_ARCHITECTURE.md.`,
      );
    } else {
      recordResult(
        'KVS Entity Parity',
        'FAIL',
        `missingSec: [${secParity.missing.join(', ')}], extraSec: [${secParity.extra.join(', ')}], missingArch: [${missingInArch.join(', ')}]`,
      );
    }
  }

  // 5. Rovo / MCP Action 1:1 Parity (manifest.yml <-> MARKETPLACE_LISTING.md, SKILL.md, mcpMetadata.ts)
  if (
    fs.existsSync(path.join(ROOT_DIR, 'docs/MARKETPLACE_LISTING.md')) &&
    fs.existsSync(path.join(ROOT_DIR, 'SKILL.md'))
  ) {
    const listingDoc = readUtf8('docs/MARKETPLACE_LISTING.md');
    const skillDoc = readUtf8('SKILL.md');
    const mcpMeta = readUtf8('src/actions/mcpMetadata.ts');

    const listingActionSection = extractSection(listingDoc, /^## 4\.[^\r\n]+/m, /^## 5\./m);
    const listingActions = extractFirstColumnCodeValues(listingActionSection);
    const listingParity = setsEqual(manifest.actions, listingActions);

    const skillActionSection = extractSection(skillDoc, /^## 2\.[^\r\n]+/m, /^## 3\./m);
    const skillActions = extractFirstColumnCodeValues(skillActionSection);
    const skillParity = setsEqual(manifest.actions, skillActions);

    const missingInMcpMeta = manifest.actions.filter((action) => !mcpMeta.includes(action));

    if (manifest.actions.length > 0 && listingParity.ok && skillParity.ok && missingInMcpMeta.length === 0) {
      recordResult(
        'Rovo & MCP Action Parity',
        'PASS',
        `${manifest.actions.length}/${manifest.actions.length} action keys match across manifest.yml, MARKETPLACE_LISTING.md, SKILL.md, and mcpMetadata.ts.`,
      );
    } else {
      recordResult(
        'Rovo & MCP Action Parity',
        'FAIL',
        `listingMissing: [${listingParity.missing.join(', ')}], listingExtra: [${listingParity.extra.join(', ')}], skillMissing: [${skillParity.missing.join(', ')}], mcpMetaMissing: [${missingInMcpMeta.join(', ')}]`,
      );
    }

    // 6. Marketplace Tagline Length <= 140 chars
    const taglineMatch = /^\*\*Tagline:\*\*\s*(.+)$/m.exec(listingDoc);
    const tagline = taglineMatch?.[1]?.trim() ?? '';
    if (tagline.length === 0) {
      recordResult('Marketplace Tagline', 'FAIL', 'Missing "**Tagline:** ..." line in docs/MARKETPLACE_LISTING.md.');
    } else if (tagline.length > 140) {
      recordResult(
        'Marketplace Tagline',
        'FAIL',
        `Tagline exceeds 140 characters (${tagline.length} chars).`,
      );
    } else {
      recordResult(
        'Marketplace Tagline',
        'PASS',
        `Tagline length ${tagline.length}/140 characters.`,
      );
    }
  }

  console.log('\n=== SupplyPulse Marketplace Trust Pack Verification ===\n');
  const padCheck = 26;
  const padStatus = 6;
  console.log(`${'CHECK'.padEnd(padCheck)} | ${'STATUS'.padEnd(padStatus)} | DETAILS`);
  console.log(`${'-'.repeat(padCheck)}-+-${'-'.repeat(padStatus)}-+----------------------------------------`);
  for (const row of results) {
    console.log(`${row.check.padEnd(padCheck)} | ${row.status.padEnd(padStatus)} | ${row.details}`);
  }

  const failCount = results.filter((r) => r.status === 'FAIL').length;
  const passCount = results.length - failCount;
  console.log(`\nSummary: ${passCount} PASS, ${failCount} FAIL\n`);

  process.exit(failCount > 0 ? 1 : 0);
}

main();
