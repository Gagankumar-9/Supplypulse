import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { z } from 'zod';
import type { BomDependency } from '../schemas/domain';
import {
  PermissionDeniedError,
  ResourceNotFoundError,
  ValidationError,
} from '../security/errors';
import { createLogger } from '../security/logger';
import { resilientConfluenceAsUser } from '../security/resilientClient';
import { bomDependencyRepo } from '../storage/repositories';
import type { AlternateVendorOption } from './whatIfTypes';

const MAX_AVL_BODY_CHARS = 200_000;

const AlternateVendorOptionSchema = z
  .object({
    vendorKey: z.string().trim().min(1).max(128),
    vendorName: z.string().trim().min(1).max(200),
    partNumber: z.string().trim().min(1).max(128),
    leadTimeDays: z.number().int().positive(),
    expeditedLeadTimeDays: z.number().int().positive(),
    unitCostPremiumUsd: z.number().int().nonnegative(),
    expediteFreightFlatUsd: z.number().int().nonnegative(),
    capacityUnitsPerDay: z.number().int().positive(),
    qualificationStatus: z.enum(['APPROVED', 'CONDITIONAL', 'RESTRICTED']),
    region: z.string().trim().min(1).max(128),
    source: z.enum(['CONFLUENCE_AVL', 'KVS_BOM']),
    confluencePageId: z.string().trim().min(1).max(64).optional(),
  })
  .refine((val) => val.expeditedLeadTimeDays <= val.leadTimeDays, {
    message: 'expeditedLeadTimeDays must be <= leadTimeDays',
  });

interface ConfluencePageWithBody {
  readonly id: string;
  readonly title?: string;
  readonly body?: {
    readonly storage?: {
      readonly value?: string;
    };
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'");
}

function stripTagsLinear(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagBlocksLinear(html: string, tagName: string): string[] {
  const lower = html.toLowerCase();
  const openToken = `<${tagName.toLowerCase()}`;
  const closeToken = `</${tagName.toLowerCase()}>`;
  const blocks: string[] = [];

  let cursor = 0;
  while (cursor < lower.length) {
    const startIdx = lower.indexOf(openToken, cursor);
    if (startIdx === -1) {
      break;
    }
    const openEndIdx = lower.indexOf('>', startIdx);
    if (openEndIdx === -1) {
      break;
    }
    const closeIdx = lower.indexOf(closeToken, openEndIdx + 1);
    if (closeIdx === -1) {
      break;
    }
    blocks.push(html.slice(openEndIdx + 1, closeIdx));
    cursor = closeIdx + closeToken.length;
  }

  return blocks;
}

function toAlternateVendorOption(
  data: z.infer<typeof AlternateVendorOptionSchema>,
): AlternateVendorOption {
  const { confluencePageId, ...rest } = data;
  return {
    ...rest,
    ...(confluencePageId !== undefined ? { confluencePageId } : {}),
  };
}

function tryBuildVendorCandidate(
  fields: ReadonlyArray<string>,
  targetPartNumber: string,
  source: AlternateVendorOption['source'],
  confluencePageId?: string,
): AlternateVendorOption | null {
  if (fields.length < 10) {
    return null;
  }

  const [
    rawVendorKey,
    rawVendorName,
    rawPartNumber,
    rawLeadTime,
    rawExpeditedLeadTime,
    rawUnitPremium,
    rawExpediteFlat,
    rawCapacity,
    rawStatus,
    rawRegion,
  ] = fields;

  if (
    rawVendorKey === undefined ||
    rawVendorName === undefined ||
    rawPartNumber === undefined ||
    rawLeadTime === undefined ||
    rawExpeditedLeadTime === undefined ||
    rawUnitPremium === undefined ||
    rawExpediteFlat === undefined ||
    rawCapacity === undefined ||
    rawStatus === undefined ||
    rawRegion === undefined
  ) {
    return null;
  }

  const normalizedPart = rawPartNumber.trim().toUpperCase();
  if (normalizedPart !== targetPartNumber.trim().toUpperCase()) {
    return null;
  }

  const parsed = AlternateVendorOptionSchema.safeParse({
    vendorKey: rawVendorKey.trim(),
    vendorName: rawVendorName.trim(),
    partNumber: normalizedPart,
    leadTimeDays: Number(rawLeadTime.trim()),
    expeditedLeadTimeDays: Number(rawExpeditedLeadTime.trim()),
    unitCostPremiumUsd: Number(rawUnitPremium.trim()),
    expediteFreightFlatUsd: Number(rawExpediteFlat.trim()),
    capacityUnitsPerDay: Number(rawCapacity.trim()),
    qualificationStatus: rawStatus.trim().toUpperCase(),
    region: rawRegion.trim(),
    source,
    ...(confluencePageId !== undefined ? { confluencePageId } : {}),
  });

  if (!parsed.success) {
    return null;
  }

  return toAlternateVendorOption(parsed.data);
}

/**
 * ReDoS-free Confluence AVL parser supporting both HTML storage tables
 * and structured `AVL_VENDOR | ...` marker lines.
 */
export function parseConfluenceAvlVendors(
  htmlOrStorageBody: string,
  partNumber: string,
  confluencePageId: string,
): AlternateVendorOption[] {
  if (typeof htmlOrStorageBody !== 'string' || htmlOrStorageBody.length === 0) {
    return [];
  }

  const boundedBody =
    htmlOrStorageBody.length > MAX_AVL_BODY_CHARS
      ? htmlOrStorageBody.slice(0, MAX_AVL_BODY_CHARS)
      : htmlOrStorageBody;

  const normalizedTargetPart = partNumber.trim().toUpperCase();
  if (normalizedTargetPart.length === 0) {
    return [];
  }

  const byVendorKey = new Map<string, AlternateVendorOption>();

  // 1. Parse structured marker lines: AVL_VENDOR | vendorKey | vendorName | ...
  const lineReady = boundedBody
    .replace(/<\/(?:p|li|div|tr|h\d)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');

  for (const rawLine of lineReady.split(/\r?\n/)) {
    const cleanLine = stripTagsLinear(rawLine);
    if (!cleanLine.startsWith('AVL_VENDOR')) {
      continue;
    }
    const parts = cleanLine.split('|').map((cell) => cell.trim());
    if (parts[0] !== 'AVL_VENDOR') {
      continue;
    }
    const candidate = tryBuildVendorCandidate(
      parts.slice(1),
      normalizedTargetPart,
      'CONFLUENCE_AVL',
      confluencePageId,
    );
    if (candidate) {
      byVendorKey.set(candidate.vendorKey, candidate);
    }
  }

  // 2. Parse Confluence HTML <table><tr><td>...</td></tr></table> rows linearly
  for (const rowHtml of extractTagBlocksLinear(boundedBody, 'tr')) {
    const cells = extractTagBlocksLinear(rowHtml, 'td').map(stripTagsLinear);
    if (cells.length < 10) {
      continue;
    }
    const candidate = tryBuildVendorCandidate(
      cells,
      normalizedTargetPart,
      'CONFLUENCE_AVL',
      confluencePageId,
    );
    if (candidate && !byVendorKey.has(candidate.vendorKey)) {
      byVendorKey.set(candidate.vendorKey, candidate);
    }
  }

  return [...byVendorKey.values()];
}

function buildKvsBomVendors(
  bomDependencies: ReadonlyArray<BomDependency>,
  normalizedPart: string,
): AlternateVendorOption[] {
  const bySupplier = new Map<string, { maxRate: number; minLead: number; pageId: string }>();

  for (const dep of bomDependencies) {
    if (dep.partNumber.trim().toUpperCase() !== normalizedPart) {
      continue;
    }
    const existing = bySupplier.get(dep.supplierKey);
    if (!existing) {
      bySupplier.set(dep.supplierKey, {
        maxRate: Math.max(1, dep.dailyUnitRate),
        minLead: Math.max(1, dep.leadTimeDays),
        pageId: dep.confluencePageId,
      });
    } else {
      existing.maxRate = Math.max(existing.maxRate, Math.max(1, dep.dailyUnitRate));
      existing.minLead = Math.min(existing.minLead, Math.max(1, dep.leadTimeDays));
    }
  }

  const options: AlternateVendorOption[] = [];
  for (const [supplierKey, stats] of bySupplier.entries()) {
    const expeditedLead = Math.max(1, Math.ceil(stats.minLead / 2));
    options.push({
      vendorKey: supplierKey,
      vendorName: supplierKey,
      partNumber: normalizedPart,
      leadTimeDays: stats.minLead,
      expeditedLeadTimeDays: expeditedLead,
      unitCostPremiumUsd: 0,
      expediteFreightFlatUsd: 0,
      capacityUnitsPerDay: stats.maxRate,
      qualificationStatus: 'CONDITIONAL',
      region: 'PRIMARY_NETWORK',
      source: 'KVS_BOM',
      confluencePageId: stats.pageId,
    });
  }

  return options;
}

async function readSeededKvsAvlVendors(
  normalizedPart: string,
): Promise<AlternateVendorOption[]> {
  const rawKvs = kvs as unknown as { get?: <T>(key: string) => Promise<T | undefined> };
  if (typeof rawKvs.get !== 'function') {
    return [];
  }

  const candidateKeys = [`avl:${normalizedPart}:catalog`, `avl:${normalizedPart}`];
  const parsedVendors: AlternateVendorOption[] = [];

  for (const key of candidateKeys) {
    try {
      const stored = await rawKvs.get<unknown>(key);
      if (!Array.isArray(stored)) {
        continue;
      }
      for (const item of stored) {
        const parsed = AlternateVendorOptionSchema.safeParse(item);
        if (parsed.success && parsed.data.partNumber.toUpperCase() === normalizedPart) {
          parsedVendors.push(toAlternateVendorOption(parsed.data));
        }
      }
    } catch {
      // Non-fatal fallback if optional KVS AVL index key is unavailable
    }
  }

  return parsedVendors;
}

export async function resolveAlternateVendorsForPart(params: {
  readonly partNumber: string;
  readonly bomDependencies?: ReadonlyArray<BomDependency>;
  readonly maxLeadTimeDays?: number;
  readonly includeRestricted?: boolean;
  readonly authMode?: 'asUser' | 'asApp';
  readonly correlationId?: string;
}): Promise<AlternateVendorOption[]> {
  const logger = createLogger('vendor-catalog', params.correlationId);
  const normalizedPart = params.partNumber.trim().toUpperCase();
  if (normalizedPart.length === 0) {
    throw new ValidationError('partNumber must not be empty.');
  }

  if (
    params.maxLeadTimeDays !== undefined &&
    (!Number.isInteger(params.maxLeadTimeDays) || params.maxLeadTimeDays <= 0)
  ) {
    throw new ValidationError('maxLeadTimeDays must be a positive integer.');
  }

  const bomDeps =
    params.bomDependencies ??
    (await bomDependencyRepo.findByPart(normalizedPart, { limit: 100 })).items.map(
      (entry) => entry.value,
    );

  const uniquePageIds = [
    ...new Set(
      bomDeps
        .filter((dep) => dep.partNumber.trim().toUpperCase() === normalizedPart)
        .map((dep) => dep.confluencePageId),
    ),
  ];

  const mergedByVendorKey = new Map<string, AlternateVendorOption>();

  if (params.authMode !== 'asApp' && uniquePageIds.length > 0) {
    const query = new URLSearchParams({ 'body-format': 'storage' });
    await Promise.all(
      uniquePageIds.map(async (pageId) => {
        try {
          const response = await resilientConfluenceAsUser<ConfluencePageWithBody>(
            route`/wiki/api/v2/pages/${pageId}?${query}`,
            undefined,
            {
              ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
              maxAttempts: 2,
              operationName: 'vendor_catalog_fetch_avl_page',
            },
          );
          const storageHtml = response.data.body?.storage?.value ?? '';
          const parsedFromPage = parseConfluenceAvlVendors(
            storageHtml,
            normalizedPart,
            pageId,
          );
          for (const option of parsedFromPage) {
            mergedByVendorKey.set(option.vendorKey, option);
          }
        } catch (err) {
          if (err instanceof PermissionDeniedError || err instanceof ResourceNotFoundError) {
            logger.warn('avl_confluence_page_skipped', {
              pageId,
              partNumber: normalizedPart,
              errorCode: err.code,
            });
            return;
          }
          logger.warn('avl_confluence_page_fetch_failed', {
            pageId,
            partNumber: normalizedPart,
            reason: err instanceof Error ? err.message : 'unknown_error',
          });
        }
      }),
    );
  }

  const seededKvsVendors = await readSeededKvsAvlVendors(normalizedPart);
  for (const option of seededKvsVendors) {
    const existing = mergedByVendorKey.get(option.vendorKey);
    if (!existing || (existing.source !== 'CONFLUENCE_AVL' && option.source === 'CONFLUENCE_AVL')) {
      mergedByVendorKey.set(option.vendorKey, option);
    }
  }

  for (const kvsVendor of buildKvsBomVendors(bomDeps, normalizedPart)) {
    if (!mergedByVendorKey.has(kvsVendor.vendorKey)) {
      mergedByVendorKey.set(kvsVendor.vendorKey, kvsVendor);
    }
  }

  const filtered = [...mergedByVendorKey.values()].filter((option) => {
    if (params.includeRestricted !== true && option.qualificationStatus === 'RESTRICTED') {
      return false;
    }
    if (params.maxLeadTimeDays !== undefined) {
      const bestLeadTime = Math.min(option.leadTimeDays, option.expeditedLeadTimeDays);
      if (bestLeadTime > params.maxLeadTimeDays) {
        return false;
      }
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.expeditedLeadTimeDays !== b.expeditedLeadTimeDays) {
      return a.expeditedLeadTimeDays - b.expeditedLeadTimeDays;
    }
    if (a.unitCostPremiumUsd !== b.unitCostPremiumUsd) {
      return a.unitCostPremiumUsd - b.unitCostPremiumUsd;
    }
    return a.vendorKey.localeCompare(b.vendorKey);
  });

  return filtered;
}
