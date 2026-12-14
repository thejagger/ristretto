// Which view the board shows, and what each view holds (spec 2026-11-20 v1). The pane follows
// what happens: a run, prep, or rest. An attended pull is a brew of one card: the only
// difference is whether a person is there to ask. Pure: no $, no Node, no clock; `now` is passed in.

const upper = (s) => String(s ?? '').toUpperCase();
const currentOf = (effort) => (effort ?? []).find((p) => p.state === 'current') ?? null;

// `starting`: the command of a run this session began that has no record yet (a brew before its
// first builder, a pull before it knows its feature), or null.
export function modeOf({ starting, story, prep }) {
  if (starting || (story?.work ?? []).some((w) => w.state === 'running')) return 'run';
  if (prep) return 'prep';
  return 'rest';
}

// A long text cut at a word, with how many characters the plan has more. One a little over the
// limit is shown whole: a cut that hides a few words helps no one. By characters: the pane cuts a
// text at one line or not at all.
const CHECK = 240, SLACK = 40, SHOWN = 3;
function cut(text, limit) {
  const s = String(text ?? '');
  if (s.length <= limit + SLACK) return { text: s, more: 0 };
  const at = s.lastIndexOf(' ', limit);
  const head = s.slice(0, at > limit / 2 ? at : limit).trimEnd();
  return { text: `${head}…`, more: s.length - head.length };
}
const checkRow = (c) => ({ label: c.label ?? '', ...cut(c.text, CHECK), steps: c.steps ?? '' });
// A ruling is shown whole: only three show, and a cut one would not say what is missing.
const rulingRow = ({ topic, ruling }) => ({ topic, ruling });
const featureKey = (x) => `${x.tag ?? ''}/${x.id}`;
// Rows of several features, grouped by feature in the order the features first appear.
function byFeature(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = featureKey(r);
    if (!groups.has(key)) groups.set(key, { key, tag: r.tag, id: r.id, title: r.title ?? '', rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()];
}

// A record an older build wrote names the build step `code`.
const named = (effort) => (effort ?? []).map((p) => (p.name === 'code' ? { ...p, name: 'build' } : p));

// One run: its step, what each step took, and under it what was decided for the person and what
// is theirs to check after.
function cardOf(w, { decided, boxes }) {
  const effort = named(w.effort).map((p) => ({ ...p, ms: w.steps?.[p.name] ?? null }));
  const cur = currentOf(effort);
  const at = cur ? effort.indexOf(cur) + 1 : effort.filter((p) => p.state === 'done').length;
  const stopped = w.state === 'stopped' || w.step === 'stopped';
  const ruled = (decided?.[w.id]?.points ?? []).filter((p) => p.ruling !== null);
  return {
    key: w.key, tag: w.tag, id: w.id, title: w.title,
    word: stopped ? 'STOPPED' : upper(cur ? cur.name : w.step || 'starting'),
    step: stopped || !cur ? null : cur.name,
    count: `${at} / ${effort.length}`,
    effort, red: !!w.red, state: w.state,
    decided: ruled.slice(0, SHOWN).map(rulingRow),
    decidedMore: Math.max(0, ruled.length - SHOWN),
    checks: (boxes?.[featureKey(w)] ?? []).map(checkRow),
  };
}

function runView({ story, starting, decided }) {
  const { done, work, free, held, blocked } = story;
  const running = work.filter((w) => w.state === 'running');
  // An interrupted run still holds its repo, but nothing moves in it.
  const going = running.filter((w) => w.step !== 'stopped');
  const n = done.length + work.length + free.length + held.length + blocked.length;
  const live = going.length ? currentOf(going[0].effort)?.name ?? null : null;
  const starts = going.map((w) => w.startedAt).filter((t) => typeof t === 'number');
  const queue = [...free, ...held];
  const togo = n - done.length - running.length;
  // What it is called: a pull while every run has its person there, else a brew.
  const kind = (work.length ? work.every((w) => !w.label) : !!starting && starting !== 'brew') ? 'pull' : 'brew';
  return {
    mode: 'run',
    head: {
      mode: kind, big: String(done.length + 1), step: null, tone: 'ink', small: `/ ${n}`,
      label: going.length ? 'RUNNING' : running.length ? 'STOPPED' : kind === 'brew' ? 'BREWING' : 'STARTING', since: starts.length ? Math.min(...starts) : null,
      strip: n ? { n, done: done.length, live, red: blocked.length } : null,
      caption: [`${done.length} pulled`, going.length === 1 ? `1 in ${live ?? 'work'}` : `${going.length} running`, `${togo} to go`],
    },
    done: done.slice(-2),
    cards: work.map((w) => cardOf(w, { decided, boxes: story.boxes })),
    next: queue.slice(0, 2),
    more: Math.max(0, queue.length - 2),
  };
}

function prepView({ prep, pins, title }) {
  const points = pins?.points ?? [];
  const ruled = points.filter((p) => p.ruling !== null);
  const open = points.filter((p) => p.ruling === null);
  // Init talks the setup through the way prep talks a feature: the same view, no feature.
  const kind = prep?.kind === 'init' ? 'init' : 'prep';
  return {
    mode: 'prep',
    kind,
    head: {
      mode: 'prep', big: String(ruled.length), step: null, tone: 'ink', small: `/ ${points.length}`,
      label: 'POINTS SETTLED', since: prep?.startedAt ?? null,
      strip: points.length ? { n: points.length, done: ruled.length, live: open.length ? 'brass' : null, red: 0 } : null, caption: null,
    },
    feature: kind === 'prep' && prep?.id ? { id: prep.id, title: title || '' } : null,
    decided: ruled.map(({ topic, ruling }) => ({ topic, ruling })),
    open: open.map(({ topic, question }) => ({ topic, question, live: topic === pins?.live })),
    found: [...(pins?.found ?? [])],
  };
}

function restView({ story }) {
  const { done, free, held, checks, taken } = story;
  // A run that went quiet waits on the owner as a block does.
  const quiet = story.work.filter((w) => w.state === 'stopped').map((w) => ({ key: w.key, tag: w.tag, id: w.id, reason: w.step }));
  const blocked = [...story.blocked, ...quiet];
  const yours = checks.length + blocked.length;
  const n = done.length + free.length + held.length + blocked.length;
  return {
    mode: 'rest',
    head: {
      mode: 'rest', big: yours ? 'YOUR TURN' : 'READY', step: null, tone: yours ? 'you' : 'ink', small: '',
      label: done.length ? `${done.length} / ${n} PULLED` : `${free.length} CAN START`, since: null,
      strip: done.length ? { n, done: done.length, live: null, red: blocked.length } : null, caption: null,
    },
    checks, blocked, taken,
    // Counts only, from the plans: the triage (what needs what) is in chat, where probes can run.
    tally: story.tally ?? { findings: 0, nits: 0, later: 0 },
    // What is the owner's to test, a card per feature; what was decided for them, three per feature.
    features: byFeature(checks).map(({ rows, ...f }) => ({ ...f, checks: rows.map(checkRow), decided: taken.filter((t) => featureKey(t) === f.key).length })),
    decided: byFeature(taken).map(({ rows, ...f }) => ({ ...f, total: rows.length, points: rows.slice(0, SHOWN).map(rulingRow), more: Math.max(0, rows.length - SHOWN) })),
    next: [...free, ...held].slice(0, 2),
    counts: { done: done.length, n, free: free.length },
  };
}

export function viewOf(args) {
  if (args.mode === 'run') return runView(args);
  if (args.mode === 'prep') return prepView(args);
  return restView(args);
}

// The chip above the prompt, the view at a glance; null when there is nothing to say.
export function chipOf(view) {
  const h = view.head;
  if (view.mode === 'run') {
    const card = view.cards.find((c) => c.state === 'running') ?? view.cards[0] ?? null;
    return { label: `${upper(h.mode)} ${h.big} ${h.small}${card ? ` · ${card.id}` : ''}`, word: card ? card.word : h.label, step: card?.step ?? null, tone: 'ink', since: h.since, strip: h.strip };
  }
  if (view.mode === 'prep') {
    const n = view.decided.length + view.open.length;
    return { label: `${view.kind === 'init' ? 'INIT' : 'PREP'}${view.feature ? ` · ${view.feature.id}` : ''}`, word: n ? `${view.decided.length} / ${n} SETTLED` : 'TALKING', step: null, tone: 'brass', since: h.since, strip: h.strip };
  }
  const yours = view.checks.length + view.blocked.length;
  if (!yours && !view.counts.n) return null;
  const label = view.counts.done ? `${view.counts.done} / ${view.counts.n} PULLED${view.blocked.length ? ` · ${view.blocked.length} BLOCKED` : ''}` : `${view.counts.free} CAN START`;
  return { label, word: yours ? `YOUR TURN · ${yours}` : 'READY', step: null, tone: yours ? 'you' : 'ink', since: null, strip: h.strip };
}
