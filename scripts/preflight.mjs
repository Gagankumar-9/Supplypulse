import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const REQUIRE_FORGE_CLI = args.has('--require-forge-cli');
const STRICT_DEPLOY = args.has('--strict-deploy');

const results = [];

function recordResult(check, status, details) {
  results.push({ check, status, details });
}

function walkFiles(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const out = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

// 1. Node & Forge CLI Check
function checkRuntimeAndCli() {
  const major = Number.parseInt(process.version.replace(/^v/, '').split('.')[0] ?? '0', 10);
  if (major >= 20) {
    recordResult('Node.js Runtime', 'PASS', `Detected ${process.version} (>= v20 required)`);
  } else {
    recordResult(
      'Node.js Runtime',
      STRICT_DEPLOY ? 'FAIL' : 'WARN',
      `Detected ${process.version}; Node 20+ recommended for Forge deployments`,
    );
  }

  let cliVersion = null;
  try {
    const binary = process.platform === 'win32' ? 'forge.cmd' : 'forge';
    const raw = execFileSync(binary, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 2500,
      ...(process.platform === 'win32' ? { shell: true } : {}),
    });
    const trimmed = raw.trim();
    if (trimmed.length > 0) {
      cliVersion = trimmed.split(/\r?\n/)[0]?.trim() ?? trimmed;
    }
  } catch {
    cliVersion = null;
  }

  if (cliVersion) {
    recordResult('Forge CLI', 'PASS', `Detected forge CLI (${cliVersion})`);
  } else {
    const status = REQUIRE_FORGE_CLI || STRICT_DEPLOY ? 'FAIL' : 'WARN';
    recordResult(
      'Forge CLI',
      status,
      'Global `forge` CLI unavailable in PATH; install `@forge/cli` before deploying.',
    );
  }
}

// 2. Manifest Zero-Egress & Module Check
function checkManifest() {
  const manifestPath = path.join(ROOT_DIR, 'manifest.yml');
  if (!fs.existsSync(manifestPath)) {
    recordResult('Manifest Presence', 'FAIL', 'manifest.yml is missing.');
    return;
  }

  const raw = fs.readFileSync(manifestPath, 'utf8');

  const idMatch = /^\s*id:\s*["']?([^"'\r\n]+)["']?/m.exec(raw);
  const appId = idMatch?.[1]?.trim() ?? '';
  if (appId.includes('REPLACE_WITH_FORGE_REGISTER_UUID') || appId.length === 0) {
    recordResult(
      'Manifest App ID',
      STRICT_DEPLOY ? 'FAIL' : 'WARN',
      `Unregistered app.id (${appId || 'empty'}); run \`forge register\` prior to deploy.`,
    );
  } else {
    recordResult('Manifest App ID', 'PASS', `Registered Forge App ID (${appId})`);
  }

  const hasExternalBlock = /^\s*external\s*:/m.test(raw) || /permissions\.external\.fetch/i.test(raw);
  const hasHttpUrls = /https?:\/\//i.test(raw);
  if (hasExternalBlock || hasHttpUrls) {
    recordResult(
      'Manifest Zero-Egress',
      'FAIL',
      `External permission or URL detected (external=${String(hasExternalBlock)}, httpUrl=${String(hasHttpUrls)})`,
    );
  } else {
    recordResult('Manifest Zero-Egress', 'PASS', 'Zero external fetch scopes and 0 external URLs in manifest.yml');
  }

  const requiredSnippets = [
    'key: supplypulse-control-tower',
    'key: supplypulse-ripple-card',
    'key: supplypulse-agent',
    'key: supplypulse-mcp',
    'key: analyze-blast-radius',
    'key: find-alternate-vendors',
    'key: create-war-room-page',
    'key: create-recovery-tasks',
    'key: control-tower-ui',
    'key: ripple-card-ui',
    'handler: index.controlTowerResolver',
    'handler: index.rippleCardResolver',
    'handler: index.analyzeBlastRadius',
    'handler: index.findAlternateVendors',
    'handler: index.createWarRoomPage',
    'handler: index.createRecoveryTasks',
    'handler: index.onIssueEvent',
    'handler: index.processBlastRadiusJob',
  ];

  const missing = requiredSnippets.filter((snippet) => !raw.includes(snippet));
  if (missing.length > 0) {
    recordResult('Manifest Modules & Handlers', 'FAIL', `Missing entries: ${missing.join(', ')}`);
  } else {
    recordResult(
      'Manifest Modules & Handlers',
      'PASS',
      'All 8 function handlers, rovo:mcp, rovo:agent, 4 actions, and 2 UI resources declared.',
    );
  }
}

// 3. Static Security Sink & Secret Scan
function checkStaticSecurityScan() {
  const scanRoots = [
    path.join(ROOT_DIR, 'src'),
    path.join(ROOT_DIR, 'static/control-tower/src'),
    path.join(ROOT_DIR, 'static/ripple-card/src'),
  ];

  const patterns = [
    { name: 'eval()', regex: /\beval\s*\(/ },
    { name: 'new Function', regex: /\bnew\s+Function\b/ },
    { name: 'dangerouslySetInnerHTML', regex: /dangerouslySetInnerHTML/ },
    { name: '.innerHTML', regex: /\.innerHTML\b/ },
    { name: 'TODO/FIXME', regex: /\b(?:TODO|FIXME)\b/ },
    { name: 'Atlassian API Token (ATATT3)', regex: /ATATT3[A-Za-z0-9_-]{8,}/ },
    { name: 'GitHub PAT (ghp_)', regex: /ghp_[A-Za-z0-9]{12,}/ },
    { name: 'Secret Key (sk-)', regex: /\bsk-[A-Za-z0-9]{16,}/ },
    { name: 'Hardcoded Bearer Token', regex: /\bBearer\s+(?!tokens?\b)[A-Za-z0-9._~+/=-]{6,}/ },
    { name: 'Hardcoded JWT', regex: /\beyJ[A-Za-z0-9_-]{10,}/ },
    {
      name: 'External CDN URL',
      regex: /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i,
    },
  ];

  const findings = [];
  let scannedCount = 0;

  for (const root of scanRoots) {
    const files = walkFiles(root);
    for (const file of files) {
      scannedCount += 1;
      const content = fs.readFileSync(file, 'utf8');
      for (const pat of patterns) {
        if (pat.regex.test(content)) {
          findings.push(`${pat.name} in ${path.relative(ROOT_DIR, file)}`);
        }
      }
    }
  }

  if (findings.length > 0) {
    recordResult('Static Security & Secret Scan', 'FAIL', findings.join('; '));
  } else {
    recordResult(
      'Static Security & Secret Scan',
      'PASS',
      `Scanned ${scannedCount} source files: 0 sinks, 0 secrets, 0 CDNs, 0 TODO/FIXME markers.`,
    );
  }
}

// 4. Built UI Bundle & CSP Integrity Check
function checkUiBundles() {
  const ctDist = path.join(ROOT_DIR, 'static/control-tower/dist');
  const rcDist = path.join(ROOT_DIR, 'static/ripple-card/dist');

  const apps = [
    { name: 'control-tower', dir: ctDist },
    { name: 'ripple-card', dir: rcDist },
  ];

  const errors = [];
  const summaryParts = [];

  for (const app of apps) {
    const indexHtmlPath = path.join(app.dir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      errors.push(`${app.name}: missing dist/index.html (run npm run build:ui)`);
      continue;
    }

    const html = fs.readFileSync(indexHtmlPath, 'utf8');
    if (!html.includes('./assets/')) {
      errors.push(`${app.name}: dist/index.html missing relative ./assets/ reference`);
    }
    if (/["']\/assets\//.test(html)) {
      errors.push(`${app.name}: dist/index.html contains root-absolute /assets/ path`);
    }

    const assetsDir = path.join(app.dir, 'assets');
    const jsFiles = walkFiles(assetsDir).filter((f) => f.endsWith('.js'));
    if (jsFiles.length === 0) {
      errors.push(`${app.name}: no JS chunks found under dist/assets`);
      continue;
    }

    let maxKb = 0;
    for (const jsFile of jsFiles) {
      const sizeBytes = fs.statSync(jsFile).size;
      const sizeKb = Math.round((sizeBytes / 1000) * 100) / 100;
      if (sizeKb > maxKb) {
        maxKb = sizeKb;
      }
      if (sizeBytes >= 500_000) {
        errors.push(`${app.name}: chunk ${path.basename(jsFile)} is ${sizeKb} kB (>= 500 kB limit)`);
      }
    }

    summaryParts.push(`${app.name}=${jsFiles.length} JS chunks (max ${maxKb} kB)`);
  }

  // Verify localPreviewAdapter emitted as isolated lazy chunk
  const ctAssetsDir = path.join(ctDist, 'assets');
  const ctJsNames = walkFiles(ctAssetsDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.basename(f));

  const lazyPreviewChunk = ctJsNames.find((name) => /^localPreviewAdapter-.*\.js$/.test(name));
  if (!lazyPreviewChunk) {
    errors.push('control-tower: missing separate lazy localPreviewAdapter-*.js chunk');
  } else {
    const prodChunks = ctJsNames.filter((name) => name !== lazyPreviewChunk);
    for (const chunkName of prodChunks) {
      const chunkContent = fs.readFileSync(path.join(ctAssetsDir, chunkName), 'utf8');
      if (
        chunkContent.includes('PREVIEW_VENDORS_BY_PART') ||
        chunkContent.includes('dlq-demo-voltdrive-001') ||
        chunkContent.includes('voltdrive-q4-ev-disruption-v1')
      ) {
        errors.push(`control-tower: preview fixtures leaked into production chunk ${chunkName}`);
      }
    }
    summaryParts.push(`lazyPreview=${lazyPreviewChunk}`);
  }

  const iconAssetPath = path.join(rcDist, 'supplypulse-icon.svg');
  if (!fs.existsSync(iconAssetPath)) {
    errors.push('ripple-card: missing dist/supplypulse-icon.svg referenced by manifest.yml');
  }

  if (errors.length > 0) {
    recordResult('UI Bundles & CSP Integrity', 'FAIL', errors.join('; '));
  } else {
    recordResult('UI Bundles & CSP Integrity', 'PASS', summaryParts.join(' | '));
  }
}

// 5. Root Documentation Check
function checkDocumentation() {
  const requiredDocs = [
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
  const missing = [];

  for (const relPath of requiredDocs) {
    const full = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(full) || fs.readFileSync(full, 'utf8').trim().length === 0) {
      missing.push(relPath);
    }
  }

  if (missing.length > 0) {
    recordResult('Release Documentation', 'FAIL', `Missing or empty: ${missing.join(', ')}`);
  } else {
    recordResult(
      'Release Documentation',
      'PASS',
      `All ${requiredDocs.length} release & Marketplace docs present and non-empty.`,
    );
  }
}

checkRuntimeAndCli();
checkManifest();
checkStaticSecurityScan();
checkUiBundles();
checkDocumentation();

// Render structured report table
console.log('\n=== SupplyPulse Forge Release Preflight ===\n');
const padCheck = 32;
const padStatus = 8;
console.log(`${'CHECK'.padEnd(padCheck)} | ${'STATUS'.padEnd(padStatus)} | DETAILS`);
console.log(`${'-'.repeat(padCheck)}-+-${'-'.repeat(padStatus)}-+----------------------------------------`);
for (const row of results) {
  console.log(`${row.check.padEnd(padCheck)} | ${row.status.padEnd(padStatus)} | ${row.details}`);
}

const failCount = results.filter((r) => r.status === 'FAIL').length;
const warnCount = results.filter((r) => r.status === 'WARN').length;
console.log(`\nSummary: ${results.length - failCount - warnCount} PASS, ${warnCount} WARN, ${failCount} FAIL\n`);

process.exit(failCount > 0 ? 1 : 0);
