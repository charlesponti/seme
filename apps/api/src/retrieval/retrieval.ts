// src/retrieval/retrieval.ts — Retrieval (08-retrieval.md, improved)

import { vectorMaxDistance } from '../config.js';
import { Storage } from '../storage/storage.js';
import { effectiveConfidence } from '../confidence/confidence.js';
import { GraphStore } from '../graph/graph-store.js';
import { EmbeddingProvider } from '../embeddings/embedding-provider.js';

export interface RetrievalContext {
  identity_core_ref: string;
  profile_text: string;
  procedural_rules: { id: string; rule_text: string; priority: string }[];
  memories: {
    id: string;
    kind: string;
    slot: string | null;
    value_text: string;
    source_type: string;
    confidence: number;
    observed_at: string;
    valid_from: string;
    valid_to: string | null;
  }[];
  episodes: { id: string; summary: string; started_at: string }[];
  abstain: boolean;
  graph_summary?: {
    entities: { name: string; type: string; mention_count: number }[];
    relationships: { source: string; relation_type: string; target: string }[];
  };
}

const RELEVANCE_FLOOR = 0.15;

// Candidates from each signal are ranked, then fused with weighted reciprocal-rank fusion.
// Vector similarity is the strongest signal on natural-language questions, so it dominates; word
// matches only nudge ties. (Weighting bm25 full-text search measurably lowered hit@1 on our eval.)
const RRF_K = 60;
const WEIGHT_VECTOR = 8;
const WEIGHT_KEYWORD = 0.25;
const SIGNAL_LIMIT = 30;
// As-of queries search a bigger slice of the vector index, since the pool includes superseded rows.
const VEC_LIMIT_HISTORICAL = 300;
const MAX_RESULTS = 20;

// Question filler that would otherwise "match" half the store.
const STOPWORDS = new Set(
  (
    'the and for are but not you your yours our ours his her its their them they this that these those what when where which who whom whose why how ' +
    'does did doing done has have had having was were been being can could would should will shall may might must about into over under from with without ' +
    'than then there here also just very much many any some all each every other another such only own same too out off per via get got use used using ' +
    'tell show give find list know like'
  ).split(' '),
);

function queryTerms(message: string): string[] {
  const terms = message
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(terms)];
}

export class RetrievalEngine {
  private storage: Storage;
  private graphStore: GraphStore;
  private embeddingProvider: EmbeddingProvider | null;

  constructor(storage: Storage, graphStore?: GraphStore, embeddingProvider?: EmbeddingProvider) {
    this.storage = storage;
    this.graphStore = graphStore || new GraphStore(storage);
    this.embeddingProvider = embeddingProvider || null;
  }

  async retrieve(
    sessionId: string,
    userMessage: string,
    timeRangeHint?: {
      from?: string;
      to?: string;
      historical?: boolean;
      since?: string;
      before?: string;
      asOf?: string;
    },
  ): Promise<RetrievalContext> {
    const now = new Date().toISOString();
    const isHistorical = timeRangeHint?.historical === true;

    // Identity core
    const identityCore = this.storage.read((db: any) => {
      return db
        .prepare('SELECT id, rendered_text FROM identity_core WHERE id = ?')
        .get('singleton') as { id: string; rendered_text: string } | undefined;
    });

    // Profile
    const profile = this.storage.read((db: any) => {
      return db.prepare('SELECT rendered_text FROM profile WHERE id = ?').get('singleton') as
        | { rendered_text: string }
        | undefined;
    });

    // Procedural rules (active, ordered by priority)
    const rules = this.storage.read((db: any) => {
      return db
        .prepare(`
        SELECT * FROM procedural_rules WHERE status = 'active'
        ORDER BY CASE priority WHEN 'boundary' THEN 1 WHEN 'preference' THEN 2 WHEN 'style' THEN 3 END
      `)
        .all() as any[];
    });

    // All active memories (with temporal filtering)
    // Historical (as-of) queries score against what was true on that date, so the pool is every
    // memory observed by then and still valid then, including ones superseded since. Decay is
    // measured at that date too, not today.
    const asOfTs = isHistorical ? timeRangeHint?.asOf || timeRangeHint?.to || now : undefined;
    const fromTs = timeRangeHint?.from;
    const toTs = timeRangeHint?.to;
    let sql = isHistorical
      ? `SELECT * FROM memories WHERE status IN ('active', 'superseded')
           AND observed_at <= ? AND (valid_to IS NULL OR valid_to > ?)`
      : `SELECT * FROM memories WHERE status = 'active' AND valid_to IS NULL`;
    const params: any[] = isHistorical ? [asOfTs, asOfTs] : [];
    if (fromTs) {
      sql += ' AND observed_at >= ?';
      params.push(fromTs);
    }
    if (toTs) {
      sql += ' AND observed_at <= ?';
      params.push(toTs);
    }
    const allActive = this.storage.read((db: any) => {
      return db.prepare(sql).all(...params) as any[];
    });
    const scoredAt = asOfTs || now;

    // Hybrid retrieval: each signal produces a ranked list, fused into one relevance score per memory
    const candidateIds = new Set<string>();
    const relevance = new Map<string, number>();
    const fuse = (ids: string[], weight: number) => {
      ids.forEach((id, i) => {
        candidateIds.add(id);
        relevance.set(id, (relevance.get(id) || 0) + weight / (RRF_K + i));
      });
    };
    const terms = queryTerms(userMessage);

    // 1. Content-word match, memories hitting more distinct query words first
    if (terms.length > 0) {
      const hits: { id: string; n: number }[] = [];
      for (const m of allActive) {
        const text = `${m.subject} ${m.predicate} ${m.value_text}`.toLowerCase();
        const n = terms.filter((w) => text.includes(w)).length;
        if (n > 0) hits.push({ id: m.id, n });
      }
      hits.sort((a, b) => b.n - a.n);
      fuse(
        hits.slice(0, SIGNAL_LIMIT).map((h) => h.id),
        WEIGHT_KEYWORD,
      );
    }

    // 2b. Vector search (hybrid): semantic similarity via sqlite-vec
    if (this.embeddingProvider && this.embeddingProvider.dim !== 0) {
      try {
        const queryEmbedding = await this.embeddingProvider.embed(userMessage);
        // Superseded memories keep their vectors (for as-of queries), so search wider and keep
        // only ids in the candidate pool. Current-state search would otherwise be crowded out.
        const vecLimit = isHistorical ? VEC_LIMIT_HISTORICAL : SIGNAL_LIMIT * 3;
        const vecResults = this.storage.read((db: any) => {
          return db
            .prepare(`
            SELECT memory_id, vec_distance_cosine(embedding, ?) as distance
            FROM memories_vec
            ORDER BY distance ASC
            LIMIT ${vecLimit}
          `)
            .all(new Float32Array(queryEmbedding)) as { memory_id: string; distance: number }[];
        });
        const pool = new Set(allActive.map((m) => m.id));
        // Only include reasonably similar results (SEME_VECTOR_MAX_DISTANCE, default 0.55)
        const maxDistance = vectorMaxDistance();
        fuse(
          vecResults
            .filter((r) => r.distance < maxDistance && pool.has(r.memory_id))
            .slice(0, SIGNAL_LIMIT)
            .map((r) => r.memory_id),
          WEIGHT_VECTOR,
        );
      } catch (e) {
        // Graceful degradation: skip vector search
        console.warn('Vector search failed:', (e as Error).message);
      }
    }

    // 3. Graph-aware search: entity lookup + traversal
    const graphMatchedMemoryIds = new Map<string, number>();
    let graphEntities: { name: string; type: string; mention_count: number }[] = [];
    let graphRelationships: { source: string; relation_type: string; target: string }[] = [];

    try {
      const allEntities = this.graphStore.listEntities(undefined, undefined, 1000, 0).entities;
      const queryLower = userMessage.toLowerCase();
      const matchedEntities = [];

      for (const entity of allEntities) {
        const nameLower = entity.name.toLowerCase();
        if (queryLower.includes(nameLower) && nameLower.length > 2) {
          matchedEntities.push(entity);
        }
        for (const alias of entity.aliases) {
          if (queryLower.includes(alias.toLowerCase()) && alias.length > 2) {
            matchedEntities.push(entity);
            break;
          }
        }
      }

      const seenEntityIds = new Set();
      const uniqueMatched = matchedEntities.filter((e) => {
        if (seenEntityIds.has(e.id)) return false;
        seenEntityIds.add(e.id);
        return true;
      });

      const visitedEntityIds = new Set();
      const entityHopMap = new Map();

      for (const entity of uniqueMatched) {
        if (visitedEntityIds.has(entity.id)) continue;
        visitedEntityIds.add(entity.id);
        entityHopMap.set(entity.id, 0);
      }

      for (const entity of uniqueMatched) {
        const neigh = this.graphStore.getNeighborhood(entity.id, 1);
        for (const n of neigh.entities) {
          if (!visitedEntityIds.has(n.id)) {
            visitedEntityIds.add(n.id);
            entityHopMap.set(n.id, 1);
          }
        }
      }

      for (const entity of uniqueMatched) {
        const neigh = this.graphStore.getNeighborhood(entity.id, 2);
        for (const n of neigh.entities) {
          if (!visitedEntityIds.has(n.id)) {
            visitedEntityIds.add(n.id);
            entityHopMap.set(n.id, 2);
          }
        }
      }

      for (const [entityId, hop] of entityHopMap.entries()) {
        const links = this.storage.read((db: any) => {
          return db
            .prepare('SELECT memory_id FROM entity_memory_links WHERE entity_id = ?')
            .all(entityId) as { memory_id: string }[];
        });
        const score = hop === 0 ? 1.0 : hop === 1 ? 0.7 : 0.4;
        for (const link of links) {
          const existing = graphMatchedMemoryIds.get(link.memory_id);
          if (existing === undefined || score > existing) {
            graphMatchedMemoryIds.set(link.memory_id, hop);
          }
        }
      }

      for (const [memId, hop] of graphMatchedMemoryIds.entries()) {
        candidateIds.add(memId);
        relevance.set(memId, (relevance.get(memId) || 0) + 1 / (RRF_K + hop * 15));
      }

      graphEntities = (Array.from(visitedEntityIds) as string[])
        .map((id: string) => {
          const e = this.graphStore.getEntity(id);
          return e ? { name: e.name, type: e.type, mention_count: e.mention_count } : null;
        })
        .filter((e): e is { name: string; type: string; mention_count: number } => e !== null);

      const snapshot = this.graphStore.getGraphSnapshot();
      graphRelationships = snapshot.relationships
        .filter((r) => visitedEntityIds.has(r.source_id) && visitedEntityIds.has(r.target_id))
        .map((r) => {
          const src = snapshot.entities.find((e) => e.id === r.source_id);
          const tgt = snapshot.entities.find((e) => e.id === r.target_id);
          return {
            source: src ? src.name : r.source_id,
            relation_type: r.relation_type,
            target: tgt ? tgt.name : r.target_id,
          };
        });
    } catch {
      // Graph search failed — fall through
    }

    // 4. Fallback: if no candidates and single-word query, return all active
    if (
      candidateIds.size === 0 &&
      allActive.length > 0 &&
      userMessage.trim().split(/\s+/).length <= 1
    ) {
      for (const m of allActive) candidateIds.add(m.id);
    }

    // Fetch candidate memories
    const candidateMemories = allActive.filter((m) => candidateIds.has(m.id));

    // Filter by relevance floor (effective confidence, measured at the scoring date)
    const filteredMemories = candidateMemories.filter((m) => {
      const effConf = effectiveConfidence(m, scoredAt);
      return effConf >= RELEVANCE_FLOOR;
    });

    // Most relevant first; confidence and reinforcement only break ties
    filteredMemories.sort((a, b) => {
      const relA = relevance.get(a.id) || 0;
      const relB = relevance.get(b.id) || 0;
      if (relB !== relA) return relB - relA;
      const effA = effectiveConfidence(a, scoredAt);
      const effB = effectiveConfidence(b, scoredAt);
      if (effB !== effA) return effB - effA;
      return (b.reinforcement_count || 0) - (a.reinforcement_count || 0);
    });

    const topMemories = filteredMemories.slice(0, MAX_RESULTS);

    // Episodic recall
    let episodes: { id: string; summary: string; started_at: string }[] = [];
    if (timeRangeHint?.from || timeRangeHint?.to) {
      episodes = this.storage.read((db: any) => {
        let query = 'SELECT id, summary, started_at FROM episodes WHERE summary IS NOT NULL';
        const params: any[] = [];
        if (timeRangeHint.from) {
          query += ' AND started_at >= ?';
          params.push(timeRangeHint.from);
        }
        if (timeRangeHint.to) {
          query += ' AND started_at <= ?';
          params.push(timeRangeHint.to);
        }
        query += ' ORDER BY started_at DESC LIMIT 5';
        return db.prepare(query).all(...params) as any[];
      });
    }

    // Access logging
    if (topMemories.length > 0) {
      this.storage.write((db: any) => {
        const stmt = db.prepare(
          'UPDATE memories SET last_accessed_at = ?, access_count = access_count + 1 WHERE id = ?',
        );
        for (const m of topMemories) stmt.run(now, m.id);
      });
    }

    const abstain = topMemories.length === 0;

    return {
      identity_core_ref: identityCore?.id || '',
      profile_text: profile?.rendered_text || '',
      procedural_rules: rules.map((r: any) => ({
        id: r.id,
        rule_text: r.rule_text,
        priority: r.priority,
      })),
      memories: topMemories.map((m: any) => ({
        id: m.id,
        kind: m.kind,
        slot: m.slot,
        value_text: m.value_text,
        source_type: m.source_type,
        confidence: m.confidence,
        observed_at: m.observed_at,
        valid_from: m.valid_from || m.observed_at,
        valid_to: m.valid_to,
      })),
      episodes: episodes.map((e: any) => ({
        id: e.id,
        summary: e.summary,
        started_at: e.started_at,
      })),
      abstain,
      graph_summary:
        graphEntities.length > 0
          ? { entities: graphEntities, relationships: graphRelationships }
          : undefined,
    };
  }
}
