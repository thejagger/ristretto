#!/usr/bin/env node
// One piece, one owner: flags a piece of code that two plans of one roadmap both describe in their
// `- Design:`, unless one of the two depends on the other. Read-only and token-free; prep runs it before
// it writes a plan, status shows it. It cannot see two pieces with different names that do the same
// thing; that stays with prep's reading and the planner.
//
//   node pieces.js [--repo <dir>]
//   prints `same piece: <name> — <ID>, <ID>` per duplicate (prefixed `<repo>: ` for a sibling repo),
//   nothing when there is none; exits 0 either way
'use strict';
const fs = require('fs');
const { findPlans } = require('./confirm.js');

const NONE = /^[—–-]?$/;
const NOT_A_PIECE = /^(rule|used like|builder's):/i;

// The items of a top-level `- <name>:` field: its own indented `- ` lines, up to the next unindented line.
function items(text, name) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => new RegExp(`^-\\s+${name}:`).test(l));
  if (at < 0) return { inline: '', items: [] };
  const inline = lines[at].replace(new RegExp(`^-\\s+${name}:\\s*`), '').trim();
  const out = [];
  let indent = null;
  for (let i = at + 1; i < lines.length && /^\s+\S/.test(lines[i]); i++) {
    const m = /^(\s+)-\s+(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (indent === null) indent = m[1].length;
    if (m[1].length === indent) out.push(m[2].trim());
  }
  return { inline: NONE.test(inline) ? '' : inline, items: out };
}

// Piece names in the plan's design, as written: the text before the first ` — ` of each line that is
// no rule, example or builder's line; backticks and a signature dropped.
function piecesOf(planText) {
  const names = [];
  for (const item of items(planText, 'Design').items) {
    const line = item.replace(/^call:\s*/i, '');
    if (!line.includes(' — ') || NOT_A_PIECE.test(line)) continue;
    const name = line.split(' — ')[0].replace(/`/g, '').split('(')[0].trim();
    if (name && !NONE.test(name) && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names;
}

// The ids a plan depends on; a `<folder>/<id>` entry is kept as written.
function dependsOf(planText) {
  const { inline } = items(planText, 'Depends');
  return inline.split(',').map((e) => e.replace(/`/g, '').trim().split(/\s/)[0]).filter((e) => e && !NONE.test(e));
}

// Pieces two plans of one repo both name, where neither plan depends on the other.
function duplicates(plans) {
  const seen = new Map(); // repo + lower-cased name → { name, repo, plans: [{ id, depends }] }
  for (const { id, repo, text } of plans) {
    const depends = dependsOf(text);
    for (const name of piecesOf(text)) {
      const key = `${repo}\n${name.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, { name, repo, plans: [] });
      seen.get(key).plans.push({ id, depends });
    }
  }
  const out = [];
  for (const { name, repo, plans: owners } of seen.values()) {
    const ids = owners.filter((a) => owners.some((b) => a !== b && !a.depends.includes(b.id) && !b.depends.includes(a.id))).map((a) => a.id);
    if (ids.length > 1) out.push({ name, repo, ids });
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const at = argv.indexOf('--repo');
  const root = at >= 0 && argv[at + 1] ? argv[at + 1] : process.cwd();
  const plans = findPlans(root).map(({ id, repo, plan }) => ({ id, repo, text: fs.readFileSync(plan, 'utf8') }));
  for (const d of duplicates(plans)) {
    process.stdout.write(`${d.repo === '.' ? '' : `${d.repo}: `}same piece: ${d.name} — ${d.ids.join(', ')}\n`);
  }
}

module.exports = { piecesOf, dependsOf, duplicates };
