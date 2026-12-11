// Shared bits: ask one question against a MemoryService and grade the answer.

import { answerFromMemories } from '../../src/search/answer.js';
import { grade } from './grade.js';
import type { Question, QuestionType } from './types.js';

export const ts = (isoDate: string) => `${isoDate}T12:00:00.000Z`;

export type Result = {
  id: string;
  type: QuestionType;
  checkpointDay: number;
  prompt: string;
  answer: string;
  correct: boolean;
  reason: string;
  retrieved: number;
  contextTokens: number;
};

export async function ask(svc: any, q: Question, seed: number): Promise<Result> {
  const asOf = q.type === 'as_of' ? q.prompt.match(/\d{4}-\d{2}-\d{2}/)?.[0] : undefined;
  const ctx = await svc.retrieveContext(
    `life-${seed}-q-${q.id}`,
    q.prompt,
    asOf ? { asOf: ts(asOf), historical: true } : undefined,
  );
  const lines: string[] = ctx.memories.map(
    (m: any) => `${m.value_text} (said ${String(m.observed_at).slice(0, 10)})`,
  );
  let answer: string;
  if (ctx.abstain || lines.length === 0) answer = "I don't know, nothing in memory covers that.";
  else {
    try {
      answer = (await answerFromMemories(q.prompt, lines)).answer;
    } catch (e: any) {
      answer = `ERROR ${e.message}`;
    }
  }
  const v = grade(q, answer);
  return {
    id: q.id,
    type: q.type,
    checkpointDay: q.checkpointDay,
    prompt: q.prompt,
    answer,
    correct: v.correct,
    reason: v.reason,
    retrieved: lines.length,
    contextTokens: Math.ceil(lines.join('\n').length / 4),
  };
}
