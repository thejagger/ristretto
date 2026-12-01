// The run a pull leaves in its repo: the board of the session doing it (in its main agent, or
// in a builder it started) writes it to that repo's .ristretto/at-work.json (gitignored), and
// every board that shows the repo draws the run from it, that session's own too. The heartbeat
// is a plain file write, never an atom, so it redraws nothing.
// Pure: no $, no Node, no clock (the time is passed in).

import { effortOf } from './board-model.mjs';

export const HEARTBEAT_MS = 60000;
export const STALE_MS = 900000;

// What each step took so far, by step name: a step's time is added when the run leaves it.
function stepsOf(prev, cur, now) {
  const steps = { ...(prev?.steps ?? {}) };
  const was = prev?.at ?? null;
  if (was && was.step !== cur) steps[was.step] = (steps[was.step] ?? 0) + Math.max(0, now - was.since);
  return steps;
}

// What a run shows, or null with no feature at work. `prev` keeps the time the same feature
// started and what its steps took; `at` is the step it is in, and since when.
export function recordOf(live, { session, title, now, prev = null }) {
  if (!live || !live.id) return null;
  const effort = effortOf(live, live.command);
  const kept = prev && prev.id === live.id && prev.endedAt === null ? prev : null;
  const cur = effort.phases.find((p) => p.state === 'current')?.name ?? null;
  return {
    v: 1,
    session,
    id: live.id,
    command: live.command,
    unattended: !!live.unattended,
    title: title || '',
    startedAt: kept ? kept.startedAt : now,
    phase: live.phase,
    // Whether the pull's marker has been seen: a pull finds its feature and checks the repo
    // before it arms (pull's steps 0 to 4).
    armed: !!live.armed,
    steps: stepsOf(kept, cur, now),
    at: cur ? (kept?.at?.step === cur ? kept.at : { step: cur, since: now }) : null,
    step: effort.red ? 'gate red' : effort.step,
    red: effort.red,
    effort: effort.phases,
    beat: now,
    endedAt: null,
  };
}

export function endedOf(prev, now) {
  return { ...prev, steps: stepsOf(prev, null, now), at: null, beat: now, endedAt: now };
}

export function needsBeat(rec, now) {
  return !!rec && rec.endedAt === null && now - rec.beat >= HEARTBEAT_MS;
}

// Whether two records draw the same: the heartbeat alone never counts.
export function sameShown(a, b) {
  if (!a || !b) return a === b;
  return a.id === b.id && a.phase === b.phase && a.step === b.step && a.red === b.red && a.endedAt === b.endedAt;
}

// A record as a board sees it. Running: the heartbeat is fresh and the pull's marker is there
// and not another session's, or, for a run that has not armed yet, no marker is there. The
// heartbeat follows the agent doing the pull, so a builder that is gone goes quiet.
// Stopped: it went quiet, the marker is gone, or another session owns the pull now. Ended: the run
// closed. `owner` is the marker's text ('' when unclaimed).
export function judge(rec, { owner, markerExists, now }) {
  if (!rec || rec.v !== 1 || !rec.id) return { state: 'none', rec: null };
  if (rec.endedAt !== null && rec.endedAt !== undefined) return { state: 'ended', rec };
  const quiet = now - rec.beat >= STALE_MS;
  const theirs = markerExists ? owner === '' || owner === rec.session : rec.armed === false;
  return { state: !quiet && theirs ? 'running' : 'stopped', rec };
}
