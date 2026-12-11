// MCP protocol characterization test: TypeScript port of the retired
// tests/mcp_protocol_test.py (PON-484). Spawns the compiled MCP server over
// stdio and speaks newline-delimited JSON-RPC exactly like an MCP client,
// against a throwaway SEME_STORAGE_DIR with embeddings off.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { createInterface } from 'node:readline';

let child: ChildProcess | null = null;
let storageDir = '';
let nextId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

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

function call(method: string, params?: unknown, timeoutMs = 30_000): Promise<any> {
  const id = ++nextId;
  const msg: Record<string, unknown> = { jsonrpc: '2.0', id, method };
  if (params !== undefined) msg.params = params;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout waiting for reply to ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
    });
    child?.stdin?.write(JSON.stringify(msg) + '\n');
  });
}

function notify(method: string, params?: unknown): void {
  const msg: Record<string, unknown> = { jsonrpc: '2.0', method };
  if (params !== undefined) msg.params = params;
  child?.stdin?.write(JSON.stringify(msg) + '\n');
}

function textOf(resp: any): string {
  return resp?.result?.content?.[0]?.text ?? '';
}

before(() => {
  storageDir = mkdtempSync(join(tmpdir(), 'seme-mcp-test-'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    SEME_STORAGE_DIR: storageDir,
    SEME_EMBED_PROVIDER: 'none',
    SEME_LLM_PROVIDER: 'openrouter',
  };
  delete env.OPENROUTER_API_KEY;
  child = spawn(process.execPath, [join(findAppRoot(), 'dist/mcp/mcp-server.js')], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const rl = createInterface({ input: child.stdout as NodeJS.ReadableStream });
  rl.on('line', (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      const p = pending.get(parsed.id);
      if (p) {
        pending.delete(parsed.id);
        p.resolve(parsed);
      }
    } catch {
      // non-JSON output line: ignore, as the python harness did
    }
  });
});

after(async () => {
  if (child && child.exitCode === null) {
    child.stdin?.end();
    await Promise.race([
      new Promise((resolve) => child?.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

test('MCP protocol (ported from mcp_protocol_test.py)', async (t) => {
  await t.test('initialize', async () => {
    const r = await call('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'seme-integration-test', version: '1.0' },
    });
    assert.equal(r.result?.serverInfo?.name, 'seme');
    notify('notifications/initialized');
  });

  await t.test('tools/list', async () => {
    const r = await call('tools/list');
    const names = (r.result?.tools ?? []).map((tool: any) => tool.name);
    assert.ok(names.length >= 10, `expected >=10 tools, got ${names.length}: ${names.join(', ')}`);
    for (const expected of [
      'seme_save',
      'seme_recall',
      'seme_get_context',
      'seme_correct',
      'seme_forget',
    ]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }
  });

  await t.test('tools/call seme_save + seme_recall round-trip', async () => {
    const save = await call(
      'tools/call',
      {
        name: 'seme_save',
        arguments: {
          content: "The user's name is Charles and he lives in Edinburgh.",
          kind: 'fact',
          session_id: 'mcp-test',
        },
      },
      60_000,
    );
    const saveBody = textOf(save).replace(/\s+/g, ' ').toLowerCase();
    assert.ok(
      saveBody.includes('"saved": true') || saveBody.includes('saved'),
      saveBody.slice(0, 200),
    );

    const recall = await call(
      'tools/call',
      {
        name: 'seme_recall',
        arguments: { query: 'where does the user live?', session_id: 'mcp-test' },
      },
      120_000,
    );
    const recallBody = textOf(recall);
    assert.ok(
      recallBody.includes('Edinburgh') || recallBody.includes('Charles'),
      recallBody.slice(0, 200),
    );
  });

  await t.test('tools/call seme_graph_stats', async () => {
    const r = await call('tools/call', { name: 'seme_graph_stats', arguments: {} }, 60_000);
    const body = textOf(r).toLowerCase();
    assert.ok(body.includes('entities') && body.includes('relationships'), body.slice(0, 200));
  });

  await t.test('tools/call seme_profile', async () => {
    const r = await call('tools/call', { name: 'seme_profile', arguments: {} }, 60_000);
    const body = textOf(r);
    assert.ok(body.length > 2, body.slice(0, 160));
  });

  await t.test('tools/call seme_list_entities', async () => {
    const r = await call('tools/call', { name: 'seme_list_entities', arguments: {} }, 60_000);
    const body = textOf(r);
    assert.ok(
      body.includes('Charles') || body.toLowerCase().includes('entities'),
      body.slice(0, 200),
    );
  });

  await t.test('unknown method -> -32601', async () => {
    const r = await call('bogus/method');
    assert.equal(r.error?.code, -32601);
  });
});
