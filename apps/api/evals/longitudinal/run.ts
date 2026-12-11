// Phase 1: ingest one generated life with real models and snapshot the store at each checkpoint.
//   node dist/evals/longitudinal/run.js --seed 7 --months 12 --snap <dir>
// Writes <snap>/seed<N>/cp<day>.db plus meta.json. Phase 2 (sweep.js) runs strategies on the snapshots.
// Episode dates are backdated in the DB after extraction so the store has the life's clock.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { MemoryService } from '../../src/api/service.js';
import { generateLife } from './life.js';
import { ts } from './ask.js';

function arg(name: string, dflt: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1]! : dflt;
}

function backdate(dbPath: string, episodeId: string, isoDate: string): void {
  const db = new Database(dbPath);
  try {
    const t = ts(isoDate);
    db.prepare('UPDATE episodes SET started_at = ?, ended_at = ? WHERE id = ?').run(
      t,
      t,
      episodeId,
    );
    db.prepare(
      `UPDATE memories SET observed_at = ?, recorded_at = ?, valid_from = COALESCE(valid_from, ?),
              last_reinforced_at = ? WHERE source_episode_id = ?`,
    ).run(t, t, t, t, episodeId);
    // Anything this episode's memories replaced stops being true on this date.
    db.prepare(
      `UPDATE memories SET superseded_at = ?, valid_to = COALESCE(valid_to, ?)
        WHERE superseded_by_id IN (SELECT id FROM memories WHERE source_episode_id = ?)`,
    ).run(t, t, episodeId);
  } finally {
    db.close();
  }
}

async function main() {
  const seed = Number(arg('seed', '7'));
  const months = Number(arg('months', '12'));
  const snapRoot = resolve(arg('snap', join(tmpdir(), 'seme-longitudinal-snaps')));
  const snapDir = join(snapRoot, `seed${seed}`);
  mkdirSync(snapDir, { recursive: true });

  // Life ends today, so the store's decay clock sees realistic ages.
  const today = new Date();
  const epoch =
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) -
    months * 30 * 86_400_000;
  const life = generateLife({ seed, months, epoch });
  const dir = mkdtempSync(join(process.env.SEME_LONGITUDINAL_TMP || tmpdir(), `long-${seed}-`));
  const dbPath = join(dir, 'memory.db');
  const svc = new MemoryService({
    storageDir: dir,
    embeddingDim: Number(process.env.SEME_EMBED_DIM) || 1024,
  }) as any;

  const started = Date.now();
  let ingested = 0;
  const checkpointStats: Array<{ day: number; activeMemories: number; episodes: number }> = [];

  try {
    for (const [i, cp] of life.checkpoints.entries()) {
      const prev = life.checkpoints[i - 1] ?? -1;
      for (const ep of life.episodes.filter((e) => e.day <= cp && e.day > prev)) {
        const r = await svc.sourceIngestion.ingestText(
          ep.text,
          `${ep.id} ${ep.date}`,
          `life-${seed}-${ep.id}`,
          'text',
        );
        await svc.extractionPipeline.run(r.episode_id);
        backdate(dbPath, r.episode_id, ep.date);
        ingested++;
        if (ingested % 10 === 0)
          console.error(
            `ingested ${ingested}/${life.episodes.length} (${Math.round((Date.now() - started) / 1000)}s)`,
          );
      }
      const db = new Database(dbPath);
      const active = (
        db.prepare("SELECT COUNT(*) n FROM memories WHERE status='active'").get() as { n: number }
      ).n;
      await db.backup(join(snapDir, `cp${cp}.db`));
      db.close();
      checkpointStats.push({ day: cp, activeMemories: active, episodes: ingested });
      console.error(`checkpoint day ${cp}: ${active} active memories, snapshotted`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  writeFileSync(
    join(snapDir, 'meta.json'),
    JSON.stringify(
      {
        seed,
        months,
        epoch,
        fingerprint: life.fingerprint,
        checkpoints: life.checkpoints,
        checkpointStats,
        ingestSeconds: Math.round((Date.now() - started) / 1000),
        models: {
          extract: process.env.SEME_EXTRACTOR_MODEL ?? 'anthropic/claude-haiku-5.5',
          embed: process.env.SEME_EMBED_PROVIDER ?? '(default)',
        },
      },
      null,
      2,
    ),
  );
  console.error(`wrote snapshots to ${snapDir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
