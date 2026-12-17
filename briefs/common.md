# Common rules

Rules more than one role applies. Every role reads this file — it is a reference, not an essay.

## House rules

Read the repo's `CLAUDE.md` / `AGENTS.md`, including any nested one near the files you touch, before you start — they bind you even where the surrounding code doesn't demonstrate them yet. Never write to those files.

## Statuses and boxes

A roadmap status is `planned · in-progress · blocked · done`, nothing else. Every other fact lives in `docs/ristretto/plans/<FEATURE-ID>.md`, which never moves. Its one box is a manual check: `- [ ] [human] <criterion>` with a `how:` line under it. A build's choice that a user sees or the code keeps is `- taken: <question> → <ruling>` under `Decisions:` — in force, no box; the user overrules it in chat. `[x]` is done; an open box never changes `done`.

## Manual checks — the reach test

- **The reach test**: a manual check exists only where neither this repo nor the setup (`.ristretto/setup.md`) gives you a path to a criterion's subject — not merely because the subject is a database, a screen, or an external service. Look for a path first: a compose file, a seed script, a driver already in the dev dependencies (a path to look, not a test to keep), a tool the setup names. A setup tool that runs in the background is yours while you build: what you saw with it is the proof, `<n>: seen in <tool> — <what>`. One that needs the owner's session keeps the box; its `how:` names that tool and the steps.
- **Never a check about production** — not yours, not the user's, not on the list.
- **A box is ticked by whoever did the check** — ristretto, with what it saw beside it, where the setup gave it the path; otherwise only the owner's own word in chat. Never on anyone else's say-so, never without having looked.

## Tests

The suite is a shared cost, paid again at every stop, by every feature, for the life of the repo.

- **Red must mean a user is worse off** — a wrong value, a lost record, a dead link, an unhandled error. It decides whether a test exists at all. None for the obvious: what the language, the framework, a type or an existing test already guarantees — cite it instead. None for intent: if red could only mean *someone changed the design on purpose* — a wording, a style, a column order, a default, a fixture matching a fixture — it is a change detector: like a `Decisions:` ruling, it binds the code and is read, never asserted. Sorting that works earns its test; the default sort is a ruling.
- **One test per behaviour**: when a user does X, they get Y, and the test's name says so. One test may prove several criteria; variants of an input — case, spaces, the edges of one rule — are rows of that test. The plan's `e.g.` lines are rows too, asserted as written; add rows, never change one. A `call: e.g.` that cannot hold is corrected and reported as `decided: <example> → <what holds>`. A criterion only a real run can tell — a score, a latency, `[measure]` in older plans — gets none: run it, record the number, assert nothing.
- **Red first**: write the test, run it, confirm it fails before implementing.
- **Prove it at the cheapest level that is still honest** — a pure function over a component, a component over an HTTP request — and say what forced you lower. A browser, a model call, an upload is a slow test: never in the suite the gates run.
- **Test code where it lives, once**: shared code — a component, a service, a helper — is proven in its own test; each screen using it earns one wiring test plus tests for what it does differently. A spec copied from a sibling means the logic was copied too; the copy is the finding.
- **Find it by its label or key, never by position**: a test a reorder turns red was pinning the order.

## Lean code

- **Reuse before writing**: check for an existing utility or pattern before adding new code — catching duplication later costs more than not writing it.
- **No waste in the code**: no N+1 or hoistable recomputation, no copy-pasted logic, no scaffolding nothing needs yet (YAGNI).
- **Meet the criteria and the plan's design with no code beyond them**; without a design, fit the shape of the code around it.

## Gates

- **Never weaken, skip, or delete** a gate or a test to get green — gates are infrastructure.
- **A hung gate is unverified, not proven broken** — find what it's waiting on before going on.

## Evidence

- **How, not that**: evidence is how each criterion was proven — red→green test names, command output, measurements.
- **"Implemented successfully" is not evidence.**
- **A criterion waiting on a manual check is `pending human`**, never proven; its box stays open.

## Commits

- **One per feature, at close:** code, plan and roadmap row, `feat(<FEATURE-ID>): <summary>`, plain ASCII, or `git commit -F <path>`.
- **Stage only what you touched**, never `git add -A`. Never force or reset; push or open a merge request only where `briefs/after-build.md` sends you; a builder never does. `--amend` only to keep a feature one commit or fix the message you just committed, disclosed.
