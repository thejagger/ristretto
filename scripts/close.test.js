#!/usr/bin/env node
// Self-check for scripts/close.js — run with: node scripts/close.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const SCRIPT = path.join(__dirname, 'close.js');
const c = require('./close.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const plan = [
  '# x',
  '',
  '## Contract',
  '- Acceptance:',
  '  - [auto] it works',
  '- Provides: —',
  '- Decisions:',
  '  - prep ruling: the list sorts by date',
  '',
  '## Approach',
  '- Likely touchpoints: src/a.js',
  '',
].join('\n');

const input = (over = {}) => ({
  evidence: ['1: test/a.test.js', 'review: /code-review high · fixed: 1 · open: 0'],
  decisions: [],
  findings: [],
  escalated: null,
  ...over,
});

const roadmap = [
  '# Ristretto Roadmap',
  '',
  '| Flight | Feature | Title | Tier | Status |',
  '|---|---|---|---|---|',
  '| — | x | The x feature | easy | in-progress |',
  '| — | y | The y feature | normal | planned |',
  '',
].join('\n');

test('writesEvidence', () => {
  const out = c.closePlan(plan, input());
  assert.ok(out.includes('## Evidence\n- 1: test/a.test.js\n- review: /code-review high · fixed: 1 · open: 0'), out);
});

test('reclosingReplacesEvidence', () => {
  const old = plan.replace('## Approach', '## Evidence\n- 1: pending human\n- gates: old\n\n## Approach');
  const out = c.closePlan(old, input());
  assert.ok(!out.includes('gates: old') && !out.includes('pending human'), out);
  assert.ok(out.includes('- 1: test/a.test.js'));
  assert.ok(out.includes('## Approach\n- Likely touchpoints: src/a.js\n'), 'Approach stays');
  assert.strictEqual(out.split('## Evidence').length, 2, 'one Evidence section');
});

test('decisionsBecomeTaken', () => {
  const out = c.closePlan(plan, input({ decisions: [{ question: 'which client?', ruling: 'the bare one' }] }));
  assert.ok(out.includes('  - prep ruling: the list sorts by date\n  - taken: which client? → the bare one\n'), out);
  const bare = plan.replace('- Decisions:\n  - prep ruling: the list sorts by date\n', '');
  const out2 = c.closePlan(bare, input({ decisions: [{ question: 'q', ruling: 'r' }] }));
  assert.ok(out2.includes('- Provides: —\n- Decisions:\n  - taken: q → r\n\n## Approach'), out2);
});

test('findingsSection', () => {
  const out = c.closePlan(plan, input({ findings: ['src/a.js:3 loads rows twice', 'src/b.js:9 unused import'] }));
  assert.ok(out.includes('## Open findings\n- src/a.js:3 loads rows twice\n- src/b.js:9 unused import'), out);
  assert.ok(!c.closePlan(plan, input()).includes('## Open findings'));
  const again = c.closePlan(out, input());
  assert.ok(!again.includes('## Open findings'), 'a re-close with no findings clears the old section');
});

// A builder's report reached only the session that sent it: a brew stopped, and the next one lost
// a `setup:` line, a ticket comment and the open items (notarztverband, 2026-12-11).
test('reportOutlivesTheSession', () => {
  const report = ['built: the list sorts by date', 'test: open /list, the newest is first', 'setup: start: npm run dev'];
  const out = c.closePlan(plan, input({ report }));
  assert.ok(out.includes('## Report\n- built: the list sorts by date\n- test: open /list, the newest is first\n- setup: start: npm run dev\n'), out);
  const again = c.closePlan(out, input({ report: ['built: x'] }));
  assert.strictEqual(again.split('## Report').length, 2, 'a re-close replaces the report');
  assert.ok(!c.closePlan(plan, input()).includes('## Report'), 'no report, no section');
});

test('escalationFlipsTier', () => {
  const out = c.closePlan(plan, input({ escalated: 'needs a migration' }));
  assert.ok(out.includes('- tier: normal · escalated from easy: needs a migration'), out);
  const r = c.closeRoadmap(roadmap, 'x', { escalated: 'needs a migration' });
  assert.ok(r.includes('| — | x | The x feature | normal | done |'), r);
});

test('roadmapOnlyStatus', () => {
  const r = c.closeRoadmap(roadmap, 'x', { escalated: null });
  assert.ok(r.includes('| — | x | The x feature | easy | done |'), r);
  assert.ok(r.includes('| — | y | The y feature | normal | planned |'), 'other rows untouched');
});

test('crlfSurvives', () => {
  const p = c.closePlan(plan.replace(/\n/g, '\r\n'), input({ findings: ['f'], decisions: [{ question: 'q', ruling: 'r' }] }));
  const r = c.closeRoadmap(roadmap.replace(/\n/g, '\r\n'), 'x', { escalated: null });
  for (const t of [p, r]) assert.ok(t.includes('\r\n') && !/[^\r]\n/.test(t), 'no bare \\n');
});

// The walk found real bugs on a done feature, and the fix ran outside ristretto: nothing moved the
// fixed findings to Evidence (notarztverband, 2026-12-14). A fix close keeps the plan's record.
const done = plan.replace('## Approach', [
  '## Evidence', '- 1: test/a.test.js', '- gates: old', '- review: /code-review high · fixed: 0 · open: 2', '',
  '## Open findings', '- src/a.js:3 loads rows twice', '- the list keeps its place — not as expected in T, 2026-12-14: jumps to top',
  '  seen twice', '- src/b.js:9 unused import', '', '## Approach'].join('\n'));

test('fixMovesFindingsToEvidence', () => {
  const out = c.closePlan(done, input({
    fixed: [{ finding: 2, proof: 'list keeps scrollY, red→green' }],
    evidence: ['gates: lint, test', 'review: /code-review high · fixed: 0 · open: 0'],
    findings: ['src/c.js:1 new nit'],
    decisions: [{ question: 'which state?', ruling: 'the current one' }],
  }));
  assert.ok(out.includes('## Evidence\n- 1: test/a.test.js\n- gates: lint, test\n- review: /code-review high · fixed: 0 · open: 0\n'
    + '- fixed: the list keeps its place — not as expected in T, 2026-12-14: jumps to top — list keeps scrollY, red→green\n\n'), out);
  assert.ok(out.includes('## Open findings\n- src/a.js:3 loads rows twice\n- src/b.js:9 unused import\n- src/c.js:1 new nit\n\n'), out);
  assert.ok(!out.includes('seen twice') && !out.includes('gates: old'), out);
  assert.ok(out.includes('  - taken: which state? → the current one'), out);
});

test('fixOfTheLastFindingDropsTheSection', () => {
  const one = c.closePlan(done, input({ fixed: [{ finding: 1, proof: 'a' }, { finding: 3, proof: 'b' }, { finding: 2, proof: 'c' }], evidence: [] }));
  assert.ok(!one.includes('## Open findings') && one.includes('## Approach'), one);
  assert.strictEqual(one.split('- fixed: ').length, 4, one);
});

test('fixRefusesAFindingItDoesNotHave', () => {
  for (const fixed of [[{ finding: 4, proof: 'x' }], [{ finding: 1, proof: 'x' }, { finding: 1, proof: 'y' }], [{ finding: '1', proof: 'x' }]]) {
    assert.throws(() => c.closePlan(done, input({ fixed })), /nothing written/);
  }
});

test('cliFixKeepsThePlanOnARefusal', () => {
  const root = tmp();
  repo(root, ['x']);
  const file = path.join(root, 'docs', 'ristretto', 'plans', 'x.md');
  fs.writeFileSync(file, done);
  const r = cli(root, ['x'], JSON.stringify(input({ fixed: [{ finding: 9, proof: 'x' }] })));
  assert.strictEqual(r.status, 2);
  assert.ok(r.stderr.includes('finding 9'), r.stderr);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), done, 'nothing written');
});

function repo(dir, ids) {
  fs.mkdirSync(path.join(dir, 'docs', 'ristretto', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'roadmap.md'),
    roadmap.replace('| — | y |', ids.includes('y') ? '| — | y |' : '| — | zz |').replace('| x |', `| ${ids[0]} |`));
  for (const id of ids) fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'plans', `${id}.md`), plan);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'close-'));
const cli = (cwd, args, stdin) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', input: stdin });

test('cliDeletesBuildPlan', () => {
  const root = tmp();
  repo(root, ['x']);
  fs.mkdirSync(path.join(root, '.ristretto', 'build'), { recursive: true });
  fs.writeFileSync(path.join(root, '.ristretto', 'build', 'x.md'), 'build plan');
  const r = cli(root, ['x'], JSON.stringify(input()));
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.ok(out.plan && out.roadmap);
  assert.ok(!fs.existsSync(path.join(root, '.ristretto', 'build', 'x.md')));
  assert.ok(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'roadmap.md'), 'utf8').includes('| easy | done |'));
  assert.ok(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'x.md'), 'utf8').includes('## Evidence'));
});

test('cliSameIdTwoRepos', () => {
  const root = tmp();
  repo(path.join(root, 'api'), ['x']);
  repo(path.join(root, 'web'), ['x']);
  const refused = cli(root, ['x'], JSON.stringify(input()));
  assert.strictEqual(refused.status, 2);
  assert.ok(/api/.test(refused.stderr) && /web/.test(refused.stderr), refused.stderr);
  const ok = cli(root, ['x', '--repo', 'web'], JSON.stringify(input()));
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.ok(fs.readFileSync(path.join(root, 'api', 'docs', 'ristretto', 'roadmap.md'), 'utf8').includes('in-progress'), 'api untouched');
});

test('cliBadInputRefuses', () => {
  const root = tmp();
  repo(root, ['x']);
  const r = cli(root, ['x'], 'not json');
  assert.strictEqual(r.status, 2);
  assert.strictEqual(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'x.md'), 'utf8'), plan, 'nothing written');
});

// A pull on Windows fed the input through `cmd /c ... < file` at every close: PowerShell has no
// `<`, and a failed stdin read said only "input must be JSON".
test('cliReadsInputFile', () => {
  const root = tmp();
  repo(root, ['x']);
  fs.mkdirSync(path.join(root, '.ristretto'), { recursive: true });
  const file = path.join(root, '.ristretto', 'close-x.json');
  fs.writeFileSync(file, String.fromCharCode(0xfeff) + JSON.stringify(input())); // a BOM, as Windows PowerShell writes one
  const r = cli(root, ['x', '--input', '.ristretto/close-x.json']);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'roadmap.md'), 'utf8').includes('| easy | done |'));
  assert.ok(!fs.existsSync(file), 'the input file is transient: gone once it is placed');
});

// Evidence quotes regexes and Windows paths. A builder that types `\w` or `C:\work` into the JSON
// meant a backslash; refusing it had the whole 6-8 KB input written again, 19 times in one week.
test('cliKeepsStrayBackslashes', () => {
  const root = tmp();
  repo(root, ['x']);
  const raw = '{"evidence": ["1: grep \\w+ in C:\\work\\x, a \\"quote\\", a pair \\\\d, a tab\\tand \\u00e4 but \\under"], "decisions": [], "findings": [], "escalated": null}';
  assert.throws(() => JSON.parse(raw), 'the fixture is what strict JSON refuses');
  const r = cli(root, ['x'], raw);
  assert.strictEqual(r.status, 0, r.stderr);
  const plan = fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'x.md'), 'utf8');
  assert.ok(plan.includes('1: grep \\w+ in C:\\work\\x, a "quote", a pair \\d, a tab\tand ä but \\under'), plan);
});

test('cliBadInputSaysWhy', () => {
  const root = tmp();
  repo(root, ['x']);
  const bad = cli(root, ['x'], '{"evidence": [');
  assert.strictEqual(bad.status, 2);
  assert.ok(bad.stderr.includes('not valid JSON'), bad.stderr);
  fs.writeFileSync(path.join(root, 'bad.json'), 'not json');
  const kept = cli(root, ['x', '--input', 'bad.json']);
  assert.strictEqual(kept.status, 2);
  assert.ok(fs.existsSync(path.join(root, 'bad.json')), 'a refused input file stays');
  const missing = cli(root, ['x', '--input', 'nope.json']);
  assert.strictEqual(missing.status, 2);
  assert.ok(missing.stderr.includes('cannot read') && missing.stderr.includes('nope.json'), missing.stderr);
});

// 2026-12-17, design in the plan: a new-format plan (Not:, Design:, a dropped option, a call: line).
const NEW = [
  '# SHOP-14',
  '',
  "- Goal: An order's invoice shows the total after its discount code.",
  '- Why: customers who used a code · their invoice no longer shows more than the cart did',
  '- Not: tax on the invoice · a separate discount line',
  '- Acceptance:',
  '  - An order of 30.00 EUR with WELCOME10 is invoiced as "Total: 27.00 EUR".',
  '  - [ ] [human] **Live till.** the till prints it',
  '    how: till · print one',
  '- Design:',
  '  - discountedTotal — the one discount rule; holds the code table · knows nothing about carts, tax or formatting',
  '  - rule: cart, checkout and invoice all get their discount from it; no second code table exists',
  "  - builder's: where it lives, how the table is stored",
  '- Decisions:',
  '  - Rounding on a fraction of a cent → down, as checkout charges · not half-up: the invoice must match the money taken',
  '  - call: Code matching → exact',
  '- Depends: —',
  '- Provides: discountedTotal(totalCents: number, code?: string): number',
  '',
].join('\n');

// 2026-12-17, examples in the plan: e.g. lines under a criterion and under a box.
const EXAMPLES = NEW
  .replace('"Total: 27.00 EUR".\n', '"Total: 27.00 EUR".\n    e.g. 30.00 with WELCOME10 → 27.00\n    call: e.g. 0.99 with WELCOME10 → 0.89, rounded down\n')
  .replace('    how: till · print one\n', '    how: till · print one\n    e.g. 30.00 with WELCOME10 → Total: 27.00 EUR\n');

test('a close leaves the acceptance block and its e.g. lines byte-identical', () => {
  const block = (t) => t.slice(t.indexOf('- Acceptance:'), t.indexOf('- Design:'));
  assert.ok(block(EXAMPLES).includes('call: e.g.'));
  assert.strictEqual(block(c.closePlan(EXAMPLES, input())), block(EXAMPLES));
});

test('taken lines land under Decisions, never under Design or Not', () => {
  const out = c.closePlan(NEW, { evidence: ['1: t'], decisions: [{ question: 'q', ruling: 'r' }], findings: [], report: [] }).split('\n');
  const taken = out.indexOf('  - taken: q → r');
  assert.ok(taken > out.findIndex((l) => l.startsWith('- Decisions:')) && taken < out.findIndex((l) => l.startsWith('- Depends:')));
  assert.ok(out.includes('  - discountedTotal — the one discount rule; holds the code table · knows nothing about carts, tax or formatting'));
});
test('design evidence keeps one line per head through a fix-lane close', () => {
  const closed = c.closePlan(NEW, { evidence: ['1: t', 'design discountedTotal: src/discount.js', 'design rule 1: grep finds one table', 'design rule 2: one place'], decisions: [], findings: ['f'], report: [] });
  const fixed = c.closePlan(closed, { fixed: [{ finding: 1, proof: 'p' }], evidence: ['design rule 1: a test holds it'], decisions: [], findings: [] });
  assert.ok(fixed.includes('- design discountedTotal: src/discount.js') && fixed.includes('- design rule 1: a test holds it') && fixed.includes('- design rule 2: one place') && !fixed.includes('grep finds one table'));
});

// 2026-12-17: what a feature's tests cost. gate.js verify leaves its tests: line on disk, and the
// close puts it into Evidence by itself, so no prompt has to copy it and no brewer can forget it.
const costFile = (root) => path.join(root, '.ristretto', 'test-cost.json');
const COST = 'tests: +1 new · +0.2 s in new tests · suite 3.2 s → 3.4 s';
const writeCost = (root, text = JSON.stringify({ line: COST, fresh: 1, addedMs: 200, beforeMs: 3200, nowMs: 3400 })) => {
  fs.mkdirSync(path.join(root, '.ristretto'), { recursive: true });
  fs.writeFileSync(costFile(root), text);
};
const planOf = (root) => fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'x.md'), 'utf8');
const testsLines = (text) => text.split('\n').filter((l) => l.startsWith('- tests:'));

test('cliPutsTheTestCostIntoEvidence', () => {
  const root = tmp();
  repo(root, ['x']);
  writeCost(root);
  const r = cli(root, ['x'], JSON.stringify(input()));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(planOf(root).includes(`## Evidence\n- 1: test/a.test.js\n- review: /code-review high · fixed: 1 · open: 0\n- ${COST}\n`), planOf(root));
  assert.ok(!fs.existsSync(costFile(root)), 'the close removes the file');
});

test('cliWithoutACostFileWritesTheInputAlone', () => {
  const root = tmp();
  repo(root, ['x']);
  assert.strictEqual(cli(root, ['x'], JSON.stringify(input())).status, 0);
  assert.strictEqual(planOf(root), c.closePlan(plan, input()));
});

test('cliKeepsATestsLineTheInputHas', () => {
  const root = tmp();
  repo(root, ['x']);
  writeCost(root);
  const own = 'tests: +2 new · +0.5 s in new tests';
  assert.strictEqual(cli(root, ['x'], JSON.stringify(input({ evidence: ['1: t', own] }))).status, 0);
  assert.deepStrictEqual(testsLines(planOf(root)), [`- ${own}`]);
  assert.ok(!fs.existsSync(costFile(root)));
});

test('cliFixCloseLeavesTheTestsLine', () => {
  const root = tmp();
  repo(root, ['x']);
  const withCost = done.replace('- gates: old', '- gates: old\n- tests: +3 new · +1.0 s in new tests');
  fs.writeFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'x.md'), withCost);
  writeCost(root);
  const r = cli(root, ['x'], JSON.stringify(input({ fixed: [{ finding: 1, proof: 'p' }], evidence: [] })));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(testsLines(planOf(root)), ['- tests: +3 new · +1.0 s in new tests'], planOf(root));
  assert.ok(!fs.existsSync(costFile(root)));
});

test('cliAnEmptyFixedListIsANormalClose', () => {
  const root = tmp();
  repo(root, ['x']);
  writeCost(root);
  assert.strictEqual(cli(root, ['x'], JSON.stringify(input({ fixed: [] }))).status, 0);
  assert.deepStrictEqual(testsLines(planOf(root)), [`- ${COST}`]);
});

test('cliIgnoresAnUnreadableCostFile', () => {
  const root = tmp();
  repo(root, ['x']);
  writeCost(root, 'not json');
  assert.strictEqual(cli(root, ['x'], JSON.stringify(input())).status, 0);
  assert.deepStrictEqual(testsLines(planOf(root)), []);
  assert.ok(!fs.existsSync(costFile(root)));
});

(async () => {
  const bp = await import(pathToFileURL(path.join(__dirname, '..', 'hooks', 'board-plan.mjs')).href);
  test('boardReadsCodeReviewLine', () => {
    const parsed = bp.parsePlan(c.closePlan(plan, input()));
    assert.ok(parsed.review && parsed.review.startsWith('review: /code-review high'), String(parsed.review));
  });
  let failed = 0;
  for (const [name, fn] of tests) {
    try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
  }
  if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
  console.log('\nall passed');
})();
