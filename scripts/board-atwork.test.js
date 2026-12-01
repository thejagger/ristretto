#!/usr/bin/env node
// Self-check for hooks/board-atwork.mjs — run with: node scripts/board-atwork.test.js
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const a = await import(pathToFileURL(path.join(__dirname, '..', 'hooks', 'board-atwork.mjs')).href);

  assert.strictEqual(a.HEARTBEAT_MS, 60000);
  assert.strictEqual(a.STALE_MS, 900000);

  // recordOf: what the pulling session leaves for the folder board; nothing without a feature.
  const live = { id: 'web-order-title', command: 'pull', unattended: true, phase: 'coding', round: 0, since: 5, armed: true, gate: null };
  const r = a.recordOf(live, { session: 's1', title: 'Bestelltitel', now: 100 });
  assert.strictEqual(r.v, 1);
  assert.strictEqual(r.id, 'web-order-title');
  assert.strictEqual(r.session, 's1');
  assert.strictEqual(r.unattended, true);
  assert.strictEqual(r.step, 'build');
  assert.strictEqual(r.red, false);
  assert.strictEqual(r.beat, 100);
  assert.strictEqual(r.startedAt, 100);
  assert.strictEqual(r.endedAt, null);
  assert.deepStrictEqual(r.effort.map((p) => p.state), ['done', 'current', 'todo', 'todo', 'todo']);
  assert.strictEqual(a.recordOf(null, { session: 's1', title: '', now: 1 }), null);
  assert.strictEqual(a.recordOf({ ...live, id: null }, { session: 's1', title: '', now: 1 }), null);
  // The same feature keeps the time it started; another feature starts again.
  assert.strictEqual(a.recordOf({ ...live, phase: 'review' }, { session: 's1', title: '', now: 500, prev: r }).startedAt, 100);
  assert.strictEqual(a.recordOf({ ...live, id: 'other' }, { session: 's1', title: '', now: 500, prev: r }).startedAt, 500);

  // What each step took (2026-11-24): the record carries it, so every board draws it on the
  // run's card. `at` is the step the run is in and since when; leaving a step adds its time.
  assert.deepStrictEqual([r.steps, r.at], [{}, { step: 'build', since: 100 }]);
  const same = a.recordOf(live, { session: 's1', title: '', now: 400, prev: r });
  assert.deepStrictEqual([same.steps, same.at], [{}, { step: 'build', since: 100 }], 'the same step keeps its start');
  const proving = a.recordOf({ ...live, phase: 'proving' }, { session: 's1', title: '', now: 700, prev: same });
  assert.deepStrictEqual([proving.steps, proving.at], [{ build: 600 }, { step: 'prove', since: 700 }]);
  // A fix round is review still: no step is left. Back in a step, its time adds up.
  const review = a.recordOf({ ...live, phase: 'review' }, { session: 's1', title: '', now: 1000, prev: proving });
  const fixing = a.recordOf({ ...live, phase: 'fixing' }, { session: 's1', title: '', now: 1500, prev: review });
  assert.deepStrictEqual([fixing.steps, fixing.at], [{ build: 600, prove: 300 }, { step: 'review', since: 1000 }]);
  // Stopped, the run is in no step: the one it left is counted, and resumed it counts on.
  const cut = a.recordOf({ ...live, phase: 'interrupted' }, { session: 's1', title: '', now: 2000, prev: fixing });
  assert.deepStrictEqual([cut.steps, cut.at, cut.step], [{ build: 600, prove: 300, review: 1000 }, null, 'stopped']);
  const back = a.recordOf({ ...live, phase: 'review' }, { session: 's1', title: '', now: 5000, prev: cut });
  const closed = a.endedOf(back, 5200);
  assert.deepStrictEqual([closed.steps, closed.at, closed.endedAt], [{ build: 600, prove: 300, review: 1200 }, null, 5200], 'the end closes the step it was in');
  // Another feature, or a record that had ended, starts its steps over; a record written
  // before steps were kept reads as none.
  assert.deepStrictEqual(a.recordOf({ ...live, id: 'other' }, { session: 's1', title: '', now: 900, prev: proving }).steps, {});
  assert.deepStrictEqual(a.recordOf(live, { session: 's1', title: '', now: 6000, prev: closed }).steps, {});
  const old = { ...r };
  delete old.steps;
  delete old.at;
  assert.deepStrictEqual(a.recordOf({ ...live, phase: 'proving' }, { session: 's1', title: '', now: 900, prev: old }).steps, {});
  assert.deepStrictEqual(a.endedOf(old, 900).steps, {});

  // sameShown ignores the heartbeat; needsBeat after a minute.
  assert.ok(a.sameShown(r, { ...r, beat: 999 }));
  assert.ok(!a.sameShown(r, { ...r, step: 'review' }));
  assert.ok(!a.sameShown(r, null));
  assert.ok(!a.needsBeat(r, 100 + a.HEARTBEAT_MS - 1));
  assert.ok(a.needsBeat(r, 100 + a.HEARTBEAT_MS));

  // judge: running while the heartbeat is fresh and the marker is the record's; stopped when it
  // went quiet, the marker is gone or another session owns the pull now; ended once closed.
  assert.strictEqual(a.judge(r, { owner: 's1', markerExists: true, now: 100 + a.STALE_MS - 1 }).state, 'running');
  assert.strictEqual(a.judge(r, { owner: '', markerExists: true, now: 101 }).state, 'running');
  assert.strictEqual(a.judge(r, { owner: 's1', markerExists: true, now: 100 + a.STALE_MS }).state, 'stopped');
  assert.strictEqual(a.judge(r, { owner: null, markerExists: false, now: 101 }).state, 'stopped');
  assert.strictEqual(a.judge(r, { owner: 's2', markerExists: true, now: 101 }).state, 'stopped');
  // A pull is at work before it arms (its steps 0 to 4, pull.md arms at 5): with no marker yet
  // its fresh record runs, quiet it stops.
  const early = { ...r, armed: false };
  assert.strictEqual(a.judge(early, { owner: null, markerExists: false, now: 101 }).state, 'running');
  assert.strictEqual(a.judge(early, { owner: null, markerExists: false, now: 100 + a.STALE_MS }).state, 'stopped');
  assert.strictEqual(a.judge(early, { owner: 's2', markerExists: true, now: 101 }).state, 'stopped');
  const ended = a.endedOf(r, 200);
  assert.strictEqual(ended.endedAt, 200);
  assert.strictEqual(a.judge(ended, { owner: null, markerExists: false, now: 300 }).state, 'ended');
  assert.strictEqual(a.judge(null, { owner: null, markerExists: false, now: 1 }).state, 'none');
  assert.strictEqual(a.judge({ v: 2 }, { owner: null, markerExists: false, now: 1 }).state, 'none', 'an unknown record shape is no record');

  console.log('board-atwork.test.js: all checks passed');
})().catch((err) => { console.error(err); process.exit(1); });
