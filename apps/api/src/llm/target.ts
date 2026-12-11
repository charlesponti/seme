// src/llm/target.ts — where chat completions go: OpenRouter (hosted) or Ollama (local).
//
// Both speak the OpenAI chat-completions shape, so callers only need a URL,
// headers and a model name. SEME_LLM_PROVIDER = openrouter | ollama | auto.
// auto picks OpenRouter when a key is set, else Ollama when embeddings are
// already on Ollama (a fully local setup), else OpenRouter (unavailable).

export const DEFAULT_LOCAL_MODEL = 'qwen2.5:7b';

export interface LlmTarget {
  url: string;
  headers: Record<string, string>;
  model: string;
  /** False when hosted and there's no key to send. */
  available: boolean;
  local: boolean;
  /** How long one call may take. Local models load slowly, so they get longer. */
  timeoutMs: number;
}

/** The hosted key comes from the environment (or the config applied to it). Nothing else. */
export function loadApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPENROUTER_API_KEY || '';
}

export function llmProvider(
  env: NodeJS.ProcessEnv = process.env,
  apiKey = loadApiKey(env),
): 'openrouter' | 'ollama' {
  const choice = (env.SEME_LLM_PROVIDER || 'auto').toLowerCase();
  if (choice === 'ollama' || choice === 'openrouter') return choice;
  if (apiKey) return 'openrouter';
  return (env.SEME_EMBED_PROVIDER || '').toLowerCase() === 'ollama' ? 'ollama' : 'openrouter';
}

/** `model` is the hosted model name; a local setup swaps in SEME_LOCAL_MODEL. */
export function llmTarget(
  model: string,
  apiKey?: string,
  env: NodeJS.ProcessEnv = process.env,
): LlmTarget {
  const key = apiKey || loadApiKey(env);
  if (llmProvider(env, key) === 'ollama') {
    const base = (env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, '');
    return {
      url: `${base}/v1/chat/completions`,
      headers: { 'Content-Type': 'application/json' },
      model: env.SEME_LOCAL_MODEL || DEFAULT_LOCAL_MODEL,
      available: true,
      local: true,
      timeoutMs: Number(env.SEME_LLM_TIMEOUT_MS) || 300_000,
    };
  }
  return {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    model,
    available: !!key,
    local: false,
    timeoutMs: Number(env.SEME_LLM_TIMEOUT_MS) || 90_000,
  };
}

export function llmAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return llmTarget('', undefined, env).available;
}
