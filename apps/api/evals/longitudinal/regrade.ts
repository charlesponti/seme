// Re-grades a saved run with the current grader. Handy after fixing the grader, so
// answers don't have to be regenerated.   node dist/evals/longitudinal/regrade.js <results.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { generateLife } from './life.js';
import { grade } from './grade.js';

const file = process.argv[2];
if (!file) throw new Error('usage: regrade <results.json>');
const saved = JSON.parse(readFileSync(file, 'utf8'));
// Question dates depend on the epoch the run used. New runs record it; older ones started
// `months*30` days before the day they ran, so pass that day as the second argument.
const runDay = process.argv[3] ? Date.parse(process.argv[3]) : Date.now();
const epoch =
  saved.summary.epoch ??
  Date.UTC(
    new Date(runDay).getUTCFullYear(),
    new Date(runDay).getUTCMonth(),
    new Date(runDay).getUTCDate(),
  ) -
    saved.summary.months * 30 * 86_400_000;
const life = generateLife({ seed: saved.summary.seed, months: saved.summary.months, epoch });
const byId = new Map(life.questions.map((q) => [q.id, q]));
const byType: Record<string, { n: number; correct: number }> = {};
for (const r of saved.results) {
  const v = grade(byId.get(r.id)!, r.answer);
  r.correct = v.correct;
  r.reason = v.reason;
  const b = (byType[r.type] ??= { n: 0, correct: 0 });
  b.n++;
  if (v.correct) b.correct++;
}
saved.summary.overall = saved.results.filter((r: any) => r.correct).length / saved.results.length;
saved.summary.byType = Object.fromEntries(
  Object.entries(byType).map(([k, v]) => [k, { ...v, accuracy: v.correct / v.n }]),
);
writeFileSync(file, JSON.stringify(saved, null, 2));
console.log(saved.summary.overall.toFixed(3), JSON.stringify(saved.summary.byType));
