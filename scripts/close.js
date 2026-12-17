#!/usr/bin/env node
// The mechanical part of closing a feature: Evidence, taken decisions, open findings, the
// report, the roadmap row, the build plan's removal. The model writes what goes in (the proof of each
// criterion, a corrected Provides:) and makes the one commit; this only places it.
//
//   node close.js <ID> [--repo <dir>] --input <file>     (or the input on stdin)
//   the input file is transient: it is removed once its content is placed
//   input: {"evidence": [..], "decisions": [{"question", "ruling"}], "findings": [..], "report": [..], "escalated": null | "<trigger>"}
//   report: the built:, test: and setup: lines; in the plan they outlive the session the report went to
//   a fix of a done feature adds "fixed": [{"finding": <n>, "proof"}]: n counts the `- ` items under
//   ## Open findings; the plan's record stays and only changes
//   .ristretto/test-cost.json, the tests: line gate.js verify left, joins the evidence of a first
//   close and is removed at every close: a fix keeps the line the feature was built with
'use strict';
const fs = require('fs');
const path = require('path');
const { readTable } = require('./migrate.js');
const { findPlans } = require('./confirm.js');

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');
const heading = (line) => /^##\s/.test(line);

// [start, end) of a `## <title>` section: the heading up to the next `## ` heading or the end.
function sectionRange(lines, title) {
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !heading(lines[end])) end++;
  return [start, end];
}

// Replace a section with `items` as `- ` lines, append it when missing, drop it when empty.
function setSection(lines, title, items) {
  const range = sectionRange(lines, title);
  const block = items.length ? [`## ${title}`, ...items.map((i) => `- ${i}`), ''] : [];
  if (range) { lines.splice(range[0], range[1] - range[0], ...block); return; }
  if (!block.length) return;
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  lines.push('', ...block);
}

function addDecisions(lines, decisions) {
  if (!decisions.length) return;
  const taken = decisions.map((d) => `  - taken: ${d.question} → ${d.ruling}`);
  const at = lines.findIndex((l) => /^-\s+Decisions:/.test(l));
  if (at >= 0) {
    let end = at + 1;
    while (end < lines.length && /^\s+\S/.test(lines[end])) end++;
    lines.splice(end, 0, ...taken);
    return;
  }
  const contract = sectionRange(lines, 'Contract');
  if (!contract) { lines.push('- Decisions:', ...taken); return; }
  let last = contract[1] - 1;
  while (last > contract[0] && lines[last].trim() === '') last--;
  lines.splice(last + 1, 0, '- Decisions:', ...taken);
}

// The `- ` items under ## Open findings, numbered from 1 as pull shows them: [start, end) of each,
// with its indented continuation lines.
function findingItems(lines) {
  const range = sectionRange(lines, 'Open findings');
  const out = [];
  if (!range) return out;
  for (let i = range[0] + 1; i < range[1]; i++) {
    const last = out[out.length - 1];
    if (/^-\s+/.test(lines[i])) out.push({ start: i, end: i + 1, text: lines[i].replace(/^-\s+/, '') });
    else if (last && last.end === i && /^\s+\S/.test(lines[i])) last.end = i + 1;
  }
  return out;
}

// Append `items` to a section as `- ` lines, before its trailing blank lines; create it when missing.
function addToSection(lines, title, items) {
  const range = sectionRange(lines, title);
  if (!range) { setSection(lines, title, items); return; }
  let at = range[1];
  while (at > range[0] + 1 && lines[at - 1] === '') at--;
  lines.splice(at, 0, ...items.map((i) => `- ${i}`));
}

// A fix of a done feature: the fixed findings move to Evidence as `fixed:` lines, the rest stays.
// An Evidence line replaces the one with its head (`gates:`, `review:`, `<n>:`), else it is added.
function fixPlan(lines, input) {
  const items = findingItems(lines);
  const ns = input.fixed.map((f) => f && f.finding);
  const bad = ns.filter((n, i) => !Number.isInteger(n) || n < 1 || n > items.length || ns.indexOf(n) !== i);
  if (bad.length) throw new Error(`finding ${bad.join(', ')}: not one open finding of ${items.length} - nothing written`);
  const fixed = input.fixed.map((f) => `fixed: ${items[f.finding - 1].text} — ${f.proof}`);
  [...ns].sort((a, b) => b - a).forEach((n) => lines.splice(items[n - 1].start, items[n - 1].end - items[n - 1].start));
  const left = sectionRange(lines, 'Open findings');
  if (left && lines.slice(left[0] + 1, left[1]).every((l) => !l.trim())) setSection(lines, 'Open findings', []);
  if ((input.findings || []).length) addToSection(lines, 'Open findings', input.findings);
  const fresh = [];
  for (const e of input.evidence) {
    const head = e.split(':')[0];
    const range = sectionRange(lines, 'Evidence');
    const at = range ? lines.slice(range[0], range[1]).findIndex((l) => l.startsWith(`- ${head}:`)) : -1;
    if (at > 0) lines[range[0] + at] = `- ${e}`;
    else fresh.push(e);
  }
  addToSection(lines, 'Evidence', [...fixed, ...fresh]);
  addDecisions(lines, input.decisions || []);
  return lines;
}

function closePlan(text, input) {
  if ((input.fixed || []).length) return fixPlan(text.split(/\r?\n/), input).join(eolOf(text));
  const lines = text.split(/\r?\n/);
  addDecisions(lines, input.decisions || []);
  const evidence = [...(input.evidence || [])];
  if (input.escalated) evidence.push(`tier: normal · escalated from easy: ${input.escalated}`);
  setSection(lines, 'Evidence', evidence);
  setSection(lines, 'Open findings', input.findings || []);
  setSection(lines, 'Report', input.report || []);
  return lines.join(eolOf(text));
}

function cellsOf(line) {
  return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
}

function closeRoadmap(text, id, opts) {
  const lines = text.split(/\r?\n/);
  const table = readTable(text);
  const status = table.header.indexOf('Status');
  const tier = table.header.indexOf('Tier');
  const feature = table.header.indexOf('Feature');
  for (let i = table.start + 2; i < table.end; i++) {
    const cells = cellsOf(lines[i]);
    if ((cells[feature] || '').replace(/[`*]/g, '') !== id) continue;
    cells[status] = 'done';
    if (opts.escalated && tier >= 0) cells[tier] = 'normal';
    lines[i] = `| ${cells.join(' | ')} |`;
  }
  return lines.join(eolOf(text));
}

function fail(code, message) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

const USAGE = 'usage: close.js <ID> [--repo <dir>] --input <file>   (or the input on stdin)';

// The input from --input <file>, else stdin. A file needs no shell redirect, which PowerShell
// lacks; and a read that failed is told apart from JSON that did not parse.
function readInput(file) {
  let text;
  try { text = fs.readFileSync(file === null ? 0 : file, 'utf8'); } catch (e) {
    fail(2, file === null ? `cannot read the input on stdin (${e.message}) - pass --input <file>` : `cannot read the input ${file} (${e.message})`);
  }
  text = text.replace(/^﻿/, '');
  try { return JSON.parse(text); } catch (e) {
    try { return JSON.parse(keepStrayBackslashes(text)); } catch { /* the first error names the real fault */ }
    fail(2, `input is not valid JSON (${e.message}) - it is {evidence, decisions, findings, report, escalated[, fixed]}`);
  }
}

// Evidence quotes regexes and Windows paths: a `\w` or `C:\work` typed into the JSON meant a
// backslash. Every backslash that starts no JSON escape is kept as one; pairs are left alone.
function keepStrayBackslashes(text) {
  return text.replace(/\\(u[0-9a-fA-F]{4}|[\s\S]?)/g, (m, next) => (/^(?:u[0-9a-fA-F]{4}|["\\/bfnrt])$/.test(next) ? m : `\\\\${next}`));
}

function main(argv) {
  const [id, ...rest] = argv;
  if (!id || id.startsWith('-')) fail(2, USAGE);
  let repo = null;
  let file = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--repo') repo = path.normalize(rest[++i] || '.').replace(/[\\/]+$/, '') || '.';
    else if (rest[i] === '--input') file = rest[++i] || fail(2, USAGE);
    else fail(2, `unknown argument ${rest[i]}`);
  }
  const input = readInput(file);
  if (!input || !Array.isArray(input.evidence)) fail(2, 'input needs an "evidence" list');
  const root = process.cwd();
  let found = findPlans(root).filter((f) => f.id === id);
  if (repo) found = found.filter((f) => path.normalize(f.repo) === repo);
  if (found.length === 0) fail(2, `no plan for ${id}${repo ? ` in ${repo}` : ''}`);
  if (found.length > 1) fail(2, `${id} is planned in more than one repo: ${found.map((f) => f.repo).join(', ')} - pass --repo`);
  const { plan, repo: where } = found[0];
  const roadmap = path.join(root, where, 'docs', 'ristretto', 'roadmap.md');
  const costPath = path.join(root, where, '.ristretto', 'test-cost.json');
  let cost = null;
  try { cost = JSON.parse(fs.readFileSync(costPath, 'utf8')).line; } catch { /* none, or unreadable: no line */ }
  const hasTests = input.evidence.some((e) => /^tests:/.test(String(e)));
  if (typeof cost === 'string' && cost.startsWith('tests:') && !(input.fixed || []).length && !hasTests) input.evidence = [...input.evidence, cost];
  let closed;
  try { closed = closePlan(fs.readFileSync(plan, 'utf8'), input); } catch (e) { fail(2, e.message); }
  fs.writeFileSync(plan, closed);
  fs.writeFileSync(roadmap, closeRoadmap(fs.readFileSync(roadmap, 'utf8'), id, { escalated: input.escalated || null }));
  fs.rmSync(path.join(root, where, '.ristretto', 'build', `${id}.md`), { force: true });
  fs.rmSync(costPath, { force: true });
  if (file !== null) fs.rmSync(file, { force: true });
  process.stdout.write(`${JSON.stringify({ plan, roadmap })}\n`);
}

module.exports = { addToSection, closePlan, closeRoadmap, findingItems, sectionRange, setSection };
if (require.main === module) main(process.argv.slice(2));
