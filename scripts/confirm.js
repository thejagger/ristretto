#!/usr/bin/env node
// Tick a feature's open manual checks in its plan: on the owner's word in chat ("manual checks
// done"), or for a box ristretto checked itself with the setup's tool (a walk, --by).
//
//   node confirm.js list [<ID>]
//   node confirm.js open [<ID>]                    every open box and finding, for the triage
//   node confirm.js tick <ID> [--repo <dir>] [--keep <n> --note <words>]... [--only <n>]... [--date YYYY-MM-DD]
//   node confirm.js later <ID> [--repo <dir>] (--box <n> | --finding <n>)... (--why <reason> | --to <ID>)
//   node confirm.js now <ID> [--repo <dir>] (--box <n> | --finding <n>)...
//   node confirm.js tick <ID> --by <tool> (--box <n> --saw <what>)... (--failed <n> --saw <what>)... [--repo <dir>] [--date YYYY-MM-DD]
//
// Run from the session folder: roadmaps are read in it and in its direct subfolders. Which
// feature the user meant, which box an "except …" names and what a look showed is the caller's
// call; this script only finds and writes. It never commits.
//
// `— later: <reason>` on a box or a finding is the owner putting it aside: still open and honest,
// not waiting. `— → <ID>` on a finding: it went to prep as <ID>. A blanket tick and a walk skip
// later boxes; a tick strips the mark. The same marks as hooks/board-plan.mjs reads.
'use strict';
const fs = require('fs');
const path = require('path');
const { readTable } = require('./migrate.js');

const ROADMAP = path.join('docs', 'ristretto', 'roadmap.md');
const PLANS = path.join('docs', 'ristretto', 'plans');
const MIGRATED = '## Manual checks (migrated)';
const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const USAGE = 'confirm.js list [<ID>] | open [<ID>] | tick <ID> [--repo <dir>] [--keep <n> --note <words>]... [--only <n>]... [--date YYYY-MM-DD]'
  + ' | tick <ID> --by <tool> (--box <n> --saw <what>)... (--failed <n> --saw <what>)...'
  + ' | later <ID> (--box <n> | --finding <n>)... (--why <reason> | --to <ID>) | now <ID> (--box <n> | --finding <n>)...';

const LATER = /\s—\slater:\s(.*?)(?=\s—\s|$)/;
const MOVED = /\s—\s→\s(\S+)/;
const NIT = /\((?:review )?nit\b|\bnot a correctness bug\b/i;
const laterOf = (text) => (LATER.exec(text) || [])[1] ?? null;
const stripLater = (line) => line.replace(LATER, '');
// What a finding is now: put aside, sent to prep, a nit (still open: no tag hides anything), or open.
const findingState = (text) => (LATER.test(text) ? 'later' : MOVED.test(text) ? 'moved' : NIT.test(text) ? 'nit' : 'open');
// A criterion's own words, before notes and marks were appended: what its walk finding starts with.
const ownWords = (text) => text.split(/\s—\s|\s·\schecked by\s/)[0].split(/\s+/).slice(0, 6).join(' ');

// The same boxes hooks/board-plan.mjs parseChecks counts: a [human] criterion, or a flush box
// under the migrated section.
function boxOf(line, migrated) {
  if (migrated) {
    const m = /^-\s+\[([ xX])\]\s+(?:\*\*proves\*\*\s*·\s*)?(.*)$/.exec(line);
    if (m) return { open: m[1] === ' ', text: m[2].trim(), later: laterOf(m[2]) };
  }
  const b = /^\s*-\s+\[([ xX])\]\s+\[human\]\s*(.*)$/.exec(line);
  return b ? { open: b[1] === ' ', text: b[2].trim(), later: laterOf(b[2]) } : null;
}

// Every box with its line index and criterion number (1-based among the Acceptance items, as
// parsePlan numbers them; null outside Acceptance).
function boxes(lines) {
  const out = [];
  let migrated = false;
  let inAcc = false;
  let criterion = 0;
  lines.forEach((line, i) => {
    if (/^##\s/.test(line)) { migrated = line.trim() === MIGRATED; inAcc = false; }
    else if (/^-\s+Acceptance:/.test(line)) { inAcc = true; criterion = 0; }
    else if (inAcc && !/^\s+\S/.test(line)) inAcc = false;
    else if (inAcc && /^\s+-\s+/.test(line) && !/^\s+how:\s/.test(line)) criterion++;
    const box = boxOf(line, migrated);
    if (box) out.push({ ...box, line: i, criterion: inAcc && !migrated ? criterion : null });
  });
  return out;
}

// The `how:` line of the box at line `i`: the first indented `how:` line before the next item.
function howOf(lines, i) {
  for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]) && !/^\s*-\s/.test(lines[j]); j++) {
    const m = /^\s+how:\s*(.*)$/.exec(lines[j]);
    if (m) return m[1].trim();
  }
  return null;
}

function openChecks(text) {
  const lines = text.split(/\r?\n/);
  // n counts open boxes only (the owner's --keep); box counts every box, ticked or not, so a walk's
  // numbers stay put after each tick.
  return boxes(lines).map((b, j) => ({ ...b, box: j + 1 })).filter((b) => b.open)
    .map((b, k) => ({ n: k + 1, box: b.box, criterion: b.criterion, text: b.text, how: howOf(lines, b.line), later: b.later }));
}

// opts.by set: a walk, numbered by `box` (every box counts). Only the boxes in opts.boxes (box → what was seen) are ticked, with the note;
// those in opts.failed stay open and get a line under ## Open findings; the rest are left alone.
function tick(text, opts) {
  const keep = opts.keep || new Map();
  const only = opts.only || new Set();
  const walked = opts.boxes || new Map();
  const failedAt = opts.failed || new Map();
  const lines = text.split(/\r?\n/);
  const ticked = [];
  const kept = [];
  const failed = [];
  const skipped = [];
  const findings = [];
  const walkedOk = [];
  const proven = new Set();
  boxes(lines).map((b, j) => ({ ...b, box: j + 1 })).filter((b) => b.open).forEach((b, k) => {
    const n = opts.by ? b.box : k + 1;
    if (opts.by) {
      if (walked.has(n)) {
        ticked.push(n);
        lines[b.line] = `${stripLater(lines[b.line]).replace(/\[ \]/, '[x]')} · checked by ristretto in ${opts.by}, ${opts.date}: ${walked.get(n)}`;
        if (b.criterion !== null) proven.add(b.criterion);
        walkedOk.push(ownWords(b.text));
      } else if (failedAt.has(n)) {
        failed.push(n);
        findings.push(`- ${b.text} — not as expected in ${opts.by}, ${opts.date}: ${failedAt.get(n)}`);
      }
      return;
    }
    if (only.size ? !only.has(n) : b.later !== null) {
      if (b.later !== null && !only.size) skipped.push(n);
      return;
    }
    if (keep.has(n)) {
      kept.push(n);
      const note = keep.get(n);
      if (note && !lines[b.line].endsWith(` — ${note}`)) lines[b.line] += ` — ${note}`;
      return;
    }
    ticked.push(n);
    lines[b.line] = stripLater(lines[b.line]).replace(/\[ \]/, '[x]');
    if (b.criterion !== null) proven.add(b.criterion);
  });
  // A look that passes after it failed before takes its own "not as expected" finding with it.
  let cleared = 0;
  if (walkedOk.length) {
    const { findingItems } = require('./close.js'); // lazy: close.js requires this file
    for (const f of findingItems(lines).reverse()) {
      if (/— not as expected in /.test(f.text) && walkedOk.some((w) => w && f.text.startsWith(w))) {
        lines.splice(f.start, f.end - f.start);
        cleared++;
      }
    }
  }
  let evidence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) { evidence = lines[i].trim() === '## Evidence'; continue; }
    const m = evidence && /^(\s*-\s+)(\d+):\s*pending human\s*$/.exec(lines[i]);
    if (m && proven.has(Number(m[2]))) lines[i] = `${m[1]}${m[2]}: ${opts.by ? `seen in ${opts.by}` : 'confirmed in chat'} ${opts.date}`;
  }
  // Each failed look's number under ## Open findings: the walk's report names `pull <ID> fix <n>`.
  let numbers = [];
  if (findings.length) {
    const { addToSection, findingItems } = require('./close.js'); // lazy: close.js requires this file
    addToSection(lines, 'Open findings', findings.map((f) => f.slice(2)));
    const count = findingItems(lines).length;
    numbers = findings.map((f, k) => count - findings.length + k + 1);
  }
  return { text: lines.join(eolOf(text)), ticked, kept, failed, skipped, cleared, findings: numbers };
}

// Put boxes (by `box`) and findings (by their number under ## Open findings) aside, or bring them
// back (mark null). A mark never holds ` — `, so it ends where the next note begins.
function mark(text, { boxes: bs = [], findings: fs_ = [], mark: m }) {
  const lines = text.split(/\r?\n/);
  const all = boxes(lines);
  const { findingItems } = require('./close.js'); // lazy: close.js requires this file
  const items = findingItems(lines);
  const bad = [...bs.filter((n) => !all[n - 1] || !all[n - 1].open).map((n) => `box ${n}`),
    ...fs_.filter((n) => !items[n - 1]).map((n) => `finding ${n}`)];
  if (bad.length) return { error: `${bad.join(', ')}: not open here` };
  const set = (i) => {
    let line = stripLater(lines[i]).replace(/\s—\s→\s\S+/, '');
    if (m) line += ` — ${m}`;
    lines[i] = line;
  };
  bs.forEach((n) => set(all[n - 1].line));
  fs_.forEach((n) => set(items[n - 1].start));
  return { text: lines.join(eolOf(text)) };
}

// Every open box and finding of a plan, for the triage. A finding is open unless put aside or sent
// to prep; a nit stays open and is only flagged.
function openItems(text) {
  const lines = text.split(/\r?\n/);
  const { findingItems } = require('./close.js'); // lazy: close.js requires this file
  const findings = findingItems(lines).map((f, k) => ({ n: k + 1, text: f.text, state: findingState(f.text) }))
    .filter((f) => f.state !== 'moved');
  return { checks: openChecks(text), findings };
}

function findPlans(root) {
  const dirs = ['.', ...fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()];
  const out = [];
  for (const repo of dirs) {
    const roadmap = path.join(root, repo, ROADMAP);
    if (!fs.existsSync(roadmap)) continue;
    for (const row of readTable(fs.readFileSync(roadmap, 'utf8')).rows) {
      const id = (row.Feature || '').replace(/[`*]/g, '').trim();
      const plan = path.join(path.resolve(root, repo), PLANS, `${id}.md`);
      if (id && fs.existsSync(plan)) out.push({ id, repo, plan });
    }
  }
  return out;
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function main(argv) {
  const [cmd, id, ...rest] = argv;
  const root = process.cwd();
  if (cmd === 'list') {
    const features = findPlans(root)
      .filter((f) => !id || f.id === id)
      .map((f) => ({ ...f, checks: openChecks(fs.readFileSync(f.plan, 'utf8')).map(({ n, box, text, how, later }) => ({ n, box, text, how, later })) }))
      .filter((f) => f.checks.length > 0);
    process.stdout.write(`${JSON.stringify({ features }, null, 2)}\n`);
    return;
  }
  if (cmd === 'open') {
    const features = findPlans(root)
      .filter((f) => !id || f.id === id)
      .map((f) => ({ id: f.id, repo: f.repo, ...openItems(fs.readFileSync(f.plan, 'utf8')) }))
      .filter((f) => f.checks.length || f.findings.some((x) => x.state !== 'later'));
    const count = (pick) => features.reduce((a, f) => a + pick(f), 0);
    const totals = {
      checks: count((f) => f.checks.filter((c) => c.later === null).length),
      findings: count((f) => f.findings.filter((x) => x.state === 'open').length),
      nits: count((f) => f.findings.filter((x) => x.state === 'nit').length),
      later: count((f) => f.checks.filter((c) => c.later !== null).length + f.findings.filter((x) => x.state === 'later').length),
    };
    process.stdout.write(`${JSON.stringify({ totals, features }, null, 2)}\n`);
    return;
  }
  if ((cmd === 'later' || cmd === 'now') && id) return markCmd(cmd, id, rest, root);
  if (cmd !== 'tick' || !id) fail(2, `usage: ${USAGE}`);
  let repo = null;
  let date = today();
  let by = null;
  const keep = new Map();
  const only = new Set();
  const boxes = new Map();
  const failed = new Map();
  const boxNumber = (flag, v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) fail(2, `${flag} takes a box number, got ${v}`);
    if (keep.has(n) || only.has(n) || boxes.has(n) || failed.has(n)) fail(2, `box ${n} is named twice - nothing ticked`);
    return n;
  };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--repo') repo = path.normalize(rest[++i] || '.').replace(/[\\/]+$/, '') || '.';
    else if (rest[i] === '--date') date = rest[++i];
    else if (rest[i] === '--by') by = rest[++i];
    else if (rest[i] === '--keep') {
      const n = boxNumber('--keep', rest[++i]);
      keep.set(n, rest[i + 1] === '--note' ? rest[(i += 2)] : '');
    } else if (rest[i] === '--only') only.add(boxNumber('--only', rest[++i]));
    else if (rest[i] === '--box' || rest[i] === '--failed') {
      const flag = rest[i];
      const n = boxNumber(flag, rest[++i]);
      if (rest[i + 1] !== '--saw' || !rest[i + 2]) fail(2, `${flag} ${n} needs --saw "<what you saw>" - nothing ticked`);
      (flag === '--box' ? boxes : failed).set(n, rest[(i += 2)]);
    } else fail(2, `unknown argument ${rest[i]}`);
  }
  if (by !== null) {
    if (!by) fail(2, '--by takes the tool ristretto looked with');
    if (keep.size || only.size) fail(2, '--keep and --only are the owner\'s word; a walk names --box and --failed - nothing ticked');
    if (!boxes.size && !failed.size) fail(2, 'a walk names at least one --box or --failed - nothing ticked');
  } else if (boxes.size || failed.size) fail(2, '--box and --failed need --by "<tool>" - nothing ticked');
  let found = findPlans(root).filter((f) => f.id === id);
  if (repo) found = found.filter((f) => path.normalize(f.repo) === repo);
  if (found.length === 0) fail(2, `no plan for ${id}${repo ? ` in ${repo}` : ''}`);
  if (found.length > 1) fail(2, `${id} is planned in more than one repo: ${found.map((f) => f.repo).join(', ')} - pass --repo`);
  const { plan } = found[0];
  const text = fs.readFileSync(plan, 'utf8');
  const openList = openChecks(text);
  const open = openList.length;
  if (open === 0) fail(1, `nothing open in ${id}`);
  if (only.size && keep.size) fail(2, '--only ticks just the boxes it names; --keep has nothing to keep - nothing ticked');
  const beyond = [...keep.keys(), ...only].filter((n) => n > open);
  if (beyond.length) fail(2, `box ${beyond.join(', ')}: ${id} has ${open} open box(es) - nothing ticked`);
  const openBoxes = new Set(openList.map((b) => b.box));
  const shut = [...boxes.keys(), ...failed.keys()].filter((n) => !openBoxes.has(n));
  if (shut.length) fail(2, `box ${shut.join(', ')}: not an open box of ${id} (open: ${[...openBoxes].join(', ')}) - nothing ticked`);
  const r = tick(text, by === null ? { keep, only, date } : { by, boxes, failed, date });
  fs.writeFileSync(plan, r.text);
  process.stdout.write(`${JSON.stringify(by === null ? { plan, ticked: r.ticked, kept: r.kept, later: r.skipped } : { plan, ticked: r.ticked, kept: r.kept, failed: r.failed, findings: r.findings, cleared: r.cleared })}\n`);
}

function planOf(root, id, repo) {
  let found = findPlans(root).filter((f) => f.id === id);
  if (repo) found = found.filter((f) => path.normalize(f.repo) === repo);
  if (found.length === 0) fail(2, `no plan for ${id}${repo ? ` in ${repo}` : ''}`);
  if (found.length > 1) fail(2, `${id} is planned in more than one repo: ${found.map((f) => f.repo).join(', ')} - pass --repo`);
  return found[0].plan;
}

function markCmd(cmd, id, rest, root) {
  let repo = null;
  let why = null;
  let to = null;
  const bs = [];
  const fs_ = [];
  for (let i = 0; i < rest.length; i++) {
    const num = () => { const n = Number(rest[++i]); if (!Number.isInteger(n) || n < 1) fail(2, `${rest[i - 1]} takes a number, got ${rest[i]}`); return n; };
    if (rest[i] === '--repo') repo = path.normalize(rest[++i] || '.').replace(/[\\/]+$/, '') || '.';
    else if (rest[i] === '--box') bs.push(num());
    else if (rest[i] === '--finding') fs_.push(num());
    else if (rest[i] === '--why' && cmd === 'later') why = rest[++i];
    else if (rest[i] === '--to' && cmd === 'later') to = rest[++i];
    else fail(2, `unknown argument ${rest[i]}`);
  }
  if (!bs.length && !fs_.length) fail(2, `${cmd} names at least one --box or --finding - nothing changed`);
  if (cmd === 'later' && !why === !to) fail(2, 'later takes --why "<reason>" or --to <ID>, one of them - nothing changed');
  if (to && bs.length) fail(2, '--to sends a finding to prep; a box is put aside with --why - nothing changed');
  const plan = planOf(root, id, repo);
  const m = cmd === 'now' ? null : to ? `→ ${to}` : `later: ${String(why).replace(/\s—\s/g, ', ').trim()}`;
  const r = mark(fs.readFileSync(plan, 'utf8'), { boxes: bs, findings: fs_, mark: m });
  if (r.error) fail(2, `${id}: ${r.error} - nothing changed`);
  fs.writeFileSync(plan, r.text);
  process.stdout.write(`${JSON.stringify({ plan, [cmd]: { boxes: bs, findings: fs_ }, mark: m })}\n`);
}

module.exports = { findPlans, openChecks, openItems, findingState, mark, tick };
if (require.main === module) main(process.argv.slice(2));
