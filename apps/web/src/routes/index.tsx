import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { semeApi } from '../lib/api';
import { AddMemorySheet } from '../components/add-memory-sheet';
import { formatDay } from '../lib/format';

export const Route = createFileRoute('/')({
  component: Dashboard,
});

interface StatCell {
  label: string;
  value: string;
}

interface SearchResults {
  memories?: any[];
  profile_text?: string;
  abstain?: boolean;
  procedural_rules?: any[];
  graph_summary?: {
    entities?: { name: string; type: string; mention_count?: number }[];
    relationships?: { source: string; relation_type: string; target: string }[];
  };
}

function Dashboard() {
  const [stats, setStats] = useState<StatCell[] | null>(null);
  const [memories, setMemories] = useState<any[]>([]);
  const [entities, setEntities] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addSeed, setAddSeed] = useState<string | undefined>();
  const openAdd = useCallback((text?: string) => {
    setAddSeed(text);
    setAddOpen(true);
  }, []);
  const closeAdd = useCallback(() => setAddOpen(false), []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [mems, ents, rels, wiki] = await Promise.all([
        semeApi.memories({ limit: '8' }),
        semeApi.entities({ limit: '8' }),
        semeApi.relationships({ limit: '1' }),
        semeApi.wiki({ limit: '1' }),
      ]);
      setMemories(Array.isArray(mems?.memories) ? mems.memories : []);
      setEntities(Array.isArray(ents?.entities) ? ents.entities : []);
      setStats([
        { label: 'Memories', value: formatCount(mems?.total) },
        { label: 'Entities', value: formatCount(ents?.total) },
        { label: 'Relationships', value: formatCount(rels?.total) },
        { label: 'Wiki pages', value: formatCount(wiki?.total) },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load the dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-medium leading-8 tracking-[-0.01em] text-[#171717]">
            Dashboard
          </h1>
          <p className="mt-0.5 text-[12px] leading-4 text-[#888888]">
            Memory, entities, and graph activity
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => openAdd()}
            className="h-8 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[12px] font-medium text-[#171717] hover:bg-[#f5f5f5]"
          >
            Submit memory
          </button>
          <Link
            to="/graph"
            className="inline-flex h-8 items-center rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[12px] font-medium text-[#171717] hover:bg-[#f5f5f5]"
          >
            Open graph
          </Link>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-2 border-y border-[#eaeaea] sm:grid-cols-4">
        {(stats ?? PLACEHOLDER_STATS).map((cell, i) => (
          <div
            key={cell.label}
            className={`border-l border-[#eaeaea] bg-white px-5 py-5 ${CELL_BORDERS[i]}`}
          >
            <div className="font-mono text-[28px] leading-9 tabular-nums text-[#171717]">
              {stats ? cell.value : '—'}
            </div>
            <div className="mt-1 text-[12px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
              {cell.label}
            </div>
          </div>
        ))}
      </div>

      {error ? (
        <ErrorBox message={error} onRetry={load} />
      ) : (
        <>
          <SearchBlock onComposingChange={setSearching} onAdd={openAdd} />

          <Collapse open={!searching}>
            <div className="grid gap-10 pt-10 lg:grid-cols-2">
              <RecentMemories rows={memories} loading={loading} />
              <RecentEntities rows={entities} loading={loading} />
            </div>
          </Collapse>
        </>
      )}

      <AddMemorySheet open={addOpen} onClose={closeAdd} onSaved={load} initialText={addSeed} />
    </div>
  );
}

const PLACEHOLDER_STATS: StatCell[] = [
  { label: 'Memories', value: '—' },
  { label: 'Entities', value: '—' },
  { label: 'Relationships', value: '—' },
  { label: 'Wiki pages', value: '—' },
];

// Hairline dividers without a background-gap grid (which leaves a 1px sliver at
// fractional widths): a left border on every cell except the first of each row.
const CELL_BORDERS = [
  'border-l-0',
  '',
  'border-l-0 border-t sm:border-l sm:border-t-0',
  'border-t sm:border-t-0',
];

function formatCount(value: unknown): string {
  return typeof value === 'number' ? value.toLocaleString('en-US') : '—';
}

// Animates height and opacity with grid-template-rows, so content can enter and
// leave without the rows below jumping. Closed panels go `inert` (nothing inside
// takes focus or clicks) and `invisible` once the fade ends.
function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={`grid transition-[grid-template-rows,opacity,transform,visibility] duration-300 ease-out motion-reduce:transition-none ${
        open
          ? 'translate-y-0 grid-rows-[1fr] opacity-100'
          : '-translate-y-1 invisible grid-rows-[0fr] opacity-0'
      }`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

// Returns the current value, or the last non-null one while a panel animates out,
// so its content does not blank before it collapses.
function useHeld<T>(value: T | null): T | null {
  const [held, setHeld] = useState(value);
  if (value !== null && value !== held) setHeld(value);
  return value ?? held;
}

function RecentMemories({ rows, loading }: { rows: any[]; loading: boolean }) {
  const navigate = useNavigate();

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 border-b border-[#eaeaea] pb-2">
        <h2 className="text-[11px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
          Recent memories
        </h2>
        <Link to="/memories" className="text-[12px] text-[#666666] hover:text-[#171717]">
          View all →
        </Link>
      </div>
      {loading ? (
        <SkeletonRows />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-[#888888]">No memories yet.</p>
      ) : (
        <ul>
          {rows.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => navigate({ to: '/memories', search: { memory: m.id } })}
                className="flex w-full items-center gap-3 border-b border-[#eaeaea] py-2.5 text-left hover:bg-[#f5f5f5]"
              >
                <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#171717]">
                  {m.value_text}
                </span>
                <span className="shrink-0 font-mono text-[11px] uppercase leading-[18px] text-[#888888]">
                  {m.kind}
                </span>
                <span className="w-20 shrink-0 text-right font-mono text-[11px] leading-[18px] tabular-nums text-[#666666]">
                  {formatDay(m.observed_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentEntities({ rows, loading }: { rows: any[]; loading: boolean }) {
  const navigate = useNavigate();

  return (
    <section className="min-w-0">
      <div className="flex items-baseline justify-between gap-3 border-b border-[#eaeaea] pb-2">
        <h2 className="text-[11px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
          Recent entities
        </h2>
        <Link to="/entities" className="text-[12px] text-[#666666] hover:text-[#171717]">
          View all →
        </Link>
      </div>
      {loading ? (
        <SkeletonRows />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-[#888888]">No entities yet.</p>
      ) : (
        <ul>
          {rows.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => navigate({ to: '/entities', search: { entity: e.id } })}
                className="flex w-full items-center gap-3 border-b border-[#eaeaea] py-2.5 text-left hover:bg-[#f5f5f5]"
              >
                <span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[#171717]">
                  {e.name}
                </span>
                <span className="shrink-0 font-mono text-[11px] uppercase leading-[18px] text-[#888888]">
                  {e.type}
                </span>
                <span className="w-20 shrink-0 text-right font-mono text-[11px] leading-[18px] tabular-nums text-[#666666]">
                  {formatDay(e.last_seen_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SkeletonRows() {
  return (
    <div className="space-y-px pt-2">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="h-9 w-full bg-[#f5f5f5]" />
      ))}
    </div>
  );
}

const SEARCH_TABS = [
  { id: 'memories', label: 'Memories' },
  { id: 'profile', label: 'Profile' },
  { id: 'graph', label: 'Graph' },
  { id: 'rules', label: 'Rules' },
] as const;

type SearchTab = (typeof SEARCH_TABS)[number]['id'];

function SearchBlock({
  onComposingChange,
  onAdd,
}: {
  onComposingChange: (composing: boolean) => void;
  onAdd: (text: string) => void;
}) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  // The bar adds a memory by default. ⌘K morphs it into search; Esc or ⌘K again morphs it back.
  const [mode, setMode] = useState<'add' | 'search'>('add');
  const isSearch = mode === 'search';
  const [addText, setAddText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setMode((m) => (m === 'add' ? 'search' : 'add'));
        requestAnimationFrame(() => inputRef.current?.focus());
      } else if (e.key === 'Escape') {
        setMode('add');
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // Composing = typing or holding a query in search. The recent lists step aside until it's cleared.
  const composing = isSearch && (focused || query.trim() !== '');
  useEffect(() => {
    onComposingChange(composing);
  }, [composing, onComposingChange]);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<SearchTab>('memories');
  const [opening, setOpening] = useState<string | null>(null);
  const [answer, setAnswer] = useState<
    { status: 'loading' } | { status: 'ready'; text: string } | null
  >(null);
  const answerRun = useRef(0);

  const doSearch = useCallback(async () => {
    const q = query.trim();
    if (!q || loading) return;
    setLoading(true);
    setError(null);
    try {
      const data = await semeApi.search(q);
      if (data?.error) throw new Error(data.error.message ?? 'Search failed');
      setResults(data as SearchResults);
      setTab('memories');
      const texts = ((data as SearchResults).memories ?? [])
        .map((m: any) => m.value_text)
        .filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0);
      if (texts.length > 0) {
        const run = ++answerRun.current;
        setAnswer({ status: 'loading' });
        semeApi
          .answer(q, texts)
          .then((res) => {
            if (run !== answerRun.current) return;
            // Unconfigured or failed: the memories list stands on its own, so show nothing.
            setAnswer(res?.answer ? { status: 'ready', text: res.answer } : null);
          })
          .catch(() => {
            if (run === answerRun.current) setAnswer(null);
          });
      } else {
        answerRun.current++;
        setAnswer(null);
      }
    } catch (e) {
      setResults(null);
      answerRun.current++;
      setAnswer(null);
      setError(e instanceof Error ? e.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  }, [query, loading]);

  const openEntity = useCallback(
    async (name: string) => {
      if (opening) return;
      setOpening(name);
      setError(null);
      try {
        const entity = await semeApi.entityByName(name);
        const id = entity?.id ?? entity?.entity?.id;
        if (!id) throw new Error(`No entity found for ${name}`);
        await navigate({ to: '/graph', search: { focus: id } });
      } catch (e) {
        setOpening(null);
        setError(e instanceof Error ? e.message : 'Could not open that entity');
      }
    },
    [navigate, opening],
  );

  const shown = useHeld(results);
  const shownAnswer = useHeld(answer);
  const answerOpen = isSearch && results !== null && answer !== null;
  const memories = useMemo(() => shown?.memories ?? [], [shown]);
  const rules = useMemo(() => shown?.procedural_rules ?? [], [shown]);
  const graph = shown?.graph_summary;

  return (
    <section className="mt-8">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (isSearch) {
            doSearch();
            return;
          }
          const t = addText.trim();
          if (!t) return;
          onAdd(t);
          setAddText('');
        }}
      >
        <div className="relative min-w-0 flex-1">
          <span
            aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#888888]"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              className={`absolute inset-0 transition-all duration-300 ease-out motion-reduce:transition-none ${
                isSearch ? 'rotate-90 scale-50 opacity-0' : 'rotate-0 scale-100 opacity-100'
              }`}
            >
              <path d="M8 3v10M3 8h10" />
            </svg>
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              className={`absolute inset-0 transition-all duration-300 ease-out motion-reduce:transition-none ${
                isSearch ? 'rotate-0 scale-100 opacity-100' : '-rotate-90 scale-50 opacity-0'
              }`}
            >
              <circle cx="7" cy="7" r="4.25" />
              <path d="M10.5 10.5L13.5 13.5" />
            </svg>
          </span>
          <input
            ref={inputRef}
            value={isSearch ? query : addText}
            onChange={(e) => (isSearch ? setQuery(e.target.value) : setAddText(e.target.value))}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            aria-label={isSearch ? 'Search memories' : 'Add a memory'}
            className={`h-11 w-full rounded-[6px] border bg-white pl-9 pr-16 text-[16px] leading-6 text-[#171717] transition-[border-color,box-shadow] duration-300 ease-out focus:outline-none motion-reduce:transition-none ${
              isSearch
                ? 'border-[#171717] shadow-[0_0_0_3px_rgba(23,23,23,0.06)]'
                : 'border-[#d4d4d4] focus:border-[#171717]'
            }`}
          />
          {/* Native placeholders can't animate, so two overlays cross-fade instead. */}
          {(['add', 'search'] as const).map((m) => {
            const value = m === 'search' ? query : addText;
            const visible = mode === m && value === '';
            return (
              <span
                key={m}
                aria-hidden
                className={`pointer-events-none absolute left-9 right-16 top-1/2 -translate-y-1/2 truncate text-[16px] leading-6 text-[#888888] transition-all duration-300 ease-out motion-reduce:transition-none ${
                  visible ? 'translate-x-0 opacity-100' : '-translate-x-2 opacity-0'
                }`}
              >
                {m === 'add'
                  ? 'Add a memory — e.g. my sister moved to Tokyo in March'
                  : 'Ask anything — e.g. what kind of pet does he have?'}
              </span>
            );
          })}
          <kbd className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-[4px] border border-[#eaeaea] bg-[#fafafa] px-1.5 font-mono text-[11px] leading-[18px] text-[#888888]">
            {isSearch ? 'esc' : '⌘K'}
          </kbd>
        </div>
        <button
          type="submit"
          disabled={isSearch ? loading || !query.trim() : !addText.trim()}
          className="grid h-11 w-28 shrink-0 place-items-center rounded-[6px] bg-black text-[14px] font-medium text-white hover:bg-[#171717] disabled:opacity-40"
        >
          <span
            className={`col-start-1 row-start-1 transition-all duration-300 ease-out motion-reduce:transition-none ${
              isSearch ? '-translate-y-2 opacity-0' : 'translate-y-0 opacity-100'
            }`}
          >
            Add memory
          </span>
          <span
            className={`col-start-1 row-start-1 transition-all duration-300 ease-out motion-reduce:transition-none ${
              isSearch ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
            }`}
          >
            {loading ? 'Searching…' : 'Search'}
          </span>
        </button>
      </form>

      {error && <p className="mt-2 font-mono text-[12px] leading-[18px] text-[#666666]">{error}</p>}

      <Collapse open={isSearch && loading && results === null}>
        <div className="space-y-px pt-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-12 w-full bg-[#f5f5f5]" />
          ))}
        </div>
      </Collapse>

      <Collapse open={answerOpen}>
        {shownAnswer && (
          <div className="pt-5">
            <div className="border border-[#eaeaea] bg-[#fafafa] px-4 py-3" aria-live="polite">
              <div className="text-[11px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
                Quick answer
              </div>
              {/* Skeleton and answer share one grid cell, so the card keeps its height when the text lands. */}
              <div className="mt-1.5 grid">
                <div
                  aria-hidden
                  className={`col-start-1 row-start-1 flex h-6 items-center transition-opacity duration-200 ease-out motion-reduce:transition-none ${
                    shownAnswer.status === 'loading' ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  <div className="h-3 w-3/4 bg-[#eeeeee]" />
                </div>
                <p
                  className={`col-start-1 row-start-1 text-[16px] leading-6 text-[#171717] transition-opacity duration-200 ease-out motion-reduce:transition-none ${
                    shownAnswer.status === 'ready' ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  {shownAnswer.status === 'ready' ? shownAnswer.text : ''}
                </p>
              </div>
            </div>
          </div>
        )}
      </Collapse>

      <Collapse open={isSearch && results !== null}>
        {shown && (
          <div className="pt-5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono text-[11px] uppercase leading-[18px] tracking-[0.08em] text-[#888888]">
              <span className="text-[#171717]">{shown.abstain ? 'abstained' : 'answered'}</span>
              <span className="normal-case tracking-normal tabular-nums">
                {memories.length} {memories.length === 1 ? 'memory' : 'memories'}
              </span>
              {graph && (
                <span className="normal-case tracking-normal tabular-nums">
                  {graph.entities?.length ?? 0} entities · {graph.relationships?.length ?? 0}{' '}
                  relationships
                </span>
              )}
              {rules.length > 0 && (
                <span className="normal-case tracking-normal tabular-nums">
                  {rules.length} {rules.length === 1 ? 'rule' : 'rules'}
                </span>
              )}
            </div>

            <div role="tablist" className="mt-3 flex gap-6 border-b border-[#eaeaea]">
              {SEARCH_TABS.map((t) => {
                const active = t.id === tab;
                const count =
                  t.id === 'memories'
                    ? memories.length
                    : t.id === 'graph'
                      ? graph?.entities?.length
                      : t.id === 'rules'
                        ? rules.length
                        : undefined;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(t.id)}
                    className={`-mb-px border-b-2 pb-2 text-[13px] leading-5 transition-colors duration-150 ease-out motion-reduce:transition-none ${
                      active
                        ? 'border-[#171717] font-medium text-[#171717]'
                        : 'border-transparent text-[#888888] hover:text-[#171717]'
                    }`}
                  >
                    {t.label}
                    {typeof count === 'number' && (
                      <span className="ml-1.5 font-mono text-[11px] tabular-nums text-[#888888]">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="border-b border-[#eaeaea]">
              {tab === 'memories' &&
                (memories.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#888888]">
                    No memories matched.
                  </p>
                ) : (
                  memories.map((m: any) => (
                    <div key={m.id} className="border-b border-[#eaeaea] py-3 last:border-b-0">
                      <p className="text-[14px] leading-5 text-[#171717]">{m.value_text}</p>
                      <p className="mt-1 font-mono text-[11px] leading-[18px] tabular-nums text-[#888888]">
                        {[
                          m.kind,
                          m.slot ? `slot ${m.slot}` : null,
                          typeof m.confidence === 'number'
                            ? `confidence ${m.confidence.toFixed(2)}`
                            : null,
                          m.source_type,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                  ))
                ))}

              {tab === 'profile' &&
                (shown.profile_text ? (
                  <pre className="whitespace-pre-wrap bg-white py-3 text-[13px] leading-5 text-[#171717]">
                    {shown.profile_text}
                  </pre>
                ) : (
                  <p className="py-6 text-center text-[13px] text-[#888888]">No profile text.</p>
                ))}

              {tab === 'graph' &&
                (!graph ||
                ((graph.entities?.length ?? 0) === 0 &&
                  (graph.relationships?.length ?? 0) === 0) ? (
                  <p className="py-6 text-center text-[13px] text-[#888888]">No graph context.</p>
                ) : (
                  <div className="py-3">
                    <div className="text-[11px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
                      Entities
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(graph.entities ?? []).map((e) => (
                        <button
                          key={e.name}
                          type="button"
                          onClick={() => openEntity(e.name)}
                          disabled={opening !== null}
                          className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#eaeaea] bg-white px-2 py-1 text-[12px] leading-4 text-[#171717] hover:bg-[#f5f5f5] disabled:opacity-50"
                        >
                          <span className="truncate">{e.name}</span>
                          <span className="font-mono text-[10px] uppercase text-[#888888]">
                            {e.type}
                          </span>
                          <span aria-hidden className="font-mono text-[11px] text-[#888888]">
                            →
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="mt-4 text-[11px] uppercase leading-4 tracking-[0.08em] text-[#888888]">
                      Relationships
                    </div>
                    {(graph.relationships ?? []).length === 0 ? (
                      <p className="mt-1 text-[13px] text-[#888888]">None.</p>
                    ) : (
                      <ul className="mt-2 space-y-1">
                        {(graph.relationships ?? []).map((r, i) => (
                          <li
                            key={i}
                            className="font-mono text-[12px] leading-[18px] text-[#171717]"
                          >
                            {r.source} <span className="text-[#888888]">—{r.relation_type}→</span>{' '}
                            {r.target}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}

              {tab === 'rules' &&
                (rules.length === 0 ? (
                  <p className="py-6 text-center text-[13px] text-[#888888]">
                    No active procedural rules.
                  </p>
                ) : (
                  rules.map((r: any) => (
                    <div
                      key={r.id}
                      className="flex items-start gap-3 border-b border-[#eaeaea] py-3 last:border-b-0"
                    >
                      <span className="mt-0.5 shrink-0 rounded-[4px] border border-[#eaeaea] px-1.5 font-mono text-[11px] leading-[18px] tabular-nums text-[#666666]">
                        {r.priority}
                      </span>
                      <p className="text-[14px] leading-5 text-[#171717]">{r.rule_text}</p>
                    </div>
                  ))
                ))}
            </div>
          </div>
        )}
      </Collapse>
    </section>
  );
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mt-6 max-w-md rounded-[8px] border border-[#eaeaea] p-4">
      <p className="text-[13px] text-[#171717]">Could not load the dashboard: {message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 h-8 rounded-[6px] border border-[#d4d4d4] bg-white px-3 text-[12px] font-medium text-[#171717] hover:bg-[#f5f5f5]"
      >
        Retry
      </button>
    </div>
  );
}
