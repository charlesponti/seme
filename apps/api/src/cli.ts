#!/usr/bin/env node
// src/cli.ts — the `seme` command.
//
//   seme init      first-run setup (data dir, API key, model choice)
//   seme start     run the API + dashboard on one port
//   seme mcp       stdio MCP server for Claude Desktop, Cursor, etc.
//   seme key       print the dashboard login key
//   seme status    is it running, and where is the data
//   seme backup    consistent copy of the database
//   seme doctor    check that everything works on this machine

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline/promises';
import {
  DEFAULT_PORT,
  applyConfigToEnv,
  configPath,
  generateApiKey,
  readConfig,
  resolveStorageDir,
  writeConfig,
  type EmbedProvider,
  type SemeConfig,
} from './config.js';
import { findWebDir } from './dashboard.js';

const PKG_NAME = 'seme-memory';
const OLLAMA_DEFAULT = 'http://localhost:11434';

const HELP = `seme — local-first memory for AI companions

Usage: seme <command> [options]

Commands:
  init        First-run setup: data dir, API key, local or hosted models
  start       Run Seme (API + dashboard) on http://localhost:${DEFAULT_PORT}
  mcp         Run the MCP server over stdio
              --print-config   print a snippet for Claude Desktop / Cursor
  key         Print the dashboard login key
  status      Show whether Seme is running and where the data lives
  backup      Copy the database to <data dir>/backups
  doctor      Check this machine is ready

Options:
  --port <n>  Port for start (default ${DEFAULT_PORT})
  --help      Show this help
`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function ollamaModels(url: string): Promise<string[] | null> {
  try {
    const res = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  } catch {
    return null;
  }
}

async function ask(rl: readline.Interface, question: string, fallback = ''): Promise<string> {
  const answer = (
    await rl.question(fallback ? `${question} [${fallback}] ` : `${question} `)
  ).trim();
  return answer || fallback;
}

async function cmdInit(): Promise<void> {
  const storageDir = resolveStorageDir();
  const existing = readConfig(storageDir);
  fs.mkdirSync(storageDir, { recursive: true, mode: 0o700 });
  console.log(`Data dir: ${storageDir}`);

  if (!process.stdin.isTTY) {
    console.error('seme init is interactive. Run it in a terminal.');
    process.exit(1);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (existing) {
      const again = await ask(rl, 'A config already exists. Redo setup? (y/N)', 'n');
      if (!/^y/i.test(again)) {
        console.log('Left it as is.');
        return;
      }
    }

    const config: SemeConfig = { ...existing, port: existing?.port ?? DEFAULT_PORT };
    config.apiKey ||= generateApiKey();

    console.log('\nHow should Seme run its models?');
    console.log('  1) Local   — Ollama on this machine. Private and free, needs a decent machine.');
    console.log('  2) Hosted  — OpenRouter with your own key. Easy, but ingest costs money.');
    console.log('  3) Keyword search only — no embeddings. Runs anywhere.');
    const choice = await ask(rl, 'Pick 1, 2 or 3:', '2');

    if (choice === '1') {
      config.embedProvider = 'ollama';
      config.ollamaUrl = await ask(rl, 'Ollama URL:', config.ollamaUrl ?? OLLAMA_DEFAULT);
      const models = await ollamaModels(config.ollamaUrl);
      if (models === null) {
        console.log(
          `  Can't reach Ollama at ${config.ollamaUrl}. Install it from ollama.com and start it.`,
        );
      } else {
        console.log(`  Found Ollama with ${models.length} model(s).`);
      }
      config.ollamaEmbedModel = await ask(
        rl,
        'Embedding model:',
        config.ollamaEmbedModel ?? 'bge-m3',
      );
      if (models && !models.some((m) => m.startsWith(config.ollamaEmbedModel!))) {
        console.log(`  Not pulled yet. Run: ollama pull ${config.ollamaEmbedModel}`);
      }
      console.log('  Note: extraction (turning text into memories) still uses OpenRouter for now.');
      const key = await ask(rl, 'OpenRouter API key (Enter to skip):', '');
      if (key) config.openrouterApiKey = key;
    } else if (choice === '3') {
      config.embedProvider = 'none';
      const key = await ask(rl, 'OpenRouter API key for extraction (Enter to skip):', '');
      if (key) config.openrouterApiKey = key;
    } else {
      config.embedProvider = 'openrouter';
      const key = await ask(rl, 'OpenRouter API key:', config.openrouterApiKey ?? '');
      if (key) config.openrouterApiKey = key;
      else console.log('  No key yet. Add openrouterApiKey to the config before ingesting.');
    }

    writeConfig(config, storageDir);
    console.log(`\nSaved ${configPath(storageDir)} (owner-only).`);
    console.log(`\nDashboard login key: ${config.apiKey}`);
    console.log('Keep it somewhere safe. `seme key` prints it again.');
    console.log('\nNext: seme start');
  } finally {
    rl.close();
  }
}

function loadEnv(): { storageDir: string; config: SemeConfig | null } {
  const storageDir = resolveStorageDir();
  const config = readConfig(storageDir);
  applyConfigToEnv(config, storageDir);
  return { storageDir, config };
}

async function cmdStart(args: string[]): Promise<void> {
  const { config } = loadEnv();
  if (!config) {
    console.error('No config yet. Run `seme init` first.');
    process.exit(1);
  }
  const port = flag(args, '--port');
  if (port) process.env.PORT = port;
  process.env.SEME_HOST ||= '127.0.0.1'; // local-first: loopback only unless told otherwise
  if (!findWebDir()) {
    console.warn('Dashboard build not found, starting the API only.');
  }
  await import('./server.js');
}

async function cmdMcp(args: string[]): Promise<void> {
  if (args.includes('--print-config')) {
    const snippet = {
      mcpServers: { seme: { command: 'npx', args: ['-y', PKG_NAME, 'mcp'] } },
    };
    console.log(
      'Add this to claude_desktop_config.json (Claude Desktop) or .cursor/mcp.json (Cursor):\n',
    );
    console.log(JSON.stringify(snippet, null, 2));
    console.log('\nRestart the client after saving.');
    return;
  }
  loadEnv();
  await import('./mcp/mcp-server.js');
}

function cmdKey(): void {
  const config = readConfig();
  if (!config?.apiKey) {
    console.error('No key yet. Run `seme init`.');
    process.exit(1);
  }
  console.log(config.apiKey);
}

async function cmdStatus(): Promise<void> {
  const { storageDir, config } = loadEnv();
  const port = Number(process.env.PORT || DEFAULT_PORT);
  console.log(`Data dir : ${storageDir}`);
  console.log(`Config   : ${config ? configPath(storageDir) : 'not set up (run `seme init`)'}`);
  console.log(`Embeddings: ${config?.embedProvider ?? 'auto'}`);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    console.log(
      res.ok ? `Running  : http://localhost:${port}` : `Port ${port} answered ${res.status}`,
    );
  } catch {
    console.log('Running  : no');
  }
}

async function cmdBackup(): Promise<void> {
  const { storageDir } = loadEnv();
  const dbFile = path.join(storageDir, 'memory.db');
  if (!fs.existsSync(dbFile)) {
    console.error(`No database at ${dbFile}.`);
    process.exit(1);
  }
  const dir = path.join(storageDir, 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `memory-${stamp}.db`);
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(dbFile, { readonly: true });
  try {
    await db.backup(dest); // consistent even while Seme is running
  } finally {
    db.close();
  }
  console.log(`Backed up to ${dest}`);
}

async function cmdDoctor(): Promise<void> {
  const { storageDir, config } = loadEnv();
  let failed = false;
  const check = (ok: boolean, label: string, hint = '') => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${!ok && hint ? ` — ${hint}` : ''}`);
    if (!ok) failed = true;
  };

  const major = Number(process.versions.node.split('.')[0]);
  check(major >= 24, `Node ${process.versions.node}`, 'Seme needs Node 24 or newer');

  try {
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(':memory:');
    const sqliteVec = await import('sqlite-vec');
    sqliteVec.load(db);
    db.prepare('select vec_version()').get();
    db.close();
    check(true, 'SQLite + sqlite-vec load');
  } catch (e) {
    check(false, 'SQLite + sqlite-vec load', (e as Error).message);
  }

  try {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.accessSync(storageDir, fs.constants.W_OK);
    check(true, `Data dir writable (${storageDir})`);
  } catch {
    check(false, `Data dir writable (${storageDir})`, 'fix permissions or set SEME_STORAGE_DIR');
  }

  check(!!config, 'Config present', 'run `seme init`');
  check(!!process.env.SEME_API_KEY, 'API key set', 'run `seme init` (the API is open without one)');
  check(!!findWebDir(), 'Dashboard build found', 'reinstall; the web build is missing');

  const provider = (process.env.SEME_EMBED_PROVIDER || 'auto') as EmbedProvider | 'auto';
  if (provider === 'ollama') {
    const url = process.env.OLLAMA_URL || OLLAMA_DEFAULT;
    check(
      (await ollamaModels(url)) !== null,
      `Ollama reachable (${url})`,
      'install and start Ollama',
    );
  }
  if (provider === 'openrouter') {
    check(!!process.env.OPENROUTER_API_KEY, 'OpenRouter key set', 'add it with `seme init`');
  }

  if (failed) process.exit(1);
  console.log('\nAll good.');
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case 'init':
      return cmdInit();
    case 'start':
      return cmdStart(args);
    case 'mcp':
      return cmdMcp(args);
    case 'key':
      return cmdKey();
    case 'status':
      return cmdStatus();
    case 'backup':
      return cmdBackup();
    case 'doctor':
      return cmdDoctor();
    case undefined:
    case '--help':
    case '-h':
    case 'help':
      console.log(HELP);
      return;
    default:
      console.error(`Unknown command: ${cmd}\n`);
      console.error(HELP);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
