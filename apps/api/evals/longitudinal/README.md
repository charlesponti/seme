# Longitudinal memory benchmark

A seeded, templated "life" fed through the real Seme ingest and extraction path, then quizzed at
checkpoints. It's step 1 of `docs/consolidation-benchmark.md`: the generator, the grader, and the
`keep_all` baseline. Same seed gives the same life (check `fingerprint`). No LLM writes the data and
no LLM grades it.

## What's in the life

Drift (city, employer, diet change), a correction (sister's name), a habit (coffee, mentioned
weekly), a one-off that matters (a skiing injury), hypotheticals, jokes and quotes that sound like
facts but aren't, and a pile of distractor chatter. About 127 episodes over 12 months.

Questions, asked at months 1, 3, 6 and 12: `current`, `as_of`, `habit`, `corrected`,
`one_off_keep`, `abstain`, `provenance`. Each has accepted phrases, forbidden (stale or fake)
phrases, and the gold source episodes.

## Run it

```bash
cd apps/api
pnpm run build:evals
SEME_EMBED_PROVIDER=ollama OLLAMA_EMBED_MODEL=qwen3-embedding:4b SEME_EMBED_DIM=1024 \
  node dist/evals/longitudinal/run.js --seed 7 --months 12 --snap /some/snaps      # phase 1: ingest, snapshot
  node dist/evals/longitudinal/sweep.js --seed 7 --snap /some/snaps --out /some/dir  # phase 2: strategies
```

Phase 1 is the slow, paid part (real extraction). It snapshots the store at each checkpoint, and
phase 2 runs every strategy on fresh copies of those snapshots, so strategies are compared on
identical memories. `regrade.js` re-scores an older single-run results file after grader changes.

It uses a throwaway store (never `~/.hominem`/`~/.seme`). Extractor and answer models come from
`SEME_EXTRACTOR_MODEL` and `SEME_ANSWER_MODEL`. A 12-month run takes about 8 minutes.

## The clock

Seme decays memories by wall-clock age. A life backdated into last year makes everything look
ancient and retrieval returns nothing, so the runner places the life so it ends today. Episode dates
are written into the DB after each episode is extracted.

## Grading

Exact match. Right means an accepted phrase appears and no forbidden phrase is asserted as the
answer. Sentences framed as past ("previously", "used to", "from <date>") don't count against an
answer. Abstain questions are right only if the answer says it doesn't know. Known soft spot: an
answer that hedges between two values can still pass if the right one is stated last, so look at the
memory dump too.

## First result (seed 7, keep_all, Haiku 5.5 extract, glm-5.3-flash answer, qwen3-embedding:4b)

29/36 right (0.81). Per type: current 0.92, abstain 1.00, habit 1.00, provenance 0.75,
corrected 0.67, as_of 0.67, **one_off_keep 0.00**. One seed and 36 questions, so treat a few points
as noise: an identical re-run of the same seed scored 0.86 once the grader was fixed.

What the failures say about the store, not the grader:

- **Important one-offs get forgotten while still `active`.** "I tore my ACL while skiing" is stored
  as `fact`, importance 0.4, decay class `fast`. After about 9 months its effective confidence is
  under the 0.15 retrieval floor, so retrieval never returns it. Checked directly: same memory at
  270 days old returns nothing. `keep_all` here isn't a true ceiling, since decay already acts as
  an unbudgeted forgetting policy.
- **A job change doesn't supersede the old job.** `works_at Tallpine Systems` and
  `started_employment_at Harbor & Vale` are both active, because the predicates differ and slot
  matching doesn't connect them. Same for the sister: Mira and Maya both stay active. The answer
  model usually rescues it by picking the later date, not always.
- Drift on city and diet worked. Abstaining and habits worked.

## Baseline, budget sweep and consolidation (seeds 7, 8, 9; 108 questions per strategy)

Strategies:

- `keep_all`: Seme as-is, decay on.
- `keep_all_nodecay`: same memories, decay off.
- `recency@B`: decay off; keep the B most recently observed memories (active + superseded), archive the rest.
- `consolidate@B`: decay off; first merge each slot's history (same subject + predicate) into one
  memory whose text is dated, e.g. `history: Austin (until 2026-02-01); current: Denver (since 2026-02-01)`,
  archiving the old rows. Then apply the same budget as `recency@B`.

Budget unit is memory count. Stores hold about 48 memories at day 360 (active only).

| strategy         | overall | per seed | ctx tokens | current | as_of | corrected | one_off | provenance |
| ---------------- | ------- | -------- | ---------- | ------- | ----- | --------- | ------- | ---------- |
| keep_all         | 74.1    | 81/78/64 | 80         | 83      | 33    | 100       | 0       | 42         |
| keep_all_nodecay | 91.7    | 94/86/94 | 151        | 97      | 67    | 78        | 100     | 75         |
| recency@10       | 53.7    | 56/53/53 | 78         | 47      | 0     | 22        | 33      | 25         |
| recency@20       | 75.0    | 78/72/75 | 133        | 81      | 0     | 44        | 67      | 75         |
| recency@30       | 82.4    | 86/78/83 | 150        | 92      | 11    | 67        | 67      | 83         |
| recency@45       | 96.3    | 97/94/97 | ~150       | 100     | 56    | 100       | 100     | 100        |
| consolidate@10   | 59.3    | 61/56/61 | ~78        | 47      | 0     | 33        | 56      | 50         |
| consolidate@20   | 77.8    | 75/72/86 | ~133       | 81      | 22    | 44        | 89      | 67         |
| consolidate@30   | 88.9    | 92/83/92 | ~150       | 94      | 44    | 89        | 100     | 67         |
| consolidate@45   | 91.7    | 97/86/92 | ~150       | 94      | 78    | 100       | 100     | 58         |

(habit and abstain are 100% everywhere, so they're left out.)

How much to trust this:

- The as_of and one_off groups have only about 9 questions each across the three seeds. One question
  moves as_of by 11 points. Treat those cells as directional.
- Overall numbers move about 4-5 points between identical runs (see the older first result below).
- Recency@45 scores above keep_all_nodecay, but it keeps 45 of about 48 memories, so that gap is
  noise, not a finding.

What it says:

- **Decay costs about 17 points** on the same memories (74 to 92). It acts as an unbudgeted forgetting
  policy that ignores importance: one-off facts vanish from retrieval while still `active`.
- **Plain recency is a strong baseline.** Keeping the 30 most recent memories (about 60% of the
  store) scores 82%, and keep-all with decay off scores 92%.
- **Consolidation beats recency at every budget,** by 3 to 6 points overall (59 vs 54 at 10, 78 vs 75
  at 20, 89 vs 82 at 30). The gain is mostly on as_of (44 vs 11 at 30, 78 vs 56 at 45) and one-offs.
  Its cost is provenance (67 vs 83 at 30, 58 vs 100 at 45): merging makes "when did I say X" harder
  to answer from the merged text.
- Consolidation is deterministic (no LLM summary yet). A model-written abstraction is the next ablation.

## Re-ingest with the superseded-vector fix (v4)

Same three seeds, re-ingested from scratch with the code that keeps vectors for superseded memories,
then swept the same way. The life's dates shift with the run day, so this is a fresh store, not the same
snapshots as v3.

| strategy         | v4 overall | v3 overall | v4 as_of | v3 as_of |
| ---------------- | ---------- | ---------- | -------- | -------- |
| keep_all         | 81.5       | 74.1       | 67       | 33       |
| keep_all_nodecay | 90.7       | 91.7       | 67       | 67       |
| recency@20       | 72.2       | 75.0       | 0        | 0        |
| recency@30       | 74.1       | 82.4       | 11       | 11       |
| recency@45       | 88.9       | 96.3       | 44       | 56       |
| consolidate@10   | 59.3       | 59.3       | 22       | 0        |
| consolidate@20   | 77.8       | 77.8       | 22       | 22       |
| consolidate@30   | 89.8       | 88.9       | 56       | 44       |
| consolidate@45   | 87.0       | 91.7       | 56       | 78       |

What this says:

- **Re-ingest noise is about 5-8 points per strategy.** keep_all moved +8 and recency@45 moved -7 with
  no code change to either. Only differences that survive both ingests count.
- **Consolidate beats recency at budgets 10, 20 and 30 in both ingests.** Averaged over the two ingests:
  budget 10 gives 59 vs 53, budget 20 gives 78 vs 74, budget 30 gives 89 vs 78. At budget 45 the two
  are within noise (87 vs 89 in v4, 92 vs 96 in v3).
- **The vector fix helps as-of where superseded history matters.** keep_all as-of goes 33 to 67, and
  consolidate@30 goes 44 to 56. The as-of group is about nine questions, so this is directional, not a
  headline. Recency still gets no as-of answers below budget 30, since it drops the old values.

## As-of retrieval fixes (what changed, and what's not yet measured)

Found while reading why as_of scored 33-56%:

1. **Wrong candidate pool.** Historical queries only searched `status='active'`, so a memory that was
   true on the as-of date but has since been superseded never got in. Only the 10 most recently
   superseded rows were added, with no time or relevance check. The pool is now every memory observed by
   the as-of date and still valid then.
2. **Wrong clock.** Decay was measured at wall-clock now. It's now measured at the as-of date.
3. **Wrong date source.** The service passes the as-of date as `to`, not `asOf`. The first version of
   fix 1 read only `asOf` and fell back to today, which emptied the pool and dropped as_of to 0%. Caught
   by a debug run on a snapshot, fixed, and the sweeps rerun.
4. **Superseded memories lost their vectors.** Superseding deleted the incumbent's `memories_vec` row,
   so as-of queries could only reach old values through keyword and graph matches. Vectors are now kept
   for superseded rows, and historical vector search widens its window before filtering to the pool.

Fix 4 is measured in the v4 section above. Existing stores still have no vectors for superseded rows
written before this change; those rows stay keyword-only until the store is re-ingested or backfilled.

## Not done yet

A model-written abstraction
ablation for consolidate, a dev/test seed split, more seeds for tighter error bars, the provenance loss
under merging, and LongMemEval.
