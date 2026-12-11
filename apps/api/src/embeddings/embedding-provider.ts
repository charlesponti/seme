// src/embeddings/embedding-provider.ts
// Generates text embeddings via Ollama (local, free) or OpenRouter (fallback).

export interface EmbeddingProvider {
  embed(text: string): Promise<number[]>;
  embedBatch(texts: string[]): Promise<number[][]>;
  dim: number;
}

export class OllamaEmbeddingProvider implements EmbeddingProvider {
  private baseUrl: string;
  private model: string;
  public dim: number;

  constructor(
    model: string = 'qwen3-embedding:0.6b',
    baseUrl: string = 'http://localhost:11434',
    dim: number = 1024,
  ) {
    this.model = model;
    this.baseUrl = baseUrl;
    this.dim = dim;
  }

  private async request(input: string | string[]): Promise<number[][]> {
    // `dimensions` lets Matryoshka models (qwen3-embedding) fit the store's vector size.
    const res = await fetch(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, input, dimensions: this.dim }),
    });
    if (!res.ok) {
      const body = await res.text();
      if (/exceeds embedding length/.test(body)) {
        throw new Error(
          `Embedding model ${this.model} makes vectors smaller than the ${this.dim} this store uses. ` +
            `Pick a model with at least ${this.dim} dimensions (bge-m3, qwen3-embedding).`,
        );
      }
      throw new Error(`Ollama embed failed: ${res.status} ${body}`);
    }
    const data = (await res.json()) as { embeddings: number[][] };
    const got = data.embeddings[0]?.length;
    if (got !== undefined && got !== this.dim) {
      throw new Error(
        `Embedding model ${this.model} returned ${got} dimensions, but this store uses ${this.dim}.`,
      );
    }
    return data.embeddings;
  }

  async embed(text: string): Promise<number[]> {
    return (await this.request(text))[0];
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    return this.request(texts);
  }
}

export class OpenRouterEmbeddingProvider implements EmbeddingProvider {
  private apiKey: string;
  private model: string;
  public dim: number;

  constructor(apiKey: string, model: string = 'openai/text-embedding-3-small', dim: number = 1536) {
    this.apiKey = apiKey;
    this.model = model;
    this.dim = dim;
  }

  async embed(text: string): Promise<number[]> {
    const res = await fetch('https://openrouter.ai/api/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, input: text, dimensions: this.dim }),
    });
    if (!res.ok) throw new Error(`OpenRouter embed failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { data: { embedding: number[] }[] };
    return data.data[0].embedding;
  }

  async embedBatch(texts: string[]): Promise<number[][]> {
    const res = await fetch('https://openrouter.ai/api/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, input: texts, dimensions: this.dim }),
    });
    if (!res.ok) throw new Error(`OpenRouter embed failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { data: { embedding: number[] }[] };
    return data.data.map((d) => d.embedding);
  }
}

export class NoOpEmbeddingProvider implements EmbeddingProvider {
  public dim: number = 0;
  async embed(_text: string): Promise<number[]> {
    return [];
  }
  async embedBatch(_texts: string[]): Promise<number[][]> {
    return [];
  }
}

/**
 * Pick an embedding provider from the environment.
 *
 * SEME_EMBED_PROVIDER = ollama | openrouter | none   (default: auto)
 *
 * `auto` uses Ollama when OLLAMA_URL/OLLAMA_EMBED_MODEL is set or a local
 * Ollama answers, otherwise OpenRouter when a key is present, otherwise none
 * (retrieval degrades to keyword + graph only).
 */
/** Identifies the model createEmbeddingProvider() will use, so caches can tell when it changes. */
export function embeddingModelId(): string {
  const choice = (process.env.SEME_EMBED_PROVIDER || 'auto').toLowerCase();
  const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
  const dim = process.env.SEME_EMBED_DIM || '1024';
  if (choice === 'none') return 'none';
  if (choice === 'openrouter' || (choice === 'auto' && !ollamaUrl)) {
    return `openrouter:${process.env.OPENROUTER_EMBED_MODEL || 'openai/text-embedding-3-small'}:${dim}`;
  }
  return `ollama:${process.env.OLLAMA_EMBED_MODEL || 'qwen3-embedding:0.6b'}:${dim}`;
}

export function createEmbeddingProvider(): EmbeddingProvider {
  const choice = (process.env.SEME_EMBED_PROVIDER || 'auto').toLowerCase();
  const apiKey = process.env.OPENROUTER_API_KEY;
  const ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
  const ollamaModel = process.env.OLLAMA_EMBED_MODEL || 'qwen3-embedding:0.6b';
  // Dimension must match what the database was created with.
  const dim = parseInt(process.env.SEME_EMBED_DIM || '1024', 10);

  if (choice === 'none') return new NoOpEmbeddingProvider();

  if (choice === 'openrouter' || (choice === 'auto' && !ollamaUrl)) {
    return apiKey
      ? new OpenRouterEmbeddingProvider(
          apiKey,
          process.env.OPENROUTER_EMBED_MODEL || 'openai/text-embedding-3-small',
          dim,
        )
      : new NoOpEmbeddingProvider();
  }

  // Default: local Ollama.
  return new OllamaEmbeddingProvider(ollamaModel, ollamaUrl, dim);
}
