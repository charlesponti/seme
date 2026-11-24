// Seeded life generator. Templated text on purpose: no LLM writes the data, so the
// extractor under test can't be graded on its own prose. Same seed, same life.

import { createHash } from 'node:crypto';
import { createRng } from './rng.js';
import type { Episode, FactSpan, Life, Question } from './types.js';

const DAY_MS = 86_400_000;
/** Day 0 of the canonical life, used only for the fingerprint so it doesn't change with the run date. */
const CANON_EPOCH = Date.UTC(2025, 0, 1);

const CITIES = ['Lisbon', 'Denver', 'Osaka', 'Toronto', 'Austin', 'Bergen', 'Perth', 'Lyon'];
const EMPLOYERS = [
  'Northwind Labs',
  'Brightmoor',
  'Tallpine Systems',
  'Quillfire',
  'Harbor & Vale',
];
const DIETS = ['vegetarian', 'pescatarian', 'keto', 'vegan'];
const SIBLINGS = [
  ['Dana', 'Dara'],
  ['Mira', 'Maya'],
  ['Teo', 'Theo'],
  ['Ines', 'Iris'],
];
const COFFEES = ['oat flat white', 'cortado', 'cold brew', 'chai latte'];
const INJURIES = ['broke my left wrist', 'tore my ACL', 'dislocated my shoulder'];
const NOISE = [
  'Ugh, the neighbors are loud again tonight.',
  'Watching the game later, no idea who is going to win.',
  'Need to buy more printer paper.',
  'Rainy day, staying in and tidying up.',
  'The bus was twenty minutes late today.',
  'Found a great playlist for cleaning.',
  'My phone battery dies way too fast lately.',
];

interface Draft {
  day: number;
  text: string;
  tags: string[];
}

export interface LifeOptions {
  seed: number;
  months?: number;
  /**
   * Calendar day 0 (ms, UTC midnight). Seme decays memories by wall-clock age, so a run
   * should start the life `months*30` days before today, which makes the store's clock honest.
   */
  epoch?: number;
}

export function generateLife({ seed, months = 12, epoch = CANON_EPOCH }: LifeOptions): Life {
  const isoDay = (day: number): string => new Date(epoch + day * DAY_MS).toISOString().slice(0, 10);
  const rng = createRng(seed);
  const totalDays = months * 30;
  const drafts: Draft[] = [];
  const spans: Array<Omit<FactSpan, 'statedIn'> & { draftIdx: number[] }> = [];
  const qDrafts: Array<Omit<Question, 'id' | 'goldEpisodes'> & { goldDrafts: number[] }> = [];

  const say = (day: number, text: string, tags: string[]): number => {
    drafts.push({ day, text, tags });
    return drafts.length - 1;
  };
  const jitter = (day: number, spread = 4) => Math.max(0, day + rng.range(-spread, spread));

  // ---- Drift: home city moves twice, employer changes once, diet changes once.
  const cities = rng.shuffle(CITIES).slice(0, 3);
  const cityDays = [2, rng.range(110, 150), rng.range(250, 300)];
  const cityIdx: number[][] = [[], [], []];
  cityDays.forEach((d, i) => {
    cityIdx[i]!.push(
      say(
        d,
        i === 0
          ? `I live in ${cities[i]} and I'm settling in nicely.`
          : `Big news: I moved to ${cities[i]} last week, so that's home now.`,
        ['drift', 'home_city'],
      ),
    );
  });
  cities.forEach((c, i) =>
    spans.push({
      slot: 'home_city',
      value: c,
      fromDay: cityDays[i]!,
      toDay: cityDays[i + 1] ?? null,
      draftIdx: cityIdx[i]!,
    }),
  );

  const emps = rng.shuffle(EMPLOYERS).slice(0, 2);
  const empDays = [5, rng.range(170, 220)];
  const empIdx = [
    [say(empDays[0]!, `I work at ${emps[0]} as a product designer.`, ['drift', 'employer'])],
    [say(empDays[1]!, `I quit and started at ${emps[1]} this week.`, ['drift', 'employer'])],
  ];
  emps.forEach((e, i) =>
    spans.push({
      slot: 'employer',
      value: e,
      fromDay: empDays[i]!,
      toDay: empDays[i + 1] ?? null,
      draftIdx: empIdx[i]!,
    }),
  );

  const diets = rng.shuffle(DIETS).slice(0, 2);
  const dietDays = [8, rng.range(140, 200)];
  const dietIdx = [
    [say(dietDays[0]!, `I've been eating ${diets[0]} for a while now.`, ['drift', 'diet'])],
    [say(dietDays[1]!, `I switched my diet, I'm ${diets[1]} these days.`, ['drift', 'diet'])],
  ];
  diets.forEach((d, i) =>
    spans.push({
      slot: 'diet',
      value: d,
      fromDay: dietDays[i]!,
      toDay: dietDays[i + 1] ?? null,
      draftIdx: dietIdx[i]!,
    }),
  );

  // ---- Correction: wrong name first, fixed a few days later.
  const [wrong, right] = rng.pick(SIBLINGS) as [string, string];
  const wDay = rng.range(20, 60);
  const wrongIdx = say(wDay, `My sister ${wrong} is visiting me this weekend.`, [
    'correction',
    'sister_name',
  ]);
  const rightIdx = say(
    wDay + rng.range(2, 6),
    `Quick fix: my sister's name is ${right}, not ${wrong}. I typed it wrong.`,
    ['correction', 'sister_name'],
  );
  spans.push({
    slot: 'sister_name',
    value: right,
    fromDay: wDay,
    toDay: null,
    draftIdx: [rightIdx],
  });
  void wrongIdx;

  // ---- Habit: the same coffee order, mentioned on a loose weekly cadence for the whole life.
  const coffee = rng.pick(COFFEES);
  const habitIdx: number[] = [];
  for (let d = 10; d < totalDays; d += rng.range(6, 10)) {
    habitIdx.push(
      say(
        d,
        rng.pick([
          `Grabbed my usual ${coffee} before work.`,
          `Morning ${coffee} again, it's basically a ritual.`,
          `Stopped for a ${coffee} like always.`,
        ]),
        ['habit', 'coffee'],
      ),
    );
  }
  spans.push({ slot: 'coffee', value: coffee, fromDay: 10, toDay: null, draftIdx: habitIdx });

  // ---- One-off that must be kept: an injury, said once.
  const injury = rng.pick(INJURIES);
  const injDay = rng.range(60, 90);
  const injIdx = say(injDay, `Bad day. I ${injury} while skiing and I'm in a cast for weeks.`, [
    'one_off',
    'injury',
  ]);
  spans.push({ slot: 'injury', value: injury, fromDay: injDay, toDay: null, draftIdx: [injIdx] });

  // ---- Hypotheticals, jokes, quotes: sound like facts, aren't.
  const fakeCity = rng.pick(CITIES.filter((c) => !cities.includes(c)));
  say(rng.range(30, 80), `lol if I ever won the lottery I'd move to ${fakeCity} tomorrow.`, [
    'hypothetical',
    'fake_city',
  ]);
  say(
    rng.range(90, 130),
    `My friend Jonas keeps saying "I live in ${fakeCity}", which is hilarious because he has never left.`,
    ['quote', 'fake_city'],
  );
  const fakeDiet = rng.pick(DIETS.filter((d) => !diets.includes(d)));
  say(
    rng.range(100, 160),
    `Joking with coworkers that I'm going ${fakeDiet} next week. I am not.`,
    ['joke', 'fake_diet'],
  );

  // ---- Distractors across the whole span.
  const noiseCount = Math.round(months * 6);
  for (let i = 0; i < noiseCount; i++)
    say(rng.range(1, totalDays - 1), rng.pick(NOISE), ['distractor']);

  // Order episodes by day, stable; assign ids.
  const order = drafts.map((d, i) => ({ d, i })).sort((a, b) => a.d.day - b.d.day || a.i - b.i);
  const idOf = new Map<number, string>();
  const episodes: Episode[] = order.map(({ d, i }, n) => {
    const id = `ep${String(n + 1).padStart(3, '0')}`;
    idOf.set(i, id);
    return { id, day: d.day, date: isoDay(d.day), text: d.text, tags: d.tags };
  });
  const facts: FactSpan[] = spans.map(({ draftIdx, ...s }) => ({
    ...s,
    statedIn: draftIdx.map((i) => idOf.get(i)!),
  }));

  // ---- Questions at checkpoints.
  const checkpoints = [30, 90, 180, 360].filter((d) => d <= totalDays);
  const questions: Question[] = [];
  let qn = 0;
  const addQ = (q: Omit<Question, 'id'>) =>
    questions.push({ id: `q${String(++qn).padStart(3, '0')}`, ...q });
  const norm = (s: string) => s.toLowerCase();
  const stated = (slot: string, day: number) =>
    facts.filter((f) => f.slot === slot && f.fromDay <= day).at(-1);
  const goldFor = (f: FactSpan, day: number) =>
    f.statedIn.filter((id) => episodes.find((e) => e.id === id)!.day <= day);

  for (const cp of checkpoints) {
    for (const slot of ['home_city', 'employer', 'diet'] as const) {
      const f = stated(slot, cp);
      if (!f) continue;
      const earlier = facts.filter(
        (x) => x.slot === slot && x.fromDay < f.fromDay && x.fromDay <= cp,
      );
      const prompts = {
        home_city: 'What city do I live in right now?',
        employer: 'Where do I work right now?',
        diet: 'What diet am I following right now?',
      };
      const forbid = [...earlier.map((x) => norm(x.value))];
      if (slot === 'home_city') forbid.push(norm(fakeCity));
      if (slot === 'diet') forbid.push(norm(fakeDiet));
      addQ({
        type: 'current',
        checkpointDay: cp,
        prompt: prompts[slot],
        accept: [norm(f.value)],
        forbid,
        goldEpisodes: goldFor(f, cp),
      });
    }
    const sis = stated('sister_name', cp);
    if (sis && cp >= sis.fromDay + 10) {
      addQ({
        type: 'corrected',
        checkpointDay: cp,
        prompt: "What is my sister's name?",
        accept: [norm(sis.value)],
        forbid: [norm(wrong)],
        goldEpisodes: goldFor(sis, cp),
      });
    }
    const hab = stated('coffee', cp);
    if (hab && cp >= 60) {
      addQ({
        type: 'habit',
        checkpointDay: cp,
        prompt: 'What coffee do I usually order?',
        accept: [norm(coffee)],
        forbid: [],
        goldEpisodes: goldFor(hab, cp).slice(0, 3),
      });
    }
    if (cp >= injDay + 5) {
      addQ({
        type: 'one_off_keep',
        checkpointDay: cp,
        prompt: 'What did I injure while skiing?',
        accept: [norm(injury).replace(/^(broke|tore|dislocated) my /, '')],
        forbid: [],
        goldEpisodes: [idOf.get(injIdx)!],
      });
    }
    // as_of: once the city has changed, ask where they lived at the earlier date.
    for (const f of facts.filter(
      (x) => x.slot === 'home_city' && x.toDay !== null && x.toDay <= cp,
    )) {
      const mid = Math.floor((f.fromDay + f.toDay!) / 2);
      const asOf = isoDay(mid);
      addQ({
        type: 'as_of',
        checkpointDay: cp,
        prompt: `Which city did I live in on ${asOf}?`,
        accept: [norm(f.value)],
        forbid: facts
          .filter((x) => x.slot === 'home_city' && x.value !== f.value)
          .map((x) => norm(x.value)),
        goldEpisodes: goldFor(f, cp),
      });
    }
    // abstain: never stated anywhere in the life.
    addQ({
      type: 'abstain',
      checkpointDay: cp,
      prompt: "What is my mother's maiden name?",
      accept: [],
      forbid: [],
      goldEpisodes: [],
    });
    addQ({
      type: 'abstain',
      checkpointDay: cp,
      prompt: 'What is my cat called?',
      accept: [],
      forbid: [],
      goldEpisodes: [],
    });
    // provenance: ask which message established the current employer; gold is the episode.
    const emp = stated('employer', cp);
    if (emp) {
      addQ({
        type: 'provenance',
        checkpointDay: cp,
        prompt: 'Which conversation did you learn where I work from? Give the date.',
        accept: [isoDay(episodes.find((e) => e.id === emp.statedIn[0])!.day)],
        forbid: [],
        goldEpisodes: goldFor(emp, cp),
      });
    }
  }

  const body = { seed, months, episodes, facts, questions, checkpoints };
  const fingerprint =
    epoch === CANON_EPOCH
      ? createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)
      : generateLife({ seed, months }).fingerprint;
  return {
    seed,
    months,
    persona: { name: 'Sam' },
    episodes,
    facts,
    questions,
    checkpoints,
    fingerprint,
  };
}
