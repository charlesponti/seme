import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { evaluate, type EvaluateTestSuite, type TestCase } from 'promptfoo';
import { embeddingModelId } from '../src/embeddings/embedding-provider.js';
import { skillsEnabled } from '../src/skills/router.js';
import { CASES, type Case } from './suite/dataset.js';
import { DIARY_CASES, PEOPLE_CASES } from './suite/diary/cases.js';
import { gradeSemeCase } from './promptfoo-assertions.js';
import { semeProvider } from './promptfoo-provider.js';

const suite = process.env.SEME_EVAL_SUITE ?? 'core';
const filter = process.env.SEME_EVAL_FILTER ?? '';
const cases = selectCases(suite).filter((c) => !filter || c.id.includes(filter));

if (cases.length === 0) {
  throw new Error(`No Seme eval cases matched suite=${suite} filter=${filter || '(none)'}`);
}

const tests: TestCase[] = cases.map((c) => ({
  description: c.id,
  vars: { case: c, input: inputText(c) },
  assert: [{ type: 'javascript', value: gradeSemeCase }],
}));

const config: EvaluateTestSuite = {
  description: `Seme ${suite} extraction eval`,
  prompts: ['{{input}}'],
  providers: [semeProvider],
  tests,
  writeLatestResults: false,
};

async function main(): Promise<void> {
  const evaluation = await evaluate(config, {
    maxConcurrency: Number(process.env.SEME_EVAL_CONCURRENCY ?? 4),
    repeat: Number(process.env.SEME_EVAL_REPEATS ?? 1),
  });
  const results = evaluation.results;
  const successes = results.filter((result) => result.success).length;
  const errors = results.filter((result) => !result.response).length;
  const failures = results.length - successes - errors;
  console.log(
    `Promptfoo: ${successes} passed, ${failures} failed, ${errors} errors (${results.length} results)`,
  );
  if (results.length === 0) {
    throw new Error('Promptfoo returned no result rows');
  }
  const name = process.env.SEME_EVAL_NAME;
  if (name) {
    const file = writeNamedRun(name, {
      passed: successes,
      failed: failures,
      errors,
      total: results.length,
    });
    console.log(`Saved named run: ${file}`);
  }
  process.exitCode = failures + errors > 0 ? 1 : 0;
}

// A named run records the config it ran under, so two runs are only compared
// when the fingerprint says they're comparable (skills on/off, model, source).
// The tree is usually dirty, so a git SHA alone can't reproduce a run: the
// source hash covers src/, skills/ and evals/ as they were on disk.
function writeNamedRun(
  name: string,
  counts: { passed: number; failed: number; errors: number; total: number },
): string {
  const root = resolve(process.cwd());
  const git = (...args: string[]) => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  const config = {
    git_sha: git('rev-parse', '--short', 'HEAD'),
    git_dirty: git('status', '--porcelain', '--', '.') !== '',
    source_hash: hashTree(['src', 'skills', 'evals'].map((d) => join(root, d))),
    skills_enabled: skillsEnabled(),
    extractor_model: process.env.SEME_EXTRACTOR_MODEL ?? 'default',
    embedding_model: embeddingModelId(),
    suite,
    filter: filter || null,
    repeats: Number(process.env.SEME_EVAL_REPEATS ?? 1),
  };
  const dir = join(root, 'evals', 'baselines');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${name}.json`);
  writeFileSync(
    file,
    JSON.stringify({ name, ran_at: new Date().toISOString(), config, counts }, null, 2) + '\n',
  );
  return file;
}

function hashTree(dirs: string[]): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n === 'node_modules' || n === 'results' || n === 'baselines') continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|md|json)$/.test(n)) hash.update(p).update(readFileSync(p));
    }
  };
  dirs.forEach(walk);
  return hash.digest('hex').slice(0, 12);
}

void main();

function selectCases(name: string): Case[] {
  if (name === 'diary') return DIARY_CASES;
  if (name === 'people') return PEOPLE_CASES;
  if (name !== 'core') throw new Error(`Unknown Seme eval suite: ${name}`);
  return CASES;
}

function inputText(c: Case): string {
  if (typeof c.input === 'string') return c.input;
  return c.input.map((turn) => `${turn.role}: ${turn.content}`).join('\n');
}
