// What a plan says, for the board to show without anyone opening it: its acceptance criteria,
// what it depends on, its blockers, its manual checks and decisions, and once built, the proof of each criterion, the
// closer's review line, the gate line and the open findings. Pure: no $, no Node.
//
// Closers never had one line format, so the Evidence reading is tolerant: tessera's
// `- Criterion 1 (…): proof`, vs-ruprechtshofen's `- **Criterion 1** (…) — proof` wrapping over
// lines, ecolaw's `**Acceptance 1/2 (…)** — proof` and proof tables, and `AC3`.

const NONE = /^[—–-]?$/;

// An example under an acceptance line (`e.g. 100.00 with SAVE10 → 90.00`, or `call: e.g. …` where
// nobody said yes to it): a row of the criterion's test, never part of its name or a check's how.
const EXAMPLE = /^\s+(?:call:\s+)?e\.g\.\s/;

// A `- Name: value` field: its inline value and the indented `- ` items under it, an item's
// wrapped lines joined back onto it.
function field(lines, name) {
  const head = new RegExp(`^-\\s+${name}:\\s*`);
  const at = lines.findIndex((line) => head.test(line));
  if (at < 0) return null;
  const inline = lines[at].replace(head, '').trim();
  const items = [];
  for (let i = at + 1; i < lines.length && /^\s+\S/.test(lines[i]); i++) {
    if (/^\s+how:\s/.test(lines[i])) continue; // a manual check's steps, read by parseChecks
    if (EXAMPLE.test(lines[i])) continue;
    if (/^\s+-\s+/.test(lines[i])) items.push(lines[i].replace(/^\s+-\s+/, '').trim());
    else if (items.length > 0) items[items.length - 1] += ` ${lines[i].trim()}`;
  }
  return { inline: NONE.test(inline) ? '' : inline, items };
}

// The lines of a `## Title` section, up to the next `## `; null when there is none.
function section(lines, title) {
  const at = lines.findIndex((line) => line.trim() === `## ${title}`);
  if (at < 0) return null;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return end < 0 ? rest : rest.slice(0, end);
}

// `3, 4`, `1 to 4 and 6`, `2-5`, `1/2` → the criterion numbers.
function numbers(list) {
  const out = [];
  const re = /(\d+)(?:\s*(?:to|[-–])\s*(\d+))?/g;
  for (let m; (m = re.exec(list));) {
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    for (let n = from; n <= to && n - from < 100; n++) out.push(n);
  }
  return out;
}

// Splits at the separators that sit outside parentheses and code spans: `,` for a list, or
// the first `:` / ` — ` / ` – ` that ends an Evidence head.
function outside(text, isSep) {
  let depth = 0;
  let code = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '`') code = !code;
    else if (!code && c === '(') depth++;
    else if (!code && c === ')') depth = Math.max(0, depth - 1);
    else if (!code && depth === 0) {
      const len = isSep(text, i);
      if (len) return [i, len];
    }
  }
  return null;
}

function splitList(text) {
  const parts = [];
  let rest = text;
  for (let at; (at = outside(rest, (t, i) => (t[i] === ',' ? 1 : 0)));) {
    parts.push(rest.slice(0, at[0]));
    rest = rest.slice(at[0] + 1);
  }
  return [...parts, rest];
}

const HEAD = /^(?:criteri(?:on|a)|acceptance|ac)\s*\d/i;
// The 0.22 closer writes `- 1: proof`, `- 2, 3: proof`: the criterion numbers alone.
const BARE = /^(\d+(?:\s*(?:,|\/|&|and|to|[-–])\s*\d+)*)\s*:\s*(.+)$/;

// One Evidence item, bold dropped: the criteria its head names and the proof after the head.
function evidenceOf(item) {
  const text = item.replace(/\*\*/g, '');
  const bare = BARE.exec(text);
  if (bare) return { criteria: numbers(bare[1]), proof: bare[2].trim() };
  if (!HEAD.test(text)) return null;
  const sep = outside(text, (t, i) => (t[i] === ':' ? 1 : / [—–] /.test(t.slice(i, i + 3)) ? 3 : 0));
  if (!sep) return null;
  const head = text.slice(0, sep[0]).replace(/\([^()]*\)/g, ' ');
  const proof = text.slice(sep[0] + sep[1]).trim();
  // Only the numbers a criterion phrase names: `Criterion 4 … and criterion 5`, not a line
  // number further along in the head's prose.
  const criteria = [...head.matchAll(/(?:criteri(?:on|a)|acceptance|ac)\s*(\d+(?:\s*(?:,|\/|&|and|to|[-–])\s*\d+)*)/gi)]
    .flatMap((m) => numbers(m[1]));
  return criteria.length > 0 && proof ? { criteria, proof } : null;
}

// A proof table: `| # | Criterion | Proof |`, or rows in criterion order with no number column.
function tableEvidence(lines) {
  const out = [];
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i])) continue;
    const head = cells(lines[i]).map((c) => c.toLowerCase());
    const proofAt = head.findIndex((c) => c === 'proof' || c === 'evidence');
    if (proofAt < 0) continue;
    const numbered = head[0] === '#' || head[0] === 'no' || head[0] === 'criterion #';
    let n = 0;
    for (i += 1; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
      const row = cells(lines[i]);
      if (row.every((c) => /^:?-+:?$/.test(c))) continue;
      n += 1;
      const criteria = numbered ? numbers(row[0]) : [n];
      const proof = row[proofAt] || '';
      if (criteria.length > 0 && !NONE.test(proof)) out.push({ criteria, proof });
    }
  }
  return out;
}

// `- ` items of a section with their wrapped lines joined back on.
function items(lines) {
  const out = [];
  for (const line of lines) {
    if (/^\s*[-*]\s+/.test(line)) out.push(line.replace(/^\s*[-*]\s+/, '').trim());
    else if (/^\s+\S/.test(line) && out.length > 0 && !/^\s*\|/.test(line)) out[out.length - 1] += ` ${line.trim()}`;
    else if (!line.trim() || !/^\s/.test(line)) out.push(null); // a blank or flush line ends the item
  }
  return out.filter(Boolean);
}

// The ids a Depends value names: commas inside a note do not split, and a note after an id
// (`DGS-162 (merged …)`, `x *(client half only)*`) is not part of it.
function ids(value) {
  return splitList(value)
    .map((part) => /^[\s`*]*((?:[A-Za-z0-9][\w.-]*\/)?[A-Za-z0-9][\w.-]*)/.exec(part))
    .filter((m) => m && !NONE.test(m[1]))
    .map((m) => m[1]);
}

export function parsePlan(text) {
  const lines = text.split(/\r?\n/);
  const acc = field(lines, 'Acceptance');
  const acceptance = (acc ? acc.items : []).map((item) => {
    const bare = item.replace(/^\[[ xX]\]\s+/, '');
    const tag = /^\[(auto|human)\]\s*/.exec(bare);
    return { auto: !tag || tag[1] === 'auto', text: tag ? bare.slice(tag[0].length) : bare };
  });
  const dep = field(lines, 'Depends');
  const depends = dep ? [dep.inline, ...dep.items].flatMap(ids) : [];
  const blk = field(lines, 'Blockers');
  const blockers = blk ? [blk.inline, ...blk.items].filter(Boolean) : [];
  const goal = (lines.map((line) => /^-\s+Goal:\s*(.+?)\s*$/.exec(line)).find(Boolean) || [])[1] || null;

  const proofLines = section(lines, 'Evidence');
  const listed = items(proofLines ?? []);
  const evidence = [...listed.map(evidenceOf).filter(Boolean), ...tableEvidence(proofLines ?? [])];
  // The review line, flush (older closers) or as an Evidence item (`- review: …`, 0.22).
  const review = lines.map((line) => line.replace(/\*\*/g, '').trim().replace(/^-\s+(?=review:)/, '')).find((line) => /^review:\s/.test(line)) || null;
  const gateItem = listed.find((item) => /^Gates?:/i.test(item));
  // Open findings: each line of a fenced block, or each `- ` item; prose and trailers are not findings.
  const findings = [];
  let fenced = false;
  for (const line of (section(lines, 'Open findings') ?? []).map((l) => l.trim())) {
    if (line.startsWith('```')) fenced = !fenced;
    else if (fenced ? line : /^-\s+/.test(line)) findings.push(line.replace(/^-\s+/, ''));
  }

  return {
    acceptance,
    depends,
    blockers,
    goal,
    evidence,
    review,
    gate: gateItem ? gateItem.replace(/^Gates?:\s*/i, '').trim() : null,
    findings,
    // Whether the Evidence proves criterion by criterion: false when it is prose, null when
    // there is no Evidence yet.
    itemised: proofLines === null ? null : evidence.length > 0,
  };
}

// The proof the Evidence gives for criterion n (1-based), or null.
export function proofFor(plan, n) {
  const line = plan.evidence.find((e) => e.criteria.includes(n));
  return line ? line.proof : null;
}

// The owner's marks, as scripts/confirm.js writes them: `— later: <reason>` puts a box or a finding
// aside (open, not waiting); `— → <ID>` sent a finding to prep. A nit stays open, only flagged.
const LATER = /\s—\slater:\s(.*?)(?=\s—\s|$)/;
export const laterOf = (text) => (LATER.exec(text ?? '') || [])[1] ?? null;
const marked = (text) => { const later = laterOf(text); return later === null ? {} : { later }; };
export function findingState(text) {
  if (LATER.test(text)) return 'later';
  if (/\s—\s→\s\S/.test(text)) return 'moved';
  return /\((?:review )?nit\b|\bnot a correctness bug\b/i.test(text) ? 'nit' : 'open';
}

// A plan's manual checks: each [human] criterion is a box, its steps on the `how:` line under it.
// A check the 0.22 migration could not pair with a criterion sits as a box of its own under
// `## Manual checks (migrated)`, and counts the same.
export function parseChecks(text) {
  const out = [];
  let cur = null;
  let migrated = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^##\s/.test(line)) migrated = line.trim() === '## Manual checks (migrated)';
    const kept = migrated && /^-\s+\[([ xX])\]\s+(?:\*\*proves\*\*\s*·\s*)?(.*)$/.exec(line);
    if (kept) { cur = { indent: 0, item: { done: kept[1] !== ' ', text: kept[2].trim(), how: '', ...marked(kept[2]) } }; out.push(cur.item); continue; }
    const box = /^(\s*)-\s+\[([ xX])\]\s+\[human\]\s*(.*)$/.exec(line);
    if (box) { cur = { indent: box[1].length, item: { done: box[2] !== ' ', text: box[3].trim(), how: '', ...marked(box[3]) } }; out.push(cur.item); continue; }
    if (!cur || !line.trim() || /^\s*/.exec(line)[0].length <= cur.indent || (migrated && /^\s*-\s/.test(line))) { cur = null; continue; }
    if (EXAMPLE.test(line)) continue;
    const how = /^\s+how:\s*(.*)$/.exec(line);
    if (how) cur.item.how = how[1].trim();
    else if (cur.item.how) cur.item.how += ` ${line.trim()}`;
    else cur.item.text += ` ${line.trim()}`;
  }
  return out;
}

// What the board shows of a manual check: its bold lead (`**Live backend.** …`) as a label, the
// criterion, and of the how: line only what a person has to do. Prep writes how: as `the look
// entry it needs · what a person has to do` (older plans: what is out of reach); a build may add more after a further ` · `.
export function checkOf({ text, how }) {
  const lead = /^\*\*([^*]{2,40}?)[.:]?\*\*[.:]?\s+/.exec(text ?? '');
  const parts = String(how ?? '').split(' · ');
  // The steps are everything after the reason, up to what a build appended (`_criterion:_ …`).
  const tail = parts.slice(1);
  const end = tail.findIndex((p) => /^_\w+:_/.test(p.trim()));
  const steps = (end < 0 ? tail : tail.slice(0, end)).join(' · ');
  return {
    label: lead ? lead[1].trim() : '',
    text: lead ? text.slice(lead[0].length) : text ?? '',
    steps: (steps || parts[0]).trim(),
  };
}

// A taken decision is `question → ruling`: the question is what it is about.
export function rulingOf(text) {
  const at = /\s+(?:→|->)\s+/.exec(text ?? '');
  return at ? { topic: text.slice(0, at.index).trim(), ruling: text.slice(at.index + at[0].length).trim() } : { topic: '', ruling: String(text ?? '').trim() };
}

// The plan's Decisions: a prep ruling is a plain item (taken false); a choice the
// agent made during a build is `taken: <question> → <ruling>` — in force, information, never a
// question. An early 0.22 build wrote those as `[ ]`/`[x]` boxes; they read as taken too. Nested
// lines join their item.
export function parseDecisions(text) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((line) => /^-\s+Decisions:/.test(line));
  if (at < 0) return [];
  const out = [];
  let indent = -1;
  for (let i = at + 1; i < lines.length && /^\s+\S/.test(lines[i]); i++) {
    const depth = /^\s*/.exec(lines[i])[0].length;
    const item = /^\s*-\s+(.*)$/.exec(lines[i]);
    if (item && (indent < 0 || depth === indent)) {
      indent = depth;
      const mark = /^(?:taken:|\[[ xX]\])\s+/.exec(item[1]);
      out.push({ taken: !!mark, text: (mark ? item[1].slice(mark[0].length) : item[1]).trim() });
    } else if (out.length > 0) out[out.length - 1].text += ` ${(item ? item[1] : lines[i]).trim()}`;
  }
  return out;
}

// What a plan still waits on: dependencies that are not built, as `pull next` reads them.
export const SATISFIES = new Set(['done']);
// `statusOf(id)` answers for a plain id (this repo) and for `<folder>/<id>` (a sibling repo);
// undefined means it was not found.
export function waitingOn(plan, statusOf) {
  if (!plan) return [];
  return plan.depends
    .filter((id) => !SATISFIES.has(statusOf(id)))
    .map((id) => ({ id, status: statusOf(id) ?? 'missing' }));
}

// A sibling repo's feature: `api/api-order-title` → { folder: 'api', id: 'api-order-title' }.
export function siblingOf(id) {
  const m = /^([^/]+)\/([^/]+)$/.exec(String(id));
  return m ? { folder: m[1], id: m[2] } : null;
}
