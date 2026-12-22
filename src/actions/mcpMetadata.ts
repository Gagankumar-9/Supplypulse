import { ACTION_KEYS } from '../config/constants';

export type McpToolKey =
  | 'analyze-blast-radius'
  | 'find-alternate-vendors'
  | 'create-war-room-page'
  | 'create-recovery-tasks';

export type McpHandlerExport =
  | 'analyzeBlastRadius'
  | 'findAlternateVendors'
  | 'createWarRoomPage'
  | 'createRecoveryTasks';

export interface McpToolInputField {
  readonly name: string;
  readonly type: 'string' | 'integer';
  readonly required: boolean;
  readonly description: string;
}

export interface McpToolContract {
  readonly toolKey: McpToolKey;
  readonly handlerExport: McpHandlerExport;
  readonly displayName: string;
  readonly actionVerb: 'GET' | 'CREATE';
  readonly readOnly: boolean;
  readonly requiresUserConfirmation: boolean;
  readonly requiredPermissions: ReadonlyArray<string>;
  readonly description: string;
  readonly inputFields: ReadonlyArray<McpToolInputField>;
  readonly examplePrompt: string;
}

export const MCP_SERVER_METADATA = {
  serverKey: 'supplypulse-mcp',
  serverName: 'SupplyPulse MCP',
  rovoTag: 'supplypulse',
  endpointTemplate: 'https://mcp.atlassian.com/forge/<app-uuid>',
  authModel: 'OAuth 2.0 / api.asUser() Zero-Trust Pass-Through',
  zeroExternalEgress: true,
} as const;

export const MCP_RESPONSE_LIMITS = {
  MAX_ARRAY_ITEMS: 20,
  MAX_SUMMARY_CHARS: 1200,
} as const;

export const MCP_TOOL_CONTRACTS: readonly McpToolContract[] = [
  {
    toolKey: ACTION_KEYS.ANALYZE_BLAST_RADIUS,
    handlerExport: 'analyzeBlastRadius',
    displayName: 'Analyze Blast Radius',
    actionVerb: 'GET',
    readOnly: true,
    requiresUserConfirmation: false,
    requiredPermissions: ['BROWSE_PROJECTS (Jira issue)'],
    description:
      'Compute downstream BOM dependencies, impacted epics, units at risk, and revenue at risk for a Jira disruption incident.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key of the supply disruption incident (e.g., SUP-101).',
      },
      {
        name: 'delayDaysOverride',
        type: 'integer',
        required: false,
        description: 'Optional what-if delay duration in days to override the incident default.',
      },
    ],
    examplePrompt:
      'Analyze the blast radius for Jira incident SUP-101 and report impacted parts, epics, units at risk, and USD exposure.',
  },
  {
    toolKey: ACTION_KEYS.FIND_ALTERNATE_VENDORS,
    handlerExport: 'findAlternateVendors',
    displayName: 'Find Alternate Vendors',
    actionVerb: 'GET',
    readOnly: true,
    requiresUserConfirmation: false,
    requiredPermissions: ['BROWSE_PROJECTS (Jira project/site)', 'Confluence page read as user'],
    description:
      'Search qualified alternate suppliers and lead-time/margin tradeoffs for a given BOM part number.',
    inputFields: [
      {
        name: 'partNumber',
        type: 'string',
        required: true,
        description: 'Bill-of-Materials part number experiencing disruption (e.g., BOM-MCU-7740).',
      },
      {
        name: 'maxLeadTimeDays',
        type: 'integer',
        required: false,
        description: 'Optional maximum acceptable supplier lead time in days.',
      },
    ],
    examplePrompt:
      'Find qualified alternate vendors for BOM-MCU-7740 with a maximum lead time of 10 days.',
  },
  {
    toolKey: ACTION_KEYS.CREATE_WAR_ROOM_PAGE,
    handlerExport: 'createWarRoomPage',
    displayName: 'Create War Room Page',
    actionVerb: 'CREATE',
    readOnly: false,
    requiresUserConfirmation: true,
    requiredPermissions: [
      'BROWSE_PROJECTS (Jira issue)',
      'Confluence space read & page create as user',
    ],
    description:
      'Create a structured Confluence war-room coordination page summarizing blast radius and mitigation owners.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key for the disruption incident.',
      },
      {
        name: 'spaceKey',
        type: 'string',
        required: true,
        description: 'Target Confluence space key where the war-room page will be created.',
      },
      {
        name: 'title',
        type: 'string',
        required: false,
        description: 'Optional custom title for the Confluence war-room page.',
      },
    ],
    examplePrompt:
      'Create a Confluence war-room page in space OPS summarizing the blast radius and alternate vendors for SUP-101.',
  },
  {
    toolKey: ACTION_KEYS.CREATE_RECOVERY_TASKS,
    handlerExport: 'createRecoveryTasks',
    displayName: 'Create Recovery Tasks',
    actionVerb: 'CREATE',
    readOnly: false,
    requiresUserConfirmation: true,
    requiredPermissions: [
      'BROWSE_PROJECTS (Jira issue)',
      'CREATE_ISSUES (Jira project)',
    ],
    description:
      'Create prioritized Jira recovery subtasks linked to a disruption incident and impacted downstream epics.',
    inputFields: [
      {
        name: 'incidentKey',
        type: 'string',
        required: true,
        description: 'Jira issue key for the parent disruption incident.',
      },
      {
        name: 'targetVendorKey',
        type: 'string',
        required: false,
        description: 'Optional selected alternate supplier key to include in recovery task details.',
      },
    ],
    examplePrompt:
      'Create Jira recovery tasks for SUP-101 targeting alternate vendor VENDOR-ALT-FAST.',
  },
] as const;

const CONTRACT_BY_KEY: ReadonlyMap<string, McpToolContract> = new Map(
  MCP_TOOL_CONTRACTS.map((contract) => [contract.toolKey, contract]),
);

const TOOL_KEY_BY_ACTION_NAME: Readonly<Record<string, McpToolKey>> = {
  ANALYZE_BLAST_RADIUS: ACTION_KEYS.ANALYZE_BLAST_RADIUS,
  FIND_ALTERNATE_VENDORS: ACTION_KEYS.FIND_ALTERNATE_VENDORS,
  CREATE_WAR_ROOM_PAGE: ACTION_KEYS.CREATE_WAR_ROOM_PAGE,
  CREATE_RECOVERY_TASKS: ACTION_KEYS.CREATE_RECOVERY_TASKS,
};

export function getMcpToolContract(toolKey: string): McpToolContract | undefined {
  return CONTRACT_BY_KEY.get(toolKey);
}

export function resolveMcpToolKeyFromActionName(actionName: string): McpToolKey | undefined {
  return TOOL_KEY_BY_ACTION_NAME[actionName];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

const MAX_BOUND_DEPTH = 6;

/**
 * Recursively bounds array lengths in MCP tool responses (depth-capped and cycle-safe)
 * so external MCP clients cannot overflow context windows on large BOM graphs while
 * preserving aggregate scalar KPIs intact.
 */
export function boundMcpPayload<T>(
  data: T,
  maxItems: number = MCP_RESPONSE_LIMITS.MAX_ARRAY_ITEMS,
): {
  readonly data: T;
  readonly truncated: boolean;
  readonly truncatedFields: string[];
} {
  const effectiveMaxItems = Math.max(1, Math.trunc(maxItems));
  const truncatedFields: string[] = [];
  const activeAncestors = new WeakSet<object>();

  function walk(value: unknown, fieldPath: string, depth: number): unknown {
    if (value === null || typeof value !== 'object') {
      return value;
    }

    if (depth >= MAX_BOUND_DEPTH) {
      if (Array.isArray(value) && value.length > effectiveMaxItems) {
        truncatedFields.push(fieldPath || '<root>');
        return value.slice(0, effectiveMaxItems);
      }
      return value;
    }

    if (activeAncestors.has(value)) {
      return '[Circular]';
    }

    activeAncestors.add(value);
    try {
      if (Array.isArray(value)) {
        const sliced =
          value.length > effectiveMaxItems ? value.slice(0, effectiveMaxItems) : value;
        if (value.length > effectiveMaxItems) {
          truncatedFields.push(fieldPath || '<root>');
        }
        return sliced.map((item, idx) =>
          walk(item, fieldPath ? `${fieldPath}[${idx}]` : `[${idx}]`, depth + 1),
        );
      }

      if (isPlainObject(value)) {
        const out: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value)) {
          const nextPath = fieldPath ? `${fieldPath}.${key}` : key;
          out[key] = walk(child, nextPath, depth + 1);
        }
        return out;
      }

      return value;
    } finally {
      activeAncestors.delete(value);
    }
  }

  const bounded = walk(data, '', 0) as T;
  return {
    data: bounded,
    truncated: truncatedFields.length > 0,
    truncatedFields,
  };
}

/**
 * Generates a secret-free MCP client configuration snippet for Claude Desktop / Cursor / VS Code.
 */
export function buildMcpClientConfigSnippet(appUuid?: string): string {
  const trimmed = appUuid?.trim();
  const safeUuid =
    trimmed && trimmed.length > 0 ? trimmed : 'REPLACE_WITH_FORGE_APP_UUID';
  const endpoint = `https://mcp.atlassian.com/forge/${safeUuid}`;

  return JSON.stringify(
    {
      mcpServers: {
        supplypulse: {
          name: MCP_SERVER_METADATA.serverName,
          url: endpoint,
          transport: 'streamable-http',
          auth: {
            mode: 'oauth2-atlassian-cloud',
            note: 'Authenticate interactively via Atlassian OAuth 2.0 (no static API keys or tokens).',
          },
        },
      },
    },
    null,
    2,
  );
}
