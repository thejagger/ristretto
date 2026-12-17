#!/usr/bin/env node
// Self-check for scripts/cost.js — run with: node scripts/cost.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'cost.js');
const c = require('./cost.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const roadmap = (ids) => ['# Ristretto Roadmap', '', '| Flight | Feature | Title | Tier | Status |', '|---|---|---|---|---|',
  ...ids.map((id) => `| — | ${id} | The ${id} feature | easy | done |`), ''].join('\n');
const plan = (id, tests) => [`# ${id}`, '', '## Contract', '- Acceptance:', '  - [auto] it works', '',
  '## Evidence', '- 1: t', ...(tests ? [`- ${tests}`] : []), '- review: none', '', '## Approach', '- x', ''].join('\n');

// plans: { id: tests line or null }; quiet: gate-quiet.json content or undefined
function repo(dir, plans, quiet) {
  fs.mkdirSync(path.join(dir, 'docs', 'ristretto', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'roadmap.md'), roadmap(Object.keys(plans)));
  for (const [id, line] of Object.entries(plans)) fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'plans', `${id}.md`), plan(id, line));
  if (quiet !== undefined) {
    fs.mkdirSync(path.join(dir, '.ristretto'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.ristretto', 'gate-quiet.json'), JSON.stringify(quiet));
  }
  return dir;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cost-'));
const THREE = {
  A: 'tests: +4 new · +1.2 s in new tests · suite 131.0 s → 133.4 s',
  B: 'tests: +9 new · +48.0 s in new tests · suite 133.4 s → 181.4 s',
  C: 'tests: +2 new · +0.4 s in new tests',
};

test('parseCost reads the whole line', () => {
  assert.deepStrictEqual(c.parseCost('tests: +4 new · +1.2 s in new tests · suite 131.0 s → 133.4 s'), { fresh: 4, addedMs: 1200, beforeMs: 131000, nowMs: 133400 });
});
test('parseCost reads a line without a suite part', () => {
  assert.deepStrictEqual(c.parseCost('tests: +2 new · +0.4 s in new tests'), { fresh: 2, addedMs: 400, beforeMs: null, nowMs: null });
});
test('parseCost is null for any other evidence', () => {
  assert.strictEqual(c.parseCost('gates: lint ✓'), null);
});
test('formatCost writes what parseCost reads', () => {
  for (const line of Object.values(THREE)) assert.strictEqual(c.formatCost(c.parseCost(line)), line);
});
test('one repo: the suite now, the sum on record and the costliest', () => {
  const root = repo(tmp(), THREE, { 'test:ms': 315000 });
  assert.deepStrictEqual(c.report(root), ['suite now 315.0 s · 3 features on record added 49.6 s', 'costliest: B +48.0 s, A +1.2 s, C +0.4 s']);
});
test('nothing on record prints nothing', () => {
  assert.deepStrictEqual(c.report(repo(tmp(), { A: null, B: null }, { 'test:ms': 315000 })), []);
});
test('without the gate\'s record the line starts with the sum', () => {
  const lines = c.report(repo(tmp(), THREE));
  assert.ok(lines[0].startsWith('3 features on record added 49.6 s'), lines[0]);
});
test('a folder of repos: one line per repo with something on record', () => {
  const root = tmp();
  repo(path.join(root, 'api'), { A: THREE.A, B: THREE.B }, { 'test:ms': 200000 });
  repo(path.join(root, 'web'), { W: 'tests: +1 new · +0.3 s in new tests' });
  repo(path.join(root, 'docs'), { D: null }, { 'test:ms': 1000 });
  assert.deepStrictEqual(c.report(root), [
    'api: suite now 200.0 s · 2 features on record added 49.2 s · costliest: B +48.0 s, A +1.2 s',
    'web: 1 feature on record added 0.3 s · costliest: W +0.3 s',
  ]);
});
test('the CLI prints the report and exits 0', () => {
  const root = repo(tmp(), THREE, { 'test:ms': 315000 });
  const r = spawnSync(process.execPath, [SCRIPT, '--repo', root], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout.trim().split(/\r?\n/).length, 2, r.stdout);
  const empty = spawnSync(process.execPath, [SCRIPT], { cwd: tmp(), encoding: 'utf8' });
  assert.strictEqual(empty.status, 0);
  assert.strictEqual(empty.stdout, '');
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
