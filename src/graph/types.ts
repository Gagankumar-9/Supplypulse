import type { BomDependency, JiraKey } from '../schemas/domain';

export type GraphNodeType =
  | 'INCIDENT'
  | 'SUPPLIER'
  | 'PART'
  | 'BOM_DOC'
  | 'EPIC'
  | 'OWNER';

export type GraphEdgeRelation =
  | 'IMPACTS_PART'
  | 'SUPPLIED_BY'
  | 'DOCUMENTED_IN'
  | 'BLOCKS_EPIC'
  | 'OWNED_BY';

export interface GraphNode {
  readonly id: string;
  readonly ari: string;
  readonly type: GraphNodeType;
  readonly key: string;
  readonly label: string;
  readonly metadata: Record<string, string | number | boolean>;
}

export interface GraphEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly relation: GraphEdgeRelation;
}

export type GraphDataSource = 'TEAMWORK_GRAPH' | 'REST_FALLBACK' | 'KVS_HYBRID';

export interface DependencyGraphResult {
  readonly incidentKey: JiraKey;
  readonly incidentSummary: string;
  readonly incidentStatus: string;
  readonly delayDays: number;
  readonly nodes: GraphNode[];
  readonly edges: GraphEdge[];
  readonly bomDependencies: BomDependency[];
  readonly dataSource: GraphDataSource;
  readonly cached: boolean;
  readonly fetchedAt: string;
  readonly latencyMs: number;
  readonly degradedReason?: string;
}

export class GraphAccumulator {
  private readonly nodeMap = new Map<string, GraphNode>();
  private readonly edgeMap = new Map<string, GraphEdge>();

  public addNode(node: GraphNode): void {
    const existing = this.nodeMap.get(node.id);
    if (!existing) {
      this.nodeMap.set(node.id, node);
      return;
    }
    this.nodeMap.set(node.id, {
      ...existing,
      label: node.label || existing.label,
      metadata: { ...existing.metadata, ...node.metadata },
    });
  }

  public addEdge(edge: GraphEdge): void {
    if (!this.edgeMap.has(edge.id)) {
      this.edgeMap.set(edge.id, edge);
    }
  }

  public getNodes(): GraphNode[] {
    return [...this.nodeMap.values()];
  }

  public getEdges(): GraphEdge[] {
    return [...this.edgeMap.values()];
  }
}

export function dedupeBomDependencies(records: ReadonlyArray<BomDependency>): BomDependency[] {
  const seen = new Map<string, BomDependency>();
  for (const rec of records) {
    const compositeKey = `${rec.partNumber}::${rec.supplierKey}::${rec.epicKey}`;
    if (!seen.has(compositeKey)) {
      seen.set(compositeKey, rec);
    }
  }
  return [...seen.values()];
}
