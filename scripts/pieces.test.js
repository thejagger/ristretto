#!/usr/bin/env node
// Self-check for scripts/pieces.js — run with: node scripts/pieces.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'pieces.js');
const p = require('./pieces.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const A = ['# A', '', '- Goal: g', '- Design:', '  - discountedTotal — the one rule · knows no carts', '  - rule: one table', '  - used like: x — y', "  - builder's: where — how", '- Decisions:', '  - q → r', '- Depends: —', '- Provides: —', ''].join('\n');

test('a piece is the Design item with a dash that is no rule, example or builder line', () => {
  assert.deepStrictEqual(p.piecesOf(A), ['discountedTotal']);
});
test('no Design part, or a dash, has no pieces', () => {
  assert.deepStrictEqual(p.piecesOf('- Goal: g\n- Depends: —\n'), []);
  assert.deepStrictEqual(p.piecesOf('- Design: —\n- Depends: —\n'), []);
});
test('backticks, a signature, a call mark and CRLF do not change the name', () => {
  const t = '- Design:\r\n  - call: `discountedTotal(totalCents, code)` — the rule\r\n- Depends: —\r\n';
  assert.deepStrictEqual(p.piecesOf(t), ['discountedTotal']);
});
test('Depends lists ids, a dash is none', () => {
  assert.deepStrictEqual(p.dependsOf('- Depends: SHOP-14, api/SHOP-2\n'), ['SHOP-14', 'api/SHOP-2']);
  assert.deepStrictEqual(p.dependsOf('- Depends: —\n'), []);
});
test('the same name in two plans of one repo is a duplicate, whatever the case', () => {
  const B = A.replace('# A', '# B').replace('discountedTotal', 'DiscountedTotal');
  assert.deepStrictEqual(p.duplicates([{ id: 'A', repo: '.', text: A }, { id: 'B', repo: '.', text: B }]),
    [{ name: 'discountedTotal', repo: '.', ids: ['A', 'B'] }]);
});
test('a plan that depends on the owner may name its piece', () => {
  const B = A.replace('- Depends: —', '- Depends: A');
  assert.deepStrictEqual(p.duplicates([{ id: 'A', repo: '.', text: A }, { id: 'B', repo: '.', text: B }]), []);
});
test('two repos are two roadmaps', () => {
  assert.deepStrictEqual(p.duplicates([{ id: 'A', repo: 'api', text: A }, { id: 'B', repo: 'web', text: A }]), []);
});
test('the CLI prints one line per duplicate and exits 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pieces-'));
  try {
    fs.mkdirSync(path.join(dir, 'docs', 'ristretto', 'plans'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'roadmap.md'), [
      '# Ristretto Roadmap', '<!-- ristretto-format: 0.23 -->', '',
      '| Flight | Feature | Title | Tier | Status |', '|--------|---------|-------|------|--------|',
      '| f | A | a | easy | planned |', '| f | B | b | easy | planned |', '',
    ].join('\n'));
    const plan = (id, text) => fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'plans', `${id}.md`), text);
    const run = () => spawnSync(process.execPath, [SCRIPT, '--repo', dir], { encoding: 'utf8' });
    plan('A', A);
    plan('B', A.replace('# A', '# B'));
    let out = run();
    assert.strictEqual(out.status, 0, out.stderr);
    assert.strictEqual(out.stdout, 'same piece: discountedTotal — A, B\n');
    plan('B', A.replace('# A', '# B').replace('- Depends: —', '- Depends: A'));
    out = run();
    assert.strictEqual(out.status, 0, out.stderr);
    assert.strictEqual(out.stdout, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
}
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
