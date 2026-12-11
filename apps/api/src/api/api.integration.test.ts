// API characterization tests: the Bruno collection (apps/api/bruno) translated
// into node:test integration tests. Boots the built server as a subprocess
// against a throwaway SEME_STORAGE_DIR — never the real ~/.hominem store —
// with embeddings off (SEME_EMBED_PROVIDER=none) and no LLM key, so the run
// is deterministic and offline. Assertions were pinned from live smoke runs
// of the tagged snapshot (PON-484); where actual behaviour looks weak
// (e.g. session retrieve abstaining under embed=none), it is pinned with a
// comment rather than silently fixed — characterization, not redesign.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';

const API_KEY = 'integration-test-key';
let base = '';
let child: ChildProcess | null = null;
let storageDir = '';
let serverLog = '';

function findAppRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        const parsed = JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string };
        if (parsed.name === 'seme-memory') return dir;
      } catch {
        // keep walking
      }
    }
    dir = dirname(dir);
  }
  throw new Error('could not locate apps/api root (package.json name=seme-memory)');
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const { port } = addr;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error('no port')));
      }
    });
    srv.on('error', reject);
  });
}

interface Resp {
  status: number;
  body: any;
  text: string;
}

async function req(method: string, path: string, body?: unknown, auth = true): Promise<Resp> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (auth) headers.authorization = `Bearer ${API_KEY}`;
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const textBody = await res.text();
  let parsed: any = null;
  try {
    parsed = JSON.parse(textBody);
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text: textBody };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TS_RE = /^\d{4}-\d{2}-\d{2}T/;

function sortedKeys(obj: any): string[] {
  return Object.keys(obj).toSorted();
}

function normalize(value: any, ids = new Map<string, string>()): any {
  if (typeof value === 'string') {
    if (UUID_RE.test(value)) {
      if (!ids.has(value)) ids.set(value, `<id:${ids.size}>`);
      return ids.get(value);
    }
    if (TS_RE.test(value)) return '<ts>';
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .map((v) => normalize(v, ids))
      .toSorted((a: any, b: any) => {
        const sa = JSON.stringify(a);
        const sb = JSON.stringify(b);
        return sa < sb ? -1 : sa > sb ? 1 : 0;
      });
  }
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const k of Object.keys(value).toSorted()) out[k] = normalize(value[k], ids);
    return out;
  }
  return value;
}

before(async () => {
  storageDir = mkdtempSync(join(tmpdir(), 'seme-integration-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SEME_STORAGE_DIR: storageDir,
    PORT: String(port),
    SEME_HOST: '127.0.0.1',
    SEME_WEB_DIR: 'off',
    SEME_EMBED_PROVIDER: 'none',
    // Deterministic: no LLM available, so extraction pipelines no-op.
    SEME_LLM_PROVIDER: 'openrouter',
    SEME_API_KEY: API_KEY,
  };
  delete env.OPENROUTER_API_KEY;
  child = spawn(process.execPath, [join(findAppRoot(), 'dist/server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr?.on('data', (d) => {
    serverLog += String(d);
  });
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early:\n${serverLog}`);
    try {
      const r = await req('GET', '/health', undefined, false);
      if (r.status === 200) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) throw new Error(`server did not become healthy:\n${serverLog}`);
    await new Promise((r) => setTimeout(r, 250));
  }
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child?.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

test('Seme API characterization (translated from Bruno collection)', async (t) => {
  let memoryId = '';
  let boundaryMemoryId = '';
  let turnId = '';
  let episodeId = '';
  let entityId = '';
  let userEntityId = '';

  await t.test('health (no auth)', async () => {
    const r = await req('GET', '/health', undefined, false);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { status: 'ok', version: '0.1.0' });
  });

  await t.test('unauthenticated write is rejected', async () => {
    const r = await req(
      'POST',
      '/memory/remember',
      { session_id: 's1', content: 'Charles', kind_hint: 'fact' },
      false,
    );
    assert.equal(r.status, 401);
    assert.deepEqual(r.body, { error: { code: 'ERR_UNAUTHORIZED', message: 'Unauthorized' } });
  });

  await t.test('record-turn', async () => {
    const r = await req('POST', '/sessions/s1/turns', {
      role: 'user',
      content: 'My name is Charles and I live in London.',
    });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(sortedKeys(r.body), ['episode_id', 'recorded_at', 'turn_id']);
    assert.match(r.body.turn_id, UUID_RE);
    assert.match(r.body.episode_id, UUID_RE);
    turnId = r.body.turn_id;
    episodeId = r.body.episode_id;
  });

  await t.test('remember-command', async () => {
    const r = await req('POST', '/memory/remember', {
      session_id: 's1',
      content: 'Charles',
      kind_hint: 'fact',
    });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(sortedKeys(r.body), ['memory_id', 'slot', 'status']);
    assert.equal(r.body.status, 'active');
    assert.equal(r.body.slot, null);
    memoryId = r.body.memory_id;
  });

  await t.test('boundary-command', async () => {
    const r = await req('POST', '/memory/boundary', {
      session_id: 's1',
      content: 'Never call me Chuck.',
    });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(sortedKeys(r.body), ['memory_id', 'priority', 'procedural_rule_id']);
    assert.equal(r.body.priority, 'boundary');
    boundaryMemoryId = r.body.memory_id;
    assert.ok(boundaryMemoryId);
  });

  await t.test('retrieve-context (embed=none pins abstain with profile+rules only)', async () => {
    const r = await req('POST', '/sessions/s1/retrieve', { user_message: 'What is my name?' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(sortedKeys(r.body), [
      'abstain',
      'episodes',
      'identity_core_ref',
      'memories',
      'procedural_rules',
      'profile_text',
    ]);
    assert.equal(r.body.identity_core_ref, 'singleton');
    assert.match(r.body.profile_text, /user stated: Charles/);
    assert.equal(r.body.procedural_rules.length, 1);
    assert.equal(r.body.procedural_rules[0].rule_text, 'Never call me Chuck.');
    // Pinned actual behaviour with embeddings off: no memory hits, abstains.
    assert.deepEqual(r.body.memories, []);
    assert.equal(r.body.abstain, true);
  });

  await t.test('end-session', async () => {
    const r = await req('POST', '/sessions/s1/end', { ended_at: '2026-10-24T20:00:00Z' });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(sortedKeys(r.body), ['accepted', 'episode_id', 'pipeline_job_id']);
    assert.equal(r.body.accepted, true);
    assert.equal(r.body.episode_id, episodeId);
  });

  await t.test('get-profile', async () => {
    const r = await req('GET', '/profile');
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(sortedKeys(r.body), [
      'compiled_at',
      'profile_text',
      'profile_version',
      'source_memory_ids',
    ]);
    assert.equal(r.body.profile_version, 1);
    assert.deepEqual(r.body.source_memory_ids, [memoryId]);
  });

  await t.test('get-identity', async () => {
    const r = await req('GET', '/identity');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.id, 'singleton');
    assert.equal(r.body.version, 1);
    assert.equal(r.body.updated_by, 'user');
  });

  await t.test('create-entity', async () => {
    const r = await req('POST', '/entities', {
      name: 'TypeScript',
      type: 'tool',
      aliases: ['TS'],
      description: 'Programming language',
      source_type: 'user_stated',
      confidence: 0.9,
    });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(sortedKeys(r.body), ['id']);
    entityId = r.body.id;
  });

  await t.test('list entities (incl. seeded self entity)', async () => {
    const r = await req('GET', '/entities');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.total, 2);
    const names = r.body.entities.map((e: any) => e.name).toSorted();
    assert.deepEqual(names, ['TypeScript', 'User']);
    const self = r.body.entities.find((e: any) => e.name === 'User');
    userEntityId = self.id;
    assert.equal(self.type, 'person');
    assert.equal(self.pinned, 1);
    assert.ok(self.aliases.includes('the user'));
  });

  await t.test('create relationship (needs turn/episode ids)', async () => {
    // Pinned quirk: omitting source_turn_id/source_episode_id 400s with an
    // FK failure (relationships require a source turn).
    const r = await req('POST', '/relationships', {
      source_id: userEntityId,
      target_id: entityId,
      relation_type: 'uses',
      description: 'Uses TypeScript daily',
      confidence: 0.9,
      source_turn_id: turnId,
      source_episode_id: episodeId,
      source_type: 'user_stated',
    });
    assert.equal(r.status, 201, r.text);
    assert.deepEqual(sortedKeys(r.body), ['id']);
  });

  await t.test('list relationships', async () => {
    const r = await req('GET', '/relationships');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.total, 1);
    assert.equal(r.body.relationships[0].relation_type, 'uses');
  });

  await t.test('graph snapshot', async () => {
    const r = await req('GET', '/graph/snapshot');
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.entities.length, 2);
    assert.equal(r.body.relationships.length, 1);
  });

  await t.test('graph neighborhood (directed from source entity)', async () => {
    // Pinned actual: neighborhood traverses outgoing edges, so query the
    // relationship source (User) — querying the target (TypeScript) returns
    // its outgoing edges only (none).
    const r = await req('GET', `/graph/neighborhood/${userEntityId}?depth=2`);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.body.entities.some((e: any) => e.id === entityId));
    assert.equal(r.body.relationships.length, 1);
  });

  await t.test('graph path', async () => {
    const r = await req('GET', `/graph/path/${userEntityId}/${entityId}`);
    assert.equal(r.status, 200, r.text);
    const ids = r.body.path.map((e: any) => e.id).toSorted();
    assert.deepEqual(ids, [entityId, userEntityId].toSorted());
  });

  await t.test('graph search retrieves the remembered fact', async () => {
    const r = await req('POST', '/graph/search', {
      session_id: 's1',
      user_message: 'Where does Charles work?',
    });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.abstain, false);
    assert.ok(r.body.memories.some((m: any) => m.id === memoryId));
  });

  await t.test('sleep-job', async () => {
    const r = await req('POST', '/sleep-job', { trigger: 'manual' });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.status, 'completed');
    for (const step of [
      'dedup',
      'contradiction',
      'decay',
      'profile_recompile',
      'graph_dedup',
      'graph_contradiction',
      'graph_decay',
    ]) {
      assert.ok(r.body.steps?.[step], `missing sleep step ${step}`);
    }
  });

  await t.test('health-metrics', async () => {
    const r = await req('GET', '/health-metrics');
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.body, {
      counts_by_status: { active: 2 },
      quarantine_count: 0,
      total_memories: 2,
    });
  });

  await t.test(
    'export golden fixture (manifest only — /export returns no table data)',
    async () => {
      const r = await req('GET', '/export');
      assert.equal(r.status, 200, r.text);
      const normalized = normalize(r.body);
      const fixturePath = join(findAppRoot(), 'src/api/fixtures/export-golden.json');
      if (process.env.UPDATE_GOLDEN === '1') {
        mkdirSync(dirname(fixturePath), { recursive: true });
        writeFileSync(fixturePath, JSON.stringify(normalized, null, 2) + '\n');
        return;
      }
      const golden = JSON.parse(readFileSync(fixturePath, 'utf8'));
      assert.deepEqual(normalized, golden);
    },
  );

  await t.test('forget-command', async () => {
    const r = await req('POST', '/memory/forget', { scope: 'memory', memory_id: memoryId });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(sortedKeys(r.body), [
      'completed_at',
      'deleted_count',
      'profile_recompiled',
      'scope',
    ]);
    assert.equal(r.body.scope, 'memory');
    assert.equal(r.body.deleted_count, 1);
    assert.equal(r.body.profile_recompiled, true);
  });
});
