// Phase 2: run memory-management strategies over the snapshots from run.ts and grade the answers.
//   node dist/evals/longitudinal/sweep.js --seed 7 --snap <dir> --out <dir> [--budgets 10,20,30,45]
// Strategies (applied to a fresh copy of each checkpoint snapshot, so nothing leaks between them):
//   keep_all          store as ingested, Seme's normal decay on
//   keep_all_nodecay  same, but decay neutralized (isolates what decay costs)
//   recency@B         no decay; only the B most recently observed active memories stay, rest archived
// Budget unit is memory count. Nothing is hard-deleted, archived rows stay in the DB.

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { MemoryService } from '../../src/api/service.js';
import { generateLife } from './life.js';
import { ask, type Result } from './ask.js';

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1]! : dflt;
}

type Strategy = { name: string; decay: boolean; budget?: number; consolidate?: boolean };

// Consolidate: every slot (subject + predicate) with more than one stored value becomes one memory
// whose value_text is its dated history. Earlier values go to archived, so as-of questions still
// have an answer, but the store pays for one row per slot instead of one per value.
function consolidateSlots(db: Database.Database): void {
  const rows = db
    .prepare(
      `SELECT id, subject, predicate, value_text, observed_at FROM memories
        WHERE status IN ('active', 'superseded') ORDER BY observed_at ASC`,
    )
    .all() as {
    id: string;
    subject: string;
    predicate: string;
    value_text: string;
    observed_at: string;
  }[];
  const slots = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = `${r.subject}\u0000${r.predicate}`;
    slots.set(key, [...(slots.get(key) ?? []), r]);
  }
  for (const group of slots.values()) {
    if (group.length < 2) continue;
    const head = group[group.length - 1]!;
    const day = (iso: string) => iso.slice(0, 10);
    const parts = group
      .slice(0, -1)
      .map((r, i) => `${r.value_text} (until ${day(group[i + 1]!.observed_at)})`);
    const text = `history: ${parts.join(', ')}; current: ${head.value_text} (since ${day(head.observed_at)})`;
    db.prepare(
      `UPDATE memories SET value_text = ?, observed_at = ?, status = 'active', valid_to = NULL,
              superseded_by_id = NULL, superseded_at = NULL WHERE id = ?`,
    ).run(text, group[0]!.observed_at, head.id);
    for (const r of group.slice(0, -1)) {
      db.prepare("UPDATE memories SET status = 'archived' WHERE id = ?").run(r.id);
    }
  }
}

function apply(dbPath: string, s: Strategy): number {
  const db = new Database(dbPath);
  try {
    if (!s.decay) {
      db.prepare("UPDATE memories SET last_reinforced_at = ? WHERE status = 'active'").run(
        new Date().toISOString(),
      );
    }
    if (s.consolidate) consolidateSlots(db);
    // Budget covers everything still stored (active + superseded), so as-of questions can't
    // quietly get more than B memories back.
    if (s.budget !== undefined) {
      db.prepare(
        `UPDATE memories SET status = 'archived' WHERE status IN ('active', 'superseded') AND id NOT IN (
           SELECT id FROM memories WHERE status IN ('active', 'superseded')
           ORDER BY observed_at DESC, recorded_at DESC LIMIT ?)`,
      ).run(s.budget);
    }
    return (
      db
        .prepare("SELECT COUNT(*) n FROM memories WHERE status IN ('active', 'superseded')")
        .get() as { n: number }
    ).n;
  } finally {
    db.close();
  }
}

async function main() {
  const seed = Number(arg('seed', '7'));
  const snapDir = join(
    resolve(arg('snap', join(tmpdir(), 'seme-longitudinal-snaps'))),
    `seed${seed}`,
  );
  const outDir = resolve(arg('out', join(tmpdir(), 'seme-longitudinal')));
  const budgets = arg('budgets', '10,20,30,45').split(',').map(Number);
  mkdirSync(outDir, { recursive: true });
  const meta = JSON.parse(readFileSync(join(snapDir, 'meta.json'), 'utf8'));
  const life = generateLife({ seed, months: meta.months, epoch: meta.epoch });
  if (life.fingerprint !== meta.fingerprint)
    throw new Error('life fingerprint changed since ingest');

  const strategies: Strategy[] = [
    { name: 'keep_all', decay: true },
    { name: 'keep_all_nodecay', decay: false },
    ...budgets.map((b) => ({ name: `recency@${b}`, decay: false, budget: b })),
    ...budgets.map((b) => ({
      name: `consolidate@${b}`,
      decay: false,
      budget: b,
      consolidate: true,
    })),
  ];
  const tmpRoot = process.env.SEME_LONGITUDINAL_TMP || tmpdir();
  const started = Date.now();
  const out: any[] = [];

  for (const s of strategies) {
    const results: Result[] = [];
    const memCounts: number[] = [];
    for (const cp of meta.checkpoints as number[]) {
      const dir = mkdtempSync(join(tmpRoot, `sweep-${seed}-`));
      try {
        copyFileSync(join(snapDir, `cp${cp}.db`), join(dir, 'memory.db'));
        memCounts.push(apply(join(dir, 'memory.db'), s));
        const svc = new MemoryService({
          storageDir: dir,
          embeddingDim: Number(process.env.SEME_EMBED_DIM) || 1024,
        }) as any;
        for (const q of life.questions.filter((x) => x.checkpointDay === cp)) {
          results.push(await ask(svc, q, seed));
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    const byType: Record<string, { n: number; correct: number; accuracy: number }> = {};
    for (const r of results) {
      const b = (byType[r.type] ??= { n: 0, correct: 0, accuracy: 0 });
      b.n++;
      if (r.correct) b.correct++;
    }
    for (const b of Object.values(byType)) b.accuracy = b.correct / b.n;
    const row = {
      strategy: s.name,
      overall: results.filter((r) => r.correct).length / results.length,
      n: results.length,
      byType,
      memoriesAtCheckpoints: memCounts,
      meanContextTokens: Math.round(
        results.reduce((a, r) => a + r.contextTokens, 0) / results.length,
      ),
      results,
    };
    out.push(row);
    console.error(
      `seed ${seed} ${s.name}: ${(row.overall * 100).toFixed(1)}% mems=${memCounts.join('/')} tok=${row.meanContextTokens} (${Math.round((Date.now() - started) / 1000)}s)`,
    );
  }
  const file = join(outDir, `seed${seed}-sweep.json`);
  writeFileSync(
    file,
    JSON.stringify(
      { seed, months: meta.months, fingerprint: meta.fingerprint, strategies: out },
      null,
      2,
    ),
  );
  console.error(`wrote ${file}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
