# Consolidation under a budget: spec

Status: draft for Charlie to veto, 2026-11-23. Nothing here is built yet.

## The claim

> At a fixed memory budget, a memory engine that **replays its own history offline** (merge, abstract, resolve, forget) answers questions about the user's life **as well as or better than keeping everything**, and clearly better than truncating by recency.

If that's true it's a real result: Seme stops being a pile that only grows and starts acting like memory. If it's false, the benchmark tells us exactly where consolidation loses facts, which is just as useful.

The claim is falsifiable. The headline artifact is one curve: **answer accuracy vs memory budget**, one line per strategy.

## Where we are today

The sleep job (`apps/api/src/sleep/sleep-job.ts`) already does the housekeeping half:

| Step                | What it does today                                                       |
| ------------------- | ------------------------------------------------------------------------ |
| `dedup`             | merges active memories with identical slot + subject + predicate + value |
| `contradiction`     | flags single-cardinality slots that have more than one active memory     |
| `decay`             | archives memories whose effective confidence has decayed                 |
| `profile_recompile` | rebuilds the compiled profile                                            |
| `graph_*`           | same three sweeps over entities and relations                            |

What it can't do: **abstract** (nine "ate out Friday" episodes into one routine), **reconcile by meaning** (only exact-value dedup today), or **choose what to forget under a budget** (decay is per-memory and time-based, not a global tradeoff). It also has no measurement. We don't know if a sleep run helps or hurts answers.

So the work is: add the abstraction/budget half, and build the instrument that says whether any of it helps.

## Part 1: the benchmark (build first)

A synthetic longitudinal life, generated, not hand-written, so we can scale it and control the truth.

**Generator inputs:** a seeded persona with a ground-truth timeline of facts (home, job, partner, pets, diet, routines, projects) and a schedule of events over N simulated months.

**Event types the generator must produce:**

1. **Drift.** A fact changes (moves city, new job). The old value becomes history.
2. **Correction.** The user fixes something they said earlier ("no, it's Maya, not Mia").
3. **Habit.** The same behavior shows up many times across weeks (should abstract into a routine).
4. **One-off.** A detail mentioned once that never matters again (should be forgettable).
5. **Distractor.** Plausible near-duplicates and chatter that shouldn't create memories.
6. **Hypothetical / joke / quote.** Things the user said that aren't facts (the existing `modality` field).

**Questions**, asked at checkpoints along the timeline (say months 1, 3, 6, 12), each tagged with its type:

| Type           | Example                                | What it tests                       |
| -------------- | -------------------------------------- | ----------------------------------- |
| `current`      | "Where does Sam live?"                 | latest value wins after drift       |
| `as_of`        | "Where did Sam live in March?"         | history survives consolidation      |
| `habit`        | "What does Sam usually do on Fridays?" | abstraction kept the pattern        |
| `corrected`    | "What's the dog's name?"               | correction beat the original        |
| `one_off_keep` | "What did Sam say about the dentist?"  | important one-offs aren't forgotten |
| `abstain`      | "What's Sam's blood type?"             | never stated, so say so             |
| `provenance`   | "Where did you learn that?"            | evidence links survive merging      |

Every question has a gold answer and a set of gold source episodes.

**Output:** deterministic given a seed. Same seed, same life, same questions, so runs are comparable.

**Why synthetic:** public memory benchmarks are mostly single-session recall. Ours needs time, drift and budget pressure, and we need to know the ground truth to grade without trusting a judge for everything. Exact-match and structured grading first, LLM judge only for free-text answers.

## Part 2: the consolidation pass (build second)

A new sleep step, `consolidate`, with three operations. Each one writes a reversible record and keeps links back to the raw rows.

1. **Merge.** Semantic duplicates (same meaning, different words) collapse into one canonical memory. Needs embedding similarity plus a check that the values don't conflict.
2. **Abstract.** Repeated episodes become a `routine` or `trait_inference` memory with `evidence` pointing at the source episodes and a count. The sources are demoted, not deleted.
3. **Expire.** Under budget pressure, score memories by expected future value and demote the lowest. Candidate score: `importance × recurrence × recency`, with `pinned` and user-stated corrections exempt. The scoring function is the research question, so it must be swappable.

**Hard rules** (from the repo's validation rules): every created memory still needs non-empty `value_text`, `subject` and `predicate`, and goes through the same gate as `rememberCommand`. Consolidation never writes rows that skip the checks.

**Reversibility:** nothing is hard-deleted. Demoted rows keep a `consolidated_into` pointer, so `as_of` and `provenance` questions can still reach the originals, and a bad pass can be rolled back.

## Part 3: the comparison

Same life, same questions, three strategies, swept across budgets (say 10%, 25%, 50%, 100% of the keep-all memory count):

| Strategy      | What it does at budget B                           |
| ------------- | -------------------------------------------------- |
| `keep_all`    | ignores B (the ceiling, and our cost reference)    |
| `recency`     | keeps the newest B memories                        |
| `consolidate` | runs the sleep pass until the active set fits in B |

Plus `consolidate_ablate_*` runs that turn each operation off, so we can say which of merge, abstract or expire earned the gain.

**Metrics, per question type and overall:** accuracy, abstention correctness, provenance correctness, active-memory count, tokens in context, retrieval latency.

**Pass bar (proposed, to be argued with):**

- At 50% budget, `consolidate` is within 2 points of `keep_all` overall.
- At 25% budget, `consolidate` beats `recency` by at least 10 points, with `habit` and `as_of` driving it.
- `abstain` and `provenance` never drop more than 3 points below `keep_all`. If consolidation makes the engine confidently wrong or unable to cite, it fails regardless of the headline number.
- A dev/test split on the generated lives: tune scoring on dev seeds, report test seeds once.

## Risks

- **Synthetic lives are too clean.** Real life is messier. Mitigation: later, replay a scrubbed slice of the real store (with Charlie's yes, never writing to it) as a sanity check.
- **The generator leaks into the extractor.** If the same model writes the life and reads it, it's grading itself. Use a different model for generation than for extraction.
- **Judge noise.** Prefer structured gold answers. Treat gaps under about 5 points as ties, same as `docs/extraction-learnings.md`.
- **Cost.** A 12-month life times three strategies times four budgets adds up. Cache the extraction once per life; only the consolidation and answer steps rerun.

## Build order

1. Eval plumbing: named, fingerprinted runs so results are comparable (small, see below).
2. Generator + gold questions + exact-match grader. Run `keep_all` only, to get a ceiling.
3. `recency` baseline and the budget sweep harness.
4. `consolidate` step: merge first, then abstract, then expire.
5. Ablations, dev/test split, write up.

Step 2 is the first real go/no-go: if `keep_all` can't answer its own benchmark well, consolidation can't be judged and we fix retrieval first.

## Open questions for Charlie

- Budget unit: count of memories, or tokens of compiled context? Count is simpler; tokens is what actually costs.
- OK to hold the line that consolidation never hard-deletes? It costs storage but keeps everything reversible.
- Is a 12-month synthetic life enough, or do we want a 3-year one to stress decay?
