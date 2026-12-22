import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as forgeEntrypoints from '../src/index';
import { buildDemoScenarioBlueprint } from '../src/seeder/demoDataset';

const ROOT_DIR = path.resolve(__dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

describe('Prompt 22 — Final Release Readiness & Cross-Document Parity', () => {
  const releaseArtifacts = [
    'README.md',
    'LICENSE',
    '.gitignore',
    'SKILL.md',
    'docs/DEPLOYMENT_RUNBOOK.md',
    'docs/SECURITY_AND_PRIVACY.md',
    'docs/TRUST_ARCHITECTURE.md',
    'docs/MARKETPLACE_LISTING.md',
    'docs/DEVPOST_SUBMISSION.md',
    'docs/DEMO_VIDEO_SCRIPT.md',
  ] as const;

  it('verifies all 10 release, trust, and submission artifacts exist and contain zero placeholders', () => {
    const placeholderRegex = /\b(?:TODO|FIXME|TBD|XXX|Lorem ipsum)\b/i;

    for (const relPath of releaseArtifacts) {
      const fullPath = path.join(ROOT_DIR, relPath);
      expect(fs.existsSync(fullPath), `${relPath} must exist`).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');
      expect(content.trim().length, `${relPath} must not be empty`).toBeGreaterThan(80);
      expect(content, `${relPath} must not contain placeholder markers`).not.toMatch(placeholderRegex);
    }
  });

  it('enforces exact factual consistency between code, VoltDrive scenario math, README, and Devpost docs', () => {
    const readme = readRepoFile('README.md');
    const devpost = readRepoFile('docs/DEVPOST_SUBMISSION.md');
    const marketplace = readRepoFile('docs/MARKETPLACE_LISTING.md');

    const taglineMatch = /^\*\*Tagline:\*\*\s*(.+)$/m.exec(marketplace);
    const tagline = taglineMatch?.[1]?.trim() ?? '';
    expect(tagline.length).toBe(132);
    expect(readme).toContain(tagline);
    expect(devpost).toContain(tagline);

    const requiredActions = [
      'analyze-blast-radius',
      'find-alternate-vendors',
      'create-war-room-page',
      'create-recovery-tasks',
    ] as const;

    for (const actionKey of requiredActions) {
      expect(readme).toContain(actionKey);
      expect(devpost).toContain(actionKey);
    }

    for (const docText of [readme, devpost]) {
      expect(docText).toContain('Runs on Atlassian');
      expect(docText.toLowerCase()).toContain('zero external');
    }

    const blueprint = buildDemoScenarioBlueprint({ generatedAt: '2026-12-19T00:00:00.000Z' });
    const critical = blueprint.incidents.find((i) => i.tier === 'CRITICAL');
    const high = blueprint.incidents.find((i) => i.tier === 'HIGH');
    const medium = blueprint.incidents.find((i) => i.tier === 'MEDIUM');

    expect(critical?.assessment.totalRevenueAtRiskUsd).toBe(415_800);
    expect(high?.assessment.totalRevenueAtRiskUsd).toBe(203_400);
    expect(medium?.assessment.totalRevenueAtRiskUsd).toBe(62_400);
    expect(blueprint.totalRevenueAtRiskUsd).toBe(681_600);

    for (const amount of ['$415,800', '$203,400', '$62,400', '$681,600']) {
      expect(readme).toContain(amount);
      expect(devpost).toContain(amount);
    }

    expect(Object.keys(forgeEntrypoints)).toHaveLength(8);
    expect(typeof forgeEntrypoints.controlTowerResolver).toBe('function');
    expect(typeof forgeEntrypoints.rippleCardResolver).toBe('function');

    const ctMatches = [
      ...readRepoFile('src/resolvers/controlTower.ts').matchAll(/resolver\.define\('([^']+)'/g),
    ];
    const rcMatches = [
      ...readRepoFile('src/resolvers/rippleCard.ts').matchAll(/resolver\.define\('([^']+)'/g),
    ];
    expect(new Set(ctMatches.map((m) => m[1])).size).toBe(19);
    expect(new Set(rcMatches.map((m) => m[1])).size).toBe(4);
  });

  it('verifies the 3-minute demo video script covers the full 0:00 to 3:00 narrative arc', () => {
    const script = readRepoFile('docs/DEMO_VIDEO_SCRIPT.md');

    for (const timeMarker of ['0:00', '0:25', '0:55', '1:30', '2:00', '2:25', '3:00']) {
      expect(script).toContain(timeMarker);
    }

    for (const surface of [
      'Control Tower',
      'Ripple Card',
      'What-If Simulator',
      'Rovo',
      'supplypulse-mcp',
      'Audit & Health',
      'dlq-demo-voltdrive-001',
    ]) {
      expect(script).toContain(surface);
    }
  });

  it('verifies package scripts, MIT LICENSE terms, and .gitignore release hygiene', () => {
    const pkg = JSON.parse(readRepoFile('package.json')) as {
      scripts?: Record<string, string>;
    };
    const scripts = pkg.scripts ?? {};

    for (const scriptName of [
      'typecheck',
      'test',
      'build:ui',
      'preflight',
      'verify:marketplace',
      'verify:all',
    ]) {
      expect(typeof scripts[scriptName]).toBe('string');
      expect((scripts[scriptName] ?? '').trim().length).toBeGreaterThan(0);
    }

    const verifyAll = scripts['verify:all'] ?? '';
    expect(verifyAll).toContain('npm run typecheck');
    expect(verifyAll).toContain('npm run build:ui');
    expect(verifyAll).toContain('npm test');
    expect(verifyAll).toContain('npm run preflight');
    expect(verifyAll).toContain('npm run verify:marketplace');

    const licenseText = readRepoFile('LICENSE');
    expect(licenseText).toContain('MIT License');
    expect(licenseText).toContain('Permission is hereby granted, free of charge');

    const gitignore = readRepoFile('.gitignore');
    for (const pattern of [
      'node_modules/',
      'static/*/dist/',
      '.env',
      '.env.*',
      'coverage/',
      '*.log',
      '.DS_Store',
      'Thumbs.db',
    ]) {
      expect(gitignore).toContain(pattern);
    }
    expect(gitignore).not.toMatch(/supplypulse-icon\.svg|SKILL\.md|LICENSE/);
  });
});
