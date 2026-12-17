#!/usr/bin/env node
// Self-check for scripts/confirm.js — run with: node scripts/confirm.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'confirm.js');
const c = require('./confirm.js');
const DATE = '2026-11-04';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
}

const plan = [
  '## Contract',
  '- Acceptance:',
  '  - [auto] a paying user sees no upgrade banner',
  '  - [ ] [human] a free user sees the upgrade banner',
  '    how: hosted project · run the migration',
  '  - [ ] [human] the mail arrives in Outlook',
  '- Provides: —',
  '',
  '## Evidence',
  '- 1: test/banner.test.ts',
  '- 2: pending human',
  '- 3: pending human',
  '- gates: test ok',
  '',
].join('\n');

test('ticksAllOpen', () => {
  const open = c.openChecks(plan);
  assert.deepStrictEqual(open.map((o) => [o.n, o.criterion]), [[1, 2], [2, 3]]);
  const r = c.tick(plan, { date: DATE });
  assert.deepStrictEqual(r.ticked, [1, 2]);
  assert.deepStrictEqual(r.kept, []);
  assert.ok(r.text.includes('  - [x] [human] a free user sees the upgrade banner\n'));
  assert.ok(r.text.includes('  - [x] [human] the mail arrives in Outlook\n'));
  assert.ok(r.text.includes(`- 2: confirmed in chat ${DATE}\n`));
  assert.ok(r.text.includes(`- 3: confirmed in chat ${DATE}\n`));
  assert.ok(r.text.includes('  - [auto] a paying user sees no upgrade banner\n'));
  assert.ok(r.text.includes('- 1: test/banner.test.ts\n'));
});

test('exceptKeepsOne', () => {
  const r = c.tick(plan, { date: DATE, keep: new Map([[2, 'banner still overlaps']]) });
  assert.deepStrictEqual(r.ticked, [1]);
  assert.deepStrictEqual(r.kept, [2]);
  assert.ok(r.text.includes('  - [ ] [human] the mail arrives in Outlook — banner still overlaps\n'));
  assert.ok(r.text.includes('- 3: pending human\n'));
  assert.ok(r.text.includes(`- 2: confirmed in chat ${DATE}\n`));
});

test('noteNotDuplicated', () => {
  const keep = new Map([[2, 'banner still overlaps']]);
  const once = c.tick(plan, { date: DATE, keep }).text;
  const twice = c.tick(once, { date: DATE, keep: new Map([[1, 'banner still overlaps']]) }).text;
  assert.strictEqual(twice, once);
});

test('wrappedBoxTicksFirstLine', () => {
  const wrapped = [
    '- Acceptance:',
    '  - [auto] the build passes',
    '  - [ ] [human] On a physical Android device a push still appears in the tray,',
    '    and tapping it opens the expense.',
    '    how: a physical device · sign in as member A and background the app.',
    '- Provides: —',
    '',
  ].join('\n');
  assert.deepStrictEqual(c.openChecks(wrapped).map((o) => o.criterion), [2]);
  const r = c.tick(wrapped, { date: DATE, keep: new Map([[1, 'no device yet']]) });
  const lines = r.text.split('\n');
  assert.strictEqual(lines[2], '  - [ ] [human] On a physical Android device a push still appears in the tray, — no device yet');
  assert.strictEqual(lines[3], '    and tapping it opens the expense.');
  assert.strictEqual(lines[4], '    how: a physical device · sign in as member A and background the app.');
  const t = c.tick(wrapped, { date: DATE }).text.split('\n');
  assert.strictEqual(t[2], '  - [x] [human] On a physical Android device a push still appears in the tray,');
  assert.strictEqual(t[4], '    how: a physical device · sign in as member A and background the app.');
});

test('migratedSectionTicks', () => {
  const migrated = [
    '- Acceptance:',
    '  - [auto] it works',
    '',
    '## Manual checks (migrated)',
    '- [ ] **proves** · run the seed by hand',
    '',
    '## Evidence',
    '- 1: pending human',
    '',
  ].join('\n');
  const open = c.openChecks(migrated);
  assert.deepStrictEqual(open.map((o) => [o.n, o.criterion]), [[1, null]]);
  const r = c.tick(migrated, { date: DATE });
  assert.ok(r.text.includes('- [x] **proves** · run the seed by hand\n'));
  assert.ok(r.text.includes('- 1: pending human\n'));
});

test('tickIsIdempotent', () => {
  const once = c.tick(plan, { date: DATE }).text;
  const again = c.tick(once, { date: DATE });
  assert.strictEqual(again.text, once);
  assert.deepStrictEqual(again.ticked, []);
});

test('crlfSurvives', () => {
  const r = c.tick(plan.replace(/\n/g, '\r\n'), { date: DATE, keep: new Map([[1, 'later']]) });
  assert.ok(r.text.includes('\r\n'));
  assert.ok(!/[^\r]\n/.test(r.text), 'no bare \\n');
  assert.ok(r.text.includes(`- 3: confirmed in chat ${DATE}\r\n`));
});

test('tableEvidenceUntouched', () => {
  const table = [
    '- Acceptance:',
    '  - [ ] [human] the mail arrives',
    '',
    '## Evidence',
    '| Criterion | Proof |',
    '|---|---|',
    '| 1 | pending human |',
    '',
  ].join('\n');
  const r = c.tick(table, { date: DATE });
  assert.ok(r.text.includes('  - [x] [human] the mail arrives\n'));
  assert.ok(r.text.endsWith('| Criterion | Proof |\n|---|---|\n| 1 | pending human |\n'));
});

test('noteVerbatim', () => {
  const note = `doesn't work — at 375px "mobile"`;
  const r = c.tick(plan, { date: DATE, keep: new Map([[1, note]]) });
  assert.ok(r.text.includes(`  - [ ] [human] a free user sees the upgrade banner — ${note}\n`));
});

// Folders: a roadmap with rows, each row's plan beside it.
function repo(dir, plans) {
  fs.mkdirSync(path.join(dir, 'docs', 'ristretto', 'plans'), { recursive: true });
  const rows = Object.keys(plans).map((id) => `| — | ${id} | ${id} title | normal | done |`);
  fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'roadmap.md'),
    ['# Ristretto Roadmap', '', '| Flight | Feature | Title | Tier | Status |', '|---|---|---|---|---|', ...rows, ''].join('\n'));
  for (const [id, text] of Object.entries(plans)) fs.writeFileSync(path.join(dir, 'docs', 'ristretto', 'plans', `${id}.md`), text);
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'confirm-'));
const cli = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });

test('findsRootAndChildren', () => {
  const root = tmp();
  repo(root, { a: plan });
  repo(path.join(root, 'web'), { b: plan });
  fs.mkdirSync(path.join(root, 'empty'));
  const found = c.findPlans(root).map((f) => ({ ...f, plan: path.relative(root, f.plan).split(path.sep).join('/') }));
  assert.deepStrictEqual(found, [
    { id: 'a', repo: '.', plan: 'docs/ristretto/plans/a.md' },
    { id: 'b', repo: 'web', plan: 'web/docs/ristretto/plans/b.md' },
  ]);
  const listed = JSON.parse(cli(root, 'list').stdout);
  assert.deepStrictEqual(listed.features.map((f) => [f.id, f.repo, f.checks.length]), [['a', '.', 2], ['b', 'web', 2]]);
  assert.deepStrictEqual(JSON.parse(cli(root, 'list', 'b').stdout).features.map((f) => f.id), ['b']);
});

test('sameIdTwoReposRefuses', () => {
  const root = tmp();
  repo(path.join(root, 'api'), { x: plan });
  repo(path.join(root, 'web'), { x: plan });
  const refused = cli(root, 'tick', 'x');
  assert.strictEqual(refused.status, 2);
  assert.ok(/api/.test(refused.stderr) && /web/.test(refused.stderr), refused.stderr);
  const ok = cli(root, 'tick', 'x', '--repo', 'web', '--date', DATE);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout).ticked, [1, 2]);
  assert.ok(fs.readFileSync(path.join(root, 'web', 'docs', 'ristretto', 'plans', 'x.md'), 'utf8').includes('[x] [human]'));
  assert.strictEqual(fs.readFileSync(path.join(root, 'api', 'docs', 'ristretto', 'plans', 'x.md'), 'utf8'), plan);
});

test('keepAndNoteFromCli', () => {
  const root = tmp();
  repo(root, { k: plan });
  const r = cli(root, 'tick', 'k', '--keep', '2', '--note', 'not yet', '--date', DATE);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout).kept, [2]);
  assert.ok(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'k.md'), 'utf8').includes('Outlook — not yet'));
});

test('nothingOpenExits1', () => {
  const root = tmp();
  repo(root, { done1: plan.replace(/\[ \] \[human\]/g, '[x] [human]') });
  const r = cli(root, 'tick', 'done1');
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('nothing open in done1'), r.stderr);
});

test('unknownIdExits2', () => {
  const root = tmp();
  repo(root, { a: plan });
  assert.strictEqual(cli(root, 'tick', 'nope').status, 2);
});

test('keepOutOfRangeRefuses', () => {
  const root = tmp();
  repo(root, { r: plan });
  const r = cli(root, 'tick', 'r', '--keep', '5', '--note', 'not yet', '--date', DATE);
  assert.strictEqual(r.status, 2);
  assert.ok(/5/.test(r.stderr) && /2 open/.test(r.stderr), r.stderr);
  assert.strictEqual(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 'r.md'), 'utf8'), plan, 'nothing ticked');
});

// Walking: ristretto ticks a box it checked itself, with what it saw.
const W = '2026-11-20';
test('listShowsHow', () => {
  assert.deepStrictEqual(c.openChecks(plan).map((o) => o.how), ['hosted project · run the migration', null]);
  const root = tmp(); repo(root, { h: plan });
  assert.strictEqual(JSON.parse(cli(root, 'list').stdout).features[0].checks[0].how, 'hosted project · run the migration');
});

test('walkTicksNamedBox', () => {
  const r = c.tick(plan, { date: W, by: 'T', boxes: new Map([[2, '840 before, 840 after']]) });
  assert.deepStrictEqual([r.ticked, r.kept, r.failed], [[2], [], []]);
  assert.ok(r.text.includes('  - [x] [human] the mail arrives in Outlook · checked by ristretto in T, 2026-11-20: 840 before, 840 after\n'));
  assert.ok(r.text.includes('  - [ ] [human] a free user sees the upgrade banner\n'), 'an unnamed box is left as it is');
  assert.ok(r.text.includes(`- 3: seen in T ${W}\n`));
  assert.ok(r.text.includes('- 2: pending human\n'));
});

test('failedStaysOpen', () => {
  const r = c.tick(plan, { date: W, by: 'T', failed: new Map([[1, 'jumps to top']]) });
  assert.deepStrictEqual([r.ticked, r.failed], [[], [1]]);
  assert.ok(r.text.includes('  - [ ] [human] a free user sees the upgrade banner\n'), 'a failed look never ticks');
  assert.ok(r.text.includes('- 2: pending human\n'));
  const findings = r.text.slice(r.text.indexOf('## Open findings'));
  assert.ok(r.text.includes('## Open findings') && findings.includes(`- a free user sees the upgrade banner — not as expected in T, ${W}: jumps to top`), r.text);
});

test('walkRefusesBadNumbers', () => {
  const root = tmp(); repo(root, { w: plan });
  const file = path.join(root, 'docs', 'ristretto', 'plans', 'w.md');
  for (const args of [
    ['--by', 'T', '--box', '5', '--saw', 'x'],
    ['--by', 'T', '--box', '1', '--saw', 'x', '--failed', '1', '--saw', 'y'],
    ['--by', 'T', '--box', '1', '--saw', 'x', '--box', '1', '--saw', 'y'],
    ['--by', 'T', '--keep', '1', '--box', '2', '--saw', 'x'],
    ['--by', 'T', '--box', '1'],
    ['--by', 'T'],
  ]) {
    const r = cli(root, 'tick', 'w', ...args, '--date', W);
    assert.strictEqual(r.status, 2, `${args.join(' ')} → ${r.status} ${r.stderr}`);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), plan, `${args.join(' ')} wrote the plan`);
  }
  const ok = cli(root, 'tick', 'w', '--by', 'T', '--box', '1', '--saw', 'ok', '--failed', '2', '--saw', 'no', '--date', W);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.deepStrictEqual(JSON.parse(ok.stdout), { plan: file, ticked: [1], kept: [], failed: [2], findings: [1], cleared: 0 });
});

// The walk's report names the fix, `/ristretto:pull <ID> fix <n>`: n is the finding's number under
// ## Open findings, counted as close.js counts it (notarztverband, 2026-12-14).
test('failedNamesItsFindingNumber', () => {
  const r = c.tick(plan.replace('- gates: test ok', '- gates: test ok\n\n## Open findings\n- src/a.js:3 nit\n  more of it\n- src/b.js:1 nit'),
    { date: W, by: 'T', failed: new Map([[1, 'jumps to top'], [2, 'no mail']]) });
  assert.deepStrictEqual(r.findings, [3, 4]);
  const { findingItems } = require('./close.js');
  assert.ok(findingItems(r.text.split('\n'))[2].text.startsWith('a free user sees the upgrade banner'), r.text);
});

// Review C1: a walk done one look at a time must not shift onto the next box.
test('walkOneCallPerLookStaysOnItsBox', () => {
  const three = plan.replace('- Provides: —', '  - [ ] [human] the export opens\n- Provides: —').replace('- gates: test ok', '- 4: pending human\n- gates: test ok');
  const root = tmp(); repo(root, { s: three });
  const file = path.join(root, 'docs', 'ristretto', 'plans', 's.md');
  const listed = JSON.parse(cli(root, 'list', 's').stdout).features[0].checks;
  assert.deepStrictEqual(listed.map((b) => b.box), [1, 2, 3]);
  assert.strictEqual(cli(root, 'tick', 's', '--by', 'T', '--box', String(listed[0].box), '--saw', 'saw A', '--date', W).status, 0);
  assert.strictEqual(cli(root, 'tick', 's', '--by', 'T', '--box', String(listed[1].box), '--saw', 'saw B', '--date', W).status, 0);
  const t = fs.readFileSync(file, 'utf8');
  assert.ok(t.includes('[x] [human] a free user sees the upgrade banner · checked by ristretto in T, 2026-11-20: saw A'), t);
  assert.ok(t.includes('[x] [human] the mail arrives in Outlook · checked by ristretto in T, 2026-11-20: saw B'), t);
  assert.ok(t.includes('  - [ ] [human] the export opens\n'), 'the box nobody looked at stays open');
  assert.ok(t.includes('- 4: pending human'), t);
  const again = cli(root, 'tick', 's', '--by', 'T', '--box', '1', '--saw', 'x', '--date', W);
  assert.strictEqual(again.status, 2, 'a box already ticked is not open: refuse');
  assert.deepStrictEqual(JSON.parse(cli(root, 'list', 's').stdout).features[0].checks.map((b) => b.box), [3], 'box numbers stay put after a tick');
});

// 2026-12-14: the owner puts a check or a finding aside with `— later: <reason>`; it stays open and
// honest, but a blanket tick and a walk pass it by, and a tick strips it.
const withFindings = `${plan}
## Open findings
- a.ts:3 (nit): an unused import
- b.ts:9: the export drops the last row
- the mail arrives in Outlook — not as expected in T, 2026-11-20: it went to spam
`;

test('laterPutsABoxAsideAndBlanketTickSkipsIt', () => {
  const root = tmp();
  repo(root, { s: withFindings });
  const file = path.join(root, 'docs', 'ristretto', 'plans', 's.md');
  assert.strictEqual(cli(root, 'later', 's', '--box', '1', '--why', 'no device — not here').status, 0);
  let t = fs.readFileSync(file, 'utf8');
  assert.ok(t.includes('[ ] [human] a free user sees the upgrade banner — later: no device, not here\n'), t);
  const listed = JSON.parse(cli(root, 'list', 's').stdout).features[0].checks;
  assert.deepStrictEqual(listed.map((b) => [b.box, b.later]), [[1, 'no device, not here'], [2, null]], 'list shows the mark; numbers stay');
  const out = JSON.parse(cli(root, 'tick', 's', '--date', DATE).stdout);
  assert.deepStrictEqual([out.ticked, out.later], [[2], [1]], 'a blanket tick passes the later box by');
  t = fs.readFileSync(file, 'utf8');
  assert.ok(t.includes('[ ] [human] a free user sees the upgrade banner — later:'), 'still open, still marked');
  const named = JSON.parse(cli(root, 'tick', 's', '--only', '1', '--date', DATE).stdout);
  assert.deepStrictEqual(named.ticked, [1], 'naming it ticks it');
  t = fs.readFileSync(file, 'utf8');
  assert.ok(t.includes('[x] [human] a free user sees the upgrade banner\n'), `a tick strips the mark: ${t}`);
});

test('nowBringsItBackAndBadNumbersChangeNothing', () => {
  const root = tmp();
  repo(root, { s: withFindings });
  const file = path.join(root, 'docs', 'ristretto', 'plans', 's.md');
  const before = fs.readFileSync(file, 'utf8');
  assert.strictEqual(cli(root, 'later', 's', '--box', '9', '--why', 'x').status, 2);
  assert.strictEqual(cli(root, 'later', 's', '--finding', '9', '--why', 'x').status, 2);
  assert.strictEqual(cli(root, 'later', 's', '--box', '1').status, 2, 'later needs a reason');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'a refusal writes nothing');
  assert.strictEqual(cli(root, 'later', 's', '--box', '2', '--why', 'needs Outlook').status, 0);
  assert.strictEqual(cli(root, 'now', 's', '--box', '2').status, 0);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before, 'now takes the mark off again');
});

test('openCountsFindingsNitsAndLater', () => {
  const root = tmp();
  repo(root, { s: withFindings });
  assert.strictEqual(cli(root, 'later', 's', '--finding', '2', '--why', 'after the release').status, 0);
  assert.strictEqual(cli(root, 'later', 's', '--finding', '3', '--to', 's-mail').status, 0);
  const o = JSON.parse(cli(root, 'open').stdout);
  assert.deepStrictEqual(o.totals, { checks: 2, findings: 0, nits: 1, later: 1 });
  assert.deepStrictEqual(o.features[0].findings.map((f) => [f.n, f.state]), [[1, 'nit'], [2, 'later']],
    'a finding sent to prep is gone from the list; the plan keeps the numbers fix <n> takes');
  assert.ok(fs.readFileSync(path.join(root, 'docs', 'ristretto', 'plans', 's.md'), 'utf8').includes('it went to spam — → s-mail'));
});

test('aPassingRewalkTakesItsOwnFindingAway', () => {
  const root = tmp();
  repo(root, { s: withFindings });
  const file = path.join(root, 'docs', 'ristretto', 'plans', 's.md');
  const r = JSON.parse(cli(root, 'tick', 's', '--by', 'T', '--box', '2', '--saw', 'in the inbox', '--date', DATE).stdout);
  assert.strictEqual(r.cleared, 1);
  const t = fs.readFileSync(file, 'utf8');
  assert.ok(!t.includes('not as expected'), t);
  assert.ok(t.includes('b.ts:9: the export drops the last row'), 'other findings stay');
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

test('Design and Decisions items are neither criteria nor boxes', () => {
  assert.deepStrictEqual(c.openChecks(NEW).map((o) => [o.n, o.criterion]), [[1, 2]]);
});

// 2026-12-17, examples in the plan: e.g. lines under a criterion and under a box.
const EXAMPLES = NEW
  .replace('"Total: 27.00 EUR".\n', '"Total: 27.00 EUR".\n    e.g. 30.00 with WELCOME10 → 27.00\n    call: e.g. 0.99 with WELCOME10 → 0.89, rounded down\n')
  .replace('    how: till · print one\n', '    how: till · print one\n    e.g. 30.00 with WELCOME10 → Total: 27.00 EUR\n');

test('e.g. lines change no box: the same checks, criteria and how', () => {
  assert.ok(EXAMPLES.includes('    e.g. 30.00 with WELCOME10 → Total') && EXAMPLES.includes('call: e.g.'));
  assert.deepStrictEqual(c.openChecks(EXAMPLES), c.openChecks(NEW));
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log('\nall passed');
