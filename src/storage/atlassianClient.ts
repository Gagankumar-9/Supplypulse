import api, { type APIResponse, type RequestInit, type Route } from '@forge/api';

export interface AtlassianApiResponse<T> {
  readonly status: number;
  readonly data: T;
}

export class AtlassianApiError extends Error {
  public readonly status: number;
  public readonly endpoint: string;
  public readonly retryAfterSeconds: number | null;
  public readonly retryAfterMs?: number;

  constructor(
    message: string,
    status: number,
    endpoint: string,
    retryAfterSeconds: number | null = null,
    options?: ErrorOptions & { readonly retryAfterMs?: number },
  ) {
    super(message, options);
    this.name = 'AtlassianApiError';
    this.status = status;
    this.endpoint = endpoint;
    this.retryAfterSeconds = retryAfterSeconds;

    const resolvedRetryAfterMs =
      options?.retryAfterMs ??
      (retryAfterSeconds !== null ? Math.round(retryAfterSeconds * 1_000) : undefined);
    if (resolvedRetryAfterMs !== undefined) {
      this.retryAfterMs = resolvedRetryAfterMs;
    }
  }
}

function hasHeaderCaseInsensitive(headers: Record<string, string>, target: string): boolean {
  const normalizedTarget = target.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === normalizedTarget);
}

function buildRequestInit(init?: RequestInit): RequestInit {
  const headers: Record<string, string> = {
    ...(init?.headers ?? {}),
    Accept: 'application/json',
  };

  if (init?.body !== undefined && !hasHeaderCaseInsensitive(headers, 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }

  return {
    ...init,
    headers,
  };
}

export function parseRetryAfterHeaderMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.round(seconds * 1_000);
    }
    return undefined;
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.max(0, parsedDateMs - nowMs);
  }

  return undefined;
}

async function parseApiResponse<T>(
  response: APIResponse,
  endpointLabel: string,
): Promise<AtlassianApiResponse<T>> {
  if (!response.ok) {
    let errorSnippet = '';
    try {
      const rawErrorText = await response.text();
      errorSnippet = rawErrorText.slice(0, 240);
    } catch {
      errorSnippet = response.statusText;
    }
    const retryAfterMs = parseRetryAfterHeaderMs(response.headers.get('retry-after'));
    const retryAfterSeconds =
      retryAfterMs !== undefined ? Math.ceil(retryAfterMs / 1_000) : null;

    throw new AtlassianApiError(
      `Atlassian API request failed (${String(response.status)}) on ${endpointLabel}: ${errorSnippet}`,
      response.status,
      endpointLabel,
      retryAfterSeconds,
      retryAfterMs !== undefined ? { retryAfterMs } : undefined,
    );
  }

  if (response.status === 204) {
    return {
      status: response.status,
      data: undefined as T,
    };
  }

  const rawBody = await response.text();
  if (rawBody.trim().length === 0) {
    return {
      status: response.status,
      data: undefined as T,
    };
  }

  try {
    const parsed = JSON.parse(rawBody) as T;
    return {
      status: response.status,
      data: parsed,
    };
  } catch (err) {
    throw new AtlassianApiError(
      `Failed to parse JSON response from ${endpointLabel}`,
      response.status,
      endpointLabel,
      null,
      { cause: err },
    );
  }
}

/**
 * Executes a Jira REST API call under the invoking user's permissions (`api.asUser()`).
 * Enforces zero-trust privilege isolation for UI, Rovo, and MCP requests.
 */
export async function requestJiraAsUser<T>(
  path: Route,
  init?: RequestInit,
): Promise<AtlassianApiResponse<T>> {
  const requestInit = buildRequestInit(init);
  const response = await api.asUser().requestJira(path, requestInit);
  return parseApiResponse<T>(response, `jira:${path.value}`);
}

/**
 * Executes a Confluence REST API call under the invoking user's permissions (`api.asUser()`).
 * Enforces zero-trust privilege isolation for UI, Rovo, and MCP requests.
 */
export async function requestConfluenceAsUser<T>(
  path: Route,
  init?: RequestInit,
): Promise<AtlassianApiResponse<T>> {
  const requestInit = buildRequestInit(init);
  const response = await api.asUser().requestConfluence(path, requestInit);
  return parseApiResponse<T>(response, `confluence:${path.value}`);
}

/**
 * Executes an Atlassian GraphQL / Teamwork Graph request (`/gateway/api/graphql`)
 * strictly under the invoking user's context (`api.asUser().requestGraph(...)`).
 */
export async function requestGraphAsUser<T>(
  query: string,
  variables?: Record<string, unknown>,
): Promise<AtlassianApiResponse<T>> {
  const trimmedQuery = query.trim();
  if (trimmedQuery.length === 0) {
    throw new AtlassianApiError('GraphQL query must not be empty.', 400, 'graphql:/graphql');
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };

  const response = await api.asUser().requestGraph(trimmedQuery, variables, headers);
  return parseApiResponse<T>(response, 'graphql:/graphql');
}

/**
 * Executes a Jira REST API call under the app service account (`api.asApp()`).
 *
 * @security WARNING: ONLY invoke this helper from background Forge Triggers or Async Queue
 * consumers where no interactive user context exists. NEVER call this from UI resolvers,
 * Rovo Agent actions, or Rovo MCP tools—doing so bypasses per-user Jira ACLs.
 */
export async function requestJiraAsApp<T>(
  path: Route,
  init?: RequestInit,
): Promise<AtlassianApiResponse<T>> {
  const requestInit = buildRequestInit(init);
  const response = await api.asApp().requestJira(path, requestInit);
  return parseApiResponse<T>(response, `jira-as-app:${path.value}`);
}
