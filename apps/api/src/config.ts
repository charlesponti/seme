// src/config.ts — where Seme keeps its data and settings.
//
// One place decides the data dir and reads <dir>/config.json. Real environment
// variables always win over the file, so dev and CI behave exactly as before.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';

export type EmbedProvider = 'ollama' | 'openrouter' | 'none';

export interface SemeConfig {
  /** Bearer key the API gate and the dashboard login use. */
  apiKey?: string;
  /** Only needed for hosted extraction / embeddings. */
  openrouterApiKey?: string;
  embedProvider?: EmbedProvider;
  ollamaUrl?: string;
  ollamaEmbedModel?: string;
  extractorModel?: string;
  /** Where chat completions (extraction, answers) go. Default: follows embedProvider. */
  llmProvider?: 'ollama' | 'openrouter';
  /** Ollama chat model used when llmProvider is ollama. */
  localModel?: string;
  port?: number;
}

export const DEFAULT_PORT = 3000;

/**
 * Data dir: SEME_STORAGE_DIR, else an existing ~/.hominem (the old default, so
 * nobody's memories go missing), else ~/.seme for fresh installs.
 */
export function resolveStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SEME_STORAGE_DIR) return env.SEME_STORAGE_DIR;
  const home = env.HOME || os.homedir();
  const legacy = path.join(home, '.hominem');
  if (fs.existsSync(legacy)) return legacy;
  return path.join(home, '.seme');
}

export function configPath(storageDir = resolveStorageDir()): string {
  return path.join(storageDir, 'config.json');
}

export function readConfig(storageDir = resolveStorageDir()): SemeConfig | null {
  try {
    return JSON.parse(fs.readFileSync(configPath(storageDir), 'utf8')) as SemeConfig;
  } catch {
    return null;
  }
}

/** Writes config.json with owner-only permissions (it holds the API keys). */
export function writeConfig(config: SemeConfig, storageDir = resolveStorageDir()): void {
  fs.mkdirSync(storageDir, { recursive: true, mode: 0o700 });
  const file = configPath(storageDir);
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function generateApiKey(): string {
  return randomBytes(24).toString('base64url');
}

/**
 * Copies config values into process.env where the env var isn't already set.
 * Call before importing anything that reads env at load time (server, mcp).
 */
export function applyConfigToEnv(
  config: SemeConfig | null,
  storageDir: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  env.SEME_STORAGE_DIR ||= storageDir;
  if (!config) return;
  const set = (key: string, value: string | number | undefined) => {
    if (value !== undefined && value !== '' && !env[key]) env[key] = String(value);
  };
  set('SEME_API_KEY', config.apiKey);
  set('OPENROUTER_API_KEY', config.openrouterApiKey);
  set('SEME_EMBED_PROVIDER', config.embedProvider);
  set('OLLAMA_URL', config.ollamaUrl);
  set('OLLAMA_EMBED_MODEL', config.ollamaEmbedModel);
  set('SEME_EXTRACTOR_MODEL', config.extractorModel);
  set('SEME_LLM_PROVIDER', config.llmProvider);
  set('SEME_LOCAL_MODEL', config.localModel);
  set('PORT', config.port);
}

/** Embedding dimension, shared by the HTTP server and the MCP server. */
export function embeddingDim(env: NodeJS.ProcessEnv = process.env): number {
  return parseInt(env.SEME_EMBEDDING_DIM || env.SEME_EMBED_DIM || '1024', 10);
}

/**
 * Cosine distance above which a vector hit is ignored. Different embedding
 * models spread distances differently, so this can be tuned per setup.
 */
export function vectorMaxDistance(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SEME_VECTOR_MAX_DISTANCE);
  return Number.isFinite(n) && n > 0 ? n : 0.55;
}
