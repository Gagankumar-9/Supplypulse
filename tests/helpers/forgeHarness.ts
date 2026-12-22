import { randomUUID } from 'node:crypto';
import type { DependencyGraphResult } from '../../src/graph/types';
import type { JiraKey } from '../../src/schemas/domain';

export const MOCK_KVS_SORT = { ASC: 'ASC', DESC: 'DESC' } as const;

export const MOCK_KVS_WHERE = {
  equalTo: (value: string | number | boolean) => ({
    condition: 'EQUAL_TO' as const,
    values: [value] as const,
  }),
  beginsWith: (value: string | number) => ({
    condition: 'BEGINS_WITH' as const,
    values: [value] as const,
  }),
};

const ENTITY_INDEX_FIELDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'bom-dependencies': {
    'by-part': 'partNumber',
    'by-supplier': 'supplierKey',
    'by-epic': 'epicKey',
  },
  'blast-radius-snapshots': {
    'by-incident': 'incidentKey',
    'by-severity': 'severity',
  },
  'mitigation-audit-log': {
    'by-target': 'targetAri',
    'by-source': 'source',
  },
  'dlq-jobs': {
    'by-incident': 'incidentKey',
    'by-error': 'errorCode',
  },
};

function deepClone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

/**
 * Stateful in-memory @forge/kvs test double supporting flat KV, Custom Entities,
 * keyPolicy conflict checks, indexed queries, sorting, and cursor pagination.
 */
export class MockKvsStore {
  private readonly flatStore = new Map<string, unknown>();
  private readonly entityStores = new Map<string, Map<string, unknown>>();

  private getEntityMap(entityName: string): Map<string, unknown> {
    let store = this.entityStores.get(entityName);
    if (!store) {
      store = new Map<string, unknown>();
      this.entityStores.set(entityName, store);
    }
    return store;
  }

  public async get<T>(key: string): Promise<T | undefined> {
    const found = this.flatStore.get(key);
    return found === undefined ? undefined : deepClone(found as T);
  }

  public async set<T>(
    key: string,
    value: T,
    options?: { readonly keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
  ): Promise<void> {
    if (options?.keyPolicy === 'FAIL_IF_EXISTS' && this.flatStore.has(key)) {
      throw new Error(`KVS key conflict: key "${key}" already exists.`);
    }
    this.flatStore.set(key, deepClone(value));
  }

  public async delete(key: string): Promise<void> {
    this.flatStore.delete(key);
  }

  public entity<T>(entityName: string) {
    return {
      get: async (key: string): Promise<T | undefined> => {
        const found = this.getEntityMap(entityName).get(key);
        return found === undefined ? undefined : deepClone(found as T);
      },
      set: async (
        key: string,
        value: T,
        options?: { readonly keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
      ): Promise<void> => {
        const store = this.getEntityMap(entityName);
        if (options?.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) {
          throw new Error(`Custom entity "${entityName}" key conflict: "${key}" already exists.`);
        }
        store.set(key, deepClone(value));
      },
      delete: async (key: string): Promise<void> => {
        this.getEntityMap(entityName).delete(key);
      },
      query: () => ({
        index: (indexName: string) => {
          let whereClause:
            | { readonly condition: 'EQUAL_TO' | 'BEGINS_WITH'; readonly values: readonly unknown[] }
            | undefined;
          let sortDir: 'ASC' | 'DESC' | undefined;
          let cursorOffset = 0;
          let limitCount = 50;

          const builder = {
            where: (clause: {
              readonly condition: 'EQUAL_TO' | 'BEGINS_WITH';
              readonly values: readonly unknown[];
            }) => {
              whereClause = clause;
              return builder;
            },
            sort: (dir: 'ASC' | 'DESC') => {
              sortDir = dir;
              return builder;
            },
            cursor: (cursor: string) => {
              const parsed = Number.parseInt(cursor, 10);
              cursorOffset = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
              return builder;
            },
            limit: (limit: number) => {
              limitCount = limit;
              return builder;
            },
            getOne: async (): Promise<{ key: string; value: T } | undefined> => {
              limitCount = 1;
              const page = await builder.getMany();
              return page.results[0];
            },
            getMany: async (): Promise<{
              results: Array<{ key: string; value: T }>;
              nextCursor?: string;
            }> => {
              const field = ENTITY_INDEX_FIELDS[entityName]?.[indexName];
              if (!field) {
                throw new Error(`Unknown index "${indexName}" on entity "${entityName}".`);
              }

              let entries = Array.from(this.getEntityMap(entityName).entries());
              if (whereClause !== undefined) {
                const targetVal = whereClause.values[0];
                entries = entries.filter(([, val]) => {
                  const rec = val as Record<string, unknown>;
                  const raw = rec[field];
                  if (whereClause?.condition === 'BEGINS_WITH') {
                    return typeof raw === 'string' && raw.startsWith(String(targetVal));
                  }
                  return raw === targetVal;
                });
              }

              if (sortDir !== undefined) {
                const factor = sortDir === 'DESC' ? -1 : 1;
                entries.sort(([keyA, valA], [keyB, valB]) => {
                  const aRec = valA as Record<string, unknown>;
                  const bRec = valB as Record<string, unknown>;
                  const cmp = String(aRec[field] ?? '').localeCompare(String(bRec[field] ?? ''));
                  if (cmp !== 0) {
                    return cmp * factor;
                  }
                  return keyA.localeCompare(keyB) * factor;
                });
              }

              const slice = entries.slice(cursorOffset, cursorOffset + limitCount);
              const nextOffset = cursorOffset + limitCount;
              const hasMore = nextOffset < entries.length;

              return {
                results: slice.map(([key, value]) => ({
                  key,
                  value: deepClone(value as T),
                })),
                ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
              };
            },
          };

          return builder;
        },
      }),
    };
  }

  public snapshotKeys(): {
    readonly flat: string[];
    readonly entities: Record<string, string[]>;
  } {
    const entities: Record<string, string[]> = {};
    for (const [entityName, store] of this.entityStores.entries()) {
      entities[entityName] = Array.from(store.keys()).sort();
    }
    return {
      flat: Array.from(this.flatStore.keys()).sort(),
      entities,
    };
  }

  public getRawValue<T>(key: string): T | undefined {
    const found = this.flatStore.get(key);
    return found === undefined ? undefined : deepClone(found as T);
  }

  public getEntityRows<T>(entityName: string): Array<{ readonly key: string; readonly value: T }> {
    const store = this.entityStores.get(entityName);
    if (!store) {
      return [];
    }
    return Array.from(store.entries()).map(([key, value]) => ({
      key,
      value: deepClone(value as T),
    }));
  }

  public reset(): void {
    this.flatStore.clear();
    this.entityStores.clear();
  }

  public createModuleExport() {
    return {
      kvs: {
        get: <T>(key: string) => this.get<T>(key),
        set: <T>(
          key: string,
          value: T,
          options?: { readonly keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
        ) => this.set<T>(key, value, options),
        delete: (key: string) => this.delete(key),
        entity: <T>(entityName: string) => this.entity<T>(entityName),
      },
      Sort: MOCK_KVS_SORT,
      WhereConditions: MOCK_KVS_WHERE,
    };
  }
}

export interface QueuedForgeJob {
  readonly key: string;
  readonly jobId: string;
  readonly body: unknown;
  readonly pushedAt: string;
}

/**
 * Stateful in-memory @forge/events Queue double supporting drain() and error injection.
 */
export class MockForgeQueue {
  private jobs: QueuedForgeJob[] = [];
  public failNextPushWith: Error | undefined;

  public async pushJob(queueKey: string, payload: unknown): Promise<{ jobId: string }> {
    if (this.failNextPushWith) {
      const err = this.failNextPushWith;
      this.failNextPushWith = undefined;
      throw err;
    }

    const items = Array.isArray(payload) ? payload : [payload];
    let firstJobId = '';

    for (const item of items) {
      const rec =
        typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
      const body = rec['body'] !== undefined ? rec['body'] : item;
      const bodyRec =
        typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      const jobId =
        typeof bodyRec['jobId'] === 'string' && bodyRec['jobId'].trim().length > 0
          ? bodyRec['jobId'].trim()
          : randomUUID();

      if (firstJobId.length === 0) {
        firstJobId = jobId;
      }

      this.jobs.push({
        key: queueKey,
        jobId,
        body: deepClone(body),
        pushedAt: new Date().toISOString(),
      });
    }

    return { jobId: firstJobId || randomUUID() };
  }

  public drain(): QueuedForgeJob[] {
    const drained = [...this.jobs];
    this.jobs = [];
    return drained;
  }

  public peek(): ReadonlyArray<QueuedForgeJob> {
    return [...this.jobs];
  }

  public size(): number {
    return this.jobs.length;
  }

  public reset(): void {
    this.jobs = [];
    this.failNextPushWith = undefined;
  }

  public createEventsModule() {
    const parent = this;
    return {
      Queue: class MockQueue {
        private readonly key: string;
        constructor(options: { readonly key: string }) {
          this.key = options.key;
        }
        async push(payload: unknown): Promise<{ jobId: string }> {
          return parent.pushJob(this.key, payload);
        }
      },
    };
  }
}

export interface MockJiraIssue {
  readonly id?: string;
  readonly key: JiraKey;
  readonly fields: {
    readonly summary: string;
    readonly status?: { readonly name: string };
    readonly priority?: { readonly name: string };
    readonly issuetype?: { readonly name: string };
    readonly labels?: string[];
    readonly description?: unknown;
    readonly assignee?: { readonly accountId: string; readonly displayName?: string } | null;
    readonly issuelinks?: Array<{
      readonly type?: { readonly name?: string; readonly outward?: string; readonly inward?: string };
      readonly outwardIssue?: {
        readonly key: string;
        readonly fields?: { readonly summary?: string; readonly status?: { readonly name: string } };
      };
      readonly inwardIssue?: {
        readonly key: string;
        readonly fields?: { readonly summary?: string; readonly status?: { readonly name: string } };
      };
    }>;
  };
}

export interface MockConfluenceSpace {
  readonly id: string;
  readonly key: string;
  readonly name: string;
}

export interface MockConfluencePage {
  readonly id: string;
  readonly title: string;
  readonly spaceId: string;
  readonly spaceKey?: string;
  readonly storageValue: string;
}

export interface MockOutboundCall {
  readonly authMode: 'asUser' | 'asApp';
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

export type GraphMockBehavior =
  | { readonly mode: 'EMPTY' }
  | { readonly mode: 'ERROR'; readonly status: number; readonly message: string; readonly retryAfter?: string }
  | { readonly mode: 'GRAPHQL_ERROR'; readonly statusCode: number; readonly message: string }
  | {
      readonly mode: 'HEALTHY';
      readonly incidentSummary?: string;
      readonly incidentStatus?: string;
      readonly delayDays?: number;
      readonly nodes: DependencyGraphResult['nodes'];
      readonly edges: DependencyGraphResult['edges'];
    };

const ALL_JIRA_PERMISSIONS = [
  'BROWSE_PROJECTS',
  'CREATE_ISSUES',
  'EDIT_ISSUES',
  'ADD_COMMENTS',
  'LINK_ISSUES',
] as const;

function makeMockApiResponse(
  status: number,
  body: unknown,
  headersMap?: Record<string, string>,
) {
  const normalizedHeaders = new Map<string, string>();
  if (headersMap) {
    for (const [k, v] of Object.entries(headersMap)) {
      normalizedHeaders.set(k.toLowerCase(), v);
    }
  }
  const textBody = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : `HTTP ${String(status)}`,
    headers: {
      get: (name: string) => normalizedHeaders.get(name.toLowerCase()) ?? null,
    },
    text: async () => textBody,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  };
}

/**
 * Stateful in-memory Atlassian Cloud HTTP + GraphQL router simulating Jira REST,
 * Confluence REST v2, Teamwork Graph customQuery, and per-user/per-scope RBAC.
 */
export class MockAtlassianRouter {
  public activeUserAccountId: string | undefined = 'acc-admin';
  public outboundCalls: MockOutboundCall[] = [];

  private readonly permissionMatrix = new Map<string, Map<string, boolean>>();
  private readonly jiraIssueStatusOverride = new Map<string, { status: number; message: string }>();
  private readonly issues = new Map<string, MockJiraIssue>();
  public createdIssues: Array<{
    readonly key: string;
    readonly id: string;
    readonly fields: Record<string, unknown>;
  }> = [];
  public issueLinks: Array<Record<string, unknown>> = [];
  private readonly remoteLinks = new Map<string, Array<Record<string, unknown>>>();

  private readonly confluenceSpaces = new Map<string, MockConfluenceSpace>();
  private readonly allowedSpacesByAccount = new Map<string, Set<string>>();
  private readonly confluencePages = new Map<string, MockConfluencePage>();
  public createdPages: MockConfluencePage[] = [];

  private defaultGraphBehavior: GraphMockBehavior = { mode: 'EMPTY' };
  private readonly graphByIncident = new Map<string, GraphMockBehavior>();
  private nextIssueSeq = 900;
  private nextPageSeq = 8000;

  constructor() {
    this.seedDefaults();
  }

  private seedDefaults(): void {
    this.grantPermissions('acc-admin', '*', ALL_JIRA_PERMISSIONS);
    this.grantPermissions('acc-mcp', '*', ALL_JIRA_PERMISSIONS);
    this.grantSpaceAccess('acc-admin', '*');
    this.grantSpaceAccess('acc-mcp', '*');
    this.seedSpace({ id: 'space-ops-1', key: 'OPS', name: 'Supply Chain Operations' });
    this.seedSpace({ id: 'space-eng-1', key: 'ENG', name: 'Engineering Specs' });
  }

  public reset(): void {
    this.activeUserAccountId = 'acc-admin';
    this.outboundCalls = [];
    this.permissionMatrix.clear();
    this.jiraIssueStatusOverride.clear();
    this.issues.clear();
    this.createdIssues = [];
    this.issueLinks = [];
    this.remoteLinks.clear();
    this.confluenceSpaces.clear();
    this.allowedSpacesByAccount.clear();
    this.confluencePages.clear();
    this.createdPages = [];
    this.defaultGraphBehavior = { mode: 'EMPTY' };
    this.graphByIncident.clear();
    this.nextIssueSeq = 900;
    this.nextPageSeq = 8000;
    this.seedDefaults();
  }

  public setActiveUser(accountId: string | undefined): void {
    this.activeUserAccountId = accountId;
  }

  public grantPermissions(
    accountId: string,
    scope: string = '*',
    permissions: ReadonlyArray<string> = ALL_JIRA_PERMISSIONS,
  ): void {
    const key = `${accountId}::${scope}`;
    const permMap = new Map<string, boolean>();
    for (const perm of permissions) {
      permMap.set(perm, true);
    }
    this.permissionMatrix.set(key, permMap);
  }

  public denyPermissions(
    accountId: string,
    scope: string,
    grantedSubset: ReadonlyArray<string> = [],
  ): void {
    const key = `${accountId}::${scope}`;
    const permMap = new Map<string, boolean>();
    for (const perm of ALL_JIRA_PERMISSIONS) {
      permMap.set(perm, grantedSubset.includes(perm));
    }
    this.permissionMatrix.set(key, permMap);
  }

  public setIssueHttpStatusOverride(issueKey: string, status: number, message: string): void {
    this.jiraIssueStatusOverride.set(issueKey, { status, message });
  }

  public clearIssueHttpStatusOverride(issueKey: string): void {
    this.jiraIssueStatusOverride.delete(issueKey);
  }

  public seedIssue(issue: MockJiraIssue): void {
    this.issues.set(issue.key, {
      ...issue,
      id: issue.id ?? `issue-${issue.key}`,
    });
  }

  public addRemoteLink(issueKey: JiraKey, link: Record<string, unknown>): void {
    const list = this.remoteLinks.get(issueKey) ?? [];
    list.push(deepClone(link));
    this.remoteLinks.set(issueKey, list);
  }

  public seedSpace(space: MockConfluenceSpace): void {
    this.confluenceSpaces.set(space.key, space);
  }

  public grantSpaceAccess(accountId: string, spaceKey: string): void {
    let set = this.allowedSpacesByAccount.get(accountId);
    if (!set) {
      set = new Set<string>();
      this.allowedSpacesByAccount.set(accountId, set);
    }
    set.add(spaceKey);
  }

  public seedConfluencePage(page: MockConfluencePage): void {
    this.confluencePages.set(page.id, page);
  }

  public setGraphBehavior(behavior: GraphMockBehavior, incidentKey?: JiraKey): void {
    if (incidentKey !== undefined) {
      this.graphByIncident.set(incidentKey, behavior);
    } else {
      this.defaultGraphBehavior = behavior;
    }
  }

  private resolvePermission(
    accountId: string | undefined,
    permissionKey: string,
    projectKey?: string | null,
    issueKey?: string | null,
  ): boolean {
    if (!accountId) {
      return false;
    }

    if (issueKey) {
      const issueExplicit = this.permissionMatrix.get(`${accountId}::${issueKey}`);
      if (issueExplicit) {
        return issueExplicit.get(permissionKey) === true;
      }
      const derivedProject = issueKey.split('-')[0];
      if (derivedProject) {
        const projMap = this.permissionMatrix.get(`${accountId}::${derivedProject}`);
        if (projMap) {
          return projMap.get(permissionKey) === true;
        }
      }
    }

    if (projectKey) {
      const projMap = this.permissionMatrix.get(`${accountId}::${projectKey}`);
      if (projMap) {
        return projMap.get(permissionKey) === true;
      }
    }

    const wildcard = this.permissionMatrix.get(`${accountId}::*`);
    return wildcard?.get(permissionKey) === true;
  }

  private hasConfluencePageAccess(accountId: string | undefined, page: MockConfluencePage): boolean {
    if (!accountId) {
      return false;
    }
    const allowed = this.allowedSpacesByAccount.get(accountId);
    if (!allowed) {
      return false;
    }
    if (allowed.has('*')) {
      return true;
    }
    if (page.spaceKey && allowed.has(page.spaceKey)) {
      return true;
    }
    for (const space of this.confluenceSpaces.values()) {
      if (space.id === page.spaceId && allowed.has(space.key)) {
        return true;
      }
    }
    return false;
  }

  private async handleJira(
    authMode: 'asUser' | 'asApp',
    rawRoute: unknown,
    init?: { readonly method?: string; readonly body?: string },
  ) {
    const pathStr = String(rawRoute);
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    this.outboundCalls.push({ authMode, method, path: pathStr, body: parsedBody });

    const url = new URL(`https://forge.mock${pathStr.startsWith('/') ? '' : '/'}${pathStr}`);
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/rest/api/3/mypermissions') {
      const perms = (url.searchParams.get('permissions') ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter((p) => p.length > 0);
      const projectKey = url.searchParams.get('projectKey');
      const issueKey = url.searchParams.get('issueKey');
      const account = authMode === 'asUser' ? this.activeUserAccountId : 'system:app';

      const resultPerms: Record<string, { id: string; key: string; havePermission: boolean }> = {};
      for (const perm of perms) {
        resultPerms[perm] = {
          id: perm,
          key: perm,
          havePermission:
            authMode === 'asApp' ||
            this.resolvePermission(account, perm, projectKey, issueKey),
        };
      }
      return makeMockApiResponse(200, { permissions: resultPerms });
    }

    const remoteLinkMatch = /^\/rest\/api\/3\/issue\/([^/]+)\/remotelink$/.exec(pathname);
    if (remoteLinkMatch) {
      const issueKey = remoteLinkMatch[1]!;
      if (
        authMode === 'asUser' &&
        !this.resolvePermission(this.activeUserAccountId, 'BROWSE_PROJECTS', undefined, issueKey)
      ) {
        return makeMockApiResponse(403, { errorMessages: ['Forbidden'] });
      }
      if (method === 'GET') {
        return makeMockApiResponse(200, this.remoteLinks.get(issueKey) ?? []);
      }
      if (method === 'POST') {
        const list = this.remoteLinks.get(issueKey) ?? [];
        const entry = { id: list.length + 1, ...(parsedBody ?? {}) };
        list.push(entry);
        this.remoteLinks.set(issueKey, list);
        return makeMockApiResponse(201, { id: entry.id });
      }
    }

    const issueMatch = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && issueMatch) {
      const issueKey = issueMatch[1]!;
      const statusOverride = this.jiraIssueStatusOverride.get(issueKey);
      if (statusOverride) {
        return makeMockApiResponse(statusOverride.status, {
          errorMessages: [statusOverride.message],
        });
      }

      if (
        authMode === 'asUser' &&
        !this.resolvePermission(this.activeUserAccountId, 'BROWSE_PROJECTS', undefined, issueKey)
      ) {
        return makeMockApiResponse(403, { errorMessages: ['Forbidden'] });
      }

      const issue = this.issues.get(issueKey);
      if (!issue) {
        return makeMockApiResponse(404, { errorMessages: [`Issue ${issueKey} not found`] });
      }
      return makeMockApiResponse(200, issue);
    }

    if (method === 'POST' && pathname === '/rest/api/3/issue') {
      const fields = (parsedBody?.['fields'] as Record<string, unknown> | undefined) ?? {};
      const projectRec = fields['project'] as { key?: string } | undefined;
      const projectKey = projectRec?.key ?? 'SUP';

      if (
        authMode === 'asUser' &&
        !this.resolvePermission(this.activeUserAccountId, 'CREATE_ISSUES', projectKey, undefined)
      ) {
        return makeMockApiResponse(403, { errorMessages: ['CREATE_ISSUES permission required'] });
      }

      this.nextIssueSeq += 1;
      const newKey = `${projectKey}-${this.nextIssueSeq}` as JiraKey;
      const newId = String(10_000 + this.nextIssueSeq);
      const created = { key: newKey, id: newId, fields: deepClone(fields) };
      this.createdIssues.push(created);

      this.issues.set(newKey, {
        id: newId,
        key: newKey,
        fields: {
          summary: String(fields['summary'] ?? newKey),
          status: { name: 'To Do' },
          ...(Array.isArray(fields['labels']) ? { labels: fields['labels'] as string[] } : {}),
        },
      });

      return makeMockApiResponse(201, { id: newId, key: newKey });
    }

    if (method === 'POST' && pathname === '/rest/api/3/issueLink') {
      if (parsedBody) {
        this.issueLinks.push(deepClone(parsedBody));
      }
      return makeMockApiResponse(201, {});
    }

    return makeMockApiResponse(404, { errorMessages: [`Unhandled Jira route ${method} ${pathname}`] });
  }

  private async handleConfluence(
    authMode: 'asUser' | 'asApp',
    rawRoute: unknown,
    init?: { readonly method?: string; readonly body?: string },
  ) {
    const pathStr = String(rawRoute);
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    this.outboundCalls.push({ authMode, method, path: pathStr, body: parsedBody });

    const url = new URL(`https://forge.mock${pathStr.startsWith('/') ? '' : '/'}${pathStr}`);
    const pathname = url.pathname;

    if (method === 'GET' && pathname === '/wiki/api/v2/spaces') {
      const requestedKeys = (url.searchParams.get('keys') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const allowed = this.activeUserAccountId
        ? this.allowedSpacesByAccount.get(this.activeUserAccountId)
        : undefined;

      const results = Array.from(this.confluenceSpaces.values()).filter((space) => {
        if (requestedKeys.length > 0 && !requestedKeys.includes(space.key)) {
          return false;
        }
        return Boolean(allowed && (allowed.has('*') || allowed.has(space.key)));
      });

      return makeMockApiResponse(200, { results });
    }

    const pageMatch = /^\/wiki\/api\/v2\/pages\/([^/]+)$/.exec(pathname);
    if (method === 'GET' && pageMatch) {
      const pageId = pageMatch[1]!;
      const page = this.confluencePages.get(pageId);
      if (!page) {
        return makeMockApiResponse(404, { message: `Page ${pageId} not found` });
      }
      if (authMode === 'asUser' && !this.hasConfluencePageAccess(this.activeUserAccountId, page)) {
        return makeMockApiResponse(403, { message: 'Confluence page access denied' });
      }
      return makeMockApiResponse(200, {
        id: page.id,
        title: page.title,
        spaceId: page.spaceId,
        body: {
          storage: {
            value: page.storageValue,
          },
        },
      });
    }

    if (method === 'POST' && pathname === '/wiki/api/v2/pages') {
      const spaceId = String(parsedBody?.['spaceId'] ?? 'space-ops-1');
      const title = String(parsedBody?.['title'] ?? 'War Room');
      const storageValue = String(
        ((parsedBody?.['body'] as Record<string, unknown> | undefined)?.[
          'value'
        ] as string | undefined) ?? '',
      );
      const space = Array.from(this.confluenceSpaces.values()).find((s) => s.id === spaceId);
      const spaceKey = space?.key ?? 'OPS';

      this.nextPageSeq += 1;
      const newPageId = String(this.nextPageSeq);
      const created: MockConfluencePage = {
        id: newPageId,
        title,
        spaceId,
        spaceKey,
        storageValue,
      };
      this.confluencePages.set(newPageId, created);
      this.createdPages.push(created);

      return makeMockApiResponse(201, {
        id: newPageId,
        title,
        spaceId,
        _links: {
          base: 'https://voltdrive.atlassian.net/wiki',
          webui: `/spaces/${spaceKey}/pages/${newPageId}`,
        },
      });
    }

    return makeMockApiResponse(404, { message: `Unhandled Confluence route ${method} ${pathname}` });
  }

  private async handleGraph(
    authMode: 'asUser' | 'asApp',
    _query: string,
    variables?: Record<string, unknown>,
  ) {
    this.outboundCalls.push({
      authMode,
      method: 'POST',
      path: '/gateway/api/graphql',
      body: variables,
    });

    const rawParams =
      typeof variables?.['params'] === 'object' && variables['params'] !== null
        ? (variables['params'] as Record<string, unknown>)
        : {};
    const incidentKey = typeof rawParams['incidentKey'] === 'string' ? rawParams['incidentKey'] : '';

    if (
      authMode === 'asUser' &&
      incidentKey.length > 0 &&
      !this.resolvePermission(this.activeUserAccountId, 'BROWSE_PROJECTS', undefined, incidentKey)
    ) {
      return makeMockApiResponse(403, { message: 'Forbidden by Teamwork Graph RBAC' });
    }

    const behavior =
      (incidentKey ? this.graphByIncident.get(incidentKey) : undefined) ??
      this.defaultGraphBehavior;

    if (behavior.mode === 'ERROR') {
      const headers =
        behavior.retryAfter !== undefined ? { 'retry-after': behavior.retryAfter } : undefined;
      return makeMockApiResponse(behavior.status, { message: behavior.message }, headers);
    }

    if (behavior.mode === 'GRAPHQL_ERROR') {
      return makeMockApiResponse(200, {
        data: { teamworkGraph: { customQuery: null } },
        errors: [
          {
            message: behavior.message,
            extensions: { statusCode: behavior.statusCode },
          },
        ],
      });
    }

    if (behavior.mode === 'EMPTY') {
      return makeMockApiResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              incident: { key: incidentKey || 'SUP-101' },
              nodes: [],
              edges: [],
            },
          },
        },
      });
    }

    return makeMockApiResponse(200, {
      data: {
        teamworkGraph: {
          customQuery: {
            incident: {
              key: incidentKey,
              ...(behavior.incidentSummary !== undefined
                ? { summary: behavior.incidentSummary }
                : {}),
              ...(behavior.incidentStatus !== undefined
                ? { status: behavior.incidentStatus }
                : {}),
              ...(behavior.delayDays !== undefined ? { delayDays: behavior.delayDays } : {}),
            },
            nodes: behavior.nodes,
            edges: behavior.edges,
          },
        },
      },
    });
  }

  public createApiModule() {
    const route = (strings: TemplateStringsArray, ...values: unknown[]) => {
      let result = '';
      for (let i = 0; i < strings.length; i += 1) {
        result += strings[i] ?? '';
        if (i < values.length) {
          result += String(values[i] ?? '');
        }
      }
      return { value: result, toString: () => result };
    };

    const api = {
      asUser: () => ({
        requestJira: (r: unknown, init?: { method?: string; body?: string }) =>
          this.handleJira('asUser', r, init),
        requestConfluence: (r: unknown, init?: { method?: string; body?: string }) =>
          this.handleConfluence('asUser', r, init),
        requestGraph: (q: string, vars?: Record<string, unknown>) =>
          this.handleGraph('asUser', q, vars),
      }),
      asApp: () => ({
        requestJira: (r: unknown, init?: { method?: string; body?: string }) =>
          this.handleJira('asApp', r, init),
        requestConfluence: (r: unknown, init?: { method?: string; body?: string }) =>
          this.handleConfluence('asApp', r, init),
        requestGraph: (q: string, vars?: Record<string, unknown>) =>
          this.handleGraph('asApp', q, vars),
      }),
    };

    return { default: api, route };
  }
}

export interface ResolverTestRequest<TPayload = Record<string, unknown>> {
  readonly payload: TPayload;
  readonly context: {
    readonly accountId?: string;
    readonly cloudId?: string;
    readonly moduleKey?: string;
    readonly extension?: {
      readonly project?: { readonly key: string };
      readonly issue?: { readonly key: string };
    };
  };
}

export function createResolverRequest<TPayload = Record<string, unknown>>(
  accountId: string | undefined,
  cloudId: string | undefined,
  payload: TPayload,
  extraContext?: {
    readonly moduleKey?: string;
    readonly projectKey?: string;
    readonly issueKey?: string;
  },
): ResolverTestRequest<TPayload> {
  return {
    payload,
    context: {
      ...(accountId !== undefined ? { accountId } : {}),
      ...(cloudId !== undefined ? { cloudId } : {}),
      ...(extraContext?.moduleKey !== undefined ? { moduleKey: extraContext.moduleKey } : {}),
      ...(extraContext?.projectKey !== undefined || extraContext?.issueKey !== undefined
        ? {
            extension: {
              ...(extraContext.projectKey !== undefined
                ? { project: { key: extraContext.projectKey } }
                : {}),
              ...(extraContext.issueKey !== undefined
                ? { issue: { key: extraContext.issueKey } }
                : {}),
            },
          }
        : {}),
    },
  };
}

export function createActionContext(
  accountId: string | undefined,
  cloudId: string | undefined,
  moduleKey?: string,
): {
  readonly accountId?: string;
  readonly cloudId?: string;
  readonly moduleKey?: string;
} {
  return {
    ...(accountId !== undefined ? { accountId } : {}),
    ...(cloudId !== undefined ? { cloudId } : {}),
    ...(moduleKey !== undefined ? { moduleKey } : {}),
  };
}

export interface ForgeHarness {
  readonly kvs: MockKvsStore;
  readonly queue: MockForgeQueue;
  readonly router: MockAtlassianRouter;
  invokeResolver<TResponse = unknown>(
    definitionsFn: (
      invokePayload: {
        call: { functionKey: string; payload?: unknown; jobId?: string };
        context: Record<string, unknown>;
      },
      backendRuntimePayload?: Record<string, unknown>,
    ) => Promise<unknown>,
    functionKey: string,
    req: ResolverTestRequest<unknown>,
  ): Promise<TResponse>;
  invokeAction<TResponse = unknown>(
    actionFn: (payload: unknown, context?: unknown) => Promise<TResponse>,
    payload: unknown,
    context: ReturnType<typeof createActionContext>,
  ): Promise<TResponse>;
  resetAll(): void;
}

export function createForgeHarness(): ForgeHarness {
  const kvs = new MockKvsStore();
  const queue = new MockForgeQueue();
  const router = new MockAtlassianRouter();

  return {
    kvs,
    queue,
    router,
    async invokeResolver<TResponse = unknown>(
      definitionsFn: (
        invokePayload: {
          call: { functionKey: string; payload?: unknown; jobId?: string };
          context: Record<string, unknown>;
        },
        backendRuntimePayload?: Record<string, unknown>,
      ) => Promise<unknown>,
      functionKey: string,
      req: ResolverTestRequest<unknown>,
    ): Promise<TResponse> {
      router.setActiveUser(req.context.accountId);
      const runtimePayload =
        req.context.accountId !== undefined
          ? { principal: { accountId: req.context.accountId } }
          : undefined;
      return (await definitionsFn(
        {
          call: { functionKey, payload: req.payload },
          context: req.context as Record<string, unknown>,
        },
        runtimePayload,
      )) as TResponse;
    },
    async invokeAction<TResponse = unknown>(
      actionFn: (payload: unknown, context?: unknown) => Promise<TResponse>,
      payload: unknown,
      context: ReturnType<typeof createActionContext>,
    ): Promise<TResponse> {
      router.setActiveUser(context.accountId);
      return actionFn(payload, context);
    },
    resetAll(): void {
      kvs.reset();
      queue.reset();
      router.reset();
    },
  };
}

let sharedHarness: ForgeHarness | undefined;

export function getTestHarness(): ForgeHarness {
  if (!sharedHarness) {
    sharedHarness = createForgeHarness();
  }
  return sharedHarness;
}
