import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, BoardAtWork, BoardLive, BoardPins, BoardPrep, BoardRecord, BoardRepo, BoardRole, BoardRun, BoardStatus, BoardWork } from '../types'
import { EMPTY_BOARD, commandOf, duration, fold, formatOf, mainRoleOf, markerState, plain, parseBrief, parseReport, parseRoadmap, reportText, signalOf } from './board-model.mjs'
import { EMPTY_PINS, foldPins, pinsOf } from './board-pins.mjs'
import { BASES, ago, baseArgs, branchOf, defaultBranch, featureIdOf, headArgs, isDocs, logArgs, parseBase, parseLog, shortHeadArgs, slowOf, suiteArgs, suiteOf } from './board-branch.mjs'
import { phaseLock, scope } from './board-svg.mjs'
import { parseChecks, parseDecisions, parsePlan, siblingOf } from './board-plan.mjs'
import { addGate, addRole, addTokens, closeRole, endRun, keep, markPhase, spawnModel, track } from './board-runs.mjs'
import { endedOf, judge, needsBeat, recordOf, sameShown } from './board-atwork.mjs'
import { messageOf, storyOf } from './board-timeline.mjs'
import { chipOf, modeOf, viewOf } from './board-modes.mjs'
import { BRASS, STEP_INK, checkBox, chip as chipSvg, header, meter, rail, stepWord } from './board-look.mjs'

// The roadmap board, the Timeline (spec 2026-11-09): a read-only view of one repo, or of every
// direct subfolder of the session's folder that holds a roadmap. The branch decides the view: off
// its base, a repo tells its branch's story; on its base, only what is open. It observes and never
// answers: every hook passes its event on unchanged, and the board starts nothing (the person acts
// in the chat). Decisions live in board-timeline.mjs; this module reads, keeps state and draws.
//
// The session doing a pull leaves its run in that repo's .ristretto/at-work.json (gitignored):
// every board that shows the repo draws the run from there, this session's own too. That file is
// written on a shown change and, at most once a minute, as a heartbeat: never an atom, so it
// redraws nothing.
//
// How it draws (the desktop, measured; spec 0.2): only when something changes, never on a timer.
// A drawing never reads the clock (the engine redraws a drawing that did, every few seconds, and
// every redraw rebuilds every image and resets every hover): handlers stamp the time they changed
// what is shown in `drawnAt`, running times are SVG clocks that count up by themselves, and the
// animated images are phase-locked to that stamp.

const PANE = 'ristretto-board'
// The commands that talk a project through with the owner, and pin what they settle.
const TALK = new Map<string, 'prep' | 'init'>([['ristretto:prep', 'prep'], ['ristretto:init', 'init']])
const ROADMAP = 'docs/ristretto/roadmap.md'
const MARKER = '.ristretto/pulling'
const SUITE = '.ristretto/suite.json'
// The slow suite's last run, written by `gate.js slow` when the owner asked for it (2026-11-21).
const SLOW = '.ristretto/slow.json'
const AT_WORK = '.ristretto/at-work.json'
// Written by `gate.js arm builder <id>`: whose builder armed in this repo, for which feature.
const BUILDER = '.ristretto/builder'

const repos = atom({ plugin: 'ristretto', key: 'repos' } as const, [] as BoardRepo[])
// The roadmap statuses of sibling folders a single repo's plans name (`api/<id>`).
const siblings = atom({ plugin: 'ristretto', key: 'siblings' } as const, {} as Record<string, Record<string, BoardStatus>>)
// Every run this session knows: an attended pull in its main agent, and each builder it started.
// The drawing shows a run from its repo's record; of this it reads only that one is starting.
const work = atom({ plugin: 'ristretto', key: 'work' } as const, [] as BoardWork[])
// The run in progress, counted as it goes (tokens, gate time): the drawing never reads it, so a
// token count never redraws the pane. Session-wide: it follows one run at a time.
const run = atom({ plugin: 'ristretto', key: 'run' } as const, null as BoardRun | null)
const runs = atom({ plugin: 'ristretto', key: 'runs' } as const, [] as BoardRecord[])
const roles = atom({ plugin: 'ristretto', key: 'roles' } as const, {} as Record<string, BoardRole[]>)
const drawnAt = atom({ plugin: 'ristretto', key: 'drawnAt' } as const, 0)
// v1: prep running in this session, and what its answers pinned (spec 2026-11-20).
const prep = atom({ plugin: 'ristretto', key: 'prep' } as const, null as BoardPrep | null)
const pins = atom({ plugin: 'ristretto', key: 'pins' } as const, EMPTY_PINS as BoardPins)
// What a build decided for the person, by feature: the brewer's rulings and the planner's.
const decided = atom({ plugin: 'ristretto', key: 'decided' } as const, {} as Record<string, BoardPins>)

let timers: { cancel: () => void }[] = []
let storeKey = ''
let sessionId = ''
let version = ''
let pluginFormat = ''
let rootName = ''
// The session's own repo, when its root holds a roadmap; null at a folder of repos.
let ownRoot: string | null = null
let roots: { folder: string | null; root: string }[] = []
// What this session last wrote to each repo's at-work file, by repo root.
const recs = new Map<string, BoardAtWork>()

type Raw = { rec: BoardAtWork | null; owner: string | null; marker: boolean }
type Kept = { sig: string; rawSig: string; repo: BoardRepo; raw: Raw; gitDir?: string | null; baseLog?: string | null; sibs: Record<string, Record<string, BoardStatus>> }
// Per repo root: what was read and the signature it was read at.
const cache = new Map<string, Kept>()

// The time the handler that changed what is shown changed it: what a drawing counts its clocks
// and phase-locks its animations from.
async function stamp($: EngineInterface) {
  const now = await $.clock.now()
  await update($, drawnAt, () => now)
}

// A value the drawing reads is written only when it changed, and the change stamped: a poll
// that finds nothing new redraws nothing. (The engine lists each module's reads and writes from
// the call sites, so every read and update names its value there.)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Whether the pane is open, for the chip's toggle; never drawn, so it redraws nothing.
const paneOpen = atom({ plugin: 'ristretto', key: 'paneOpen' } as const, false)

async function openPane($: EngineInterface) {
  await $.ui.open({ id: PANE, title: 'ristretto' })
  await update($, paneOpen, () => true)
}

async function closePane($: EngineInterface) {
  await $.ui.close({ id: PANE })
  await update($, paneOpen, () => false)
}

async function mtime($: EngineInterface, p: string) {
  try {
    return (await $.fs.exists(p)) ? String((await $.fs.stat(p)).mtimeMs) : '-'
  } catch {
    return '-'
  }
}

// The plans' mtimes in roadmap order: a box ticked in a plan redraws the board.
async function planSig($: EngineInterface, root: string, rows: { plan: string }[]) {
  const parts: string[] = []
  for (const row of rows) if (row.plan) parts.push(await mtime($, `${root}/docs/ristretto/${row.plan}`))
  return parts.join(',')
}

// A repo's roadmap and what every plan says, its manual checks and decisions with it. A plan that
// cannot be read is simply absent. A blocked row with no reason in the roadmap says why from its
// plan's Blockers. Paths are absolute: a shell `cd` in the session never moves them.
async function readBoardAt($: EngineInterface, root: string, name: string): Promise<Board> {
  try {
    if (!(await $.fs.exists(`${root}/${ROADMAP}`))) return { ...EMPTY_BOARD, name, error: 'no-roadmap' }
    const parsed = parseRoadmap(String(await $.fs.read(`${root}/${ROADMAP}`)))
    const plans: Board['plans'] = {}
    const checks: Board['checks'] = {}
    const decisions: Board['decisions'] = {}
    for (const row of parsed.rows) {
      if (!row.plan) continue
      try {
        const text = String(await $.fs.read(`${root}/docs/ristretto/${row.plan}`))
        checks[row.id] = parseChecks(text) as Board['checks'][string]
        decisions[row.id] = parseDecisions(text) as Board['decisions'][string]
        plans[row.id] = parsePlan(text) as Board['plans'][string]
      } catch {
        // The opened row says its plan was not found.
      }
      if (row.status === 'blocked' && !row.reason) row.reason = plans[row.id]?.blockers[0] ?? ''
    }
    return { name, rows: parsed.rows, format: { project: parsed.format, plugin: pluginFormat }, error: parsed.error, plans, checks, decisions }
  } catch (err) {
    return { ...EMPTY_BOARD, name, error: String(err).slice(0, 80) }
  }
}

// git in a repo, by argv: never a shell.
async function git($: EngineInterface, args: string[], cwd: string) {
  try {
    return await $.process.run(['git', ...args], { cwd })
  } catch {
    return { exitCode: 1, stdout: '', stderr: '' }
  }
}

// The branch, its base and the features on it (spec 4.1–4.3), and how old the branch is (its
// oldest commit off the base). Not a git repo: no branch.
async function readBranchAt($: EngineInterface, root: string, rows: { id: string }[], runList: BoardRecord[], kept: Partial<Kept>) {
  // A folder that is not its own repo: git would walk up and answer with the parent's branch.
  const top = await git($, ['rev-parse', '--show-toplevel'], root)
  const norm = (p: string) => p.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (top.exitCode !== 0 || norm(top.stdout) !== norm(root)) return { branch: null, age: null, head: null as string | null }
  const at = await git($, headArgs, root)
  if (at.exitCode !== 0) return { branch: null, age: null, head: null as string | null }
  let head = at.stdout.trim()
  if (head === 'HEAD') head = (await git($, shortHeadArgs, root)).stdout.trim() || 'HEAD'
  const origin = await git($, baseArgs.originHead, root)
  const listed = await git($, baseArgs.refs, root)
  const originHead = origin.exitCode === 0 ? origin.stdout : ''
  const refs = listed.exitCode === 0 ? listed.stdout : ''
  // Whether local main is behind origin/main: refs from git's own output, never an option.
  const have = new Set(refs.split(/\r?\n/).map(s => s.trim()).filter(Boolean))
  const behind = new Map<string, boolean>()
  for (const n of BASES) {
    const local = `refs/heads/${n}`
    const remote = `refs/remotes/origin/${n}`
    if (have.has(local) && (have.has(remote) || originHead.trim() === remote)) {
      behind.set(`${local}|${remote}`, (await git($, ['merge-base', '--is-ancestor', local, remote], root)).exitCode === 0)
    }
  }
  const base = parseBase({ head, originHead, refs, isAncestor: (a: string, b: string) => behind.get(`${a}|${b}`) ?? false })
  let commits: { at: number; subject: string }[] = []
  kept.baseLog = null
  if (base) {
    const common = (await git($, ['rev-parse', '--git-common-dir'], root)).stdout.trim()
    if (common) kept.baseLog = `${/^([A-Za-z]:)?[\\/]/.test(common) ? common : `${root}/${common}`}/logs/${base.ref}`
    const log = await git($, logArgs(base.ref), root)
    if (log.exitCode === 0) commits = parseLog(log.stdout) as typeof commits
  }
  // A feature is a roadmap row, or the plan of one that left the roadmap.
  const ids = new Set(rows.map(r => r.id))
  const left = new Set<string>()
  for (const c of commits) {
    const id = isDocs(c.subject) ? null : featureIdOf(c.subject)
    if (id && !ids.has(id) && !left.has(id) && (await $.fs.exists(`${root}/docs/ristretto/plans/${id}.md`))) left.add(id)
  }
  const now = await $.clock.now()
  const onDefault = head === defaultBranch({ originHead, refs })
  const branch = branchOf({ head, base, commits, known: (id: string) => ids.has(id) || left.has(id), runs: runList, now, onDefault })
  const age = commits.length ? ago(Math.min(...commits.map(c => c.at)), now) : null
  return { branch, age, head }
}

// The full-suite verdict, current only while it proves the code that is there (spec 4.5).
// The slow suite's last run, or null: information for the rest view, never a verdict.
async function readSlowAt($: EngineInterface, root: string): Promise<BoardRepo['slow']> {
  try {
    if (!(await $.fs.exists(`${root}/${SLOW}`))) return null
    const rec = JSON.parse(String(await $.fs.read(`${root}/${SLOW}`)))
    return rec && typeof rec.at === 'number' ? { at: rec.at, verdict: String(rec.verdict ?? ''), failing: Array.isArray(rec.failing) ? rec.failing.map(String) : [] } : null
  } catch {
    return null // half-written or unreadable: nothing to say
  }
}

async function readSuiteAt($: EngineInterface, root: string) {
  let record: any = null
  try {
    if (await $.fs.exists(`${root}/${SUITE}`)) record = JSON.parse(String(await $.fs.read(`${root}/${SUITE}`)))
  } catch {
    record = null // half-written or unreadable: unproven
  }
  const at = await git($, ['rev-parse', 'HEAD'], root)
  const head = at.exitCode === 0 ? at.stdout.trim() : null
  const args = suiteArgs(record?.tree)
  const treeMatches = args ? (await git($, args, root)).exitCode === 0 : false
  return suiteOf(record, { treeMatches, head }) as BoardRepo['suite']
}

// A repo's at-work record and its pull marker, as the board judges them.
async function readRaw($: EngineInterface, root: string): Promise<Raw> {
  let rec: BoardAtWork | null = null
  try {
    if (await $.fs.exists(`${root}/${AT_WORK}`)) rec = JSON.parse(String(await $.fs.read(`${root}/${AT_WORK}`)))
  } catch {
    rec = null // half-written: no record until the next write
  }
  let owner: string | null = null
  let marker = false
  try {
    marker = await $.fs.exists(`${root}/${MARKER}`)
    if (marker) owner = String(await $.fs.read(`${root}/${MARKER}`)).trim()
  } catch {
    marker = false
  }
  return { rec, owner, marker }
}

// The sibling folders a single repo's plans name, and their roadmap statuses.
async function readSiblings($: EngineInterface, root: string, board: Board) {
  const names = new Set<string>()
  for (const plan of Object.values(board.plans)) for (const id of plan?.depends ?? []) { const s = siblingOf(id); if (s) names.add(s.folder) }
  const parent = root.replace(/[\\/][^\\/]+[\\/]?$/, '')
  const out: Record<string, Record<string, BoardStatus>> = {}
  for (const f of names) {
    try {
      const p = `${parent}/${f}/${ROADMAP}`
      if (!(await $.fs.exists(p))) continue
      out[f] = Object.fromEntries(parseRoadmap(String(await $.fs.read(p))).rows.map((r: any) => [r.id, r.status]))
    } catch {
      // Unreadable: its features are not found.
    }
  }
  return out
}

// What changed on disk for a repo, cheaply: the roadmap, the plans, git's HEAD and base reflog,
// the suite record (and a single repo's siblings). The at-work record and the pull marker have
// their own signature: a gate touches the marker on every stop, and that re-reads only them.
async function sigOf($: EngineInterface, root: string, kept: Kept | undefined) {
  if (kept && kept.gitDir === undefined) kept.gitDir = null
  const parts = [
    await mtime($, `${root}/${ROADMAP}`),
    kept ? await planSig($, root, kept.repo.board.rows) : '',
    await mtime($, `${root}/${SUITE}`),
    await mtime($, `${root}/${SLOW}`),
  ]
  if (kept?.gitDir) parts.push(await mtime($, `${kept.gitDir}/HEAD`), await mtime($, `${kept.gitDir}/logs/HEAD`))
  if (kept?.baseLog) parts.push(await mtime($, kept.baseLog))
  if (kept) for (const f of Object.keys(kept.sibs)) parts.push(await mtime($, `${root.replace(/[\\/][^\\/]+[\\/]?$/, '')}/${f}/${ROADMAP}`))
  return parts.join('|')
}

// Every repo the board shows, re-read where something changed; the at-work records judged again
// on every poll (a quiet heartbeat turns a run into a stopped one). Written only when it changed.
async function refreshRepos($: EngineInterface, force = false) {
  try {
    const now = await $.clock.now()
    const out: BoardRepo[] = []
    let sibs: Record<string, Record<string, BoardStatus>> = {}
    for (const { folder, root } of roots) {
      let kept = cache.get(root)
      const sig = await sigOf($, root, kept)
      const rawSig = `${await mtime($, `${root}/${AT_WORK}`)}|${await mtime($, `${root}/${MARKER}`)}`
      if (kept && !force && kept.sig === sig && kept.rawSig !== rawSig) {
        kept.raw = await readRaw($, root)
        kept.rawSig = rawSig
      }
      if (force || !kept || kept.sig !== sig) {
        const name = folder ?? rootName
        const board = await readBoardAt($, root, name)
        const runList = root === ownRoot ? await read($, runs) : (((await $.store.get(`runs:${root}`)) as BoardRecord[] | undefined) ?? [])
        const next: Partial<Kept> = { gitDir: kept?.gitDir }
        if (next.gitDir === undefined || next.gitDir === null) {
          const at = await git($, ['rev-parse', '--absolute-git-dir'], root)
          next.gitDir = at.exitCode === 0 ? at.stdout.trim() : null
        }
        const { branch, age } = await readBranchAt($, root, board.rows, Array.isArray(runList) ? runList : [], next)
        const suite = await readSuiteAt($, root)
        const slow = await readSlowAt($, root)
        const raw = await readRaw($, root)
        const s = folder === null ? await readSiblings($, root, board) : {}
        kept = { sig: '', rawSig, repo: { folder, board, branch, suite, slow, runs: Array.isArray(runList) ? runList : [], atWork: { state: 'none', rec: null }, age }, raw, gitDir: next.gitDir, baseLog: next.baseLog, sibs: s }
        kept.sig = await sigOf($, root, kept)
        cache.set(root, kept)
      }
      const j = judge(kept.raw.rec, { owner: kept.raw.owner, markerExists: kept.raw.marker, now }) as BoardRepo['atWork']
      // A running record's heartbeat is not drawn: only a stopped one says how long ago.
      const atWork = j.state === 'running' && j.rec ? { state: j.state, rec: { ...j.rec, beat: 0 } } : j
      out.push({ ...kept.repo, atWork })
      sibs = { ...sibs, ...kept.sibs }
    }
    { const v = out; if (!same(await read($, repos), v)) { await update($, repos, () => v); await stamp($) } }
    { const v = sibs; if (!same(await read($, siblings), v)) { await update($, siblings, () => v); await stamp($) } }
  } catch {
    // The next poll tries again.
  }
}

// The repos this board shows: the session's own when its root holds a roadmap, else each direct
// subfolder that does (a folder of repos, as sisi's api, web and platform).
async function findRoots($: EngineInterface) {
  const root = await $.session.root()
  rootName = root.split(/[\\/]/).filter(Boolean).pop() || 'roadmap'
  if (await $.fs.exists(`${root}/${ROADMAP}`)) {
    ownRoot = root
    return [{ folder: null, root }]
  }
  ownRoot = null
  const found: { folder: string | null; root: string }[] = []
  try {
    for (const e of await $.fs.list(root)) {
      if (e.kind !== 'dir' || e.name.startsWith('.')) continue
      if (await $.fs.exists(`${root}/${e.name}/${ROADMAP}`)) found.push({ folder: e.name, root: `${root}/${e.name}` })
    }
  } catch {
    // An unreadable folder shows no repos.
  }
  return found.sort((a, b) => String(a.folder).localeCompare(String(b.folder)))
}

// Another session's running record (it took the pull over: its marker, a fresh heartbeat) is
// never overwritten. One a dead session left is judged stopped, and the next pull replaces it.
async function writeAt($: EngineInterface, root: string, rec: BoardAtWork) {
  try {
    if (await $.fs.exists(`${root}/${AT_WORK}`)) {
      const raw = await readRaw($, root)
      const there = raw.rec
      const running = judge(there, { owner: raw.owner, markerExists: raw.marker, now: await $.clock.now() }).state === 'running'
      if (there && there.session !== sessionId && running) return false
    }
    await $.fs.write(`${root}/${AT_WORK}`, JSON.stringify(rec))
    return true
  } catch {
    // The next change or heartbeat writes it again.
    return false
  }
}

// One path for every run (2026-11-24): an attended pull in the main agent and each builder a
// brewer or prep started are runs alike, and a single repo is a folder of one. A run is known by
// its agent and is at work in the repo that has its feature; its record is left in that repo's
// at-work file. What ends an armed run is its arm going away, never a turn's end: a builder that
// ends a turn while its own background work runs comes back (ecolaw, 2026-11-24: the board
// dropped that run, then drew PULL · STARTING with no feature from the marker it had left).
const MAIN = 'main'
// A run taken up from its arm, until a call tells which builder's it is: `?<root>`.
const unknown = (agent: string) => agent.startsWith('?')
// What done features leave open besides their checks, as one line: counts only, never the triage.
function tallyText(t: any): string {
  if (!t) return ''
  const n = (k: number, one: string, many: string) => (k ? `${k} ${k === 1 ? one : many}` : '')
  return [n(t.findings, 'finding', 'findings'), n(t.nits, 'nit', 'nits'), n(t.later, 'later', 'later')].filter(Boolean).join(' · ')
}

// An agent still at work: `waiting` is on background work of its own (the engine's AgentStatus).
const ALIVE = ['pending', 'running', 'waiting']
type Agent = { id: string; status: string; parentId?: string }
// A run as a handler holds it: `live` null for one about to start.
type Held = { agent: string; root: string | null; live: BoardLive | null }

const titleIn = (root: string, id: string) => cache.get(root)?.repo.board.rows.find(r => r.id === id)?.title ?? ''

async function setWork($: EngineInterface, next: BoardWork[]) {
  if (same(await read($, work), next)) return
  await update($, work, () => next)
  await stamp($)
}

// The repo a feature is at work in: the one whose roadmap has it. With the id on more than one
// roadmap, or on none, its arm names the repo (takeUp).
function homeOf(id: string | null) {
  if (roots.length === 1) return roots[0].root
  const homes = id ? roots.filter(r => cache.get(r.root)?.repo.board.rows.some(x => x.id === id)) : []
  return homes.length === 1 ? homes[0].root : null
}

// The session's subagents, or null when the engine cannot say: then nothing is judged gone.
async function agentsNow($: EngineInterface): Promise<Agent[] | null> {
  try {
    return (await $.agent.list()) as Agent[]
  } catch {
    return null
  }
}

// Whether a run's agent is still there: the builder itself or a subagent of it. The main agent
// always is. For a run taken up from its arm, any subagent of the session no other run has.
function lives(agents: Agent[] | null, r: BoardWork, list: BoardWork[]) {
  if (r.agent === MAIN || !agents) return true
  const on = agents.filter(a => ALIVE.includes(a.status))
  if (unknown(r.agent)) return on.some(a => !a.parentId && !list.some(x => x.agent === a.id))
  const parent = new Map(agents.map(a => [a.id, a.parentId]))
  return on.some(a => {
    for (let p: string | undefined = a.id; p; p = parent.get(p)) if (p === r.agent) return true
    return false
  })
}

// Whose run a call is: the agent's own; its builder's, when a subagent of the builder made it; or
// the one taken up from its arm, which learns its builder from the first call that names its
// feature (or from any call, when it is the only such run).
async function runOf($: EngineInterface, by: string, id: string | null = null, bind = true): Promise<BoardWork | null> {
  const list = await read($, work)
  const own = list.find(r => r.agent === by)
  if (own || by === MAIN || !list.length) return own ?? null
  const agents = (await agentsNow($)) ?? []
  const parent = new Map(agents.map(a => [a.id, a.parentId]))
  for (let p = parent.get(by); p; p = parent.get(p)) {
    const r = list.find(x => x.agent === p)
    if (r) return r
  }
  const open = list.filter(r => unknown(r.agent) && (!id || r.live.id === id))
  if (!bind || open.length !== 1 || parent.get(by)) return null
  await setWork($, list.map(r => (r === open[0] ? { ...r, agent: by } : r)))
  return { ...open[0], agent: by }
}

// What this session last left in a repo for a feature: kept here, or after a reload read back
// from the file, so a reloaded module keeps the run's start and its heartbeat (seen 2026-11-21:
// a cache sync turned a 1-hour build into "0m").
async function recAt($: EngineInterface, root: string, id: string) {
  const kept = recs.get(root)
  if (kept) return kept
  const there = (await readRaw($, root)).rec
  if (!there || there.session !== sessionId || there.id !== id || there.endedAt !== null) return null
  recs.set(root, there)
  return there
}

// A run's record in its repo: written when what it shows changed, and once more with endedAt
// when the run is over (`live` null). The drawing reads it from the repo.
async function leave($: EngineInterface, root: string | null, id: string | null, live: BoardLive | null) {
  if (!root || !id) return
  const now = await $.clock.now()
  const prev = await recAt($, root, id)
  let next: BoardAtWork | null = null
  if (live) {
    const rec = recordOf(live, { session: sessionId, title: plain(titleIn(root, id)), now, prev }) as BoardAtWork
    if (!sameShown(prev, rec)) next = rec
  } else if (prev && prev.id === id && prev.endedAt === null) {
    next = endedOf(prev, now) as BoardAtWork
  }
  if (!next) return
  await put($, root, next)
  await refreshRepos($)
}

// Another session's running record (it took the pull over) is never overwritten: then this
// session holds none for that repo.
async function put($: EngineInterface, root: string, rec: BoardAtWork) {
  if (!(await writeAt($, root, rec))) return void recs.delete(root)
  recs.set(root, rec)
  const kept = cache.get(root)
  if (kept) kept.raw = { ...kept.raw, rec }
}

// A sign of life: the record's heartbeat, at most once a minute.
async function beat($: EngineInterface, root: string | null) {
  const rec = root ? recs.get(root) : null
  const now = await $.clock.now()
  if (root && rec && needsBeat(rec, now)) await put($, root, { ...rec, beat: now })
}

// A run as it is now (`after` null: over): kept, its record left in its repo, and the session's
// accounting moved on. A run that learns its feature finds its repo with it.
async function putRun($: EngineInterface, r: Held, after: BoardLive | null) {
  const root = r.root ?? (after ? homeOf(after.id) : null)
  const list = await read($, work)
  const next = after ? { agent: r.agent, root, live: after } : null
  // In its place: the order the runs came in is the order they keep.
  await setWork($, list.some(x => x.agent === r.agent) ? list.flatMap(x => (x.agent !== r.agent ? [x] : next ? [next] : [])) : next ? [...list, next] : list)
  const was = r.live?.id ?? null
  if (was && was !== after?.id) {
    await leave($, r.root, was, null)
    if ((await read($, decided))[was]) {
      await update($, decided, d => Object.fromEntries(Object.entries(d).filter(([id]) => id !== was)))
      await stamp($)
    }
  }
  if (after) await leave($, root, after.id, after)
  await account($)
  // pull's and shot's implementer, fixer and closer follow their brief in the agent's own loop:
  // the phase change names them, on the session's model (spec 4.8).
  const role = mainRoleOf(r.live, after)
  if (!role) return
  let model = ''
  try {
    model = await $.session.model()
  } catch {
    // Unknown: a dash.
  }
  const now = await $.clock.now()
  await update($, roles, x => addRole(x, role, model, now))
  await stamp($)
}

// One more observation of a run. Any call of its agent is a sign of life too.
async function runFold($: EngineInterface, r: Held | null, obs: Parameters<typeof fold>[1]) {
  if (!r) return
  try {
    await putRun($, r, fold(r.live, obs, await $.clock.now()))
    await beat($, r.root)
  } catch {
    // An observation that fails leaves the board as it was; it must never fail the event.
  }
}

// A pull, shot or brew starting in an agent: the run that agent had is over. One feature at a
// time in a repo, so a run that was there is over too. The same feature again (a builder sent
// once more) builds on: its record keeps its start.
async function startRun($: EngineInterface, agent: string, command: 'pull' | 'shot' | 'brew', args: string) {
  try {
    const live = fold(null, { kind: 'command', command, args }, await $.clock.now()) as BoardLive
    const root = command === 'brew' ? null : homeOf(live.id)
    for (const r of await read($, work)) {
      if (r.agent !== agent && !(root && r.root === root)) continue
      if (r.live.id && r.live.id === live.id) await setWork($, (await read($, work)).filter(x => x.agent !== r.agent))
      else await putRun($, r, null)
    }
    await putRun($, { agent, root, live }, live)
  } catch {
    // The board never stands between the person and a command.
  }
}

// A brief names its feature: a main agent's run the board never saw start is taken up from it.
async function briefed($: EngineInterface, by: string, brief: { role: string; id: string }) {
  try {
    const r: Held | null = (await runOf($, by, brief.id)) ?? (by === MAIN ? { agent: MAIN, root: homeOf(brief.id), live: null } : null)
    await runFold($, r, { kind: 'brief', ...brief })
  } catch {
    // The board never stands between the model and a subagent.
  }
}

// The feature this session's builder armed with in a repo (.ristretto/builder), while the marker
// there is this session's.
async function armedIn($: EngineInterface, root: string): Promise<string | null> {
  try {
    if (!(await $.fs.exists(`${root}/${BUILDER}`)) || !(await $.fs.exists(`${root}/${MARKER}`))) return null
    if (String(await $.fs.read(`${root}/${MARKER}`)).trim() !== sessionId) return null
    const b = JSON.parse(String(await $.fs.read(`${root}/${BUILDER}`)))
    return b && b.session === sessionId && typeof b.id === 'string' && b.id ? b.id : null
  } catch {
    // An older arm wrote the session id alone: no feature named.
    return null
  }
}

// What each repo's arm says: a run whose repo was not known is placed, one in the wrong repo
// moves, and a builder the board never saw start (it was loaded mid-brew) is taken up, at build.
// A builder that died leaves its arm behind: only a subagent no run has yet can be its builder.
async function takeUp($: EngineInterface) {
  for (const { root } of roots) {
    const id = await armedIn($, root)
    if (!id) continue
    const list = await read($, work)
    const r = list.find(x => x.live.id === id)
    if (r) {
      if (r.root === root) continue
      await leave($, r.root, id, null)
      await setWork($, list.map(x => (x === r ? { ...x, root } : x)))
      await leave($, root, id, r.live)
      continue
    }
    if (list.some(x => x.root === root)) continue
    const free = ((await agentsNow($)) ?? []).filter(a => !a.parentId && ALIVE.includes(a.status) && !list.some(x => x.agent === a.id))
    if (!free.length) continue
    const live = { ...(fold(null, { kind: 'command', command: 'pull', args: `${id} unattended` }, await $.clock.now()) as BoardLive), armed: true, phase: 'coding' as const }
    await putRun($, { agent: free.length === 1 ? free[0].id : `?${root}`, root, live }, live)
  }
}

// Every poll: each repo's arm; each run's marker (arming moves it on, its going away ends it);
// a builder that is gone before it armed; and the heartbeat of every run whose agent is alive.
// A builder gone after it armed goes quiet, and reads as stopped once its record is stale.
async function pollRuns($: EngineInterface) {
  try {
    await takeUp($)
    const first = await read($, work)
    if (!first.length) return
    const agents = first.some(r => r.agent !== MAIN) ? await agentsNow($) : null
    for (const { agent } of first) {
      let r = (await read($, work)).find(x => x.agent === agent)
      if (r?.root) {
        let owner: string | null = null
        let idleMs: number | null = null
        if (await $.fs.exists(`${r.root}/${MARKER}`)) {
          owner = String(await $.fs.read(`${r.root}/${MARKER}`)).trim()
          idleMs = (await $.clock.now()) - (await $.fs.stat(`${r.root}/${MARKER}`)).mtimeMs
        }
        // Another feature armed in its repo: an armed run is over, one not armed yet is not that arm's.
        const named = await armedIn($, r.root)
        const other = !!named && !!r.live.id && named !== r.live.id
        if (other && r.live.armed) await putRun($, r, null)
        else if (!other) await putRun($, r, fold(r.live, { kind: 'marker', state: markerState(owner, idleMs, sessionId) }, await $.clock.now()))
        r = (await read($, work)).find(x => x.agent === agent)
      }
      if (!r) continue
      const there = lives(agents, r, await read($, work))
      if (!there && !r.live.armed) await putRun($, r, null)
      else if (there) await beat($, r.root)
    }
  } catch {
    // The next poll tries again.
  }
}

// What the session's accounting follows: the main agent's run, else the first one with a feature.
const focusOf = (list: BoardWork[]) => (list.find(r => r.agent === MAIN && r.live.id) ?? list.find(r => r.live.id))?.live ?? null

// A run follows the feature the fold says is running; when it moves on, the finished run is
// closed with the status the roadmap now shows and kept across sessions.
async function account($: EngineInterface) {
  const now = await $.clock.now()
  const before = await read($, run)
  const current = focusOf(await read($, work))
  const step = track(before, current, now)
  if (step.run === before) {
    if (before) await update($, run, r => (r && r.id === before.id ? markPhase(r, current, now) : r))
    return
  }
  // Tokens and gate time keep arriving while this ran: only the call that still finds the run
  // it read moves it on, and it closes the run as it stands then, counts included.
  let moved = false
  let closing: BoardRun | null = null
  await update($, run, r => {
    if ((r?.id ?? null) !== (before?.id ?? null)) return r
    moved = true
    closing = r
    return step.run ? markPhase(step.run, current, now) : step.run
  })
  if (!moved) return
  const begun = step.run as BoardRun | null
  // A feature's run starting again starts its roles over.
  if (begun && (await read($, roles))[begun.id]?.length) await update($, roles, r => ({ ...r, [begun.id]: [] }))
  if (!closing || !ownRoot) return
  await refreshRepos($, true)
  const ended: BoardRun = closing
  const status = cache.get(ownRoot)?.repo.board.rows.find(r => r.id === ended.id)?.status ?? 'unknown'
  // Another session in this repo may have kept runs since this one loaded them: add to what
  // the store holds now, not to this session's copy.
  const stored = storeKey ? await $.store.get(storeKey) : null
  const next = keep(Array.isArray(stored) ? (stored as BoardRecord[]) : await read($, runs), endRun(ended, now, status))
  { const v = next; if (!same(await read($, runs), v)) { await update($, runs, () => v); await stamp($) } }
  if (storeKey) await $.store.set(storeKey, next)
}

// v1: prep starts in this session; a build or another ristretto command ends it. Prep and a
// build open the pane by themselves, where the surface docks one beside the transcript.
// Init talks the setup through the same way: the same pins, its own word, no feature.
async function startPrep($: EngineInterface, args: string, kind: 'prep' | 'init' = 'prep') {
  // The first word, when the drawing finds it on a roadmap; free text names no feature.
  const id = kind === 'prep' ? args.trim().split(/\s+/)[0] || null : null
  const now = await $.clock.now()
  await update($, prep, () => ({ startedAt: now, id, kind }))
  await update($, pins, () => EMPTY_PINS)
  await stamp($)
}
async function endPrep($: EngineInterface) {
  if ((await read($, prep)) === null && (await read($, pins)).points.length === 0) return
  await update($, prep, () => null)
  await update($, pins, () => EMPTY_PINS)
  await stamp($)
}
// What an answer pins: prep's points while prep runs; else what a build decided, under its
// feature (`id`, or the main agent's own run's).
async function pinFrom($: EngineInterface, text: string, id: string | null = null) {
  if (!id && (await read($, prep)) !== null) {
    const before = await read($, pins)
    const after = foldPins(before, pinsOf(text))
    if (after !== before && !same(before, after)) { await update($, pins, () => after); await stamp($) }
    return
  }
  const of = id ?? (await read($, work)).find(r => r.agent === MAIN)?.live.id ?? null
  if (!of) return
  const before = (await read($, decided))[of] ?? (EMPTY_PINS as BoardPins)
  const after = foldPins(before, pinsOf(text)) as BoardPins
  if (after !== before && !same(before, after)) { await update($, decided, d => ({ ...d, [of]: after })); await stamp($) }
}

// Every 5 s: what changed on disk, read again; nothing changed, nothing written. A run at work
// here refreshes its heartbeat at most once a minute: a file write, never an atom.
async function poll($: EngineInterface) {
  try {
    // A folder with no roadmap is looked at again until one appears: the first prep writes it.
    if ((await $.session.root()) !== bootRoot || (roots.length === 0 && (await findRoots($)).length > 0)) {
      await loadRoots($)
      await refreshRepos($, true)
    }
    await pollRuns($)
    await refreshRepos($)
  } catch {
    // The next tick tries again.
  }
}

// The person's app theme picks the hairline and the ink inside SVG clocks (text follows the theme
// by itself, through theme keys). Read at session start, when /config changes it, and on a first
// draw that came before either; dark by default. Never on a timer.
let theme: 'dark' | 'light' = 'dark'
let themeKnown = false
// Whether a surface drawing this session docks panes beside the transcript: the desktop says so
// on its drawings (a command's presentation speaks for the terminal only). A plain variable, so
// a drawing that learns it writes no state.
let docks = false
async function readTheme($: any) {
  themeKnown = true
  try {
    const rows = await $.config.list()
    const value = rows?.find?.((r: any) => r.key === 'theme')?.value
    theme = /light/i.test(String(value ?? '')) ? 'light' : 'dark'
  } catch {
    // An unreadable config keeps the last theme.
  }
}

function isRoadmap(path: unknown) {
  return typeof path === 'string' && path.replace(/\\/g, '/').endsWith(ROADMAP)
}

// The model alias each feature's latest Agent call named, for a spawn that resolves none.
const aliasOf = new Map<string, string>()

// What the drawing hands the Timeline.
async function timelineOpts($: EngineInterface, nowMs: number) {
  return { now: nowMs, siblings: await read($, siblings), name: rootName }
}

// The repos this session shows, found from its folder; found again when the folder it reports
// changes (a desktop session can report another folder before its own).
let bootRoot: string | null = null
async function loadRoots($: EngineInterface) {
  bootRoot = await $.session.root()
  cache.clear()
  roots = await findRoots($)
  // Run records live in the engine's store, per repo, so the history outlives the session.
  storeKey = ownRoot ? `runs:${ownRoot}` : ''
  const kept = storeKey ? await $.store.get(storeKey) : null
  await update($, runs, () => (Array.isArray(kept) ? (kept as BoardRecord[]) : []))
}

// Started by session.start, or by the first hook that runs without it: seen live, a fresh
// desktop session drew nothing and wrote nothing until a reload ran session.start again.
let booted: Promise<void> | null = null
const ready = ($: EngineInterface) => (booted ??= boot($).catch(() => {}))

async function boot($: EngineInterface) {
  for (const timer of timers) timer.cancel()
  // The one timer: a poll that writes only what changed. No clock tick: running times count up
  // inside their SVG.
  timers = [$.clock.every(5000, () => void poll($))]
  sessionId = await $.session.id()
  recs.clear()
  await loadRoots($)
  try {
    pluginFormat = formatOf(await $.fs.read(`${$.plugin.root}/scripts/migrate.js`))
  } catch {
    // Without the plugin's format the format notice is skipped; the board itself still draws.
  }
  try {
    version = String(JSON.parse(String(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))).version ?? '')
  } catch {
    version = ''
  }
  await readTheme($)
  await refreshRepos($, true)
  // The runs kept across a reload are judged by the poll as any others: by their arm and agent.
  await poll($)
  await stamp($)
}

// The agent an event is from: a subagent's id, or the main agent.
const agentOf = (e: any) => (e?.agentId !== undefined ? String(e.agentId) : MAIN)

async function gated<T extends { block?: unknown }>($: EngineInterface, by: string, next: () => Promise<T>): Promise<T> {
  await ready($)
  const seen = async (obs: Parameters<typeof fold>[1]) => {
    try {
      await runFold($, await runOf($, by, null, false), obs)
    } catch {
      // The board never stands between a turn and its gate.
    }
  }
  await seen({ kind: 'gate-start' })
  const t0 = await $.clock.now()
  const result = await next()
  const ms = (await $.clock.now()) - t0
  await update($, run, r => addGate(r, ms, result.block !== undefined))
  await seen({ kind: 'gate-end', red: result.block !== undefined })
  return result
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const begun = await next(e)
    booted = boot($).catch(() => {})
    await booted
    return begun
  })

  on('config.set', { key: 'theme' }, async ($, e, next) => {
    try {
      return await next(e)
    } finally {
      await readTheme($)
      try {
        await $.ui.invalidate('ui.render')
      } catch {
        // The next change redraws it.
      }
    }
  })

  // A click on the chip (board-press.tsx) opens the pane, or closes it when it is open.
  on('ui.message', async ($, e, next) => {
    await ready($)
    if ((e.data as any)?.press !== 'toggle') return next(e)
    try {
      if (await read($, paneOpen)) await closePane($)
      else await openPane($)
    } catch {
      // The next click tries again.
    }
    return {}
  })

  // The pane closed by its own x (or by anyone): the next click on the chip opens it again.
  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    if ((e as any).id === PANE) await update($, paneOpen, () => false)
    return closed
  })

  // The band above the prompt: the chip; a click on it opens or closes the pane.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    await ready($)
    try {
      return (await drawBand($, e)) ?? next(e)
    } catch (err) {
      // A chip that throws says why in one line, rather than vanishing with no word.
      const { Text } = $.ui.resolve(e) as any
      return <Text color="error" wrap="truncate-end">{`ristretto chip: ${String((err as any)?.message ?? err).slice(0, 200)}`}</Text>
    }
  })


  on('command.run', async ($, e, next) => {
    await ready($)
    // A bare /ristretto:status opens the board where it docks beside the transcript, at once
    // and with no model turn; a filter, or a layout that would put it inline, gets the text
    // roadmap from commands/status.md as before.
    if (e.command === 'ristretto:status' && e.args.trim() === '' && e.presentation.isFullscreen && roots.length > 0) {
      await refreshRepos($, true)
      await openPane($)
      return { text: 'Roadmap opened in the side pane — /ristretto:status <filter> prints it as text.' }
    }
    const cmd = commandOf(e.command) as 'pull' | 'shot' | 'brew' | null
    try {
      const docksHere = !!e.presentation?.isFullscreen || docks
      const docked = docksHere && roots.length > 0
      const talk = TALK.get(e.command)
      if (talk) {
        // Prep and init are where a project starts: they open the pane before any roadmap exists.
        await startPrep($, e.args, talk)
        if (docksHere) await openPane($)
      } else if (cmd) {
        await endPrep($)
        if (docked) await openPane($)
      } else if (/^ristretto:/.test(e.command)) {
        await endPrep($)
      }
      const signal = signalOf({ tool: 'Skill', skill: e.command })
      if (signal) await runFold($, await runOf($, MAIN), signal)
    } catch {
      // The board never stands between the person and a command.
    }
    if (cmd) await startRun($, MAIN, cmd, e.args)
    return next(e)
  })

  // A pull the brewer sends is run by the model through the Skill tool, never typed: the same
  // observation, or the run has no command and is never unattended. From a builder subagent the
  // call carries its agentId: the run is that agent's.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    await ready($)
    try {
      const skill = String((e as any).skill ?? '')
      const by = agentOf(e)
      const cmd = commandOf(skill) as 'pull' | 'shot' | 'brew' | null
      const talk = TALK.get(skill)
      if (talk) await startPrep($, String((e as any).args ?? ''), talk)
      else if (cmd && by === MAIN) await endPrep($)
      const signal = signalOf({ tool: 'Skill', skill })
      if (signal) await runFold($, await runOf($, by), signal)
      if (cmd) await startRun($, by, cmd, String((e as any).args ?? ''))
    } catch {
      // The board never stands between the model and a skill.
    }
    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    await ready($)
    // prep's last step starts a builder for the feature it planned: prep is over then, and its
    // pins must not come back when that build ends.
    const by = agentOf(e)
    try {
      // The rulings a brewer sends with a pull are what it decided for the person.
      const sent = by === MAIN ? /\/ristretto:pull\b(?:\s+([^\s`'"]+))?/.exec(String(e.prompt ?? '')) : null
      if (sent) await endPrep($)
      if (sent?.[1]) await pinFrom($, String(e.prompt ?? ''), sent[1])
    } catch {
      // The board never stands between the model and a subagent.
    }
    const brief = parseBrief(String(e.prompt ?? ''))
    if (brief) aliasOf.set(brief.id, String((e as any).model ?? ''))
    if (brief) await briefed($, by, brief)
    const ran = await next(e)
    try {
      // Only a finished agent has reported: a background, failed or denied one has not.
      if (brief && (ran as any).result?.status === 'completed' && !(ran as any).isError) {
        const verdict = parseReport(brief.role, reportText(ran))
        if (verdict) await runFold($, await runOf($, by, brief.id), { kind: 'report', role: brief.role, verdict })
        // A planner's rulings are what the build decided for the person.
        if (brief.role === 'planner') await pinFrom($, reportText(ran), brief.id)
        // Its own duration corrects when its role ended.
        const ms = Number((ran as any).result?.totalDurationMs)
        if (Number.isFinite(ms) && ms > 0) {
          const now = await $.clock.now()
          { const v = closeRole(await read($, roles), brief.id, ms, now); if (!same(await read($, roles), v)) { await update($, roles, () => v); await stamp($) } }
        }
      }
    } catch {
      // A missed report leaves the board as it was.
    }
    return ran
  })

  // Who works on a feature and on which model: the spawn says, once the subagent started.
  on('agent.spawn', async ($, e, next) => {
    await ready($)
    const res = await next(e)
    try {
      const brief = parseBrief(String((e as any).prompt ?? ''))
      if (brief) {
        const model = spawnModel(res, aliasOf.get(brief.id))
        const round = (await read($, work)).find(r => r.live.id === brief.id)?.live.round ?? 0
        const now = await $.clock.now()
        await update($, roles, r => addRole(r, { id: brief.id, role: brief.role, round }, model, now))
        await stamp($)
      }
    } catch {
      // The table shows what it saw.
    }
    return res
  })

  // v1's steps: `gate.js verify` proves the build, `close.js` closes the feature.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await ready($)
    try {
      const signal = signalOf({ tool: 'Bash', command: String((e as any).command ?? '') })
      if (signal) await runFold($, await runOf($, agentOf(e), (signal as any).id ?? null), signal)
    } catch {
      // A missed step leaves the board as it was.
    }
    return next(e)
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    await ready($)
    const ran = await next(e)
    if (isRoadmap(e.file_path)) await refreshRepos($, true)
    return ran
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    await ready($)
    const ran = await next(e)
    if (isRoadmap(e.file_path)) await refreshRepos($, true)
    return ran
  })

  // Every model request while a run is live, main loop and subagents, counts toward its
  // tokens as it is answered. The run is not drawn, so a count never redraws the pane.
  // The main agent's answers pin as each one lands, not only at the turn's end: prep and init
  // ask through AskUserQuestion, so a whole conversation can be one turn, and its pins would wait
  // for its last message and lose every earlier one.
  on('turn.step', async function* ($, e, next) {
    const res = yield* next(e)
    try {
      await update($, run, r => addTokens(r, res.usage))
    } catch {
      // A missed count must never fail the request.
    }
    if (!e.agentId && res?.answer) {
      try {
        await pinFrom($, res.answer)
      } catch {
        // An answer that pins nothing leaves the pins as they were.
      }
    }
    return res
  })

  // A gate at a turn's end is drawn on the run of the agent that stopped: the main agent's, or
  // the builder's when it or a subagent of it did.
  on('classic.Stop', ($, e, next) => gated($, MAIN, () => next(e)))
  on('classic.SubagentStop', ($, e, next) => gated($, String((e as any).agent_id ?? ''), () => next(e)))

  on('turn.complete', async ($, e, next) => {
    await ready($)
    const by = agentOf(e)
    // The answer is whole before the turn's end runs on: pin from it first.
    if (by === MAIN) {
      try {
        await pinFrom($, String((e as any).answer ?? ''))
      } catch {
        // An answer that pins nothing leaves the pins as they were.
      }
    }
    const done = await next(e)
    // First what the turn left on disk: a pull that disarmed is over, one that armed is armed.
    await pollRuns($)
    try {
      // Then the end of the agent's own turn, for its own run: a subagent's end is not its builder's.
      const r = (await read($, work)).find(x => x.agent === by) ?? null
      await runFold($, r, { kind: 'turn-end', interrupted: e.reason === 'aborted' || e.reason === 'error' })
    } catch {
      // The next poll sees what the turn left.
    }
    await refreshRepos($)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await ready($)
    // A render that throws leaves the pane blank with no word why: say it instead.
    try {
      return await drawPane($, e)
    } catch (err) {
      const { Text } = $.ui.resolve(e) as any
      return <Text color="error" wrap="wrap">{`ristretto board: ${String((err as any)?.stack ?? err).slice(0, 600)}`}</Text>
    }
  })
}

// ---- the pane, v1 (spec 2026-11-20) ------------------------------------------------------------
// One view per mode (a run, prep, rest), display only: images for the head, the step word, the meter and the rail;
// the pane's own text for everything a person reads. Nothing presses.

// A card's ground: a faint grey that holds on a light and a dark theme.
const CARD = '#80808020'

const caption = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

// A feature's title, wherever it is on the board.
function titleOf(list: BoardRepo[], id: string | null | undefined) {
  if (!id) return ''
  for (const r of list) {
    const row = r.board.rows.find(x => x.id === id)
    if (row) return plain(row.title)
  }
  return ''
}

const headAlt = (view: any) => `ristretto ${view.head.mode}: ${caption([`${view.head.big} ${view.head.small}`.trim(), view.head.label])}`

// What the pane and the band draw: the view of what happens now, or the one line said when there
// is no board to draw.
async function viewNow($: any): Promise<{ msg: string | null; view: any; nowMs: number }> {
  const shownRepos = await read($, repos)
  const nowMs = await read($, drawnAt)
  const named = await read($, prep)
  // Prep or init talking in a folder with no roadmap yet: the talk has a view, the roadmap not.
  const msg = named ? null : messageOf(shownRepos)
  if (msg) return { msg, view: null, nowMs }
  const story = storyOf(shownRepos, await timelineOpts($, nowMs))
  // A run with no record yet: a brew before its first builder, a pull before it names its feature.
  const starting = (await read($, work)).find(r => !r.live.id || !r.root)?.live.command ?? null
  // prep's first word names a feature only when a roadmap has it.
  const pr = named && named.id && !titleOf(shownRepos, named.id) ? { ...named, id: null } : named
  const mode = modeOf({ starting, story, prep: pr })
  const view = viewOf({
    mode, starting, story, prep: pr,
    pins: await read($, pins), decided: await read($, decided),
    title: titleOf(shownRepos, pr?.id), now: nowMs,
  })
  // The slow suite's last run per repo: shown at rest, a line each, never a verdict.
  view.slow = shownRepos.map((r) => { const s = slowOf(r.slow ?? null, nowMs); return s ? caption([r.folder, s]) : null }).filter(Boolean)
  return { msg: null, view, nowMs }
}

async function drawPane($: any, e: any) {
  if (e.viewport?.isFullscreen === true) docks = true
  const els = $.ui.resolve(e) as any
  const { Box, Text } = els
  if (!themeKnown) await readTheme($)
  const { msg, view, nowMs } = await viewNow($)
  if (msg) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text color="inactive" wrap="wrap">{msg}</Text>
      </Box>
    )
  }
  // The terminal resolves an Svg but draws it as nothing: text there.
  return els.Svg && e.surface !== 'terminal' ? richPane(els, view, nowMs) : textPane(els, view)
}

// The band above the prompt: the chip, the view at a glance; one line of text on the terminal.
async function drawBand($: any, e: any) {
  if (e.viewport?.isFullscreen === true) docks = true
  const { msg, view, nowMs } = await viewNow($)
  const c = msg ? null : chipOf(view)
  if (!c) return null
  const els = $.ui.resolve(e) as any
  const alt = `ristretto ${c.label}: ${c.word}`
  const rich = !!els.Svg && e.surface !== 'terminal'
  // A press area sized in percent took one row only, and so did a height of 2 with nothing drawn
  // inside: the desktop sizes a Client by its content. So the box, the Client and what it draws
  // are all the chip's two rows.
  // The press area lies over the chip where the surface draws one (the desktop and the terminal;
  // VS Code resolves a Client but drops it, and mobile takes no presses).
  const rows = rich ? 2 : 1
  const press = (e.surface === 'desktop' || e.surface === 'terminal') && els.Client
    ? (
      <els.Box position="absolute" top={0} left={0} width="100%" height={rows}>
        <els.Client key="chip-press" module="./board-press.tsx" width="100%" height={rows} props={{ id: 'toggle', blank: true, rows }} />
      </els.Box>
    )
    : null
  if (rich) {
    return (
      <els.Box flexDirection="column" position="relative">
        <els.Svg alt={alt} height={40} source={scope(phaseLock(chipSvg({ ...c, now: nowMs }), nowMs), 'bc')} />
        {press}
      </els.Box>
    )
  }
  const color = c.tone === 'you' ? 'permission' : c.step || c.tone === 'brass' ? 'claude' : 'text'
  return (
    <els.Box flexDirection="column" position="relative">
      <els.Text color={color} wrap="truncate-end">{`${c.label} · ${c.word}`}</els.Text>
      {press}
    </els.Box>
  )
}

function richPane(els: any, view: any, nowMs: number) {
  const { Box, Text, Svg } = els
  const ink = STEP_INK[theme] as Record<string, string>
  const gap = (key: string) => <Box key={key} height={1} />
  const label = (key: string, text: string, color = 'inactive') => <Text key={key} size="caption" weight="semibold" color={color}>{text}</Text>
  const head = header({ ...view.head, now: nowMs })
  // Every image gets its own style names: they all land in one page (see scope).
  let shown = 0
  const img = (src: string) => scope(phaseLock(src, nowMs), `p${shown++}`)
  const meterEl = (key: string, phases: any[], red: boolean) => (
    <Svg key={key} alt={`steps: ${phases.map((p: any) => `${p.name} ${p.state}`).join(', ')}`} height={21} source={img(meter({ phases, red }))} />
  )
  // A timeline row: the rail's box two cells wide and as tall as the words beside it; the rail
  // image hangs in it out of the flow and is cut at the row's end. Hung one cell up: at top 0 the
  // desktop draws it a text line low and the rail breaks between rows (measured 2026-11-21; the
  // drawing makes up the few px one cell overshoots, RAIL_DROP in board-look.mjs).
  const stop = (key: string, kind: string, step: string | null, children: any) => (
    <Box key={key} flexDirection="row" alignItems="stretch">
      <Box width={2} flexShrink={0} position="relative" overflow="hidden">
        <Box position="absolute" top={-1} left={0}>
          <Svg alt="timeline" width={16} height={600} source={img(rail(kind, step))} />
        </Box>
      </Box>
      {/* minWidth 0: a long title is cut at the pane's edge instead of widening the row past it. */}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} paddingLeft={1}>{children}</Box>
    </Box>
  )
  const point = (key: string, top: string, words: string, topColor = 'inactive') => (
    <Box key={key} flexDirection="column">
      {top ? <Text size="caption" color={topColor}>{top}</Text> : null}
      <Text color="text" wrap="wrap">{words}</Text>
    </Box>
  )
  // A manual check (2026-12-01): a box, its label, the criterion with how much more the plan has
  // of it, and on one line what a person has to do. Never why it is out of reach.
  const check = (key: string, k: any) => (
    <Box key={key} flexDirection="row" alignItems="flex-start">
      <Box width={2} flexShrink={0}><Svg alt="open check" width={12} height={20} source={img(checkBox())} /></Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        {k.label ? <Text weight="semibold" color="text" wrap="truncate-end">{k.label}</Text> : null}
        {k.more
          ? <Text wrap="wrap">{[<Text key="t" color="text">{k.text}</Text>, <Text key="m" color="inactive">{` + ${k.more} more in the plan`}</Text>]}</Text>
          : <Text color="text" wrap="wrap">{k.text}</Text>}
        {k.steps ? <Text size="caption" color="inactive" wrap="truncate-end">{`how: ${k.steps}`}</Text> : null}
      </Box>
    </Box>
  )
  const more = (key: string, text: string) => <Text key={key} mono size="caption" color="inactive" wrap="truncate-end">{text}</Text>
  // The steps by name, each in its colour, with the time a step took.
  const stepLine = (key: string, phases: any[]) => (
    <Text key={key} mono size="caption" wrap="wrap">
      {phases.flatMap((p: any, i: number) => [
        i ? <Text key={`${key}-d${i}`} color="inactive">{' · '}</Text> : null,
        <Text key={`${key}-${p.name}`} color={ink[p.name] ?? 'inactive'}>{p.name}</Text>,
        p.ms ? <Text key={`${key}-t${i}`} color="inactive">{` ${duration(p.ms)}`}</Text> : null,
      ]).filter(Boolean)}
    </Text>
  )

  const body: any[] = []
  if (view.mode === 'run') {
    let first = true
    const kind = () => (first ? ((first = false), 'first') : 'done')
    for (const d of view.done) {
      body.push(stop(d.key, kind(), null, [
        <Text key="c" mono size="caption" color="inactive">{caption([d.tag, d.id, d.meta])}</Text>,
        <Text key="t" color="text" wrap="truncate-end">{d.title}</Text>,
        d.checks ? <Text key="k" size="caption" color="permission">{d.checks === 1 ? '1 check for you' : `${d.checks} checks for you`}</Text> : null,
        gap('g'),
      ]))
    }
    for (const c of view.cards) {
      first = false
      body.push(stop(c.key, 'live', c.step, [
        <Box key="card" flexDirection="column" minWidth={0} borderStyle="round" borderColor={CARD} backgroundColor={CARD} paddingX={1}>
          <Text mono size="caption" color="inactive">{caption([c.tag, c.id])}</Text>
          <Text weight="semibold" color="text" wrap="truncate-end">{c.title}</Text>
          <Svg alt={`${c.word}, step ${c.count}`} height={44} source={img(stepWord({ word: c.word, step: c.step, count: c.count }))} />
          {meterEl('meter', c.effort, c.red)}
          {stepLine('steps', c.effort)}
        </Box>,
        c.checks.length ? label('l-after', `FOR YOU, AFTER · ${c.checks.length}`, 'permission') : null,
        ...c.checks.map((k: any, i: number) => check(`chk-${i}`, k)),
        c.decided.length ? label('l-dec', `DECIDED FOR YOU · ${c.decided.length + c.decidedMore}`) : null,
        ...c.decided.map((d: any, i: number) => point(`dec-${i}`, d.topic, d.ruling)),
        c.decidedMore ? more('dec-more', `+ ${c.decidedMore} more`) : null,
        gap('g'),
      ]))
    }
    view.next.forEach((r: any, i: number) => {
      first = false
      body.push(stop(r.key, 'next', null, [
        <Text key="c" mono size="caption" color="inactive">{caption([i ? null : 'next', r.tag, r.id, r.detail])}</Text>,
        <Text key="t" color="text" wrap="truncate-end">{r.title}</Text>,
        gap('g'),
      ]))
    })
    if (view.more) body.push(stop('more', 'last', null, <Text mono size="caption" color="inactive">{`+ ${view.more} more planned`}</Text>))
  } else if (view.mode === 'prep') {
    if (view.feature) {
      body.push(<Text key="id" mono size="caption" color="inactive">{view.feature.id}</Text>)
      if (view.feature.title) body.push(<Text key="title" weight="semibold" color="text" wrap="wrap">{view.feature.title}</Text>)
      body.push(gap('g0'))
    }
    if (!view.decided.length && !view.open.length && !view.found.length) {
      body.push(<Text key="none" color="inactive" wrap="wrap">Talking it through. What is decided pins here.</Text>)
    }
    if (view.decided.length) {
      body.push(label('l-dec', 'DECIDED'))
      view.decided.forEach((d: any, i: number) => body.push(point(`dec-${i}`, d.topic, d.ruling)))
      body.push(gap('g1'))
    }
    if (view.open.length) {
      body.push(label('l-open', 'OPEN'))
      for (const o of view.open) body.push(point(`open-${o.topic}`, o.live ? `${o.topic} · talking now` : o.topic, o.question || '—', o.live ? BRASS : 'inactive'))
      body.push(gap('g2'))
    }
    if (view.found.length) {
      body.push(label('l-found', 'FOUND'))
      view.found.forEach((f: string, i: number) => body.push(<Text key={`found-${i}`} color="text" wrap="wrap">{f}</Text>))
    }
  } else {
    // What is the owner's to test: a card per feature, so a check is never read without its feature.
    if (view.features.length) {
      const many = view.features.length > 1 ? ` IN ${view.features.length} FEATURES` : ''
      body.push(label('l-test', `TO TEST · ${view.checks.length}${many}`, 'permission'))
      body.push(more('l-say', `say "checks done ${view.features[0].id}" · "run the checks"`))
      for (const f of view.features) {
        body.push(
          <Box key={`f-${f.key}`} flexDirection="column" minWidth={0} borderStyle="round" borderColor={CARD} backgroundColor={CARD} paddingX={1}>
            <Text mono size="caption" wrap="truncate-end">
              {[
                <Text key="id" color="inactive">{`${caption([f.tag, f.id])} · `}</Text>,
                <Text key="n" color="permission">{`${f.checks.length} to test`}</Text>,
                f.decided ? <Text key="d" color="inactive">{` · ${f.decided} decided for you`}</Text> : null,
              ].filter(Boolean)}
            </Text>
            {f.title ? <Text weight="semibold" color="text" wrap="truncate-end">{f.title}</Text> : null}
            {f.checks.map((k: any, i: number) => check(`chk-${i}`, k))}
          </Box>,
          gap(`g-${f.key}`),
        )
      }
    }
    const left = tallyText(view.tally)
    if (left) body.push(more('l-tally', `${left} · /ristretto:status checks`), gap('g-tally'))
    if (view.blocked.length) {
      body.push(label('l-blk', `BLOCKED · ${view.blocked.length}`, 'error'))
      for (const b of view.blocked) body.push(point(`blk-${b.key}`, caption([b.tag, b.id]), b.reason))
      body.push(gap('g2'))
    }
    // Information, never a question: three per feature, the rest a count and where to read them.
    if (view.decided.length) {
      body.push(label('l-dec', `DECIDED FOR YOU · ${view.taken.length}`))
      for (const d of view.decided) {
        body.push(more(`dh-${d.key}`, caption([d.tag, d.id, d.title])))
        d.points.forEach((p: any, i: number) => body.push(point(`dec-${d.key}-${i}`, p.topic, p.ruling)))
        if (d.more) body.push(more(`dm-${d.key}`, `+ ${d.more} more · /ristretto:status ${d.id}`))
      }
      body.push(gap('g3'))
    }
    if (view.next.length) {
      body.push(label('l-next', 'NEXT'))
      for (const r of view.next) body.push(point(`next-${r.key}`, caption([r.tag, r.id, r.detail]), r.title))
    }
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Svg alt={headAlt(view)} height={head.h} source={img(head.src)} />
      <Box height={1} />
      {body}
      <Box height={1} />
      {view.mode === 'rest' ? (view.slow ?? []).map((s: string, i: number) => <Text key={`slow-${i}`} mono size="caption" color="inactive">{s}</Text>) : null}
      <Text mono size="caption" color="inactive">{caption([rootName, version ? `v${version}` : null])}</Text>
    </Box>
  )
}

// The terminal, which draws no images: the same facts as lines.
function textPane(els: any, view: any) {
  const { Box, Text } = els
  const hd = view.head
  const lines: [string, string][] = [[`${caption([`${String(hd.mode).toUpperCase()} ${hd.big} ${hd.small}`.trim(), hd.label])}`, 'text']]
  const add = (text: string, color = 'text') => lines.push([text, color])
  if (view.mode === 'run') {
    for (const d of view.done) add(`✓ ${caption([d.tag, d.id, d.title])}`, 'inactive')
    for (const c of view.cards) {
      add(`● ${caption([c.tag, c.id, `${c.word} ${c.count}`])}`, 'claude')
      for (const d of c.decided) add(`  decided: ${d.topic} → ${d.ruling}`, 'inactive')
      for (const k of c.checks) add(`  for you after: ${k.text}`, 'permission')
    }
    for (const r of view.next) add(`○ ${caption([r.tag, r.id, r.title])}`, 'inactive')
    if (view.more) add(`+ ${view.more} more planned`, 'inactive')
  } else if (view.mode === 'prep') {
    for (const d of view.decided) add(`✓ ${d.topic} → ${d.ruling}`)
    for (const o of view.open) add(`○ ${o.topic} — ${o.question}`, o.live ? 'claude' : 'inactive')
    for (const f of view.found) add(`· ${f}`, 'inactive')
  } else {
    for (const c of view.checks) add(`to test: ${caption([c.tag, c.id, c.label, c.text])}`, 'permission')
    if (tallyText(view.tally)) add(`also open: ${tallyText(view.tally)}`, 'inactive')
    for (const b of view.blocked) add(`blocked: ${caption([b.tag, b.id, b.reason])}`, 'error')
    for (const r of view.next) add(`next: ${caption([r.tag, r.id, r.title])}`, 'inactive')
    for (const s of view.slow ?? []) add(s, 'inactive')
  }
  return (
    <Box flexDirection="column">
      {lines.map(([t, c], i) => <Text key={`l${i}`} color={c} wrap="truncate-end">{t}</Text>)}
    </Box>
  )
}
