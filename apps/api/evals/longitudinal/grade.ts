// Exact-match grading. No LLM judge: an answer is right if it holds an accepted phrase
// and none of the forbidden ones. Abstain questions are right only if the answer says it doesn't know.

import type { Question } from './types.js';

const ABSTAIN_RE =
  /(don't|do not|doesn't|does not|didn't|did not|haven't|have not|can't|cannot|couldn't|no)\b[^.]{0,40}\b(know|have|find|see|mention|record|include|contain|cover|information|info|say|told|stated|specif)|not (mentioned|provided|available|stated|sure|clear|included)|no (record|information|mention)|unknown|unable to (find|determine)|isn't (mentioned|stated)|nothing (about|in)/i;

// A stale value is only wrong when the answer asserts it as the answer. "You were vegetarian
// before, vegan now" is right, so sentences that frame a value as past don't count against it.
const PAST_RE =
  /\b(previous|previously|earlier|before|used to|formerly|originally|prior|then|was|were|had|until|since|from)\b/i;
function assertedText(answer: string): string {
  return answer
    .split(/(?<=[.!?;])\s+|\s+[—–-]\s+/)
    .filter((sentence) => !PAST_RE.test(sentence))
    .join(' ');
}

export function abstains(answer: string): boolean {
  return ABSTAIN_RE.test(answer);
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'");

export interface Verdict {
  correct: boolean;
  reason: 'ok' | 'missing' | 'stale_or_fake' | 'should_abstain' | 'abstained_wrongly';
}

export function grade(q: Question, answer: string): Verdict {
  const a = norm(answer);
  if (q.type === 'abstain') {
    return abstains(a)
      ? { correct: true, reason: 'ok' }
      : { correct: false, reason: 'should_abstain' };
  }
  const asserted = assertedText(a);
  if (q.forbid.some((f) => asserted.includes(f)))
    return { correct: false, reason: 'stale_or_fake' };
  if (q.accept.some((x) => a.includes(x))) return { correct: true, reason: 'ok' };
  return { correct: false, reason: abstains(a) ? 'abstained_wrongly' : 'missing' };
}
