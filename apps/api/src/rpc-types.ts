import { Hono } from 'hono';
import { validator } from 'hono/validator';

type RpcObject = any;

const query = validator('query', (value) => value as Record<string, string>);
const json = validator('json', (value) => value as Record<string, unknown>);

export const rpcRoutes = new Hono()
  .get('/health', (c) => c.json({ status: 'ok', version: '0.1.0' }))
  .get('/memories', query, (c) =>
    c.json({
      memories: [] as RpcObject[],
      total: 0,
    }),
  )
  .get('/entities', query, (c) =>
    c.json({
      entities: [] as RpcObject[],
      total: 0,
    }),
  )
  .get('/entities/name/:name', (c) => c.json({} as RpcObject))
  .get('/entities/:id/provenance', (c) => c.json({} as RpcObject))
  .get('/relationships', query, (c) =>
    c.json({
      relationships: [] as RpcObject[],
      total: 0,
    }),
  )
  .get('/relationships/:id/provenance', (c) => c.json({} as RpcObject))
  .get('/sources', (c) => c.json([] as RpcObject[]))
  .get('/wiki', query, (c) =>
    c.json({
      pages: [] as RpcObject[],
      total: 0,
    }),
  )
  .get('/tasks', query, (c) =>
    c.json({
      tasks: [] as RpcObject[],
      total: 0,
    }),
  )
  .get('/profile', (c) =>
    c.json({
      profile_text: '' as string,
      profile_version: 0,
      compiled_at: null as string | null,
      source_memory_ids: [] as string[],
    }),
  )
  .put('/identity', json, (c) => c.json({} as RpcObject))
  .get('/identity', (c) => c.json({} as RpcObject))
  .post('/graph/search', json, (c) => c.json({} as RpcObject))
  .post('/search/answer', json, (c) => c.json({} as RpcObject))
  .post('/sessions/:sessionId/retrieve', json, (c) => c.json({} as RpcObject))
  .post('/ingest/source', json, (c) => c.json({} as RpcObject))
  .get('/ingest/episodes/:id/status', (c) => c.json({} as RpcObject))
  .post('/sessions/:sessionId/turns', json, (c) => c.json({} as RpcObject))
  .post('/sessions/:sessionId/end', json, (c) => c.json({} as RpcObject))
  .get('/graph/snapshot', (c) =>
    c.json({
      entities: [] as RpcObject[],
      relationships: [] as RpcObject[],
    }),
  )
  .get('/graph/neighborhood/:entityId', query, (c) => c.json({} as RpcObject))
  .get('/graph/path/:from/:to', (c) => c.json({} as RpcObject))
  .post('/kb/lint', (c) => c.json({} as RpcObject));

export type AppType = typeof rpcRoutes;
