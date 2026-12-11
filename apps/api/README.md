# Seme — Self-Healing Memory for AI Companions

A local-first, single-user long-term memory system for companion chat applications. It learns what is true about its user from conversation — facts, preferences, routines, boundaries — and keeps that knowledge correct over time.

## What it does

- **Learns from conversation** — extracts atomic claims from closed sessions
- **Self-heals** — new statements supersede old ones; near-duplicates merge instead of piling up
- **Provenance-first** — every belief traces back to the exact user utterance it came from
- **Confidence decay** — memories fade over time based on decay class; boundaries never decay
- **Profile compilation** — derived profile recompiled from active memories
- **Retrieval** — per-turn context assembly with hybrid search (vector + FTS5)
- **Deletion cascade** — forget removes content from all stores, logs redacted
- **Sleep job** — periodic consolidation, dedup, contradiction resolution

## Architecture

- **Storage:** Single SQLite file with sqlite-vec (vector search) and FTS5 (full-text search)
- **Language:** TypeScript (Node.js)
- **No external services** — everything runs locally

## Install

You need Node 24 or newer. No compiler, no Docker.

```bash
npm install -g seme-memory
seme init     # data dir, dashboard key, local or hosted models
seme start    # dashboard + API on http://localhost:3000
```

Or skip the install: `npx seme-memory init`, then `npx seme-memory start`.

`seme init` asks how Seme should run its models:

1. **Local** — Ollama on this machine for embeddings and extraction. Private and free, needs a decent machine (`ollama pull bge-m3`, plus a chat model like `qwen2.5:7b`).
2. **Hosted** — OpenRouter with your own key. Easy, but every ingest costs a little money.
3. **Keyword search only** — no embeddings. Runs anywhere, search is lexical.

Extraction (turning text into memories) runs on whichever chat model you pick. Local uses an Ollama model (`SEME_LOCAL_MODEL`, default `qwen2.5:7b`), hosted uses OpenRouter. Set `SEME_LLM_PROVIDER=openrouter|ollama|auto` to force one. `thinkingmachines/inkling-2-mini` is a cheap hosted option via `SEME_EXTRACTOR_MODEL`.

Heads up on local models:

- Chat plus embedding models load side by side, so mind your RAM. `seme doctor` warns when they won't fit.
- The first call is a slow cold load, and local extraction can take minutes. Bump `SEME_LLM_TIMEOUT_MS` if it times out (default 300000 local, 90000 hosted).
- If the model doesn't answer or returns junk, the ingest shows as failed with a hint. Submit again once it's sorted.

Saving a memory directly works without any model.

Switching embedding models? Different models make different-sized vectors. Set `SEME_EMBED_DIM` (the model has to be able to make vectors that size; `qwen3-embedding` can shrink), stop Seme, and run `seme reembed`. It backs up first and only swaps the vector table once every memory is re-embedded.

Semantic recall ignores vector hits farther than `SEME_VECTOR_MAX_DISTANCE` (cosine distance, default 0.55). With `qwen3-embedding` on-topic queries land near 0.3 and off-topic ones above 0.68, so the default abstains well. If you swap embedding models and unrelated queries start returning memories, lower it.

It prints your dashboard login key once. `seme key` prints it again.

Seme listens on `127.0.0.1` only. Your data never leaves the machine unless you pick hosted models.

## Connect Claude Desktop or Cursor

```bash
seme mcp --print-config
```

Paste the snippet into `claude_desktop_config.json` (Claude Desktop) or `.cursor/mcp.json` (Cursor), then restart the client.

## Commands

| Command                 | What it does                                              |
| ----------------------- | --------------------------------------------------------- |
| `seme init`             | First-run setup                                           |
| `seme start [--port n]` | Run the API and dashboard                                 |
| `seme mcp`              | MCP server over stdio                                     |
| `seme key`              | Print the dashboard login key                             |
| `seme status`           | Is it running, where is the data                          |
| `seme reembed`          | Rebuild embeddings after changing embedding model or size |
| `seme backup`           | Consistent copy of the database into `<data dir>/backups` |
| `seme doctor`           | Check this machine is ready                               |

## Backup, restore, upgrade

- Back up with `seme backup` (safe while Seme is running). Restore by stopping Seme and copying a backup over `<data dir>/memory.db`.
- Upgrade with `npm install -g seme-memory@latest`. Your data dir isn't touched.

## Where things live

The data dir is `$SEME_STORAGE_DIR`, else `~/.hominem` if it already exists (the old default, so nobody's memories go missing), else `~/.seme`. Settings are in `<data dir>/config.json` (owner-only). Real environment variables always win over the file: `SEME_API_KEY`, `OPENROUTER_API_KEY`, `SEME_EMBED_PROVIDER` (`ollama|openrouter|none|auto`), `OLLAMA_URL`, `OLLAMA_EMBED_MODEL`, `SEME_EXTRACTOR_MODEL`, `PORT`.

## Develop

```bash
pnpm install
pnpm --filter seme-memory dev   # plain API; the web dev server proxies /api to it
```

## V1-tonight operations

1. `record_turn` — append a turn to a session
2. `end_session` — close session, trigger extraction
3. `retrieve_context` — get context block for a probe turn
4. `remember_command` — explicit "remember this"
5. `forget_command` — explicit forget with cascade
6. `boundary_command` — explicit boundary statement
7. `get_profile` — current compiled profile

## Project structure

```
src/
├── types/common.ts          — Shared types and enums
├── storage/storage.ts       — SQLite storage layer
├── schema/schema.ts         — All DDL
├── confidence/confidence.ts — Confidence, decay, promotion
├── identity/identity-core.ts — Immutable identity core
├── ingest/ingest.ts         — Turn capture, sessions, episodes
├── validation/validation-gate.ts — Deterministic provenance gate
├── resolver/resolver.ts     — ADD/MERGE/SUPERSEDE/NOOP
├── profile/profile-compiler.ts — Profile compilation
├── retrieval/retrieval.ts   — Context assembly
└── api/service.ts           — Service API
```

## License

MIT

## Author

Charles Ponti / Ponti Studios
