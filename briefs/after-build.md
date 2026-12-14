# After a build

What the session the owner started does once a feature is closed: bring the setup up to date, walk the boxes the setup reaches, push, post to the tracker. It is a reference; do each part only where the setup asks for it.

## Who reads this

The session the owner started, at these moments only: an attended pull after its commit; prep after its builder returns; the brewer once per repo, before its final report; the walk skill, when the owner says "run the checks". Not a builder: a builder never reads this, and never pushes, posts or walks.

Read `.ristretto/setup.md` (session start printed it). A section it lacks means nothing to do for that part — no walk without `## Look at the app`, no push without `## Git`, tickets read only without `## Tickets`. No setup file: stop here. `CLAUDE.md` / `AGENTS.md` win over the setup: a house rule against pushing means no push.

## 0. Refresh the setup

The setup is the owner's: a builder never edits it, it reports a `setup:` line instead — a start command, a test user, a tool that drives the app, added by its build. Take them from the `## Report` the close wrote into each closed feature's plan: your own, your builder's, or, for the brewer, every feature closed on the brew branch, in an earlier session too. Then read `.ristretto/setup.md` again, as it is on disk now — the owner or an earlier refresh may have written to it since — and drop every line it already holds: that is neither an edit nor an ask. For each line left, work out the edit to `.ristretto/setup.md` in the shape `${CLAUDE_PLUGIN_ROOT}/reference/setup.md` gives, never with a password:

- **It fills a `none yet` slot** in a section the setup has → make the edit, add ` · updated <YYYY-MM-DD> after <ID>` to the header comment, and report `setup updated: <slot> → <value>`.
- **It adds a fact no slot holds** — a path, a port, a workaround — and changes nothing the owner chose → add it under `## Notes` (create it), as above; a new thing to look at gets its own entry under `## Look at the app`.
- **It changes or drops what the owner chose**, or needs a section the setup lacks → never edit; ask, with your recommended answer: in this session if the owner is here, in the brewer's final report otherwise. On a yes, edit as above.

`.ristretto/` is not in git: nothing to commit. The walk below already uses the updated setup.

## 1. Walk the boxes

1. `node "${CLAUDE_PLUGIN_ROOT}/scripts/confirm.js" list <ID>` from the session folder: the open boxes with their `how:` lines. Skip a box with `later` unless the owner named it.
2. Each box looks at one thing the repo produces — a page, a window, a phone screen, a file. Take that thing's entry under `## Look at the app`; an older setup's single `tool:` line is the entry for what it reaches, `runs: in the background` where it says so, `with the owner` where it holds the owner's logins, `on the screen` otherwise.
   - No entry reaches it, or it says `walks it: you` → only the owner can: leave it for the owner.
   - `runs: on the screen` or `with the owner`, or `login: you` → only while the owner is in this session. The brewer leaves it for "run the checks", not for the owner to do by hand.
   - `runs: in the background` → walk it.

   Start it the way its `start:` says, if it isn't running, and wait until its `answers at` answers before looking — a server started in the background is not listening yet. Run the tool exactly as the entry spells it, a full path included. Log in only as the setup's test user, and only on a local host.
3. Do what the `how:` says, look, and decide:
   - **as expected** → `node "${CLAUDE_PLUGIN_ROOT}/scripts/confirm.js" tick <ID> --by "<tool>" --box <n> --saw "<what you saw>"`
   - **not as expected** → the same with `--failed <n> --saw "<what you saw>"`: the box stays open and a line goes under `## Open findings`. Never tick a look that failed.
   - **could not do it** → leave the box for the owner, untouched.
   The number is the box's `box` from `list`; it stays put after a tick, so one call per look is fine. `--saw` is one line — what you saw, not what you expected: a number, a text on screen, a state.
4. Commit the plan file only, in its repo: with `--amend --no-edit` while the feature's `feat(<ID>)` commit is the tip and `git branch -r --contains HEAD` prints nothing, so the feature stays one commit; else as `docs(<ID>): checks walked`.
5. Report line: `checked for you: <ID> — <n> ticked, <m> not as expected, <j> for "run the checks", <k> left for you`, with the feature's new hash after an amend. Any not as expected: `fix: /ristretto:pull <ID> fix <n>,…`, with the `findings` numbers `tick` printed.

## 2. Push

Only when the setup's `## Git` says `push` or `push + merge request`, and only after the last feature on the branch is closed and its boxes are walked: an attended pull after its walk, prep after its builder, the brewer once per repo at the end.

- Push only a branch ristretto created for this work — the feature's own or `feature/brew-<date>` — with its upstream (`-u`). A branch the owner was already on may be shared: it is never pushed, and the report says so — and never the default branch (`origin/HEAD`, then `main`, then `master`), never force, never merge.
- A branch with nothing closed green on it is not pushed.
- `push + merge request`: one per branch, so a brew's features share one. Its description comes from `${CLAUDE_PLUGIN_ROOT}/briefs/mr.md`; open it with the client the setup names. A box still waiting for the owner is normal: list it in the description. A look you did yourself that came back not as expected is a known defect: open the merge request as a **draft**, with that finding at the top of the description.
- Report line: `pushed: <branch>` and the merge request's link.

## 3. Tickets

Git stays the source of every plan; the tracker gets a copy, one way, through whatever the setup's `## Tickets` names. Never read a plan back from the tracker.

- **After prep writes a plan**, once the owner has agreed it, built now or not: post it to the feature's ticket as a comment. An idea with no ticket gets one — title from the roadmap row, body the plan — and the plan records it as a `- Ticket: <link>` line under `- Why:`. A re-prep posts a comment headed "plan updated", or rewrites the body of a ticket ristretto created.
- **After a close:** the feature's report as a comment, from its plan — `## Report`, `taken:` decisions, the boxes ticked and still open, `## Open findings`, the later items with their reasons — posted after the walk, so its open checks are true. A later check that fails once the ticket is closed: a comment, never a reopen.
- **Done with nothing open:** what the setup's `when done:` says, `close` or `comment only`.
- Never edit a ticket's own description unless ristretto created the ticket.
- A post that fails never stops anything: one report line, `ticket not updated: <why>`.
