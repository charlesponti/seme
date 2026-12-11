// Shapes for the longitudinal benchmark: a generated life, and questions with known answers.

export type QuestionType =
  | 'current' // latest value wins after drift
  | 'as_of' // history survives consolidation
  | 'habit' // a repeated behavior was kept
  | 'corrected' // the correction beat the original
  | 'one_off_keep' // an important one-off isn't forgotten
  | 'abstain' // never stated, so say so
  | 'provenance'; // evidence links survive

export interface Episode {
  id: string;
  /** Days since the life began. Month = 30 days. */
  day: number;
  /** ISO date, UTC. */
  date: string;
  /** What the user typed. First person, like a real chat message. */
  text: string;
  /** What this episode is for. Never shown to the system under test. */
  tags: string[];
}

/** One value a slot held, and for how long. */
export interface FactSpan {
  slot: string;
  value: string;
  fromDay: number;
  /** Exclusive. null means still true at the end of the life. */
  toDay: number | null;
  /** Episodes in which the user states it. */
  statedIn: string[];
}

export interface Question {
  id: string;
  type: QuestionType;
  /** Ask after ingesting every episode up to and including this day. */
  checkpointDay: number;
  prompt: string;
  /** Normalized phrases; an answer is right if it contains any one. Empty for abstain. */
  accept: string[];
  /** Phrases that make the answer wrong if they appear (the stale or fake value). */
  forbid: string[];
  /** Episodes that hold the evidence. Used for provenance. */
  goldEpisodes: string[];
}

export interface Life {
  seed: number;
  months: number;
  persona: { name: string };
  episodes: Episode[];
  facts: FactSpan[];
  questions: Question[];
  checkpoints: number[];
  /** Hash of everything above, so two runs can prove they used the same life. */
  fingerprint: string;
}
