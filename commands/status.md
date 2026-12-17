---
description: Shows the project roadmap — as a live side pane where ristretto's mod can dock one, as text with a filter. Changes nothing, apart from a project's one-time format migration.
argument-hint: '[optional filter: "open", "done", "blocked", "checks", "easy", a flight slug, or a feature ID]'
---

You are running **STATUS**. This is **read-only** — do not create, modify, or implement anything. The one exception is step 0's format migration.

Filter (optional): $ARGUMENTS

0. Format notices come first. Handle each `ristretto format notice` this session opened with on its own, for each folder this session has not already migrated. No notice → nothing to do.
   - **This folder:** on `behind`, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/migrate.js" apply`, print one line above the gauge — `⚙ migrated this project to ristretto format 0.23` — commit what it changed under `docs/ristretto/` as `docs(ristretto): migrate to format 0.23`, and carry on. If `apply` refuses (it names why: a dirty `docs/ristretto/`, a plan in two places), print its reason in that line and **print the status anyway** — refusing to show the roadmap would be the least helpful possible moment to stop; just don't let a stale row read as current. On `unstamped`, say the roadmap carries no format stamp and print it as it is. On `newer`, print one line — `⚙ this install is older than the project's format — update the plugin` — and stop; a stale install can't be trusted to read the roadmap correctly.
   - **A direct subfolder:** never migrate it. Print one line above the gauge naming the folder. On `behind`: `⚙ <folder> is on an older ristretto format — the next prep/pull/brew there brings it up to date`, and show its rows. On `newer`: `⚙ <folder> is on a newer format than this install — update the plugin`, and leave out only that folder's rows; print the rest of the status. On `unstamped`: say that folder's roadmap carries no format stamp, and print its rows as they are.
1. Read `docs/ristretto/roadmap.md` in this folder and in each of its direct subfolders: the same set the brewer reads. With more than one, tag every row with its folder and read each row's plan from that folder. None anywhere → tell the user there's no roadmap yet and to run `/ristretto:prep` to start one, then stop.
2. **Brew gauge.** Lead with a 10-segment gauge of done / total, filled proportionally (round to nearest segment), e.g.:
   `☕ [█████░░░░░] 5/10 brewed`
   If `node "${CLAUDE_PLUGIN_ROOT}/scripts/confirm.js" open` counts anything, add one line under it: `🔧 6 checks · 3 findings · 27 nits · 1 later — /ristretto:status checks`. If a setup printed at session start has a `none yet` slot, add one line for it: `⚙ setup: <slot> none yet — a build that adds it fills it, or /ristretto:init`. Where a repo's `.ristretto.json` sets `testSlow`, add one line from its `.ristretto/slow.json`: `slow tests: last run <age> · green | <k> failing | never run` — say "run the slow tests" to run them. Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/cost.js"` and print its lines as they come, if there are any: where the suite's time went.
3. Print a one-line count summary: planned / in-progress / blocked / done.
4. Print the roadmap rows. If a filter was given, show only matching rows:
   - `open` → everything not `done`
   - `done` → only `done`
   - `blocked` → only `blocked`, each with its recorded reason — this is the **refinement queue** after a `brew` run
   - `checks` → **the triage**: `confirm.js open`, sorted by what each item needs. Run each look entry's `needs:` once (read-only, seconds); a box goes under the first group that fits:
     - `▶ ristretto can check now` — every entry its `how:` names is met or has no `needs:`; one "run the checks" covers them
     - `🔌 one step from you` — grouped under the failing entry's `else:`, so a step shows once
     - `🙋 only you can` — `walks it: you`, or its `how:` names no entry (older plans: say once that prep or init can name them)
     - `🐞 findings` — numbered as the plan numbers them (`fix <n>` takes those): fix now (`/ristretto:pull <ID> fix <n>,…`), put aside, or to prep; one finding in several features shows once with each number
     - `🔍 <n> nits` — one line: go through them, or put them all aside
     - `⏸ later` — each with its reason; one whose `needs:` is met again is `back in reach`

     Open means a box or finding without the owner's `— later: <reason>`; `— → <ID>` went to prep; a nit stays open. Head it with the counts. Each move is the owner's word in chat: put aside or bring back → `confirm.js later|now`. Older plans' `note` and `lean` items are records. Decisions taken during a build are not on it — they are in force, not a question.
   - `easy` → only rows whose `Tier` is `easy`
   - a feature ID → just that row, then its plan's `taken:` decisions as information, with `overrule one in chat: /ristretto:prep overrule <ID> — <what instead>`
   - a flight slug → only rows in that flight

   If any rows carry a `Flight`, group the output by flight (standalone `—` rows last under "Other"). Within a group, a feature still waiting on an unfinished `Depends:` prerequisite gets a small `⏳` marker so it's clear why `pull next` would skip it — only a prerequisite that is not `done` earns that marker. A `done` row whose plan still asks a person something gets a 🔧. Don't over-decorate — one marker, no analysis.

   Show each row's `Tier`. Mark an `easy` row plainly (e.g. a trailing `· easy`); leave `normal` unmarked, since it is the default and marking it would be noise on every row. A row that escalated reads `normal` — the ratchet rewrote it — and its `## Evidence` records what it escalated from.
   Then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/pieces.js"` and print its lines as they come, if there are any: each names a piece of code that two plans both describe.
5. If nothing matches the filter, say so plainly.
6. **Milestone.** If every feature is `done` (gauge full), replace the gauge with a full celebratory cup:
   ```
      ) )  ( (
   .__________.
   |          |]
   |          |
   `----------'
   ALL BREWED — roadmap clear ☕
   ```

Keep it tight — just the picture of where the project stands. No analysis unless asked.
