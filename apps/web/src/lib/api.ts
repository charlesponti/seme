// src/lib/api.ts — Seme API client
// Dev goes through the Vite proxy (same origin, see vite.config.ts). Prod keeps
// the build-time URL until the production proxy lands.
import { hc } from 'hono/client';
import type { AppType } from '../../../api/src/rpc-types';

// Dev: Vite proxies /api. Packaged: the API process serves this app, so /api is
// same-origin. VITE_SEME_API_URL still wins for a split deployment.
const API_BASE = import.meta.env.VITE_SEME_API_URL || '/api';

export const SEME_API_KEY_STORAGE = 'seme_api_key';

export function getApiKey(): string | null {
  try {
    return sessionStorage.getItem(SEME_API_KEY_STORAGE);
  } catch {
    return null;
  }
}

export function setApiKey(value: string) {
  try {
    sessionStorage.setItem(SEME_API_KEY_STORAGE, value);
  } catch {
    /* ignore */
  }
}

export function clearApiKey() {
  try {
    sessionStorage.removeItem(SEME_API_KEY_STORAGE);
  } catch {
    /* ignore */
  }
}

const rpc = hc<AppType>(API_BASE, {
  headers: () => {
    const key = getApiKey();
    if (!key) return {} as Record<string, string>;
    return { Authorization: `Bearer ${key}` };
  },
});

interface RpcResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  json: () => Promise<any>;
  text: () => Promise<string>;
}

async function rpcJson(response: Promise<RpcResponse>): Promise<any> {
  const res = await response;
  if (res.status === 401) {
    clearApiKey();
    try {
      window.dispatchEvent(new Event('seme:unauthorized'));
    } catch {
      /* ignore */
    }
    throw new Error('Unauthorized');
  }
  if (!res.headers.get('content-type')?.includes('application/json')) {
    const body = await res.text();
    if (!res.ok) throw new Error(`API request failed (${res.status})`);
    throw new Error(
      body.trim() ? 'API returned a non-JSON response' : 'API returned an empty response',
    );
  }
  return res.json();
}

export async function apiFetch(path: string, options?: RequestInit) {
  const key = getApiKey();
  const headers = new Headers(options?.headers || {});
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (key) headers.set('Authorization', `Bearer ${key}`);

  const res = await fetch(API_BASE + path, { ...options, headers });

  if (res.status === 401) {
    clearApiKey();
    try {
      window.dispatchEvent(new Event('seme:unauthorized'));
    } catch {
      /* ignore */
    }
    throw new Error('Unauthorized');
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    const body = await res.text();
    if (!res.ok) throw new Error(`API request failed (${res.status})`);
    throw new Error(
      body.trim() ? 'API returned a non-JSON response' : 'API returned an empty response',
    );
  }

  return res.json();
}

export const semeApi = {
  health: () => rpcJson(rpc.health.$get()),
  memories: (params?: Record<string, string>) =>
    rpcJson(rpc.memories.$get({ query: params ?? {} })),
  entities: (params?: Record<string, string>) =>
    rpcJson(rpc.entities.$get({ query: params ?? {} })),
  entityByName: (name: string) => rpcJson(rpc.entities.name[':name'].$get({ param: { name } })),
  entityProvenance: (id: string) => rpcJson(rpc.entities[':id'].provenance.$get({ param: { id } })),
  relationships: (params?: Record<string, string>) =>
    rpcJson(rpc.relationships.$get({ query: params ?? {} })),
  relationshipProvenance: (id: string) =>
    rpcJson(rpc.relationships[':id'].provenance.$get({ param: { id } })),
  sources: () => rpcJson(rpc.sources.$get()),
  wiki: (params?: Record<string, string>) => rpcJson(rpc.wiki.$get({ query: params ?? {} })),
  tasks: (params?: Record<string, string>) => rpcJson(rpc.tasks.$get({ query: params ?? {} })),
  profile: () => rpcJson(rpc.profile.$get()),
  identity: () => rpcJson(rpc.identity.$get()),
  setIdentity: (contentJson: Record<string, unknown>, renderedText: string) =>
    rpcJson(
      rpc.identity.$put({
        json: { content_json: contentJson, rendered_text: renderedText },
      }),
    ),

  // Retrieval
  search: (query: string, opts?: any) =>
    rpcJson(
      rpc.graph.search.$post({
        json: { user_message: query, ...opts },
      }),
    ),
  answer: (query: string, memories: string[]) =>
    rpcJson(rpc.search.answer.$post({ json: { query, memories } })),
  retrieve: (sessionId: string, userMessage: string, hint?: any) =>
    rpcJson(
      rpc.sessions[':sessionId'].retrieve.$post({
        param: { sessionId },
        json: { user_message: userMessage, ...hint },
      }),
    ),

  // Ingestion
  submitText: (text: string, title?: string) =>
    rpcJson(
      rpc.ingest.source.$post({
        json: { text, title: title || 'Web Submission', session_id: 'web' },
      }),
    ),
  submitUrl: (url: string) =>
    rpcJson(rpc.ingest.source.$post({ json: { url, session_id: 'web' } })),
  ingestStatus: (episodeId: string) =>
    rpcJson(rpc.ingest.episodes[':id'].status.$get({ param: { id: episodeId } })),
  recordTurn: (sessionId: string, role: string, content: string) =>
    rpcJson(
      rpc.sessions[':sessionId'].turns.$post({
        param: { sessionId },
        json: { role, content },
      }),
    ),
  endSession: (sessionId: string) =>
    rpcJson(rpc.sessions[':sessionId'].end.$post({ param: { sessionId }, json: {} })),

  // Graph
  graphSnapshot: () => rpcJson(rpc.graph.snapshot.$get()),
  graphNeighborhood: (entityId: string, depth = 2) =>
    rpcJson(
      rpc.graph.neighborhood[':entityId'].$get({
        param: { entityId },
        query: { depth: String(depth) },
      }),
    ),
  graphPath: (fromId: string, toId: string) =>
    rpcJson(
      rpc.graph.path[':from'][':to'].$get({
        param: { from: fromId, to: toId },
      }),
    ),

  // Knowledge base
  lint: () => rpcJson(rpc.kb.lint.$post()),
  stats: () => rpcJson(rpc.kb.lint.$post()),
};

export { API_BASE };
