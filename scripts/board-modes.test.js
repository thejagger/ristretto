#!/usr/bin/env node
// Self-check for hooks/board-modes.mjs — run with: node scripts/board-modes.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const modes = await import(pathToFileURL(path.join(__dirname, '..', 'hooks', 'board-modes.mjs')).href);

  const story = (over) => ({ view: 'branch', work: [], done: [], blocked: [], checks: [], taken: [], free: [], held: [], boxes: {}, ...over });
  const effort = [{ name: 'plan', state: 'done' }, { name: 'build', state: 'done' }, { name: 'prove', state: 'done' }, { name: 'review', state: 'current', progress: 0.5 }, { name: 'close', state: 'todo' }];
  const work = (id, state = 'running') => ({ key: `work--${id}`, tag: null, id, title: id, step: 'review', red: false, effort, startedAt: 1000, state, label: 'unattended' });
  const rows = (n, p) => Array.from({ length: n }, (_, i) => ({ key: `${p}${i}`, tag: null, id: `${p}${i}`, title: `${p}${i}`, meta: '', checks: 0 }));
  const view = (o) => modes.viewOf({ starting: null, story: story(), prep: null, pins: null, decided: {}, title: '', now: 0, ...o });

  // Which view: a run, prep or rest; the first that fits. A run is one whoever does it: an
  // attended pull is a brew of one card.
  assert.strictEqual(modes.modeOf({ starting: null, story: story({ work: [work('a')] }), prep: null }), 'run');
  assert.strictEqual(modes.modeOf({ starting: null, story: story({ work: [{ ...work('a'), label: '' }] }), prep: { startedAt: 1 } }), 'run', 'an attended pull is a run too');
  assert.strictEqual(modes.modeOf({ starting: 'brew', story: story(), prep: null }), 'run', 'a brew before its first builder');
  assert.strictEqual(modes.modeOf({ starting: 'pull', story: story(), prep: { startedAt: 1 } }), 'run', 'a pull before it names its feature');
  assert.strictEqual(modes.modeOf({ starting: null, story: story({ work: [work('a', 'stopped')] }), prep: null }), 'rest', 'a stopped run is not a brew');
  assert.strictEqual(modes.modeOf({ starting: null, story: story(), prep: { startedAt: 1 } }), 'prep');
  assert.strictEqual(modes.modeOf({ starting: null, story: story(), prep: null }), 'rest');

  // A run: two done, the cards, two next, the rest a count.
  const brew = view({ mode: 'run', story: story({ done: rows(5, 'd'), work: [work('w')], free: rows(30, 'f'), held: rows(9, 'h') }), now: 5000 });
  assert.deepStrictEqual([brew.mode, brew.head.mode], ['run', 'brew']);
  assert.deepStrictEqual(brew.done.map((r) => r.id), ['d3', 'd4']);
  assert.deepStrictEqual(brew.next.map((r) => r.id), ['f0', 'f1']);
  assert.strictEqual(brew.more, 37);
  assert.strictEqual(brew.head.big, '6');
  assert.strictEqual(brew.head.small, '/ 45');
  assert.strictEqual(brew.head.since, 1000);
  assert.deepStrictEqual(brew.head.strip, { n: 45, done: 5, live: 'review', red: 0 });
  assert.deepStrictEqual(brew.head.caption, ['5 pulled', '1 in review', '39 to go']);
  assert.strictEqual(brew.cards.length, 1);
  assert.deepStrictEqual([brew.cards[0].word, brew.cards[0].step, brew.cards[0].count], ['REVIEW', 'review', '4 / 5']);
  const two = view({ mode: 'run', story: story({ work: [work('a'), work('b')] }) });
  assert.strictEqual(two.cards.length, 2, 'one card per running pull');
  assert.strictEqual(two.head.caption[1], '2 running');

  // An attended pull: the same view, called a pull. Under its card what each step took, what was
  // decided for the person (by feature) and what is theirs to test after.
  const pins = { points: [{ topic: 'Rows', question: '', ruling: 'Even' }, { topic: 'Clock', question: 'where?', ruling: null }], found: [], live: 'Clock' };
  const mine = { ...work('a'), label: '', steps: { plan: 240000, build: 60000 } };
  const pull = view({ mode: 'run', story: story({ work: [mine], free: rows(1, 'f'), boxes: { '/a': [{ label: '', text: 'look', steps: 'open it' }], '/f0': [{ label: '', text: 'not this card\'s', steps: '' }] } }), decided: { a: pins, z: pins }, now: 5000 });
  assert.deepStrictEqual([pull.mode, pull.head.mode, pull.head.big, pull.head.small, pull.head.label, pull.head.since], ['run', 'pull', '1', '/ 2', 'RUNNING', 1000]);
  const card = pull.cards[0];
  assert.deepStrictEqual([card.id, card.word, card.step, card.count], ['a', 'REVIEW', 'review', '4 / 5']);
  assert.deepStrictEqual(card.effort.map((p) => [p.name, p.state, p.ms]), [['plan', 'done', 240000], ['build', 'done', 60000], ['prove', 'done', null], ['review', 'current', null], ['close', 'todo', null]]);
  assert.deepStrictEqual(card.decided, [{ topic: 'Rows', ruling: 'Even' }]);
  assert.deepStrictEqual(card.checks, [{ label: '', text: 'look', more: 0, steps: 'open it' }]);
  // More than three rulings: the card shows three and counts the rest.
  const many = { points: Array.from({ length: 5 }, (_, i) => ({ topic: `q${i}`, question: '', ruling: `r${i}` })), found: [], live: null };
  const full = view({ mode: 'run', story: story({ work: [mine] }), decided: { a: many } }).cards[0];
  assert.deepStrictEqual([full.decided.map((d) => d.topic), full.decidedMore], [['q0', 'q1', 'q2'], 2]);
  assert.strictEqual(card.decidedMore, 0);
  assert.deepStrictEqual([brew.cards[0].decided, brew.cards[0].checks], [[], []]);
  // One unattended run among them makes it a brew.
  assert.strictEqual(view({ mode: 'run', story: story({ work: [mine, work('b')] }) }).head.mode, 'brew');
  // Before any card: what was started says what it is called.
  assert.deepStrictEqual([view({ mode: 'run', starting: 'brew' }).head.mode, view({ mode: 'run', starting: 'brew' }).head.label], ['brew', 'BREWING']);
  assert.deepStrictEqual([view({ mode: 'run', starting: 'shot' }).head.mode, view({ mode: 'run', starting: 'pull' }).head.label], ['pull', 'STARTING']);
  // An interrupted run holds its repo but nothing moves: STOPPED, and no running clock.
  const stopped = view({ mode: 'run', story: story({ work: [{ ...mine, step: 'stopped', effort: effort.map((p) => ({ name: p.name, state: 'todo' })) }] }) });
  assert.deepStrictEqual([stopped.cards[0].word, stopped.cards[0].step, stopped.head.label, stopped.head.since], ['STOPPED', null, 'STOPPED', null]);
  assert.strictEqual(stopped.head.caption[1], '0 running');

  // Prep: the points settled, open, and the facts.
  const prep = view({ mode: 'prep', prep: { startedAt: 7, id: 'R-33' }, pins: { ...pins, found: ['a fact'] }, title: 'Board' });
  assert.deepStrictEqual([prep.head.big, prep.head.small, prep.head.label, prep.head.since], ['1', '/ 2', 'POINTS SETTLED', 7]);
  assert.deepStrictEqual(prep.head.strip, { n: 2, done: 1, live: 'brass', red: 0 });
  assert.deepStrictEqual(prep.feature, { id: 'R-33', title: 'Board' });
  assert.deepStrictEqual(prep.open, [{ topic: 'Clock', question: 'where?', live: true }]);
  assert.deepStrictEqual(prep.found, ['a fact']);
  assert.strictEqual(view({ mode: 'prep', prep: { startedAt: 7, id: null } }).feature, null);

  // A record an older build wrote names the build step `code`: the card reads it as build.
  const old = view({ mode: 'run', story: story({ work: [{ ...work('o'), effort: [{ name: 'plan', state: 'done' }, { name: 'code', state: 'current', progress: 0.5 }, { name: 'review', state: 'todo' }, { name: 'close', state: 'todo' }] }] }) });
  assert.deepStrictEqual([old.cards[0].word, old.cards[0].step, old.cards[0].effort[1].name], ['BUILD', 'build', 'build']);

  // A run that went quiet is the owner's to look at: rest lists it with what is blocked.
  const quiet = view({ mode: 'rest', story: story({ work: [{ ...work('q', 'stopped'), step: 'stopped after plan' }] }) });
  assert.deepStrictEqual(quiet.blocked.map((b) => [b.id, b.reason]), [['q', 'stopped after plan']]);
  assert.strictEqual(quiet.head.big, 'YOUR TURN');

  // Rest: whose turn it is.
  const chk = (id, o) => ({ tag: null, id, title: id.toUpperCase(), label: '', text: 't', steps: '', ...o });
  const rest = view({ mode: 'rest', story: story({ checks: [chk('a')], done: rows(2, 'd') }) });
  assert.deepStrictEqual([rest.head.big, rest.head.tone], ['YOUR TURN', 'you']);
  assert.strictEqual(view({ mode: 'rest' }).head.big, 'READY');

  // Rest groups what is the owner's by feature (2026-12-01): a card each with its title, a long
  // criterion cut at a word, and of what was decided three per feature and a count.
  const long = 'word '.repeat(80).trim();
  const tk = (id, n) => Array.from({ length: n }, (_, i) => ({ tag: null, id, title: 'T', topic: `q${i}`, ruling: `r${i}` }));
  const grouped = view({ mode: 'rest', story: story({ checks: [chk('a', { label: 'Live', steps: 'open it' }), chk('b', { text: long }), chk('a')], taken: tk('a', 5) }) });
  assert.deepStrictEqual(grouped.features.map((f) => [f.id, f.title, f.checks.length, f.decided]), [['a', 'A', 2, 5], ['b', 'B', 1, 0]]);
  assert.deepStrictEqual(grouped.features[0].checks[0], { label: 'Live', text: 't', more: 0, steps: 'open it' });
  const cutOne = grouped.features[1].checks[0];
  assert.ok(cutOne.text.length <= 241 && cutOne.text.endsWith('word…'), cutOne.text);
  assert.strictEqual(cutOne.more, long.length - (cutOne.text.length - 1));
  assert.deepStrictEqual(grouped.decided.map((d) => [d.id, d.title, d.total, d.points.length, d.more]), [['a', 'T', 5, 3, 2]]);
  assert.deepStrictEqual(grouped.decided[0].points[0], { topic: 'q0', ruling: 'r0' });
  // A ruling is shown whole: only three show, and a cut one would not say what is missing.
  const wordy = { ...tk('a', 1)[0], ruling: 'word '.repeat(80).trim() };
  assert.strictEqual(view({ mode: 'rest', story: story({ taken: [wordy] }) }).decided[0].points[0].ruling, wordy.ruling);
  // A criterion a little over the limit is shown whole: a cut that hides a few words helps no one.
  assert.strictEqual(view({ mode: 'rest', story: story({ checks: [chk('a', { text: 'x '.repeat(135).trim() })] }) }).features[0].checks[0].more, 0);
  // Two repos' features of one id stay two cards.
  assert.strictEqual(view({ mode: 'rest', story: story({ checks: [chk('a'), { ...chk('a'), tag: 'api' }] }) }).features.length, 2);

  // The chip above the prompt, one per view; nothing at all to say, no chip.
  assert.deepStrictEqual([modes.chipOf(brew).label, modes.chipOf(brew).word, modes.chipOf(brew).step], ['BREW 6 / 45 · w', 'REVIEW', 'review']);
  assert.deepStrictEqual([modes.chipOf(pull).label, modes.chipOf(pull).word, modes.chipOf(pull).step], ['PULL 1 / 2 · a', 'REVIEW', 'review']);
  assert.deepStrictEqual([modes.chipOf(view({ mode: 'run', starting: 'brew' })).label, modes.chipOf(view({ mode: 'run', starting: 'brew' })).word], ['BREW 1 / 0', 'BREWING']);
  assert.deepStrictEqual([modes.chipOf(prep).label, modes.chipOf(prep).word, modes.chipOf(prep).tone], ['PREP · R-33', '1 / 2 SETTLED', 'brass']);
  assert.deepStrictEqual([modes.chipOf(rest).word, modes.chipOf(rest).tone], ['YOUR TURN · 1', 'you']);
  // Init (2026-11-21) talks the setup through as prep talks a feature: the same view, its own word,
  // and never a feature, even when its first word happens to be one.
  const init = view({ mode: 'prep', prep: { startedAt: 9, id: 'R-33', kind: 'init' }, pins, title: 'Board' });
  assert.strictEqual(init.kind, 'init');
  assert.strictEqual(init.feature, null);
  assert.deepStrictEqual([modes.chipOf(init).label, modes.chipOf(init).word], ['INIT', '1 / 2 SETTLED']);
  assert.strictEqual(prep.kind, 'prep');
  assert.strictEqual(modes.chipOf(view({ mode: 'rest' })), null);

  console.log('board-modes.test.js: all checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
