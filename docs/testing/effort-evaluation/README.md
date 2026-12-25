# Reasoning effort evaluation

Can the default coding and review presets run at a lower reasoning effort without losing quality?
This folder holds the kit that measured it and the results of 25 December 2026. It is optional and
request-driven: it costs subscription use and never runs in CI.

## Result

Both presets use Sol 6.2 (`gpt-6.2-sol` in Codex) at `xhigh`.

| Preset | Decision | Why |
| --- | --- | --- |
| `sol-coding` | `medium`, up to `xhigh` | All seven tasks passed their held-back checks at every effort. `medium` took 41% less time and wrote 48% fewer output tokens |
| `sol-review` | Stays at `xhigh` | `medium` found as many known defects, but fewer other valid ones. The sample is too small to call that noise |

Raise coding from `medium` to `xhigh` after a failed check or a rejected review, or when the scope is
unclear. The preset's note says the first part, so agents read it with the table.

### Coding: seven tasks, one run each

| | `medium` | `high` | `xhigh` |
| --- | --- | --- | --- |
| Tasks that passed the held-back checks | 7 of 7 | 7 of 7 | 7 of 7 |
| Defects a blind review of C2, C4, C6 and C7 found in one or two of the three patches | 3 minor | 1 major | 2 minor |
| Patches that review would send back | 0 of 4 | 1 of 4 | 0 of 4 |
| Wall time, total | 1,589 s | 2,110 s | 2,712 s |
| Output tokens (of which reasoning) | 53,710 (14,157) | 78,984 (29,003) | 104,038 (46,296) |
| Input tokens, uncached | 422,266 | 485,398 | 548,030 |
| Input tokens, cached | 6,458,902 | 8,667,698 | 10,485,035 |

The three small fixes also ran at `low`. All three passed, in 352 s and 7,453 output tokens against
437 s and 12,543 at `medium`. Three small tasks do not support a lower default, and `sol-tiny`
already covers such work at `low`.

Wall seconds and output tokens for each run:

| Task | `low` | `medium` | `high` | `xhigh` |
| --- | --- | --- | --- | --- |
| C1 small fix | 154 / 3,488 | 197 / 6,804 | 258 / 8,300 | 469 / 18,640 |
| C2 feature | – | 288 / 8,860 | 310 / 11,091 | 336 / 12,200 |
| C3 small fix | 103 / 2,425 | 127 / 3,551 | 231 / 8,551 | 301 / 11,313 |
| C4 feature | – | 325 / 13,006 | 391 / 15,686 | 452 / 18,668 |
| C5 small fix | 95 / 1,540 | 113 / 2,188 | 140 / 3,732 | 281 / 6,733 |
| C6 feature | – | 240 / 8,972 | 377 / 16,364 | 448 / 19,072 |
| C7 feature | – | 299 / 10,329 | 403 / 15,260 | 425 / 17,412 |

### Reviews: three changes with known defects

"Known" defects are those that the original reviews reported and that later commits fixed, or the owner
accepted as a follow-up: 14 for R1, 13
for R2 and 14 for R3. "Other valid" findings are not on that list; a judge confirmed them in the code.

| Run | `medium` known + other valid | `high` | `xhigh` |
| --- | --- | --- | --- |
| R1 | 3 + 1 | 4 + 1 | 4 + 1 |
| R2 | 8 + 2 | 7 + 3 | 6 + 5 |
| R3 | 5 + 1 | withheld | 4 + 1 |
| R1 repeat | 4 + 2 | – | 4 + 2 |
| R2 repeat | 4 + 3 | – | 6 + 5 |
| **Total** | **24 + 9** | 11 + 4 | **24 + 14** |
| Known defects partly found | 6 | 2 | 4 |
| False findings | 0 | 0 | 0 |
| True but debatable or trivial findings | 13 | 4 | 13 |
| Wall time, total | 1,729 s | 1,153 s | 2,590 s |
| Output tokens | 64,081 | 45,037 | 101,577 |

Every review missed most of the known defects: 24 of 68 chances found, at `medium` and at `xhigh`.
Two runs at the same effort differed as much as two efforts did (R2 at `medium` found 8, then 4).
A second, independent review is likely to add more than a higher effort does, but this evaluation
did not test that.

The provider withheld the answer of R3 at `high` pending a stronger account sign-in. The run was not
retried or reworded, so that cell is empty, and `high` totals cover two reviews.

### How far to trust this

- Seven coding tasks at 7 of 7 cannot rule out a real gap. With no failure in seven, the 95% upper
  bound on the failure rate is about 35%.
- The checks hit a ceiling: every setting passed. They show that `medium` is enough for work like
  this, not where it stops being enough.
- The briefs state their requirements precisely, as the preset's "clear scope" asks. Vague tickets
  were not tested.
- Runs had no database, network or browser. C7's Postgres write was read, not run.
- The original work ran at `high` or `xhigh`, mostly on other models. The tasks were chosen because
  an objective check existed, which favours well-specified work.
- The known defects come partly from reviews by the same model, so they lean towards what it notices.
- One judge model (Claude Opus) scored the reviews and read the patches, without knowing the effort.
- Two runs shared a busy machine, so read wall time as a rough guide. Order was shuffled.
- C1 at `medium` ran first, under an earlier way of switching sub-agents off. Its log shows none.
- One check written for C4 used IDs that did not sort as text, unlike Trello's. It failed the
  `medium` patch wrongly. The IDs were corrected and all C4 subjects graded again.

All 37 runs together moved the weekly subscription reading from 25% to 26%.

## Tasks

[`tasks.json`](tasks.json) lists base, accepted and candidate commits. They belong to the private
history from before the repository moved to GitHub, so only a clone that still has those objects can
prepare them. New tasks can use any commit.

| ID | Size | Work |
| --- | --- | --- |
| C1 | Small | Fit a large toolchain into the machine report |
| C2 | Feature | Trust and refresh named proxies |
| C3 | Small | Search the tool catalogue by operation ID |
| C4 | Feature | Import large boards and keep provider errors |
| C5 | Small | Choose compliance reminder recipients |
| C6 | Feature | Recover local uploads safely |
| C7 | Feature | Keep a job's last attempt when a worker drains |
| R1 | Review | Repository webhook setup |
| R2 | Review | Version-pinned document edits and ticket search |
| R3 | Review | Project setup and signed starts |

Each coding check runs the accepted change's own tests and extra tests from `checks/`, which no run
sees. Every check failed on its base and passed on the accepted change before any result counted.

## Run it

Needs macOS, a signed-in Codex CLI, and Node and pnpm copied to `tools/bin` in the work area.
`EFFORT_EVAL_HOME` sets the work area (default `/Users/Shared/nessie-effort-eval`). Keep it outside
the home folder, which runs cannot read.

```sh
node prepare.mjs C1               # installed snapshot of the base commit, without history
node grade.mjs C1 base            # must fail
node grade.mjs C1 accepted        # must pass
printf 'C1 medium\nC1 xhigh\n' > queue.txt && ./queue.sh "$PWD/queue.txt"   # paid; two at a time
node grade.mjs C1 C1-medium-1
node blind.mjs 1 R1               # shuffled letters, key kept apart
```

Two generated inputs are copied from the work area: `generated/<selection>/dist`, a built
`t3-session-source`, and `tools/bin`. `node limits.mjs` reads subscription use without spending any.
Start with two tasks and compare that reading before running the rest.

A run gets a fresh Codex home with no instructions, memory or past sessions. Its sandbox has no
network and cannot read the home folder, other runs, grades or the accepted change. Token counts are
the provider's own, from `turn.completed`.

Give a judge [`judge-review.md`](judge-review.md) or [`judge-code.md`](judge-code.md), the blinded
files and the snapshot. Keep the list of known defects, transcripts and judgements in the work area.
The repository is public: commit commit IDs, counts and neutral topics only.
