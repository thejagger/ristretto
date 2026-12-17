#!/usr/bin/env node
// Where the suite's time went: the `tests:` line each closed feature keeps in its Evidence (gate.js
// verify measures it, close.js places it), summed per repo against the suite's time now, which comes
// from the gate's own record. Read-only and token-free; status prints its lines. Nothing on record
// prints nothing. The line's one format lives here: gate.js writes it with formatCost.
//
//   node cost.js [--repo <dir>]
//   one repo:            suite now 315.0 s · 3 features on record added 49.6 s
//                        costliest: B +48.0 s, A +1.2 s, C +0.4 s
//   a folder of repos:   <repo>: suite now … · <n> features on record added … · costliest: …
//   exits 0 either way
'use strict';
const fs = require('fs');
const path = require('path');

const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

// A first build in a new repo has no suite time before it: its line records the new tests alone.
function formatCost({ fresh, addedMs, beforeMs, nowMs }) {
  const suite = beforeMs !== null && nowMs !== null ? ` · suite ${secs(beforeMs)} → ${secs(nowMs)}` : '';
  return `tests: +${fresh} new · +${secs(addedMs)} in new tests${suite}`;
}

function parseCost(line) {
  const m = /^tests: \+(\d+) new · \+(\d+(?:\.\d+)?) s in new tests(?: · suite (\d+(?:\.\d+)?) s → (\d+(?:\.\d+)?) s)?$/.exec(String(line).trim());
  if (!m) return null;
  const ms = (x) => (x === undefined ? null : Math.round(Number(x) * 1000));
  return { fresh: Number(m[1]), addedMs: ms(m[2]), beforeMs: ms(m[3]), nowMs: ms(m[4]) };
}

// The cost a plan's Evidence records, or null.
function costOf(planText) {
  const { sectionRange } = require('./close.js');
  const lines = planText.split(/\r?\n/);
  const range = sectionRange(lines, 'Evidence');
  if (!range) return null;
  for (let i = range[0] + 1; i < range[1]; i++) {
    const cost = /^- tests:/.test(lines[i]) ? parseCost(lines[i].slice(2)) : null;
    if (cost) return cost;
  }
  return null;
}

function suiteNow(dir) {
  try {
    const ms = JSON.parse(fs.readFileSync(path.join(dir, '.ristretto', 'gate-quiet.json'), 'utf8'))['test:ms'];
    return Number.isFinite(ms) ? ms : null;
  } catch { return null; }
}

function report(root) {
  const { findPlans } = require('./confirm.js');
  const byRepo = new Map(); // repo → [{ id, addedMs }]
  for (const { id, repo, plan } of findPlans(root)) {
    const cost = costOf(fs.readFileSync(plan, 'utf8'));
    if (!cost) continue;
    if (!byRepo.has(repo)) byRepo.set(repo, []);
    byRepo.get(repo).push({ id, addedMs: cost.addedMs });
  }
  const out = [];
  for (const [repo, costs] of byRepo) {
    const now = suiteNow(path.resolve(root, repo));
    const sum = costs.reduce((total, f) => total + f.addedMs, 0);
    const head = `${now === null ? '' : `suite now ${secs(now)} · `}${costs.length} feature${costs.length === 1 ? '' : 's'} on record added ${secs(sum)}`;
    const top = `costliest: ${[...costs].sort((a, b) => b.addedMs - a.addedMs).slice(0, 3).map((f) => `${f.id} +${secs(f.addedMs)}`).join(', ')}`;
    if (repo === '.' && byRepo.size === 1) out.push(head, top);
    else out.push(`${repo === '.' ? path.basename(path.resolve(root)) : repo}: ${head} · ${top}`);
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--repo');
  const root = at >= 0 && argv[at + 1] ? argv[at + 1] : process.cwd();
  for (const line of report(root)) process.stdout.write(`${line}\n`);
}

module.exports = { formatCost, parseCost, report };
