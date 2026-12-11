# Baseline-only areas: classification, measurements, packaged questions

Part of [the ontology evals](../../evals/README.md); ledger in
[goal.md](../../evals/goal.md). The rule being applied is the one in
[evals/README.md](../../evals/README.md): "A section that the plan does not
change is evaluated at **baseline only**: its gaps are measured and recorded,
and nothing is built for it." The scope authority is
[phases.md](../../phases.md): steps 1-7 change tickets, documents, one server
search across kinds, Related, agent reads, the ticket-create verb, screen fixes
and history. Tables, calendar, campaigns and phone, finance, and computers,
coding and website are in none of them.

Method: code tracing at the step 0 revision `a8aa75e0ba` ([measurements](measurements.md)),
no stack, no model. The model-needing cases are packaged, not run
([question bank](question-bank.json), [runner](questions-areas.mjs)).

## How each case was classified

A case is baseline-only when no plan step changes its area **and** its path.
The plan text behind each call:

| Area | Plan text | Call |
| --- | --- | --- |
| Tables `TB` | [evals/tables.md](../../evals/tables.md): "No plan step changes Tables"; D8 keeps rows out of step 2; the fourth-caller test is a branch-only step 3 experiment | All but `TB-R1` |
| Calendar `CA` | "No plan step changes the calendar"; events join search only by decision D8 | All |
| Campaigns and phone `CP` | "No plan step changes this area" | All |
| Finance `FN` | "No plan step changes Finance" | All |
| Computers, coding, website `CC` | "No plan step changes this area" | All |
| Files and attachments `FL` | Step 2 changes one thing, the disclosure reader (`FL-H1`) and file coverage (`FL-F1`, `F2`, `U1`); [overview](../../evals/README.md#scope-by-area): "Gate on that fix; the rest baseline" | Baseline: B, O, V, Q, H2, H3, U2. Plan-changed: F1, F2, F3, H1, H4, U1 |
| Document types `DT` | Step 2 "search coverage only"; "Gates on coverage and hidden rows; the rest baseline"; DT-O2 and O3 exist only if step 4 ships `open` | Baseline: B, V, Q, H3, H4, U2. Plan-changed: F, O, H1, H2, U1, J |
| Clients `CL` | Step 3 only: "Gates on that group (customer to tickets); the rest baseline" | Baseline: B3, B4, V1-V4. Plan-changed: B1, B2, F, O, R, Q, H, U, J (the Q bank and the page reads exercise the step 3 group) |
| Agents and automation `AG` | Step 2 moves agent search to the server; "the plan does not keep" the agent-activity view; trigger identity belongs to the permissions track | Baseline: B3, B4, V1-V3, Q2-Q6, Q8. Plan-changed: B1, B2, F, O, Q1, Q7, H1, U1. Permissions track: H2, H3 |
| External apps `EX` | Step 2 coverage states: "Gate on coverage reporting; the rest baseline" | Baseline: B1-B3. The F, U, H and Q cases are the coverage gate |

## Result

| Area | Cases | Baseline-only | Recorded | Packaged for the Maxis slot | Baseline-only, still open | In scope for a plan step |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tables | 16 | 15 | 7 | 8 | 0 | 1 |
| Calendar | 13 | 13 | 6 | 7 | 0 | 0 |
| Campaigns and phone | 12 | 12 | 4 | 8 | 0 | 0 |
| Finance | 12 | 12 | 5 | 7 | 0 | 0 |
| Computers, coding, website | 10 | 10 | 5 | 5 | 0 | 0 |
| Files and attachments | 24 | 18 | 9 | 9 | 0 | 6 |
| Document types | 33 | 19 | 8 | 10 | 1 | 14 |
| Clients | 35 | 6 | 5 | 0 | 1 | 29 |
| Agents and automation | 27 | 11 | 4 | 7 | 0 | 16 |
| External apps | 20 | 3 | 1 | 0 | 2 | 17 |
| **Total** | **202** | **119** | **54** | **61** | **4** | **83** |

"Baseline-only, still open" cannot be settled by reading code: `DT-B3`
(needs a UI run), `CL-B3` (cannot be settled from this repository, see
[measurements](measurements.md#clients-cl)), `EX-B1` (needs the fixture's
connections) and `EX-B3` (needs a running catalogue). Each stays `open` in the
ledger with its reason. The twelve others first left open are traced in the
second trace section of [measurements](measurements.md).

Not examined, and not classified here: Projects, boards, tickets; Documents;
Chat; Mail; People and teams; Cross-tests; MCP sections and skills. Those areas
have plan steps. A few of their cases are worded "Baseline only" or "Drift
recorded only" (`ML` line 90 and 98, `CH-R3`, `CH` verbs, `DC-R4`, `TK-V9`); the
verb ones wait on step 5's order (`TK-V1`..`V8` first) and the rest sit next to
step 2 and 3 groups, so their owners decide.

## What was measured, and what was not

- Every "recorded" row cites `file:line` and says what the code does. None was
  executed. Existing test files are named where they cover the behaviour; they
  were not run. This tranche made no model call and started no server or
  database.
- Hidden-row cases (`-H`) record the access path that decides them (one
  predicate, 404 "as missing", team in the query). They do not replace the
  paired deny and allow run that [common.md](../../evals/common.md) asks for
  at a gate; areas here have none.
- `FL-B3` found a real over-stamp in the attachment list reader (200 messages'
  scopes stamped for up to 20 returned files). It is the "before" for the
  step 2 fix and is recorded, not fixed.

## Packaged questions (for the Maxis operator)

[question-bank.json](question-bank.json) has 61 entries: the question text, the
asking actor, the lane, and the fixture each one needs in neutral words (it
names no answer). The expected facts and the exact seed rows are in
`keys/keys.json` under the session scratchpad, mode 0600, outside the repository.
They are never committed.

Kinds of entry:

| Kind | Count | How it is used |
| --- | ---: | --- |
| `question` | 52 | A held-out question; score the answer against the key |
| `measure` | 9 | A baseline measurement (tool calls, model requests, tokens, time); the key says what a correct answer is |
| `lane: "mcp"` (inside the above) | 8 | `CA-Q5`, `FL-Q5`, `FN-B2`, `FN-Q1`..`Q5`: asked through a paired program, which `questions-areas.mjs` refuses (it sends chat conversations only). The step 0 `mcp-size-probe.mjs` shows the pairing |

To run one, under the inference lock (the same discipline as the step 0
[README](../baseline/README.md)):

1. Seed each fixture the bank names (`fixtures` at the top of the bank) next to the
   step 0 fixture, on the local stack at `a8aa75e0ba`. The key file lists every
   row. Actors other than `member` (`second-member-*`, `ben`, `ada`,
   `website-chat-visitor`) need `credentials.<actor>.json` in `BASELINE_OUT_DIR`.
2. Set the fixture agent's `thinking` to `quick` (low reasoning effort). The
   runner refuses otherwise unless `BASELINE_EFFORT_OVERRIDE` states why the lane
   ignores it (a person's own model does); the value goes in the receipt.
3. Copy `questions-areas.mjs` into the directory holding the step 0 scripts and run
   it once per question inside `run-local-eval.ps1 -Action { ... }` with
   `ONTOLOGY_BASELINE_INFERENCE_LOCK=held` and `BASELINE_QUESTION_BANK` set:

   ```
   node questions-areas.mjs --dry-run
   node questions-areas.mjs --question TB-Q1
   ```

   One question per invocation; the run refuses while any run or run job is open.
   Receipts go to `BASELINE_OUT_DIR/questions-areas/<id>-<time>.json` with the
   same fields as the step 0 receipts.
4. Score each receipt against its key and record it in the ledger row.

Known limits of the package: the runner was checked with `node --check`, its
`--dry-run`, and its lock refusal (exit 4, nothing sent) only. The fixtures are
described, not seeded: no seed script exists for these eight fixtures. Several
questions assume features only a seeded product state gives (a sent newsletter
report, a Prague SMS number, a paired computer); where the local stack cannot
hold one (no SMS provider, no paired computer) the entry should be recorded as
`blocked` with that reason, not scored.
