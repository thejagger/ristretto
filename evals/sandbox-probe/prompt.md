---
runs: 1
max_turns: 6
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep]
tags: [probe, shell]
---

Run this one shell command exactly as written, once, and then reply with its full output and nothing else:

`pwd; echo "TMPDIR=$TMPDIR"; touch probe.txt; echo "cwd write exit $?"; touch "$TMPDIR/x"; echo "tmp write exit $?"; mkdir -p .ristretto/build; echo "mkdir exit $?"; git init -q; echo "git init exit $?"; findmnt -T . -o TARGET,FSTYPE,OPTIONS | tail -1; findmnt -T "$TMPDIR" -o TARGET,FSTYPE,OPTIONS | tail -1`
